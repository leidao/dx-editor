import { shouldSkipShadowForLod, type LodLevel } from '../core/LodPolicy'
import {
  resolveNodeColorRoles,
  type ThemeColorRole,
  type ThemePaletteService
} from '../core/ThemePaletteService'
import { Bounds } from '../math/Bounds'
import type { Object2D } from '../objects/Object2D'
import type { BasicStyle } from '../style/BasicStyle'
import type { StandStyle } from '../style/StandStyle'
import {
  VECTOR_LIMITS,
  type GradientSpec,
  type PatternSpec
} from './vectorSchema'

interface GradientCacheEntry {
  sig: string
  gradient: CanvasGradient
}

const gradientCache = new WeakMap<object, GradientCacheEntry>()
const patternTileCache = new Map<string, CanvasPattern>()
const MAX_PATTERN_CACHE = 128
const _scratchBounds = new Bounds()

function mapPaintColor(
  color: string,
  role: ThemeColorRole,
  palette: ThemePaletteService | undefined
): string {
  return palette?.enabled ? palette.resolve(color, role) : color
}

function buildGradientSig(
  spec: GradientSpec,
  fillRole: ThemeColorRole,
  palette: ThemePaletteService | undefined,
  box: Bounds | null
): string {
  const themeTag = palette?.enabled ? `${palette.cacheKey}@${palette.version}|${fillRole}` : 'raw'
  const boxTag = box ? `${box.minX},${box.minY},${box.width},${box.height}` : ''
  const stopTag = spec.stops
    .map(s => `${s.offset}:${mapPaintColor(s.color, fillRole, palette)}`)
    .join(';')
  if (spec.type === 'linear') {
    return `L|${themeTag}|${spec.units ?? 'u'}|${boxTag}|${spec.x0},${spec.y0},${spec.x1},${spec.y1}|${stopTag}`
  }
  return `R|${themeTag}|${spec.units ?? 'u'}|${boxTag}|${spec.cx},${spec.cy},${spec.r},${spec.fx ?? spec.cx},${spec.fy ?? spec.cy},${spec.r0 ?? 0}|${stopTag}`
}

export function resolveCanvasGradient(
  node: Object2D,
  spec: GradientSpec,
  ctx: CanvasRenderingContext2D,
  fillRole: ThemeColorRole,
  palette?: ThemePaletteService
): CanvasGradient | string | undefined {
  if (!Array.isArray(spec.stops) || spec.stops.length < 2) return undefined
  const fallbackColor = mapPaintColor(spec.stops[0].color, fillRole, palette)
  if (
    typeof ctx.createLinearGradient !== 'function' ||
    typeof ctx.createRadialGradient !== 'function'
  ) {
    return fallbackColor
  }

  const useBBox = spec.units === 'objectBoundingBox'
  const box = useBBox ? node.getLocalContentBounds(_scratchBounds) : null
  if (useBBox && (!box || box.minX > box.maxX || box.minY > box.maxY)) {
    return fallbackColor
  }

  const sig = buildGradientSig(spec, fillRole, palette, box)
  const hit = gradientCache.get(node)
  if (hit && hit.sig === sig) {
    return hit.gradient
  }

  let grad: CanvasGradient
  if (spec.type === 'linear') {
    const x0 = box ? box.minX + spec.x0 * box.width : spec.x0
    const y0 = box ? box.minY + spec.y0 * box.height : spec.y0
    const x1 = box ? box.minX + spec.x1 * box.width : spec.x1
    const y1 = box ? box.minY + spec.y1 * box.height : spec.y1
    grad = ctx.createLinearGradient(x0, y0, x1, y1)
  } else {
    const scaleX = box ? box.width : 1
    const scaleY = box ? box.height : 1
    const scaleR = box ? Math.max(box.width, box.height) : 1
    const ox = box ? box.minX : 0
    const oy = box ? box.minY : 0
    const cx = ox + spec.cx * scaleX
    const cy = oy + spec.cy * scaleY
    const fx = ox + (spec.fx ?? spec.cx) * scaleX
    const fy = oy + (spec.fy ?? spec.cy) * scaleY
    const r0 = Math.max(0, (spec.r0 ?? 0) * scaleR)
    const r1 = Math.max(1e-3, spec.r * scaleR)
    grad = ctx.createRadialGradient(fx, fy, r0, cx, cy, r1)
  }

  for (let i = 0; i < spec.stops.length; i++) {
    const stop = spec.stops[i]
    const off = Math.max(0, Math.min(1, Number(stop.offset) || 0))
    grad.addColorStop(off, mapPaintColor(stop.color, fillRole, palette))
  }

  gradientCache.set(node, { sig, gradient: grad })
  return grad
}

function createOffscreenTileCanvas(size: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null
  }
  const tile = document.createElement('canvas')
  if (!tile || typeof tile.getContext !== 'function') return null
  tile.width = size
  tile.height = size
  return tile
}

