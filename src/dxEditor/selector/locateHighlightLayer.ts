import { Object2D } from '@/dxCanvas'
import type { EditorView } from '..'
import { getEditingTextUuid, isVisibleInTree, visibleBounds } from '../visibility'

const DEFAULT_DURATION_MS = 1600

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * 屏幕空间临时定位高亮层（挂载于 sky，不写入工程文件与 PNG）。
 * 聚焦设备时绘制自动衰减的脉冲指示框，并在结束或销毁时彻底清理动画帧与定时器。
 */
export class LocateHighlightLayer extends Object2D {
  name = '定位高亮'
  enableCamera = false
  hittable = false
  editable = false
  index = 505

  private target?: Object2D
  private startedAt = 0
  private durationMs = DEFAULT_DURATION_MS
  private rafId?: number
  private timeoutId?: ReturnType<typeof setTimeout>

  constructor(private editor: EditorView) {
    super()
  }

  get activeTarget(): Object2D | undefined {
    return this.target
  }

  highlight(target: Object2D, durationMs = DEFAULT_DURATION_MS) {
    this.stopSchedule()
    const editingUuid = getEditingTextUuid(this.editor)
    if (!target || !isVisibleInTree(target, this.editor.tree, editingUuid)) {
      const hadTarget = Boolean(this.target)
      this.target = undefined
      if (hadTarget) this.editor.sky?.render()
      return
    }
    this.target = target
    this.startedAt = nowMs()
    this.durationMs = Math.max(200, durationMs)
    this.editor.sky?.render()
    this.scheduleNext()
  }

  clear() {
    const hadTarget = Boolean(this.target)
    this.stopSchedule()
    this.target = undefined
    if (hadTarget) this.editor.sky?.render()
  }

  private stopSchedule() {
    if (this.rafId !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId)
    }
    this.rafId = undefined
    if (this.timeoutId !== undefined) {
      clearTimeout(this.timeoutId)
      this.timeoutId = undefined
    }
  }

  private scheduleNext() {
    if (!this.target) return
    if (typeof requestAnimationFrame === 'function') {
      this.rafId = requestAnimationFrame(this.tick)
    } else {
      this.timeoutId = setTimeout(this.tick, this.durationMs)
    }
  }

  private tick = () => {
    this.rafId = undefined
    this.timeoutId = undefined
    if (!this.target) return
    const editingUuid = getEditingTextUuid(this.editor)
    if (!isVisibleInTree(this.target, this.editor.tree, editingUuid)) {
      this.target = undefined
      this.editor.sky?.render()
      return
    }
    const elapsed = nowMs() - this.startedAt
    if (elapsed >= this.durationMs) {
      this.target = undefined
      this.editor.sky?.render()
      return
    }
    this.editor.sky?.render()
    this.scheduleNext()
  }

  drawShape(ctx: CanvasRenderingContext2D) {
    const target = this.target
    if (!target) return
    const editingUuid = getEditingTextUuid(this.editor)
    if (!target.parent || !isVisibleInTree(target, this.editor.tree, editingUuid)) {
      this.stopSchedule()
      this.target = undefined
      return
    }
    const bounds = visibleBounds(target, this.editor.tree, editingUuid)
    if (!bounds) return
    const { minX, minY, maxX, maxY } = bounds
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
      return
    }
    const progress = Math.min(1, Math.max(0, (nowMs() - this.startedAt) / this.durationMs))
    if (progress >= 1) return

    const { sky } = this.editor
    const topLeft = sky.getPageByWorld(minX, minY)
    const bottomRight = sky.getPageByWorld(maxX, maxY)
    const left = Math.min(topLeft.x, bottomRight.x)
    const top = Math.min(topLeft.y, bottomRight.y)
    const width = Math.max(16, Math.abs(bottomRight.x - topLeft.x))
    const height = Math.max(16, Math.abs(bottomRight.y - topLeft.y))
    const cx = (topLeft.x + bottomRight.x) / 2
    const cy = (topLeft.y + bottomRight.y) / 2
    const rx = left - (width - Math.abs(bottomRight.x - topLeft.x)) / 2
    const ry = top - (height - Math.abs(bottomRight.y - topLeft.y)) / 2

    const fade = 1 - progress * progress
    const expand = 5 + progress * 11
    const pad = 4
    const bx = rx - pad
    const by = ry - pad
    const bw = width + pad * 2
    const bh = height + pad * 2
    const arm = Math.min(10, Math.max(5, Math.min(bw, bh) * 0.26))

    const drawBrackets = (x: number, y: number, w: number, h: number, a: number) => {
      ctx.beginPath()
      ctx.moveTo(x, y + a); ctx.lineTo(x, y); ctx.lineTo(x + a, y)
      ctx.moveTo(x + w - a, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + a)
      ctx.moveTo(x + w, y + h - a); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - a, y + h)
      ctx.moveTo(x + a, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - a)
      ctx.stroke()
    }

    ctx.save()
    // 外层低饱和衰减波纹角标
    ctx.setLineDash([])
    ctx.strokeStyle = '#64748B'
    ctx.globalAlpha = 0.42 * fade
    ctx.lineWidth = 1.4
    drawBrackets(bx - expand, by - expand, bw + expand * 2, bh + expand * 2, arm + 2)

    // 双层反差精密取景角标（适配深浅双色画布底色）
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
    ctx.globalAlpha = 0.88 * fade
    ctx.lineWidth = 3.1
    drawBrackets(bx, by, bw, bh, arm)

    ctx.strokeStyle = '#334155'
    ctx.globalAlpha = 0.94 * fade
    ctx.lineWidth = 1.75
    drawBrackets(bx, by, bw, bh, arm)

    // 中心轻柔定位环（极小图元也清晰可辨）
    ctx.strokeStyle = '#475569'
    ctx.globalAlpha = 0.36 * fade
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(cx, cy, Math.max(7, Math.min(24, Math.hypot(width, height) * 0.24)) + progress * 7, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  destroy() {
    this.stopSchedule()
    this.target = undefined
    super.destroy()
  }
}
