import type { TopologyGraph, TopologySwitchMeta } from '#core/topology/energizeTypes'
import { isLoadBearingEquipmentCategory } from '#core/topology/roleKeywords'
import {
  findSeriesClosedBreakersOnBranch,
  runSourceEnergizationBfs,
  scanConnectedComponent,
  traceUpstreamSupply,
  type SwitchInterlockResult
} from '#core/interlock/interlockBfs'

export function checkIsolatorLoadInterlock(
  graph: TopologyGraph,
  targetMeta: TopologySwitchMeta,
  targetIdx: number,
  nextClosed: boolean,
  sides: readonly number[],
  closedFlags: Uint8Array,
  energizedVisited: Uint8Array,
  compVisitedA: Uint8Array,
  compVisitedB: Uint8Array,
  queueBuf: Int32Array,
  parentVertex: Int32Array,
  parentSwitchIdx: Int32Array
): SwitchInterlockResult {
  const targetUuid = targetMeta.uuid
  closedFlags[targetIdx] = 0
  runSourceEnergizationBfs(graph, closedFlags, energizedVisited, queueBuf, parentVertex, parentSwitchIdx)

  if (sides.length < 2) return { verdict: 'allow' }

  const sideA = sides[0]
  const sideB = sides[1]
  const liveA = energizedVisited[sideA] === 1
  const liveB = energizedVisited[sideB] === 1

  if (!liveA && !liveB) return { verdict: 'allow' }

  scanConnectedComponent(graph, sideA, closedFlags, compVisitedA, queueBuf)
  if (compVisitedA[sideB] === 1) return { verdict: 'allow' }

  const actionWord = nextClosed ? '合上' : '拉开'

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

  const liveSide = liveA ? sideA : sideB
  const deadSide = liveA ? sideB : sideA
  const deadComp = liveA ? compVisitedB : compVisitedA
  if (liveA) {
    scanConnectedComponent(graph, deadSide, closedFlags, compVisitedB, queueBuf)
  }

  let hasLoadInDeadComp = false
  const deadSideBreakers: string[] = []
  const seenBreakers = new Set<string>()

  for (let v = 0; v < graph.vertexCount; v++) {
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
      if (swDevV !== undefined && deadComp[swDevV] === 1 && !seenBreakers.has(sw.name)) {
        seenBreakers.add(sw.name)
        deadSideBreakers.push(sw.name)
      }
    }
  }

  if (!hasLoadInDeadComp) return { verdict: 'allow' }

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
    const trace = traceUpstreamSupply(graph, liveSide, parentVertex, parentSwitchIdx, targetUuid)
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

export function checkBreakerLoopClose(
  graph: TopologyGraph,
  targetMeta: TopologySwitchMeta,
  targetIdx: number,
  sides: readonly number[],
  closedFlags: Uint8Array,
  energizedVisited: Uint8Array,
  compVisitedA: Uint8Array,
  queueBuf: Int32Array,
  parentVertex: Int32Array,
  parentSwitchIdx: Int32Array
): SwitchInterlockResult {
  const targetUuid = targetMeta.uuid
  closedFlags[targetIdx] = 0
  runSourceEnergizationBfs(graph, closedFlags, energizedVisited, queueBuf, parentVertex, parentSwitchIdx)

  const liveSides: number[] = []
  for (let i = 0; i < sides.length; i++) {
    if (energizedVisited[sides[i]] === 1) liveSides.push(sides[i])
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
      const trace1 = traceUpstreamSupply(graph, firstLive, parentVertex, parentSwitchIdx, targetUuid)
      const trace2 = traceUpstreamSupply(
        graph,
        secondDisjointLive,
        parentVertex,
        parentSwitchIdx,
        targetUuid
      )
      const upstreamBreakers = Array.from(
        new Set([...trace1.closedBreakerNames.slice(0, 1), ...trace2.closedBreakerNames.slice(0, 1)])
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

  return { verdict: 'allow' }
}
