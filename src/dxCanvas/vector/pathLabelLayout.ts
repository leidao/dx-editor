import {
  computePathBounds,
  sampleArcTable,
  traceNormalizedPath,
  type PathArcTable,
  type PathBox
} from './pathGeometry'
import {
  flattenPathCommands,
  isPointInPathFill,
  type FlattenedSubpath
} from './pathHitTest'
import { parseSvgPathD } from './pathParser'
import type { ClipSpec, NormalizedPathCommand, PathLabelSpec } from './vectorSchema'
import { shouldSkipTextForLod, type LodLevel } from '../core/LodPolicy'
import type { ThemePaletteService } from '../core/ThemePaletteService'

export interface PlacedPathGlyph {
  readonly char: string
  readonly x: number
  readonly y: number
  readonly angleRad: number
  readonly width: number
}

export interface PathLabelLayoutResult {
  readonly glyphs: PlacedPathGlyph[]
  readonly flipped: boolean
  readonly fontSize: number
  readonly bounds: PathBox
}

interface ClipPathCacheEntry {
  readonly commands: readonly NormalizedPathCommand[]
  readonly subpaths: readonly FlattenedSubpath[]
  readonly box: PathBox
}

const clipPathCache = new Map<string, ClipPathCacheEntry>()
const MAX_CLIP_CACHE = 128

function getCachedClipPath(d: string): ClipPathCacheEntry | null {
  const hit = clipPathCache.get(d)
  if (hit) return hit
  const parsed = parseSvgPathD(d)
  if (!parsed.ok || parsed.commands.length === 0) return null
  const entry: ClipPathCacheEntry = {
    commands: parsed.commands,
    subpaths: flattenPathCommands(parsed.commands),
    box: computePathBounds(parsed.commands)
  }
  if (clipPathCache.size >= MAX_CLIP_CACHE) clipPathCache.clear()
  clipPathCache.set(d, entry)
  return entry
}

export function computeClipLocalBox(clip: ClipSpec): PathBox | null {
  if (clip.type === 'rect') {
    const x0 = Math.min(clip.x, clip.x + clip.width)
    const y0 = Math.min(clip.y, clip.y + clip.height)
    const x1 = Math.max(clip.x, clip.x + clip.width)
    const y1 = Math.max(clip.y, clip.y + clip.height)
    return { minX: x0, minY: y0, maxX: x1, maxY: y1 }
  }
  if (clip.type === 'ellipse') {
    const rx = Math.abs(clip.rx)
    const ry = Math.abs(clip.ry)
    return { minX: clip.cx - rx, minY: clip.cy - ry, maxX: clip.cx + rx, maxY: clip.cy + ry }
  }
  if (clip.type === 'path') {
    const cached = getCachedClipPath(clip.d)
    return cached && Number.isFinite(cached.box.minX) ? cached.box : null
  }
  return null
}

export function isPointInClipSpec(clip: ClipSpec, lx: number, ly: number): boolean {
  if (clip.type === 'rect') {
    const w = clip.width
    const h = clip.height
    if (w <= 0 || h <= 0) return false
    if (lx < clip.x || lx > clip.x + w || ly < clip.y || ly > clip.y + h) return false
    const r = Math.max(0, Math.min(clip.rx ?? 0, w * 0.5, h * 0.5))
    if (r <= 0) return true
    const cx = clip.x + w * 0.5
    const cy = clip.y + h * 0.5
    const dx = Math.max(Math.abs(lx - cx) - w * 0.5 + r, 0)
    const dy = Math.max(Math.abs(ly - cy) - h * 0.5 + r, 0)
    return dx * dx + dy * dy <= r * r
  }
  if (clip.type === 'ellipse') {
    const rx = Math.abs(clip.rx)
    const ry = Math.abs(clip.ry)
    if (rx <= 0 || ry <= 0) return false
    const nx = (lx - clip.cx) / rx
    const ny = (ly - clip.cy) / ry
    return nx * nx + ny * ny <= 1
  }
  if (clip.type === 'path') {
    const cached = getCachedClipPath(clip.d)
    if (!cached) return false
    const b = cached.box
    if (lx < b.minX || lx > b.maxX || ly < b.minY || ly > b.maxY) return false
    return isPointInPathFill(cached.subpaths, lx, ly, clip.fillRule ?? 'nonzero')
  }
  return false
}

