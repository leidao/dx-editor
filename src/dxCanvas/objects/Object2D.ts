import { intersectsAnyWorldRect, shouldSkipShadowForLod } from '../core/LodPolicy'
import { runDetachedNodePainter } from '../core/RenderDecorator'
import { applyThemedStyle } from '../core/ThemePaletteService'
import { EventDispatcher } from '../event/EventDispatcher'
import { Bounds } from '../math/Bounds'
import { generateUUID } from '../math/MathUtils'
import { Matrix3 } from '../math/Matrix3'
import { Vector2 } from '../math/Vector2'
import { BasicStyle, type BasicStyleType } from '../style'
import { applyVectorStyleExtras } from '../vector/vectorStyleRender'
import { computeVisualOverflowPad, crtPath, registerEditToolName, resolveEditToolName } from './ObjectUtils'
import {
  cloneJsonObject, DIRTY_ALL, DIRTY_BOUNDS, DIRTY_CHILD_BOUNDS, DIRTY_LOCAL_MATRIX, DIRTY_WORLD_MATRIX,
  isUnsafeOptionKey, type IObject, type IParentNode, type NodeUserData, type Object2DType
} from './types'
import type { Scene } from '../core/Scene'
import type { Group } from './Group'

export { cloneJsonObject, type IObject, type NodeUserData, type Object2DType }

let _matrixEpoch = 1
const _scratchLocalBounds = new Bounds()

abstract class Object2D<TUserData extends Record<string, unknown> = NodeUserData> extends EventDispatcher {
  private _position = new Vector2()
  private _rotate = 0
  private _scale = new Vector2(1, 1)
  private _visible = true
  private _state = 'none'
  protected _bounds = new Bounds()
  protected readonly _localMatrix = new Matrix3()
  protected readonly _worldMatrix = new Matrix3()
  _dirtyFlags = DIRTY_ALL
  _worldVersion = 0
  protected _parentWorldVersion = -1
  protected _boundsWorldVersion = -1
  _paintOrder = 0
  _lastQueryTag = 0
  _gridSpan: [number, number, number, number, number] | null = null
  private _boundStyleRef?: BasicStyle

  locked = false
  index = 0
  abstract name: string
  hitBounds = true
  hittable = true
  editable = true
  parent: Scene | Group | undefined
  enableCamera = true
  enableBoundsBoxOptimize = true
  uuid = generateUUID()
  userData: TUserData = {} as TUserData
  style: BasicStyleType = {}
  hoverStyle: BasicStyleType = {}
  selectStyle: BasicStyleType = {}
  _style = new BasicStyle()

  protected readonly _onTransformChange = () => this.markTransformDirty()
  protected readonly _onStyleGeometryChange = () => this.onStyleGeometryChanged()

  constructor() {
    super()
    this._position.bindChange(this._onTransformChange); this._scale.bindChange(this._onTransformChange); this._bindStyle()
  }
  protected _bindStyle(): void {
    if (this._boundStyleRef !== this._style && this._style) { this._style.bindChange(this._onStyleGeometryChange); this._boundStyleRef = this._style }
  }
  protected onStyleGeometryChanged(): void { this.markBoundsDirty() }
  public get tag() { return 'Object2D' }
  public get editOuter(): string { return resolveEditToolName('outer', this, EventDispatcher.prototype) }
  public get editInner(): string { return resolveEditToolName('inner', this, EventDispatcher.prototype) }
  static setEditOuter(toolName: string): void { registerEditToolName('outer', this, toolName) }
  static setEditInner(toolName: string): void { registerEditToolName('inner', this, toolName) }

  get visible(): boolean { return this._visible }
  set visible(v: boolean) {
    const next = Boolean(v)
    if (this._visible === next) return
    this._visible = next
    const sc = this.getScene()
    if (!next) sc?._notifyNodeRemoved?.(this); else sc?._notifyNodePaintDirty?.(this)
  }
  get state(): string { return this._state }
  set state(v: string) { if (this._state !== v) { this._state = v; this._notifyPaintDirty() } }
  get position(): Vector2 { return this._position }
  set position(v: Vector2) {
    if (this._position === v) return
    this._position.unbindChange(this._onTransformChange); this._position = v; v?.bindChange?.(this._onTransformChange); this.markTransformDirty()
  }
  get scale(): Vector2 { return this._scale }
  set scale(v: Vector2) {
    if (this._scale === v) return
    this._scale.unbindChange(this._onTransformChange); this._scale = v; v?.bindChange?.(this._onTransformChange); this.markTransformDirty()
  }
  get rotate(): number { return this._rotate }
  set rotate(v: number) { if (this._rotate !== v && !(Number.isNaN(this._rotate) && Number.isNaN(v))) { this._rotate = v; this.markTransformDirty() } }

