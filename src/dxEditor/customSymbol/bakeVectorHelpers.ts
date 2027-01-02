import {
  formatSvgNumber,
  formatSymbolSvgAttr,
  sanitizeSvgPaintColor,
  sanitizeSymbolSvgText
} from '#core/svg/svgSafe'
import { clampByte, parseCssColor } from '#core/theme/colorMath'
import {
  formatNormalizedPathD,
  layoutPathLabelGlyphs,
  parseSvgPathD,
  type Matrix3,
  type PathArcTable,
  type PathBox,
  type StandStyleType
} from '@dx/canvas'
import type { ClipSpec, GradientSpec, PathLabelSpec, PatternSpec } from '@dx/canvas/schema'
import { hasInk } from '@/monitor/ink'

const fmt = formatSvgNumber
const attr = formatSymbolSvgAttr
const SAFE_SYMBOL_FONT_FAMILY = 'PingFang SC, Microsoft YaHei, sans-serif'

/** 单图形烘焙矢量图案元素硬上限（<= 200），超限自动拉大间距降采样确保烘焙体积稳定 <= 64 KB */
export const MAX_BAKED_PATTERN_PRIMITIVES = 180

export interface BakeDefsHost {
  defs: string[]
  seq: number
  measureCtx: CanvasRenderingContext2D | null
}

function toHex6(r: number, g: number, b: number): string {
  const h = (n: number) => clampByte(n).toString(16).padStart(2, '0').toUpperCase()
  return `#${h(r)}${h(g)}${h(b)}`
}

/** 将渐变色标颜色清洗为 checkImage 100% 放行的纯色 + stop-opacity */
function sanitizeBakedStopColor(rawColor: string): { color: string; opacity?: string } {
  const safe = sanitizeSvgPaintColor(rawColor, '#254F82', { allowNone: false })
  const parsed = parseCssColor(safe)
  if (!parsed) return { color: safe }
  const hex = toHex6(parsed.r, parsed.g, parsed.b)
  if (parsed.a < 1 - 1e-4) {
    const op = fmt(Math.max(0, Math.min(1, parsed.a)))
    return op !== '1' ? { color: hex, opacity: op } : { color: hex }
  }
  return { color: hex }
}

/**
 * 烘焙结构化渐变定义（严格驼峰 <linearGradient>/<radialGradient>、ID 匹配 [\w:.-]+、返回无引号 url(#id)）。
 */
export function bakeGradientDef(spec: GradientSpec, bctx: BakeDefsHost): string | undefined {
  if (!Array.isArray(spec.stops) || spec.stops.length < 2) return undefined
  const id = `dxg_${++bctx.seq}`
  const units = spec.units === 'objectBoundingBox' ? 'objectBoundingBox' : 'userSpaceOnUse'
  const stopsXml = spec.stops.map(s => {
    const offVal = Number(s.offset)
    const off = fmt(Number.isFinite(offVal) ? Math.max(0, Math.min(1, offVal)) : 0)
    const { color, opacity } = sanitizeBakedStopColor(s.color)
    return `<stop offset="${off}" stop-color="${color}"${opacity ? ` stop-opacity="${opacity}"` : ''}/>`
  }).join('')

  if (spec.type === 'linear') {
    bctx.defs.push(
      `<linearGradient id="${id}" gradientUnits="${units}"` +
      ` x1="${fmt(spec.x0)}" y1="${fmt(spec.y0)}" x2="${fmt(spec.x1)}" y2="${fmt(spec.y1)}">` +
      `${stopsXml}</linearGradient>`
    )
  } else {
    const safeR = Number.isFinite(spec.r) ? Math.max(0, spec.r) : 0
    const fxAttr = typeof spec.fx === 'number' && Number.isFinite(spec.fx) ? ` fx="${fmt(spec.fx)}"` : ''
    const fyAttr = typeof spec.fy === 'number' && Number.isFinite(spec.fy) ? ` fy="${fmt(spec.fy)}"` : ''
    const frAttr = typeof spec.r0 === 'number' && Number.isFinite(spec.r0) && spec.r0 > 0 ? ` fr="${fmt(spec.r0)}"` : ''
    bctx.defs.push(
      `<radialGradient id="${id}" gradientUnits="${units}"` +
      ` cx="${fmt(spec.cx)}" cy="${fmt(spec.cy)}" r="${fmt(safeR)}"${fxAttr}${fyAttr}${frAttr}>` +
      `${stopsXml}</radialGradient>`
    )
  }
  return `url(#${id})`
}

