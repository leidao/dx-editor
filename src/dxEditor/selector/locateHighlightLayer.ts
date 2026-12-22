import { Object2D } from '@/dxCanvas'
import type { EditorView } from '..'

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
    if (!target || !target.parent || !target.visible) return
    const { minX, minY, maxX, maxY } = target.bounds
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
    const expand = 6 + progress * 14

    ctx.save()
    // 外圈扩散高亮环
    ctx.strokeStyle = '#1767DD'
    ctx.globalAlpha = 0.72 * fade
    ctx.lineWidth = 2.5
    ctx.setLineDash([])
    ctx.strokeRect(rx - expand, ry - expand, width + expand * 2, height + expand * 2)

    // 贴合目标的亮青/蓝色强调框与十字准星端点
    ctx.strokeStyle = '#00A896'
    ctx.globalAlpha = 0.92 * fade
    ctx.lineWidth = 2
    ctx.strokeRect(rx - 4, ry - 4, width + 8, height + 8)

    ctx.fillStyle = '#1767DD'
    ctx.globalAlpha = 0.14 * fade
    ctx.fillRect(rx - 4, ry - 4, width + 8, height + 8)

    // 中心轻柔定位点（极小图元也清晰可辨）
    ctx.globalAlpha = 0.55 * fade
    ctx.beginPath()
    ctx.arc(cx, cy, Math.max(8, Math.min(28, Math.hypot(width, height) * 0.25)) + progress * 8, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  destroy() {
    this.stopSchedule()
    this.target = undefined
    super.destroy()
  }
}
