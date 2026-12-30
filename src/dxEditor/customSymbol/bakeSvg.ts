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
  alignRatio,
  baselineRatio,
  type BasicStyleType,
  type IObject,
  type Object2D,
  type StandStyleType,
  type TextStyleType
} from '@/dxCanvas'
import type { DrawingTable } from '@/dxCanvas/objects/drawingTable'
import { parseCssColor, relativeLuminance } from '@/dxEditor/canvasThemeAdapter'
import { checkImage } from '@/monitor/document'
import { hasInk } from '@/monitor/ink'
import {
  BUILTIN_SYMBOL_IDS_SET,
  MAX_BASE_SIZE,
  MAX_SYMBOL_SVG_BYTES,
  round3,
  utf8ByteLength
} from './schema'

export type SelectionRejectCode =
  | 'EMPTY_SELECTION'
  | 'NESTED_CUSTOM_SYMBOL'
  | 'BITMAP_NOT_ALLOWED'
  | 'UNSAFE_IMAGE'
  | 'NO_DRAWABLE_SHAPES'

export type BakeRejectCode =
  | SelectionRejectCode
  | 'INVALID_BOUNDS'
  | 'SIZE_OUT_OF_RANGE'
  | 'SVG_TOO_LARGE'
  | 'UNSAFE_SVG'

export type SelectionInspectResult =
  | {
      ok: true
      drawableNodes: Object2D[]
      drawableCount: number
      strippedWires: number
      strippedJunctions: number
      strippedBindings: number
    }
  | {
      ok: false
      code: SelectionRejectCode
      message: string
      strippedWires: number
      strippedJunctions: number
      strippedBindings: number
    }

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

const SVG_DATA_URI_HEADER_RE = /^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,/i
const SAFE_TABLE_FONT_FAMILY = 'PingFang SC, Microsoft YaHei, sans-serif'

export function formatSvgNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.abs(value) < 1e-6 ? 0 : Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

const fmt = formatSvgNumber

function isHiddenByOpacity(style?: BasicStyleType): boolean {
  const alpha = style?.globalAlpha
  return typeof alpha === 'number' && Number.isFinite(alpha) && alpha >= 0 && alpha < 1e-6
}

function effectiveAlpha(style: BasicStyleType | undefined, inherited: number): number {
  const alpha = style?.globalAlpha
  const local = typeof alpha === 'number' && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1 ? alpha : 1
  return inherited * local
}

/**
 * 清洗 SVG 属性与文本，严格满足 document.ts 中 validateImage() 的零实体/零危险模式铁律：
 * - 不允许出现 &（故不可使用 &quot; / &lt; / &amp; 等 XML 实体）；
 * - 剥离控制字符与双引号，安全替换 & < > \ @ 及注释/协议/事件模式。
 */
export function stripIllegalControlChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code !== 0x7f && code !== 0xfffe && code !== 0xffff)
    ) {
      out += raw[i]
    }
  }
  return out
}

export function sanitizeSvgText(raw: string): string {
  return stripIllegalControlChars(raw)
    .replace(/&/g, '＆')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/\\/g, '＼')
    .replace(/@/g, '＠')
    .replace(/\/([*/])/g, '／$1')
    .replace(/\b(on[\w-]+|href|src|xml:base|formaction)(\s*)=/gi, '$1$2＝')
    .replace(/\b(url|image|image-set|expression)(\s*)\(/gi, '$1$2（')
    .replace(/\b(javascript|vbscript|data|https?|file|blob)(\s*):/gi, '$1$2：')
}

