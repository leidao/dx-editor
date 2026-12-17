import { Bounds, type Line, Vector2 } from '@/dxCanvas'

/** Stroke the open path in local coordinates, then project its extrema to world space. */
export function lineInk(node: Line, strokeWidth: number): Bounds {
  const bounds = new Bounds()
  const matrix = node.worldMatrix
  const point = new Vector2()
  const include = (x: number, y: number) => bounds.expand(point.set(x, y).applyMatrix3(matrix))
  if (strokeWidth <= 0) {
    node.forEachPathPoint(include)
    return bounds
  }

  const { lineCap, lineJoin, miterLimit, lineDash } = node.style
  const limit = miterLimit && miterLimit > 0 ? miterLimit : 10
  const dashed = lineDash?.some(length => length > 0)
  const r = strokeWidth / 2
  const [a, b, , c, d] = matrix.elements
  const rx = r * Math.hypot(a, c)
  const ry = r * Math.hypot(b, d)

  function edge(x: number, y: number, ux: number, uy: number) {
    include(x - r * uy, y + r * ux)
    include(x + r * uy, y - r * ux)
  }

  // The edge corners already cover both ends of the arc. A world-axis maximum
  // lies on it only if the incoming tangent rises and the outgoing one falls.
  function arc(x: number, y: number, ux: number, uy: number, vx = 0, vy = 0) {
    point.set(x, y).applyMatrix3(matrix)
    const inX = a * ux + c * uy, outX = a * vx + c * vy
    const inY = b * ux + d * uy, outY = b * vx + d * vy
    if (inX >= 0 && outX <= 0) bounds.max.x = Math.max(bounds.max.x, point.x + rx)
    if (inX <= 0 && outX >= 0) bounds.min.x = Math.min(bounds.min.x, point.x - rx)
    if (inY >= 0 && outY <= 0) bounds.max.y = Math.max(bounds.max.y, point.y + ry)
    if (inY <= 0 && outY >= 0) bounds.min.y = Math.min(bounds.min.y, point.y - ry)
  }

  function cap(x: number, y: number, ux: number, uy: number) {
    if (lineCap === 'square') edge(x + r * ux, y + r * uy, ux, uy)
    if (lineCap === 'round') arc(x, y, ux, uy)
  }

  let count = 0, x = 0, y = 0
  let hasSegment = false, ux = 0, uy = 0
  node.forEachPathPoint((nextX, nextY) => {
    if (++count === 1) {
      x = nextX
      y = nextY
      include(x, y)
      return
    }
    const length = Math.hypot(nextX - x, nextY - y)
    if (!length) return
    const vx = (nextX - x) / length, vy = (nextY - y) / length
    edge(x, y, vx, vy)
    edge(nextX, nextY, vx, vy)
    // A dash may end anywhere on a segment. Its two capped ends bound all such cuts.
    if (!hasSegment || dashed) cap(x, y, -vx, -vy)
    if (dashed) cap(nextX, nextY, vx, vy)

    if (hasSegment && lineJoin === 'round') {
      arc(x, y, ux, uy, vx, vy)
    } else if (hasSegment && lineJoin !== 'bevel') {
      // |u + v| = 2 cos(turn / 2). Rotate the bisector towards the outer edge only.
      const sx = ux + vx, sy = uy + vy
      const sum = Math.hypot(sx, sy)
      const turn = Math.sign(ux * vy - uy * vx)
      if (turn && sum > 0 && 2 / sum <= limit) {
        const scale = turn * 2 * r / (sum * sum)
        include(x + sy * scale, y - sx * scale)
      }
    }
    hasSegment = true
    ux = vx
    uy = vy
    x = nextX
    y = nextY
  })

  if (hasSegment && !dashed) cap(x, y, ux, uy)
  if (!hasSegment && count > 1) {
    // A zero-length segment has no tangent. Its square cap follows the local axes.
    cap(x, y, -1, 0)
    cap(x, y, 1, 0)
  }
  return bounds
}
