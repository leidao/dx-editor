import type { TopologyGraph, TopologySwitchMeta } from '#core/topology/energizeTypes'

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

export function runSourceEnergizationBfs(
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

export function scanConnectedComponent(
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

export function traceUpstreamSupply(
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
      const sw: TopologySwitchMeta | undefined = switchList[swIdx]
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

export function findSeriesClosedBreakersOnBranch(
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
    if (u !== seedVertex && cat === 'busbar') continue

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