/** 烘焙 Group / Box 的 clipShape 为严格驼峰 <clipPath id="dxc_N"> */
export function bakeClipShapeDef(clip: ClipSpec, bctx: BakeDefsHost): string | undefined {
  let inner = ''
  if (clip.type === 'rect') {
    const w = Number.isFinite(clip.width) ? Math.max(0, clip.width) : 0
    const h = Number.isFinite(clip.height) ? Math.max(0, clip.height) : 0
    const rawRx = typeof clip.rx === 'number' && Number.isFinite(clip.rx) ? clip.rx : 0
    const r = Math.max(0, Math.min(rawRx, w * 0.5, h * 0.5))
    inner =
      `<rect x="${fmt(clip.x)}" y="${fmt(clip.y)}" width="${fmt(w)}" height="${fmt(h)}"` +
      `${r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : ''}/>`
  } else if (clip.type === 'ellipse') {
    const rx = Number.isFinite(clip.rx) ? Math.max(0, Math.abs(clip.rx)) : 0
    const ry = Number.isFinite(clip.ry) ? Math.max(0, Math.abs(clip.ry)) : 0
    inner =
      `<ellipse cx="${fmt(clip.cx)}" cy="${fmt(clip.cy)}"` +
      ` rx="${fmt(rx)}" ry="${fmt(ry)}"/>`
  } else if (clip.type === 'path') {
    const parsed = parseSvgPathD(clip.d)
    if (!parsed.ok || parsed.commands.length === 0) return undefined
    inner =
      `<path d="${formatNormalizedPathD(parsed.commands)}"` +
      `${clip.fillRule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/>`
  }
  if (!inner) return undefined
  const id = `dxc_${++bctx.seq}`
  bctx.defs.push(`<clipPath id="${id}">${inner}</clipPath>`)
  return id
}

function clipInfiniteLineToBox(
  px: number,
  py: number,
  ux: number,
  uy: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): [number, number, number, number] | null {
  let t0 = -1e9
  let t1 = 1e9
  const checks: [number, number][] = [
    [-ux, px - minX],
    [ux, maxX - px],
    [-uy, py - minY],
    [uy, maxY - py]
  ]
  for (let i = 0; i < 4; i++) {
    const [p, q] = checks[i]
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return null
        if (r > t0) t0 = r
      } else {
        if (r < t0) return null
        if (r < t1) t1 = r
      }
    }
  }
  if (t1 <= t0) return null
  return [px + t0 * ux, py + t0 * uy, px + t1 * ux, py + t1 * uy]
}

/**
 * 将 4 种参数化矢量图案展开为单条合并 <path d="..."/>（绝不使用 <pattern>）：
 * - 单图形最大图元数严格限制在 MAX_BAKED_PATTERN_PRIMITIVES (180 <= 200) 以内；
 * - 大尺寸高密度图形自动按比例拉大有效间距降采样，确保烘焙 SVG 稳定 <= 64 KB。
 */