export function applyCanvasClipSpec(ctx: CanvasRenderingContext2D, clip: ClipSpec): void {
  if (clip.type === 'rect') {
    const { x, y, width, height } = clip
    const r = Math.max(0, Math.min(clip.rx ?? 0, width * 0.5, height * 0.5))
    ctx.beginPath()
    if (r > 0 && typeof ctx.arcTo === 'function') {
      ctx.moveTo(x + r, y)
      ctx.lineTo(x + width - r, y)
      ctx.arcTo(x + width, y, x + width, y + r, r)
      ctx.lineTo(x + width, y + height - r)
      ctx.arcTo(x + width, y + height, x + width - r, y + height, r)
      ctx.lineTo(x + r, y + height)
      ctx.arcTo(x, y + height, x, y + height - r, r)
      ctx.lineTo(x, y + r)
      ctx.arcTo(x, y, x + r, y, r)
      ctx.closePath()
    } else {
      ctx.rect(x, y, width, height)
    }
    ctx.clip()
    return
  }
  if (clip.type === 'ellipse') {
    ctx.beginPath()
    ctx.ellipse(clip.cx, clip.cy, Math.abs(clip.rx), Math.abs(clip.ry), 0, 0, Math.PI * 2)
    ctx.closePath()
    ctx.clip()
    return
  }
  if (clip.type === 'path') {
    const cached = getCachedClipPath(clip.d)
    if (!cached) return
    traceNormalizedPath(ctx, cached.commands)
    if (clip.fillRule === 'evenodd') ctx.clip('evenodd')
    else ctx.clip()
  }
}

function defaultCharWidth(ch: string, fontSize: number): number {
  const code = ch.charCodeAt(0)
  return code > 0xff ? fontSize : fontSize * 0.6
}

/**
 * 沿路径弧长表逐字计算位置、切线角与防倒字翻转（Canvas 2D / exportSvg / bakeSvg 三端完全同源）。
 */
export function layoutPathLabelGlyphs(
  arcTable: PathArcTable,
  spec: PathLabelSpec,
  measureCharWidth?: (ch: string, fontSize: number) => number,
  worldLinearMat?: ArrayLike<number>
): PathLabelLayoutResult | null {
  const cleanText = typeof spec.text === 'string' ? spec.text.replace(/[\r\n\t]+/g, ' ') : ''
  if (!cleanText || arcTable.totalLength <= 1e-6) return null

  const chars = Array.from(cleanText)
  if (chars.length === 0) return null

  const fontSize =
    typeof spec.fontSize === 'number' && Number.isFinite(spec.fontSize) && spec.fontSize > 0
      ? spec.fontSize
      : 12
  const ratio =
    typeof spec.ratio === 'number' && Number.isFinite(spec.ratio)
      ? Math.max(0, Math.min(1, spec.ratio))
      : 0.5
  const offset =
    typeof spec.offset === 'number' && Number.isFinite(spec.offset) ? spec.offset : 0
  const spacing =
    typeof spec.letterSpacing === 'number' && Number.isFinite(spec.letterSpacing)
      ? spec.letterSpacing
      : 0
  const upright = spec.upright !== false

  const widths = chars.map(ch =>
    measureCharWidth ? measureCharWidth(ch, fontSize) : defaultCharWidth(ch, fontSize)
  )
  const totalAdvance =
    widths.reduce((acc, w) => acc + w, 0) + Math.max(0, chars.length - 1) * spacing

  const centerS = ratio * arcTable.totalLength
  const centerSample = sampleArcTable(arcTable, centerS)
  if (!centerSample) return null

  let worldTx = centerSample.tx
  let worldTy = centerSample.ty
  if (worldLinearMat) {
    const a = worldLinearMat[0], b = worldLinearMat[1], c = worldLinearMat[3], d = worldLinearMat[4]
    worldTx = a * centerSample.tx + c * centerSample.ty
    worldTy = b * centerSample.tx + d * centerSample.ty
  }
  const flipped = upright && (worldTx < -1e-6 || (Math.abs(worldTx) <= 1e-6 && worldTy < -1e-6))
  const dir = flipped ? -1 : 1

  const glyphs: PlacedPathGlyph[] = []
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const halfBox = fontSize * 0.65
  let cursor = 0

  for (let i = 0; i < chars.length; i++) {
    const w = widths[i]
    const relOffset = -totalAdvance * 0.5 + cursor + w * 0.5
    cursor += w + spacing
    const targetS = Math.max(0, Math.min(arcTable.totalLength, centerS + dir * relOffset))
    const sample = sampleArcTable(arcTable, targetS)
    if (!sample) continue

    const etx = dir * sample.tx
    const ety = dir * sample.ty
    const nx = -ety
    const ny = etx
    const gx = sample.x + nx * offset
    const gy = sample.y + ny * offset
    const angleRad = Math.atan2(ety, etx)
    const r = Math.max(halfBox, w * 0.6)
    if (gx - r < minX) minX = gx - r
    if (gx + r > maxX) maxX = gx + r
    if (gy - r < minY) minY = gy - r
    if (gy + r > maxY) maxY = gy + r
    glyphs.push({ char: chars[i], x: gx, y: gy, angleRad, width: w })
  }

  if (glyphs.length === 0) return null
  return {
    glyphs,
    flipped,
    fontSize,
    bounds: { minX, minY, maxX, maxY }
  }
}

