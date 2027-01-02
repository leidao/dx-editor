import { Matrix3 } from '../math/Matrix3'
import { Vector2 } from '../math/Vector2'
import type { BasicStyleType, StandStyleType } from '../style'
import { VECTOR_LIMITS, type PathLabelSpec } from '../vector/vectorSchema'

export type VisualOverflowNode = {
  readonly visible: boolean
  readonly state: string
  readonly style?: BasicStyleType & StandStyleType
  readonly hoverStyle?: BasicStyleType & StandStyleType
  readonly selectStyle?: BasicStyleType & StandStyleType
  readonly userData?: Record<string, unknown>
  readonly pathLabel?: PathLabelSpec
  getPathLabelLocalPad?(): number
  readonly scale: { readonly x: number; readonly y: number }
  readonly parent?: { readonly tag: string; readonly scale: { readonly x: number; readonly y: number }; readonly parent?: any }
  readonly children?: readonly VisualOverflowNode[]
}

export interface StyleOverflowParams {
  lineWidth?: number
  lineJoin?: CanvasLineJoin
  lineCap?: CanvasLineCap
  miterLimit?: number
  miterFactor?: number
  shadowBlur?: number
  shadowOffsetX?: number
  shadowOffsetY?: number
  maxShadowOffset?: number
  glowPad?: number
  zoom?: number
  dpr?: number
}

export function resolveMiterFactor(
  lineWidth: number,
  lineJoin: CanvasLineJoin = 'miter',
  miterLimit = 10,
  lineCap: CanvasLineCap = 'butt'
): number {
  if (!(lineWidth > 0)) return 0
  if (lineJoin === 'miter') {
    const safeLimit = Number.isFinite(miterLimit) && miterLimit > 0 ? miterLimit : 10
    return Math.max(1, safeLimit)
  }
  return lineCap === 'square' ? Math.SQRT2 : 1
}

function readStyleOverflowSplit(params: StyleOverflowParams) {
  const lw = Math.max(0, Number(params.lineWidth) || 0)
  const mf =
    typeof params.miterFactor === 'number' && Number.isFinite(params.miterFactor)
      ? Math.max(0, params.miterFactor)
      : resolveMiterFactor(lw, params.lineJoin, params.miterLimit, params.lineCap)
  const sb = Math.max(0, Number(params.shadowBlur) || 0)
  const maxOffset =
    typeof params.maxShadowOffset === 'number' && Number.isFinite(params.maxShadowOffset)
      ? Math.abs(params.maxShadowOffset)
      : Math.max(
          Math.abs(Number(params.shadowOffsetX) || 0),
          Math.abs(Number(params.shadowOffsetY) || 0)
        )
  const glow = Math.max(0, Number(params.glowPad) || 0)
  const safeZoom =
    typeof params.zoom === 'number' && Number.isFinite(params.zoom) && Math.abs(params.zoom) > 0
      ? Math.abs(params.zoom)
      : 1
  const safeDpr =
    typeof params.dpr === 'number' && Number.isFinite(params.dpr) && params.dpr > 0
      ? params.dpr
      : 1
  return { strokeGlowWorld: lw * 0.5 * mf + glow, shadowRaw: sb * 2 + maxOffset, safeZoom, safeDpr }
}

/** 计算物理位图像素外扩量：受 CTM 缩放的描边/发光乘 zoom*dpr，不受 CTM 缩放的 Canvas 2D 阴影独立按物理像素相加 */
export function computeStyleOverflowPhysicalPx(params: StyleOverflowParams): number {
  const { strokeGlowWorld, shadowRaw, safeZoom, safeDpr } = readStyleOverflowSplit(params)
  return Math.ceil(strokeGlowWorld * safeZoom * safeDpr) + Math.ceil(shadowRaw) + 2
}

/** 计算 CSS 屏幕像素视觉溢出外扩量（阴影绝不乘 zoom，按 shadowRaw / dpr 换算） */
export function computeStyleOverflowScreenPx(params: StyleOverflowParams): number {
  const { strokeGlowWorld, shadowRaw, safeZoom, safeDpr } = readStyleOverflowSplit(params)
  return Math.ceil(strokeGlowWorld * safeZoom + shadowRaw / safeDpr) + 2
}

