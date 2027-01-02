import {
  decodeSvgDataUri,
  encodeSvgDataUri,
  formatSvgNumber,
  formatSymbolSvgAttr,
  mapSvgDominantBaseline,
  mapSvgTextAnchor,
  roundSvg3 as round3,
  sanitizeSvgPaintColor,
  sanitizeSymbolSvgAttrValue,
  sanitizeSymbolSvgText,
  stripXmlIllegalControlChars,
  utf8ByteLength
} from '#core/svg/svgSafe'
import { parseCssColor, relativeLuminance } from '#core/theme/colorMath'
import {
  Bounds,
  Box,
  Ellipse,
  Group,
  Img,
  Line,
  Matrix3,
  Rect,
  Text,
  Vector2,
  VectorPath,
  alignRatio,
  baselineRatio,
  computeClipLocalBox,
  computePathBounds,
  formatNormalizedPathD,
  layoutPathLabelGlyphs,
  type BasicStyleType,
  type IObject,
  type Object2D,
  type StandStyleType,
  type TextStyleType
} from '@dx/canvas'
import type { DrawingTable } from '@dx/canvas/schema'
import { checkImage } from '@/monitor/document'
import { hasInk } from '@/monitor/ink'
import {
  bakeClipShapeDef,
  bakeGradientDef,
  bakePathLabelSvg,
  bakePatternFilledShape,
  buildBakedGlowHaloAttrs
} from './bakeVectorHelpers'
import { MAX_BASE_SIZE, MAX_SYMBOL_SVG_BYTES } from './schema'
import {
  inspectSelectionForSymbol,
  isHiddenByOpacity,
  isJunctionNode,
  isWireNode,
  readImgSrc,
  type SelectionInspectResult,
  type SelectionRejectCode
} from './selectionInspect'

export {
  encodeSvgDataUri,
  formatSvgNumber,
  inspectSelectionForSymbol,
  type SelectionInspectResult,
  type SelectionRejectCode
}

export type BakeRejectCode =
  | SelectionRejectCode
  | 'INVALID_BOUNDS'
  | 'SIZE_OUT_OF_RANGE'
  | 'SVG_TOO_LARGE'
  | 'UNSAFE_SVG'

export type BakeSvgResult =
  | {
      ok: true
      svg: string
      svgSrc: string
      baseSize: [number, number]
      byteLength: number
      worldOrigin: [number, number]
      strippedWires: number
      strippedJunctions: number
      strippedBindings: number
    }
  | {
      ok: false
      code: BakeRejectCode
      message: string
      strippedWires: number
      strippedJunctions: number
      strippedBindings: number
    }

const SAFE_TABLE_FONT_FAMILY = 'PingFang SC, Microsoft YaHei, sans-serif'

const fmt = formatSvgNumber

function effectiveAlpha(style: BasicStyleType | undefined, inherited: number): number {
  const alpha = style?.globalAlpha
  const local = typeof alpha === 'number' && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1 ? alpha : 1
  return inherited * local
}

export const stripIllegalControlChars = stripXmlIllegalControlChars
export const sanitizeSvgText = sanitizeSymbolSvgText
export const sanitizeSvgAttrValue = sanitizeSymbolSvgAttrValue
export { decodeSvgDataUri }

const sanitizeAttrValue = sanitizeSvgAttrValue

function sanitizeFontFamily(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = sanitizeAttrValue(raw)
  return cleaned || undefined
}

const attr = formatSymbolSvgAttr

/**
 * 获取不含 Text.offset / Img.offset 的纯净节点世界模型矩阵，避免 Text 重写的 worldMatrix 双倍叠加 offset。
 */
function getBaseWorldMatrix(node: Object2D): Matrix3 {
  const chain: Matrix3[] = []
  let current: Object2D | undefined = node
  while (current && current.tag !== 'Scene') {
    chain.push(current.matrix)
    current = current.parent instanceof Group ? current.parent : undefined
  }
  const result = new Matrix3()
  for (let i = chain.length - 1; i >= 0; i--) {
    result.multiply(chain[i])
  }
  return result
}

function tryMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  try {
    const canvas = document.createElement('canvas')
    return canvas?.getContext?.('2d') ?? null
  } catch {
    return null
  }
}

function expandTextWorldBounds(
  node: Text,
  baseMat: Matrix3,
  ctx: CanvasRenderingContext2D | null,
  bounds: Bounds
) {
  const style: TextStyleType = { ...node._style, ...node.style }
  const textAlign = style.textAlign ?? 'start'
  const textBaseline = style.textBaseline ?? 'alphabetic'
  const fontSize = style.fontSize || 12
  const lines = node.getText().split('\n')
  const origin = textBaseline === 'top' ? 0 : textBaseline === 'bottom' ? lines.length - 1 : (lines.length - 1) / 2
  const ox = node.offset.x
  const oy = node.offset.y
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  const pad = hasStroke ? ((style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1) / 2) : 0

  const addRect = (x: number, y: number, w: number, h: number) => {
    const corners: [number, number][] = [
      [x - pad, y - pad],
      [x + w + pad, y - pad],
      [x - pad, y + h + pad],
      [x + w + pad, y + h + pad]
    ]
    for (const [cx, cy] of corners) {
      bounds.expand(new Vector2(cx, cy).applyMatrix3(baseMat))
    }
  }

  let measuredWithCanvas = false
  if (ctx?.measureText) {
    ctx.save()
    try {
      node._style.setFont(ctx)
      ctx.textAlign = textAlign
      ctx.textBaseline = textBaseline
      lines.forEach((line, i) => {
        if (!line.trim()) return
        const m = ctx.measureText(line)
        if (typeof m?.width === 'number' && m.width > 0) {
          measuredWithCanvas = true
          const left = m.actualBoundingBoxLeft ?? -alignRatio[textAlign] * m.width
          const top = m.actualBoundingBoxAscent ?? -baselineRatio[textBaseline] * fontSize
          const width = left + (m.actualBoundingBoxRight ?? m.width - left)
          const height = top + (m.actualBoundingBoxDescent ?? fontSize - top)
          addRect(ox - left, oy + (i - origin) * fontSize + 1 - top, width, height)
        }
      })
    } finally {
      ctx.restore()
    }
  }

  if (!measuredWithCanvas) {
    lines.forEach((line, i) => {
      if (!line.trim()) return
      const width = Array.from(line).reduce(
        (sum, ch) => sum + (ch.charCodeAt(0) > 255 ? fontSize : fontSize * 0.62),
        0
      )
      const left = -alignRatio[textAlign] * width
      const top = -baselineRatio[textBaseline] * fontSize
      addRect(ox - left, oy + (i - origin) * fontSize + 1 - top, width, fontSize)
    })
  }
}

