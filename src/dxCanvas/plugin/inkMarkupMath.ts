export const INK_PRESET_COLORS = ['#D93829', '#D97706', '#0E7C6B'] as const
export type InkPresetColor = (typeof INK_PRESET_COLORS)[number]
export type InkToolKind = 'pen' | 'arrow'

export interface InkPoint {
  readonly x: number
  readonly y: number
  readonly p: number
}

export interface InkStroke {
  readonly tool: InkToolKind
  readonly color: InkPresetColor
  readonly baseWidthWorld: number
  readonly hasDynamicPressure: boolean
  readonly points: readonly InkPoint[]
}

export interface InkPointerEventLike {
  clientX: number
  clientY: number
  pointerId?: number
  pointerType?: string
  pressure?: number
  button?: number
  preventDefault?: () => void
  stopPropagation?: () => void
  stopImmediatePropagation?: () => void
}

/** 解析指针压感：无压感设备（或标准鼠标 0.5）平滑回退到标准压感 0.5 */
export function resolveInkPressure(ev: Pick<InkPointerEventLike, 'pressure' | 'pointerType'>): { pressure: number; dynamic: boolean } {
  const raw = ev.pressure
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return { pressure: 0.5, dynamic: false }
  }
  if (ev.pointerType === 'mouse' && Math.abs(raw - 0.5) < 1e-3) {
    return { pressure: 0.5, dynamic: false }
  }
  const clamped = Math.max(0.15, Math.min(1, raw))
  return { pressure: clamped, dynamic: Math.abs(clamped - 0.5) > 0.02 || ev.pointerType === 'pen' }
}

function pointToSegmentDistSq(pt: InkPoint, a: InkPoint, b: InkPoint): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const lenSq = vx * vx + vy * vy
  if (lenSq <= 1e-12) {
    const dx = pt.x - a.x, dy = pt.y - a.y
    return dx * dx + dy * dy
  }
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * vx + (pt.y - a.y) * vy) / lenSq))
  const px = a.x + t * vx, py = a.y + t * vy
  const dx = pt.x - px, dy = pt.y - py
  return dx * dx + dy * dy
}

/** 迭代式道格拉斯-普克（Douglas-Peucker）路径简化，零调用栈溢出风险 */
export function simplifyInkPoints(points: readonly InkPoint[], epsilon: number): InkPoint[] {
  const n = points.length
  if (n <= 2 || !(epsilon > 0)) return [...points]
  const epsSq = epsilon * epsilon
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack: Array<[number, number]> = [[0, n - 1]]

  while (stack.length > 0) {
    const [first, last] = stack.pop()!
    if (last - first <= 1) continue
    let maxDistSq = -1
    let splitIdx = -1
    const a = points[first], b = points[last]
    for (let i = first + 1; i < last; i++) {
      const dSq = pointToSegmentDistSq(points[i], a, b)
      if (dSq > maxDistSq) { maxDistSq = dSq; splitIdx = i }
    }
    if (maxDistSq > epsSq && splitIdx !== -1) {
      keep[splitIdx] = 1
      stack.push([first, splitIdx], [splitIdx, last])
    }
  }

  const out: InkPoint[] = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i])
  return out
}

function pressureWidthFactor(pressure: number): number {
  return 0.45 + pressure * 1.1
}

export function paintSingleInkStroke(ctx: CanvasRenderingContext2D, stroke: InkStroke, zoom: number): void {
  const pts = stroke.points
  if (pts.length === 0) return
  ctx.strokeStyle = stroke.color
  ctx.fillStyle = stroke.color
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const baseW = Math.max(1 / Math.max(1e-4, zoom), stroke.baseWidthWorld)

  if (stroke.tool === 'arrow') {
    const p0 = pts[0], p1 = pts[pts.length - 1]
    const dx = p1.x - p0.x, dy = p1.y - p0.y
    const dist = Math.hypot(dx, dy)
    if (dist <= 1e-6) return
    const headLen = Math.min(dist * 0.48, Math.max(baseW * 3.8, 12 / Math.max(1e-4, zoom)))
    const angle = Math.atan2(dy, dx)
    const wing = Math.PI / 6.5
    const shaftEndX = p1.x - Math.cos(angle) * headLen * 0.65
    const shaftEndY = p1.y - Math.sin(angle) * headLen * 0.65

    ctx.lineWidth = baseW
    ctx.beginPath()
    ctx.moveTo(p0.x, p0.y)
    ctx.lineTo(shaftEndX, shaftEndY)
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(p1.x, p1.y)
    ctx.lineTo(p1.x - headLen * Math.cos(angle - wing), p1.y - headLen * Math.sin(angle - wing))
    ctx.lineTo(p1.x - headLen * Math.cos(angle + wing), p1.y - headLen * Math.sin(angle + wing))
    ctx.closePath()
    ctx.fill()
    return
  }

  if (pts.length === 1) {
    const r = (baseW * pressureWidthFactor(pts[0].p)) * 0.5
    ctx.beginPath()
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2)
    ctx.fill()
    return
  }

  if (!stroke.hasDynamicPressure) {
    ctx.lineWidth = baseW
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    if (pts.length === 2) {
      ctx.lineTo(pts[1].x, pts[1].y)
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) * 0.5, (pts[i].y + pts[i + 1].y) * 0.5)
      }
      const last = pts[pts.length - 1]
      ctx.lineTo(last.x, last.y)
    }
    ctx.stroke()
    return
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]
    ctx.lineWidth = baseW * pressureWidthFactor((a.p + b.p) * 0.5)
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }
}
