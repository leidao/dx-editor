import {
  Box, Ellipse, Group, Img, Line, Matrix3, Rect, Text, Vector2,
  type BasicStyleType, type Object2D, type StandStyleType, type TextStyleType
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
import { getAllDrawingPages } from './pages'
import { adaptSvgForWhitePaperPrint } from '../dxEditor/delivery/printInk'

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

export type ExportDrawingPagesSvgOptions = {
  pageIds?: readonly string[]
  background?: 'project' | 'white' | 'transparent'
  routing?: PartialRoutingConfig
  /** 开启打印白底深墨保护：当原工程背景为深色时，自动强制白底并将过浅线条/文字转为深墨 */
  printFriendlyInk?: boolean
}

export type ExportedPageSvg = ExportSvgResult & {
  pageId: string
  pageName: string
  sourceBackground: string
  hasVisibleInk: boolean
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

function nodeTranslateTransform(node: Object2D): string | undefined {
  const { x, y } = node.position
  if (Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6) {
    return `translate(${fmt(x)} ${fmt(y)})`
  }
  return undefined
}

function nodeLinearTransform(node: Object2D): string | undefined {
  const parts: string[] = []
  if (Math.abs(node.rotate) > 1e-6) {
    parts.push(`rotate(${fmt((node.rotate * 180) / Math.PI)})`)
  }
  if (Math.abs(node.scale.x - 1) > 1e-6 || Math.abs(node.scale.y - 1) > 1e-6) {
    parts.push(`scale(${fmt(node.scale.x)} ${fmt(node.scale.y)})`)
  }
  return parts.length ? parts.join(' ') : undefined
}

function nodeTransform(node: Object2D): string | undefined {
  const translate = nodeTranslateTransform(node)
  const linear = nodeLinearTransform(node)
  if (translate && linear) return `${translate} ${linear}`
  return translate || linear
}

/** Canvas 2D 对 < 0、> 1 或非有限的 globalAlpha 忽略赋值（维持 1），仅 0（或四舍五入为 0 的正值）表示全透明隐藏。 */
function isHiddenByOpacity(style?: BasicStyleType): boolean {
  const alpha = style?.globalAlpha
  return typeof alpha === 'number' && Number.isFinite(alpha) && alpha >= 0 && alpha < 1e-6
}

/** 提取 (0, 1) 开区间内的有效半透明值，供内层图元承载以保证阴影滤镜在半透明合成之后执行。 */
function resolveOpacity(style?: BasicStyleType): string | undefined {
  const alpha = style?.globalAlpha
  if (typeof alpha !== 'number' || !Number.isFinite(alpha) || alpha <= 0 || alpha >= 1) return undefined
  const formatted = fmt(alpha)
  return formatted === '0' || formatted === '1' ? undefined : formatted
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
  scope: string
  defs: string[]
  usedIds: Set<string>
  shadowIds: Map<string, string>
  clipSeq: number
  camScale: number
  measureCtx: CanvasRenderingContext2D | null
  srcByImg: Map<Img, string>
}

/** 基于图纸元信息与节点拓扑生成确定性 8 位十六进制作用域前缀，防止多张导出 SVG 同页内联时 <defs> ID 相互串扰。 */
function computeDefsScope(
  projectName: string,
  mode: string,
  background: string,
  nodes: Object2D[],
  pageId?: string
): string {
  let hash = 0x811c9dc5
  const feed = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i)
      hash = Math.imul(hash, 0x01000193)
    }
    hash ^= 0x1f
    hash = Math.imul(hash, 0x01000193)
  }
  feed(projectName)
  feed(mode)
  feed(background)
  if (pageId) feed(pageId)
  const walk = (list: Object2D[]) => {
    for (const item of list) {
      feed(item.tag)
      if (typeof item.uuid === 'string') feed(item.uuid)
      if (item instanceof Group && item.children.length) walk(item.children)
    }
  }
  walk(nodes)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function allocDefId(rctx: RenderContext, kind: 'shadow' | 'table-clip' | 'img-clip', seq: number): string {
  let candidate = `dx-${kind}-${rctx.scope}-${seq}`
  let salt = 1
  while (rctx.usedIds.has(candidate)) {
    candidate = `dx-${kind}-${rctx.scope}-${seq}-${++salt}`
  }
  rctx.usedIds.add(candidate)
  return candidate
}

