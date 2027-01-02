import { shouldSkipTextForLod } from '../core/LodPolicy'
import { Bounds, generateUUID, Matrix3, Vector2 } from '../math'
import { TextStyle, type TextStyleType } from '../style'
import { type IObject, Object2D, type Object2DType } from './Object2D'
import { DIRTY_BOUNDS, DIRTY_WORLD_MATRIX, isUnsafeOptionKey } from './types'

export type TextType = Object2DType & {
  text?: string
  maxWidth?: number | undefined
  style?: TextStyleType
  hoverStyle?: TextStyleType
  selectStyle?: TextStyleType
  offset?: [number, number]
}

let virtuallyCtx: CanvasRenderingContext2D | null = null
function getVirtualCtx(): CanvasRenderingContext2D | null {
  if (!virtuallyCtx && typeof document !== 'undefined') {
    virtuallyCtx = document.createElement('canvas').getContext('2d')
  }
  return virtuallyCtx
}
let fontMeasureEpoch = 0
let lastVirtualFont = ''
let textMeasureCount = 0

/** Web 字体异步加载完成后递增测量批次号，使全部 Text 尺寸缓存自动失效重测 */
export function invalidateTextMeasureCache(): void {
  fontMeasureEpoch++
  lastVirtualFont = ''
}

/** 返回累计实际触发 Canvas measureText 测量的次数（供性能诊断与回归单测断言） */
export function getTextMeasureCount(): number {
  return textMeasureCount
}

export const alignRatio = { start: 0, left: 0, center: -0.5, end: -1, right: -1 }
export const baselineRatio = { top: 0, middle: -0.5, bottom: -1, hanging: -0.05, alphabetic: -0.78, ideographic: -1 }

export class Text extends Object2D {
  private _text = ''
  private _maxWidth: number | undefined
  private _offset = new Vector2(0, 0)
  private readonly _contentWorldMatrix = new Matrix3()
  private _contentAnchorVersion = -1
  private _contentOffsetX = NaN
  private _contentOffsetY = NaN
  override _style: TextStyle = new TextStyle()
  override style: TextStyleType = {}
  pickingBuffer = 4
  name = '文本'

  private _measureCache?: {
    epoch: number
    text: string
    maxWidth: number | undefined
    font: string
    fontSize: number
    width: number
    height: number
  }
  private _lastStyleSnap?: {
    fontStyle: TextStyleType['fontStyle']
    fontWeight: TextStyleType['fontWeight']
    fontSize: TextStyleType['fontSize']
    fontFamily: TextStyleType['fontFamily']
    textAlign: TextStyleType['textAlign']
    textBaseline: TextStyleType['textBaseline']
  }

  private readonly _onOffsetChange = () => {
    this._dirtyFlags |= DIRTY_WORLD_MATRIX | DIRTY_BOUNDS
    this._notifySpatialDirty()
    this._propagateBoundsDirtyUp()
  }

  public override get tag() { return 'Text' }

  constructor(attr: TextType = {}) {
    super()
    this._offset.bindChange(this._onOffsetChange)
    this._bindStyle()
    this.setOption(attr)
  }

  protected override onStyleGeometryChanged(): void {
    this._measureCache = undefined
    this.markBoundsDirty()
  }

  get text(): string { return this._text }
  set text(val: string) {
    if (this._text !== val) {
      this._text = val
      this._measureCache = undefined
      this.markBoundsDirty()
    }
  }

  get maxWidth(): number | undefined { return this._maxWidth }
  set maxWidth(val: number | undefined) {
    if (this._maxWidth !== val) {
      this._maxWidth = val
      this._measureCache = undefined
      this.markBoundsDirty()
    }
  }

