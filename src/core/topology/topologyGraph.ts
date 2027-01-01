import { isPlainObject, type IObject, type Project } from '#core/types'
import type {
  InferredTopologyRole,
  TopologyEquipmentCategory,
  TopologyGraph,
  TopologySwitchMeta
} from '#core/topology/energizeTypes'
import { inferRoleInternal } from '#core/topology/inferRole'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import { classifyEquipmentCategory, classifySwitchKind } from '#core/topology/roleKeywords'
import { assembleTopologyCsrGraph, type RawDirectedEdge } from '#core/topology/topologyCsr'

type CollectedBus = {
  obj: IObject
  uuid: string
  busVertex: number
  segmentCount: number
  explicitRole: InferredTopologyRole | null
}

type CollectedWire = {
  obj: IObject
  uuid: string
  wireVertex: number
}

type CollectedImg = {
  obj: IObject
  uuid: string
  devVertex: number
  portVertices: number[]
  initialRole: InferredTopologyRole
}

/**
 * 构建当前页结构化端子级拓扑图（仅依据 wire.userData.connections.{start, end}，零几何相交建边）。
 */
export function buildTopologyGraph(children: IObject[], project?: Project): TopologyGraph {
  const pointsById = project?.points?.length ? new Map(project.points.map(pt => [pt.id, pt])) : undefined
  const entitiesById = project?.entities?.length ? new Map(project.entities.map(ent => [ent.id, ent])) : undefined

  const vertexKeys: string[] = []
  const vertexOwnerUuids: (string | undefined)[] = []
  const vertexIndexByKey = new Map<string, number>()
  const allocVertex = (key: string, ownerUuid?: string): number => {
    const idx = vertexKeys.length
    vertexKeys.push(key)
    vertexOwnerUuids.push(ownerUuid)
    vertexIndexByKey.set(key, idx)
    return idx
  }

  const conductiveUuids = new Set<string>()
  const conductiveUuidList: string[] = []
  const conductiveRepVertices: number[] = []
  const registerConductive = (uuid: string, repVertex: number) => {
    conductiveUuids.add(uuid)
    conductiveUuidList.push(uuid)
    conductiveRepVertices.push(repVertex)
  }

  const buses = new Map<string, CollectedBus>()
  const wires: CollectedWire[] = []
  const imgs = new Map<string, CollectedImg>()
  let explicitSourceCount = 0
  let primarySourceCount = 0

  const collectTree = (nodes: unknown, depth: number) => {
    if (!Array.isArray(nodes)) return
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i] as IObject
      if (!node || typeof node !== 'object') continue
      if (node.visible === false) continue
      if (depth === 0 && node.enableCamera === false) continue

      const tag = node.tag
      if (tag === 'Group' || tag === 'Box') {
        collectTree(node.children, depth + 1)
        continue
      }

      const uuid = typeof node.uuid === 'string' ? node.uuid : ''
      if (!uuid || conductiveUuids.has(uuid)) continue

      if (tag === 'Line') {
        const lineRole = getEffectiveLineRole(node)
        if (lineRole === 'drawing') continue
        if (lineRole === 'busbar') {
          const busVertex = allocVertex(`bus:${uuid}`, uuid)
          registerConductive(uuid, busVertex)
          const pts = Array.isArray(node.points) ? node.points : []
          const explicitRole = inferRoleInternal(node, pointsById, entitiesById, false)
          if (explicitRole?.role === 'source') explicitSourceCount++
          buses.set(uuid, {
            obj: node,
            uuid,
            busVertex,
            segmentCount: Math.max(0, pts.length - 1),
            explicitRole
          })
        } else {
          const wireVertex = allocVertex(`wire:${uuid}`, uuid)
          registerConductive(uuid, wireVertex)
          wires.push({ obj: node, uuid, wireVertex })
        }
        continue
      }

      if (tag === 'Img') {
        const initialRole = inferRoleInternal(node, pointsById, entitiesById, false)
        if (!initialRole) continue
        const devVertex = allocVertex(`dev:${uuid}`, uuid)
        registerConductive(uuid, devVertex)
        const rawPorts =
          isPlainObject(node.userData) && Array.isArray(node.userData.ellipseData)
            ? node.userData.ellipseData
            : []
        const portVertices = new Array<number>(rawPorts.length)
        for (let p = 0; p < rawPorts.length; p++) {
          portVertices[p] = allocVertex(`port:${uuid}:${p}`, uuid)
        }
        if (initialRole.role === 'source') {
          if (initialRole.sourceTier === 'explicit') explicitSourceCount++
          else if (initialRole.sourceTier === 'primary') primarySourceCount++
        }
        imgs.set(uuid, { obj: node, uuid, devVertex, portVertices, initialRole })
      }
    }
  }

  collectTree(children, 0)
  const allowMicrogrid = explicitSourceCount === 0 && primarySourceCount === 0

  const switches = new Map<string, TopologySwitchMeta>()
  const switchList: TopologySwitchMeta[] = []
  const switchIndexByUuid = new Map<string, number>()
  const sources = new Set<string>()
  const sourceSeedVertexList: number[] = []
  const nodeRoles = new Map<string, InferredTopologyRole>()
  const nodeEquipmentCategories = new Map<string, TopologyEquipmentCategory>()
  const singlePortSwitchWires = new Map<string, number[]>()
  const entityPrimaryBuckets = new Map<string, string[]>()
  const entitySwitchBuckets = new Map<string, string[]>()
  const entitySourceBuckets = new Map<string, string[]>()
  const entityWireBuckets = new Map<string, string[]>()
  const rawEdges: RawDirectedEdge[] = []

  const pushBucket = (map: Map<string, string[]>, key: string, uuid: string) => {
    const arr = map.get(key)
    if (arr) arr.push(uuid)
    else map.set(key, [uuid])
  }
  const addUndirectedEdge = (u: number, v: number, switchIdx = -1) => {
    rawEdges.push({ from: u, to: v, switchIdx })
    rawEdges.push({ from: v, to: u, switchIdx })
  }
  const addDirectedEdge = (from: number, to: number, switchIdx = -1) => {
    rawEdges.push({ from, to, switchIdx })
  }

  let microgridSourceCount = 0

  for (const bus of buses.values()) {
    const busEntityId =
      isPlainObject(bus.obj.userData) && typeof bus.obj.userData.entityId === 'string'
        ? bus.obj.userData.entityId.trim()
        : ''
    if (busEntityId) {
      pushBucket(
        bus.explicitRole?.role === 'source' ? entitySourceBuckets : entityPrimaryBuckets,
        busEntityId,
        bus.uuid
      )
    }
    nodeEquipmentCategories.set(bus.uuid, bus.explicitRole?.role === 'source' ? 'source' : 'busbar')
    if (!bus.explicitRole) continue
    nodeRoles.set(bus.uuid, bus.explicitRole)
    if (bus.explicitRole.role === 'source') {
      sources.add(bus.uuid)
      sourceSeedVertexList.push(bus.busVertex)
    }
  }

  for (const entry of imgs.values()) {
    let resolvedRole = entry.initialRole
    if (allowMicrogrid && resolvedRole.microgridCandidate && resolvedRole.autoDetected) {
      resolvedRole = {
        role: 'source',
        autoDetected: true,
        sourceTier: 'microgrid',
        microgridCandidate: true
      }
      microgridSourceCount++
    }
    nodeRoles.set(entry.uuid, resolvedRole)

    const ud = isPlainObject(entry.obj.userData) ? entry.obj.userData : {}
    const symbolId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
    const widget = typeof ud.widget === 'string' ? ud.widget.trim() : ''
    const name = typeof entry.obj.name === 'string' ? entry.obj.name.trim() : ''
    const entityId = typeof ud.entityId === 'string' ? ud.entityId.trim() : ''
    const entity = entityId ? entitiesById?.get(entityId) : undefined
    const isJunction = ud.junction === true

    nodeEquipmentCategories.set(
      entry.uuid,
      classifyEquipmentCategory(symbolId, name, resolvedRole, isJunction, entity)
    )

    if (entityId && !isJunction) {
      if (resolvedRole.role === 'passthrough' || resolvedRole.role === 'isolate') {
        pushBucket(entityPrimaryBuckets, entityId, entry.uuid)
      } else if (resolvedRole.role === 'switch') {
        pushBucket(entitySwitchBuckets, entityId, entry.uuid)
      } else if (resolvedRole.role === 'source') {
        pushBucket(entitySourceBuckets, entityId, entry.uuid)
      }
    }

    const { devVertex, portVertices } = entry
    if (resolvedRole.role === 'source') {
      if (!resolvedRole.isGroundingSwitch) {
        sources.add(entry.uuid)
        sourceSeedVertexList.push(devVertex)
      }
      for (let p = 0; p < portVertices.length; p++) addUndirectedEdge(portVertices[p], devVertex, -1)
    } else if (resolvedRole.role === 'passthrough') {
      for (let p = 0; p < portVertices.length; p++) addUndirectedEdge(portVertices[p], devVertex, -1)
    } else if (resolvedRole.role === 'isolate') {
      for (let p = 0; p < portVertices.length; p++) addDirectedEdge(portVertices[p], devVertex, -1)
    } else if (resolvedRole.role === 'switch') {
      const switchIdx = switchList.length
      const resolvedSwitchKind =
        resolvedRole.switchKind ?? classifySwitchKind(widget, symbolId, name, entity)
      const meta: TopologySwitchMeta = {
        uuid: entry.uuid,
        name: name || entry.uuid,
        switchKind: resolvedSwitchKind,
        ...(resolvedRole.closedPointId ? { closedPointId: resolvedRole.closedPointId } : {}),
        defaultClosed: resolvedRole.defaultClosed ?? true,
        autoDetected: resolvedRole.autoDetected,
        ...(resolvedRole.isGroundingSwitch || resolvedSwitchKind === 'grounding'
          ? { isGroundingSwitch: true }
          : {})
      }
      switchList.push(meta)
      switches.set(entry.uuid, meta)
      switchIndexByUuid.set(entry.uuid, switchIdx)
      for (let p = 0; p < portVertices.length; p++) addUndirectedEdge(portVertices[p], devVertex, switchIdx)
    }
  }

  for (let i = 0; i < wires.length; i++) {
    const { obj: wireObj, uuid: wireUuid, wireVertex } = wires[i]
    nodeEquipmentCategories.set(wireUuid, 'wire')
    const userData = isPlainObject(wireObj.userData) ? wireObj.userData : undefined
    const wireEntityId =
      userData && typeof userData.entityId === 'string' ? userData.entityId.trim() : ''
    if (wireEntityId) pushBucket(entityWireBuckets, wireEntityId, wireUuid)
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

  const imgPortVerticesByUuid = new Map<string, number[]>()
  for (const [uuid, entry] of imgs.entries()) {
    imgPortVerticesByUuid.set(uuid, entry.portVertices)
  }

  return assembleTopologyCsrGraph({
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
  })
}
