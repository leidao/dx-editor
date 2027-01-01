import {
  isLoadBearingEquipmentCategory,
  type TopologyGraph,
  type TopologySwitchMeta
} from './topologyEnergize'

export type InterlockVerdict = 'allow' | 'block' | 'confirm'

export type InterlockRuleId =
  | 'R1_LOAD_ISOLATOR'
  | 'R2_LIVE_GROUNDING'
  | 'R3_ENERGIZE_GROUNDED'
  | 'R4_LOOP_CLOSE'

export type SwitchInterlockResult = {
  verdict: InterlockVerdict
  ruleId?: InterlockRuleId
  ruleName?: string
  message?: string
  suggestion?: string
  conflictSwitchNames?: string[]
}

function defaultResolveCurrentClosed(sw: TopologySwitchMeta): boolean {
  return sw.defaultClosed
}

/**
 * 在局部无副作用缓冲上执行多源带电 BFS。
 */
function runSourceEnergizationBfs(
  graph: TopologyGraph,
  closedFlags: Uint8Array,
  visited: Uint8Array,
  queue: Int32Array,
  parentVertex?: Int32Array,
  parentSwitchIdx?: Int32Array
) {
  const { headOffset, edgeTo, edgeSwitchIdx, sourceSeedVertices } = graph._csr
  visited.fill(0)
  if (parentVertex) parentVertex.fill(-1)
  if (parentSwitchIdx) parentSwitchIdx.fill(-1)

  let qHead = 0
  let qTail = 0
  for (let i = 0; i < sourceSeedVertices.length; i++) {
    const seed = sourceSeedVertices[i]
    if (visited[seed] === 0) {
      visited[seed] = 1
      queue[qTail++] = seed
    }
  }

  while (qHead < qTail) {
    const u = queue[qHead++]
    const start = headOffset[u]
    const end = headOffset[u + 1]
    for (let e = start; e < end; e++) {
      const gateIdx = edgeSwitchIdx[e]
      if (gateIdx >= 0 && closedFlags[gateIdx] === 0) continue
      const v = edgeTo[e]
      if (visited[v] === 0) {
        visited[v] = 1
        if (parentVertex) parentVertex[v] = u
        if (parentSwitchIdx) parentSwitchIdx[v] = gateIdx
        queue[qTail++] = v
      }
    }
  }
}

/**
 * 从指定起点种子集合在当前开关状态下执行连通分量扫描。
 */
function scanConnectedComponent(
  graph: TopologyGraph,
  seedVertex: number,
  closedFlags: Uint8Array,
  compVisited: Uint8Array,
  queue: Int32Array
): void {
  const { headOffset, edgeTo, edgeSwitchIdx } = graph._csr
  compVisited.fill(0)
  if (seedVertex < 0 || seedVertex >= graph.vertexCount) return

  let qHead = 0
  let qTail = 0
  compVisited[seedVertex] = 1
  queue[qTail++] = seedVertex

  while (qHead < qTail) {
    const u = queue[qHead++]
    const start = headOffset[u]
    const end = headOffset[u + 1]
    for (let e = start; e < end; e++) {
      const gateIdx = edgeSwitchIdx[e]
      if (gateIdx >= 0 && closedFlags[gateIdx] === 0) continue
      const v = edgeTo[e]
      if (compVisited[v] === 0) {
        compVisited[v] = 1
        queue[qTail++] = v
      }
    }
  }
}

/**
 * 从电源反向回溯供电路径上的源名称与最近的上级已合开关。
 */
function traceUpstreamSupply(
  graph: TopologyGraph,
  targetVertex: number,
  parentVertex: Int32Array,
  parentSwitchIdx: Int32Array,
  excludeUuid?: string
): { sourceUuid?: string; closedBreakerNames: string[]; closedSwitchNames: string[] } {
  const { switchList } = graph._csr
  const closedBreakerNames: string[] = []
  const closedSwitchNames: string[] = []
  const seenBreakers = new Set<string>()
  const seenSwitches = new Set<string>()

  let cur = targetVertex
  let guard = 0
  let rootOwner: string | undefined

  while (cur >= 0 && guard++ <= graph.vertexCount) {
    const owner = graph.vertexOwnerUuids[cur]
    if (owner && graph.sources.has(owner)) {
      rootOwner = owner
    }
    const swIdx = parentSwitchIdx[cur]
    if (swIdx >= 0) {
      const sw = switchList[swIdx]
      if (sw && sw.uuid !== excludeUuid) {
        if (!seenSwitches.has(sw.name)) {
          seenSwitches.add(sw.name)
          closedSwitchNames.push(sw.name)
        }
        if (sw.switchKind === 'breaker' && !seenBreakers.has(sw.name)) {
          seenBreakers.add(sw.name)
          closedBreakerNames.push(sw.name)
        }
      }
    }
    const prev = parentVertex[cur]
    if (prev < 0) break
    cur = prev
  }

  return {
    sourceUuid: rootOwner,
    closedBreakerNames,
    closedSwitchNames
  }
}