  get offset(): Vector2 { return this._offset }
  set offset(val: Vector2) {
    if (this._offset !== val) {
      this._offset.unbindChange(this._onOffsetChange)
      this._offset = val
      val?.bindChange?.(this._onOffsetChange)
      this._onOffsetChange()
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

  override get worldMatrixRef(): Matrix3 {
    return this.contentWorldMatrixRef
  }

  /* 世界模型矩阵*偏移矩阵（保持现行兼容返回行为） */
  override get worldMatrix(): Matrix3 {
    return this.contentWorldMatrixRef.clone()
  }

  setText(text: string) {
    this._text = text
    this._measureCache = undefined
    this.markBoundsDirty()
    this.computeBoundsBox()
  }

  getText(): string {
    return this._text
  }

  override setOption(attr: TextType) {
    this._bindStyle()
    const target = this as unknown as Record<string, unknown>
    for (const [key, val] of Object.entries(attr)) {
      if (isUnsafeOptionKey(key)) continue
      switch (key) {
        case 'position':
        case 'scale':
        case 'offset':
          this[key].fromArray(val)
          break
        case 'style':
          this.style = val ?? {}
          this._style.syncFrom(this.style)
          break
        default:
          target[key] = val
      }
    }
    this._lastStyleSnap = {
      fontStyle: this.style?.fontStyle,
      fontWeight: this.style?.fontWeight,
      fontSize: this.style?.fontSize,
      fontFamily: this.style?.fontFamily,
      textAlign: this.style?.textAlign,
      textBaseline: this.style?.textBaseline
    }
    this._measureCache = undefined
    this.markBoundsDirty()
  }

  private _syncTypographyFromStyle(): void {
    const { _style, style } = this
    if (!style) return
    const snap = this._lastStyleSnap
    if (
      !snap ||
      snap.fontStyle !== style.fontStyle ||
      snap.fontWeight !== style.fontWeight ||
      snap.fontSize !== style.fontSize ||
      snap.fontFamily !== style.fontFamily ||
      snap.textAlign !== style.textAlign ||
      snap.textBaseline !== style.textBaseline
    ) {
      _style.fontStyle = style.fontStyle ?? 'normal'
      _style.fontWeight = style.fontWeight ?? 400
      _style.fontSize = style.fontSize ?? 12
      _style.fontFamily = style.fontFamily ?? 'arial'
      _style.textAlign = style.textAlign ?? 'start'
      _style.textBaseline = style.textBaseline ?? 'alphabetic'
      this._lastStyleSnap = {
        fontStyle: style.fontStyle, fontWeight: style.fontWeight, fontSize: style.fontSize,
        fontFamily: style.fontFamily, textAlign: style.textAlign, textBaseline: style.textBaseline
      }
      this.onStyleGeometryChanged()
    }
  }

  protected override _refreshBoundsOnly(): void {
    this._syncTypographyFromStyle()
    super._refreshBoundsOnly()
  }

  /* 文本尺寸 */
  get size(): Vector2 {
    this._syncTypographyFromStyle()
    const { _style, _text: text, _maxWidth: maxWidth } = this
    const fontSize = _style.fontSize || 12
    const font = `${_style.fontStyle} ${_style.fontWeight} ${_style.fontSize}px  ${_style.fontFamily}`
    const cached = this._measureCache
    if (
      cached &&
      cached.epoch === fontMeasureEpoch &&
      cached.text === text &&
      cached.maxWidth === maxWidth &&
      cached.font === font &&
      cached.fontSize === fontSize
    ) {
      return new Vector2(cached.width, cached.height)
    }

    textMeasureCount++
    const ctx = getVirtualCtx()
    if (ctx && lastVirtualFont !== font) {
      _style.setFont(ctx)
      lastVirtualFont = font
    }

    const lines = text.split('\n')
    let width = 0
    for (const line of lines) {
      if (line) width = Math.max(width, ctx ? ctx.measureText(line).width : Array.from(line).length * fontSize * 0.6)
    }
    const finalW = maxWidth === undefined ? width : Math.min(width, maxWidth)
    const finalH = lines.length * fontSize
    this._measureCache = {
      epoch: fontMeasureEpoch,
      text,
      maxWidth,
      font,
      fontSize,
      width: finalW,
      height: finalH
    }
    return new Vector2(finalW, finalH)
  }

  drawGeometry(ctx: CanvasRenderingContext2D) {
    const sc = this.getScene()
    if (sc && sc.renderPassState.lod > 0 && this.isEnableCamera) {
      this._syncTypographyFromStyle()
      const ws = this.worldScale
      const screenPx = (this._style.fontSize || 12) * Math.max(Math.abs(ws.x), Math.abs(ws.y)) * Math.abs(sc.camera.zoom)
      if (shouldSkipTextForLod(sc.renderPassState.lod, screenPx)) return
    }
    const text = this._text, { x, y } = this._offset, maxWidth = this._maxWidth
    const _style = this.applyStyle(ctx)
    const lines = text.split('\n')
    const n = _style.textBaseline === 'top' ? 0 : _style.textBaseline === 'bottom' ? lines.length - 1 : (lines.length - 1) / 2
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], lineY = y - (n - i) * (_style.fontSize || 12) + 1
      for (const method of _style.drawOrder) {
        if (_style[`${method}Style`]) ctx[`${method}Text`](line, x, lineY, maxWidth)
      }
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    const s = this.size
    const { textAlign, textBaseline } = this._style
    const x0 = this._offset.x + s.x * alignRatio[textAlign]
    const y0 = this._offset.y + s.y * baselineRatio[textBaseline]
    out.min.set(x0, y0)
    out.max.set(x0 + s.x, y0 + s.y)
    return out
  }

  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false
    const e = this.contentWorldMatrixRef.elements
    const a = e[0], b = e[1], c = e[3], d = e[4], tx = e[6], ty = e[7]
    const det = a * d - b * c
    if (det === 0) return false
    const invDet = 1 / det
    const dx = point.x - tx
    const dy = point.y - ty
    const lx = (d * dx - c * dy) * invDet
    const ly = (-b * dx + a * dy) * invDet
    const s = this.size
    const { textAlign, textBaseline } = this._style
    const x0 = s.x * alignRatio[textAlign]
    const y0 = s.y * baselineRatio[textBaseline]
    return lx >= x0 && lx <= x0 + s.x && ly >= y0 && ly <= y0 + s.y ? this : false
  }

  override toJSON() {
    const object = super.toJSON()
    object.offset = this._offset.toArray()
    object.text = this._text
    return object
  }

  clone(): Text {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Text.one(data)
  }

  static one(data: IObject): Text {
    return new Text(data)
  }
}
