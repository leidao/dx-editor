import {
  Box, Ellipse, Group, Img, Line, Rect, Text,
  type Object2D, type StandStyleType, type TextStyleType
} from '@/dxCanvas'
import type { DrawingTable } from '@/dxCanvas/objects/drawingTable'
import type { PartialRoutingConfig } from '../dxEditor/parallelLanes'
import { getLineRole, syncWireConnections } from '../dxEditor/wireConnections'
import { syncWireJumpArcs } from '../dxEditor/wireTopology'
import { normalizeDocument } from './document'
import {
  buildExportNodes,
  EXPORT_MARGIN,
  hideOrphanJunctions,
  measureInkBounds
} from './exportPng'
import { hasInk } from './ink'
import type { Drawing } from './model'

export type SvgViewport = {
  width: number
  height: number
  viewportWidth?: number
  viewportHeight?: number
  dpr: number
  x: number
  y: number
  zoom: number
}

export type ExportSvgOptions = {
  background?: 'project' | 'white' | 'transparent'
  viewport?: SvgViewport
  routing?: PartialRoutingConfig
}

export type ExportSvgResult = {
  svg: string
  width: number
  height: number
  viewBox: string
}

const DEFAULT_EMPTY_WIDTH = 640
const DEFAULT_EMPTY_HEIGHT = 360
const TABLE_FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", sans-serif'

class SvgError extends Error {}

