import { shouldSkipTextForLod, type LodLevel } from '../core/LodPolicy'
import type { ThemePaletteService } from '../core/ThemePaletteService'
import { emptyTable, TABLE_LIMITS, type DrawingTable } from '../schema'

export { emptyTable, TABLE_LIMITS, type DrawingTable }

const FIT_TEXT_CACHE_LIMIT = 1024
const fitTextCache = new Map<string, string>()

/** 清空表格文本截断 LRU 缓存（供字体重测或测试重置调用） */
export function clearTableTextCache(): void {
  fitTextCache.clear()
}

function fitText(ctx: CanvasRenderingContext2D, value: string, width: number): string {
  if (!(width > 0)) return ''
  const font = ctx.font || ''
  const key = `${font}\0${width}\0${value}`
  const cached = fitTextCache.get(key)
  if (cached !== undefined) {
    fitTextCache.delete(key)
    fitTextCache.set(key, cached)
    return cached
  }

  let result: string
  if (ctx.measureText(value).width <= width) {
    result = value
  } else {
    const letters = Array.from(value)
    if (ctx.measureText('…').width > width) {
      result = ''
    } else {
      let lo = 0
      let hi = letters.length
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (ctx.measureText(letters.slice(0, mid).join('') + '…').width <= width) lo = mid
        else hi = mid - 1
      }
      result = letters.slice(0, lo).join('') + '…'
    }
  }

  if (fitTextCache.size >= FIT_TEXT_CACHE_LIMIT) {
    const oldest = fitTextCache.keys().next().value
    if (oldest !== undefined) fitTextCache.delete(oldest)
  }
  fitTextCache.set(key, result)
  return result
}

/** This runs within the rectangle's existing transform, also in preview and PNG. */
export function drawTable(
  ctx: CanvasRenderingContext2D,
  table: DrawingTable,
  width: number,
  height: number,
  grid: boolean,
  palette?: ThemePaletteService,
  lod: LodLevel = 0,
  screenScale = 1
) {
  const { cells, header, color, fontSize } = table
  const rows = cells.length
  const cols = cells[0].length
  const w = width / cols
  const h = height / rows
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  ctx.clip()
  if (header) {
    const headerBg = 'rgba(67, 133, 216, 0.12)'
    ctx.fillStyle = palette?.enabled ? palette.resolve(headerBg, 'surface') : headerBg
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
  const size = Math.min(fontSize, Math.abs(h) * 0.72)
  if (!shouldSkipTextForLod(lod, size * (screenScale > 0 ? screenScale : 1))) {
    ctx.fillStyle = palette?.enabled ? palette.resolve(color, 'text') : color
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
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
  }
  ctx.restore()
}