function parseAlphaToken(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.endsWith('%')) {
    const pct = Number(trimmed.slice(0, -1).trim())
    return Number.isFinite(pct) ? Math.min(1, Math.max(0, pct / 100)) : undefined
  }
  const num = Number(trimmed)
  return Number.isFinite(num) ? Math.min(1, Math.max(0, num)) : undefined
}

/** 将含透明通道的 CSS 颜色拆解为标准 SVG flood-color + flood-opacity，兼顾浏览器与矢量绘图软件兼容。 */
function parseShadowColor(rawColor: unknown): { color: string, opacity?: string } | undefined {
  if (typeof rawColor !== 'string') return undefined
  const trimmed = rawColor.trim()
  if (!trimmed || !hasInk(trimmed)) return undefined

  const hex4 = /^#([\da-f])([\da-f])([\da-f])([\da-f])$/i.exec(trimmed)
  if (hex4) {
    const a = parseInt(hex4[4] + hex4[4], 16) / 255
    if (a < 1e-6) return undefined
    const color = `#${hex4[1]}${hex4[1]}${hex4[2]}${hex4[2]}${hex4[3]}${hex4[3]}`.toLowerCase()
    const opacity = a < 1 - 1e-6 ? fmt(a) : undefined
    return { color, opacity }
  }

  const hex8 = /^#([\da-f]{6})([\da-f]{2})$/i.exec(trimmed)
  if (hex8) {
    const a = parseInt(hex8[2], 16) / 255
    if (a < 1e-6) return undefined
    const color = `#${hex8[1].toLowerCase()}`
    const opacity = a < 1 - 1e-6 ? fmt(a) : undefined
    return { color, opacity }
  }

  const fnMatch = /^(rgb|hsl)a?\(\s*(.+?)\s*\)$/i.exec(trimmed)
  if (fnMatch) {
    const fn = fnMatch[1].toLowerCase()
    const body = fnMatch[2]
    if (body.includes('/')) {
      const slashParts = body.split('/')
      if (slashParts.length === 2) {
        const channels = slashParts[0].trim().split(/\s+/)
        const a = parseAlphaToken(slashParts[1])
        if (channels.length === 3 && a !== undefined) {
          if (a < 1e-6) return undefined
          return {
            color: `${fn}(${channels[0]}, ${channels[1]}, ${channels[2]})`,
            opacity: a < 1 - 1e-6 ? fmt(a) : undefined
          }
        }
      }
    } else {
      const commaParts = body.split(',')
      if (commaParts.length === 4) {
        const a = parseAlphaToken(commaParts[3])
        if (a !== undefined) {
          if (a < 1e-6) return undefined
          return {
            color: `${fn}(${commaParts[0].trim()}, ${commaParts[1].trim()}, ${commaParts[2].trim()})`,
            opacity: a < 1 - 1e-6 ? fmt(a) : undefined
          }
        }
      }
    }
  }

  return { color: trimmed }
}

/**
 * 计算外层阴影包裹 <g> 用户坐标系下的 userSpaceOnUse 滤镜区域，
 * 彻底规避 objectBoundingBox 在零高水平线/零宽垂直线及大偏移小图元上的阴影裁切消失问题。
 */
