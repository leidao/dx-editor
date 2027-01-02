import { applyAffineToPoint, type Affine2D } from '#core/geometry/transform2d'
import type { WorldAabb } from '#core/geometry/bounds2d'

const MAX_PATH_D_BYTES = 16_384
const MAX_PATH_SEGMENTS = 1_024
const MAX_COORD_ABS = 1_000_000_000
const MAX_ARC_SWEEP = Math.PI / 12
const TAU = Math.PI * 2
const EPS = 1e-12
const ALLOWED_CMDS = new Set(['M', 'm', 'L', 'l', 'H', 'h', 'V', 'v', 'C', 'c', 'Q', 'q', 'A', 'a', 'Z', 'z'])

type CubicOrLineCmd =
  | { readonly op: 'M' | 'L'; readonly x: number; readonly y: number }
  | { readonly op: 'C'; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly x: number; readonly y: number }
  | { readonly op: 'Z' }

function utf8Bytes(s: string): number {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) { n += 4; i++ }
    else n += 3
  }
  return n
}

const isSep = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c || c === 0x2c
const isDig = (c: number) => c >= 0x30 && c <= 0x39
const okCoord = (v: number) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD_ABS

class CorePathScanner {
  readonly src: string
  readonly len: number
  pos = 0
  constructor(src: string) { this.src = src; this.len = src.length }

  private skip(): void { while (this.pos < this.len && isSep(this.src.charCodeAt(this.pos))) this.pos++ }
  eof(): boolean { this.skip(); return this.pos >= this.len }

  peekCommand(): string | null {
    this.skip()
    if (this.pos >= this.len) return null
    const c = this.src.charCodeAt(this.pos)
    return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) ? this.src[this.pos] : null
  }

  hasNextArg(): boolean {
    this.skip()
    if (this.pos >= this.len) return false
    const c = this.src.charCodeAt(this.pos)
    return isDig(c) || c === 0x2b || c === 0x2d || c === 0x2e
  }

  readFlag(): 0 | 1 | null {
    this.skip()
    if (this.pos >= this.len) return null
    const c = this.src.charCodeAt(this.pos)
    if (c === 0x30 || c === 0x31) { this.pos++; return c === 0x31 ? 1 : 0 }
    return null
  }

  readNumber(): number | null {
    this.skip()
    const start = this.pos
    if (start >= this.len) return null
    let p = start
    const sgn = this.src.charCodeAt(p)
    if (sgn === 0x2b || sgn === 0x2d) p++
    let hasInt = false, hasFrac = false
    while (p < this.len && isDig(this.src.charCodeAt(p))) { hasInt = true; p++ }
    if (p < this.len && this.src.charCodeAt(p) === 0x2e) {
      p++
      while (p < this.len && isDig(this.src.charCodeAt(p))) { hasFrac = true; p++ }
    }
    if (!hasInt && !hasFrac) return null
    if (p < this.len && (this.src.charCodeAt(p) === 0x65 || this.src.charCodeAt(p) === 0x45)) {
      let ep = p + 1
      if (ep < this.len && (this.src.charCodeAt(ep) === 0x2b || this.src.charCodeAt(ep) === 0x2d)) ep++
      let hasExp = false
      while (ep < this.len && isDig(this.src.charCodeAt(ep))) { hasExp = true; ep++ }
      if (!hasExp) return null
      p = ep
    }
    this.pos = p
    const val = Number(this.src.slice(start, p))
    return okCoord(val) ? val : null
  }
}