function measureSelectionBounds(
  nodes: readonly Object2D[],
  ctx: CanvasRenderingContext2D | null
): Bounds {
  const bounds = new Bounds()

  const walk = (node: Object2D, baseMat: Matrix3, alpha: number) => {
    if (!node.visible || isHiddenByOpacity(node.style)) return
    if (isJunctionNode(node) || isWireNode(node)) return
    const nextAlpha = effectiveAlpha(node.style, alpha)
    if (nextAlpha < 1e-6) return

    const style: StandStyleType = { ...node._style, ...node.style }
    const hasFill =
      (typeof style.fillStyle === 'string' && hasInk(style.fillStyle)) ||
      Boolean(style.fillGradient) ||
      Boolean(style.fillPattern)
    const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
    const hasGlow = Boolean(style.glow && style.glow.blur > 0 && hasInk(style.glow.color))
    const strokeWidth = hasStroke ? (style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1) : 0
    const glowPad = hasGlow ? Math.max(1.5, Math.min(12, style.glow!.blur * 0.4)) : 0
    const halfStroke = strokeWidth / 2 + glowPad

    const addLocalRect = (x: number, y: number, w: number, h: number, pad = 0, targetBounds = bounds) => {
      const corners: [number, number][] = [
        [x - pad, y - pad],
        [x + w + pad, y - pad],
        [x - pad, y + h + pad],
        [x + w + pad, y + h + pad]
      ]
      for (const [cx, cy] of corners) {
        targetBounds.expand(new Vector2(cx, cy).applyMatrix3(baseMat))
      }
    }

    if (node instanceof Group) {
      const subBounds = node.clipShape ? new Bounds() : bounds
      if (node instanceof Box) {
        const { minX, minY, width, height } = node.localBounds
        if ((hasFill || hasStroke || hasGlow) && Number.isFinite(width) && Number.isFinite(height)) {
          addLocalRect(minX, minY, width, height, halfStroke, subBounds)
        }
      }
      const prevTarget = bounds
      const sorted = [...node.children].sort((a, b) => a.index - b.index)
      for (const child of sorted) {
        if (node.clipShape) {
          const childB = measureSelectionBounds([child], ctx)
          if (Number.isFinite(childB.minX) && childB.minX <= childB.maxX) {
            const invChildBase = getBaseWorldMatrix(child).clone().invert()
            const relMat = baseMat.clone().multiply(child.matrix).multiply(invChildBase)
            for (const [cx, cy] of [
              [childB.minX, childB.minY],
              [childB.maxX, childB.minY],
              [childB.minX, childB.maxY],
              [childB.maxX, childB.maxY]
            ]) {
              subBounds.expand(new Vector2(cx, cy).applyMatrix3(relMat))
            }
          }
        } else {
          walk(child, baseMat.clone().multiply(child.matrix), nextAlpha)
        }
      }
      if (node.clipShape) {
        const cBox = computeClipLocalBox(node.clipShape)
        if (cBox && Number.isFinite(subBounds.minX) && subBounds.minX <= subBounds.maxX) {
          const clipWorld = new Bounds()
          addLocalRect(cBox.minX, cBox.minY, cBox.maxX - cBox.minX, cBox.maxY - cBox.minY, 0, clipWorld)
          const ix0 = Math.max(subBounds.minX, clipWorld.minX)
          const iy0 = Math.max(subBounds.minY, clipWorld.minY)
          const ix1 = Math.min(subBounds.maxX, clipWorld.maxX)
          const iy1 = Math.min(subBounds.maxY, clipWorld.maxY)
          if (ix0 <= ix1 && iy0 <= iy1) {
            prevTarget.expand(new Vector2(ix0, iy0), new Vector2(ix1, iy1))
          } else {
            prevTarget.include(clipWorld)
          }
        } else {
          prevTarget.include(subBounds)
        }
      }
      return
    }

    if (node instanceof VectorPath) {
      const hasLabel = Boolean(node.pathLabel?.text)
      if (!hasFill && !hasStroke && !hasGlow && !hasLabel) return
      const cmds = node.commands
      if (cmds.length === 0) return
      const wBox = computePathBounds(cmds, baseMat.elements)
      if (Number.isFinite(wBox.minX) && wBox.minX <= wBox.maxX) {
        const [a, b, , c, d] = baseMat.elements
        const padX = halfStroke * Math.hypot(a, c)
        const padY = halfStroke * Math.hypot(b, d)
        bounds.expand(
          new Vector2(wBox.minX - padX, wBox.minY - padY),
          new Vector2(wBox.maxX + padX, wBox.maxY + padY)
        )
      }
      if (hasLabel) {
        const pl = layoutPathLabelGlyphs(node.arcTable, node.pathLabel!, undefined, baseMat.elements)
        if (pl) {
          addLocalRect(pl.bounds.minX, pl.bounds.minY, pl.bounds.maxX - pl.bounds.minX, pl.bounds.maxY - pl.bounds.minY, 0)
        }
      }
      return
    }

    if (node instanceof Line) {
      const hasLabel = Boolean(node.pathLabel?.text)
      if (!hasFill && !hasStroke && !hasGlow && !hasLabel) return
      const [a, b, , c, d] = baseMat.elements
      const padX = halfStroke * Math.hypot(a, c)
      const padY = halfStroke * Math.hypot(b, d)
      node.forEachPathPoint((x, y) => {
        const pt = new Vector2(x, y).applyMatrix3(baseMat)
        bounds.expand(new Vector2(pt.x - padX, pt.y - padY), new Vector2(pt.x + padX, pt.y + padY))
      })
      if (hasLabel) {
        const pl = layoutPathLabelGlyphs(node.arcTable, node.pathLabel!, undefined, baseMat.elements)
        if (pl) {
          addLocalRect(pl.bounds.minX, pl.bounds.minY, pl.bounds.maxX - pl.bounds.minX, pl.bounds.maxY - pl.bounds.minY, 0)
        }
      }
      return
    }

    if (node instanceof Rect) {
      const hasTable = Boolean(node.userData?.table && node.width && node.height)
      if (!hasFill && !hasStroke && !hasGlow && !hasTable) return
      addLocalRect(
        Math.min(0, node.width),
        Math.min(0, node.height),
        Math.abs(node.width),
        Math.abs(node.height),
        halfStroke
      )
      return
    }

    if (node instanceof Ellipse) {
      if (!hasFill && !hasStroke && !hasGlow) return
      const [a, b, , c, d, , tx, ty] = baseMat.elements
      const rx = Math.hypot(a * node.width, c * node.height) / 2
      const ry = Math.hypot(b * node.width, d * node.height) / 2
      if (rx <= 0 && ry <= 0) return
      const padX = halfStroke * Math.hypot(a, c)
      const padY = halfStroke * Math.hypot(b, d)
      bounds.expand(
        new Vector2(tx - rx - padX, ty - ry - padY),
        new Vector2(tx + rx + padX, ty + ry + padY)
      )
      return
    }

    if (node instanceof Text) {
      if (!hasFill && !hasStroke) return
      if (!node.getText()) return
      expandTextWorldBounds(node, baseMat, ctx, bounds)
      return
    }

    if (node instanceof Img) {
      if (!readImgSrc(node)) return
      const x0 = Math.min(node.offset.x, node.offset.x + node.size.x)
      const y0 = Math.min(node.offset.y, node.offset.y + node.size.y)
      addLocalRect(x0, y0, Math.abs(node.size.x), Math.abs(node.size.y), 0)
    }
  }

  for (const node of nodes) {
    walk(node, getBaseWorldMatrix(node), 1)
  }
  return bounds
}

