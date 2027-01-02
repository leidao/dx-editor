import { Bounds, generateUUID, type Matrix3, Vector2 } from '../math'
import { type StandStyleType, TextStyle, type TextStyleType } from '../style'
import { Creator } from '../utils/Creator'
import { applyCanvasClipSpec } from '../vector/pathLabelLayout'
import type { ClipSpec } from '../vector/vectorSchema'
import { Group } from './Group'
import type { IObject, Object2D, Object2DType } from './Object2D'
import { DIRTY_BOUNDS, DIRTY_CHILD_BOUNDS, DIRTY_LOCAL_MATRIX, DIRTY_WORLD_MATRIX, type IParentNode } from './types'

function includeRect(bounds: Bounds, matrix: Matrix3, x: number, y: number, w: number, h: number) {
  bounds.expand(
    new Vector2(x, y).applyMatrix3(matrix),
    new Vector2(x + w, y).applyMatrix3(matrix),
    new Vector2(x, y + h).applyMatrix3(matrix),
    new Vector2(x + w, y + h).applyMatrix3(matrix)
  )
}

/** Measure in the parent's axes, even beneath rotated, non-uniform scales. */
export function boundsInParent(node: Object2D): Bounds {
  const frame = new Bounds()
  if (node.bounds.minX <= node.bounds.maxX) {
    node.expandTransformedContentBounds(frame, node.localMatrixRef)
  }
  return frame
}

export type BoxType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  padding?: [number, number]
  cornerRadius?: number
  clipShape?: ClipSpec
  pickingBuffer?: number
}

export class Box extends Group {
  override name = '矩形'
  private readonly _localBounds = new Bounds()
  private _padding: [number, number] = [0, 0]
  private _cornerRadius = 0
  override _style: TextStyle = new TextStyle()
  override style: TextStyleType = {}

  public override get tag() { return 'Box' }

  constructor(attr: BoxType = {}) {
    super()
    this._bindStyle()
    this.setOption(attr)
  }

  get padding(): [number, number] {
    return this._padding
  }
  set padding(val: [number, number]) {
    const next: [number, number] = Array.isArray(val) ? [Number(val[0]) || 0, Number(val[1]) || 0] : [0, 0]
    if (this._padding[0] !== next[0] || this._padding[1] !== next[1]) {
      this._padding = next
      this.markBoundsDirty()
    } else {
      this._padding = next
    }
  }

  get cornerRadius(): number {
    return this._cornerRadius
  }
  set cornerRadius(val: number) {
    if (this._cornerRadius !== val) {
      this._cornerRadius = val
      this.markBoundsDirty()
    }
  }

  get localBounds(): Bounds {
    const p = this.parent as IParentNode | undefined
    const parentMoved = p && p.tag !== 'Scene' && this._parentWorldVersion !== p._worldVersion
    if (
      parentMoved ||
      (this._dirtyFlags & (DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS | DIRTY_LOCAL_MATRIX | DIRTY_WORLD_MATRIX)) !== 0
    ) {
      this._refreshBoundsOnly()
    }
    return this._localBounds
  }

  private get radius() {
    const frame = this.localBounds
    return Math.max(0, Math.min(this._cornerRadius, frame.width / 2, frame.height / 2))
  }