  get bounds(): Bounds {
    if (this.tag !== 'Scene') {
      const p = this.parent as IParentNode | undefined
      const pVer = p && p.tag !== 'Scene' && typeof p._worldVersion === 'number' ? p._worldVersion : this._parentWorldVersion
      if (this._parentWorldVersion !== pVer || (this._dirtyFlags & (DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS | DIRTY_LOCAL_MATRIX | DIRTY_WORLD_MATRIX)) !== 0) {
        this._refreshBoundsOnly()
      }
    }
    return this._bounds
  }
  set bounds(v: Bounds) { this._bounds = v }

  _notifySpatialDirty(): void { this.getScene()?._notifySpatialNodeDirty?.(this) }
  _notifyPaintDirty(): void { this.getScene()?._notifyNodePaintDirty?.(this) }

  protected _propagateBoundsDirtyUp(): void {
    let p = this.parent as IParentNode | undefined
    while (p && p.tag !== 'Scene') {
      const already = (p._dirtyFlags & (DIRTY_CHILD_BOUNDS | DIRTY_BOUNDS)) === (DIRTY_CHILD_BOUNDS | DIRTY_BOUNDS)
      p._dirtyFlags = (p._dirtyFlags ?? 0) | DIRTY_CHILD_BOUNDS | DIRTY_BOUNDS
      p._notifySpatialDirty?.()
      if (already && p.tag === 'Group') break
      p = p.parent
    }
  }

