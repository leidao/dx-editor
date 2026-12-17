import { Ellipse, Img, Rect, Vector2, type Object2D } from '@/dxCanvas'

type Shape = Rect | Ellipse | Img

const minimum = (size: number) => Math.min(1, Math.abs(size))

/** A legacy edge smaller than one unit may stay that size but cannot shrink. */
export function aspectScale(width: number, height: number, requested: number) {
  if (!width || !height) return 1
  return Math.max(minimum(width) / Math.abs(width), minimum(height) / Math.abs(height), requested)
}

function dimensions(shape: Shape) {
  return shape instanceof Img ? shape.size.clone() : new Vector2(shape.width, shape.height)
}

export function canResize(node: Object2D): node is Shape {
  if (!(node instanceof Img || node instanceof Rect || node instanceof Ellipse)) return false
  if (node.userData.junction) return false
  const { x, y } = dimensions(node)
  return node.editable && !node.locked && node.visible && x !== 0 && y !== 0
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

/** Each update is relative to the original local axes, never the previous frame. */
export class ResizeGesture {
  private readonly position: Vector2
  private readonly size: Vector2
  private readonly start: Vector2
  private readonly inverse
  private readonly axes
  private readonly right: boolean
  private readonly bottom: boolean
  changed = false

  constructor(readonly shape: Shape, corner: number, pointer: Vector2) {
    this.position = shape.position.clone()
    this.size = dimensions(shape)
    this.inverse = shape.worldMatrix.clone().invert()
    this.axes = shape.matrix.elements
    this.start = pointer.clone().applyMatrix3(this.inverse)
    this.right = corner === 1 || corner === 2
    this.bottom = corner >= 2
  }

  apply(pointer: Vector2, keepAspect: boolean, step: number) {
    const delta = pointer.clone().applyMatrix3(this.inverse).sub(this.start)
    const { x: w, y: h } = this.size
    const snap = (amount: number) => Math.round(amount / step) * step
    const dw = snap(this.right ? delta.x : -delta.x)
    const dh = snap(this.bottom ? delta.y : -delta.y)
    const limit = (size: number, change: number) =>
      Math.sign(size) * Math.max(minimum(size), (size + change) * Math.sign(size))
    let width = limit(w, dw)
    let height = limit(h, dh)
    if (keepAspect) {
      const dominant = Math.abs(dw / w) >= Math.abs(dh / h) ? dw / w : dh / h
      const ratio = aspectScale(w, h, 1 + dominant)
      width = w * ratio
      height = h * ratio
    }
    if (![width, height].every(Number.isFinite)) return
    this.write(width, height)
  }

  restore() {
    if (this.changed) this.write(this.size.x, this.size.y)
  }

  private write(width: number, height: number) {
    const { shape, size, position } = this
    const current = dimensions(shape)
    if (width === current.x && height === current.y) return
    const dx = width - size.x
    const dy = height - size.y
    this.changed = dx !== 0 || dy !== 0
    const centered = shape instanceof Ellipse
    const shiftX = dx * ((this.right ? 0 : -1) + (centered ? 0.5 : 0))
    const shiftY = dy * ((this.bottom ? 0 : -1) + (centered ? 0.5 : 0))
    const [a, b, , c, d] = this.axes
    shape.position.set(position.x + a * shiftX + c * shiftY, position.y + b * shiftX + d * shiftY)
    if (shape instanceof Img) shape.size.set(width, height)
    else { shape.width = width; shape.height = height }
    shape.computeBoundsBox(true)
  }
}
