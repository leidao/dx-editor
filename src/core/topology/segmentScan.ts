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

export const END_CLEARANCE = 1.5
const OVERLAP_MIN_LENGTH = 4
const EPS = 1e-6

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
      if (a.netId === b.netId) continue
      if (a.role === 'busbar' && b.role === 'busbar') continue

      const den = a.dx * b.dy - a.dy * b.dx
      const scale = a.len * b.len
      if (Math.abs(den) <= 1e-3 * scale) {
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
