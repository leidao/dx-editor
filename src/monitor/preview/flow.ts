import type { Line, ThemePaletteService } from '@/dxCanvas'
import type { Binding } from '../model'

type Mark = (x: number, y: number, dx: number, dy: number) => void

/** Walk the current polyline, including moving terminals. Spacing continues
 * through bends. Bound the work even for paths far outside the viewport. */
export function eachMarker(line: Line, seconds: number, direction: number, draw: Mark) {
  let x = 0, y = 0, total = 0
  line.forEachRenderPoint((u, v, index) => {
    if (index) total += Math.hypot(u - x, v - y)
    x = u
    y = v
  })
  if (!total || !Number.isFinite(total) || !direction) return
  const count = Math.min(256, Math.max(1, Math.round(total / 38)))
  const gap = total / count
  // Phase in cycles avoids a discontinuity when the line changes length.
  const phase = seconds * direction + 0.5
  let next = (phase - Math.floor(phase)) * gap
  let emitted = 0, traveled = 0
  line.forEachRenderPoint((u, v, index) => {
    if (index && emitted < count) {
      const length = Math.hypot(u - x, v - y)
      if (length > 0) {
        const dx = (u - x) / length, dy = (v - y) / length
        while (next < traveled + length && emitted < count) {
          draw(x + dx * (next - traveled), y + dy * (next - traveled), dx * direction, dy * direction)
          emitted++
          next += gap
        }
        traveled += length
      }
    }
    x = u
    y = v
  })
}

export function paintFlow(
  ctx: CanvasRenderingContext2D,
  line: Line,
  rule: Binding,
  seconds: number,
  direction: number,
  palette?: ThemePaletteService
) {
  const width = line.style.lineWidth || 2
  const time = seconds * rule.speed
  const flowColor = palette?.enabled ? palette.resolve(rule.activeColor, 'stroke') : rule.activeColor
  ctx.strokeStyle = flowColor
  if (!rule.variant) {
    ctx.lineWidth = Math.max(1.2, width * 0.55)
    ctx.setLineDash([5, 13])
    ctx.lineDashOffset = time * direction * -36
    line.tracePath(ctx)
    ctx.stroke()
    return
  }
  ctx.save()
  ctx.setLineDash([])
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.fillStyle = flowColor
  ctx.lineWidth = Math.min(4, Math.max(2.2, width * 0.64))
  const size = Math.min(8, Math.max(4.5, width * 1.25))
  const arrows = rule.variant === 'arrows'
  ctx.beginPath()
  eachMarker(line, time, direction, (x, y, dx, dy) => {
    if (arrows) {
      ctx.moveTo(x - (dx + dy) * size, y + (dx - dy) * size)
      ctx.lineTo(x + dx * size * 0.55, y + dy * size * 0.55)
      ctx.lineTo(x + (dy - dx) * size, y - (dx + dy) * size)
    } else {
      ctx.moveTo(x + size * 0.78, y)
      ctx.arc(x, y, size * 0.78, 0, Math.PI * 2)
      ctx.moveTo(x - dx * size * 1.8 + size * 0.37, y - dy * size * 1.8)
      ctx.arc(x - dx * size * 1.8, y - dy * size * 1.8, size * 0.37, 0, Math.PI * 2)
    }
  })
  if (arrows) ctx.stroke()
  else ctx.fill()
  ctx.restore()
}
