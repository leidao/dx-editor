import { ImgEvent } from '../event'
import { Bounds, generateUUID } from '../math'
import { Matrix3 } from '../math/Matrix3'
import { Vector2 } from '../math/Vector2'
import { BasicStyle, type BasicStyleType } from '../style/BasicStyle'
import { cloneJsonObject, type IObject, Object2D, type Object2DType } from './Object2D'
import { DIRTY_BOUNDS, DIRTY_WORLD_MATRIX } from './types'

export type ImgType = Object2DType & {
  image?: CanvasImageSource
  offset?: [number, number]
  size?: [number, number]
  view?: View | undefined
  src?: string
}

export type View = {
  x: number
  y: number
  width: number
  height: number
}

function setImageElementSrc(imgEl: unknown, value: string): void {
  if (!(imgEl instanceof Image)) return
  if (!value) {
    imgEl.removeAttribute?.('src')
    if (imgEl.src) imgEl.src = ''
  } else {
    imgEl.src = value
  }
}

export class Img extends Object2D {
  private image: HTMLImageElement = new Image()
  private _designSrc = ''
  private _offset: Vector2 = new Vector2()
  private _size: Vector2 = new Vector2(300, 150)
  private _view: View | undefined
  private readonly _contentWorldMatrix = new Matrix3()
  private _contentAnchorVersion = -1
  private _contentOffsetX = NaN
  private _contentOffsetY = NaN
  public override _style: BasicStyle = new BasicStyle()
  name = '图像'

  private readonly _onOffsetChange = () => {
    this._dirtyFlags |= DIRTY_WORLD_MATRIX | DIRTY_BOUNDS
    this._notifySpatialDirty()
    this._propagateBoundsDirtyUp()
  }
  private readonly _onSizeChange = () => {
    this.markBoundsDirty()
  }

  public override get tag() { return 'Img' }

  constructor(attr: ImgType = {}) {
    super()
    this._offset.bindChange(this._onOffsetChange)
    this._size.bindChange(this._onSizeChange)
    this._bindStyle()
    this.setOption(attr)
    this.image.onload = event => {
      const scene = this.getScene()
      if (scene) scene.render()
      this.dispatchEvent(ImgEvent.LOAD, new ImgEvent('load', event))
    }
  }

  get offset(): Vector2 { return this._offset }
  set offset(val: Vector2) {
    if (this._offset !== val) {
      this._offset.bindChange(undefined)
      this._offset = val
      val?.bindChange?.(this._onOffsetChange)
      this._onOffsetChange()
    }
  }

  get size(): Vector2 { return this._size }
  set size(val: Vector2) {
    if (this._size !== val) {
      this._size.bindChange(undefined)
      this._size = val
      val?.bindChange?.(this._onSizeChange)
      this.markBoundsDirty()
    }
  }

  get view(): View | undefined { return this._view }
  set view(val: View | undefined) {
    this._view = val
  }

  get loaded() { return this.image.complete && this.image.naturalWidth > 0 }

  /** 单一受控设计源 URL 真源 */
  get src(): string {
    if (this._designSrc) return this._designSrc
    return (this.image as HTMLImageElement)?.src || ''
  }

  set src(value: string) {
    const next = typeof value === 'string' ? value : ''
    setImageElementSrc(this.image, next)
    // 兼容 hoverStyle.src / selectStyle.src 临时显示切换，不覆盖持久化设计源真源
    const isTransientOverride = Boolean(
      next &&
      this._designSrc &&
      next !== this._designSrc &&
      (next === this.hoverStyle?.src || next === this.selectStyle?.src)
    )
    if (!isTransientOverride) {
      this._designSrc = next
      if (this.style && 'src' in this.style) {
        const clean = { ...this.style }
        delete clean.src
        this.style = clean
      }
    }
  }

  private _ingestStyle(rawStyle: BasicStyleType | undefined): string | undefined {
    const nextStyle = rawStyle ? { ...rawStyle } : {}
    let legacySrc: string | undefined
    if (typeof nextStyle.src === 'string' && nextStyle.src) {
      legacySrc = nextStyle.src
    }
    delete nextStyle.src
    this.style = nextStyle
    this._style.syncFrom(this.style)
    return legacySrc
  }