export function sanitizeSvgAttrValue(raw: string): string {
  return sanitizeSvgText(raw)
    .replace(/["']/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

const sanitizeAttrValue = sanitizeSvgAttrValue

export function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function sanitizeFontFamily(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const cleaned = sanitizeAttrValue(raw)
  return cleaned || undefined
}

function attr(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  const str = typeof value === 'number' ? fmt(value) : sanitizeAttrValue(value)
  if (str === '') return ''
  return ` ${name}="${str}"`
}

function isJunctionNode(node: Object2D): boolean {
  return node instanceof Img && node.userData?.junction === true
}

function isWireNode(node: Object2D): boolean {
  if (!(node instanceof Line)) return false
  const data = node.userData
  if (data?.role === 'drawing') return false
  if (data?.role === 'wire') return true
  if (data?.connections && typeof data.connections === 'object') return true
  if (node.name === '导线' && !data?.pathKind) return true
  return false
}

function countNodeBindings(node: Object2D): number {
  const data = node.userData
  if (!data || typeof data !== 'object') return 0
  let count = 0
  if (typeof data.entityId === 'string' && data.entityId.trim()) count += 1
  if (Array.isArray(data.bindings) && data.bindings.length > 0) count += data.bindings.length
  return count
}

function readImgSrc(node: Img): string {
  if (typeof node.style?.src === 'string' && node.style.src) return node.style.src
  return typeof node.src === 'string' ? node.src : ''
}

function hasRenderablePrimitive(node: Object2D): boolean {
  if (!node.visible || isHiddenByOpacity(node.style)) return false
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)

  if (node instanceof Line) {
    if (!hasFill && !hasStroke) return false
    let count = 0
    node.forEachPathPoint(() => { count++ })
    return count >= 2
  }
  if (node instanceof Rect) {
    const hasTable = Boolean(node.userData?.table && node.width && node.height)
    return (hasFill || hasStroke || hasTable) && (Math.abs(node.width) > 0 || Math.abs(node.height) > 0)
  }
  if (node instanceof Ellipse) {
    return (hasFill || hasStroke) && Math.abs(node.width) > 0 && Math.abs(node.height) > 0
  }
  if (node instanceof Text) {
    return (hasFill || hasStroke) && node.getText().length > 0
  }
  if (node instanceof Img) {
    return Boolean(readImgSrc(node)) && Math.abs(node.size.x) > 0 && Math.abs(node.size.y) > 0
  }
  return false
}

/**
 * 选区准入检查与清洗（只读不修改原画布节点）：
 * - 空选区、含已有自定义图元（symbolId）、含非 SVG 位图或非法 SVG Img -> 明确拒绝；
 * - 含导线或连接点 -> 自动剥离并统计 strippedWires / strippedJunctions，若剥离后剩 0 个可绘制图元则拒绝；
 * - 含 entityId / bindings -> 统计 strippedBindings，烘焙阶段彻底剥离。
 */
export function inspectSelectionForSymbol(nodes: readonly Object2D[]): SelectionInspectResult {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_SELECTION',
      message: '请先在画布中选择要制作自定义图元的图形',
      strippedWires: 0,
      strippedJunctions: 0,
      strippedBindings: 0
    }
  }

  let strippedWires = 0
  let strippedJunctions = 0
  let strippedBindings = 0
  let drawableCount = 0
  let reject: { code: SelectionRejectCode; message: string } | null = null

  const inspectSubtree = (node: Object2D): boolean => {
    if (reject) return false
    if (
      typeof node.userData?.symbolId === 'string' &&
      node.userData.symbolId &&
      !BUILTIN_SYMBOL_IDS_SET.has(node.userData.symbolId)
    ) {
      reject = {
        code: 'NESTED_CUSTOM_SYMBOL',
        message: '暂不支持将已有自定义图元嵌套制作成新图元，请取消勾选已有自定义图元'
      }
      return false
    }
    if (isJunctionNode(node)) {
      strippedJunctions += 1
      return false
    }
    if (isWireNode(node)) {
      strippedWires += 1
      return false
    }
    if (node instanceof Img) {
      const src = readImgSrc(node)
      if (!SVG_DATA_URI_HEADER_RE.test(src)) {
        reject = {
          code: 'BITMAP_NOT_ALLOWED',
          message: '自定义图元仅支持纯矢量图形，请取消勾选位图图片后重试'
        }
        return false
      }
      try {
        checkImage(src)
      } catch {
        reject = {
          code: 'UNSAFE_IMAGE',
          message: '选区中包含未通过安全校验的内嵌 SVG 图片，无法烘焙'
        }
        return false
      }
    }

    if (!node.visible || isHiddenByOpacity(node.style)) {
      return false
    }

    if (node instanceof Group) {
      let groupHasDrawable = false
      if (node instanceof Box) {
        node.computeBoundsBox(true)
        const style: StandStyleType = { ...node._style, ...node.style }
        const hasBoxInk =
          (typeof style.fillStyle === 'string' && hasInk(style.fillStyle)) ||
          (typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle))
        if (
          hasBoxInk &&
          Number.isFinite(node.localBounds.width) &&
          Number.isFinite(node.localBounds.height) &&
          (node.localBounds.width > 0 || node.localBounds.height > 0)
        ) {
          groupHasDrawable = true
          drawableCount += 1
        }
      }
      for (const child of node.children) {
        if (inspectSubtree(child)) {
          groupHasDrawable = true
        }
        if (reject) return false
      }
      if (groupHasDrawable) {
        strippedBindings += countNodeBindings(node)
      }
      return groupHasDrawable
    }

    if (hasRenderablePrimitive(node)) {
      drawableCount += 1
      strippedBindings += countNodeBindings(node)
      return true
    }
    return false
  }

  const drawableNodes: Object2D[] = []
  for (const node of nodes) {
    if (inspectSubtree(node)) {
      drawableNodes.push(node)
    }
    if (reject) {
      const foundReject: { code: SelectionRejectCode; message: string } = reject
      return {
        ok: false,
        code: foundReject.code,
        message: foundReject.message,
        strippedWires,
        strippedJunctions,
        strippedBindings
      }
    }
  }

  if (drawableCount === 0 || drawableNodes.length === 0) {
    return {
      ok: false,
      code: 'NO_DRAWABLE_SHAPES',
      message: '剥离导线与连接点后没有可烘焙的可见矢量图形',
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  return {
    ok: true,
    drawableNodes,
    drawableCount,
    strippedWires,
    strippedJunctions,
    strippedBindings
  }
}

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
    const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
    const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
    const strokeWidth = hasStroke ? (style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1) : 0
    const halfStroke = strokeWidth / 2

    const addLocalRect = (x: number, y: number, w: number, h: number, pad = 0) => {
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

    if (node instanceof Group) {
      if (node instanceof Box) {
        node.computeBoundsBox(true)
        const { minX, minY, width, height } = node.localBounds
        if ((hasFill || hasStroke) && Number.isFinite(width) && Number.isFinite(height)) {
          addLocalRect(minX, minY, width, height, halfStroke)
        }
      }
      const sorted = [...node.children].sort((a, b) => a.index - b.index)
      for (const child of sorted) {
        walk(child, baseMat.clone().multiply(child.matrix), nextAlpha)
      }
      return
    }

    if (node instanceof Line) {
      if (!hasFill && !hasStroke) return
      const [a, b, , c, d] = baseMat.elements
      const padX = halfStroke * Math.hypot(a, c)
      const padY = halfStroke * Math.hypot(b, d)
      node.forEachPathPoint((x, y) => {
        const pt = new Vector2(x, y).applyMatrix3(baseMat)
        bounds.expand(new Vector2(pt.x - padX, pt.y - padY), new Vector2(pt.x + padX, pt.y + padY))
      })
      return
    }

    if (node instanceof Rect) {
      const hasTable = Boolean(node.userData?.table && node.width && node.height)
      if (!hasFill && !hasStroke && !hasTable) return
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
      if (!hasFill && !hasStroke) return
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

function buildPaintAttrs(
  style: StandStyleType,
  alpha: number,
  options: { defaultLineWidth?: number; surfaceRole?: boolean } = {}
): string {
  const fill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle) ? style.fillStyle : 'none'
  const stroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle) ? style.strokeStyle : 'none'
  let out = ''
  if (options.surfaceRole && fill !== 'none') {
    out += ' data-fill-role="surface"'
  }
  out += attr('fill', fill) + attr('stroke', stroke)
  if (stroke !== 'none') {
    const lw = style.lineWidth !== undefined && style.lineWidth > 0 ? style.lineWidth : (options.defaultLineWidth ?? 1)
    out += attr('stroke-width', lw)
    if (style.lineCap && style.lineCap !== 'butt') out += attr('stroke-linecap', style.lineCap)
    if (style.lineJoin && style.lineJoin !== 'miter') out += attr('stroke-linejoin', style.lineJoin)
    if (style.miterLimit !== undefined && style.miterLimit !== 10) out += attr('stroke-miterlimit', style.miterLimit)
    if (Array.isArray(style.lineDash) && style.lineDash.length) {
      out += attr('stroke-dasharray', style.lineDash.map(fmt).join(' '))
      if (style.lineDashOffset) out += attr('stroke-dashoffset', style.lineDashOffset)
    }
  }
  if (style.order === 0 && fill !== 'none' && stroke !== 'none') {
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

export function decodeSvgDataUri(src: string): string | null {
  const header = SVG_DATA_URI_HEADER_RE.exec(src)
  if (!header) return null
  const payload = src.slice(header[0].length)
  try {
    if (header[1]) {
      const binary = atob(payload)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return new TextDecoder().decode(bytes)
    }
    return decodeURIComponent(payload)
  } catch {
    return null
  }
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
  if (strokeStyle && hasInk(strokeStyle)) {
    const segs: string[] = []
    for (let i = 1; i < rows; i++) {
      segs.push(`M0 ${fmt(h * i)} L${fmt(width)} ${fmt(h * i)}`)
    }
    for (let j = 1; j < cols; j++) {
      segs.push(`M${fmt(w * j)} 0 L${fmt(w * j)} ${fmt(height)}`)
    }
    if (segs.length) {
      parts.push(`<path d="${segs.join(' ')}" fill="none"${attr('stroke', strokeStyle)} stroke-width="${fmt(lineWidth)}"/>`)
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
        `<text x="${fmt(cx)}" y="${fmt(cy)}"${attr('fill', color)} stroke="none"` +
        ` font-size="${fmt(size)}" font-weight="${weight}" font-family="${SAFE_TABLE_FONT_FAMILY}"` +
        ` text-anchor="middle" dominant-baseline="central">${safeText}</text>`
      )
    }
  }

  return `<g clip-path="url(#${clipId})">${parts.join('')}</g>`
}

function mapTextAnchor(align?: CanvasTextAlign): string {
  switch (align) {
    case 'center':
      return 'middle'
    case 'right':
    case 'end':
      return 'end'
    default:
      return 'start'
  }
}

function mapDominantBaseline(baseline?: CanvasTextBaseline): string {
  switch (baseline) {
    case 'top':
      return 'text-before-edge'
    case 'hanging':
      return 'hanging'
    case 'middle':
      return 'central'
    case 'bottom':
      return 'text-after-edge'
    case 'ideographic':
      return 'ideographic'
    default:
      return 'alphabetic'
  }
}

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
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)

  if (node instanceof Group) {
    const parts: string[] = []
    if (node instanceof Box) {
      const { minX, minY, width, height } = node.localBounds
      if ((hasFill || hasStroke) && Number.isFinite(width) && Number.isFinite(height) && (width > 0 || height > 0)) {
        const r = Math.max(0, Math.min(node.cornerRadius || 0, width / 2, height / 2))
        const radiusAttrs = r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : ''
        parts.push(
          `<rect${matrixTransformAttr(normMat)} x="${fmt(minX)}" y="${fmt(minY)}" width="${fmt(width)}" height="${fmt(height)}"${radiusAttrs}${buildPaintAttrs(style, nextAlpha, { surfaceRole: hasFill })}/>`
        )
      }
    }
    const sorted = [...node.children].sort((a, b) => a.index - b.index)
    for (const child of sorted) {
      const childSvg = bakeNode(child, normMat.clone().multiply(child.matrix), nextAlpha, bctx)
      if (childSvg) parts.push(childSvg)
    }
    return parts.join('')
  }

  if (node instanceof Line) {
    if (!hasFill && !hasStroke) return ''
    const coords: string[] = []
    let count = 0
    node.forEachPathPoint((x, y) => {
      coords.push(`${count === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`)
      count++
    })
    if (count < 2) return ''
    return `<path${matrixTransformAttr(normMat)} d="${coords.join(' ')}"${buildPaintAttrs(style, nextAlpha)}/>`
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

    if (!table || !node.width || !node.height) {
      if (!hasFill && !hasStroke) return ''
      const surfaceRole = hasFill && shouldMarkSurfaceRole(style.fillStyle as string, w, h, normMat, false)
      return `<rect${matrixTransformAttr(normMat)} x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"${radiusAttrs}${buildPaintAttrs(style, nextAlpha, { surfaceRole })}/>`
    }

    const strokeColor = typeof style.strokeStyle === 'string' ? style.strokeStyle : undefined
    const lw = style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1
    const tableSvg = bakeTable(table, node.width, node.height, strokeColor, lw, bctx)
    const frameStyle: StandStyleType = { ...style, globalAlpha: undefined }
    const baseRect = (hasFill || hasStroke)
      ? `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"${radiusAttrs}${buildPaintAttrs(frameStyle, 1, { surfaceRole: hasFill })}/>`
      : ''
    if (!baseRect && !tableSvg) return ''
    const opacityAttr = nextAlpha < 1 - 1e-6 && fmt(nextAlpha) !== '1' ? ` opacity="${fmt(nextAlpha)}"` : ''
    return `<g${matrixTransformAttr(normMat)}${opacityAttr}>${baseRect}${tableSvg}</g>`
  }

  if (node instanceof Ellipse) {
    if (!hasFill && !hasStroke) return ''
    const rx = Math.abs(node.width) / 2
    const ry = Math.abs(node.height) / 2
    if (rx <= 0 || ry <= 0) return ''
    const span = Math.abs(node.endAngle - node.startAngle)
    const surfaceRole = hasFill && shouldMarkSurfaceRole(style.fillStyle as string, rx * 2, ry * 2, normMat, false) &&
      (() => {
        const parsed = parseCssColor(style.fillStyle as string)
        return Boolean(parsed && relativeLuminance(parsed) >= 0.85)
      })()
    if (span >= 360 - 1e-6) {
      return `<ellipse${matrixTransformAttr(normMat)} cx="0" cy="0" rx="${fmt(rx)}" ry="${fmt(ry)}"${buildPaintAttrs(style, nextAlpha, { surfaceRole })}/>`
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
    return `<path${matrixTransformAttr(normMat)} d="${d}"${buildPaintAttrs(style, nextAlpha, { surfaceRole })}/>`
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