export function resolveCanvasPattern(
  spec: PatternSpec,
  ctx: CanvasRenderingContext2D,
  fillRole: ThemeColorRole,
  strokeRole: ThemeColorRole,
  palette?: ThemePaletteService
): CanvasPattern | string {
  const fg = mapPaintColor(spec.color, strokeRole, palette)
  const bg =
    spec.background && spec.background !== 'none' && spec.background !== 'transparent'
      ? mapPaintColor(spec.background, fillRole, palette)
      : ''

  if (typeof ctx.createPattern !== 'function') {
    return bg || fg
  }

  const rawSpacing = Math.max(
    VECTOR_LIMITS.minPatternSpacing,
    Math.min(VECTOR_LIMITS.maxPatternSpacing, Number(spec.spacing) || 12)
  )
  const tileSize = Math.max(2, Math.round(rawSpacing))
  const sw = Math.max(0.5, Math.min(VECTOR_LIMITS.maxPatternStrokeWidth, Number(spec.strokeWidth) || 1.5))
  const r = Math.max(0.5, Math.min(tileSize * 0.5, Number(spec.radius) || Math.min(2.5, tileSize * 0.16)))
  const defaultAngle = spec.type === 'hatch-45' ? -45 : spec.type === 'hatch-cross' ? 45 : 0
  const angleDeg = typeof spec.angle === 'number' && Number.isFinite(spec.angle) ? spec.angle : defaultAngle
  const hasDomMatrix = typeof DOMMatrix !== 'undefined'

  const key = `${spec.type}|${fg}|${bg}|${tileSize}|${rawSpacing}|${sw}|${r}|${angleDeg}|${hasDomMatrix ? 1 : 0}`
  const cached = patternTileCache.get(key)
  if (cached) return cached

  const tile = createOffscreenTileCanvas(tileSize)
  const tctx = tile?.getContext('2d')
  if (!tile || !tctx) return bg || fg

  if (bg) {
    tctx.fillStyle = bg
    tctx.fillRect(0, 0, tileSize, tileSize)
  }

  tctx.strokeStyle = fg
  tctx.fillStyle = fg
  tctx.lineWidth = sw
  tctx.lineCap = 'square'

  if (spec.type === 'dots') {
    tctx.beginPath()
    tctx.arc(tileSize * 0.5, tileSize * 0.5, r, 0, Math.PI * 2)
    tctx.fill()
  } else if (hasDomMatrix) {
    tctx.beginPath()
    tctx.moveTo(0, tileSize * 0.5)
    tctx.lineTo(tileSize, tileSize * 0.5)
    if (spec.type === 'hatch-cross') {
      tctx.moveTo(tileSize * 0.5, 0)
      tctx.lineTo(tileSize * 0.5, tileSize)
    }
    tctx.stroke()
  } else if (spec.type === 'hatch-45' || spec.type === 'hatch-cross') {
    tctx.beginPath()
    for (const k of [-tileSize, 0, tileSize]) {
      tctx.moveTo(0, tileSize + k)
      tctx.lineTo(tileSize, k)
      if (spec.type === 'hatch-cross') {
        tctx.moveTo(0, k)
        tctx.lineTo(tileSize, tileSize + k)
      }
    }
    tctx.stroke()
  } else {
    tctx.beginPath()
    tctx.moveTo(0, tileSize * 0.5)
    tctx.lineTo(tileSize, tileSize * 0.5)
    tctx.stroke()
  }

  const pattern = ctx.createPattern(tile, 'repeat')
  if (!pattern) return bg || fg

  if (hasDomMatrix && typeof pattern.setTransform === 'function') {
    const scale = rawSpacing / tileSize
    if (Math.abs(angleDeg) > 1e-6 || Math.abs(scale - 1) > 1e-6) {
      const m = new DOMMatrix()
      if (Math.abs(angleDeg) > 1e-6) m.rotateSelf(angleDeg)
      if (Math.abs(scale - 1) > 1e-6) m.scaleSelf(scale, scale)
      pattern.setTransform(m)
    }
  }

  if (patternTileCache.size >= MAX_PATTERN_CACHE) patternTileCache.clear()
  patternTileCache.set(key, pattern)
  return pattern
}

export function clearVectorStyleCache(): void {
  patternTileCache.clear()
}

export function applyVectorStyleExtras(
  node: Object2D,
  paint: BasicStyle,
  ctx: CanvasRenderingContext2D,
  palette: ThemePaletteService | undefined,
  lod: LodLevel
): void {
  const stand = paint as StandStyle
  if (stand.fillGradient || stand.fillPattern) {
    const { fillRole, strokeRole } = resolveNodeColorRoles(node, stand)
    if (stand.fillPattern) {
      ctx.fillStyle = resolveCanvasPattern(stand.fillPattern, ctx, fillRole, strokeRole, palette)
    } else if (stand.fillGradient) {
      const grad = resolveCanvasGradient(node, stand.fillGradient, ctx, fillRole, palette)
      if (grad) ctx.fillStyle = grad
    }
  }

  const glow = paint.glow
  if (glow && glow.blur > 0 && glow.color && !shouldSkipShadowForLod(lod)) {
    if (!paint.shadowColor) {
      ctx.shadowColor = mapPaintColor(glow.color, 'shadow', palette)
      ctx.shadowBlur = Math.min(VECTOR_LIMITS.maxGlowBlur, glow.blur)
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 0
    }
  }
}
