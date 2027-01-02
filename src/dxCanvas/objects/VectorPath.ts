import { Bounds, generateUUID, type Matrix3, type Vector2 } from '../math'
import { StandStyle, type StandStyleType } from '../style'
import {
  buildPathArcTable,
  computePathBounds,
  traceNormalizedPath,
  type PathArcTable,
  type PathBox
} from '../vector/pathGeometry'
import {
  flattenPathCommands,
  isPointInPathFill,
  isPointNearPathStroke,
  type FlattenedSubpath
} from '../vector/pathHitTest'
import { drawPathLabelOnCanvas, layoutPathLabelGlyphs } from '../vector/pathLabelLayout'
import { parseSvgPathD } from '../vector/pathParser'
import type { FillRule, NormalizedPathCommand, PathLabelSpec } from '../vector/vectorSchema'
import { type IObject, Object2D, type Object2DType } from './Object2D'
import { cloneJsonObject, isUnsafeOptionKey } from './types'

export type VectorPathType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  d?: string
  fillRule?: FillRule
  pathLabel?: PathLabelSpec
  pickingBuffer?: number
}

export class VectorPath extends Object2D {
  name = '路径'
  private _d = ''
  private _fillRule: FillRule | undefined
  private _pathLabel: PathLabelSpec | undefined
  private _pickingBuffer = 0
  private _commandsCache?: readonly NormalizedPathCommand[]
  private _subpathsCache?: readonly FlattenedSubpath[]
  private _localBoxCache?: PathBox
  private _arcTableCache?: PathArcTable
  private _labelPadCache?: number
  override _style: StandStyle = new StandStyle()
  override style: StandStyleType = {}
  override hoverStyle: StandStyleType = {}
  override selectStyle: StandStyleType = {}

  public override get tag() {
    return 'Path'
  }

  constructor(attr: VectorPathType = {}) {
    super()
    this._bindStyle()
    this.setOption(attr)
  }

  private _invalidatePathCache(): void {
    this._commandsCache = undefined
    this._subpathsCache = undefined
    this._localBoxCache = undefined
    this._arcTableCache = undefined
    this._labelPadCache = undefined
  }

  get d(): string {
    return this._d
  }
  set d(val: string) {
    const next = typeof val === 'string' ? val : ''
    if (this._d !== next) {
      this._d = next
      this._invalidatePathCache()
      this.markBoundsDirty()
      this._notifyPaintDirty()
    }
  }

  get fillRule(): FillRule | undefined {
    return this._fillRule
  }
  set fillRule(val: FillRule | undefined) {
    const next = val === 'evenodd' || val === 'nonzero' ? val : undefined
    if (this._fillRule !== next) {
      this._fillRule = next
      this._notifyPaintDirty()
    }
  }

  get pathLabel(): PathLabelSpec | undefined {
    return this._pathLabel
  }
  set pathLabel(val: PathLabelSpec | undefined) {
    this._pathLabel = val ? cloneJsonObject(val as unknown as Record<string, unknown>) as unknown as PathLabelSpec : undefined
    this._labelPadCache = undefined
    this.markBoundsDirty()
    this._notifyPaintDirty()
  }

  get pickingBuffer(): number {
    return this._pickingBuffer
  }
  set pickingBuffer(val: number) {
    const next = typeof val === 'number' && Number.isFinite(val) ? Math.max(0, val) : 0
    if (this._pickingBuffer !== next) {
      this._pickingBuffer = next
      this.markBoundsDirty()
    }
  }

  override setOption(attr: VectorPathType) {
    this._bindStyle()
    const target = this as unknown as Record<string, unknown>
    for (const [key, val] of Object.entries(attr)) {
      if (isUnsafeOptionKey(key)) continue
      if (key === 'position' || key === 'scale') this[key].fromArray(val)
      else if (key === 'style') {
        this.style = val ?? {}
        this._style.syncFrom(this.style)
        this._notifyPaintDirty()
      } else if (key === 'd') this.d = typeof val === 'string' ? val : ''
      else if (key === 'fillRule') this.fillRule = val as FillRule | undefined
      else if (key === 'pathLabel') this.pathLabel = val as PathLabelSpec | undefined
      else target[key] = val
    }
  }

  get commands(): readonly NormalizedPathCommand[] {
    if (!this._commandsCache) {
      const parsed = this._d ? parseSvgPathD(this._d) : null
      this._commandsCache = parsed && parsed.ok ? parsed.commands : []
    }
    return this._commandsCache
  }

  get subpaths(): readonly FlattenedSubpath[] {
    if (!this._subpathsCache) {
      this._subpathsCache = flattenPathCommands(this.commands)
    }
    return this._subpathsCache
  }

  get arcTable(): PathArcTable {
    if (!this._arcTableCache) {
      this._arcTableCache = buildPathArcTable(this.commands)
    }
    return this._arcTableCache
  }

  getPathLabelLocalPad(): number {
    if (!this._pathLabel?.text) return 0
    if (this._labelPadCache !== undefined) return this._labelPadCache
    const layout = layoutPathLabelGlyphs(
      this.arcTable,
      this._pathLabel,
      undefined,
      this.anchorWorldMatrixRef.elements
    )
    if (!layout) {
      this._labelPadCache = 0
      return 0
    }
    const base = this.getLocalContentBounds()
    if (base.minX > base.maxX) {
      this._labelPadCache = 0
      return 0
    }
    const lb = layout.bounds
    const pad = Math.max(
      0,
      base.minX - lb.minX,
      lb.maxX - base.maxX,
      base.minY - lb.minY,
      lb.maxY - base.maxY
    )
    this._labelPadCache = pad
    return pad
  }

