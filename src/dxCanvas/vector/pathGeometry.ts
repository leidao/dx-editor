import type { NormalizedPathCommand } from './vectorSchema'

export interface PathBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface ArcChunk {
  readonly kind: 'L' | 'C'
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly x3: number
  readonly y3: number
  readonly t0: number
  readonly t1: number
  readonly startLen: number
  readonly endLen: number
}

export interface PathArcTable {
  readonly totalLength: number
  readonly chunks: readonly ArcChunk[]
}

export interface PathArcSample {
  readonly x: number
  readonly y: number
  readonly tx: number
  readonly ty: number
  readonly angleRad: number
}

// 5 点 Gauss-Legendre 求积节点与权重（转换到 [0, 1] 区间）
const GL_NODES = [0.046910077030668, 0.23076534494715845, 0.5, 0.7692346550528415, 0.953089922969332]
const GL_WEIGHTS = [0.11846344252809454, 0.23931433524968324, 0.28444444444444444, 0.23931433524968324, 0.11846344252809454]
const CUBIC_ARC_SUBDIVS = 16

function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3
}

function evalCubicDeriv1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t
  return 3 * (mt * mt * (p1 - p0) + 2 * mt * t * (p2 - p1) + t * t * (p3 - p2))
}

function expand1DExtrema(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  visit: (val: number) => void
): void {
  visit(p0)
  visit(p3)
  const a = -p0 + 3 * p1 - 3 * p2 + p3
  const b = p0 - 2 * p1 + p2
  const c = p1 - p0
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) {
      const t = -c / (2 * b)
      if (t > 0 && t < 1) visit(evalCubic1D(p0, p1, p2, p3, t))
    }
    return
  }
  const disc = b * b - a * c
  if (disc < 0) return
  const q = Math.sqrt(disc)
  const t1 = (-b + q) / a
  const t2 = (-b - q) / a
  if (t1 > 0 && t1 < 1) visit(evalCubic1D(p0, p1, p2, p3, t1))
  if (t2 > 0 && t2 < 1) visit(evalCubic1D(p0, p1, p2, p3, t2))
}

/**
 * 解析极值公式计算三次贝塞尔路径的精确轴对齐包围盒（误差 < 1e-12）。
 * 传入 3x3 矩阵 elements 时先对控制点做仿射变换再求导，旋转/非等比缩放下同样精确无膨胀。
 */
export function computePathBounds(
  commands: readonly NormalizedPathCommand[],
  mat?: ArrayLike<number>
): PathBox {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const m0 = mat ? mat[0] : 1
  const m1 = mat ? mat[1] : 0
  const m3 = mat ? mat[3] : 0
  const m4 = mat ? mat[4] : 1
  const m6 = mat ? mat[6] : 0
  const m7 = mat ? mat[7] : 0

  const tx = (x: number, y: number) => m0 * x + m3 * y + m6
  const ty = (x: number, y: number) => m1 * x + m4 * y + m7
  const putX = (vx: number) => {
    if (vx < minX) minX = vx
    if (vx > maxX) maxX = vx
  }
  const putY = (vy: number) => {
    if (vy < minY) minY = vy
    if (vy > maxY) maxY = vy
  }

  let cx = 0, cy = 0, sx = 0, sy = 0
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]
    if (cmd.op === 'M') {
      cx = sx = cmd.x; cy = sy = cmd.y
      putX(tx(cx, cy)); putY(ty(cx, cy))
    } else if (cmd.op === 'L') {
      cx = cmd.x; cy = cmd.y
      putX(tx(cx, cy)); putY(ty(cx, cy))
    } else if (cmd.op === 'C') {
      expand1DExtrema(tx(cx, cy), tx(cmd.x1, cmd.y1), tx(cmd.x2, cmd.y2), tx(cmd.x, cmd.y), putX)
      expand1DExtrema(ty(cx, cy), ty(cmd.x1, cmd.y1), ty(cmd.x2, cmd.y2), ty(cmd.x, cmd.y), putY)
      cx = cmd.x; cy = cmd.y
    } else if (cmd.op === 'Z') {
      cx = sx; cy = sy
    }
  }
  return { minX, minY, maxX, maxY }
}

function cubicArcLen(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  ta: number, tb: number
): number {
  const span = tb - ta
  if (span <= 0) return 0
  let sum = 0
  for (let i = 0; i < 5; i++) {
    const t = ta + span * GL_NODES[i]
    const dx = evalCubicDeriv1D(x0, x1, x2, x3, t)
    const dy = evalCubicDeriv1D(y0, y1, y2, y3, t)
    sum += GL_WEIGHTS[i] * Math.hypot(dx, dy)
  }
  return sum * span
}

