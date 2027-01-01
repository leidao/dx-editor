import { Matrix3 } from '../dxCanvas/math/Matrix3'
import { Vector2 } from '../dxCanvas/math/Vector2'
import { getSymbolPorts, type IObject } from '../dxCanvas/objects/types'

export type LineRole = 'wire' | 'busbar' | 'drawing'

export type WireCrossing = {
  overWireId: string
  underLineId: string
  underRole: 'wire' | 'busbar'
  segmentIndex: number
  worldPoint: [number, number]
  overNetId: number
  underNetId: number
}

export type CollinearOverlap = {
  wireAId: string
  wireBId: string
  wireAName: string
  wireBName: string
  netA: number
  netB: number
  overlapLength: number
  midpoint: [number, number]
}

export type DrawingTopologyReport = {
  wireNetById: Map<string, number>
  busbarNetById: Map<string, number>
  crossings: WireCrossing[]
  collinearOverlaps: CollinearOverlap[]
  openEnds: Array<{ wireId: string; side: 'start' | 'end' }>
  brokenEnds: Array<{ wireId: string; side: 'start' | 'end'; targetId: string }>
}

export const END_CLEARANCE = 1.5
const OVERLAP_MIN_LENGTH = 4
const EPS = 1e-6

export class DisjointSet {
  private parent: number[]
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i)
  }
  find(x: number): number {
    let root = x
    while (this.parent[root] !== root) root = this.parent[root]
    let curr = x
    while (curr !== root) {
      const next = this.parent[curr]
      this.parent[curr] = root
      curr = next
    }
    return root
  }
  union(a: number, b: number) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[rb] = ra
  }
}

export type WorldSegment<T> = {
  owner: T
  id: string
  name: string
  role: 'wire' | 'busbar'
  netId: number
  order: number
  lineWidth: number
  segIndex: number
  x1: number
  y1: number
  x2: number
  y2: number
  dx: number
  dy: number
  len: number
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type SegmentHit<T> = {
  over: WorldSegment<T>
  under: WorldSegment<T>
  sOver: number
  wx: number
  wy: number
}

export function buildWorldSegments<T>(
  items: Array<{
    owner: T
    id: string
    name: string
    role: 'wire' | 'busbar'
    netId: number
    order: number
    lineWidth: number
    points: [number, number][]
  }>
): WorldSegment<T>[] {
  const segments: WorldSegment<T>[] = []
  for (const item of items) {
    const { points } = item
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, y1] = points[i]
      const [x2, y2] = points[i + 1]
      if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) continue
      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.hypot(dx, dy)
      if (len <= 1e-4) continue
      segments.push({
        owner: item.owner,
        id: item.id,
        name: item.name,
        role: item.role,
        netId: item.netId,
        order: item.order,
        lineWidth: item.lineWidth,
        segIndex: i,
        x1,
        y1,
        x2,
        y2,
        dx,
        dy,
        len,
        minX: Math.min(x1, x2),
        minY: Math.min(y1, y2),
        maxX: Math.max(x1, x2),
        maxY: Math.max(y1, y2)
      })
    }
  }
  return segments
}

/**
 * 基于 Sweep-and-Prune (按 minX 排序) 批量检测非同网线段交叉与非同网导线共线重叠。
 */
