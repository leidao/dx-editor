import type {
  InferredTopologyRole,
  TopologyEquipmentCategory,
  TopologyGraph,
  TopologySourceTier,
  TopologySwitchMeta
} from '#core/topology/energizeTypes'

export type RawDirectedEdge = {
  from: number
  to: number
  switchIdx: number
}

export type CsrAssemblyInput = {
  vertexKeys: string[]
  vertexOwnerUuids: (string | undefined)[]
  vertexIndexByKey: Map<string, number>
  conductiveUuids: Set<string>
  conductiveUuidList: string[]
  conductiveRepVertices: number[]
  switches: Map<string, TopologySwitchMeta>
  switchList: TopologySwitchMeta[]
  sources: Set<string>
  sourceSeedVertexList: number[]
  nodeRoles: Map<string, InferredTopologyRole>
  nodeEquipmentCategories: Map<string, TopologyEquipmentCategory>
  rawEdges: RawDirectedEdge[]
  explicitSourceCount: number
  primarySourceCount: number
  microgridSourceCount: number
  imgPortVerticesByUuid: Map<string, number[]>
  singlePortSwitchWires: Map<string, number[]>
  entityPrimaryBuckets: Map<string, string[]>
  entitySwitchBuckets: Map<string, string[]>
  entitySourceBuckets: Map<string, string[]>
  entityWireBuckets: Map<string, string[]>
}

export function assembleTopologyCsrGraph(input: CsrAssemblyInput): TopologyGraph {
  const {
    vertexKeys,
    vertexOwnerUuids,
    vertexIndexByKey,
    conductiveUuids,
    conductiveUuidList,
    conductiveRepVertices,
    switches,
    switchList,
    sources,
    sourceSeedVertexList,
    nodeRoles,
    nodeEquipmentCategories,
    rawEdges,
    explicitSourceCount,
    primarySourceCount,
    microgridSourceCount,
    imgPortVerticesByUuid,
    singlePortSwitchWires,
    entityPrimaryBuckets,
    entitySwitchBuckets,
    entitySourceBuckets,
    entityWireBuckets
  } = input

  const vertexCount = vertexKeys.length
  const edgeCount = rawEdges.length
  const headOffset = new Int32Array(vertexCount + 1)
  for (let i = 0; i < edgeCount; i++) headOffset[rawEdges[i].from + 1]++
  for (let v = 0; v < vertexCount; v++) headOffset[v + 1] += headOffset[v]
  const edgeTo = new Int32Array(edgeCount)
  const edgeSwitchIdx = new Int32Array(edgeCount)
  const cursor = new Int32Array(headOffset)
  for (let i = 0; i < edgeCount; i++) {
    const e = rawEdges[i]
    const pos = cursor[e.from]++
    edgeTo[pos] = e.to
    edgeSwitchIdx[pos] = e.switchIdx
  }

  const sourceTier: TopologySourceTier =
    explicitSourceCount > 0
      ? 'explicit'
      : primarySourceCount > 0
        ? 'primary'
        : microgridSourceCount > 0
          ? 'microgrid'
          : 'none'

  const switchTerminalSides = new Map<string, readonly number[]>()
  for (const sw of switchList) {
    const portVertices = imgPortVerticesByUuid.get(sw.uuid)
    if (!portVertices) continue
    if (portVertices.length >= 2) {
      switchTerminalSides.set(sw.uuid, [...portVertices])
    } else if (portVertices.length === 1) {
      const extWires = singlePortSwitchWires.get(sw.uuid)
      switchTerminalSides.set(sw.uuid, extWires ? [...extWires] : [...portVertices])
    } else {
      switchTerminalSides.set(sw.uuid, [])
    }
  }

  const entityRepresentativeUuids = new Map<string, readonly string[]>()
  const allEntityKeys = new Set<string>([
    ...entityPrimaryBuckets.keys(),
    ...entitySwitchBuckets.keys(),
    ...entitySourceBuckets.keys(),
    ...entityWireBuckets.keys()
  ])
  for (const entId of allEntityKeys) {
    const reps =
      entityPrimaryBuckets.get(entId) ??
      entitySwitchBuckets.get(entId) ??
      entitySourceBuckets.get(entId) ??
      entityWireBuckets.get(entId) ??
      []
    if (reps.length > 0) entityRepresentativeUuids.set(entId, reps)
  }

  return {
    vertexCount,
    vertexKeys,
    vertexIndexByKey,
    conductiveUuids,
    switches,
    sources,
    sourceTier,
    nodeRoles,
    nodeEquipmentCategories,
    vertexOwnerUuids,
    switchTerminalSides,
    entityRepresentativeUuids,
    _csr: {
      headOffset,
      edgeTo,
      edgeSwitchIdx,
      sourceSeedVertices: Int32Array.from(sourceSeedVertexList),
      switchList,
      switchClosedBuf: new Uint8Array(switchList.length),
      conductiveUuidList,
      conductiveRepVertex: Int32Array.from(conductiveRepVertices),
      visitedBuf: new Uint8Array(vertexCount),
      queueBuf: new Int32Array(vertexCount)
    }
  }
}
