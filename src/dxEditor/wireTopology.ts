import { getSymbolPorts, Group, Img, Line, Matrix3, Vector2, type Object2D } from '../dxCanvas'
import type { LineJumpArc } from '../dxCanvas/objects/Line'
import {
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  separateParallelWireLanes,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type ParallelWireInput,
  type RoutingConfig
} from './parallelLanes'
import {
  getLineRole,
  isBusbar,
  isBusbarConnection,
  isPortConnection,
  type WireConnection,
  type WireConnections
} from './wireConnections'
import {
  analyzeDrawingTopology,
  buildWorldSegments,
  DisjointSet,
  END_CLEARANCE,
  scanSegmentInteractions,
  type CollinearOverlap,
  type DrawingTopologyReport,
  type WireCrossing,
  type WorldSegment
} from './topologyCore'

export {
  analyzeDrawingTopology,
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  separateParallelWireLanes,
  type CollinearOverlap,
  type DrawingTopologyReport,
  type LineJumpArc,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type RoutingConfig,
  type WireCrossing
}

export type ElectricalNet = {
  id: number
  wires: Line[]
  busbars: Line[]
}

export type WireTopology = {
  nets: ElectricalNet[]
  wireNet: Map<Line, number>
  busbarNet: Map<Line, number>
  wireCount: number
  busbarCount: number
}

const ARC_SEGMENTS = 8
const MERGE_GAP = 2

function isWorldVisible(node: Object2D, root: Group): boolean {
  let curr: Object2D | undefined = node
  while (curr && curr !== root) {
    if (!curr.visible) return false
    if (curr.parent === root && !curr.enableCamera) return false
    curr = curr.parent
  }
  return true
}

/**
 * 仅依据显式电气连接（设备端口、母线挂点、显式连接点）划分全图电气网络。
 * 视觉交叉、损坏引用及手绘线条绝不合并网络；设备不同端口保持独立。
 */
export function buildElectricalNets(root: Group): WireTopology {
  const targets = new Map<string, Img | Line>()
  const wires: Line[] = []
  const busbars: Line[] = []

  root.traverse(node => {
    if (node instanceof Img) {
      targets.set(node.uuid, node)
    } else if (node instanceof Line) {
      const role = getLineRole(node)
      if (role === 'busbar') {
        targets.set(node.uuid, node)
        busbars.push(node)
      } else if (role === 'wire') {
        wires.push(node)
      }
    }
  })

  const busbarIndex = new Map<Line, number>()
  busbars.forEach((bus, i) => busbarIndex.set(bus, wires.length + i))

  const pinIds = new Map<string, number>()
  let totalNodes = wires.length + busbars.length
  const edges: Array<[number, number]> = []

  for (let i = 0; i < wires.length; i++) {
    const wire = wires[i]
    const links: WireConnections = wire.userData?.connections ?? {}
    for (const side of ['start', 'end'] as const) {
      const link = links[side]
      if (!link) continue
      const target = targets.get(link.targetId)
      if (target instanceof Img && isPortConnection(link) && getSymbolPorts(target)[link.portIndex]) {
        const key = `${target.uuid}:${link.portIndex}`
        let pin = pinIds.get(key)
        if (pin === undefined) {
          pin = totalNodes++
          pinIds.set(key, pin)
        }
        edges.push([i, pin])
      } else if (target instanceof Line && isBusbar(target) && isBusbarConnection(link) && link.segmentIndex + 1 < target.pointCount) {
        const busIdx = busbarIndex.get(target)
        if (busIdx !== undefined) edges.push([i, busIdx])
      }
    }
  }

  const dsu = new DisjointSet(totalNodes)
  for (const [a, b] of edges) dsu.union(a, b)

  const netMap = new Map<number, ElectricalNet>()
  const wireNet = new Map<Line, number>()
  const busbarNet = new Map<Line, number>()
  let nextNetId = 1

  const getNet = (rootIdx: number) => {
    let net = netMap.get(rootIdx)
    if (!net) {
      net = { id: nextNetId++, wires: [], busbars: [] }
      netMap.set(rootIdx, net)
    }
    return net
  }

  for (let i = 0; i < wires.length; i++) {
    const net = getNet(dsu.find(i))
    net.wires.push(wires[i])
    wireNet.set(wires[i], net.id)
  }
  for (let i = 0; i < busbars.length; i++) {
    const bus = busbars[i]
    const net = getNet(dsu.find(wires.length + i))
    net.busbars.push(bus)
    busbarNet.set(bus, net.id)
  }

  return {
    nets: Array.from(netMap.values()),
    wireNet,
    busbarNet,
    wireCount: wires.length,
    busbarCount: busbars.length
  }
}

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
  // 统一法向：偏水平线段向上拱起（ny < 0），偏竖直线段向右拱起（nx > 0）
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
  if (isBusbarConnection(link)) return `bus:${link.targetId}:${link.segmentIndex}:${Math.round(link.ratio * 10000)}`
  return undefined
}

/**
 * 计算场景中所有可见非同网交叉点、平行通道分离折线及跨线跳弧几何，并可选返回拓扑结果。
 * 跳弧交叉点始终基于通道分离后的真实渲染折线计算，确保像素级对齐。
 */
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
    if (!isWorldVisible(node, root)) return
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
      // 后续跳弧交叉严格基于分离后的真实渲染世界坐标计算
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

/**
 * 统一收口工具/快捷键路径的树渲染与平行通道/跳弧同步，确保单帧内只计算一次并严格遵守 interactive 标志。
 */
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
