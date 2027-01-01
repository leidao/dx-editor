import { getSymbolPorts, type IObject } from '#core/types'
import {
  applyAffineToPoint,
  DisjointSet,
  IDENTITY_AFFINE,
  localAffineOf,
  multiplyAffine,
  type Affine2D
} from '#core/topology/disjointSet'
import {
  getEffectiveLineRole,
  getRawLineRole,
  isEffectiveBusbar,
  type LineRole,
  type LineRoleCarrier
} from '#core/topology/lineRole'
import {
  buildWorldSegments,
  END_CLEARANCE,
  scanSegmentInteractions,
  type CollinearOverlap,
  type SegmentHit,
  type WireCrossing,
  type WorldSegment
} from '#core/topology/segmentScan'

export {
  buildWorldSegments,
  DisjointSet,
  END_CLEARANCE,
  getEffectiveLineRole,
  getRawLineRole,
  isEffectiveBusbar,
  scanSegmentInteractions,
  type CollinearOverlap,
  type LineRole,
  type LineRoleCarrier,
  type SegmentHit,
  type WireCrossing,
  type WorldSegment
}

export type DrawingTopologyReport = {
  wireNetById: Map<string, number>
  busbarNetById: Map<string, number>
  crossings: WireCrossing[]
  collinearOverlaps: CollinearOverlap[]
  openEnds: Array<{ wireId: string; side: 'start' | 'end' }>
  brokenEnds: Array<{ wireId: string; side: 'start' | 'end'; targetId: string }>
}

function isJsonPortConnection(link: unknown): link is { targetId: string; portIndex: number } {
  if (!link || typeof link !== 'object') return false
  const c = link as Record<string, unknown>
  return (
    typeof c.targetId === 'string' &&
    typeof c.portIndex === 'number' &&
    Number.isInteger(c.portIndex) &&
    c.portIndex >= 0
  )
}

function isJsonBusbarConnection(
  link: unknown
): link is { targetId: string; segmentIndex: number; ratio: number } {
  if (!link || typeof link !== 'object') return false
  const c = link as Record<string, unknown>
  return (
    typeof c.targetId === 'string' &&
    typeof c.segmentIndex === 'number' &&
    Number.isInteger(c.segmentIndex) &&
    c.segmentIndex >= 0 &&
    typeof c.ratio === 'number' &&
    Number.isFinite(c.ratio) &&
    c.ratio >= 0 &&
    c.ratio <= 1
  )
}

/**
 * 纯 JSON 级拓扑一致性分析（零 DOM/Canvas 依赖），供工程检查与纯逻辑校验复用。
 * 只检测与告警，绝不修改原图或私自合并拓扑。
 */
