export type PathPoint = [number, number]
export type PathKind = 'straight' | 'arc' | 'curve'

export const drawingNames: Record<PathKind, string> = { straight: '直线', arc: '圆弧', curve: '曲线' }
export const MAX_CURVE_KNOTS = 2048

// One outline is used by the canvas, hit testing and PNG bounds. Only the
// original knots are serialized or used as handles. Limit subdivisions for
// very large or adversarial imported coordinates.
const tolerance = 0.05
const tau = Math.PI * 2

/** The chosen point disambiguates the two circular arcs from a to c. */
function circularArc(points: PathPoint[]) {
  const [a, b, c] = points
  const bx = b[0] - a[0], by = b[1] - a[1]
  const cx = c[0] - a[0], cy = c[1] - a[1]
  const cross = bx * cy - by * cx
  const bb = bx * bx + by * by, cc = cx * cx + cy * cy
  if (Math.abs(cross) <= 1e-8 * Math.max(bb, cc)) return points
  const ox = a[0] + (cy * bb - by * cc) / (2 * cross)
  const oy = a[1] + (bx * cc - cx * bb) / (2 * cross)
  const radius = Math.hypot(ox - a[0], oy - a[1])
  const angle = ([x, y]: PathPoint) => Math.atan2(y - oy, x - ox)
  const step = Math.min(Math.PI / 12, 2 * Math.acos(Math.max(-1, 1 - tolerance / radius)))
  const direction = Math.sign(cross)
  const vertices = [a]
  function append(start: PathPoint, end: PathPoint) {
    const from = angle(start)
    const sweep = direction * ((direction * (angle(end) - from) + tau) % tau)
    const n = Math.min(2048, Math.ceil(Math.abs(sweep) / step))
    for (let i = 1; i < n; i++) {
      const t = from + i / n * sweep
      vertices.push([ox + Math.cos(t) * radius, oy + Math.sin(t) * radius])
    }
    vertices.push(end)
  }
  append(a, b)
  append(b, c)
  return vertices
}

const length = (a: PathPoint, b: PathPoint) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Cubic interpolation through each pair of knots. Weight the tangents by
// the adjacent chord lengths so that a short segment cannot produce a loop.
function smoothCurve(points: PathPoint[]) {
  const vertices = [points[0]]
  const limit = Math.min(128, Math.ceil(16384 / points.length))
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const p = points[i - 2] ?? a, q = points[i + 1] ?? b
    const size = length(a, b)
    if (!size) continue
    const u = size / (size + length(p, a)), v = size / (size + length(b, q))
    const dx = (b[0] - p[0]) * u, dy = (b[1] - p[1]) * u
    const ex = (q[0] - a[0]) * v, ey = (q[1] - a[1]) * v
    // For a cubic, the largest second derivative norm occurs at an end.
    // Linear interpolation error on a step of width h is bounded by M*h²/8.
    const x = 6 * (b[0] - a[0]), y = 6 * (b[1] - a[1])
    const m = Math.max(Math.hypot(x - 4 * dx - 2 * ex, y - 4 * dy - 2 * ey),
      Math.hypot(4 * ex + 2 * dx - x, 4 * ey + 2 * dy - y))
    const n = Math.min(limit, Math.ceil(Math.sqrt(m / (8 * tolerance))))
    for (let j = 1; j < n; j++) {
      const t = j / n, s = 1 - t
      const w = t * t * (3 - 2 * t)
      vertices.push([a[0] + w * (b[0] - a[0]) + s * t * (s * dx - t * ex),
        a[1] + w * (b[1] - a[1]) + s * t * (s * dy - t * ey)])
    }
    vertices.push(b)
  }
  return vertices
}

export function drawingPath(kind: PathKind, points: PathPoint[]): PathPoint[] {
  if (kind === 'arc' && points.length === 3) return circularArc(points)
  if (kind === 'curve' && points.length > 2) return smoothCurve(points)
  return points
}