/**
 * 在目标侧与母线之间（不跨越母线扩散到其他无关支路）搜索同一支路上串联的已合断路器。
 */
function findSeriesClosedBreakersOnBranch(
  graph: TopologyGraph,
  seedVertex: number,
  closedFlags: Uint8Array,
  visited: Uint8Array,
  queue: Int32Array,
  excludeUuid: string
): string[] {
  const { headOffset, edgeTo, edgeSwitchIdx, switchList } = graph._csr
  visited.fill(0)
  const names: string[] = []
  const seen = new Set<string>()

  if (seedVertex < 0 || seedVertex >= graph.vertexCount) return names

  let qHead = 0
  let qTail = 0
  visited[seedVertex] = 1
  queue[qTail++] = seedVertex

  while (qHead < qTail) {
    const u = queue[qHead++]
    const owner = graph.vertexOwnerUuids[u]
    const cat = owner ? graph.nodeEquipmentCategories.get(owner) : undefined
    // 抵达汇流母线后停止继续穿过母线横向扩散到其他并行支路
    if (u !== seedVertex && cat === 'busbar') {
      continue
    }

    const start = headOffset[u]
    const end = headOffset[u + 1]
    for (let e = start; e < end; e++) {
      const gateIdx = edgeSwitchIdx[e]
      if (gateIdx >= 0) {
        if (closedFlags[gateIdx] === 0) continue
        const sw = switchList[gateIdx]
        if (sw && sw.uuid !== excludeUuid && sw.switchKind === 'breaker' && !seen.has(sw.name)) {
          seen.add(sw.name)
          names.push(sw.name)
        }
      }
      const v = edgeTo[e]
      if (visited[v] === 0) {
        visited[v] = 1
        queue[qTail++] = v
      }
    }
  }

  return names
}

/**
 * 纯函数电气五防闭锁规则校验引擎（零副作用，单次耗时 < 1ms）。
 *
 * - R1_LOAD_ISOLATOR（block）：防带负荷拉合隔离开关（去桥连通分量负荷判定）
 * - R2_LIVE_GROUNDING（block）：防带电合接地刀闸
 * - R3_ENERGIZE_GROUNDED（block）：防带接地刀闸合闸送电
 * - R4_LOOP_CLOSE（confirm）：双电源合环操作确认提示
 */
