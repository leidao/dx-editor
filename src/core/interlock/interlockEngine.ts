import type { TopologyGraph, TopologySwitchMeta } from '#core/topology/energizeTypes'
import {
  runSourceEnergizationBfs,
  scanConnectedComponent,
  traceUpstreamSupply,
  type InterlockRuleId,
  type InterlockVerdict,
  type SwitchInterlockResult
} from '#core/interlock/interlockBfs'
import { checkBreakerLoopClose, checkIsolatorLoadInterlock } from '#core/interlock/interlockRules'

export { type InterlockRuleId, type InterlockVerdict, type SwitchInterlockResult }

function defaultResolveCurrentClosed(sw: TopologySwitchMeta): boolean {
  return sw.defaultClosed
}

/**
 * 纯函数电气五防闭锁规则校验引擎（零副作用，单次耗时 < 1ms）。
 */
export function evaluateSwitchInterlock(
  graph: TopologyGraph,
  targetUuid: string,
  nextClosed: boolean,
  resolveCurrentClosed: (sw: TopologySwitchMeta) => boolean = defaultResolveCurrentClosed
): SwitchInterlockResult {
  const targetMeta = graph.switches.get(targetUuid)
  if (!targetMeta || targetMeta.switchKind === 'nonElectrical') {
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
    if (sw.uuid === targetUuid) targetIdx = i
    closedFlags[i] = resolveCurrentClosed(sw) ? 1 : 0
  }
  if (targetIdx < 0) return { verdict: 'allow' }

  const energizedVisited = new Uint8Array(vertexCount)
  const compVisitedA = new Uint8Array(vertexCount)
  const compVisitedB = new Uint8Array(vertexCount)
  const queueBuf = new Int32Array(vertexCount)
  const parentVertex = new Int32Array(vertexCount)
  const parentSwitchIdx = new Int32Array(vertexCount)

  const sides = graph.switchTerminalSides.get(targetUuid) ?? []

  if (targetMeta.switchKind === 'grounding') {
    if (!nextClosed) return { verdict: 'allow' }
    closedFlags[targetIdx] = 0
    runSourceEnergizationBfs(graph, closedFlags, energizedVisited, queueBuf, parentVertex, parentSwitchIdx)

    let liveSideVertex = -1
    for (let i = 0; i < sides.length; i++) {
      if (energizedVisited[sides[i]] === 1) {
        liveSideVertex = sides[i]
        break
      }
    }

    if (liveSideVertex >= 0) {
      const trace = traceUpstreamSupply(graph, liveSideVertex, parentVertex, parentSwitchIdx, targetUuid)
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

  if (nextClosed) {
    closedFlags[targetIdx] = 0
    runSourceEnergizationBfs(graph, closedFlags, energizedVisited, queueBuf)
    const preLiveGrounding = new Set<string>()
    for (let i = 0; i < switchList.length; i++) {
      const sw = switchList[i]
      if (sw.switchKind === 'grounding' && closedFlags[i] === 1) {
        const devV = graph.vertexIndexByKey.get(`dev:${sw.uuid}`)
        if (devV !== undefined && energizedVisited[devV] === 1) preLiveGrounding.add(sw.uuid)
      }
    }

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

  if (targetMeta.switchKind === 'isolator') {
    return checkIsolatorLoadInterlock(
      graph,
      targetMeta,
      targetIdx,
      nextClosed,
      sides,
      closedFlags,
      energizedVisited,
      compVisitedA,
      compVisitedB,
      queueBuf,
      parentVertex,
      parentSwitchIdx
    )
  }

  if (targetMeta.switchKind === 'breaker' && nextClosed && sides.length >= 2) {
    return checkBreakerLoopClose(
      graph,
      targetMeta,
      targetIdx,
      sides,
      closedFlags,
      energizedVisited,
      compVisitedA,
      queueBuf,
      parentVertex,
      parentSwitchIdx
    )
  }

  return { verdict: 'allow' }
}