export function scanSegmentInteractions<T>(segments: WorldSegment<T>[]) {
  const sorted = segments.slice().sort((a, b) => a.minX - b.minX)
  const hits: SegmentHit<T>[] = []
  const overlapsByPair = new Map<string, CollinearOverlap>()

  const maxLineWidth = segments.reduce((max, seg) => Math.max(max, seg.lineWidth), 2)
  const pad = Math.max(2, maxLineWidth * 0.8 + 1)
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]
      if (b.minX > a.maxX + pad) break
      if (b.maxY < a.minY - pad || b.minY > a.maxY + pad) continue
      // 同网线段绝不生成跳弧，也不报异网共线重叠
      if (a.netId === b.netId) continue
      // 母线与母线之间不生成导线跳弧
      if (a.role === 'busbar' && b.role === 'busbar') continue

      const den = a.dx * b.dy - a.dy * b.dx
      const scale = a.len * b.len
      if (Math.abs(den) <= 1e-3 * scale) {
        // 近似平行：仅检查非同网 wire-wire 的共线重叠
        if (a.role === 'wire' && b.role === 'wire') {
          const perpDist = Math.abs((b.x1 - a.x1) * a.dy - (b.y1 - a.y1) * a.dx) / a.len
          const distTol = Math.max(1.5, (a.lineWidth + b.lineWidth) * 0.4)
          if (perpDist <= distTol) {
            const ux = a.dx / a.len
            const uy = a.dy / a.len
            const p1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy
            const p2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy
            const lo = Math.max(0, Math.min(p1, p2))
            const hi = Math.min(a.len, Math.max(p1, p2))
            const overlapLength = hi - lo
            if (overlapLength >= OVERLAP_MIN_LENGTH) {
              const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
              const existing = overlapsByPair.get(pairKey)
              if (!existing || overlapLength > existing.overlapLength) {
                const midS = (lo + hi) / 2
                const first = a.id < b.id ? a : b
                const second = a.id < b.id ? b : a
                overlapsByPair.set(pairKey, {
                  wireAId: first.id,
                  wireBId: second.id,
                  wireAName: first.name,
                  wireBName: second.name,
                  netA: first.netId,
                  netB: second.netId,
                  overlapLength,
                  midpoint: [a.x1 + ux * midS, a.y1 + uy * midS]
                })
              }
            }
          }
        }
        continue
      }

      const rx = b.x1 - a.x1
      const ry = b.y1 - a.y1
      const t = (rx * b.dy - ry * b.dx) / den
      const u = (rx * a.dy - ry * a.dx) / den
      if (t <= EPS || t >= 1 - EPS || u <= EPS || u >= 1 - EPS) continue

      const distA = Math.min(t, 1 - t) * a.len
      const distB = Math.min(u, 1 - u) * b.len
      if (distA <= END_CLEARANCE || distB <= END_CLEARANCE) continue

      // 决定谁作为上方跨线方：导线跨过母线；两条导线则渲染序靠后者在上
      let over: WorldSegment<T>
      let under: WorldSegment<T>
      let sOver: number
      if (a.role === 'wire' && b.role === 'busbar') {
        over = a
        under = b
        sOver = t * a.len
      } else if (a.role === 'busbar' && b.role === 'wire') {
        over = b
        under = a
        sOver = u * b.len
      } else if (a.order > b.order) {
        over = a
        under = b
        sOver = t * a.len
      } else {
        over = b
        under = a
        sOver = u * b.len
      }

      const wx = a.x1 + a.dx * t
      const wy = a.y1 + a.dy * t
      hits.push({ over, under, sOver, wx, wy })
    }
  }

  return {
    hits,
    overlaps: Array.from(overlapsByPair.values())
  }
}

function getJsonLineRole(node: IObject): LineRole {
  const role = node.userData?.role
  if (role === 'drawing' || role === 'busbar' || role === 'wire') return role
  return node.name === '母线' ? 'busbar' : 'wire'
}

function isJsonPortConnection(link: unknown): link is { targetId: string; portIndex: number } {
  if (!link || typeof link !== 'object') return false
  const c = link as Record<string, unknown>
  return typeof c.targetId === 'string' && typeof c.portIndex === 'number' && Number.isInteger(c.portIndex) && c.portIndex >= 0
}

function isJsonBusbarConnection(link: unknown): link is { targetId: string; segmentIndex: number; ratio: number } {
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

function localMatrixOf(node: IObject): Matrix3 {
  const [px, py] = Array.isArray(node.position) ? node.position : [0, 0]
  const [sx, sy] = Array.isArray(node.scale) ? node.scale : [1, 1]
  const rotate = typeof node.rotate === 'number' && Number.isFinite(node.rotate) ? node.rotate : 0
  return new Matrix3().scale(sx, sy).rotate(rotate).translate(px, py)
}

/**
 * 纯 JSON 级拓扑一致性分析（零 DOM/Canvas 依赖），供工程检查与纯逻辑校验复用。
 * 只检测与告警，绝不修改原图或私自合并拓扑。
 */
export function analyzeDrawingTopology(children: IObject[]): DrawingTopologyReport {
  const targets = new Map<string, IObject>()
  const wires: Array<{ node: IObject; worldMatrix: Matrix3; visible: boolean; order: number }> = []
  const busbars: Array<{ node: IObject; worldMatrix: Matrix3; visible: boolean; order: number }> = []
  let order = 0

  function collect(nodes: IObject[], parentMatrix: Matrix3, parentVisible: boolean, depth: number) {
    for (const node of nodes) {
      const worldMatrix = new Matrix3().multiplyMatrices(parentMatrix, localMatrixOf(node))
      const visible = parentVisible && node.visible !== false && (depth > 0 || node.enableCamera !== false)
      if (node.tag === 'Img') {
        targets.set(node.uuid, node)
      } else if (node.tag === 'Line') {
        const role = getJsonLineRole(node)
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

  collect(children, new Matrix3(), true, 0)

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
        getJsonLineRole(target) === 'busbar' &&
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

  const tmp = new Vector2()
  const toWorldPoints = (node: IObject, matrix: Matrix3): [number, number][] => {
    if (!Array.isArray(node.points)) return []
    const out: [number, number][] = []
    for (const pt of node.points) {
      if (!Array.isArray(pt) || pt.length < 2) continue
      tmp.set(pt[0], pt[1]).applyMatrix3(matrix)
      out.push([tmp.x, tmp.y])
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