function readNodeOverflowComponents(
  node: VisualOverflowNode,
  extraGlowPad = 0
): { strokeWorld: number; shadowRaw: number; glowWorld: number } {
  const st = node.style
  const ov = node.state === 'hoverEnter' ? node.hoverStyle : node.state === 'select' ? node.selectStyle : undefined
  const rawLw = ov?.lineWidth ?? st?.lineWidth
  const hasStroke =
    Boolean(ov?.strokeStyle ?? st?.strokeStyle) || (typeof rawLw === 'number' && rawLw > 0)
  const lw = hasStroke ? Math.max(0, Number(rawLw) || 1) : 0
  const sb = Math.max(0, Number(ov?.shadowBlur ?? st?.shadowBlur) || 0)
  const sox = Math.abs(Number(ov?.shadowOffsetX ?? st?.shadowOffsetX) || 0)
  const soy = Math.abs(Number(ov?.shadowOffsetY ?? st?.shadowOffsetY) || 0)
  const maxShadowOffset = sox > soy ? sox : soy
  const rawGlow = ov?.glow ?? st?.glow
  const glowBlur =
    rawGlow && rawGlow.color && rawGlow.blur > 0
      ? Math.min(VECTOR_LIMITS.maxGlowBlur, Math.max(0, Number(rawGlow.blur) || 0))
      : 0
  const labelLocal =
    typeof node.getPathLabelLocalPad === 'function'
      ? node.getPathLabelLocalPad()
      : node.pathLabel?.text
        ? Math.abs(Number(node.pathLabel.offset) || 0) + (Number(node.pathLabel.fontSize) || 12) * 0.9
        : 0
  const baseGlowWorld = Math.max(0, Number(node.userData?.glowPad) || 0, extraGlowPad)

  if (lw <= 0 && sb <= 0 && maxShadowOffset <= 0 && glowBlur <= 0 && baseGlowWorld <= 0 && labelLocal <= 0) {
    return { strokeWorld: 0, shadowRaw: 0, glowWorld: 0 }
  }

  let sx = Math.abs(node.scale.x)
  let sy = Math.abs(node.scale.y)
  let p = node.parent
  while (p && p.tag !== 'Scene') {
    sx *= Math.abs(p.scale.x)
    sy *= Math.abs(p.scale.y)
    p = p.parent
  }
  const maxScale = sx > sy ? sx : sy
  const effectiveLw = lw * maxScale
  const mf = resolveMiterFactor(
    effectiveLw,
    ov?.lineJoin ?? st?.lineJoin ?? 'miter',
    Number(ov?.miterLimit ?? st?.miterLimit) || 10,
    ov?.lineCap ?? st?.lineCap ?? 'butt'
  )
  const strokeWorld = effectiveLw > 0 ? effectiveLw * 0.5 * mf : 0
  const dropShadowRaw = sb > 0 || maxShadowOffset > 0 ? sb * 2 + maxShadowOffset : 0
  const shadowRaw = Math.max(dropShadowRaw, glowBlur > 0 ? glowBlur * 2 : 0)
  const glowWorld = baseGlowWorld + labelLocal * maxScale
  return { strokeWorld, shadowRaw, glowWorld }
}

function computeSingleVisualOverflowPad(
  node: VisualOverflowNode,
  shadowWorldScale: number,
  extraGlowPad = 0
): number {
  const { strokeWorld, shadowRaw, glowWorld } = readNodeOverflowComponents(node, extraGlowPad)
  return strokeWorld + shadowRaw * shadowWorldScale + glowWorld
}

export function computeVisualOverflowPad(
  node: VisualOverflowNode,
  shadowWorldScale = 1,
  extraGlowPad = 0
): number {
  let maxPad = computeSingleVisualOverflowPad(node, shadowWorldScale, extraGlowPad)
  const children = node.children
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (!child.visible) continue
      const childPad = computeVisualOverflowPad(child, shadowWorldScale, extraGlowPad)
      if (childPad > maxPad) maxPad = childPad
    }
  }
  return maxPad
}

export function computeVisualOverflowPhysicalPx(
  node: VisualOverflowNode,
  zoom = 1,
  dpr = 1,
  extraGlowPad = 0
): number {
  const safeZoom = Number.isFinite(zoom) && Math.abs(zoom) > 0 ? Math.abs(zoom) : 1
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  const { strokeWorld, shadowRaw, glowWorld } = readNodeOverflowComponents(node, extraGlowPad)
  let maxPhys = Math.ceil((strokeWorld + glowWorld) * safeZoom * safeDpr) + Math.ceil(shadowRaw) + 2
  const children = node.children
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (!child.visible) continue
      const childPhys = computeVisualOverflowPhysicalPx(child, safeZoom, safeDpr, extraGlowPad)
      if (childPhys > maxPhys) maxPhys = childPhys
    }
  }
  return maxPhys
}

