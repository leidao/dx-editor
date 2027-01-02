import { Bounds, generateUUID, type Vector2 } from '../math'
import { StandStyle, type StandStyleType } from '../style'
import { drawTable } from './drawingTable'
import { type IObject, Object2D, type Object2DType } from './Object2D'

export type RectType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  width?: number
  height?: number
  pickingBuffer?: number
}

export class Rect extends Object2D {
  name = '矩形'
  private _width = 0
  private _height = 0
  override _style: StandStyle = new StandStyle()
  override style: StandStyleType = {}

  public override get tag() { return 'Rect' }

  constructor(attr: RectType = {}) {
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

  /** 设置宽高并刷新包围盒 */
  setRect(width: number, height: number) {
    this.width = width
    this.height = height
    this.computeBoundsBox()
  }

  drawGeometry(ctx: CanvasRenderingContext2D) {
    const width = this._width
    const height = this._height
    const _style = this.applyStyle(ctx)
    ctx.beginPath()
    for (const method of _style.drawOrder) {
      if (_style[`${method}Style`]) {
        ctx[`${method}Rect`](0, 0, width, height)
      }
    }
    if (width && height && this.userData.table) {
      const sc = this.getScene()
      const screenScale =
        sc && this.isEnableCamera ? Math.abs(this.worldScale.y * sc.camera.zoom) : 1
      drawTable(
        ctx,
        this.userData.table,
        width,
        height,
        !!_style.strokeStyle,
        sc?.themePalette,
        sc?.renderPassState.lod ?? 0,
        screenScale
      )
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    const w = this._width
    const h = this._height
    out.min.set(Math.min(0, w), Math.min(0, h))
    out.max.set(Math.max(0, w), Math.max(0, h))
    return out
  }

  /** 点位是否在图形中（零分配标量逆变换） */
  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false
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
    const w = this._width
    const h = this._height
    return lx >= Math.min(0, w) && lx <= Math.max(0, w) &&
      ly >= Math.min(0, h) && ly <= Math.max(0, h) ? this : false
  }

  override toJSON() {
    const object = super.toJSON()
    object.width = this._width
    object.height = this._height
    return object
  }

  clone(): Rect {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Rect.one(data)
  }

  static one(data: IObject): Rect {
    return new Rect(data)
  }
}
