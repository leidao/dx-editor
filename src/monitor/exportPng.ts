import {
  Bounds, Box, Creator, Ellipse, Group, Img, Line, Rect, Text, Vector2, VectorPath,
  alignRatio, baselineRatio, createRenderSurface, exportAsync, layoutPathLabelGlyphs,
  type ExportOverlayPaintContext, type ExportProgress, type IObject, type Object2D, type StandStyleType
} from '@dx/canvas'
import type { PartialRoutingConfig } from '#core/topology/parallelLanes'
import { getLineRole, syncWireConnections } from '@/shared/wireConnections'
import { syncWireJumpArcs } from '@/shared/wireRouting'
import { normalizeDocument } from './document'
import { hasInk } from './ink'
import { lineInk } from './lineInk'
import { measureTextStroke } from './textInk'
import type { Drawing } from './model'

type Dimensions = { width: number, height: number }
type Viewport = Dimensions & { dpr: number, x: number, y: number, zoom: number }
type Options = {
  scale?: number
  background?: 'project' | 'white' | 'transparent'
  viewport?: Viewport
  routing?: PartialRoutingConfig
  chunkSize?: number
  onProgress?: (progress: ExportProgress) => void
  signal?: AbortSignal
  overlayPainter?: (ctx: CanvasRenderingContext2D, info: ExportOverlayPaintContext) => void
}
export const EXPORT_MARGIN = 16
const MARGIN = EXPORT_MARGIN
const MAX_SIDE = 8192
const MAX_PIXELS = 4096 * 4096
class PngError extends Error {}

export type ShadowExtent = { min: Vector2, max: Vector2, sx: number, sy: number, blur: number }

type Suggestion = Dimensions & { scale: number }

export class PngSizeError extends PngError {
  constructor(readonly width: number, readonly height: number, readonly fit?: Suggestion) {
    super('PNG 尺寸超出限制，单边最多 8192 像素，总计最多 1677 万像素，请缩小图纸范围')
  }
}

function fits({ width, height }: Dimensions) {
  return width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE && width * height <= MAX_PIXELS
}

/** Search at three significant digits so the displayed multiplier is the one actually used. */
function reducedSize(scale: number, size: Dimensions, atScale: (scale: number) => Dimensions) {
  const { width, height } = size
  const estimate = scale * Math.min(MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_PIXELS / (width * height)))
  if (!(estimate > 0 && Number.isFinite(estimate))) return
  const step = 10 ** (Math.floor(Math.log10(estimate)) - 2)
  let low = 1, high = 1000
  let fit: Suggestion | undefined
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const next = Number((mid * step).toPrecision(3))
    const { width, height } = atScale(next)
    if (next < scale && fits({ width, height })) {
      fit = { scale: next, width, height }
      low = mid + 1
    } else high = mid - 1
  }
  return fit
}

function checkedFrame<T extends Dimensions>(scale: number, atScale: (scale: number) => T) {
  const frame = atScale(scale)
  if (!fits(frame)) throw new PngSizeError(frame.width, frame.height, reducedSize(scale, frame, atScale))
  return frame
}

function viewportFrame({ width, height, dpr, x, y, zoom }: Viewport, scale: number) {
  if (![width, height, dpr, zoom, scale].every(n => Number.isFinite(n) && n > 0) ||
    !Number.isFinite(x) || !Number.isFinite(y)) throw new PngError('当前视图不可用，请调整画布后重试')
  // Width and height are already in device pixels. DPR only applies to drawing coordinates.
  return checkedFrame(scale, factor => ({
    width: Math.ceil(width * factor), height: Math.ceil(height * factor), left: 0, top: 0
  }))
}

function textBounds(node: Text, ctx: CanvasRenderingContext2D | null, rect: (x: number, y: number, w: number, h: number) => void) {
  const { textAlign, textBaseline, fontSize } = node._style
  const lines = node.getText().split('\n')
  // Text.worldMatrix already includes offset. Mirror Text.drawShape's line origins.
  const origin = textBaseline === 'top' ? 0 : textBaseline === 'bottom' ? lines.length - 1 : (lines.length - 1) / 2
  if (!ctx?.measureText) {
    const lineHeight = fontSize || 12
    lines.forEach((line, i) => {
      if (!line.trim()) return
      const width = Array.from(line).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? lineHeight : lineHeight * 0.6), 0)
      const left = -alignRatio[textAlign] * width
      const top = -baselineRatio[textBaseline] * lineHeight
      rect(-left, (i - origin) * lineHeight + 1 - top, width, lineHeight)
    })
    return
  }
  ctx.save()
  try {
    node._style.setFont(ctx)
    ctx.textAlign = textAlign
    ctx.textBaseline = textBaseline
    lines.forEach((line, i) => {
      if (!line.trim()) return
      const m = ctx.measureText(line)
      const left = m.actualBoundingBoxLeft ?? -alignRatio[textAlign] * m.width
      const top = m.actualBoundingBoxAscent ?? -baselineRatio[textBaseline] * fontSize
      const width = left + (m.actualBoundingBoxRight ?? m.width - left)
      const height = top + (m.actualBoundingBoxDescent ?? fontSize - top)
      rect(-left, (i - origin) * (fontSize || 12) + 1 - top, width, height)
    })
  } finally { ctx.restore() }
}