export function computeVisualOverflowScreenPx(
  node: VisualOverflowNode,
  zoom = 1,
  extraGlowPad = 0,
  dpr = 1
): number {
  const safeZoom = Number.isFinite(zoom) && Math.abs(zoom) > 0 ? Math.abs(zoom) : 1
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  const { strokeWorld, shadowRaw, glowWorld } = readNodeOverflowComponents(node, extraGlowPad)
  let maxCss = Math.ceil((strokeWorld + glowWorld) * safeZoom + shadowRaw / safeDpr) + 2
  const children = node.children
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (!child.visible) continue
      const childCss = computeVisualOverflowScreenPx(child, safeZoom, extraGlowPad, safeDpr)
      if (childCss > maxCss) maxCss = childCss
    }
  }
  return maxCss
}

/** 根据矩阵绘制路径 */
export function crtPathByMatrix(
  ctx: CanvasRenderingContext2D,
  vertices: number[],
  matrix: Matrix3 = new Matrix3(),
  closePath = false
) {
  const p0 = new Vector2(vertices[0], vertices[1]).applyMatrix3(matrix)
  ctx.moveTo(p0.x, p0.y)
  for (let i = 2, len = vertices.length; i < len; i += 2) {
    const pn = new Vector2(vertices[i], vertices[i + 1]).applyMatrix3(matrix)
    ctx.lineTo(pn.x, pn.y)
  }
  if (closePath) ctx.closePath()
}

/* 创建路径 */
export function crtPath(ctx: CanvasRenderingContext2D, vertices: number[], closePath = false) {
  ctx.moveTo(vertices[0], vertices[1])
  for (let i = 2, len = vertices.length; i < len; i += 2) {
    ctx.lineTo(vertices[i], vertices[i + 1])
  }
  if (closePath) ctx.closePath()
}

export function ImagePromise(image: HTMLImageElement) {
  return new Promise<HTMLImageElement>(resolve => {
    image.onload = () => resolve(image)
  })
}

export function ImagePromises(images: HTMLImageElement[]) {
  return images.map(image => ImagePromise(image))
}

export const getClosestTimesVal = (value: number, segment: number) => {
  const n = Math.floor(value / segment)
  const left = segment * n
  const right = segment * (n + 1)
  return value - left <= right - value ? left : right
}

export const nearestPixelVal = (n: number) => {
  const left = Math.floor(n)
  const right = Math.ceil(n)
  return (n - left < right - n ? left : right) + 0.5
}

export const distancePointToLineSegment = (point: Vector2, p1: Vector2, p2: Vector2): number => {
  const { x: x1, y: y1 } = p1
  const { x: x2, y: y2 } = p2
  const { x, y } = point
  const A = x - x1, B = y - y1, C = x2 - x1, D = y2 - y1
  const lenSq = C * C + D * D
  const param = lenSq !== 0 ? (A * C + B * D) / lenSq : -1
  let xx: number, yy: number
  if (param < 0) {
    xx = x1; yy = y1
  } else if (param > 1) {
    xx = x2; yy = y2
  } else {
    xx = x1 + param * C; yy = y1 + param * D
  }
  const dx = x - xx
  const dy = y - yy
  return Math.sqrt(dx * dx + dy * dy)
}

export function isLeft(p0: [number, number], p1: [number, number], p2: [number, number]): number {
  return (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1])
}

const _editOuterRegistry = new Map<string, string>()
const _editInnerRegistry = new Map<string, string>()

function resolveClassTagKey(ctor: unknown): string {
  if (typeof ctor !== 'function') return ''
  const proto = (ctor as { prototype?: object }).prototype
  if (proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, 'tag')
    if (typeof desc?.get === 'function') {
      try {
        return String(desc.get.call(proto))
      } catch {
        /* ignore */
      }
    }
  }
  return ctor.name || ''
}

export function registerEditToolName(kind: 'outer' | 'inner', ctor: unknown, toolName: string): void {
  const key = resolveClassTagKey(ctor)
  if (!key) return
  if (kind === 'outer') _editOuterRegistry.set(key, toolName)
  else _editInnerRegistry.set(key, toolName)
}

export function resolveEditToolName(
  kind: 'outer' | 'inner',
  instance: { readonly tag: string },
  stopProto: object
): string {
  const registry = kind === 'outer' ? _editOuterRegistry : _editInnerRegistry
  const direct = registry.get(instance.tag)
  if (direct !== undefined) return direct
  for (let proto = Object.getPrototypeOf(instance); proto && proto !== stopProto; proto = Object.getPrototypeOf(proto)) {
    const key = resolveClassTagKey(proto.constructor)
    const hit = key ? registry.get(key) : undefined
    if (hit !== undefined) return hit
  }
  return 'EditTool'
}
