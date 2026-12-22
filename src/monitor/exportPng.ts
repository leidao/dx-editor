import {
  Bounds, Box, Camera, Ellipse, Group, Img, Line, Rect, Text, Vector2, alignRatio, baselineRatio,
  type IObject, type Object2D, type StandStyleType
} from '@/dxCanvas'
import { Creator } from '@/dxCanvas/utils'
import { syncWireConnections } from '../dxEditor/wireConnections'
import type { PartialRoutingConfig } from '../dxEditor/parallelLanes'
import { syncWireJumpArcs } from '../dxEditor/wireTopology'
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
}
const MARGIN = 16
const MAX_SIDE = 8192
const MAX_PIXELS = 4096 * 4096
class PngError extends Error {}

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

function textBounds(node: Text, ctx: CanvasRenderingContext2D, rect: (x: number, y: number, w: number, h: number) => void) {
  const { textAlign, textBaseline, fontSize } = node._style
  const lines = node.getText().split('\n')
  // Text.worldMatrix already includes offset. Mirror Text.drawShape's line origins.
  const origin = textBaseline === 'top' ? 0 : textBaseline === 'bottom' ? lines.length - 1 : (lines.length - 1) / 2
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

/** Measure unprojected artwork, including rotations and reflections, before allocating a large canvas. */
export function pngFrame(nodes: Object2D[], ctx: CanvasRenderingContext2D, scale = 2) {
  if (!Number.isFinite(scale) || scale <= 0) throw new PngError('导出倍率应为正数')
  const drawing = new Bounds()
  const shadows: { min: Vector2, max: Vector2, sx: number, sy: number, blur: number }[] = []
  const probeBudget = { pixels: MAX_PIXELS }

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
    const fill = ordinary ? hasInk(style.fillStyle) : !!style.fillStyle
    if (!(node instanceof Img) && !fill && !stroke && !node.userData.table) return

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
    } else if (node instanceof Rect) {
      rect(Math.min(0, node.width) - radius, Math.min(0, node.height) - radius,
        Math.abs(node.width) + strokeWidth, Math.abs(node.height) + strokeWidth)
      radius = 0
    } else if (node instanceof Box) {
      const { minX, minY, width, height } = node.localBounds
      if (!Number.isFinite(width) || !Number.isFinite(height)) return
      rect(minX - radius, minY - radius, width + strokeWidth, height + strokeWidth)
      radius = 0
    } else if (node instanceof Img) {
      rect(node.offset.x, node.offset.y, node.size.x, node.size.y)
      radius = 0
    } else if (node instanceof Text) {
      textBounds(node, ctx, rect)
      if (strokeWidth && ink.minX !== Infinity) measureTextStroke(node, ink, strokeWidth, probeBudget)
      radius = 0
    }
    if (ink.minX === Infinity) return
    const dx = radius * Math.hypot(a, c)
    const dy = radius * Math.hypot(b, d)
    // Canvas shadows are specified in output pixels, independent of the transform.
    const blur = 3 * Math.max(0, shadow?.shadowBlur || 0)
    const sx = shadow?.shadowOffsetX || 0
    const sy = shadow?.shadowOffsetY || 0
    const min = new Vector2(ink.minX - dx, ink.minY - dy)
    const max = new Vector2(ink.maxX + dx, ink.maxY + dy)
    drawing.expand(min, max)
    if (sx || sy || blur) shadows.push({ min, max, sx, sy, blur })
  }

  for (const node of nodes) include(node)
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
function makeNodes(items: IObject[], images: Map<string, HTMLImageElement>, inLabel = false, parentVisible = true): Object2D[] {
  const nodes: Object2D[] = []
  for (const item of items) {
    // Box layout includes its hidden children, though they contribute no ink of their own.
    const visible = parentVisible && item.visible !== false && item.style?.globalAlpha !== 0
    if (!visible && !inLabel) continue
    const { children, src, ...attrs } = item
    if (item.tag === 'Group' || item.tag === 'Box') {
      const nested = makeNodes(children, images, inLabel || item.tag === 'Box', visible)
      if (!nested.length) continue
      const group = item.tag === 'Box' ? new Box(attrs) : new Group(attrs)
      group.add(...nested)
      nodes.push(group)
    } else if (item.tag === 'Img') {
      const url = item.style?.src || src
      const image = images.get(url) ?? new Image()
      if (visible) images.set(url, image)
      // Do not assign src until the size check has passed and handlers are installed.
      nodes.push(new Img({ ...attrs, image }))
    } else {
      const node = Creator.get(item.tag).one(attrs)
      if (node instanceof Text && document.fonts?.check) {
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

async function withDeadline<T>(work: Promise<T>, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PngError(message)), 15000)
  })
  try { return await Promise.race([work, timeout]) }
  finally { clearTimeout(timer) }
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
  const { viewport, scale = viewport ? 1 : 2, background = viewport ? 'white' : 'project' } = options
  const { project, children } = normalizeDocument(drawing)
  const images = new Map<string, HTMLImageElement>()
  const canvas = document.createElement('canvas')
  let nodes: Object2D[] = []
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new PngError('无法创建 PNG 导出画布')
    if (document.fonts) await withDeadline(document.fonts.ready, '字体加载超时，请稍后重试')
    nodes = makeNodes(children, images)
    // 导出 PNG 前同步显式连线、平行通道分离与非同网跨线跳弧，保证离屏导出与画布视觉一致
    const staging = new Group()
    staging.add(...nodes)
    syncWireConnections(staging)
    syncWireJumpArcs(staging, options.routing ?? project.routing)
    staging.clear()
    const frame = viewport ? viewportFrame(viewport, scale) : pngFrame(nodes, ctx, scale)
    await withDeadline(Promise.all(Array.from(images, ([src, image]) => loadImage(src, image))), '内嵌图片加载超时')
    canvas.width = frame.width
    canvas.height = frame.height
    if (background !== 'transparent') {
      ctx.fillStyle = background === 'white' ? '#ffffff' : project.background
      ctx.fillRect(0, 0, frame.width, frame.height)
    }
    if (viewport) {
      const camera = new Camera(viewport.x, viewport.y, viewport.zoom)
      ctx.scale(viewport.dpr * scale, viewport.dpr * scale)
      for (const node of nodes) {
        ctx.save()
        if (node.enableCamera) camera.transformInvert(ctx)
        node.draw(ctx)
        ctx.restore()
      }
    } else {
      ctx.scale(scale, scale)
      ctx.translate(-frame.left, -frame.top)
      for (const node of nodes) node.draw(ctx)
    }
    return await withDeadline(new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob?.size ? resolve(blob) : reject(new PngError('PNG 编码失败，请降低导出倍率后重试')), 'image/png')
    }), 'PNG 编码超时，请降低导出倍率后重试')
  } catch (error) {
    if (error instanceof PngError) throw error
    throw new PngError('PNG 导出失败，请检查图片、字体和图纸尺寸后重试')
  } finally {
    canvas.width = canvas.height = 0
    for (const image of images.values()) {
      image.onload = image.onerror = null
      image.removeAttribute('src')
    }
    for (const node of nodes) node.destroy()
  }
}