const IDENTITY_LINEAR = [1, 0, 0, 0, 1] as const
const FLIPPED_LINEAR = [-1, 0, 0, 0, -1] as const

/**
 * 一次性按正/反两个防倒字方向取最大局部外扩上界（含对角旋转投影余量），
 * 确保节点自身或父 Group 任意角度旋转后脏矩形缓存始终包住沿线文字，移动或隐藏 0 残影。
 */
export function computeMaxPathLabelLocalPad(
  arcTable: PathArcTable,
  spec: PathLabelSpec | undefined,
  base: PathBox
): number {
  if (!spec?.text || !Number.isFinite(base.minX) || base.minX > base.maxX) return 0
  const wideMeasure = (ch: string, fs: number) =>
    Math.max(defaultCharWidth(ch, fs) * 1.15, fs * 0.78)
  let maxPad = 0
  for (const mat of [IDENTITY_LINEAR, FLIPPED_LINEAR]) {
    const layout = layoutPathLabelGlyphs(arcTable, spec, wideMeasure, mat)
    if (!layout) continue
    const margin = layout.fontSize * 0.25 + 2
    const dx = Math.max(0, base.minX - (layout.bounds.minX - margin), layout.bounds.maxX + margin - base.maxX)
    const dy = Math.max(0, base.minY - (layout.bounds.minY - margin), layout.bounds.maxY + margin - base.maxY)
    const pad = Math.hypot(dx, dy)
    if (pad > maxPad) maxPad = pad
  }
  return Math.ceil(maxPad)
}

export const PATH_LABEL_FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", sans-serif'

export function drawPathLabelOnCanvas(
  ctx: CanvasRenderingContext2D,
  arcTable: PathArcTable,
  spec: PathLabelSpec,
  fallbackColor: string,
  palette: ThemePaletteService | undefined,
  lod: LodLevel,
  screenScale: number,
  worldLinearMat?: ArrayLike<number>
): void {
  const fontSize =
    typeof spec.fontSize === 'number' && Number.isFinite(spec.fontSize) && spec.fontSize > 0
      ? spec.fontSize
      : 12
  if (lod > 0 && shouldSkipTextForLod(lod, fontSize * screenScale)) return

  ctx.save()
  try {
    ctx.font = `400 ${fontSize}px ${PATH_LABEL_FONT_FAMILY}`
    const layout = layoutPathLabelGlyphs(
      arcTable,
      spec,
      typeof ctx.measureText === 'function' ? ch => ctx.measureText(ch).width : undefined,
      worldLinearMat
    )
    if (!layout) return
    const rawColor = spec.color || fallbackColor || '#183452'
    ctx.fillStyle = palette?.enabled ? palette.resolve(rawColor, 'text') : rawColor
    ctx.shadowBlur = 0
    ctx.shadowColor = 'transparent'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let i = 0; i < layout.glyphs.length; i++) {
      const g = layout.glyphs[i]
      ctx.save()
      ctx.translate(g.x, g.y)
      if (Math.abs(g.angleRad) > 1e-6) ctx.rotate(g.angleRad)
      ctx.fillText(g.char, 0, 0)
      ctx.restore()
    }
  } finally {
    ctx.restore()
  }
}