function measureFilterRegion(
  node: Object2D,
  dx: number,
  dy: number,
  stdX: number,
  stdY: number,
  ctx: CanvasRenderingContext2D | null
): { x: number, y: number, w: number, h: number } {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  const expand = (target: Object2D, mat: Matrix3) => {
    if (!target.visible || isHiddenByOpacity(target.style)) return
    const st: StandStyleType = { ...target._style, ...target.style }
    const hasStroke = typeof st.strokeStyle === 'string' && hasInk(st.strokeStyle)
    const lw = hasStroke ? (st.lineWidth && st.lineWidth > 0 ? st.lineWidth : 1) : 0
    const miter = st.lineJoin === 'round' || st.lineJoin === 'bevel'
      ? 1
      : Math.max(1, Math.min(st.miterLimit ?? 10, 20) / 2)
    const pad = (lw / 2) * miter + 2
    const addBox = (x0: number, y0: number, x1: number, y1: number) => {
      const corners: [number, number][] = [
        [x0 - pad, y0 - pad],
        [x1 + pad, y0 - pad],
        [x0 - pad, y1 + pad],
        [x1 + pad, y1 + pad]
      ]
      for (const [cx, cy] of corners) {
        const pt = new Vector2(cx, cy).applyMatrix3(mat)
        if (pt.x < minX) minX = pt.x
        if (pt.x > maxX) maxX = pt.x
        if (pt.y < minY) minY = pt.y
        if (pt.y > maxY) maxY = pt.y
      }
    }

    if (target instanceof Box) {
      const lb = target.localBounds
      if (Number.isFinite(lb.width) && Number.isFinite(lb.height)) {
        addBox(lb.minX, lb.minY, lb.minX + lb.width, lb.minY + lb.height)
      }
      for (const ch of target.children) expand(ch, mat.clone().multiply(ch.matrix))
    } else if (target instanceof Group) {
      for (const ch of target.children) expand(ch, mat.clone().multiply(ch.matrix))
    } else if (target instanceof Rect) {
      addBox(Math.min(0, target.width), Math.min(0, target.height), Math.max(0, target.width), Math.max(0, target.height))
    } else if (target instanceof Ellipse) {
      const rx = Math.abs(target.width) / 2
      const ry = Math.abs(target.height) / 2
      if (rx > 0 && ry > 0) addBox(-rx, -ry, rx, ry)
    } else if (target instanceof Line) {
      let lx0 = Infinity
      let ly0 = Infinity
      let lx1 = -Infinity
      let ly1 = -Infinity
      let count = 0
      target.forEachPathPoint((px, py) => {
        count++
        if (px < lx0) lx0 = px
        if (px > lx1) lx1 = px
        if (py < ly0) ly0 = py
        if (py > ly1) ly1 = py
      })
      if (count >= 2) addBox(lx0, ly0, lx1, ly1)
    } else if (target instanceof Img) {
      if (target.userData?.junction === true) {
        const cx = target.offset.x + target.size.x / 2
        const cy = target.offset.y + target.size.y / 2
        const r = Math.min(Math.abs(target.size.x), Math.abs(target.size.y)) / 2 || 6
        addBox(cx - r, cy - r, cx + r, cy + r)
      } else {
        const x0 = Math.min(target.offset.x, target.offset.x + target.size.x)
        const x1 = Math.max(target.offset.x, target.offset.x + target.size.x)
        const y0 = Math.min(target.offset.y, target.offset.y + target.size.y)
        const y1 = Math.max(target.offset.y, target.offset.y + target.size.y)
        addBox(x0, y0, x1, y1)
      }
    } else if (target instanceof Text) {
      const text = target.getText()
      if (text) {
        const tStyle: TextStyleType = { ...target._style, ...target.style }
        const fontSize = tStyle.fontSize || 12
        const lines = text.split('\n')
        let maxW = 0
        for (const line of lines) {
          const est = Array.from(line).length * fontSize * 1.1
          if (est > maxW) maxW = est
        }
        if (ctx?.measureText) {
          ctx.save()
          try {
            target._style.setFont(ctx)
            for (const line of lines) {
              if (!line) continue
              const m = ctx.measureText(line)
              const mw = (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? m.width) + m.width * 0.1
              if (mw > maxW) maxW = mw
            }
          } finally {
            ctx.restore()
          }
        }
        const halfH = Math.max(1, lines.length) * fontSize * 1.25
        const ox = target.offset.x
        const oy = target.offset.y
        addBox(ox - maxW, oy - halfH, ox + maxW, oy + halfH)
      }
    }
  }

  const rootLinear = new Matrix3().scale(node.scale.x, node.scale.y).rotate(node.rotate)
  expand(node, rootLinear)
  if (!Number.isFinite(minX)) {
    minX = -64
    minY = -64
    maxX = 64
    maxY = 64
  }
  const padX = Math.ceil(4 * stdX + 8)
  const padY = Math.ceil(4 * stdY + 8)
  const snapDown = (v: number) => Math.floor(v / 8) * 8
  const snapUp = (v: number) => Math.ceil(v / 8) * 8
  const x = snapDown(Math.min(minX, minX + dx) - padX)
  const y = snapDown(Math.min(minY, minY + dy) - padY)
  const right = snapUp(Math.max(maxX, maxX + dx) + padX)
  const bottom = snapUp(Math.max(maxY, maxY + dy) + padY)
  return { x, y, w: Math.max(8, right - x), h: Math.max(8, bottom - y) }
}

