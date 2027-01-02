import { Ellipse, getSymbolPorts, Img, Rect, Vector2, type Object2D } from '@dx/canvas'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import { isVisibleInTree } from '../visibility'

type Shape = Rect | Ellipse | Img
type AxisSign = -1 | 0 | 1

const minimum = (size: number) => Math.min(1, Math.abs(size))

/** A legacy edge smaller than one unit may stay that size but cannot shrink. */
export function aspectScale(width: number, height: number, requested: number) {
  if (!width || !height) return 1
  return Math.max(minimum(width) / Math.abs(width), minimum(height) / Math.abs(height), requested)
}

function dimensions(shape: Shape) {
  return shape instanceof Img ? shape.size.clone() : new Vector2(shape.width, shape.height)
}

export function canResize(node: Object2D, root?: Object2D | null): node is Shape {
  if (!(node instanceof Img || node instanceof Rect || node instanceof Ellipse)) return false
  if (node.userData.junction) return false
  if (!isVisibleInTree(node, root)) return false
  for (let cur: Object2D | undefined = node; cur && cur !== root; cur = cur.parent) {
    if (cur.locked || !cur.hittable) return false
  }
  const { x, y } = dimensions(node)
  return node.editable && x !== 0 && y !== 0
}

/** Local top-left, top-right, bottom-right and bottom-left in world space. */
export function shapeCorners(shape: Shape) {
  const { x: w, y: h } = dimensions(shape)
  const x = shape instanceof Ellipse ? -w / 2 : 0
  const y = shape instanceof Ellipse ? -h / 2 : 0
  const matrix = shape instanceof Img ? shape.moMatrix : shape.worldMatrix
  return [
    new Vector2(x, y), new Vector2(x + w, y),
    new Vector2(x + w, y + h), new Vector2(x, y + h)
  ].map(point => point.applyMatrix3(matrix))
}

/**
 * 0..3: 左上、右上、右下、左下 4 个角柄；
 * 4..7: 上、右、下、左 4 个边中点单轴手柄。
 */
function handleAxes(handle: number): { xAxis: AxisSign; yAxis: AxisSign } {
  switch (handle) {
    case 0: return { xAxis: -1, yAxis: -1 }
    case 1: return { xAxis: 1, yAxis: -1 }
    case 2: return { xAxis: 1, yAxis: 1 }
    case 3: return { xAxis: -1, yAxis: 1 }
    case 4: return { xAxis: 0, yAxis: -1 }
    case 5: return { xAxis: 1, yAxis: 0 }
    case 6: return { xAxis: 0, yAxis: 1 }
    case 7: return { xAxis: -1, yAxis: 0 }
    default: return {
      xAxis: handle === 1 || handle === 2 ? 1 : -1,
      yAxis: handle >= 2 ? 1 : -1
    }
  }
}

/** Each update is relative to the original local axes, never the previous frame. */
export class ResizeGesture {
  private readonly position: Vector2
  private readonly size: Vector2
  private readonly start: Vector2
  private readonly inverse
  private readonly axes
  private readonly xAxis: AxisSign
  private readonly yAxis: AxisSign
  private readonly hadPortSize: boolean
  private readonly initialPortSize?: [number, number]
  changed = false

  constructor(readonly shape: Shape, handle: number, pointer: Vector2) {
    this.position = shape.position.clone()
    this.size = dimensions(shape)
    this.inverse = shape.worldMatrix.clone().invert()
    this.axes = shape.matrix.elements
    this.start = pointer.clone().applyMatrix3(this.inverse)
    const { xAxis, yAxis } = handleAxes(handle)
    this.xAxis = xAxis
    this.yAxis = yAxis
    this.hadPortSize = shape instanceof Img && Object.prototype.hasOwnProperty.call(shape.userData, 'portSize')
    this.initialPortSize = shape instanceof Img && shape.userData.portSize !== undefined
      ? structuredClone(shape.userData.portSize)
      : undefined
  }

  getHandleAxes(): { xAxis: AxisSign; yAxis: AxisSign } {
    return { xAxis: this.xAxis, yAxis: this.yAxis }
  }