/** 统计离屏场景中所有被有效导线端点引用的连接点/端口目标 ID，供 PNG/SVG 统一过滤 0 度孤立连接点。 */
export function collectConnectedJunctionIds(root: Group): Set<string> {
  const connected = new Set<string>()
  root.traverse(item => {
    if (!(item instanceof Line) || getLineRole(item) !== 'wire') return
    const links = item.userData?.connections
    if (!links || typeof links !== 'object') return
    for (const side of ['start', 'end'] as const) {
      const id = links[side]?.targetId
      if (typeof id === 'string' && id) connected.add(id)
    }
  })
  return connected
}

/** 隐藏离屏导出树中 0 度（未接入任何导线）的孤立连接点，避免导出图纸出现假连接黑点。 */
export function hideOrphanJunctions(root: Group): Img[] {
  const connected = collectConnectedJunctionIds(root)
  const hidden: Img[] = []
  root.traverse(item => {
    if (item instanceof Img && item.userData?.junction === true && item.visible && !connected.has(item.uuid)) {
      item.visible = false
      hidden.push(item)
    }
  })
  return hidden
}

/** 计算全图可见图元的真实墨迹边界与阴影扩展（供 PNG 和 SVG 导出共享，不施加像素上限）。 */
export function measureInkBounds(
  nodes: Object2D[],
  ctx: CanvasRenderingContext2D | null,
  maxProbePixels = MAX_PIXELS
): { drawing: Bounds, shadows: ShadowExtent[] } {
  const drawing = new Bounds()
  const shadows: ShadowExtent[] = []
  const probeBudget = { pixels: maxProbePixels }

  function include(node: Object2D, inheritedShadow?: StandStyleType) {
    const style: StandStyleType = node.style
    if (!node.visible || style.globalAlpha === 0) return
    const shadow = style.shadowColor ? (hasInk(style.shadowColor) ? style : undefined) : inheritedShadow
    if (node instanceof Group) {
      for (const child of node.children) include(child, shadow)
      if (!(node instanceof Box)) return
    }
    const ordinary = !style.globalCompositeOperation || style.globalCompositeOperation === 'source-over'
    const stroke = ordinary ? hasInk(style.strokeStyle) : !!style.strokeStyle
    const fill =
      (ordinary ? hasInk(style.fillStyle) : !!style.fillStyle) ||
      Boolean(style.fillGradient) ||
      Boolean(style.fillPattern)
    const hasPathLabel =
      (node instanceof Line || node instanceof VectorPath) && Boolean(node.pathLabel?.text)
    if (!(node instanceof Img) && !fill && !stroke && !node.userData.table && !hasPathLabel) return

    const matrix = node.worldMatrix
    const [a, b, , c, d, , tx, ty] = matrix.elements
    const ink = new Bounds()
    const point = (x: number, y: number) => ink.expand(new Vector2(x, y).applyMatrix3(matrix))
    const rect = (x: number, y: number, w: number, h: number) => {
      point(x, y)
      point(x + w, y)
      point(x, y + h)
      point(x + w, y + h)
    }
    const strokeWidth = stroke ? (style.lineWidth && style.lineWidth > 0 ? style.lineWidth : 1) : 0
    let radius = strokeWidth / 2
    if (node instanceof Line) {
      ink.include(lineInk(node, strokeWidth))
      radius = 0
    } else if (node instanceof Ellipse) {
      const rx = Math.hypot(a * node.width, c * node.height) / 2
      const ry = Math.hypot(b * node.width, d * node.height) / 2
      ink.expand(new Vector2(tx - rx, ty - ry), new Vector2(tx + rx, ty + ry))
    } else if (node instanceof VectorPath) {
      const local = node.getLocalContentBounds()
      if (Number.isFinite(local.width) && Number.isFinite(local.height) && local.minX <= local.maxX) {
        rect(local.minX - radius, local.minY - radius, local.width + strokeWidth, local.height + strokeWidth)
      }
      radius = 0
    } else if (node instanceof Rect || node instanceof Box || node instanceof Img) {
      const local = node.getLocalContentBounds()
      if (!Number.isFinite(local.width) || !Number.isFinite(local.height) || local.minX > local.maxX) return
      const pad = node instanceof Img ? 0 : radius
      const extra = node instanceof Img ? 0 : strokeWidth
      rect(local.minX - pad, local.minY - pad, local.width + extra, local.height + extra)
      radius = 0
    } else if (node instanceof Text) {
      textBounds(node, ctx, rect)
      if (strokeWidth && ink.minX !== Infinity && ctx) measureTextStroke(node, ink, strokeWidth, probeBudget)
      radius = 0
    }
    if (hasPathLabel) {
      const pl = layoutPathLabelGlyphs(node.arcTable, node.pathLabel!, undefined, matrix.elements)
      if (pl) {
        rect(pl.bounds.minX, pl.bounds.minY, pl.bounds.maxX - pl.bounds.minX, pl.bounds.maxY - pl.bounds.minY)
      }
    }
    if (ink.minX === Infinity) return
    const dx = radius * Math.hypot(a, c)
    const dy = radius * Math.hypot(b, d)
    // Canvas shadows are specified in output pixels, independent of the transform.
    const rawBlur = shadow?.shadowBlur
    const blur = typeof rawBlur === 'number' && Number.isFinite(rawBlur) && rawBlur > 0 ? 3 * rawBlur : 0
    const rawSx = shadow?.shadowOffsetX
    const sx = typeof rawSx === 'number' && Number.isFinite(rawSx) ? rawSx : 0
    const rawSy = shadow?.shadowOffsetY
    const sy = typeof rawSy === 'number' && Number.isFinite(rawSy) ? rawSy : 0
    const min = new Vector2(ink.minX - dx, ink.minY - dy)
    const max = new Vector2(ink.maxX + dx, ink.maxY + dy)
    drawing.expand(min, max)
    if (sx || sy || blur) shadows.push({ min, max, sx, sy, blur })
    const rawGlow = style.glow
    if (rawGlow && rawGlow.blur > 0 && hasInk(rawGlow.color)) {
      shadows.push({ min, max, sx: 0, sy: 0, blur: 2 * rawGlow.blur })
    }
  }

  for (const node of nodes) include(node)
  return { drawing, shadows }
}

