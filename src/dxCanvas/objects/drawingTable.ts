export const TABLE_LIMITS = { rows: 50, columns: 12, text: 256, minFont: 8, maxFont: 72 }
export type DrawingTable = {
  cells: string[][]
  color: string
  fontSize: number
  header: boolean
}

export function emptyTable(rows = 4, columns = 3): DrawingTable {
  return {
    header: true, fontSize: 14, color: '#213654',
    cells: Array.from({ length: rows }, () => Array<string>(columns).fill(''))
  }
}

function fitText(ctx: CanvasRenderingContext2D, value: string, width: number) {
  if (ctx.measureText(value).width <= width) return value
  const letters = Array.from(value)
  if (ctx.measureText('…').width > width) return ''
  let lo = 0, hi = letters.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(letters.slice(0, mid).join('') + '…').width <= width) lo = mid
    else hi = mid - 1
  }
  return letters.slice(0, lo).join('') + '…'
}

/** This runs within the rectangle's existing transform, also in preview and PNG. */
export function drawTable(ctx: CanvasRenderingContext2D, table: DrawingTable, width: number, height: number, grid: boolean) {
  const { cells, header, color, fontSize } = table
  const rows = cells.length, cols = cells[0].length
  const w = width / cols, h = height / rows
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  ctx.clip()
  if (header) {
    ctx.fillStyle = 'rgba(67, 133, 216, 0.12)'
    ctx.fillRect(0, 0, width, h)
  }
  if (grid) {
    ctx.beginPath()
    for (let i = 1; i < rows; i++) {
      ctx.moveTo(0, h * i)
      ctx.lineTo(width, h * i)
    }
    for (let j = 1; j < cols; j++) {
      ctx.moveTo(w * j, 0)
      ctx.lineTo(w * j, height)
    }
    ctx.stroke()
  }
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const size = Math.min(fontSize, Math.abs(h) * 0.72)
  const available = Math.abs(w) - Math.min(12, Math.abs(w) / 5)
  for (let i = 0; i < rows; i++) {
    ctx.font = (i === 0 && header ? '600 ' : '') + size + 'px "PingFang SC", "Microsoft YaHei", sans-serif'
    for (let j = 0; j < cols; j++) {
      const value = cells[i][j]
      if (!value) continue
      const text = fitText(ctx, value.replace(/[\r\n\t]+/g, ' '), available)
      if (text) ctx.fillText(text, (j + 0.5) * w, (i + 0.5) * h, available)
    }
  }
  ctx.restore()
}