function registerShadow(node: Object2D, style: StandStyleType, rctx: RenderContext): string | undefined {
  const parsed = parseShadowColor(style.shadowColor)
  if (!parsed) return undefined
  const rawBlur = style.shadowBlur
  const blur = typeof rawBlur === 'number' && Number.isFinite(rawBlur) && rawBlur > 0 ? rawBlur : 0
  const rawSx = style.shadowOffsetX
  const sx = typeof rawSx === 'number' && Number.isFinite(rawSx) ? rawSx : 0
  const rawSy = style.shadowOffsetY
  const sy = typeof rawSy === 'number' && Number.isFinite(rawSy) ? rawSy : 0
  if (!blur && !sx && !sy) return undefined

  const scaleFactor = rctx.camScale > 0 && Number.isFinite(rctx.camScale) ? rctx.camScale : 1
  const worldSx = sx / scaleFactor
  const worldSy = sy / scaleFactor
  const worldStd = (blur / 2) / scaleFactor

  let dx = worldSx
  let dy = worldSy
  let stdX = worldStd
  let stdY = worldStd
  if (node.parent) {
    const [a, b, , c, d] = node.parent.worldMatrix.elements
    const det = a * d - b * c
    if (Math.abs(det) > 1e-8) {
      dx = (d * worldSx - c * worldSy) / det
      dy = (-b * worldSx + a * worldSy) / det
      const scaleX = Math.hypot(a, b) || 1
      const scaleY = Math.hypot(c, d) || 1
      stdX = worldStd / scaleX
      stdY = worldStd / scaleY
    }
  }

  const stdXStr = fmt(stdX)
  const stdYStr = fmt(stdY)
  const stdAttr = stdXStr === stdYStr ? stdXStr : `${stdXStr} ${stdYStr}`
  const region = measureFilterRegion(node, dx, dy, stdX, stdY, rctx.measureCtx)
  const key = [
    parsed.color,
    parsed.opacity ?? '1',
    fmt(dx),
    fmt(dy),
    stdAttr,
    `${region.x},${region.y},${region.w},${region.h}`
  ].join('\0')
  const existing = rctx.shadowIds.get(key)
  if (existing) return existing

  const id = allocDefId(rctx, 'shadow', rctx.shadowIds.size + 1)
  rctx.shadowIds.set(key, id)
  rctx.defs.push(
    `<filter id="${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"` +
    ` x="${region.x}" y="${region.y}" width="${region.w}" height="${region.h}">` +
    `<feDropShadow dx="${fmt(dx)}" dy="${fmt(dy)}" stdDeviation="${stdAttr}"` +
    `${attr('flood-color', parsed.color)}${attr('flood-opacity', parsed.opacity)}/>` +
    `</filter>`
  )
  return id
}