export function evaluateSwitchInterlock(
  graph: TopologyGraph,
  targetUuid: string,
  nextClosed: boolean,
  resolveCurrentClosed: (sw: TopologySwitchMeta) => boolean = defaultResolveCurrentClosed
): SwitchInterlockResult {
  const targetMeta = graph.switches.get(targetUuid)
  if (!targetMeta) {
    return { verdict: 'allow' }
  }

  // 水务调节阀等非电气元件完全豁免电气五防
  if (targetMeta.switchKind === 'nonElectrical') {
    return { verdict: 'allow' }
  }

  const { switchList } = graph._csr
  const vertexCount = graph.vertexCount
  if (vertexCount === 0 || switchList.length === 0) {
    return { verdict: 'allow' }
  }

  let targetIdx = -1
  const closedFlags = new Uint8Array(switchList.length)
  for (let i = 0; i < switchList.length; i++) {
    const sw = switchList[i]
    if (sw.uuid === targetUuid) {
      targetIdx = i
    }
    closedFlags[i] = resolveCurrentClosed(sw) ? 1 : 0
  }
  if (targetIdx < 0) {
    return { verdict: 'allow' }
  }

  const energizedVisited = new Uint8Array(vertexCount)
  const compVisitedA = new Uint8Array(vertexCount)
  const compVisitedB = new Uint8Array(vertexCount)
  const queueBuf = new Int32Array(vertexCount)
  const parentVertex = new Int32Array(vertexCount)
  const parentSwitchIdx = new Int32Array(vertexCount)

  const sides = graph.switchTerminalSides.get(targetUuid) ?? []

  // =========================================================================
  // 规则 2：防带电合接地刀闸（switchKind === 'grounding' && nextClosed === true）
  // =========================================================================
  if (targetMeta.switchKind === 'grounding') {
    if (!nextClosed) {
      return { verdict: 'allow' }
    }
    closedFlags[targetIdx] = 0
    runSourceEnergizationBfs(
      graph,
      closedFlags,
      energizedVisited,
      queueBuf,
      parentVertex,
      parentSwitchIdx
    )

    let liveSideVertex = -1
    for (let i = 0; i < sides.length; i++) {
      if (energizedVisited[sides[i]] === 1) {
        liveSideVertex = sides[i]
        break
      }
    }

    if (liveSideVertex >= 0) {
      const trace = traceUpstreamSupply(
        graph,
        liveSideVertex,
        parentVertex,
        parentSwitchIdx,
        targetUuid
      )
      const conflicts = trace.closedSwitchNames
      const switchHint = conflicts.length > 0 ? `上级已合开关「${conflicts[0]}」` : '上级供电回路'
      return {
        verdict: 'block',
        ruleId: 'R2_LIVE_GROUNDING',
        ruleName: '防带电合接地刀闸',
        message: `禁止合上接地刀闸「${targetMeta.name}」：连接侧当前处于带电状态（经${switchHint}受电），带电合地刀将引发恶性三相短路！`,
        suggestion:
          conflicts.length > 0
            ? `请先按顺序断开${conflicts.map(n => `「${n}」`).join('、')}并验明确无电压后，再合接地刀闸。`
            : '请先断开上级电源开关并验明确无电压后，再合接地刀闸。',
        conflictSwitchNames: conflicts
      }
    }

    return { verdict: 'allow' }
  }

  // =========================================================================
  // 规则 3：防带接地刀闸合闸送电（switchKind !== 'grounding' && nextClosed === true）
  // =========================================================================
  if (nextClosed) {
    // 先记录合闸前已异常带电的接地刀闸（避免其他无关独立分区的既有异常误挂到当前开关）
    closedFlags[targetIdx] = 0
    runSourceEnergizationBfs(graph, closedFlags, energizedVisited, queueBuf)
    const preLiveGrounding = new Set<string>()
    for (let i = 0; i < switchList.length; i++) {
      const sw = switchList[i]
      if (sw.switchKind === 'grounding' && closedFlags[i] === 1) {
        const devV = graph.vertexIndexByKey.get(`dev:${sw.uuid}`)
        if (devV !== undefined && energizedVisited[devV] === 1) {
          preLiveGrounding.add(sw.uuid)
        }
      }
    }

    // 模拟当前开关合闸后：1) 跑源点 BFS 查新带电的已合地刀；2) 查当前开关所在连通分量内的已合地刀
    closedFlags[targetIdx] = 1
    runSourceEnergizationBfs(graph, closedFlags, energizedVisited, queueBuf)

    const targetDevV = graph.vertexIndexByKey.get(`dev:${targetUuid}`) ?? -1
    scanConnectedComponent(graph, targetDevV, closedFlags, compVisitedA, queueBuf)

    const groundedNames: string[] = []
    const seenGrounded = new Set<string>()

    for (let i = 0; i < switchList.length; i++) {
      const sw = switchList[i]
      if (sw.switchKind !== 'grounding' || closedFlags[i] === 0) continue
      const gDevV = graph.vertexIndexByKey.get(`dev:${sw.uuid}`)
      if (gDevV === undefined) continue

      const newlyEnergized = energizedVisited[gDevV] === 1 && !preLiveGrounding.has(sw.uuid)
      const inTargetComponent = compVisitedA[gDevV] === 1

      if ((newlyEnergized || inTargetComponent) && !seenGrounded.has(sw.name)) {
        seenGrounded.add(sw.name)
        groundedNames.push(sw.name)
      }
    }

    if (groundedNames.length > 0) {
      const listText = groundedNames.map(n => `「${n}」`).join('、')
      return {
        verdict: 'block',
        ruleId: 'R3_ENERGIZE_GROUNDED',
        ruleName: '防带接地刀闸合闸送电',
        message: `禁止合上「${targetMeta.name}」：关联回路内接地刀闸${listText}仍处于合闸位置，带地刀送电将导致接地短路！`,
        suggestion: `请先拉开接地刀闸${listText}并确认接地线全部拆除后，再执行合闸送电。`,
        conflictSwitchNames: groundedNames
      }
    }
  }

  // =========================================================================
  // 规则 1：防带负荷拉合隔离开关（去桥连通分量负荷判定，仅 switchKind === 'isolator'）
  // =========================================================================
  if (targetMeta.switchKind === 'isolator') {
    // 将目标隔离开关临时视作断开（去桥）
    closedFlags[targetIdx] = 0
    runSourceEnergizationBfs(
      graph,
      closedFlags,
      energizedVisited,
      queueBuf,
      parentVertex,
      parentSwitchIdx
    )

    if (sides.length < 2) {
      return { verdict: 'allow' }
    }

    const sideA = sides[0]
    const sideB = sides[1]
    const liveA = energizedVisited[sideA] === 1
    const liveB = energizedVisited[sideB] === 1

    // 两侧均不带电 -> 冷备用空载操作放行
    if (!liveA && !liveB) {
      return { verdict: 'allow' }
    }

    scanConnectedComponent(graph, sideA, closedFlags, compVisitedA, queueBuf)

    // ① 去桥后两侧仍处于同一连通分量（旁路/母联并列等电位倒闸） -> 放行
    if (compVisitedA[sideB] === 1) {
      return { verdict: 'allow' }
    }

    const actionWord = nextClosed ? '合上' : '拉开'

    // 两侧各自独立带电且互不连通 -> 严禁用无灭弧能力隔离开关合环/解环
    if (liveA && liveB) {
      const breakersA = findSeriesClosedBreakersOnBranch(
        graph,
        sideA,
        closedFlags,
        compVisitedB,
        queueBuf,
        targetUuid
      )
      const breakersB = findSeriesClosedBreakersOnBranch(
        graph,
        sideB,
        closedFlags,
        compVisitedB,
        queueBuf,
        targetUuid
      )
      const conflicts = Array.from(new Set([...breakersA, ...breakersB]))
      return {
        verdict: 'block',
        ruleId: 'R1_LOAD_ISOLATOR',
        ruleName: '防带负荷拉合隔离开关',
        message: `禁止${actionWord}隔离开关「${targetMeta.name}」：刀闸两侧当前均独立带电且非等电位连通，严禁用隔离开关直接合解环或带负荷操作！`,
        suggestion:
          conflicts.length > 0
            ? `请先断开串联断路器${conflicts.map(n => `「${n}」`).join('、')}切断负荷电流后，再操作隔离开关。`
            : '请先由断路器切断回路电流后，再操作隔离开关。',
        conflictSwitchNames: conflicts
      }
    }

    // 一侧带电、另一侧不带电：扫描无电侧连通分量是否含任何负荷/主变/电机/电容电抗/电源
    const liveSide = liveA ? sideA : sideB
    const deadSide = liveA ? sideB : sideA
    const deadComp = liveA ? compVisitedB : compVisitedA
    if (liveA) {
      scanConnectedComponent(graph, deadSide, closedFlags, compVisitedB, queueBuf)
    }

    let hasLoadInDeadComp = false
    const deadSideBreakers: string[] = []
    const seenBreakers = new Set<string>()

    for (let v = 0; v < vertexCount; v++) {
      if (deadComp[v] === 0) continue
      const ownerUuid = graph.vertexOwnerUuids[v]
      if (!ownerUuid || ownerUuid === targetUuid) continue

      const cat = graph.nodeEquipmentCategories.get(ownerUuid)
      if (isLoadBearingEquipmentCategory(cat)) {
        hasLoadInDeadComp = true
      }

      const sw = graph.switches.get(ownerUuid)
      if (sw && sw.switchKind === 'breaker') {
        const swDevV = graph.vertexIndexByKey.get(`dev:${sw.uuid}`)
        // 仅当断路器本体中心顶点也在连通分量内时，说明该断路器当前处于合位导通态！
        if (swDevV !== undefined && deadComp[swDevV] === 1 && !seenBreakers.has(sw.name)) {
          seenBreakers.add(sw.name)
          deadSideBreakers.push(sw.name)
        }
      }
    }

    // ② 无电侧不含任何负荷/主变/电机/电容电抗/电源（仅连到已分断路器断口前的空载短线或空载母线） -> 放行
    if (!hasLoadInDeadComp) {
      return { verdict: 'allow' }
    }

    // ③ 存在负荷通路 -> 红牌拦截并精准点名串联的已合断路器
    let conflicts = deadSideBreakers
    if (conflicts.length === 0) {
      conflicts = findSeriesClosedBreakersOnBranch(
        graph,
        liveSide,
        closedFlags,
        compVisitedB,
        queueBuf,
        targetUuid
      )
    }
    if (conflicts.length === 0) {
      const trace = traceUpstreamSupply(
        graph,
        liveSide,
        parentVertex,
        parentSwitchIdx,
        targetUuid
      )
      conflicts = trace.closedBreakerNames
    }

    const breakerText =
      conflicts.length > 0
        ? `串联断路器${conflicts.map(n => `「${n}」`).join('、')}仍处于合位`
        : '回路中仍有带电负荷连通'
    return {
      verdict: 'block',
      ruleId: 'R1_LOAD_ISOLATOR',
      ruleName: '防带负荷拉合隔离开关',
      message: `禁止带负荷${actionWord}隔离开关「${targetMeta.name}」：${breakerText}，隔离开关无灭弧能力，带负荷操作将引发电弧短路！`,
      suggestion:
        conflicts.length > 0
          ? `请先断开断路器${conflicts.map(n => `「${n}」`).join('、')}切断负荷电流后，再${actionWord}「${targetMeta.name}」。`
          : `请先断开回路中的断路器切断负荷后，再${actionWord}「${targetMeta.name}」。`,
      conflictSwitchNames: conflicts
    }
  }

  // =========================================================================
  // 规则 4：双电源合环提示（switchKind === 'breaker' && nextClosed === true）
  // =========================================================================
  if (targetMeta.switchKind === 'breaker' && nextClosed && sides.length >= 2) {
    closedFlags[targetIdx] = 0
    runSourceEnergizationBfs(
      graph,
      closedFlags,
      energizedVisited,
      queueBuf,
      parentVertex,
      parentSwitchIdx
    )

    const liveSides: number[] = []
    for (let i = 0; i < sides.length; i++) {
      if (energizedVisited[sides[i]] === 1) {
        liveSides.push(sides[i])
      }
    }

    if (liveSides.length >= 2) {
      const firstLive = liveSides[0]
      scanConnectedComponent(graph, firstLive, closedFlags, compVisitedA, queueBuf)

      let secondDisjointLive = -1
      for (let i = 1; i < liveSides.length; i++) {
        if (compVisitedA[liveSides[i]] === 0) {
          secondDisjointLive = liveSides[i]
          break
        }
      }

      if (secondDisjointLive >= 0) {
        const trace1 = traceUpstreamSupply(
          graph,
          firstLive,
          parentVertex,
          parentSwitchIdx,
          targetUuid
        )
        const trace2 = traceUpstreamSupply(
          graph,
          secondDisjointLive,
          parentVertex,
          parentSwitchIdx,
          targetUuid
        )
        const upstreamBreakers = Array.from(
          new Set([
            ...(trace1.closedBreakerNames.slice(0, 1)),
            ...(trace2.closedBreakerNames.slice(0, 1))
          ])
        )
        return {
          verdict: 'confirm',
          ruleId: 'R4_LOOP_CLOSE',
          ruleName: '双电源合环风险确认',
          message: `断路器「${targetMeta.name}」两侧当前均独立带电且未并列，合闸将形成双电源合环运行，请确认满足同期合环条件。`,
          suggestion:
            upstreamBreakers.length > 0
              ? `核对两侧进线/主变开关${upstreamBreakers.map(n => `「${n}」`).join('、')}同频同相压差合格后确认合环，倒负荷完成后及时解环。`
              : '请确认两侧电源电压幅值、相角差与频率一致后再确认合环。',
          conflictSwitchNames: upstreamBreakers
        }
      }
    }
  }

  return { verdict: 'allow' }
}