function appendArcCubics(
  x1: number, y1: number, rawRx: number, rawRy: number, rotDeg: number,
  largeArc: 0 | 1, sweep: 0 | 1, x2: number, y2: number, out: CubicOrLineCmd[]
): void {
  if (Math.abs(x1 - x2) <= EPS && Math.abs(y1 - y2) <= EPS) return
  let rx = Math.abs(rawRx), ry = Math.abs(rawRy)
  if (rx <= EPS || ry <= EPS) { out.push({ op: 'L', x: x2, y: y2 }); return }
  const phi = ((rotDeg % 360) * Math.PI) / 180
  const cosPhi = Math.cos(phi), sinPhi = Math.sin(phi)
  const dx2 = (x1 - x2) * 0.5, dy2 = (y1 - y2) * 0.5
  const x1p = cosPhi * dx2 + sinPhi * dy2, y1p = -sinPhi * dx2 + cosPhi * dy2
  const x1pSq = x1p * x1p, y1pSq = y1p * y1p
  let rxSq = rx * rx, rySq = ry * ry
  const lambda = x1pSq / rxSq + y1pSq / rySq
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; rxSq = rx * rx; rySq = ry * ry }
  const denom = rxSq * y1pSq + rySq * x1pSq
  const coef = denom > 0 ? (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, rxSq * rySq - denom) / denom) : 0
  const cxp = coef * ((rx * y1p) / ry), cyp = coef * (-(ry * x1p) / rx)
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5
  const ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry, vx = (-x1p - cxp) / rx, vy = (-y1p - cyp) / ry
  const theta1 = Math.atan2(uy, ux)
  let dTheta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  if (sweep === 0 && dTheta > 0) dTheta -= TAU
  else if (sweep === 1 && dTheta < 0) dTheta += TAU
  if (Math.abs(dTheta) <= EPS) { out.push({ op: 'L', x: x2, y: y2 }); return }

  const segs = Math.max(1, Math.ceil(Math.abs(dTheta) / MAX_ARC_SWEEP))
  const dt = dTheta / segs, alpha = (4 / 3) * Math.tan(dt * 0.25)
  const rxx = rx * cosPhi, rxy = -ry * sinPhi, ryx = rx * sinPhi, ryy = ry * cosPhi
  let pCos = Math.cos(theta1), pSin = Math.sin(theta1)
  let px0 = cx + rxx * pCos + rxy * pSin, py0 = cy + ryx * pCos + ryy * pSin
  for (let i = 0; i < segs; i++) {
    const nCos = Math.cos(theta1 + (i + 1) * dt), nSin = Math.sin(theta1 + (i + 1) * dt)
    const ex = cx + rxx * nCos + rxy * nSin, ey = cy + ryx * nCos + ryy * nSin
    const last = i === segs - 1
    out.push({
      op: 'C',
      x1: px0 + alpha * (-rxx * pSin + rxy * pCos), y1: py0 + alpha * (-ryx * pSin + ryy * pCos),
      x2: ex - alpha * (-rxx * nSin + rxy * nCos), y2: ey - alpha * (-ryx * nSin + ryy * nCos),
      x: last ? x2 : ex, y: last ? y2 : ey
    })
    pCos = nCos; pSin = nSin; px0 = ex; py0 = ey
  }
}

function parseNormalizedCubics(d: string): CubicOrLineCmd[] | null {
  if (utf8Bytes(d) > MAX_PATH_D_BYTES) return null
  const sc = new CorePathScanner(d)
  const first = sc.peekCommand()
  if (first !== 'M' && first !== 'm') return null
  const cmds: CubicOrLineCmd[] = [], buf = [0, 0, 0, 0, 0, 0]
  const readN = (n: number): boolean => {
    for (let i = 0; i < n; i++) { const v = sc.readNumber(); if (v === null) return false; buf[i] = v }
    return true
  }
  let rawSegs = 0, curX = 0, curY = 0, startX = 0, startY = 0
  while (!sc.eof()) {
    const cmd = sc.peekCommand()
    if (!cmd || !ALLOWED_CMDS.has(cmd)) return null
    sc.pos++
    if (cmd === 'Z' || cmd === 'z') {
      if (++rawSegs > MAX_PATH_SEGMENTS || cmds.push({ op: 'Z' }) > MAX_PATH_SEGMENTS) return null
      curX = startX; curY = startY; continue
    }
    let active = cmd, count = 0
    do {
      if (++rawSegs > MAX_PATH_SEGMENTS) return null
      const rel = active >= 'a' && active <= 'z', up = active.toUpperCase()
      if (up === 'M' || up === 'L') {
        if (!readN(2)) return null
        const nx = (rel ? curX : 0) + buf[0], ny = (rel ? curY : 0) + buf[1]
        if (!okCoord(nx) || !okCoord(ny)) return null
        cmds.push({ op: up, x: nx, y: ny })
        curX = nx; curY = ny
        if (up === 'M') { startX = nx; startY = ny; active = rel ? 'l' : 'L' }
      } else if (up === 'H') {
        if (!readN(1) || !okCoord((curX = (rel ? curX : 0) + buf[0]))) return null
        cmds.push({ op: 'L', x: curX, y: curY })
      } else if (up === 'V') {
        if (!readN(1) || !okCoord((curY = (rel ? curY : 0) + buf[0]))) return null
        cmds.push({ op: 'L', x: curX, y: curY })
      } else if (up === 'C') {
        if (!readN(6)) return null
        const ox = rel ? curX : 0, oy = rel ? curY : 0
        const x1 = ox + buf[0], y1 = oy + buf[1], x2 = ox + buf[2], y2 = oy + buf[3], nx = ox + buf[4], ny = oy + buf[5]
        if (!okCoord(x1) || !okCoord(y1) || !okCoord(x2) || !okCoord(y2) || !okCoord(nx) || !okCoord(ny)) return null
        cmds.push({ op: 'C', x1, y1, x2, y2, x: nx, y: ny }); curX = nx; curY = ny
      } else if (up === 'Q') {
        if (!readN(4)) return null
        const ox = rel ? curX : 0, oy = rel ? curY : 0
        const qx = ox + buf[0], qy = oy + buf[1], nx = ox + buf[2], ny = oy + buf[3]
        if (!okCoord(qx) || !okCoord(qy) || !okCoord(nx) || !okCoord(ny)) return null
        cmds.push({
          op: 'C',
          x1: curX + (2 / 3) * (qx - curX), y1: curY + (2 / 3) * (qy - curY),
          x2: nx + (2 / 3) * (qx - nx), y2: ny + (2 / 3) * (qy - ny), x: nx, y: ny
        })
        curX = nx; curY = ny
      } else if (up === 'A') {
        if (!readN(3)) return null
        const la = sc.readFlag(), sw = sc.readFlag(), ex = sc.readNumber(), ey = sc.readNumber()
        if (la === null || sw === null || ex === null || ey === null) return null
        const nx = (rel ? curX : 0) + ex, ny = (rel ? curY : 0) + ey
        if (!okCoord(nx) || !okCoord(ny)) return null
        appendArcCubics(curX, curY, buf[0], buf[1], buf[2], la, sw, nx, ny, cmds)
        curX = nx; curY = ny
      }
      if (cmds.length > MAX_PATH_SEGMENTS) return null
      count++
    } while (sc.hasNextArg())
    if (count === 0) return null
  }
  return cmds.length > 0 ? cmds : null
}

function evalCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3
}

function pushCubicExtrema(
  p0x: number, p0y: number, p1x: number, p1y: number,
  p2x: number, p2y: number, p3x: number, p3y: number, pts: [number, number][]
): void {
  const solve = (q0: number, q1: number, q2: number, q3: number) => {
    const a = -q0 + 3 * q1 - 3 * q2 + q3, b = 2 * (q0 - 2 * q1 + q2), c = q1 - q0
    const addT = (t: number) => {
      if (t > 1e-9 && t < 1 - 1e-9) pts.push([evalCubic(p0x, p1x, p2x, p3x, t), evalCubic(p0y, p1y, p2y, p3y, t)])
    }
    if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) addT(-c / b); return }
    const disc = b * b - 4 * a * c
    if (disc < 0) return
    const s = Math.sqrt(disc)
    addT((-b + s) / (2 * a)); addT((-b - s) / (2 * a))
  }
  pts.push([p3x, p3y]); solve(p0x, p1x, p2x, p3x); solve(p0y, p1y, p2y, p3y)
}

/** 精确计算 SVG Path d 在给定世界仿射矩阵下的轴对齐包围盒（与 VectorPath.bounds 完全同源） */
export function computeSvgPathWorldAabb(d: string, mat: Affine2D, pad = 0): WorldAabb | null {
  const cmds = parseNormalizedCubics(d)
  if (!cmds) return null
  const pts: [number, number][] = []
  let cx = 0, cy = 0, sx = 0, sy = 0
  for (let i = 0; i < cmds.length; i++) {
    const cmd = cmds[i]
    if (cmd.op === 'M') { ;[cx, cy] = applyAffineToPoint(mat, cmd.x, cmd.y); sx = cx; sy = cy; pts.push([cx, cy]) }
    else if (cmd.op === 'L') { ;[cx, cy] = applyAffineToPoint(mat, cmd.x, cmd.y); pts.push([cx, cy]) }
    else if (cmd.op === 'C') {
      const [p1x, p1y] = applyAffineToPoint(mat, cmd.x1, cmd.y1)
      const [p2x, p2y] = applyAffineToPoint(mat, cmd.x2, cmd.y2)
      const [p3x, p3y] = applyAffineToPoint(mat, cmd.x, cmd.y)
      pushCubicExtrema(cx, cy, p1x, p1y, p2x, p2y, p3x, p3y, pts)
      cx = p3x; cy = p3y
    } else { cx = sx; cy = sy }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i]
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (x < minX) minX = x; if (y < minY) minY = y
    if (x > maxX) maxX = x; if (y > maxY) maxY = y
  }
  if (!Number.isFinite(minX)) return null
  const x0 = minX - pad, y0 = minY - pad, x1 = maxX + pad, y1 = maxY + pad
  return { minX: x0, minY: y0, maxX: x1, maxY: y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, width: x1 - x0, height: y1 - y0 }
}
