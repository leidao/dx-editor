import { Matrix3 } from '../math/Matrix3'
import { Vector2 } from '../math/Vector2'

export class Camera {
  private _position: Vector2
  private _zoom: number
  private readonly _pvMatrix = new Matrix3()
  private _pvDirty = true

  private readonly _onPositionChange = () => {
    this._pvDirty = true
  }

  constructor(x = 0, y = 0, zoom = 1) {
    this._position = new Vector2(x, y).bindChange(this._onPositionChange)
    this._zoom = zoom
  }

  get position(): Vector2 {
    return this._position
  }
  set position(v: Vector2) {
    if (this._position !== v) {
      this._position.unbindChange(this._onPositionChange)
      this._position = v
      v?.bindChange?.(this._onPositionChange)
      this._pvDirty = true
    }
  }

  get zoom(): number {
    return this._zoom
  }
  set zoom(v: number) {
    if (this._zoom !== v && !(Number.isNaN(this._zoom) && Number.isNaN(v))) {
      this._zoom = v
      this._pvDirty = true
    }
  }

  /** 内部只读视图投影矩阵缓存（0 分配） */
  get pvMatrixRef(): Matrix3 {
    if (this._pvDirty) {
      const { x, y } = this._position
      const zoom = this._zoom
      this._pvMatrix.set(zoom, 0, -x, 0, zoom, -y, 0, 0, 1)
      this._pvDirty = false
    }
    return this._pvMatrix
  }

  /* 视图投影矩阵（对外返回安全克隆防篡改） */
  get pvMatrix(): Matrix3 {
    return this.pvMatrixRef.clone()
  }

  /* 使用视图投影矩阵变换物体 */
  transformInvert(ctx: CanvasRenderingContext2D) {
    const {
      _position: { x, y },
      _zoom: zoom
    } = this
    ctx.translate(-x, -y)
    ctx.scale(zoom, zoom)
  }
}
