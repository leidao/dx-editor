import type { Text } from '@/dxCanvas'
import type { Point, Sample } from '../model'
import { reading } from '../rules'

// An empty or padded string is data. Keep its boundaries visible even in a single line.
export function readingLabel(point: Point, sample?: Sample) {
  const text = reading(point, sample)
  if (sample?.quality === 'good' && typeof sample.value === 'string' &&
      (!text || text === '—' || /(^\s|\s$|[\r\n\t"\\]|\s\s)/u.test(text))) return JSON.stringify(text)
  return text
}

function singleLine(text: string) {
  return text.replace(/[\r\n\t\u2028\u2029]+/gu, ' ')
}

// Fit the label to the space available, keeping surrogate pairs intact.
function shorten(ctx: CanvasRenderingContext2D, text: string, width: number) {
  if (text.length <= 128 && ctx.measureText(text).width <= width) return text
  const chars = Array.from(text.slice(0, 130))
  let lo = 0
  let hi = Math.min(128, chars.length - 1)
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(chars.slice(0, mid).join('') + '…').width <= width) lo = mid
    else hi = mid - 1
  }
  return chars.slice(0, lo).join('') + '…'
}

let measure: CanvasRenderingContext2D | undefined

export function readoutWidth(node: Text) {
  const em = node._style.fontSize
  return node.maxWidth ?? Math.max(8 * em, Math.min(12 * em, node.size.x))
}

export function fitReadout(node: Text, width: number, prefix: string, value: string, numeric: boolean) {
  const ctx = measure ??= document.createElement('canvas').getContext('2d')!
  node._style.setFont(ctx)
  const core = singleLine(value)
  if (core.length > 128) return shorten(ctx, core, width)
  const remaining = width - ctx.measureText(core).width
  const dots = ctx.measureText('…').width
  if (remaining >= 0) {
    if (!prefix || remaining < dots) return core
    return shorten(ctx, singleLine(prefix), remaining) + core
  }
  // Let Canvas fit the full number to the design width. An incomplete
  // exponent or missing integer digit would change its apparent magnitude.
  if (numeric) {
    const figure = core.split(' ', 1)[0]
    if (core === figure || ctx.measureText(figure).width + dots >= width) {
      return core === figure ? figure : figure + '…'
    }
  }
  return shorten(ctx, core, width)
}

type BadgeAnchor = { x: number, bottom: number, width: number, height: number }
type Viewport = { viewportWidth: number, viewportHeight: number }

export function drawBadge(ctx: CanvasRenderingContext2D, message: string,
  { x, bottom, width, height }: BadgeAnchor, { viewportWidth, viewportHeight }: Viewport, accent?: string
) {
  if (viewportWidth < 36 || viewportHeight < 29 || x + width / 2 < 0 || x - width / 2 > viewportWidth ||
      bottom < 0 || bottom - height > viewportHeight) return
  const labelWidth = Math.min(260, Math.max(72, width * 1.25), viewportWidth - 20)
  const label = shorten(ctx, singleLine(message), labelWidth)
  const w = ctx.measureText(label).width + 12
  const left = Math.max(4, Math.min(x - w / 2, viewportWidth - 4 - w))
  const top = Math.max(4, Math.min(bottom + 4, viewportHeight - 25))
  ctx.fillStyle = '#173653'
  ctx.fillRect(left, top, w, 21)
  if (accent) {
    ctx.fillStyle = accent
    ctx.fillRect(left, top + 19, w, 2)
  }
  ctx.fillStyle = '#FFFFFF'
  ctx.fillText(label, left + 6, top + 11)
}