  override drawGeometry(ctx: CanvasRenderingContext2D) {
    const frame = this.localBounds
    const { minX: x, minY: y, width, height } = frame
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    const { children, radius: cornerRadius, clipShape } = this
    if (clipShape) ctx.save()
    try {
      if (clipShape) applyCanvasClipSpec(ctx, clipShape)
      const _style = this.applyStyle(ctx)
      ctx.beginPath()
      ctx.moveTo(x + cornerRadius, y)
      ctx.lineTo(x + width - cornerRadius, y)
      ctx.arcTo(x + width, y, x + width, y + cornerRadius, cornerRadius)
      ctx.lineTo(x + width, y + height - cornerRadius)
      ctx.arcTo(x + width, y + height, x + width - cornerRadius, y + height, cornerRadius)
      ctx.lineTo(x + cornerRadius, y + height)
      ctx.arcTo(x, y + height, x, y + height - cornerRadius, cornerRadius)
      ctx.lineTo(x, y + cornerRadius)
      ctx.arcTo(x, y, x + cornerRadius, y, cornerRadius)
      ctx.closePath()
      for (const method of _style.drawOrder) {
        if (_style.hasPaint(method)) ctx[method]()
      }
      for (const obj of children) {
        obj.draw(ctx)
      }
    } finally {
      if (clipShape) ctx.restore()
    }
  }

  protected override mergeChildBounds() {
    const bounds = this._bounds
    const local = this._localBounds
    const [w, h] = this._padding
    const matrix = this.anchorWorldMatrixRef
    const [a, b, , c, d] = matrix.elements
    local.clear()
    if (!b && !c && a && d) {
      super.mergeChildBounds()
      if (bounds.minX > bounds.maxX) return
      bounds.min.x -= w / 2
      bounds.min.y -= h / 2
      bounds.max.x += w / 2
      bounds.max.y += h / 2
      const inverse = matrix.clone().invert()
      local.expand(bounds.min.clone().applyMatrix3(inverse), bounds.max.clone().applyMatrix3(inverse))
      return
    }

    for (let i = 0; i < this.children.length; i++) {
      const child = this.children[i]
      if (child.bounds.minX > child.bounds.maxX) continue
      child.expandTransformedContentBounds(local, child.localMatrixRef)
    }
    bounds.clear()
    if (local.minX > local.maxX) return
    const dx = w / (2 * (Math.hypot(a, b) || 1))
    const dy = h / (2 * (Math.hypot(c, d) || 1))
    local.min.x -= dx
    local.min.y -= dy
    local.max.x += dx
    local.max.y += dy
    includeRect(bounds, matrix, local.minX, local.minY, local.width, local.height)
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    out.clear()
    out.include(this.localBounds)
    return out
  }

  override expandTransformedContentBounds(target: Bounds, matrix: Matrix3): void {
    const frame = this.localBounds
    if (frame.minX > frame.maxX || frame.minY > frame.maxY) return
    includeRect(target, matrix, frame.minX, frame.minY, frame.width, frame.height)
  }

  override isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point) || !this.isWorldPointInClip(point)) return false
    const e = this.anchorWorldMatrixRef.elements
    const a = e[0], b = e[1], c = e[3], d = e[4], tx = e[6], ty = e[7]
    const det = a * d - b * c
    if (!det) return false
    const invDet = 1 / det
    const dx0 = point.x - tx
    const dy0 = point.y - ty
    const lx = (d * dx0 - c * dy0) * invDet
    const ly = (-b * dx0 + a * dy0) * invDet
    const frame = this.localBounds
    if (lx < frame.minX || lx > frame.maxX || ly < frame.minY || ly > frame.maxY) return false
    const r = this.radius
    if (r === 0) return this
    const dx = Math.max(Math.abs(lx - frame.x) - frame.width / 2 + r, 0)
    const dy = Math.max(Math.abs(ly - frame.y) - frame.height / 2 + r, 0)
    return dx * dx + dy * dy <= r * r ? this : false
  }

  protected override groupData() {
    const object = super.groupData()
    object.padding = [...this._padding]
    object.cornerRadius = this._cornerRadius
    return object
  }

  override clone(): Box {
    const box = new Box({ ...this.groupData(), uuid: generateUUID() })
    return box.add(...this.children.map(item => item.clone()))
  }

  static override one(data: IObject): Box {
    const box = new Box(data)
    box.children = []
    box.add(...data.children.map((item: IObject) => (Creator.get(item.tag) as unknown as typeof Group).one(item)))
    return box
  }
}
