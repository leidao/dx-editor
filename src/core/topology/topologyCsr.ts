import { isPlainObject, type IObject } from '#core/types'
import type {
  InferredTopologyRole,
  TopologyEquipmentCategory,
  TopologyGraph,
  TopologySourceTier,
  TopologySwitchMeta
} from '#core/topology/energizeTypes'

export type CollectedBus = {
  obj: IObject
  uuid: string
  busVertex: number
  segmentCount: number
  explicitRole: InferredTopologyRole | null
}

export type CollectedWire = {
  obj: IObject
  uuid: string
  wireVertex: number
}

export type CollectedImg = {
  obj: IObject
  uuid: string
  devVertex: number
  portVertices: number[]
  initialRole: InferredTopologyRole
}

export function connectTopologyWireEndpoints(params: {
  wires: readonly CollectedWire[]
  imgs: ReadonlyMap<string, CollectedImg>
  buses: ReadonlyMap<string, CollectedBus>
  nodeRoles: ReadonlyMap<string, InferredTopologyRole>
  switchIndexByUuid: ReadonlyMap<string, number>
  singlePortSwitchWires: Map<string, number[]>
  nodeEquipmentCategories: Map<string, TopologyEquipmentCategory>
  entityWireBuckets: Map<string, string[]>
  addDirectedEdge: (from: number, to: number, switchIdx: number) => void
  addUndirectedEdge: (a: number, b: number, switchIdx: number) => void
}): void {
  const {
    wires, imgs, buses, nodeRoles, switchIndexByUuid, singlePortSwitchWires,
    nodeEquipmentCategories, entityWireBuckets, addDirectedEdge, addUndirectedEdge
  } = params

  for (let i = 0; i < wires.length; i++) {
    const { obj: wireObj, uuid: wireUuid, wireVertex } = wires[i]
    nodeEquipmentCategories.set(wireUuid, 'wire')
    const userData = isPlainObject(wireObj.userData) ? wireObj.userData : undefined
    const wireEntityId =
      userData && typeof userData.entityId === 'string' ? userData.entityId.trim() : ''
    if (wireEntityId) {
      const list = entityWireBuckets.get(wireEntityId)
      if (list) list.push(wireUuid)
      else entityWireBuckets.set(wireEntityId, [wireUuid])
    }
    const connections = userData && isPlainObject(userData.connections) ? userData.connections : undefined
    if (!connections) continue

    for (const side of ['start', 'end'] as const) {
      const link = connections[side]
      if (!isPlainObject(link)) continue
      const targetId = typeof link.targetId === 'string' ? link.targetId : ''
      if (!targetId || targetId === wireUuid) continue

      if ('portIndex' in link && link.portIndex !== undefined) {
        if ('segmentIndex' in link || 'ratio' in link) continue
        const portIndex = link.portIndex
        if (typeof portIndex !== 'number' || !Number.isInteger(portIndex) || portIndex < 0) continue
        const targetImg = imgs.get(targetId)
        if (!targetImg || portIndex >= targetImg.portVertices.length) continue
        const portVertex = targetImg.portVertices[portIndex]
        const targetRole = nodeRoles.get(targetId)
        if (targetRole?.role === 'isolate') {
          addDirectedEdge(wireVertex, portVertex, -1)
        } else if (targetRole?.role === 'switch' && targetImg.portVertices.length === 1) {
          const switchIdx = switchIndexByUuid.get(targetId) ?? -1
          addUndirectedEdge(wireVertex, portVertex, switchIdx)
          const existing = singlePortSwitchWires.get(targetId)
          if (existing) {
            if (!existing.includes(wireVertex)) existing.push(wireVertex)
          } else {
            singlePortSwitchWires.set(targetId, [wireVertex])
          }
        } else {
          addUndirectedEdge(wireVertex, portVertex, -1)
        }
      } else {
        const segIdx = link.segmentIndex
        const ratio = link.ratio
        if (
          typeof segIdx !== 'number' ||
          !Number.isInteger(segIdx) ||
          segIdx < 0 ||
          typeof ratio !== 'number' ||
          !Number.isFinite(ratio) ||
          ratio < 0 ||
          ratio > 1
        ) {
          continue
        }
        const targetBus = buses.get(targetId)
        if (!targetBus) continue
        if (targetBus.segmentCount > 0 && segIdx >= targetBus.segmentCount) continue
        if (targetBus.explicitRole?.role === 'isolate') {
          addDirectedEdge(wireVertex, targetBus.busVertex, -1)
        } else {
          addUndirectedEdge(wireVertex, targetBus.busVertex, -1)
        }
      }
    }
  }
}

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
