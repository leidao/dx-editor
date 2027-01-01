import { Bounds, generateUUID, type Vector2 } from '../math'
import { StandStyle, type StandStyleType } from '../style'
import { type IObject, Object2D, type Object2DType } from './Object2D'
import { isUnsafeOptionKey } from './types'

export type EllipseType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  width?: number
  height?: number
  innerRadius?: number
  startAngle?: number
  endAngle?: number
  offset?: [number, number]
}

export class Ellipse extends Object2D {
  name = '椭圆'
  private _width = 0
  private _height = 0
  private _innerRadius = 0
  private _startAngle = 0
  private _endAngle = 360
  override _style: StandStyle = new StandStyle()
  override style: StandStyleType = {}

  public override get tag() { return 'Ellipse' }

  constructor(attr: EllipseType = {}) {
    super()
    this._bindStyle()
    this.setOption(attr)
  }

  get width(): number { return this._width }
  set width(val: number) {
    if (this._width !== val && !(Number.isNaN(this._width) && Number.isNaN(val))) {
      this._width = val
      this.markBoundsDirty()
    }
  }

  get height(): number { return this._height }
  set height(val: number) {
    if (this._height !== val && !(Number.isNaN(this._height) && Number.isNaN(val))) {
      this._height = val
      this.markBoundsDirty()
    }
  }

  get innerRadius(): number { return this._innerRadius }
  set innerRadius(val: number) {
    if (this._innerRadius !== val) {
      this._innerRadius = val
      this.markBoundsDirty()
    }
  }

  get startAngle(): number { return this._startAngle }
  set startAngle(val: number) {
    if (this._startAngle !== val) {
      this._startAngle = val
      this.markBoundsDirty()
    }
  }

  get endAngle(): number { return this._endAngle }
  set endAngle(val: number) {
    if (this._endAngle !== val) {
      this._endAngle = val
      this.markBoundsDirty()
    }
  }

  override setOption(attr: EllipseType) {
    this._bindStyle()
    const target = this as unknown as Record<string, unknown>
    for (const [key, val] of Object.entries(attr)) {
      if (isUnsafeOptionKey(key)) continue
      switch (key) {
        case 'position':
        case 'scale':
          this[key].fromArray(val)
          break
        case 'style':
          this.style = val ?? {}
          this._style.syncFrom(this.style)
          break
        case 'offset':
          // 宽容忽略历史废弃死属性 offset
          break
        default:
          target[key] = val
      }
    }
  }

  drawGeometry(ctx: CanvasRenderingContext2D) {
    const width = this._width
    const height = this._height
    const startAngle = this._startAngle
    const endAngle = this._endAngle
    const _style = this.applyStyle(ctx)

    ctx.beginPath()
    const a = width / 2
    const b = height / 2
    const startRad = startAngle * (Math.PI / 180)
    const endRad = endAngle * (Math.PI / 180)

    if (Math.abs(endAngle - startAngle) < 360) ctx.moveTo(0, 0)
    ctx.ellipse(0, 0, Math.abs(a), Math.abs(b), 0, startRad, endRad)
    ctx.closePath()

    for (const method of _style.drawOrder) {
      if (_style[`${method}Style`]) ctx[method]()
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    const hw = Math.abs(this._width) / 2
    const hh = Math.abs(this._height) / 2
    out.min.set(-hw, -hh)
    out.max.set(hw, hh)
    return out
  }

  isPointInGraph(point: Vector2) {
    const width = this._width
    const height = this._height
    if (!this.isPointInBounds(point) || !width || !height) return false
    if (Math.abs(this._endAngle - this._startAngle) < 360) return this
    const e = this.anchorWorldMatrixRef.elements
    const a = e[0], b = e[1], c = e[3], d = e[4], tx = e[6], ty = e[7]
    const det = a * d - b * c
    let lx = 0
    let ly = 0
    if (det !== 0) {
      const invDet = 1 / det
      const dx = point.x - tx
      const dy = point.y - ty
      lx = (d * dx - c * dy) * invDet
      ly = (-b * dx + a * dy) * invDet
    }
    const x = lx / (width / 2)
    const y = ly / (height / 2)
    return x * x + y * y <= 1 ? this : false
  }

  override toJSON() {
    const object = super.toJSON()
    object.width = this._width
    object.height = this._height
    object.innerRadius = this._innerRadius
    object.startAngle = this._startAngle
    object.endAngle = this._endAngle
    return object
  }

  clone(): Ellipse {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Ellipse.one(data)
  }

  static one(data: IObject): Ellipse {
    return new Ellipse(data)
  }
}