  override setOption(attr: ImgType) {
    this._bindStyle()
    let explicitSrc: string | undefined
    let styleLegacySrc: string | undefined
    for (const [key, val] of Object.entries(attr)) {
      switch (key) {
        case 'src':
          explicitSrc = typeof val === 'string' ? val : ''
          break
        case 'style':
          styleLegacySrc = this._ingestStyle(val)
          break
        case 'position':
        case 'scale':
        case 'offset':
        case 'size':
          this[key].fromArray(val)
          break
        case 'tag':
          break
        default:
          this[key] = val
      }
    }
    const resolvedSrc = styleLegacySrc ?? explicitSrc
    if (resolvedSrc !== undefined) {
      this._designSrc = resolvedSrc
      setImageElementSrc(this.image, resolvedSrc)
    }
  }

  /** 内部只读内容世界矩阵缓存：anchorWorldMatrixRef × Translate(offset.x, offset.y) */
  override get contentWorldMatrixRef(): Matrix3 {
    const anchor = this.anchorWorldMatrixRef
    const ox = this._offset.x
    const oy = this._offset.y
    if (
      this._contentAnchorVersion !== this._worldVersion ||
      this._contentOffsetX !== ox ||
      this._contentOffsetY !== oy
    ) {
      const ae = anchor.elements
      const ce = this._contentWorldMatrix.elements
      ce[0] = ae[0]; ce[1] = ae[1]; ce[2] = ae[2]
      ce[3] = ae[3]; ce[4] = ae[4]; ce[5] = ae[5]
      ce[6] = ae[0] * ox + ae[3] * oy + ae[6]
      ce[7] = ae[1] * ox + ae[4] * oy + ae[7]
      ce[8] = ae[2] * ox + ae[5] * oy + ae[8]
      this._contentAnchorVersion = this._worldVersion
      this._contentOffsetX = ox
      this._contentOffsetY = oy
    }
    return this._contentWorldMatrix
  }

  /* 世界模型矩阵*偏移矩阵（兼容别名 -> contentWorldMatrix） */
  get moMatrix(): Matrix3 {
    return this.contentWorldMatrix
  }

  /* 视图投影矩阵*世界模型矩阵*偏移矩阵 */
  get pvmoMatrix(): Matrix3 {
    const scene = this.getScene()
    if (scene) {
      return new Matrix3().multiplyMatrices(scene.camera.pvMatrixRef, this.contentWorldMatrixRef)
    }
    return this.contentWorldMatrix
  }

  drawShape(ctx: CanvasRenderingContext2D) {
    const { image, _offset: offset, _size: size, _view: view } = this
    if (!this.loaded) return
    this.applyStyle(ctx)
    if (view) {
      ctx.drawImage(image, view.x, view.y, view.width, view.height, offset.x, offset.y, size.x, size.y)
    } else {
      ctx.drawImage(image, offset.x, offset.y, size.x, size.y)
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    const ox = this._offset.x
    const oy = this._offset.y
    const sx = this._size.x
    const sy = this._size.y
    out.min.set(Math.min(ox, ox + sx), Math.min(oy, oy + sy))
    out.max.set(Math.max(ox, ox + sx), Math.max(oy, oy + sy))
    return out
  }

  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false
    const e = this.contentWorldMatrixRef.elements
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
    const sx = this._size.x
    const sy = this._size.y
    return lx >= Math.min(0, sx) && lx <= Math.max(0, sx) &&
      ly >= Math.min(0, sy) && ly <= Math.max(0, sy) ? this : false
  }

  override toJSON() {
    const object = super.toJSON()
    object.offset = this._offset.toArray()
    object.size = this._size.toArray()
    object.src = this.style?.src || this._designSrc || this.src
    delete object.style.src
    if (this._view) object.view = cloneJsonObject(this._view as unknown as Record<string, unknown>)
    return object
  }

  clone() {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Img.one(data)
  }

  static one(data: IObject) {
    return new Img(data)
  }

  /** 显式解绑 Image 回调并释放解码资源，防止切图与撤销/重做累积泄漏。 */
  override destroy() {
    this._designSrc = ''
    if (this.image instanceof Image) {
      this.image.onload = null
      this.image.onerror = null
      this.image.removeAttribute?.('src')
      if (this.image.src) this.image.src = ''
    }
    super.destroy()
  }
}