/** 格式化有限数值为紧凑十进制串，避免浮点尾部噪音和科学计数法。 */
function fmt(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.abs(value) < 1e-6 ? 0 : Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

/** 剥离 XML 1.0 非法控制字符并转义 5 个标准 XML 实体。 */
export function escapeXml(value: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function attr(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  return ` ${name}="${escapeXml(String(value))}"`
}

function nodeTransform(node: Object2D): string | undefined {
  const parts: string[] = []
  const { x, y } = node.position
  if (Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6) {
    parts.push(`translate(${fmt(x)} ${fmt(y)})`)
  }
  if (Math.abs(node.rotate) > 1e-6) {
    parts.push(`rotate(${fmt((node.rotate * 180) / Math.PI)})`)
  }
  if (Math.abs(node.scale.x - 1) > 1e-6 || Math.abs(node.scale.y - 1) > 1e-6) {
    parts.push(`scale(${fmt(node.scale.x)} ${fmt(node.scale.y)})`)
  }
  return parts.length ? parts.join(' ') : undefined
}

function resolveRole(node: Object2D): string | undefined {
  if (node instanceof Line) return getLineRole(node)
  if (node instanceof Img && node.userData?.junction === true) return 'junction'
  if (node instanceof Rect && node.userData?.table) return 'table'
  if (typeof node.userData?.widget === 'string' && node.userData.widget) return node.userData.widget
  return undefined
}

function semanticAttrs(node: Object2D): string {
  const uuid = typeof node.uuid === 'string' && node.uuid ? node.uuid : undefined
  const role = resolveRole(node)
  const entityId = typeof node.userData?.entityId === 'string' && node.userData.entityId
    ? node.userData.entityId
    : undefined
  return attr('data-uuid', uuid) + attr('data-role', role) + attr('data-entity-id', entityId)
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

function fitTableText(ctx: CanvasRenderingContext2D | null, value: string, width: number, font: string): string {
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

/** 尝试从内嵌 SVG data URL 解析源宽高，供 Img.view 裁剪窗计算缩放平移。 */
function parseEmbeddedSvgSize(src: string): { width: number, height: number } | undefined {
  const header = /^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,/i.exec(src)
  if (!header) return undefined
  let text: string
  try {
    const body = src.slice(header[0].length)
    text = header[1] ? atob(body) : decodeURIComponent(body)
  } catch {
    return undefined
  }
  const openTag = text.match(/<svg\b[^>]*>/i)?.[0]
  if (!openTag) return undefined
  const wMatch = openTag.match(/\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
  const hMatch = openTag.match(/\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
  if (wMatch && hMatch) {
    const w = Number(wMatch[1])
    const h = Number(hMatch[1])
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  const vbMatch = openTag.match(/\bviewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["']/i)
  if (vbMatch) {
    const w = Number(vbMatch[1])
    const h = Number(vbMatch[2])
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  return undefined
}

type RenderContext = {
  defs: string[]
  shadowIds: Map<string, string>
  clipSeq: number
  measureCtx: CanvasRenderingContext2D | null
  srcByImg: Map<Img, string>
}

function registerShadow(style: StandStyleType, rctx: RenderContext): string | undefined {
  const color = style.shadowColor
  if (!color || !hasInk(color)) return undefined
  const blur = Math.max(0, style.shadowBlur || 0)
  const dx = style.shadowOffsetX || 0
  const dy = style.shadowOffsetY || 0
  if (!blur && !dx && !dy) return undefined
  const key = `${color}|${fmt(dx)}|${fmt(dy)}|${fmt(blur)}`
  const existing = rctx.shadowIds.get(key)
  if (existing) return existing
  const id = `dx-shadow-${rctx.shadowIds.size + 1}`
  rctx.shadowIds.set(key, id)
  rctx.defs.push(
    `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%">` +
    `<feDropShadow dx="${fmt(dx)}" dy="${fmt(dy)}" stdDeviation="${fmt(blur / 2)}" flood-color="${escapeXml(color)}"/>` +
    `</filter>`
  )
  return id
}

function paintAttrs(style: StandStyleType, rctx: RenderContext, defaultLineWidth = 1): string {
  const fill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle) ? style.fillStyle : 'none'
  const stroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle) ? style.strokeStyle : 'none'
  let out = attr('fill', fill) + attr('stroke', stroke)
  if (stroke !== 'none') {
    const lw = style.lineWidth !== undefined && style.lineWidth > 0 ? style.lineWidth : defaultLineWidth
    out += attr('stroke-width', fmt(lw))
    if (style.lineCap && style.lineCap !== 'butt') out += attr('stroke-linecap', style.lineCap)
    if (style.lineJoin && style.lineJoin !== 'miter') out += attr('stroke-linejoin', style.lineJoin)
    if (style.miterLimit !== undefined && style.miterLimit !== 10) out += attr('stroke-miterlimit', fmt(style.miterLimit))
    if (Array.isArray(style.lineDash) && style.lineDash.length) {
      out += attr('stroke-dasharray', style.lineDash.map(fmt).join(' '))
      if (style.lineDashOffset) out += attr('stroke-dashoffset', fmt(style.lineDashOffset))
    }
  }
  if (style.order === 0 && fill !== 'none' && stroke !== 'none') {
    out += attr('paint-order', 'stroke fill')
  }
  if (style.globalAlpha !== undefined && style.globalAlpha < 1) {
    out += attr('opacity', fmt(Math.max(0, style.globalAlpha)))
  }
  const shadowId = registerShadow(style, rctx)
  if (shadowId) out += attr('filter', `url(#${shadowId})`)
  return out
}

function renderLine(node: Line, rctx: RenderContext): string {
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  if (!hasFill && !hasStroke) return ''
  const coords: string[] = []
  let count = 0
  node.forEachPathPoint((x, y) => {
    coords.push(`${count === 0 ? 'M' : 'L'}${fmt(x)} ${fmt(y)}`)
    count++
  })
  if (count < 2) return ''
  return `<path${attr('transform', nodeTransform(node))}${semanticAttrs(node)}${attr('d', coords.join(' '))}${paintAttrs(style, rctx)}/>`
}

function renderTable(
  table: DrawingTable,
  width: number,
  height: number,
  strokeStyle: string | undefined,
  lineWidth: number,
  rctx: RenderContext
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
  const clipId = `dx-table-clip-${++rctx.clipSeq}`
  rctx.defs.push(`<clipPath id="${clipId}"><rect x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(rh)}"/></clipPath>`)

  const parts: string[] = []
  if (header) {
    const hx = Math.min(0, width)
    const hy = Math.min(0, h)
    parts.push(`<rect x="${fmt(hx)}" y="${fmt(hy)}" width="${fmt(rw)}" height="${fmt(Math.abs(h))}" fill="rgba(67, 133, 216, 0.12)" stroke="none"/>`)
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
      parts.push(`<path d="${segs.join(' ')}" fill="none" stroke="${escapeXml(strokeStyle)}" stroke-width="${fmt(lineWidth)}"/>`)
    }
  }
  const size = Math.min(fontSize, Math.abs(h) * 0.72)
  const available = Math.abs(w) - Math.min(12, Math.abs(w) / 5)
  for (let i = 0; i < rows; i++) {
    const weight = i === 0 && header ? '600' : '400'
    const canvasFont = `${i === 0 && header ? '600 ' : ''}${size}px ${TABLE_FONT_FAMILY}`
    for (let j = 0; j < cols; j++) {
      const raw = cells[i][j]
      if (!raw) continue
      const normalized = raw.replace(/[\r\n\t]+/g, ' ')
      const text = fitTableText(rctx.measureCtx, normalized, available, canvasFont)
      if (!text) continue
      const cx = (j + 0.5) * w
      const cy = (i + 0.5) * h
      parts.push(
        `<text x="${fmt(cx)}" y="${fmt(cy)}" fill="${escapeXml(color)}" stroke="none"` +
        ` font-size="${fmt(size)}" font-weight="${weight}" font-family="${escapeXml(TABLE_FONT_FAMILY)}"` +
        ` text-anchor="middle" dominant-baseline="central">${escapeXml(text)}</text>`
      )
    }
  }
  return `<g clip-path="url(#${clipId})">${parts.join('')}</g>`
}

function renderRect(node: Rect, rctx: RenderContext): string {
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  const table = node.userData?.table as DrawingTable | undefined
  if (!hasFill && !hasStroke && !table) return ''
  const x = Math.min(0, node.width)
  const y = Math.min(0, node.height)
  const w = Math.abs(node.width)
  const h = Math.abs(node.height)
  const transform = nodeTransform(node)
  if (!table || !node.width || !node.height) {
    if (!hasFill && !hasStroke) return ''
    return `<rect${attr('transform', transform)}${semanticAttrs(node)}${attr('x', fmt(x))}${attr('y', fmt(y))}${attr('width', fmt(w))}${attr('height', fmt(h))}${paintAttrs(style, rctx)}/>`
  }
  // 外层 <g> 统一承载 globalAlpha，内部底框清除 globalAlpha 避免透明度双倍叠加
  const frameStyle: StandStyleType = { ...style, globalAlpha: undefined }
  const baseRect = (hasFill || hasStroke)
    ? `<rect${attr('x', fmt(x))}${attr('y', fmt(y))}${attr('width', fmt(w))}${attr('height', fmt(h))}${paintAttrs(frameStyle, rctx)}/>`
    : ''
  const strokeColor = typeof style.strokeStyle === 'string' ? style.strokeStyle : undefined
  const lw = style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1
  const tableSvg = renderTable(table, node.width, node.height, strokeColor, lw, rctx)
  const opacityAttr = style.globalAlpha !== undefined && style.globalAlpha < 1
    ? attr('opacity', fmt(Math.max(0, style.globalAlpha)))
    : ''
  return `<g${attr('transform', transform)}${semanticAttrs(node)}${opacityAttr}>${baseRect}${tableSvg}</g>`
}

function renderEllipse(node: Ellipse, rctx: RenderContext): string {
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  if (!hasFill && !hasStroke) return ''
  const rx = Math.abs(node.width) / 2
  const ry = Math.abs(node.height) / 2
  if (rx <= 0 || ry <= 0) return ''
  const transform = nodeTransform(node)
  const span = Math.abs(node.endAngle - node.startAngle)
  if (span >= 360 - 1e-6) {
    return `<ellipse${attr('transform', transform)}${semanticAttrs(node)} cx="0" cy="0" rx="${fmt(rx)}" ry="${fmt(ry)}"${paintAttrs(style, rctx)}/>`
  }
  const startRad = (node.startAngle * Math.PI) / 180
  const endRad = (node.endAngle * Math.PI) / 180
  const sx = Math.cos(startRad) * rx
  const sy = Math.sin(startRad) * ry
  const ex = Math.cos(endRad) * rx
  const ey = Math.sin(endRad) * ry
  // Canvas ctx.ellipse 默认顺时针扫掠（Y 轴向下）
  const sweepDeg = ((node.endAngle - node.startAngle) % 360 + 360) % 360
  const largeArc = sweepDeg > 180 ? 1 : 0
  const d = `M0 0 L${fmt(sx)} ${fmt(sy)} A${fmt(rx)} ${fmt(ry)} 0 ${largeArc} 1 ${fmt(ex)} ${fmt(ey)} Z`
  return `<path${attr('transform', transform)}${semanticAttrs(node)}${attr('d', d)}${paintAttrs(style, rctx)}/>`
}

function renderText(node: Text, rctx: RenderContext): string {
  const style: TextStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  if (!hasFill && !hasStroke) return ''
  const text = node.getText()
  if (!text) return ''
  const lines = text.split('\n')
  const fontSize = style.fontSize || 12
  const textBaseline = style.textBaseline ?? 'alphabetic'
  const n = textBaseline === 'top' ? 0 : textBaseline === 'bottom' ? lines.length - 1 : (lines.length - 1) / 2
  const x = node.offset.x
  const y = node.offset.y
  const tspans = lines.map((line, i) => {
    const lineY = y - (n - i) * fontSize + 1
    // 空行不跳过，保证多行行距与 Canvas Text.drawShape 逐行对齐
    return `<tspan x="${fmt(x)}" y="${fmt(lineY)}">${escapeXml(line)}</tspan>`
  }).join('')
  const fontStyle = style.fontStyle && style.fontStyle !== 'normal' ? attr('font-style', style.fontStyle) : ''
  const fontWeight = style.fontWeight && style.fontWeight !== 400 ? attr('font-weight', style.fontWeight) : ''
  const fontFamily = style.fontFamily ? attr('font-family', style.fontFamily) : ''
  return (
    `<text${attr('transform', nodeTransform(node))}${semanticAttrs(node)}` +
    `${attr('font-size', fmt(fontSize))}${fontStyle}${fontWeight}${fontFamily}` +
    `${attr('text-anchor', mapTextAnchor(style.textAlign))}` +
    `${attr('dominant-baseline', mapDominantBaseline(textBaseline))}` +
    `${paintAttrs(style, rctx)}>${tspans}</text>`
  )
}

function renderImg(node: Img, rctx: RenderContext): string {
  const style = { ...node._style, ...node.style }
  const transform = nodeTransform(node)
  const opacityAttr = style.globalAlpha !== undefined && style.globalAlpha < 1
    ? attr('opacity', fmt(Math.max(0, style.globalAlpha)))
    : ''
  const shadowId = registerShadow(style, rctx)
  const filterAttr = shadowId ? attr('filter', `url(#${shadowId})`) : ''

  // 显式连接点输出语义化原生矢量圆，放大无锯齿且携带 data-role="junction"
  if (node.userData?.junction === true) {
    const cx = node.offset.x + node.size.x / 2
    const cy = node.offset.y + node.size.y / 2
    const r = Math.min(Math.abs(node.size.x), Math.abs(node.size.y)) / 2 || 6
    return `<circle${attr('transform', transform)}${semanticAttrs(node)} cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="#254F82" stroke="none"${opacityAttr}${filterAttr}/>`
  }

  const href = rctx.srcByImg.get(node) || style.src || node.src
  if (!href) return ''
  const x = node.offset.x
  const y = node.offset.y
  const w = node.size.x
  const h = node.size.y
  if (node.view && node.view.width > 0 && node.view.height > 0) {
    const natural = parseEmbeddedSvgSize(href)
    if (natural) {
      const clipId = `dx-img-clip-${++rctx.clipSeq}`
      rctx.defs.push(`<clipPath id="${clipId}"><rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"/></clipPath>`)
      const sx = w / node.view.width
      const sy = h / node.view.height
      const imgX = x - node.view.x * sx
      const imgY = y - node.view.y * sy
      const imgW = natural.width * sx
      const imgH = natural.height * sy
      return (
        `<g${attr('transform', transform)}${semanticAttrs(node)}${opacityAttr}${filterAttr} clip-path="url(#${clipId})">` +
        `<image href="${escapeXml(href)}" x="${fmt(imgX)}" y="${fmt(imgY)}" width="${fmt(imgW)}" height="${fmt(imgH)}" preserveAspectRatio="none"/>` +
        `</g>`
      )
    }
  }
  return (
    `<image${attr('transform', transform)}${semanticAttrs(node)}` +
    ` href="${escapeXml(href)}" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"` +
    ` preserveAspectRatio="none"${opacityAttr}${filterAttr}/>`
  )
}

function renderBox(node: Box, rctx: RenderContext): string {
  const { minX: x, minY: y, width, height } = node.localBounds
  if (!Number.isFinite(width) || !Number.isFinite(height)) return ''
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  const r = Math.max(0, Math.min(node.cornerRadius, width / 2, height / 2))
  const frameStyle: StandStyleType = { ...style, globalAlpha: undefined }
  const frame = (hasFill || hasStroke)
    ? `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(height)}"` +
      `${r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : ''}${paintAttrs(frameStyle, rctx)}/>`
    : ''
  const childrenSvg = node.children.map(child => renderNode(child, rctx)).filter(Boolean).join('')
  if (!frame && !childrenSvg) return ''
  const opacityAttr = style.globalAlpha !== undefined && style.globalAlpha < 1
    ? attr('opacity', fmt(Math.max(0, style.globalAlpha)))
    : ''
  return `<g${attr('transform', nodeTransform(node))}${semanticAttrs(node)}${opacityAttr}>${frame}${childrenSvg}</g>`
}

function renderGroup(node: Group, rctx: RenderContext): string {
  const childrenSvg = node.children.map(child => renderNode(child, rctx)).filter(Boolean).join('')
  if (!childrenSvg) return ''
  const style = node.style
  const opacityAttr = style.globalAlpha !== undefined && style.globalAlpha < 1
    ? attr('opacity', fmt(Math.max(0, style.globalAlpha)))
    : ''
  return `<g${attr('transform', nodeTransform(node))}${semanticAttrs(node)}${opacityAttr}>${childrenSvg}</g>`
}

function renderNode(node: Object2D, rctx: RenderContext): string {
  if (!node.visible || node.style?.globalAlpha === 0) return ''
  if (node instanceof Box) return renderBox(node, rctx)
  if (node instanceof Group) return renderGroup(node, rctx)
  if (node instanceof Line) return renderLine(node, rctx)
  if (node instanceof Rect) return renderRect(node, rctx)
  if (node instanceof Ellipse) return renderEllipse(node, rctx)
  if (node instanceof Text) return renderText(node, rctx)
  if (node instanceof Img) return renderImg(node, rctx)
  return ''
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

async function waitFonts() {
  if (typeof document === 'undefined' || !document.fonts?.ready) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SvgError('字体加载超时，请稍后重试')), 15000)
  })
  try {
    await Promise.race([document.fonts.ready, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 零依赖导出高保真 SVG 矢量图纸，复用 normalizeDocument 与离线路由/跳弧同步，
 * 保证与画布及 PNG 视觉一致，显式输出 width/height/viewBox 并自动过滤 0 度孤立连接点。
 */
export async function exportSvg(drawing: Drawing, options: ExportSvgOptions = {}): Promise<ExportSvgResult> {
  const { viewport, background = viewport ? 'white' : 'project' } = options
  const { project, children } = normalizeDocument(drawing)
  let nodes: Object2D[] = []
  try {
    await waitFonts()
    const measureCtx = tryMeasureContext()
    const srcByImg = new Map<Img, string>()
    nodes = buildExportNodes(children, undefined, false, true, false, srcByImg)
    const staging = new Group()
    staging.add(...nodes)
    syncWireConnections(staging)
    syncWireJumpArcs(staging, options.routing ?? project.routing)
    hideOrphanJunctions(staging)
    staging.clear()

    let left = 0
    let top = 0
    let width = DEFAULT_EMPTY_WIDTH
    let height = DEFAULT_EMPTY_HEIGHT
    let body = ''
    const rctx: RenderContext = { defs: [], shadowIds: new Map(), clipSeq: 0, measureCtx, srcByImg }

    if (viewport) {
      const { width: vpW, height: vpH, dpr, x, y, zoom } = viewport
      if (![vpW, vpH, dpr, zoom].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isFinite(x) || !Number.isFinite(y)) {
        throw new SvgError('当前视图不可用，请调整画布后重试')
      }
      const cssW = viewport.viewportWidth && viewport.viewportWidth > 0 ? viewport.viewportWidth : vpW / dpr
      const cssH = viewport.viewportHeight && viewport.viewportHeight > 0 ? viewport.viewportHeight : vpH / dpr
      left = 0
      top = 0
      width = Math.max(1, Math.ceil(cssW))
      height = Math.max(1, Math.ceil(cssH))
      const camTransform = `translate(${fmt(-x)} ${fmt(-y)}) scale(${fmt(zoom)})`
      body = nodes.map(node => {
        const rendered = renderNode(node, rctx)
        if (!rendered) return ''
        return node.enableCamera ? `<g transform="${camTransform}">${rendered}</g>` : rendered
      }).filter(Boolean).join('')
    } else {
      const { drawing: inkBounds, shadows } = measureInkBounds(nodes, measureCtx)
      if (inkBounds.minX !== Infinity) {
        let { minX, minY, maxX, maxY } = inkBounds
        for (const { min, max, sx, sy, blur } of shadows) {
          minX = Math.min(minX, min.x + (sx - blur))
          minY = Math.min(minY, min.y + (sy - blur))
          maxX = Math.max(maxX, max.x + (sx + blur))
          maxY = Math.max(maxY, max.y + (sy + blur))
        }
        left = minX - EXPORT_MARGIN
        top = minY - EXPORT_MARGIN
        width = Math.max(1, Math.ceil(maxX - minX + EXPORT_MARGIN * 2 - 1e-8))
        height = Math.max(1, Math.ceil(maxY - minY + EXPORT_MARGIN * 2 - 1e-8))
      }
      body = nodes.map(node => renderNode(node, rctx)).filter(Boolean).join('')
    }

    const viewBox = `${fmt(left)} ${fmt(top)} ${fmt(width)} ${fmt(height)}`
    const bgColor = background === 'transparent' ? undefined : (background === 'white' ? '#ffffff' : project.background)
    const bgRect = bgColor
      ? `<rect data-role="background" x="${fmt(left)}" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(height)}" fill="${escapeXml(bgColor)}" stroke="none"/>`
      : ''
    const title = `<title>${escapeXml(project.name || '未命名工程')}</title>`
    const metaJson = JSON.stringify({
      generator: 'dx-editor',
      schemaVersion: 2,
      projectName: project.name || '未命名工程',
      mode: viewport ? 'viewport' : 'full',
      background
    })
    const metadata = `<metadata>${escapeXml(metaJson)}</metadata>`
    const defs = rctx.defs.length ? `<defs>${rctx.defs.join('')}</defs>` : ''
    const svg =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="${viewBox}">` +
      `${title}${metadata}${defs}${bgRect}${body}</svg>`

    return { svg, width, height, viewBox }
  } catch (error) {
    if (error instanceof SvgError) throw error
    throw new SvgError(error instanceof Error ? error.message : 'SVG 导出失败，请检查图纸内容后重试')
  } finally {
    for (const node of nodes) node.destroy()
  }
}