/** Measure unprojected artwork, including rotations and reflections, before allocating a large canvas. */
export function pngFrame(nodes: Object2D[], ctx: CanvasRenderingContext2D, scale = 2) {
  if (!Number.isFinite(scale) || scale <= 0) throw new PngError('导出倍率应为正数')
  const { drawing, shadows } = measureInkBounds(nodes, ctx)
  if (drawing.minX === Infinity) throw new PngError('图纸为空，没有可见图形可导出')
  const atScale = (factor: number) => {
    let { minX, minY, maxX, maxY } = drawing
    for (const { min, max, sx, sy, blur } of shadows) {
      minX = Math.min(minX, min.x + (sx - blur) / factor)
      minY = Math.min(minY, min.y + (sy - blur) / factor)
      maxX = Math.max(maxX, max.x + (sx + blur) / factor)
      maxY = Math.max(maxY, max.y + (sy + blur) / factor)
    }
    const pixels = (size: number) => Math.ceil((size + MARGIN * 2) * factor - 1e-8)
    return { left: minX - MARGIN, top: minY - MARGIN, width: pixels(maxX - minX), height: pixels(maxY - minY) }
  }
  return checkedFrame(scale, atScale)
}

// Detached nodes use dxCanvas drawing and sorting, without a Scene, observers or animation frames.
export function buildExportNodes(
  items: IObject[],
  images?: Map<string, HTMLImageElement>,
  inLabel = false,
  parentVisible = true,
  checkFonts = true,
  srcByImg?: Map<Img, string>
): Object2D[] {
  const nodes: Object2D[] = []
  for (const item of items) {
    // Box layout includes its hidden children, though they contribute no ink of their own.
    const visible = parentVisible && item.visible !== false && item.style?.globalAlpha !== 0
    if (!visible && !inLabel) continue
    const { children, src, ...attrs } = item
    if (item.tag === 'Group' || item.tag === 'Box') {
      const nested = buildExportNodes(children, images, inLabel || item.tag === 'Box', visible, checkFonts, srcByImg)
      if (!nested.length) continue
      const group = item.tag === 'Box' ? new Box(attrs) : new Group(attrs)
      group.add(...nested)
      nodes.push(group)
    } else if (item.tag === 'Img') {
      const url = item.style?.src || src
      const image = images ? (images.get(url) ?? new Image()) : new Image()
      if (images && visible) images.set(url, image)
      // Do not assign src until the size check has passed and handlers are installed.
      const imgNode = new Img({ ...attrs, image })
      if (srcByImg && typeof url === 'string' && url) srcByImg.set(imgNode, url)
      nodes.push(imgNode)
    } else {
      const node = Creator.get(item.tag).one(attrs)
      if (checkFonts && node instanceof Text && typeof document !== 'undefined' && document.fonts?.check) {
        const { fontStyle, fontWeight, fontSize, fontFamily } = node._style
        // check() never initiates a web-font request.
        if (!document.fonts.check(`${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`, node.getText())) {
          throw new PngError('图纸字体尚未就绪，请在编辑器中确认字体可用后重试')
        }
      }
      nodes.push(node)
    }
  }
  return nodes.sort((a, b) => a.index - b.index)
}