function matrixTransformAttr(mat: Matrix3): string {
  const [a, b, , c, d, , e, f] = mat.elements
  const isIdentityLinear =
    Math.abs(a - 1) < 1e-6 &&
    Math.abs(b) < 1e-6 &&
    Math.abs(c) < 1e-6 &&
    Math.abs(d - 1) < 1e-6
  if (isIdentityLinear) {
    if (Math.abs(e) < 1e-6 && Math.abs(f) < 1e-6) return ''
    return ` transform="translate(${fmt(e)} ${fmt(f)})"`
  }
  return ` transform="matrix(${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${fmt(e)} ${fmt(f)})"`
}

function shouldMarkSurfaceRole(fillColor: string, localW: number, localH: number, mat: Matrix3, forceSurface = false): boolean {
  if (forceSurface) return true
  const [a, b, , c, d] = mat.elements
  const worldW = Math.abs(localW) * (Math.hypot(a, b) || 1)
  const worldH = Math.abs(localH) * (Math.hypot(c, d) || 1)
  if (Math.min(worldW, worldH) >= 8) return true
  const parsed = parseCssColor(fillColor)
  return Boolean(parsed && relativeLuminance(parsed) >= 0.45)
}

function shouldMarkGradientSurface(
  grad: StandStyleType['fillGradient'],
  localW: number,
  localH: number,
  mat: Matrix3
): boolean {
  if (!grad || !Array.isArray(grad.stops) || grad.stops.length < 2) return false
  const [a, b, , c, d] = mat.elements
  const minDim = Math.min(
    Math.abs(localW) * (Math.hypot(a, b) || 1),
    Math.abs(localH) * (Math.hypot(c, d) || 1)
  )
  if (minDim < 8) return false
  const parsed = grad.stops
    .map(s => parseCssColor(s.color))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
  if (parsed.length !== grad.stops.length) return false
  const allLightCard = parsed.every(p => {
    const hi = Math.max(p.r, p.g, p.b), lo = Math.min(p.r, p.g, p.b)
    return (hi - lo) / 255 <= 0.28 && relativeLuminance(p) >= 0.45
  })
  const allDarkCard = parsed.every(p => {
    const hi = Math.max(p.r, p.g, p.b), lo = Math.min(p.r, p.g, p.b)
    return (hi - lo) / 255 <= 0.36 && (hi + lo) / 510 < 0.48
  })
  return allLightCard || allDarkCard
}

function buildStrokeOnlyAttrs(style: StandStyleType, defaultLineWidth = 1): string {
  const stroke =
    typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
      ? sanitizeSvgPaintColor(style.strokeStyle, 'none')
      : 'none'
  if (stroke === 'none') return ''
  let out = attr('stroke', stroke)
  const lw = style.lineWidth !== undefined && style.lineWidth > 0 ? style.lineWidth : defaultLineWidth
  out += attr('stroke-width', lw)
  if (style.lineCap && style.lineCap !== 'butt') out += attr('stroke-linecap', style.lineCap)
  if (style.lineJoin && style.lineJoin !== 'miter') out += attr('stroke-linejoin', style.lineJoin)
  if (style.miterLimit !== undefined && style.miterLimit !== 10) out += attr('stroke-miterlimit', style.miterLimit)
  if (Array.isArray(style.lineDash) && style.lineDash.length) {
    out += attr('stroke-dasharray', style.lineDash.map(fmt).join(' '))
    if (style.lineDashOffset) out += attr('stroke-dashoffset', style.lineDashOffset)
  }
  return out
}

