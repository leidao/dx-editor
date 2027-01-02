import {
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  separateParallelWireLanes,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type ParallelWireInput,
  type RoutingConfig
} from '#core/topology/parallelLanes'
import {
  analyzeDrawingTopology,
  buildWorldSegments,
  END_CLEARANCE,
  scanSegmentInteractions,
  type CollinearOverlap,
  type DrawingTopologyReport,
  type WireCrossing,
  type WorldSegment
} from '#core/topology/topologyCore'
import { Group, Line, Matrix3, Vector2 } from '@/dxCanvas'
import type { LineJumpArc } from '@/dxCanvas/objects/Line'
import {
  buildElectricalNets,
  isWorldVisibleInRoot,
  type ElectricalNet,
  type WireTopology
} from './wireElectricalNets'
import {
  getLineRole,
  isBusbarConnection,
  isPortConnection,
  type WireConnection,
  type WireConnections
} from './wirePortSpatial'

export {
  analyzeDrawingTopology,
  buildElectricalNets,
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  separateParallelWireLanes,
  type CollinearOverlap,
  type DrawingTopologyReport,
  type ElectricalNet,
  type LineJumpArc,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type RoutingConfig,
  type WireCrossing,
  type WireTopology
}

const ARC_SEGMENTS = 8
const MERGE_GAP = 2

function buildJumpArcsForSegment(
  seg: WorldSegment<Line>,
  positions: number[],
  invWorldMatrix: Matrix3
): LineJumpArc[] {
  positions.sort((a, b) => a - b)
  const baseRadius = Math.max(5, Math.min(8, (seg.lineWidth || 2) * 2.2 + 2.5))

  const intervals: Array<{ start: number; end: number }> = []
  for (const s of positions) {
    const start = Math.max(END_CLEARANCE, s - baseRadius)
    const end = Math.min(seg.len - END_CLEARANCE, s + baseRadius)
    if (end - start < 2) continue
    const prev = intervals[intervals.length - 1]
    if (prev && start <= prev.end + MERGE_GAP) {
      prev.end = Math.max(prev.end, end)
    } else {
      intervals.push({ start, end })
    }
  }
  if (!intervals.length) return []

  const ux = seg.dx / seg.len
  const uy = seg.dy / seg.len
  let nx = -uy
  let ny = ux
  if (Math.abs(ux) >= Math.abs(uy)) {
    if (ny > 0) {
      nx = -nx
      ny = -ny
    }
  } else if (nx < 0) {
    nx = -nx
    ny = -ny
  }

  const tmp = new Vector2()
  const arcs: LineJumpArc[] = []
  for (const { start, end } of intervals) {
    const mid = (start + end) / 2
    const halfSpan = (end - start) / 2
    const arcHeight = Math.min(baseRadius * 1.15, halfSpan)
    const pts: [number, number][] = []
    for (let k = 0; k <= ARC_SEGMENTS; k++) {
      const angle = (Math.PI * k) / ARC_SEGMENTS
      const along = mid - halfSpan * Math.cos(angle)
      const lift = arcHeight * Math.sin(angle)
      const wx = seg.x1 + ux * along + nx * lift
      const wy = seg.y1 + uy * along + ny * lift
      tmp.set(wx, wy).applyMatrix3(invWorldMatrix)
      pts.push([tmp.x, tmp.y])
    }
    arcs.push({ segmentIndex: seg.segIndex, points: pts })
  }
  return arcs
}

function anchorKeyOf(link?: WireConnection): string | undefined {
  if (!link) return undefined
  if (isPortConnection(link)) return `img:${link.targetId}:${link.portIndex}`
  if (isBusbarConnection(link)) {
    return `bus:${link.targetId}:${link.segmentIndex}:${Math.round(link.ratio * 10000)}`
  }
  return undefined
}

