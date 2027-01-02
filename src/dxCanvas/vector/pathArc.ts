import type { NormalizedPathCommand } from './vectorSchema'

const MAX_ARC_SWEEP = Math.PI / 12
const TAU = Math.PI * 2
const EPS = 1e-12

/**
 * SVG 1.1 Appendix F.6.5 / F.6.6 标准椭圆弧转三次贝塞尔段：
 * 1. 起终点重合直接忽略（0 段）；
 * 2. rx=0 或 ry=0 退化为直线段 L(x2, y2)；
 * 3. 负半径取绝对值；
 * 4. 弦长大于直径（lambda > 1）按 sqrt(lambda) 同步放大半径，根号内钳制 >= 0 杜绝 NaN；
 * 5. 按最大跨角 <= 15° (π/12) 拆分为三次贝塞尔 C，末段终点精确锁定 (x2, y2)。
 */
export function arcToCubicCommands(
  x1: number,
  y1: number,
  rawRx: number,
  rawRy: number,
  xAxisRotationDeg: number,
  largeArcFlag: 0 | 1,
  sweepFlag: 0 | 1,
  x2: number,
  y2: number,
  out: NormalizedPathCommand[]
): number {
  if (Math.abs(x1 - x2) <= EPS && Math.abs(y1 - y2) <= EPS) {
    return 0
  }

  let rx = Math.abs(rawRx)
  let ry = Math.abs(rawRy)
  if (rx <= EPS || ry <= EPS) {
    out.push({ op: 'L', x: x2, y: y2 })
    return 1
  }

  const phi = ((xAxisRotationDeg % 360) * Math.PI) / 180
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)

  const dx2 = (x1 - x2) * 0.5
  const dy2 = (y1 - y2) * 0.5
  const x1p = cosPhi * dx2 + sinPhi * dy2
  const y1p = -sinPhi * dx2 + cosPhi * dy2

  const x1pSq = x1p * x1p
  const y1pSq = y1p * y1p
  let rxSq = rx * rx
  let rySq = ry * ry

  const lambda = x1pSq / rxSq + y1pSq / rySq
  if (lambda > 1) {
    const scale = Math.sqrt(lambda)
    rx *= scale
    ry *= scale
    rxSq = rx * rx
    rySq = ry * ry
  }

  const denom = rxSq * y1pSq + rySq * x1pSq
  const numer = Math.max(0, rxSq * rySq - denom)
  const sign = largeArcFlag === sweepFlag ? -1 : 1
  const coef = denom > 0 ? sign * Math.sqrt(numer / denom) : 0
  const cxp = coef * ((rx * y1p) / ry)
  const cyp = coef * (-(ry * x1p) / rx)

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5

  const ux = (x1p - cxp) / rx
  const uy = (y1p - cyp) / ry
  const vx = (-x1p - cxp) / rx
  const vy = (-y1p - cyp) / ry

  const theta1 = Math.atan2(uy, ux)
  let deltaTheta = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  if (sweepFlag === 0 && deltaTheta > 0) {
    deltaTheta -= TAU
  } else if (sweepFlag === 1 && deltaTheta < 0) {
    deltaTheta += TAU
  }

  if (Math.abs(deltaTheta) <= EPS) {
    out.push({ op: 'L', x: x2, y: y2 })
    return 1
  }

  const segCount = Math.max(1, Math.ceil(Math.abs(deltaTheta) / MAX_ARC_SWEEP))
  const dt = deltaTheta / segCount
  const alpha = (4 / 3) * Math.tan(dt * 0.25)

  const rxx = rx * cosPhi
  const rxy = -ry * sinPhi
  const ryx = rx * sinPhi
  const ryy = ry * cosPhi

  let prevCos = Math.cos(theta1)
  let prevSin = Math.sin(theta1)
  let px0 = cx + rxx * prevCos + rxy * prevSin
  let py0 = cy + ryx * prevCos + ryy * prevSin

  for (let i = 0; i < segCount; i++) {
    const nextTheta = theta1 + (i + 1) * dt
    const nextCos = Math.cos(nextTheta)
    const nextSin = Math.sin(nextTheta)

    const d0x = -rxx * prevSin + rxy * prevCos
    const d0y = -ryx * prevSin + ryy * prevCos
    const d1x = -rxx * nextSin + rxy * nextCos
    const d1y = -ryx * nextSin + ryy * nextCos

    const ex = cx + rxx * nextCos + rxy * nextSin
    const ey = cy + ryx * nextCos + ryy * nextSin

    const cp1x = px0 + alpha * d0x
    const cp1y = py0 + alpha * d0y
    const cp2x = ex - alpha * d1x
    const cp2y = ey - alpha * d1y

    const isLast = i === segCount - 1
    out.push({
      op: 'C',
      x1: cp1x,
      y1: cp1y,
      x2: cp2x,
      y2: cp2y,
      x: isLast ? x2 : ex,
      y: isLast ? y2 : ey
    })

    prevCos = nextCos
    prevSin = nextSin
    px0 = ex
    py0 = ey
  }

  return segCount
}