export function buildPathArcTable(commands: readonly NormalizedPathCommand[]): PathArcTable {
  const chunks: ArcChunk[] = []
  let total = 0, cx = 0, cy = 0, sx = 0, sy = 0

  const addLine = (nx: number, ny: number) => {
    const segLen = Math.hypot(nx - cx, ny - cy)
    if (segLen > 1e-9) {
      chunks.push({
        kind: 'L', x0: cx, y0: cy, x1: 0, y1: 0, x2: 0, y2: 0, x3: nx, y3: ny,
        t0: 0, t1: 1, startLen: total, endLen: total + segLen
      })
      total += segLen
    }
    cx = nx; cy = ny
  }

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]
    if (cmd.op === 'M') {
      cx = sx = cmd.x; cy = sy = cmd.y
    } else if (cmd.op === 'L') {
      addLine(cmd.x, cmd.y)
    } else if (cmd.op === 'Z') {
      addLine(sx, sy)
    } else if (cmd.op === 'C') {
      for (let k = 0; k < CUBIC_ARC_SUBDIVS; k++) {
        const t0 = k / CUBIC_ARC_SUBDIVS
        const t1 = (k + 1) / CUBIC_ARC_SUBDIVS
        const segLen = cubicArcLen(cx, cy, cmd.x1, cmd.y1, cmd.x2, cmd.y2, cmd.x, cmd.y, t0, t1)
        if (segLen > 1e-9) {
          chunks.push({
            kind: 'C', x0: cx, y0: cy, x1: cmd.x1, y1: cmd.y1, x2: cmd.x2, y2: cmd.y2, x3: cmd.x, y3: cmd.y,
            t0, t1, startLen: total, endLen: total + segLen
          })
          total += segLen
        }
      }
      cx = cmd.x; cy = cmd.y
    }
  }
  return { totalLength: total, chunks }
}

export function buildPolylineArcTable(points: readonly (readonly [number, number])[]): PathArcTable {
  const chunks: ArcChunk[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]
    const [x3, y3] = points[i]
    const segLen = Math.hypot(x3 - x0, y3 - y0)
    if (segLen > 1e-9) {
      chunks.push({
        kind: 'L', x0, y0, x1: 0, y1: 0, x2: 0, y2: 0, x3, y3,
        t0: 0, t1: 1, startLen: total, endLen: total + segLen
      })
      total += segLen
    }
  }
  return { totalLength: total, chunks }
}

export function sampleArcTable(table: PathArcTable, rawDistance: number): PathArcSample | null {
  const { chunks, totalLength } = table
  if (chunks.length === 0 || totalLength <= 1e-9) return null
  const s = Math.max(0, Math.min(totalLength, rawDistance))

  let lo = 0, hi = chunks.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (s > chunks[mid].endLen) lo = mid + 1
    else hi = mid
  }
  const ch = chunks[lo]
  const chunkLen = ch.endLen - ch.startLen
  const localS = Math.max(0, Math.min(chunkLen, s - ch.startLen))

  if (ch.kind === 'L') {
    const u = chunkLen > 0 ? localS / chunkLen : 0
    const dx = ch.x3 - ch.x0, dy = ch.y3 - ch.y0
    const inv = 1 / (Math.hypot(dx, dy) || 1)
    const tx = dx * inv, ty = dy * inv
    return { x: ch.x0 + dx * u, y: ch.y0 + dy * u, tx, ty, angleRad: Math.atan2(ty, tx) }
  }

  let t = ch.t0 + (ch.t1 - ch.t0) * (chunkLen > 0 ? localS / chunkLen : 0)
  for (let iter = 0; iter < 4; iter++) {
    const curS = cubicArcLen(ch.x0, ch.y0, ch.x1, ch.y1, ch.x2, ch.y2, ch.x3, ch.y3, ch.t0, t)
    const err = curS - localS
    if (Math.abs(err) < 1e-7) break
    const speed = Math.hypot(
      evalCubicDeriv1D(ch.x0, ch.x1, ch.x2, ch.x3, t),
      evalCubicDeriv1D(ch.y0, ch.y1, ch.y2, ch.y3, t)
    )
    if (speed < 1e-8) break
    t = Math.max(ch.t0, Math.min(ch.t1, t - err / speed))
  }

  let dx = evalCubicDeriv1D(ch.x0, ch.x1, ch.x2, ch.x3, t)
  let dy = evalCubicDeriv1D(ch.y0, ch.y1, ch.y2, ch.y3, t)
  let norm = Math.hypot(dx, dy)
  if (norm < 1e-8) {
    dx = ch.x3 - ch.x0; dy = ch.y3 - ch.y0
    norm = Math.hypot(dx, dy) || 1
  }
  const tx = dx / norm, ty = dy / norm
  return {
    x: evalCubic1D(ch.x0, ch.x1, ch.x2, ch.x3, t),
    y: evalCubic1D(ch.y0, ch.y1, ch.y2, ch.y3, t),
    tx, ty, angleRad: Math.atan2(ty, tx)
  }
}

export function traceNormalizedPath(
  ctx: CanvasRenderingContext2D,
  commands: readonly NormalizedPathCommand[]
): void {
  ctx.beginPath()
  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]
    if (cmd.op === 'M') ctx.moveTo(cmd.x, cmd.y)
    else if (cmd.op === 'L') ctx.lineTo(cmd.x, cmd.y)
    else if (cmd.op === 'C') ctx.bezierCurveTo(cmd.x1, cmd.y1, cmd.x2, cmd.y2, cmd.x, cmd.y)
    else if (cmd.op === 'Z') ctx.closePath()
  }
}