function buildPaintAttrs(
  style: StandStyleType,
  alpha: number,
  options: { defaultLineWidth?: number; surfaceRole?: boolean; bctx?: BakeContext } = {}
): string {
  let fill = 'none'
  if (style.fillGradient && options.bctx) {
    fill = bakeGradientDef(style.fillGradient, options.bctx) ?? 'none'
  } else if (typeof style.fillStyle === 'string' && hasInk(style.fillStyle)) {
    fill = sanitizeSvgPaintColor(style.fillStyle, 'none')
  }
  const strokeOnly = buildStrokeOnlyAttrs(style, options.defaultLineWidth ?? 1)
  let out = ''
  if (options.surfaceRole && fill !== 'none') {
    out += ' data-fill-role="surface"'
  }
  out += fill.startsWith('url(#') ? ` fill="${fill}"` : attr('fill', fill)
  out += strokeOnly || ' stroke="none"'
  if (style.order === 0 && fill !== 'none' && strokeOnly) {
    out += ' paint-order="stroke fill"'
  }
  if (alpha > 0 && alpha < 1 - 1e-6) {
    const formatted = fmt(alpha)
    if (formatted !== '0' && formatted !== '1') {
      out += ` opacity="${formatted}"`
    }
  }
  return out
}

type BakeContext = {
  defs: string[]
  seq: number
  embedSeq: number
  measureCtx: CanvasRenderingContext2D | null
}

const decodeSvgSource = decodeSvgDataUri

function fitTableCellText(
  ctx: CanvasRenderingContext2D | null,
  value: string,
  width: number,
  font: string
): string {
  if (!value) return ''
  if (!ctx?.measureText || width <= 0) return value
  ctx.save()
  try {
    ctx.font = font
    if (ctx.measureText(value).width <= width) return value
    const letters = Array.from(value)
    if (ctx.measureText('…').width > width) return ''
    let lo = 0
    let hi = letters.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (ctx.measureText(letters.slice(0, mid).join('') + '…').width <= width) lo = mid
      else hi = mid - 1
    }
    return letters.slice(0, lo).join('') + '…'
  } finally {
    ctx.restore()
  }
}

function bakeTable(
  table: DrawingTable,
  width: number,
  height: number,
  strokeStyle: string | undefined,
  lineWidth: number,
  bctx: BakeContext
): string {
  const { cells, header, color, fontSize } = table
  const safeStroke =
    typeof strokeStyle === 'string' && hasInk(strokeStyle)
      ? sanitizeSvgPaintColor(strokeStyle, 'none')
      : 'none'
  const safeColor = sanitizeSvgPaintColor(color, '#1E293B')
  const rows = cells.length
  const cols = cells[0]?.length ?? 0
  if (!rows || !cols) return ''
  const w = width / cols
  const h = height / rows
  const rx = Math.min(0, width)
  const ry = Math.min(0, height)
  const rw = Math.abs(width)
  const rh = Math.abs(height)
  const clipId = `dxtc_${++bctx.seq}`
  bctx.defs.push(
    `<clipPath id="${clipId}"><rect x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(rh)}"/></clipPath>`
  )

  const parts: string[] = []
  if (header) {
    const hx = Math.min(0, width)
    const hy = Math.min(0, h)
    parts.push(
      `<rect x="${fmt(hx)}" y="${fmt(hy)}" width="${fmt(rw)}" height="${fmt(Math.abs(h))}" fill="rgba(67, 133, 216, 0.12)" stroke="none"/>`
    )
  }
  if (safeStroke !== 'none') {
    const segs: string[] = []
    for (let i = 1; i < rows; i++) {
      segs.push(`M0 ${fmt(h * i)} L${fmt(width)} ${fmt(h * i)}`)
    }
    for (let j = 1; j < cols; j++) {
      segs.push(`M${fmt(w * j)} 0 L${fmt(w * j)} ${fmt(height)}`)
    }
    if (segs.length) {
      parts.push(`<path d="${segs.join(' ')}" fill="none"${attr('stroke', safeStroke)} stroke-width="${fmt(lineWidth)}"/>`)
    }
  }

  const size = Math.min(fontSize, Math.abs(h) * 0.72)
  const available = Math.abs(w) - Math.min(12, Math.abs(w) / 5)
  for (let i = 0; i < rows; i++) {
    const weight = i === 0 && header ? '600' : '400'
    const canvasFont = `${i === 0 && header ? '600 ' : ''}${size}px "${SAFE_TABLE_FONT_FAMILY}"`
    for (let j = 0; j < cols; j++) {
      const raw = cells[i][j]
      if (!raw) continue
      const normalized = raw.replace(/[\r\n\t]+/g, ' ')
      const fitted = fitTableCellText(bctx.measureCtx, normalized, available, canvasFont)
      const safeText = sanitizeSvgText(fitted)
      if (!safeText) continue
      const cx = (j + 0.5) * w
      const cy = (i + 0.5) * h
      parts.push(
        `<text x="${fmt(cx)}" y="${fmt(cy)}"${attr('fill', safeColor)} stroke="none"` +
        ` font-size="${fmt(size)}" font-weight="${weight}" font-family="${SAFE_TABLE_FONT_FAMILY}"` +
        ` text-anchor="middle" dominant-baseline="central">${safeText}</text>`
      )
    }
  }

  return `<g clip-path="url(#${clipId})">${parts.join('')}</g>`
}

const mapTextAnchor = (align?: CanvasTextAlign): string => mapSvgTextAnchor(align)
const mapDominantBaseline = (baseline?: CanvasTextBaseline): string => mapSvgDominantBaseline(baseline)

