import { Matrix3 } from '../math/Matrix3'
import { Vector2 } from '../math/Vector2'
import type { BasicStyleType, StandStyleType } from '../style'

type VisualOverflowNode = {
  readonly visible: boolean
  readonly state: string
  readonly style?: BasicStyleType & StandStyleType
  readonly hoverStyle?: BasicStyleType & StandStyleType
  readonly selectStyle?: BasicStyleType & StandStyleType
  readonly scale: { readonly x: number; readonly y: number }
  readonly parent?: { readonly tag: string; readonly scale: { readonly x: number; readonly y: number }; readonly parent?: any }
  readonly children?: readonly VisualOverflowNode[]
}

function computeSingleVisualOverflowPad(node: VisualOverflowNode, shadowWorldScale: number): number {
  const st = node.style
  const ov = node.state === 'hoverEnter' ? node.hoverStyle : node.state === 'select' ? node.selectStyle : undefined
  const lw = Number(ov?.lineWidth ?? st?.lineWidth) || 0
  const sb = Number(ov?.shadowBlur ?? st?.shadowBlur) || 0
  const sox = Math.abs(Number(ov?.shadowOffsetX ?? st?.shadowOffsetX) || 0)
  const soy = Math.abs(Number(ov?.shadowOffsetY ?? st?.shadowOffsetY) || 0)
  if (lw <= 0 && sb <= 0 && sox <= 0 && soy <= 0) return 0

  let sx = Math.abs(node.scale.x)
  let sy = Math.abs(node.scale.y)
  let p = node.parent
  while (p && p.tag !== 'Scene') {
    sx *= Math.abs(p.scale.x)
    sy *= Math.abs(p.scale.y)
    p = p.parent
  }
  const maxScale = sx > sy ? sx : sy
  const strokePad = lw > 0 ? lw * 0.5 * maxScale : 0
  const shadowPad = (sb > 0 || sox > 0 || soy > 0 ? sb + (sox > soy ? sox : soy) : 0) * shadowWorldScale
  return strokePad + shadowPad
}

export function computeVisualOverflowPad(node: VisualOverflowNode, shadowWorldScale: number): number {
  let maxPad = computeSingleVisualOverflowPad(node, shadowWorldScale)
  const children = node.children
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]
      if (!child.visible) continue
      const childPad = computeVisualOverflowPad(child, shadowWorldScale)
      if (childPad > maxPad) maxPad = childPad
    }
  }
  return maxPad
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