/**
 * 将阴影滤镜置于外层包裹 <g>（仅携带平移），而让旋转/缩放、裁剪与半透明 opacity 留在内层元素，
 * 避免 SVG 规范在同一元素上「先执行 filter 再执行 clip-path 与 opacity」导致半透明图元阴影失真、被裁剪或方向随旋转翻转。
 */
function wrapShadow(node: Object2D, shadowId: string | undefined, innerSvg: string): string {
  if (!shadowId) return innerSvg
  return `<g${attr('transform', nodeTranslateTransform(node))} filter="url(#${shadowId})">${innerSvg}</g>`
}

function paintAttrs(style: StandStyleType, defaultLineWidth = 1): string {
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
  const opacity = resolveOpacity(style)
  if (opacity) out += attr('opacity', opacity)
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
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  return wrapShadow(
    node,
    shadowId,
    `<path${attr('transform', innerTransform)}${semanticAttrs(node)}${attr('d', coords.join(' '))}${paintAttrs(style)}/>`
  )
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
  const clipId = allocDefId(rctx, 'table-clip', ++rctx.clipSeq)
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
  if (!table || !node.width || !node.height) {
    if (!hasFill && !hasStroke) return ''
    const shadowId = registerShadow(node, style, rctx)
    const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
    return wrapShadow(
      node,
      shadowId,
      `<rect${attr('transform', innerTransform)}${semanticAttrs(node)}${attr('x', fmt(x))}${attr('y', fmt(y))}${attr('width', fmt(w))}${attr('height', fmt(h))}${paintAttrs(style)}/>`
    )
  }
  const strokeColor = typeof style.strokeStyle === 'string' ? style.strokeStyle : undefined
  const lw = style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1
  const tableSvg = renderTable(table, node.width, node.height, strokeColor, lw, rctx)
  // 内层表格 <g> 统一承载 globalAlpha，内部底框清除 globalAlpha 避免双倍叠加；阴影置于更外层 <g>
  const frameStyle: StandStyleType = { ...style, globalAlpha: undefined }
  const baseRect = (hasFill || hasStroke)
    ? `<rect${attr('x', fmt(x))}${attr('y', fmt(y))}${attr('width', fmt(w))}${attr('height', fmt(h))}${paintAttrs(frameStyle)}/>`
    : ''
  if (!baseRect && !tableSvg) return ''
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  const opacityAttr = attr('opacity', resolveOpacity(style))
  return wrapShadow(
    node,
    shadowId,
    `<g${attr('transform', innerTransform)}${semanticAttrs(node)}${opacityAttr}>${baseRect}${tableSvg}</g>`
  )
}