  _markWorldAndSubtreeDirty(): void {
    this._dirtyFlags |= DIRTY_WORLD_MATRIX | DIRTY_BOUNDS
    this._notifySpatialDirty()
    const children = (this as unknown as { children?: Object2D[] }).children
    if (Array.isArray(children)) {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]
        if ((child._dirtyFlags & (DIRTY_WORLD_MATRIX | DIRTY_BOUNDS)) !== (DIRTY_WORLD_MATRIX | DIRTY_BOUNDS)) child._markWorldAndSubtreeDirty()
        else child._notifySpatialDirty()
      }
    }
  }

  markTransformDirty(): void {
    this._dirtyFlags |= DIRTY_LOCAL_MATRIX | DIRTY_WORLD_MATRIX | DIRTY_BOUNDS
    this._notifySpatialDirty()
    const children = (this as unknown as { children?: Object2D[] }).children
    if (Array.isArray(children)) for (let i = 0; i < children.length; i++) children[i]._markWorldAndSubtreeDirty()
    this._propagateBoundsDirtyUp()
  }

  markBoundsDirty(): void {
    this._dirtyFlags |= DIRTY_BOUNDS
    this._notifySpatialDirty()
    this._propagateBoundsDirtyUp()
  }

  get localMatrixRef(): Matrix3 {
    if (this._dirtyFlags & DIRTY_LOCAL_MATRIX) {
      this._localMatrix.compose(this._position.x, this._position.y, this._rotate, this._scale.x, this._scale.y)
      this._dirtyFlags &= ~DIRTY_LOCAL_MATRIX
    }
    return this._localMatrix
  }

  get anchorWorldMatrixRef(): Matrix3 {
    const local = this.localMatrixRef
    const p = this.parent as IParentNode | undefined
    const pMat = p ? (p.anchorWorldMatrixRef ?? p.worldMatrix) : undefined
    if (p && pMat?.elements) {
      const pVer = typeof p._worldVersion === 'number' ? p._worldVersion : 0
      if ((this._dirtyFlags & DIRTY_WORLD_MATRIX) !== 0 || this._parentWorldVersion !== pVer || this._worldVersion === 0) {
        this._worldMatrix.multiplyMatrices(pMat, local); this._parentWorldVersion = pVer
        this._worldVersion = ++_matrixEpoch; this._dirtyFlags &= ~DIRTY_WORLD_MATRIX
      }
    } else if ((this._dirtyFlags & DIRTY_WORLD_MATRIX) !== 0 || this._parentWorldVersion !== 0 || this._worldVersion === 0) {
      this._worldMatrix.copy(local); this._parentWorldVersion = 0
      this._worldVersion = ++_matrixEpoch; this._dirtyFlags &= ~DIRTY_WORLD_MATRIX
    }
    return this._worldMatrix
  }

  get contentWorldMatrixRef(): Matrix3 { return this.anchorWorldMatrixRef }
  get worldMatrixRef(): Matrix3 { return this.anchorWorldMatrixRef }
  get matrix(): Matrix3 { return this.localMatrixRef.clone() }
  get anchorWorldMatrix(): Matrix3 { return this.anchorWorldMatrixRef.clone() }
  get contentWorldMatrix(): Matrix3 { return this.contentWorldMatrixRef.clone() }
  get worldMatrix(): Matrix3 { return this.worldMatrixRef.clone() }

  get pvmMatrix(): Matrix3 {
    const scene = this.getScene(), pv = scene?.camera?.pvMatrixRef ?? scene?.camera?.pvMatrix
    return pv ? new Matrix3().multiplyMatrices(pv, this.worldMatrixRef) : this.worldMatrix
  }
  get worldScale(): Vector2 {
    const { scale, parent } = this
    return parent && parent instanceof Object2D ? scale.clone().multiply(parent.worldScale) : scale
  }
  get isEnableCamera(): boolean { return Boolean(this.enableCamera && this.parent?.isEnableCamera) }
  get isHitBounds(): boolean { return Boolean(this.hitBounds && this.enableBoundsBoxOptimize && this.parent?.isHitBounds && this.enableCamera) }

  setOption(attr: Object2DType<TUserData>) {
    this._bindStyle()
    const target = this as unknown as Record<string, unknown>
    for (const [key, val] of Object.entries(attr)) {
      if (isUnsafeOptionKey(key)) continue
      if (key === 'position' || key === 'scale') this[key].fromArray(val)
      else if (key === 'style') { this.style = val ?? {}; this._style.syncFrom(this.style); this._notifyPaintDirty() }
      else target[key] = val
    }
  }

  updateStateStyle(): this['_style'] { this._bindStyle(); this._style.syncFrom(this.style); this._notifyPaintDirty(); return this._style }

  applyStyle(ctx: CanvasRenderingContext2D): this['_style'] {
    this._bindStyle()
    const { style, hoverStyle, selectStyle, state, _style } = this
    _style.syncFrom(style)
    const override = state === 'hoverEnter' ? hoverStyle : state === 'select' ? selectStyle : undefined
    const paint = override && Object.keys(override).length ? Object.assign(Object.create(_style), override) : _style
    const sc = this.getScene(), palette = sc?.themePalette
    if (palette?.enabled) applyThemedStyle(this, paint, ctx, palette); else paint.apply(ctx)
    applyVectorStyleExtras(this, paint, ctx, palette, sc?.renderPassState.lod ?? 0)
    if (sc && shouldSkipShadowForLod(sc.renderPassState.lod)) {
      ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; ctx.shadowColor = 'transparent'
    }
    return paint
  }

  transform(ctx: CanvasRenderingContext2D) {
    ctx.translate(this._position.x, this._position.y); ctx.rotate(this._rotate); ctx.scale(this._scale.x, this._scale.y)
  }
  remove() { if (this.parent) this.parent.remove(this) }
  getScene(): Scene | null {
    return this.tag === 'Scene' ? (this as unknown as Scene) : (typeof this.parent?.getScene === 'function' ? this.parent.getScene() : null)
  }
  transformByMatrix(ctx: CanvasRenderingContext2D, matrix: Matrix3) {
    const { position, rotate, scale } = matrix.decompose()
    ctx.translate(position.x, position.y); ctx.rotate(rotate); ctx.scale(scale.x, scale.y); return this
  }
  decomposeModelMatrix(m: Matrix3) { m.decompose(this); return this }

  draw(ctx: CanvasRenderingContext2D) {
    if (!this._visible) return
    const sc = this.getScene()
    if (this.isEnableCamera && this.isHitBounds) {
      if (!sc) return
      const cull = sc.cullBounds ?? sc.bounds, b = this.bounds
      const absZoom = Math.abs(sc.camera.zoom)
      let pad = -1
      if (b.max.x < cull.min.x || b.min.x > cull.max.x || b.max.y < cull.min.y || b.min.y > cull.max.y) {
        pad = computeVisualOverflowPad(this, absZoom > 0 && absZoom < 1 ? 1 / absZoom : 1)
        if (b.max.x + pad < cull.min.x || b.min.x - pad > cull.max.x || b.max.y + pad < cull.min.y || b.min.y - pad > cull.max.y) return
      }
      const dirtyRects = sc.renderPassState?.dirtyWorldRects
      if (dirtyRects) {
        if (pad < 0) pad = computeVisualOverflowPad(this, absZoom > 0 && absZoom < 1 ? 1 / absZoom : 1)
        if (!intersectsAnyWorldRect(b.min.x - pad, b.min.y - pad, b.max.x + pad, b.max.y + pad, dirtyRects)) return
      }
    }
    sc?._recordPaintedNode?.(this)
    ctx.save()
    try {
      this.transform(ctx)
      if (sc?._decorators?.hasNodeHooks) sc._decorators.drawNode(this, sc, ctx); else this.drawShape(ctx)
    } finally { ctx.restore() }
  }

  crtPath(ctx: CanvasRenderingContext2D, _matrix = this.pvmMatrix) {
    const { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } } = this.bounds; crtPath(ctx, [x0, y0, x1, y0, x1, y1, x0, y1])
  }
  isPointInBounds({ x, y }: Vector2) {
    const { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } } = this.bounds; return x >= minX && x <= maxX && y >= minY && y <= maxY
  }
  isPointInGraph(point: Vector2): Object2D<TUserData> | boolean { return this.isPointInBounds(point) ? this : false }
  clone(): Object2D<TUserData> { throw new Error(`${this.tag}.clone() not implemented`) }
  drawShape(ctx: CanvasRenderingContext2D): void {
    if (!this.getScene() && runDetachedNodePainter(this, ctx, () => this.drawGeometry(ctx))) return
    this.drawGeometry(ctx)
  }
  drawGeometry(_ctx: CanvasRenderingContext2D): void {}
  getLocalContentBounds(out: Bounds = new Bounds()): Bounds { out.clear(); return out }

  expandTransformedContentBounds(target: Bounds, matrix: Matrix3): void {
    const local = this.getLocalContentBounds(_scratchLocalBounds)
    if (local.min.x > local.max.x || local.min.y > local.max.y) return
    const { minX: x0, minY: y0, maxX: x1, maxY: y1 } = local
    target.expand(
      new Vector2(x0, y0).applyMatrix3(matrix), new Vector2(x1, y0).applyMatrix3(matrix),
      new Vector2(x0, y1).applyMatrix3(matrix), new Vector2(x1, y1).applyMatrix3(matrix)
    )
  }

  protected _computeOwnBounds(): void {
    this._bounds.clear()
    const local = this.getLocalContentBounds(_scratchLocalBounds)
    if (local.min.x > local.max.x || local.min.y > local.max.y) return
    const e = this.anchorWorldMatrixRef.elements, m0 = e[0], m1 = e[1], m3 = e[3], m4 = e[4], m6 = e[6], m7 = e[7]
    const x0 = local.min.x, y0 = local.min.y, x1 = local.max.x, y1 = local.max.y
    const px0 = m0 * x0 + m3 * y0 + m6, py0 = m1 * x0 + m4 * y0 + m7
    const px1 = m0 * x1 + m3 * y0 + m6, py1 = m1 * x1 + m4 * y0 + m7
    const px2 = m0 * x0 + m3 * y1 + m6, py2 = m1 * x0 + m4 * y1 + m7
    const px3 = m0 * x1 + m3 * y1 + m6, py3 = m1 * x1 + m4 * y1 + m7
    this._bounds.min.set(Math.min(px0, px1, px2, px3), Math.min(py0, py1, py2, py3))
    this._bounds.max.set(Math.max(px0, px1, px2, px3), Math.max(py0, py1, py2, py3))
  }

  protected _refreshBoundsOnly(): void {
    void this.anchorWorldMatrixRef
    if ((this._dirtyFlags & DIRTY_BOUNDS) !== 0 || this._boundsWorldVersion !== this._worldVersion) {
      this._computeOwnBounds()
      this._boundsWorldVersion = this._worldVersion
      this._dirtyFlags &= ~(DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS)
      this._notifySpatialDirty()
    }
  }

  public computeBoundsBox(updateParentBoundsBox = true) {
    this._dirtyFlags |= DIRTY_BOUNDS
    const x0 = this._bounds.min.x, y0 = this._bounds.min.y, x1 = this._bounds.max.x, y1 = this._bounds.max.y
    this._refreshBoundsOnly()
    const p = this.parent as IParentNode | undefined
    if (!p) return
    if (x0 !== this._bounds.min.x || y0 !== this._bounds.min.y || x1 !== this._bounds.max.x || y1 !== this._bounds.max.y) {
      this._propagateBoundsDirtyUp()
    }
    if (updateParentBoundsBox && !p.updatingChildren && typeof p.computeBoundsBox === 'function') p.computeBoundsBox()
  }

  toJSON() {
    const object: IObject = {
      position: this._position.toArray(), scale: this._scale.toArray(), rotate: this._rotate,
      tag: this.tag, name: this.name, index: this.index, uuid: this.uuid,
      userData: cloneJsonObject(this.userData),
      style: cloneJsonObject(this.style as Record<string, unknown>),
      hoverStyle: cloneJsonObject(this.hoverStyle as Record<string, unknown>),
      selectStyle: cloneJsonObject(this.selectStyle as Record<string, unknown>)
    }
    if (!this._visible) object.visible = this._visible
    if (this.locked) object.locked = this.locked
    if (!this.enableCamera) object.enableCamera = this.enableCamera
    if (!this.hittable) object.hittable = this.hittable
    if (!this.editable) object.editable = this.editable
    if (!this.enableBoundsBoxOptimize) object.enableBoundsBoxOptimize = this.enableBoundsBoxOptimize
    return object
  }

  destroy() {
    this.removeAllListeners()
    if (this.parent) this.parent.remove(this)
    this.parent = undefined
  }
}
export { Object2D }
