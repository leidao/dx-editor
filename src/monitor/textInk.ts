import { Bounds, Text, Vector2 } from '@/dxCanvas'

// TextMetrics describes filled glyphs, without the projecting tips of strokeText.
// Probe only mitered strokes. Keep a conservative bound when there is no room to sample.
export function measureTextStroke(node: Text, ink: Bounds, lineWidth: number, budget: { pixels: number }) {
  const { style } = node
  const join = style.lineJoin ?? 'miter'
  const limit = style.miterLimit && style.miterLimit > 0 ? style.miterLimit : 10
  const miter = join === 'miter' && limit > 1
  const [a, b, , c, d, , tx, ty] = node.worldMatrix.elements
  const radius = lineWidth / 2 * (miter ? limit : 1)
  const dx = radius * Math.hypot(a, c)
  const dy = radius * Math.hypot(b, d)
  const left = ink.minX - dx, top = ink.minY - dy
  const right = ink.maxX + dx, bottom = ink.maxY + dy
  const fallback = () => ink.expand(new Vector2(left, top), new Vector2(right, bottom))
  if (!miter || !budget.pixels) return fallback()

  // Use the same measuring resolution for the initial size and any reduced export.
  const scale = Math.min(2, 2046 / (right - left), 2046 / (bottom - top))
  const width = Math.ceil((right - left) * scale) + 2
  const height = Math.ceil((bottom - top) * scale) + 2
  if (scale < 0.25 || width * height > budget.pixels) return fallback()
  budget.pixels -= width * height
  const canvas = document.createElement('canvas')
  try {
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx?.getImageData) return fallback()
    ctx.scale(scale, scale)
    ctx.transform(a, b, c, d, tx - left + 1 / scale, ty - top + 1 / scale)
    // The world matrix already includes the offset. Measure the glyphs alone.
    const sample = new Text({ text: node.getText(), maxWidth: node.maxWidth, style: {
      ...style, strokeStyle: '#000', fillStyle: undefined, shadowColor: undefined,
      globalAlpha: 1, globalCompositeOperation: 'source-over', clip: false
    } })
    sample.drawShape(ctx)
    const pixels = ctx.getImageData(0, 0, width, height).data
    let x0 = width, y0 = height, x1 = -1, y1 = -1
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!pixels[4 * (y * width + x) + 3]) continue
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
    }
    if (x1 < 0 || !x0 || !y0 || x1 === width - 1 || y1 === height - 1) return fallback()
    ink.expand(new Vector2(left + (x0 - 1) / scale, top + (y0 - 1) / scale),
      new Vector2(left + x1 / scale, top + y1 / scale))
  } finally { canvas.width = canvas.height = 0 }
}