function renderEllipse(node: Ellipse, rctx: RenderContext): string {
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill = typeof style.fillStyle === 'string' && hasInk(style.fillStyle)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  if (!hasFill && !hasStroke) return ''
  const rx = Math.abs(node.width) / 2
  const ry = Math.abs(node.height) / 2
  if (rx <= 0 || ry <= 0) return ''
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  const span = Math.abs(node.endAngle - node.startAngle)
  if (span >= 360 - 1e-6) {
    return wrapShadow(
      node,
      shadowId,
      `<ellipse${attr('transform', innerTransform)}${semanticAttrs(node)} cx="0" cy="0" rx="${fmt(rx)}" ry="${fmt(ry)}"${paintAttrs(style)}/>`
    )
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
  return wrapShadow(
    node,
    shadowId,
    `<path${attr('transform', innerTransform)}${semanticAttrs(node)}${attr('d', d)}${paintAttrs(style)}/>`
  )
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
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  return wrapShadow(
    node,
    shadowId,
    `<text${attr('transform', innerTransform)}${semanticAttrs(node)}` +
    `${attr('font-size', fmt(fontSize))}${fontStyle}${fontWeight}${fontFamily}` +
    `${attr('text-anchor', mapTextAnchor(style.textAlign))}` +
    `${attr('dominant-baseline', mapDominantBaseline(textBaseline))}` +
    `${paintAttrs(style)}>${tspans}</text>`
  )
}

function renderImg(node: Img, rctx: RenderContext): string {
  const style = { ...node._style, ...node.style }
  const opacityAttr = attr('opacity', resolveOpacity(style))

  // 显式连接点输出语义化原生矢量圆，放大无锯齿且携带 data-role="junction"
  if (node.userData?.junction === true) {
    const shadowId = registerShadow(node, style, rctx)
    const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
    const cx = node.offset.x + node.size.x / 2
    const cy = node.offset.y + node.size.y / 2
    const r = Math.min(Math.abs(node.size.x), Math.abs(node.size.y)) / 2 || 6
    return wrapShadow(
      node,
      shadowId,
      `<circle${attr('transform', innerTransform)}${semanticAttrs(node)} cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="#254F82" stroke="none"${opacityAttr}/>`
    )
  }

  const href = rctx.srcByImg.get(node) || style.src || node.src
  if (!href) return ''
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  const x = node.offset.x
  const y = node.offset.y
  const w = node.size.x
  const h = node.size.y
  if (node.view && node.view.width > 0 && node.view.height > 0) {
    const natural = parseEmbeddedSvgSize(href)
    if (natural) {
      const clipId = allocDefId(rctx, 'img-clip', ++rctx.clipSeq)
      rctx.defs.push(`<clipPath id="${clipId}"><rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"/></clipPath>`)
      const sx = w / node.view.width
      const sy = h / node.view.height
      const imgX = x - node.view.x * sx
      const imgY = y - node.view.y * sy
      const imgW = natural.width * sx
      const imgH = natural.height * sy
      return wrapShadow(
        node,
        shadowId,
        `<g${attr('transform', innerTransform)}${semanticAttrs(node)}${opacityAttr} clip-path="url(#${clipId})">` +
        `<image href="${escapeXml(href)}" x="${fmt(imgX)}" y="${fmt(imgY)}" width="${fmt(imgW)}" height="${fmt(imgH)}" preserveAspectRatio="none"/>` +
        `</g>`
      )
    }
  }
  return wrapShadow(
    node,
    shadowId,
    `<image${attr('transform', innerTransform)}${semanticAttrs(node)}` +
    ` href="${escapeXml(href)}" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}"` +
    ` preserveAspectRatio="none"${opacityAttr}/>`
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
      `${r > 0 ? ` rx="${fmt(r)}" ry="${fmt(r)}"` : ''}${paintAttrs(frameStyle)}/>`
    : ''
  const childrenSvg = node.children.map(child => renderNode(child, rctx)).filter(Boolean).join('')
  if (!frame && !childrenSvg) return ''
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  const opacityAttr = attr('opacity', resolveOpacity(style))
  return wrapShadow(
    node,
    shadowId,
    `<g${attr('transform', innerTransform)}${semanticAttrs(node)}${opacityAttr}>${frame}${childrenSvg}</g>`
  )
}

function renderGroup(node: Group, rctx: RenderContext): string {
  const childrenSvg = node.children.map(child => renderNode(child, rctx)).filter(Boolean).join('')
  if (!childrenSvg) return ''
  const style: StandStyleType = { ...node._style, ...node.style }
  const shadowId = registerShadow(node, style, rctx)
  const innerTransform = shadowId ? nodeLinearTransform(node) : nodeTransform(node)
  const opacityAttr = attr('opacity', resolveOpacity(style))
  return wrapShadow(
    node,
    shadowId,
    `<g${attr('transform', innerTransform)}${semanticAttrs(node)}${opacityAttr}>${childrenSvg}</g>`
  )
}

function renderNode(node: Object2D, rctx: RenderContext): string {
  if (!node.visible || isHiddenByOpacity(node.style)) return ''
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
  if (typeof document === 'undefined') return
  const ready = document.fonts?.ready
  if (!ready) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SvgError('字体加载超时，请稍后重试')), 15000)
  })
  try {
    await Promise.race([ready, timeout])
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
    const mode = viewport ? 'viewport' : 'full'
    const scope = computeDefsScope(project.name || '未命名工程', mode, background, nodes)
    const rctx: RenderContext = {
      scope,
      defs: [],
      usedIds: new Set(),
      shadowIds: new Map(),
      clipSeq: 0,
      camScale: 1,
      measureCtx,
      srcByImg
    }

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
        rctx.camScale = (node.enableCamera ? zoom : 1) * dpr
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
      mode,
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

/**
 * 多页离线高保真矢量导出：仅执行 1 次 normalizeDocument 与 1 次 waitFonts，
 * 在内存离屏 Group 中逐页同步接线与跳弧并把 page.id 混入 defs 作用域哈希，彻底杜绝多页同文档 ID 冲突与主画布闪烁。
 */
export async function exportDrawingPagesSvg(
  drawing: Drawing,
  options: ExportDrawingPagesSvgOptions = {}
): Promise<ExportedPageSvg[]> {
  const { pageIds, printFriendlyInk = false, background = printFriendlyInk ? 'white' : 'project' } = options
  const normalized = normalizeDocument(drawing)
  const { project } = normalized
  const allPages = getAllDrawingPages(normalized)
  const filterSet = Array.isArray(pageIds) && pageIds.length > 0 ? new Set(pageIds) : null
  const targetPages = filterSet ? allPages.filter(p => filterSet.has(p.id)) : allPages

  try {
    await waitFonts()
    const measureCtx = tryMeasureContext()
    const sharedUsedIds = new Set<string>()
    const results: ExportedPageSvg[] = []

    for (const page of targetPages) {
      let nodes: Object2D[] = []
      try {
        const srcByImg = new Map<Img, string>()
        nodes = buildExportNodes(page.children, undefined, false, true, false, srcByImg)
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
        const { drawing: inkBounds, shadows } = measureInkBounds(nodes, measureCtx)
        const hasVisibleInk = inkBounds.minX !== Infinity
        if (hasVisibleInk) {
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

        const scope = computeDefsScope(project.name || '未命名工程', 'full', background, nodes, page.id)
        const rctx: RenderContext = {
          scope,
          defs: [],
          usedIds: sharedUsedIds,
          shadowIds: new Map(),
          clipSeq: 0,
          camScale: 1,
          measureCtx,
          srcByImg
        }
        const body = nodes.map(node => renderNode(node, rctx)).filter(Boolean).join('')
        const viewBox = `${fmt(left)} ${fmt(top)} ${fmt(width)} ${fmt(height)}`
        const bgColor = background === 'transparent' ? undefined : (background === 'white' ? '#ffffff' : project.background)
        const bgRect = bgColor
          ? `<rect data-role="background" x="${fmt(left)}" y="${fmt(top)}" width="${fmt(width)}" height="${fmt(height)}" fill="${escapeXml(bgColor)}" stroke="none"/>`
          : ''
        const title = `<title>${escapeXml(`${project.name || '未命名工程'} · ${page.name}`)}</title>`
        const defs = rctx.defs.length ? `<defs>${rctx.defs.join('')}</defs>` : ''
        const rawSvg =
          `<?xml version="1.0" encoding="UTF-8"?>\n` +
          `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="${viewBox}">` +
          `${title}${defs}${bgRect}${body}</svg>`

        const svg = printFriendlyInk
          ? adaptSvgForWhitePaperPrint(rawSvg, project.background)
          : rawSvg

        results.push({
          pageId: page.id,
          pageName: page.name,
          svg,
          width,
          height,
          viewBox,
          sourceBackground: project.background,
          hasVisibleInk
        })
      } finally {
        for (const node of nodes) node.destroy()
      }
    }

    return results
  } catch (error) {
    if (error instanceof SvgError) throw error
    throw new SvgError(error instanceof Error ? error.message : '多页 SVG 导出失败，请检查图纸内容后重试')
  }
}