export function analyzeDrawingTopology(children: IObject[]): DrawingTopologyReport {
  const targets = new Map<string, IObject>()
  const wires: Array<{ node: IObject; worldMatrix: Affine2D; visible: boolean; order: number }> = []
  const busbars: Array<{ node: IObject; worldMatrix: Affine2D; visible: boolean; order: number }> = []
  let order = 0

  function collect(nodes: IObject[], parentMatrix: Affine2D, parentVisible: boolean, depth: number) {
    for (const node of nodes) {
      const worldMatrix = multiplyAffine(parentMatrix, localAffineOf(node))
      const visible =
        parentVisible && node.visible !== false && (depth > 0 || node.enableCamera !== false)
      if (node.tag === 'Img') {
        targets.set(node.uuid, node)
      } else if (node.tag === 'Line') {
        const role = getEffectiveLineRole(node)
        if (role === 'busbar') {
          targets.set(node.uuid, node)
          busbars.push({ node, worldMatrix, visible, order: order++ })
        } else if (role === 'wire') {
          wires.push({ node, worldMatrix, visible, order: order++ })
        }
      }
      if (Array.isArray(node.children) && node.children.length) {
        collect(node.children, worldMatrix, visible, depth + 1)
      }
    }
  }

  collect(children, IDENTITY_AFFINE, true, 0)

  const busbarIdxById = new Map<string, number>()
  busbars.forEach((b, i) => busbarIdxById.set(b.node.uuid, wires.length + i))

  const pinIds = new Map<string, number>()
  let totalNodes = wires.length + busbars.length
  const edges: Array<[number, number]> = []
  const openEnds: Array<{ wireId: string; side: 'start' | 'end' }> = []
  const brokenEnds: Array<{ wireId: string; side: 'start' | 'end'; targetId: string }> = []

  for (let i = 0; i < wires.length; i++) {
    const wire = wires[i].node
    const links = wire.userData?.connections ?? {}
    for (const side of ['start', 'end'] as const) {
      const link = links[side]
      if (!link) {
        openEnds.push({ wireId: wire.uuid, side })
        continue
      }
      const target = targets.get(link.targetId)
      if (target?.tag === 'Img' && isJsonPortConnection(link) && getSymbolPorts(target)[link.portIndex]) {
        const key = `${target.uuid}:${link.portIndex}`
        let pin = pinIds.get(key)
        if (pin === undefined) {
          pin = totalNodes++
          pinIds.set(key, pin)
        }
        edges.push([i, pin])
      } else if (
        target?.tag === 'Line' &&
        isEffectiveBusbar(target) &&
        isJsonBusbarConnection(link) &&
        Array.isArray(target.points) &&
        link.segmentIndex + 1 < target.points.length
      ) {
        const busIdx = busbarIdxById.get(target.uuid)
        if (busIdx !== undefined) edges.push([i, busIdx])
      } else {
        brokenEnds.push({ wireId: wire.uuid, side, targetId: String(link.targetId ?? '') })
      }
    }
  }

  const dsu = new DisjointSet(totalNodes)
  for (const [a, b] of edges) dsu.union(a, b)

  const rootToNet = new Map<number, number>()
  let nextNetId = 1
  const getNetId = (rootIdx: number) => {
    let id = rootToNet.get(rootIdx)
    if (id === undefined) {
      id = nextNetId++
      rootToNet.set(rootIdx, id)
    }
    return id
  }

  const wireNetById = new Map<string, number>()
  const busbarNetById = new Map<string, number>()
  const visibleItems: Array<{
    owner: IObject
    id: string
    name: string
    role: 'wire' | 'busbar'
    netId: number
    order: number
    lineWidth: number
    points: [number, number][]
  }> = []

  const toWorldPoints = (node: IObject, matrix: Affine2D): [number, number][] => {
    if (!Array.isArray(node.points)) return []
    const out: [number, number][] = []
    for (const pt of node.points) {
      if (!Array.isArray(pt) || pt.length < 2) continue
      out.push(applyAffineToPoint(matrix, pt[0], pt[1]))
    }
    return out
  }

  for (let i = 0; i < wires.length; i++) {
    const entry = wires[i]
    const netId = getNetId(dsu.find(i))
    wireNetById.set(entry.node.uuid, netId)
    if (!entry.visible) continue
    const pts = toWorldPoints(entry.node, entry.worldMatrix)
    if (pts.length >= 2) {
      visibleItems.push({
        owner: entry.node,
        id: entry.node.uuid,
        name: entry.node.name || '导线',
        role: 'wire',
        netId,
        order: entry.order,
        lineWidth: typeof entry.node.style?.lineWidth === 'number' ? entry.node.style.lineWidth : 2,
        points: pts
      })
    }
  }

  for (let i = 0; i < busbars.length; i++) {
    const entry = busbars[i]
    const netId = getNetId(dsu.find(wires.length + i))
    busbarNetById.set(entry.node.uuid, netId)
    if (!entry.visible) continue
    const pts = toWorldPoints(entry.node, entry.worldMatrix)
    if (pts.length >= 2) {
      visibleItems.push({
        owner: entry.node,
        id: entry.node.uuid,
        name: entry.node.name || '母线',
        role: 'busbar',
        netId,
        order: entry.order,
        lineWidth: typeof entry.node.style?.lineWidth === 'number' ? entry.node.style.lineWidth : 6,
        points: pts
      })
    }
  }

  const segments = buildWorldSegments(visibleItems)
  const { hits, overlaps } = scanSegmentInteractions(segments)
  const crossings: WireCrossing[] = hits.map(hit => ({
    overWireId: hit.over.id,
    underLineId: hit.under.id,
    underRole: hit.under.role,
    segmentIndex: hit.over.segIndex,
    worldPoint: [hit.wx, hit.wy],
    overNetId: hit.over.netId,
    underNetId: hit.under.netId
  }))

  return {
    wireNetById,
    busbarNetById,
    crossings,
    collinearOverlaps: overlaps,
    openEnds,
    brokenEnds
  }
}