function isolateEmbeddedSvgIds(innerSvg: string, prefix: string): string {
  const declaredIds = new Set<string>()
  const withIsolatedDefs = innerSvg.replace(
    /\bid\s*=\s*(["'])([\w:.-]+)\1/g,
    (_, quote: string, id: string) => {
      declaredIds.add(id)
      return `id=${quote}${prefix}${id}${quote}`
    }
  )
  if (!declaredIds.size) return withIsolatedDefs
  return withIsolatedDefs.replace(
    /url\(\s*#([\w:.-]+)\s*\)/gi,
    (full, id: string) => (declaredIds.has(id) ? `url(#${prefix}${id})` : full)
  )
}

function bakeEmbeddedSvgImg(node: Img, normMat: Matrix3, alpha: number, bctx: BakeContext): string {
  const src = readImgSrc(node)
  if (!src) return ''
  const rawSvg = decodeSvgSource(src)
  if (!rawSvg) return ''
  const trimmed = rawSvg.trim()
  const openMatch = /^<svg\b([^>]*)>/i.exec(trimmed)
  const closeIndex = trimmed.toLowerCase().lastIndexOf('</svg>')
  if (!openMatch || closeIndex < openMatch[0].length) return ''

  const openAttrs = openMatch[1]
  let innerBody = trimmed.slice(openMatch[0].length, closeIndex).trim()
  if (!innerBody) return ''

  const parseAttr = (name: string): string | undefined => {
    const re = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i')
    return re.exec(openAttrs)?.[1]?.trim()
  }

  const wAttr = Number.parseFloat(parseAttr('width') ?? '')
  const hAttr = Number.parseFloat(parseAttr('height') ?? '')
  const vbRaw = parseAttr('viewBox')
  let vbMinX = 0
  let vbMinY = 0
  let vbW = Number.isFinite(wAttr) && wAttr > 0 ? wAttr : Math.abs(node.size.x) || 1
  let vbH = Number.isFinite(hAttr) && hAttr > 0 ? hAttr : Math.abs(node.size.y) || 1
  if (vbRaw) {
    const parts = vbRaw.split(/[\s,]+/).filter(Boolean).map(Number)
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      ;[vbMinX, vbMinY, vbW, vbH] = parts
    }
  }
  const natW = Number.isFinite(wAttr) && wAttr > 0 ? wAttr : vbW
  const natH = Number.isFinite(hAttr) && hAttr > 0 ? hAttr : vbH

  const prefix = `dxe${++bctx.embedSeq}_`
  innerBody = isolateEmbeddedSvgIds(innerBody, prefix)
    .replace(/\sxmlns(?::xlink)?\s*=\s*["']http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)["']/gi, '')

  let inheritedAttrs = ''
  for (const prop of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) {
    const val = parseAttr(prop)
    if (val) inheritedAttrs += attr(prop, val)
  }
  if (alpha > 0 && alpha < 1 - 1e-6) {
    const formatted = fmt(alpha)
    if (formatted !== '0' && formatted !== '1') inheritedAttrs += ` opacity="${formatted}"`
  }

  const ox = node.offset.x
  const oy = node.offset.y
  const dw = node.size.x
  const dh = node.size.y
  if (!dw || !dh) return ''

  // 先将 viewBox 坐标空间变换到自然图像尺寸 (0..natW, 0..natH)
  const par = (parseAttr('preserveAspectRatio') || 'xMidYMid meet').trim()
  const vbToNat = new Matrix3()
  if (par === 'none' || (Math.abs(natW / vbW - natH / vbH) < 1e-6)) {
    vbToNat
      .translate(-vbMinX, -vbMinY)
      .scale(natW / vbW, natH / vbH)
  } else {
    const tokens = par.split(/\s+/)
    const align = tokens[0] || 'xMidYMid'
    const scale = tokens[1] === 'slice' ? Math.max(natW / vbW, natH / vbH) : Math.min(natW / vbW, natH / vbH)
    const extraX = natW - vbW * scale
    const extraY = natH - vbH * scale
    const dx = align.startsWith('xMin') ? 0 : align.startsWith('xMax') ? extraX : extraX / 2
    const dy = align.endsWith('YMin') ? 0 : align.endsWith('YMax') ? extraY : extraY / 2
    vbToNat
      .translate(-vbMinX, -vbMinY)
      .scale(scale, scale)
      .translate(dx, dy)
  }

  // 再从自然尺寸 (或 Img.view 裁剪子区域) 映射到局部 (ox, oy, dw, dh)
  const natToLocal = new Matrix3()
  let clipAttr = ''
  if (node.view && node.view.width > 0 && node.view.height > 0) {
    const clipId = `dxic_${++bctx.seq}`
    const cx = Math.min(ox, ox + dw)
    const cy = Math.min(oy, oy + dh)
    bctx.defs.push(
      `<clipPath id="${clipId}"><rect x="${fmt(cx)}" y="${fmt(cy)}" width="${fmt(Math.abs(dw))}" height="${fmt(Math.abs(dh))}"/></clipPath>`
    )
    clipAttr = ` clip-path="url(#${clipId})"`
    const sx = dw / node.view.width
    const sy = dh / node.view.height
    natToLocal
      .translate(-node.view.x, -node.view.y)
      .scale(sx, sy)
      .translate(ox, oy)
  } else {
    natToLocal
      .scale(dw / natW, dh / natH)
      .translate(ox, oy)
  }

  const innerMat = natToLocal.multiply(vbToNat)
  if (clipAttr) {
    return `<g${matrixTransformAttr(normMat)}${clipAttr}><g${matrixTransformAttr(innerMat)}${inheritedAttrs}>${innerBody}</g></g>`
  }
  const combinedMat = normMat.clone().multiply(innerMat)
  return `<g${matrixTransformAttr(combinedMat)}${inheritedAttrs}>${innerBody}</g>`
}

function bakeNode(
  node: Object2D,
  normMat: Matrix3,
  alpha: number,
  bctx: BakeContext
): string {
  if (!node.visible || isHiddenByOpacity(node.style)) return ''
  if (isJunctionNode(node) || isWireNode(node)) return ''
  const nextAlpha = effectiveAlpha(node.style, alpha)
  if (nextAlpha < 1e-6) return ''

  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill =
    (typeof style.fillStyle === 'string' && hasInk(style.fillStyle)) ||
    Boolean(style.fillGradient) ||
    Boolean(style.fillPattern)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  const glowAttrs = buildBakedGlowHaloAttrs(style, nextAlpha)

  if (node instanceof Group) {
    const clipId = node.clipShape ? bakeClipShapeDef(node.clipShape, bctx) : undefined
    const childBaseMat = clipId ? new Matrix3() : normMat
    const childAlpha = clipId ? 1 : nextAlpha
    const parts: string[] = []
    if (node instanceof Box) {
      const { minX, minY, width, height } = node.localBounds
      if ((hasFill || hasStroke || glowAttrs) && Number.isFinite(width) && Number.isFinite(height) && (width > 0 || height > 0)) {
        const r = Math.max(0, Math.min(node.cornerRadius || 0, width / 2, height / 2))
        const radiusAttrs = r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : ''
        const boxTf = matrixTransformAttr(childBaseMat)
        const geomAttrs = `x="${fmt(minX)}" y="${fmt(minY)}" width="${fmt(width)}" height="${fmt(height)}"${radiusAttrs}`
        if (style.fillPattern) {
          const halo = glowAttrs ? `<rect ${geomAttrs}${glowAttrs}/>` : ''
          parts.push(
            bakePatternFilledShape(
              style.fillPattern,
              { minX, minY, maxX: minX + width, maxY: minY + height },
              `<rect ${geomAttrs}/>`,
              p => `<rect ${geomAttrs}${p}/>`,
              buildStrokeOnlyAttrs(style),
              childAlpha,
              true,
              boxTf,
              halo,
              bctx
            )
          )
        } else {
          if (glowAttrs) parts.push(`<rect${boxTf} ${geomAttrs}${glowAttrs}/>`)
          parts.push(`<rect${boxTf} ${geomAttrs}${buildPaintAttrs(style, childAlpha, { surfaceRole: hasFill, bctx })}/>`)
        }
      }
    }
    const sorted = [...node.children].sort((a, b) => a.index - b.index)
    for (const child of sorted) {
      const childSvg = bakeNode(child, childBaseMat.clone().multiply(child.matrix), childAlpha, bctx)
      if (childSvg) parts.push(childSvg)
    }
    if (!parts.length) return ''
    if (clipId) {
      const opAttr =
        nextAlpha > 0 && nextAlpha < 1 - 1e-6 && fmt(nextAlpha) !== '1'
          ? ` opacity="${fmt(nextAlpha)}"`
          : ''
      return `<g${matrixTransformAttr(normMat)}${opAttr} clip-path="url(#${clipId})">${parts.join('')}</g>`
    }
    return parts.join('')
  }

  if (node instanceof VectorPath) {
    const cmds = node.commands
    if (cmds.length === 0) return ''
    const hasLabel = Boolean(node.pathLabel?.text)
    if (!hasFill && !hasStroke && !glowAttrs && !hasLabel) return ''
    const dStr = formatNormalizedPathD(cmds)
    const ruleAttr = node.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''
    const clipRuleAttr = node.fillRule === 'evenodd' ? ' clip-rule="evenodd"' : ''
    const local = node.getLocalContentBounds()
    const tf = matrixTransformAttr(normMat)
    const surfaceRole =
      hasFill &&
      typeof style.fillStyle === 'string' &&
      shouldMarkSurfaceRole(style.fillStyle, local.width, local.height, normMat, false)
    const parts: string[] = []
    if (style.fillPattern && Number.isFinite(local.minX) && local.minX <= local.maxX) {
      const halo = glowAttrs ? `<path d="${dStr}"${glowAttrs}/>` : ''
      const surfBg =
        Boolean(style.fillPattern.background) &&
        shouldMarkSurfaceRole(style.fillPattern.background!, local.width, local.height, normMat, false)
      parts.push(
        bakePatternFilledShape(
          style.fillPattern,
          { minX: local.minX, minY: local.minY, maxX: local.maxX, maxY: local.maxY },
          `<path d="${dStr}"${clipRuleAttr}/>`,
          p => `<path d="${dStr}"${ruleAttr}${p}/>`,
          buildStrokeOnlyAttrs(style),
          nextAlpha,
          surfBg,
          tf,
          halo,
          bctx
        )
      )
    } else if (hasFill || hasStroke || glowAttrs) {
      if (glowAttrs) parts.push(`<path${tf} d="${dStr}"${glowAttrs}/>`)
      if (hasFill || hasStroke) {
        const gradSurf = shouldMarkGradientSurface(style.fillGradient, local.width, local.height, normMat)
        parts.push(`<path${tf} d="${dStr}"${ruleAttr}${buildPaintAttrs(style, nextAlpha, { surfaceRole: surfaceRole || gradSurf, bctx })}/>`)
      }
    }
    if (hasLabel) {
      const fallback = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle) ? style.strokeStyle : '#254F82'
      const labelXml = bakePathLabelSvg(node.arcTable, node.pathLabel, fallback, normMat, bctx)
      if (labelXml) parts.push(`<g${tf}>${labelXml}</g>`)
    }
    return parts.join('')
  }

  if (node instanceof Line) {
    const hasLabel = Boolean(node.pathLabel?.text)
    if (!hasFill && !hasStroke && !glowAttrs && !hasLabel) return ''
    const coords: string[] = []
    let count = 0
    node.forEachPathPoint((x, y) => {
      coords.push(`${count === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`)
      count++
    })
    if (count < 2) return ''
    const tf = matrixTransformAttr(normMat)
    const dStr = coords.join(' ')
    const parts: string[] = []
    if (glowAttrs) parts.push(`<path${tf} d="${dStr}"${glowAttrs}/>`)
    if (hasFill || hasStroke) {
      parts.push(`<path${tf} d="${dStr}"${buildPaintAttrs(style, nextAlpha, { bctx })}/>`)
    }
    if (hasLabel) {
      const fallback = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle) ? style.strokeStyle : '#254F82'
      const labelXml = bakePathLabelSvg(node.arcTable, node.pathLabel, fallback, normMat, bctx)
      if (labelXml) parts.push(`<g${tf}>${labelXml}</g>`)
    }
    return parts.join('')
  }

  if (node instanceof Rect) {
    const table = node.userData?.table as DrawingTable | undefined
    const x = Math.min(0, node.width)
    const y = Math.min(0, node.height)
    const w = Math.abs(node.width)
    const h = Math.abs(node.height)
    if (w === 0 && h === 0) return ''
    const rawCorner = (node as IObject).cornerRadius
    const r = typeof rawCorner === 'number' && Number.isFinite(rawCorner) && rawCorner > 0
      ? Math.min(rawCorner, w / 2, h / 2)
      : 0
    const radiusAttrs = r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : ''
    const tf = matrixTransformAttr(normMat)
    const geomAttrs = `x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"${radiusAttrs}`

    if (!table || !node.width || !node.height) {
      if (!hasFill && !hasStroke && !glowAttrs) return ''
      if (style.fillPattern) {
        const halo = glowAttrs ? `<rect ${geomAttrs}${glowAttrs}/>` : ''
        const surfBg =
          Boolean(style.fillPattern.background) &&
          shouldMarkSurfaceRole(style.fillPattern.background!, w, h, normMat, false)
        return bakePatternFilledShape(
          style.fillPattern,
          { minX: x, minY: y, maxX: x + w, maxY: y + h },
          `<rect ${geomAttrs}/>`,
          p => `<rect ${geomAttrs}${p}/>`,
          buildStrokeOnlyAttrs(style),
          nextAlpha,
          surfBg,
          tf,
          halo,
          bctx
        )
      }
      const surfaceRole =
        (typeof style.fillStyle === 'string' && hasInk(style.fillStyle) && shouldMarkSurfaceRole(style.fillStyle, w, h, normMat, false)) ||
        shouldMarkGradientSurface(style.fillGradient, w, h, normMat)
      const halo = glowAttrs ? `<rect${tf} ${geomAttrs}${glowAttrs}/>` : ''
      const body = (hasFill || hasStroke)
        ? `<rect${tf} ${geomAttrs}${buildPaintAttrs(style, nextAlpha, { surfaceRole, bctx })}/>`
        : ''
      return halo + body
    }

    const strokeColor = typeof style.strokeStyle === 'string' ? style.strokeStyle : undefined
    const lw = style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1
    const tableSvg = bakeTable(table, node.width, node.height, strokeColor, lw, bctx)
    const frameStyle: StandStyleType = { ...style, globalAlpha: undefined }
    const halo = glowAttrs ? `<rect ${geomAttrs}${glowAttrs}/>` : ''
    const baseRect = (hasFill || hasStroke)
      ? `<rect ${geomAttrs}${buildPaintAttrs(frameStyle, 1, { surfaceRole: hasFill, bctx })}/>`
      : ''
    if (!halo && !baseRect && !tableSvg) return ''
    const opacityAttr = nextAlpha < 1 - 1e-6 && fmt(nextAlpha) !== '1' ? ` opacity="${fmt(nextAlpha)}"` : ''
    return `<g${tf}${opacityAttr}>${halo}${baseRect}${tableSvg}</g>`
  }

  if (node instanceof Ellipse) {
    if (!hasFill && !hasStroke && !glowAttrs) return ''
    const rx = Math.abs(node.width) / 2
    const ry = Math.abs(node.height) / 2
    if (rx <= 0 || ry <= 0) return ''
    const span = Math.abs(node.endAngle - node.startAngle)
    const tf = matrixTransformAttr(normMat)
    const surfaceRole =
      (typeof style.fillStyle === 'string' &&
        hasInk(style.fillStyle) &&
        shouldMarkSurfaceRole(style.fillStyle, rx * 2, ry * 2, normMat, false) &&
        (() => {
          const parsed = parseCssColor(style.fillStyle as string)
          return Boolean(parsed && relativeLuminance(parsed) >= 0.85)
        })()) ||
      shouldMarkGradientSurface(style.fillGradient, rx * 2, ry * 2, normMat)
    const patSurfBg =
      Boolean(style.fillPattern?.background) &&
      shouldMarkSurfaceRole(style.fillPattern!.background!, rx * 2, ry * 2, normMat, false)
    if (span >= 360 - 1e-6) {
      const geomAttrs = `cx="0" cy="0" rx="${fmt(rx)}" ry="${fmt(ry)}"`
      if (style.fillPattern) {
        const halo = glowAttrs ? `<ellipse ${geomAttrs}${glowAttrs}/>` : ''
        return bakePatternFilledShape(
          style.fillPattern,
          { minX: -rx, minY: -ry, maxX: rx, maxY: ry },
          `<ellipse ${geomAttrs}/>`,
          p => `<ellipse ${geomAttrs}${p}/>`,
          buildStrokeOnlyAttrs(style),
          nextAlpha,
          patSurfBg,
          tf,
          halo,
          bctx
        )
      }
      const halo = glowAttrs ? `<ellipse${tf} ${geomAttrs}${glowAttrs}/>` : ''
      const body = (hasFill || hasStroke)
        ? `<ellipse${tf} ${geomAttrs}${buildPaintAttrs(style, nextAlpha, { surfaceRole, bctx })}/>`
        : ''
      return halo + body
    }
    const startRad = (node.startAngle * Math.PI) / 180
    const endRad = (node.endAngle * Math.PI) / 180
    const sx = Math.cos(startRad) * rx
    const sy = Math.sin(startRad) * ry
    const ex = Math.cos(endRad) * rx
    const ey = Math.sin(endRad) * ry
    const sweepDeg = ((node.endAngle - node.startAngle) % 360 + 360) % 360
    const largeArc = sweepDeg > 180 ? 1 : 0
    const d = `M0 0 L${fmt(sx)} ${fmt(sy)} A${fmt(rx)} ${fmt(ry)} 0 ${largeArc} 1 ${fmt(ex)} ${fmt(ey)} Z`
    if (style.fillPattern) {
      const halo = glowAttrs ? `<path d="${d}"${glowAttrs}/>` : ''
      return bakePatternFilledShape(
        style.fillPattern,
        { minX: -rx, minY: -ry, maxX: rx, maxY: ry },
        `<path d="${d}"/>`,
        p => `<path d="${d}"${p}/>`,
        buildStrokeOnlyAttrs(style),
        nextAlpha,
        patSurfBg,
        tf,
        halo,
        bctx
      )
    }
    const halo = glowAttrs ? `<path${tf} d="${d}"${glowAttrs}/>` : ''
    const body = (hasFill || hasStroke)
      ? `<path${tf} d="${d}"${buildPaintAttrs(style, nextAlpha, { surfaceRole, bctx })}/>`
      : ''
    return halo + body
  }

  if (node instanceof Text) {
    const tStyle: TextStyleType = { ...node._style, ...node.style }
    if (!hasFill && !hasStroke) return ''
    const rawText = node.getText()
    if (!rawText) return ''
    const lines = rawText.split('\n')
    const fontSize = tStyle.fontSize || 12
    const textBaseline = tStyle.textBaseline ?? 'alphabetic'
    const n = textBaseline === 'top' ? 0 : textBaseline === 'bottom' ? lines.length - 1 : (lines.length - 1) / 2
    const x = node.offset.x
    const y = node.offset.y
    const tspans = lines.map((line, i) => {
      const lineY = y - (n - i) * fontSize + 1
      return `<tspan x="${fmt(x)}" y="${fmt(lineY)}">${sanitizeSvgText(line)}</tspan>`
    }).join('')
    const fontStyle = tStyle.fontStyle && tStyle.fontStyle !== 'normal' ? attr('font-style', tStyle.fontStyle) : ''
    const fontWeight = tStyle.fontWeight && tStyle.fontWeight !== 400 ? attr('font-weight', String(tStyle.fontWeight)) : ''
    const safeFamily = sanitizeFontFamily(tStyle.fontFamily)
    const fontFamily = safeFamily ? ` font-family="${safeFamily}"` : ''
    return (
      `<text${matrixTransformAttr(normMat)}` +
      ` font-size="${fmt(fontSize)}"${fontStyle}${fontWeight}${fontFamily}` +
      ` text-anchor="${mapTextAnchor(tStyle.textAlign)}"` +
      ` dominant-baseline="${mapDominantBaseline(textBaseline)}"` +
      `${buildPaintAttrs(tStyle, nextAlpha)}>${tspans}</text>`
    )
  }

  if (node instanceof Img) {
    return bakeEmbeddedSvgImg(node, normMat, nextAlpha, bctx)
  }

  return ''
}

/**
 * 将选区矢量图形拍平并烘焙为自包含纯净 SVG data URI：
 * - 真实世界包围盒归一化至 (0, 0, W, H)，完整拍平嵌套旋转与镜像变换；
 * - 彻底剥离导线、连接点、设备实体与测点绑定；
 * - 实心底框标记 data-fill-role="surface" 以保障宣纸/玄墨双主题高对比度；
 * - 强制通过 checkImage() 安全自检与 <= 64KB 体积上限。
 */
export function bakeSelectionToSvg(nodes: readonly Object2D[]): BakeSvgResult {
  const inspected = inspectSelectionForSymbol(nodes)
  if (!inspected.ok) {
    return inspected
  }

  const { drawableNodes, strippedWires, strippedJunctions, strippedBindings } = inspected
  const sortedRoots = [...drawableNodes].sort((a, b) => a.index - b.index)
  const measureCtx = tryMeasureContext()
  const bounds = measureSelectionBounds(sortedRoots, measureCtx)

  if (
    !Number.isFinite(bounds.minX) ||
    !Number.isFinite(bounds.minY) ||
    !Number.isFinite(bounds.maxX) ||
    !Number.isFinite(bounds.maxY) ||
    bounds.minX > bounds.maxX ||
    bounds.minY > bounds.maxY
  ) {
    return {
      ok: false,
      code: 'INVALID_BOUNDS',
      message: '无法计算选区图形的有效几何包围盒',
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  const originX = bounds.minX
  const originY = bounds.minY
  const width = Math.max(1, round3(bounds.maxX - bounds.minX))
  const height = Math.max(1, round3(bounds.maxY - bounds.minY))

  if (width > MAX_BASE_SIZE || height > MAX_BASE_SIZE) {
    return {
      ok: false,
      code: 'SIZE_OUT_OF_RANGE',
      message: `自定义图元单边尺寸不能超过 ${MAX_BASE_SIZE} px，请缩小选区图形尺寸`,
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  const shiftToOrigin = new Matrix3().makeTranslation(-originX, -originY)
  const bctx: BakeContext = {
    defs: [],
    seq: 0,
    embedSeq: 0,
    measureCtx
  }

  const bodyParts: string[] = []
  for (const node of sortedRoots) {
    const normMat = shiftToOrigin.clone().multiply(getBaseWorldMatrix(node))
    const rendered = bakeNode(node, normMat, 1, bctx)
    if (rendered) bodyParts.push(rendered)
  }

  if (bodyParts.length === 0) {
    return {
      ok: false,
      code: 'NO_DRAWABLE_SHAPES',
      message: '选区中没有可输出的有效矢量图元',
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  const defs = bctx.defs.length ? `<defs>${bctx.defs.join('')}</defs>` : ''
  const wStr = fmt(width)
  const hStr = fmt(height)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wStr}" height="${hStr}" viewBox="0 0 ${wStr} ${hStr}">` +
    `${defs}${bodyParts.join('')}</svg>`

  const svgSrc = encodeSvgDataUri(svg)
  const byteLength = utf8ByteLength(svgSrc)

  if (byteLength > MAX_SYMBOL_SVG_BYTES) {
    return {
      ok: false,
      code: 'SVG_TOO_LARGE',
      message: `烘焙后的 SVG 体积（${(byteLength / 1024).toFixed(1)} KB）超过 64 KB 上限，请减少选区图形复杂度`,
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  try {
    checkImage(svgSrc)
  } catch (error) {
    return {
      ok: false,
      code: 'UNSAFE_SVG',
      message: error instanceof Error ? error.message : '烘焙后的 SVG 未通过安全沙箱自检',
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  return {
    ok: true,
    svg,
    svgSrc,
    baseSize: [width, height],
    byteLength,
    worldOrigin: [round3(originX), round3(originY)],
    strippedWires,
    strippedJunctions,
    strippedBindings
  }
}
