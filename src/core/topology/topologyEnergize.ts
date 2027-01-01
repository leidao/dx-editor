import type {
  EnergizationResult,
  InferredTopologyRole,
  InferTopologyRoleOptions,
  TopologyEquipmentCategory,
  TopologyGraph,
  TopologySourceTier,
  TopologySwitchKind,
  TopologySwitchMeta
} from '#core/topology/energizeTypes'
import { inferTopologyRole } from '#core/topology/inferRole'
import { classifySwitchKind, isLoadBearingEquipmentCategory } from '#core/topology/roleKeywords'
import { buildTopologyGraph } from '#core/topology/topologyGraph'

export {
  buildTopologyGraph,
  classifySwitchKind,
  inferTopologyRole,
  isLoadBearingEquipmentCategory,
  type EnergizationResult,
  type InferredTopologyRole,
  type InferTopologyRoleOptions,
  type TopologyEquipmentCategory,
  type TopologyGraph,
  type TopologySourceTier,
  type TopologySwitchKind,
  type TopologySwitchMeta
}

function defaultResolveSwitchClosed(sw: TopologySwitchMeta): boolean {
  return sw.defaultClosed
}

/**
 * 基于预分配 Uint8Array 与紧凑整型队列执行多源队列 BFS 带电推演。
 */
export function evaluateEnergization(
  graph: TopologyGraph,
  resolveSwitchClosed: (sw: TopologySwitchMeta) => boolean = defaultResolveSwitchClosed
): EnergizationResult {
  const {
    headOffset,
    edgeTo,
    edgeSwitchIdx,
    sourceSeedVertices,
    switchList,
    switchClosedBuf,
    conductiveUuidList,
    conductiveRepVertex,
    visitedBuf,
    queueBuf
  } = graph._csr

  const switchStates = new Map<string, boolean>()
  for (let i = 0; i < switchList.length; i++) {
    const sw = switchList[i]
    const closed = Boolean(resolveSwitchClosed(sw))
    switchClosedBuf[i] = closed ? 1 : 0
    switchStates.set(sw.uuid, closed)
  }

  const sourceCount = graph.sources.size
  const totalConductiveCount = conductiveUuidList.length
  const energizedUuids = new Set<string>()
  const deEnergizedUuids = new Set<string>()

  if (sourceCount === 0 || totalConductiveCount === 0) {
    for (let i = 0; i < totalConductiveCount; i++) {
      deEnergizedUuids.add(conductiveUuidList[i])
    }
    return {
      energizedUuids,
      deEnergizedUuids,
      switchStates,
      sourceCount,
      energizedCount: 0,
      totalConductiveCount,
      hasSources: sourceCount > 0
    }
  }

  visitedBuf.fill(0)
  let qHead = 0
  let qTail = 0

  for (let i = 0; i < sourceSeedVertices.length; i++) {
    const seed = sourceSeedVertices[i]
    if (visitedBuf[seed] === 0) {
      visitedBuf[seed] = 1
      queueBuf[qTail++] = seed
    }
  }

  while (qHead < qTail) {
    const u = queueBuf[qHead++]
    const start = headOffset[u]
    const end = headOffset[u + 1]
    for (let e = start; e < end; e++) {
      const gateIdx = edgeSwitchIdx[e]
      if (gateIdx >= 0 && switchClosedBuf[gateIdx] === 0) continue
      const v = edgeTo[e]
      if (visitedBuf[v] === 0) {
        visitedBuf[v] = 1
        queueBuf[qTail++] = v
      }
    }
  }

  for (let i = 0; i < totalConductiveCount; i++) {
    const uuid = conductiveUuidList[i]
    if (visitedBuf[conductiveRepVertex[i]] === 1) {
      energizedUuids.add(uuid)
    } else {
      deEnergizedUuids.add(uuid)
    }
  }

  return {
    energizedUuids,
    deEnergizedUuids,
    switchStates,
    sourceCount,
    energizedCount: energizedUuids.size,
    totalConductiveCount,
    hasSources: true
  }
}

export function isTopologyTargetEnergized(
  graph: TopologyGraph,
  result: EnergizationResult,
  uuidOrEntityId: string
): boolean {
  const key = typeof uuidOrEntityId === 'string' ? uuidOrEntityId.trim() : ''
  if (!key) return true
  if (graph.conductiveUuids.has(key)) {
    return result.energizedUuids.has(key)
  }
  const reps = graph.entityRepresentativeUuids.get(key)
  if (!reps || reps.length === 0) {
    return true
  }
  for (let i = 0; i < reps.length; i++) {
    if (result.energizedUuids.has(reps[i])) return true
  }
  return false
}
