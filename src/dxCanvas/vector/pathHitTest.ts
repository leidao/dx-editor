import type { FillRule, NormalizedPathCommand } from './vectorSchema'

export interface FlattenedSubpath {
  readonly points: readonly [number, number][]
  readonly closed: boolean
}

function subdivideCubicFlat(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  depth: number,
  out: [number, number][]
): void {
  if (depth < 8) {
    const ux = 3 * x1 - 2 * x0 - x3
    const uy = 3 * y1 - 2 * y0 - y3
    const vx = 3 * x2 - 2 * x3 - x0
    const vy = 3 * y2 - 2 * y3 - y0
    const errSq = Math.max(ux * ux, vx * vx) + Math.max(uy * uy, vy * vy)
    if (errSq > 0.02) {
      const x01 = (x0 + x1) * 0.5, y01 = (y0 + y1) * 0.5
      const x12 = (x1 + x2) * 0.5, y12 = (y1 + y2) * 0.5
      const x23 = (x2 + x3) * 0.5, y23 = (y2 + y3) * 0.5
      const x012 = (x01 + x12) * 0.5, y012 = (y01 + y12) * 0.5
      const x123 = (x12 + x23) * 0.5, y123 = (y12 + y23) * 0.5
      const xm = (x012 + x123) * 0.5, ym = (y012 + y123) * 0.5
      subdivideCubicFlat(x0, y0, x01, y01, x012, y012, xm, ym, depth + 1, out)
      subdivideCubicFlat(xm, ym, x123, y123, x23, y23, x3, y3, depth + 1, out)
      return
    }
  }
  out.push([x3, y3])
}

export function flattenPathCommands(commands: readonly NormalizedPathCommand[]): FlattenedSubpath[] {
  const subpaths: FlattenedSubpath[] = []
  let pts: [number, number][] = []
  let closed = false
  let cx = 0, cy = 0, sx = 0, sy = 0

  const flush = () => {
    if (pts.length >= 2) subpaths.push({ points: pts, closed })
    pts = []
    closed = false
  }

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]
    if (cmd.op === 'M') {
      flush()
      cx = sx = cmd.x; cy = sy = cmd.y
      pts.push([cx, cy])
    } else if (cmd.op === 'L') {
      if (pts.length === 0) pts.push([cx, cy])
      cx = cmd.x; cy = cmd.y
      pts.push([cx, cy])
    } else if (cmd.op === 'C') {
      if (pts.length === 0) pts.push([cx, cy])
      subdivideCubicFlat(cx, cy, cmd.x1, cmd.y1, cmd.x2, cmd.y2, cmd.x, cmd.y, 0, pts)
      cx = cmd.x; cy = cmd.y
    } else if (cmd.op === 'Z') {
      if (pts.length > 0 && (Math.abs(cx - sx) > 1e-6 || Math.abs(cy - sy) > 1e-6)) {
        pts.push([sx, sy])
      }
      closed = true
      cx = sx; cy = sy
    }
  }
  flush()
  return subpaths
}

export function isPointInPathFill(
  subpaths: readonly FlattenedSubpath[],
  px: number,
  py: number,
  fillRule: FillRule = 'nonzero'
): boolean {
  let winding = 0
  for (let s = 0; s < subpaths.length; s++) {
    const pts = subpaths[s].points
    const n = pts.length
    if (n < 3) continue
    for (let i = 0; i < n; i++) {
      const [x1, y1] = pts[i]
      const [x2, y2] = pts[(i + 1) % n]
      if (y1 <= py) {
        if (y2 > py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) > 0) winding++
      } else if (y2 <= py && (x2 - x1) * (py - y1) - (px - x1) * (y2 - y1) < 0) {
        winding--
      }
    }
  }
  return fillRule === 'evenodd' ? (winding & 1) !== 0 : winding !== 0
}

export function isPointNearPathStroke(
  subpaths: readonly FlattenedSubpath[],
  wx: number,
  wy: number,
  mat: ArrayLike<number>,
  tolWorldSq: number
): boolean {
  const m0 = mat[0], m1 = mat[1], m3 = mat[3], m4 = mat[4], m6 = mat[6], m7 = mat[7]
  for (let s = 0; s < subpaths.length; s++) {
    const pts = subpaths[s].points
    if (pts.length < 2) continue
    let x1 = m0 * pts[0][0] + m3 * pts[0][1] + m6
    let y1 = m1 * pts[0][0] + m4 * pts[0][1] + m7
    for (let i = 1; i < pts.length; i++) {
      const x2 = m0 * pts[i][0] + m3 * pts[i][1] + m6
      const y2 = m1 * pts[i][0] + m4 * pts[i][1] + m7
      const cx = x2 - x1, cy = y2 - y1
      const ax = wx - x1, ay = wy - y1
      const lenSq = cx * cx + cy * cy
      let xx = x1, yy = y1
      if (lenSq !== 0) {
        const param = (ax * cx + ay * cy) / lenSq
        if (param > 1) { xx = x2; yy = y2 }
        else if (param >= 0) { xx = x1 + param * cx; yy = y1 + param * cy }
      }
      const dx = wx - xx, dy = wy - yy
      if (dx * dx + dy * dy <= tolWorldSq) return true
      x1 = x2; y1 = y2
    }
  }
  return false
}