  computeDimensions(pointer: Vector2, keepAspect: boolean, step: number): [number, number] | null {
    const delta = pointer.clone().applyMatrix3(this.inverse).sub(this.start)
    const { x: w, y: h } = this.size
    const snap = (amount: number) => {
      if (!(step > 0)) return amount
      const rounded = Math.round(amount / step) * step
      return rounded === 0 ? 0 : rounded
    }
    const dw = this.xAxis === 0 ? 0 : snap(this.xAxis > 0 ? delta.x : -delta.x)
    const dh = this.yAxis === 0 ? 0 : snap(this.yAxis > 0 ? delta.y : -delta.y)
    const clampMax = (val: number) => Math.sign(val) * Math.min(MAX_DRAWING_NUMBER, Math.abs(val))
    const limit = (size: number, change: number) =>
      clampMax(Math.sign(size) * Math.max(minimum(size), (size + change) * Math.sign(size)))
    let width = this.xAxis === 0 ? w : limit(w, dw)
    let height = this.yAxis === 0 ? h : limit(h, dh)
    if (keepAspect) {
      const dominant = this.yAxis === 0
        ? dw / w
        : this.xAxis === 0
          ? dh / h
          : Math.abs(dw / w) >= Math.abs(dh / h) ? dw / w : dh / h
      const maxRatio = Math.min(
        Math.abs(w) > 0 ? MAX_DRAWING_NUMBER / Math.abs(w) : Infinity,
        Math.abs(h) > 0 ? MAX_DRAWING_NUMBER / Math.abs(h) : Infinity
      )
      const ratio = Math.min(maxRatio, aspectScale(w, h, 1 + dominant))
      width = w * ratio
      height = h * ratio
    }
    if (![width, height].every(Number.isFinite)) return null
    return [width, height]
  }

  /** 计算纯数据补丁字段（供 EditorView.transact + SceneSync 单一真源缩放消费） */
  computePatch(pointer: Vector2, keepAspect: boolean, step: number): Record<string, unknown> | null {
    const nextSize = this.computeDimensions(pointer, keepAspect, step)
    if (!nextSize) return null
    const [width, height] = nextSize
    const { shape, size, position } = this
    const current = dimensions(shape)
    if (width === current.x && height === current.y) return null
    const dx = width - size.x
    const dy = height - size.y
    this.changed = dx !== 0 || dy !== 0
    const centered = shape instanceof Ellipse
    const factorX = centered ? this.xAxis * 0.5 : (this.xAxis - 1) * 0.5
    const factorY = centered ? this.yAxis * 0.5 : (this.yAxis - 1) * 0.5
    const shiftX = dx * factorX
    const shiftY = dy * factorY
    const [a, b, , c, d] = this.axes
    const nextPos: [number, number] = [position.x + a * shiftX + c * shiftY, position.y + b * shiftX + d * shiftY]
    if (shape instanceof Img) {
      const patch: Record<string, unknown> = { position: nextPos, size: [width, height] }
      if (this.changed) {
        if (getSymbolPorts(shape).length && !this.hadPortSize && size.x > 0 && size.y > 0) {
          patch.userData = { ...shape.userData, portSize: [size.x, size.y] }
        }
      } else if (!this.hadPortSize && Object.prototype.hasOwnProperty.call(shape.userData, 'portSize')) {
        const nextUd = { ...shape.userData }
        delete nextUd.portSize
        patch.userData = nextUd
      }
      return patch
    }
    return { position: nextPos, width, height }
  }

  apply(pointer: Vector2, keepAspect: boolean, step: number) {
    const nextSize = this.computeDimensions(pointer, keepAspect, step)
    if (!nextSize) return
    this.write(nextSize[0], nextSize[1])
  }

  restore() {
    if (this.changed) this.write(this.size.x, this.size.y)
    this.restorePortSize()
  }

  private restorePortSize() {
    const { shape } = this
    if (!(shape instanceof Img)) return
    if (!this.hadPortSize) {
      delete shape.userData.portSize
    } else {
      shape.userData.portSize = this.initialPortSize !== undefined
        ? structuredClone(this.initialPortSize)
        : undefined
    }
  }

  private write(width: number, height: number) {
    const { shape, size, position } = this
    const current = dimensions(shape)
    if (width === current.x && height === current.y) return
    const dx = width - size.x
    const dy = height - size.y
    this.changed = dx !== 0 || dy !== 0
    const centered = shape instanceof Ellipse
    const factorX = centered ? this.xAxis * 0.5 : (this.xAxis - 1) * 0.5
    const factorY = centered ? this.yAxis * 0.5 : (this.yAxis - 1) * 0.5
    const shiftX = dx * factorX
    const shiftY = dy * factorY
    const [a, b, , c, d] = this.axes
    shape.position.set(position.x + a * shiftX + c * shiftY, position.y + b * shiftX + d * shiftY)
    if (shape instanceof Img) {
      if (this.changed) {
        if (getSymbolPorts(shape).length && !shape.userData.portSize && size.x > 0 && size.y > 0) {
          shape.userData.portSize = [size.x, size.y]
        }
      } else {
        this.restorePortSize()
      }
      shape.size.set(width, height)
    } else {
      shape.width = width
      shape.height = height
    }
  }
}