function createPngAbortError(): Error {
  return typeof DOMException === 'function'
    ? new DOMException('The export operation was aborted.', 'AbortError')
    : Object.assign(new Error('The export operation was aborted.'), { name: 'AbortError' })
}

async function withDeadline<T>(work: Promise<T>, message: string, signal?: AbortSignal) {
  if (signal?.aborted) throw createPngAbortError()
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const guards: Promise<never>[] = [
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new PngError(message)), 15000)
    })
  ]
  if (signal) {
    guards.push(
      new Promise<never>((_, reject) => {
        onAbort = () => reject(createPngAbortError())
        signal.addEventListener('abort', onAbort, { once: true })
      })
    )
  }
  try { return await Promise.race([work, ...guards]) }
  finally {
    clearTimeout(timer)
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}

function loadImage(src: string, image: HTMLImageElement) {
  return new Promise<void>((resolve, reject) => {
    const fail = () => reject(new PngError('内嵌图片加载失败，请检查图元图片后重试'))
    image.onload = () => image.naturalWidth ? resolve() : fail()
    image.onerror = fail
    image.src = src
  })
}

export async function exportPng(drawing: Drawing, options: Options = {}): Promise<Blob> {
  if (options.signal?.aborted) throw createPngAbortError()
  const { viewport, scale = viewport ? 1 : 2, background = viewport ? 'white' : 'project', signal } = options
  const { project, children } = normalizeDocument(drawing)
  const images = new Map<string, HTMLImageElement>()
  const probeSurface = createRenderSurface(1, 1)
  let nodes: Object2D[] = []
  try {
    const ctx = probeSurface.ctx
    if (!ctx) throw new PngError('无法创建 PNG 导出画布')
    if (typeof document !== 'undefined' && document.fonts) {
      await withDeadline(document.fonts.ready, '字体加载超时，请稍后重试', signal)
    }
    if (signal?.aborted) throw createPngAbortError()
    const srcByImg = new Map<Img, string>()
    nodes = buildExportNodes(children, images, false, true, true, srcByImg)
    // 导出 PNG 前同步显式连线、平行通道分离与非同网跨线跳弧，并隐藏 0 度孤立连接点
    const staging = new Group()
    staging.add(...nodes)
    syncWireConnections(staging)
    syncWireJumpArcs(staging, options.routing ?? project.routing)
    hideOrphanJunctions(staging)
    // 若仅剩被隐藏的孤立连接点引用某张图片，不再触发无效图片解码
    const neededSrcs = new Set<string>()
    staging.traverseVisible(node => {
      if (node instanceof Img) {
        const url = srcByImg.get(node) || node.style.src || node.src
        if (url) neededSrcs.add(url)
      }
    })
    for (const src of Array.from(images.keys())) {
      if (!neededSrcs.has(src)) images.delete(src)
    }
    staging.clear()
    const frame = viewport ? viewportFrame(viewport, scale) : pngFrame(nodes, ctx, scale)
    if (signal?.aborted) throw createPngAbortError()
    await withDeadline(Promise.all(Array.from(images, ([src, image]) => loadImage(src, image))), '内嵌图片加载超时', signal)
    if (signal?.aborted) throw createPngAbortError()

    const resolvedBg =
      background === 'transparent'
        ? null
        : background === 'white'
          ? '#ffffff'
          : project.background

    const result = await withDeadline(
      exportAsync(nodes, {
        chunkSize: options.chunkSize ?? 500,
        scale,
        dpr: viewport ? viewport.dpr : 1,
        background: resolvedBg,
        frame,
        viewport,
        onProgress: options.onProgress,
        signal,
        overlayPainter: options.overlayPainter
      }),
      'PNG 编码超时，请降低导出倍率后重试',
      signal
    )
    if (!result.blob?.size) throw new PngError('PNG 编码失败，请降低导出倍率后重试')
    return result.blob
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    if (error instanceof PngError) throw error
    if (error instanceof Error && /toBlob|convertToBlob/i.test(error.message)) {
      throw new PngError('PNG 编码失败，请降低导出倍率后重试')
    }
    throw new PngError('PNG 导出失败，请检查图片、字体和图纸尺寸后重试')
  } finally {
    probeSurface.dispose()
    for (const image of images.values()) {
      image.onload = image.onerror = null
      image.removeAttribute?.('src')
    }
    for (const node of nodes) node.destroy()
  }
}