export function computeWireCrossings(
  root: Group,
  existingTopology?: WireTopology,
  options?: ParallelLaneOptions
) {
  const topology = existingTopology ?? buildElectricalNets(root)
  const visibleLines: Array<{
    owner: Line
    id: string
    name: string
    role: 'wire' | 'busbar'
    netId: number
    order: number
    lineWidth: number
    points: [number, number][]
  }> = []
  const parallelInputs: ParallelWireInput[] = []
  const allWires: Line[] = []
  let order = 0

  root.traverse(node => {
    if (!(node instanceof Line)) return
    const role = getLineRole(node)
    if (role !== 'wire' && role !== 'busbar') return
    if (role === 'wire') allWires.push(node)
    if (!isWorldVisibleInRoot(node, root)) return
    const netId = role === 'wire' ? topology.wireNet.get(node) : topology.busbarNet.get(node)
    if (netId === undefined) return
    const matrix = node.worldMatrix
    const worldPoints: [number, number][] = []
    const p = new Vector2()
    node.forEachPoint((x, y) => {
      p.set(x, y).applyMatrix3(matrix)
      worldPoints.push([p.x, p.y])
    })
    if (worldPoints.length < 2) return
    const currentOrder = order++
    visibleLines.push({
      owner: node,
      id: node.uuid,
      name: node.name || '导线',
      role,
      netId,
      order: currentOrder,
      lineWidth: node.style.lineWidth ?? 2,
      points: worldPoints
    })
    if (role === 'wire') {
      const links: WireConnections = node.userData?.connections ?? {}
      parallelInputs.push({
        id: node.uuid,
        netId,
        order: currentOrder,
        points: worldPoints,
        lineWidth: node.style.lineWidth ?? 2,
        startAnchorKey: anchorKeyOf(links.start),
        endAnchorKey: anchorKeyOf(links.end)
      })
    }
  })

  const effectiveOptions: ParallelLaneOptions = {
    ...resolveRoutingConfig(options, DEFAULT_ROUTING_CONFIG),
    collinearTolerance: options?.collinearTolerance,
    minOverlapLength: options?.minOverlapLength,
    frameBudgetMs: options?.frameBudgetMs,
    degradeWireThreshold: options?.degradeWireThreshold,
    interactive: options?.interactive,
    now: options?.now
  }
  const parallelLanes = separateParallelWireLanes(parallelInputs, effectiveOptions)

  const routedLocalByWire = new Map<Line, [number, number][]>()
  const tmp = new Vector2()
  if (parallelLanes.routedPointsById.size > 0) {
    for (const line of visibleLines) {
      if (line.role !== 'wire') continue
      const routedWorld = parallelLanes.routedPointsById.get(line.id)
      if (!routedWorld || routedWorld.length < 2) continue
      const worldMatrix = line.owner.worldMatrix
      if (!worldMatrix.determinant()) continue
      const invMatrix = worldMatrix.clone().invert()
      const localPoints: [number, number][] = routedWorld.map(([wx, wy]) => {
        tmp.set(wx, wy).applyMatrix3(invMatrix)
        return [tmp.x, tmp.y]
      })
      routedLocalByWire.set(line.owner, localPoints)
      line.points = routedWorld
    }
  }

  const segments = buildWorldSegments(visibleLines)
  const { hits, overlaps } = scanSegmentInteractions(segments)

  const perWireSegment = new Map<Line, Map<number, { seg: WorldSegment<Line>; positions: number[] }>>()
  const crossings: WireCrossing[] = []

  for (const hit of hits) {
    crossings.push({
      overWireId: hit.over.id,
      underLineId: hit.under.id,
      underRole: hit.under.role,
      segmentIndex: hit.over.segIndex,
      worldPoint: [hit.wx, hit.wy],
      overNetId: hit.over.netId,
      underNetId: hit.under.netId
    })
    let segMap = perWireSegment.get(hit.over.owner)
    if (!segMap) {
      segMap = new Map()
      perWireSegment.set(hit.over.owner, segMap)
    }
    let entry = segMap.get(hit.over.segIndex)
    if (!entry) {
      entry = { seg: hit.over, positions: [] }
      segMap.set(hit.over.segIndex, entry)
    }
    entry.positions.push(hit.sOver)
  }

  const arcsByWire = new Map<Line, LineJumpArc[]>()
  for (const [wire, segMap] of perWireSegment) {
    const worldMatrix = wire.worldMatrix
    if (!worldMatrix.determinant()) continue
    const invMatrix = worldMatrix.clone().invert()
    const wireArcs: LineJumpArc[] = []
    for (const { seg, positions } of segMap.values()) {
      wireArcs.push(...buildJumpArcsForSegment(seg, positions, invMatrix))
    }
    if (wireArcs.length) arcsByWire.set(wire, wireArcs)
  }

  return { topology, crossings, overlaps, arcsByWire, routedLocalByWire, parallelLanes, allWires }
}

/**
 * 同步场景中所有导线的平行通道分离折线与跨线跳弧瞬态几何（不修改持久化 points，不写入序列化 JSON）。
 */
export function syncWireJumpArcs(root: Group, options?: ParallelLaneOptions) {
  const { topology, crossings, overlaps, arcsByWire, routedLocalByWire, parallelLanes, allWires } =
    computeWireCrossings(root, undefined, options)
  for (const wire of allWires) {
    wire.setRoutedPoints(routedLocalByWire.get(wire))
    wire.setJumpArcs(arcsByWire.get(wire))
  }
  return { topology, crossings, overlaps, parallelLanes }
}

export function renderEditorTree(
  editor: {
    tree: Group & { render?: () => void }
    renderTree?: (interactive?: boolean) => void
    getRoutingOptions?: (interactive?: boolean) => ParallelLaneOptions
  },
  interactive = false
) {
  if (typeof editor.renderTree === 'function') {
    editor.renderTree(interactive)
    return
  }
  if (typeof editor.tree?.traverse === 'function') {
    syncWireJumpArcs(editor.tree, editor.getRoutingOptions?.(interactive))
  }
  editor.tree?.render?.()
}