export function buildMergedPatternPath(
  spec: PatternSpec,
  box: PathBox
): { d: string; count: number; isDots: boolean; strokeWidth: number } {
  const w = box.maxX - box.minX
  const h = box.maxY - box.minY
  if (!(w > 0 && h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return { d: '', count: 0, isDots: spec.type === 'dots', strokeWidth: 1.5 }
  }

  const baseSpacing = Math.max(2, Number(spec.spacing) || 12)
  const sw = Math.max(0.5, Math.min(64, Number(spec.strokeWidth) || 1.5))

  if (spec.type === 'dots') {
    const cx = (box.minX + box.maxX) * 0.5
    const cy = (box.minY + box.maxY) * 0.5
    const rad = ((Number(spec.angle) || 0) * Math.PI) / 180
    const cosA = Math.cos(rad)
    const sinA = Math.sin(rad)
    const spanW = Math.abs(rad) < 1e-6 ? w : Math.hypot(w, h)
    const spanH = Math.abs(rad) < 1e-6 ? h : spanW
    const estTotal = (Math.floor(spanW / baseSpacing) + 1) * (Math.floor(spanH / baseSpacing) + 1)
    const spacing =
      estTotal > MAX_BAKED_PATTERN_PRIMITIVES
        ? Math.max(baseSpacing, Math.sqrt((spanW * spanH) / (MAX_BAKED_PATTERN_PRIMITIVES * 0.82)))
        : baseSpacing
    const rRatio = spacing / baseSpacing
    const baseR = Math.max(0.6, Math.min(baseSpacing * 0.45, Number(spec.radius) || Math.min(2.5, baseSpacing * 0.16)))
    const r = Math.min(spacing * 0.42, baseR * Math.sqrt(rRatio))
    const rf = fmt(r)

    const uHalf = spanW * 0.5
    const vHalf = spanH * 0.5
    const uStart = -Math.floor(uHalf / spacing) * spacing
    const vStart = -Math.floor(vHalf / spacing) * spacing
    const segs: string[] = []
    let count = 0

    for (let v = vStart; v <= vHalf + 1e-6 && count < MAX_BAKED_PATTERN_PRIMITIVES; v += spacing) {
      for (let u = uStart; u <= uHalf + 1e-6 && count < MAX_BAKED_PATTERN_PRIMITIVES; u += spacing) {
        const dx = cx + u * cosA - v * sinA
        const dy = cy + u * sinA + v * cosA
        if (dx + r < box.minX || dx - r > box.maxX || dy + r < box.minY || dy - r > box.maxY) {
          continue
        }
        segs.push(
          `M${fmt(dx - r)} ${fmt(dy)} A${rf} ${rf} 0 1 0 ${fmt(dx + r)} ${fmt(dy)} A${rf} ${rf} 0 1 0 ${fmt(dx - r)} ${fmt(dy)} Z`
        )
        count++
      }
    }
    return { d: segs.join(' '), count, isDots: true, strokeWidth: sw }
  }

  const defAngle = spec.type === 'hatch-45' ? -45 : spec.type === 'hatch-cross' ? 45 : 0
  const baseAngle = typeof spec.angle === 'number' && Number.isFinite(spec.angle) ? spec.angle : defAngle
  const angles = spec.type === 'hatch-cross' ? [baseAngle, baseAngle + 90] : [baseAngle]
  const budgetPerDir = Math.floor(MAX_BAKED_PATTERN_PRIMITIVES / angles.length)
  const pad = sw + 1
  const cMinX = box.minX - pad
  const cMinY = box.minY - pad
  const cMaxX = box.maxX + pad
  const cMaxY = box.maxY + pad
  const corners: [number, number][] = [
    [cMinX, cMinY],
    [cMaxX, cMinY],
    [cMinX, cMaxY],
    [cMaxX, cMaxY]
  ]

  const segs: string[] = []
  let count = 0
  for (const deg of angles) {
    const rad = (deg * Math.PI) / 180
    const ux = Math.cos(rad)
    const uy = Math.sin(rad)
    const nx = -uy
    const ny = ux
    let nMin = Infinity
    let nMax = -Infinity
    for (const [qx, qy] of corners) {
      const proj = qx * nx + qy * ny
      if (proj < nMin) nMin = proj
      if (proj > nMax) nMax = proj
    }
    const span = Math.max(1, nMax - nMin)
    const estLines = Math.floor(span / baseSpacing) + 1
    const spacing =
      estLines > budgetPerDir ? span / Math.max(1, budgetPerDir - 1) : baseSpacing
    const startProj = Math.ceil(nMin / spacing) * spacing
    let dirCount = 0
    for (
      let dProj = startProj;
      dProj <= nMax + 1e-6 && dirCount < budgetPerDir && count < MAX_BAKED_PATTERN_PRIMITIVES;
      dProj += spacing
    ) {
      const clipped = clipInfiniteLineToBox(nx * dProj, ny * dProj, ux, uy, cMinX, cMinY, cMaxX, cMaxY)
      if (clipped) {
        segs.push(`M${fmt(clipped[0])} ${fmt(clipped[1])} L${fmt(clipped[2])} ${fmt(clipped[3])}`)
        dirCount++
        count++
      }
    }
  }

  return { d: segs.join(' '), count, isDots: false, strokeWidth: sw }
}

/** 烘焙填充图案为 <clipPath id="dxpc_N"> + 单条合并 <path d="..."/>（含可选底色与描边） */
export function bakePatternFilledShape(
  spec: PatternSpec,
  localBox: PathBox,
  clipShapeTag: string,
  outlineTagBuilder: (paintAttrs: string) => string,
  strokeAttrsOnly: string,
  alpha: number,
  surfaceBg: boolean,
  matrixAttr: string,
  glowHaloSvg: string,
  bctx: BakeDefsHost
): string {
  const clipId = `dxpc_${++bctx.seq}`
  bctx.defs.push(`<clipPath id="${clipId}">${clipShapeTag}</clipPath>`)

  const parts: string[] = []
  if (glowHaloSvg) parts.push(glowHaloSvg)

  if (spec.background && hasInk(spec.background)) {
    const safeBg = sanitizeSvgPaintColor(spec.background, 'none')
    if (safeBg !== 'none') {
      const surf = surfaceBg ? ' data-fill-role="surface"' : ''
      parts.push(outlineTagBuilder(`${surf}${attr('fill', safeBg)} stroke="none"`))
    }
  }

  const merged = buildMergedPatternPath(spec, localBox)
  if (merged.d) {
    const safeColor = sanitizeSvgPaintColor(spec.color, '#254F82', { allowNone: false })
    const patPaint = merged.isDots
      ? `${attr('fill', safeColor)} stroke="none"`
      : ` fill="none"${attr('stroke', safeColor)} stroke-width="${fmt(merged.strokeWidth)}"`
    parts.push(`<g clip-path="url(#${clipId})"><path d="${merged.d}"${patPaint}/></g>`)
  }

  if (strokeAttrsOnly) {
    parts.push(outlineTagBuilder(` fill="none"${strokeAttrsOnly}`))
  }

  const opAttr =
    alpha > 0 && alpha < 1 - 1e-6 && fmt(alpha) !== '0' && fmt(alpha) !== '1'
      ? ` opacity="${fmt(alpha)}"`
      : ''
  return `<g${matrixAttr}${opAttr}>${parts.join('')}</g>`
}

/** 烘焙外发光为纯矢量半透明加粗外描边（严禁输出 <filter>） */
export function buildBakedGlowHaloAttrs(style: StandStyleType, alpha: number): string | null {
  const glow = style.glow
  if (!glow || !(glow.blur > 0) || !hasInk(glow.color)) return null
  const safeColor = sanitizeSvgPaintColor(glow.color, 'none', { allowNone: false })
  if (safeColor === 'none') return null
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  const baseLw = hasStroke ? (style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1) : 0
  const haloLw = baseLw + Math.max(2.5, Math.min(24, glow.blur * 0.75))
  const haloOpacity = fmt(Math.min(0.42, Math.max(0.16, alpha * 0.3)))
  return (
    ` fill="none"${attr('stroke', safeColor)} stroke-width="${fmt(haloLw)}"` +
    ` stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${haloOpacity}"`
  )
}

/** 烘焙沿线文字为逐字经 sanitizeSymbolSvgText 清洗的独立坐标 <text>（严禁输出 <textPath>） */
export function bakePathLabelSvg(
  arcTable: PathArcTable,
  spec: PathLabelSpec | undefined,
  fallbackColor: string,
  normMat: Matrix3,
  bctx: BakeDefsHost
): string {
  if (!spec?.text) return ''
  const fontSize = spec.fontSize && spec.fontSize > 0 ? spec.fontSize : 12
  let measureFn: ((ch: string) => number) | undefined
  if (bctx.measureCtx?.measureText) {
    const ctx = bctx.measureCtx
    measureFn = ch => {
      ctx.font = `400 ${fontSize}px "${SAFE_SYMBOL_FONT_FAMILY}"`
      return ctx.measureText(ch).width
    }
  }
  const layout = layoutPathLabelGlyphs(arcTable, spec, measureFn, normMat.elements)
  if (!layout) return ''
  const safeColor = sanitizeSvgPaintColor(spec.color || fallbackColor, '#254F82', { allowNone: false })
  const out: string[] = []
  for (const g of layout.glyphs) {
    const safeChar = sanitizeSymbolSvgText(g.char)
    if (!safeChar) continue
    const deg = (g.angleRad * 180) / Math.PI
    const tf =
      Math.abs(deg) > 1e-4
        ? `translate(${fmt(g.x)} ${fmt(g.y)}) rotate(${fmt(deg)})`
        : `translate(${fmt(g.x)} ${fmt(g.y)})`
    out.push(
      `<text x="0" y="0" transform="${tf}"${attr('fill', safeColor)} stroke="none"` +
      ` font-size="${fmt(layout.fontSize)}" font-family="${SAFE_SYMBOL_FONT_FAMILY}"` +
      ` text-anchor="middle" dominant-baseline="central">${safeChar}</text>`
    )
  }
  return out.join('')
}