  override drawGeometry(ctx: CanvasRenderingContext2D) {
    const cmds = this.commands
    if (cmds.length === 0) return
    const _style = this.applyStyle(ctx)
    traceNormalizedPath(ctx, cmds)
    const rule = this._fillRule
    for (const method of _style.drawOrder) {
      if (!_style.hasPaint(method)) continue
      if (method === 'fill') {
        if (rule === 'evenodd') ctx.fill('evenodd')
        else ctx.fill()
      } else {
        ctx.stroke()
      }
    }
    if (this._pathLabel?.text) {
      const sc = this.getScene()
      const screenScale =
        sc && this.isEnableCamera
          ? Math.max(Math.abs(this.worldScale.x), Math.abs(this.worldScale.y)) * Math.abs(sc.camera.zoom)
          : 1
      const fallbackColor = typeof _style.strokeStyle === 'string' ? _style.strokeStyle : '#183452'
      drawPathLabelOnCanvas(
        ctx,
        this.arcTable,
        this._pathLabel,
        fallbackColor,
        sc?.themePalette,
        sc?.renderPassState.lod ?? 0,
        screenScale,
        this.anchorWorldMatrixRef.elements
      )
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    out.clear()
    if (!this._localBoxCache) {
      this._localBoxCache = computePathBounds(this.commands)
    }
    const box = this._localBoxCache
    if (!Number.isFinite(box.minX) || box.minX > box.maxX) return out
    out.min.set(box.minX, box.minY)
    out.max.set(box.maxX, box.maxY)
    return out
  }

  override expandTransformedContentBounds(target: Bounds, matrix: Matrix3): void {
    const cmds = this.commands
    if (cmds.length === 0) return
    const box = computePathBounds(cmds, matrix.elements)
    if (!Number.isFinite(box.minX) || box.minX > box.maxX) return
    target.min.x = Math.min(target.min.x, box.minX)
    target.min.y = Math.min(target.min.y, box.minY)
    target.max.x = Math.max(target.max.x, box.maxX)
    target.max.y = Math.max(target.max.y, box.maxY)
  }

  protected override _computeOwnBounds(): void {
    this._bounds.clear()
    const cmds = this.commands
    if (cmds.length === 0) return
    const e = this.anchorWorldMatrixRef.elements
    const box = computePathBounds(cmds, e)
    if (!Number.isFinite(box.minX) || box.minX > box.maxX) return
    const pad = this._pickingBuffer * 0.5
    const padX = pad > 0 ? pad * Math.hypot(e[0], e[3]) : 0
    const padY = pad > 0 ? pad * Math.hypot(e[1], e[4]) : 0
    this._bounds.min.set(box.minX - padX, box.minY - padY)
    this._bounds.max.set(box.maxX + padX, box.maxY + padY)
  }

  override isPointInGraph(point: Vector2) {
    const cmds = this.commands
    if (cmds.length === 0) return false

    const st = this.style
    const ov = this.state === 'hoverEnter' ? this.hoverStyle : this.state === 'select' ? this.selectStyle : undefined
    const hasFill = Boolean(
      (ov?.fillStyle ?? st?.fillStyle) ||
      (ov?.fillGradient ?? st?.fillGradient) ||
      (ov?.fillPattern ?? st?.fillPattern)
    )
    const rawStroke = ov?.strokeStyle ?? st?.strokeStyle
    const hasStroke = Boolean(rawStroke && rawStroke !== 'none' && rawStroke !== 'transparent')
    if (!hasFill && !hasStroke) return false

    const e = this.anchorWorldMatrixRef.elements
    const a = e[0], b = e[1], c = e[3], d = e[4], tx = e[6], ty = e[7]
    const det = a * d - b * c
    if (det === 0) return false

    const lw = hasStroke ? Math.max(0, Number(ov?.lineWidth ?? st?.lineWidth ?? 1)) : 0
    const scene = this.getScene()
    const zoom = scene?.camera?.zoom ?? 1
    const absZoom = Number.isFinite(zoom) && zoom !== 0 ? Math.abs(zoom) : 1
    const maxWorldScale = Math.max(Math.hypot(a, c), Math.hypot(b, d))
    const strokeTolWorld = hasStroke ? lw * 0.5 * maxWorldScale + this._pickingBuffer / absZoom : 0

    const bb = this.bounds
    if (
      point.x < bb.min.x - strokeTolWorld ||
      point.x > bb.max.x + strokeTolWorld ||
      point.y < bb.min.y - strokeTolWorld ||
      point.y > bb.max.y + strokeTolWorld
    ) {
      return false
    }

    if (hasFill) {
      const invDet = 1 / det
      const dx = point.x - tx
      const dy = point.y - ty
      const lx = (d * dx - c * dy) * invDet
      const ly = (-b * dx + a * dy) * invDet
      if (isPointInPathFill(this.subpaths, lx, ly, this._fillRule ?? 'nonzero')) {
        return this
      }
    }

    if (hasStroke && strokeTolWorld > 0) {
      if (isPointNearPathStroke(this.subpaths, point.x, point.y, e, strokeTolWorld * strokeTolWorld)) {
        return this
      }
    }
    return false
  }

  override toJSON() {
    const object = super.toJSON()
    object.d = this._d
    if (this._fillRule !== undefined) object.fillRule = this._fillRule
    if (this._pathLabel !== undefined) {
      object.pathLabel = cloneJsonObject(this._pathLabel as unknown as Record<string, unknown>)
    }
    return object
  }

  override clone(): VectorPath {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return VectorPath.one(data)
  }

  static one(data: IObject): VectorPath {
    return new VectorPath(data)
  }
}
