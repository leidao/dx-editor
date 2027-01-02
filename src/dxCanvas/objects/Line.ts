import { shouldSkipJumpArcsForLod } from '../core/LodPolicy'
import { Bounds, generateUUID, type Matrix3 } from '../math'
import { Vector2 } from '../math/Vector2'
import { StandStyle, type StandStyleType } from '../style/StandStyle'
import { buildPolylineArcTable, type PathArcTable } from '../vector/pathGeometry'
import { drawPathLabelOnCanvas, layoutPathLabelGlyphs } from '../vector/pathLabelLayout'
import type { PathLabelSpec } from '../vector/vectorSchema'
import { drawingPath, type PathPoint } from './drawingPath'
import { cloneJsonObject, type IObject, Object2D, type Object2DType } from './Object2D'

export type LineType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  points?: [number, number][]
  pathLabel?: PathLabelSpec
  pickingBuffer?: number
}

export type LineJumpArc = {
  segmentIndex: number
  points: [number, number][]
}

function samePoints(a?: [number, number][], b?: [number, number][]): boolean {
  const lenA = a?.length ?? 0, lenB = b?.length ?? 0
  if (lenA !== lenB) return false
  for (let i = 0; i < lenA; i++) {
    if (Math.abs(a![i][0] - b![i][0]) > 1e-4 || Math.abs(a![i][1] - b![i][1]) > 1e-4) return false
  }
  return true
}

function sameJumpArcs(a?: LineJumpArc[], b?: LineJumpArc[]): boolean {
  const lenA = a?.length ?? 0, lenB = b?.length ?? 0
  if (lenA !== lenB) return false
  for (let i = 0; i < lenA; i++) {
    const arcA = a![i], arcB = b![i]
    if (arcA.segmentIndex !== arcB.segmentIndex || arcA.points.length !== arcB.points.length) return false
    for (let j = 0; j < arcA.points.length; j++) {
      if (Math.abs(arcA.points[j][0] - arcB.points[j][0]) > 1e-4 || Math.abs(arcA.points[j][1] - arcB.points[j][1]) > 1e-4) return false
    }
  }
  return true
}

function buildJumpPath(points: [number, number][], arcs: LineJumpArc[]): PathPoint[] {
  if (points.length < 2 || !arcs.length) return points
  const bySegment = new Map<number, LineJumpArc[]>()
  for (const arc of arcs) {
    const list = bySegment.get(arc.segmentIndex)
    if (list) list.push(arc)
    else bySegment.set(arc.segmentIndex, [arc])
  }
  const result: PathPoint[] = [points[0]]
  for (let i = 0; i < points.length - 1; i++) {
    const segArcs = bySegment.get(i)
    if (segArcs) {
      for (const arc of segArcs) for (const pt of arc.points) result.push(pt)
    }
    result.push(points[i + 1])
  }
  return result
}

export class Line extends Object2D {
  private _pickingBuffer = 4
  name = '线段'
  override style: StandStyleType = {}
  override _style: StandStyle = new StandStyle()
  private _points: [number, number][] = []
  private _pathLabel?: PathLabelSpec
  private outline?: PathPoint[]
  private _arcTable?: PathArcTable
  private _labelPad?: number
  private routedPoints?: [number, number][]
  private jumpArcs?: LineJumpArc[]

  public override get tag() { return 'Line' }

  private _clearArcCache(): void { this.outline = undefined; this._arcTable = undefined; this._labelPad = undefined }

  constructor(attr: LineType = {}) {
    super()
    this._bindStyle()
    this.setOption(attr)
  }

  get pickingBuffer(): number { return this._pickingBuffer }
  set pickingBuffer(val: number) {
    if (this._pickingBuffer !== val) { this._pickingBuffer = val; this.markBoundsDirty() }
  }

  get pathLabel(): PathLabelSpec | undefined { return this._pathLabel }
  set pathLabel(val: PathLabelSpec | undefined) {
    this._pathLabel = val ? cloneJsonObject(val as unknown as Record<string, unknown>) as unknown as PathLabelSpec : undefined
    this._labelPad = undefined; this.markBoundsDirty(); this._notifyPaintDirty()
  }

  get points(): [number, number][] { return this._points }
  set points(val: [number, number][]) {
    this._points = Array.isArray(val) ? val : []
    this._clearArcCache()
    this.routedPoints = undefined
    this.markBoundsDirty()
  }

  override setOption(attr: LineType) {
    this._clearArcCache()
    if ('points' in attr) this.routedPoints = undefined
    super.setOption(attr)
    this.markBoundsDirty()
  }

  get pointCount() { return this._points.length }
  getPoints(): [number, number][] { return this._points.map(([x, y]) => [x, y]) }

  pointAt(index: number) {
    const point = this._points[index]
    return point && new Vector2(point[0], point[1])
  }

  moveEndpoint(end: 'start' | 'end', position: Vector2) {
    const point = this._points[end === 'start' ? 0 : this._points.length - 1]
    if (!point || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return false
    if (point[0] === position.x && point[1] === position.y) return false
    point[0] = position.x
    point[1] = position.y
    const hadRouted = Boolean(this.routedPoints?.length)
    this.routedPoints = undefined
    if (hadRouted) {
      this.jumpArcs = undefined
    } else if (this.jumpArcs?.length) {
      const affectedSegment = end === 'start' ? 0 : this._points.length - 2
      const remaining = this.jumpArcs.filter(arc => arc.segmentIndex !== affectedSegment)
      this.jumpArcs = remaining.length ? remaining : undefined
    }
    this._clearArcCache()
    this.markBoundsDirty()
    return true
  }

  getRoutedPoints(): [number, number][] | undefined {
    return this.routedPoints?.map(([x, y]) => [x, y])
  }

  setRoutedPoints(points?: [number, number][]) {
    const next = points && points.length >= 2 ? points : undefined
    if (samePoints(this.routedPoints, next)) return
    this.routedPoints = next
    this._clearArcCache()
    this.markBoundsDirty()
    this.computeBoundsBox()
  }

  getJumpArcs(): readonly LineJumpArc[] { return this.jumpArcs ?? [] }

  setJumpArcs(arcs?: LineJumpArc[]) {
    const next = arcs && arcs.length ? arcs : undefined
    if (sameJumpArcs(this.jumpArcs, next)) return
    this.jumpArcs = next
    this._clearArcCache()
    this.markBoundsDirty()
    this.computeBoundsBox()
  }

  forEachPoint(visit: (x: number, y: number, index: number) => void) {
    this._points.forEach((point, index) => visit(point[0], point[1], index))
  }

  forEachRenderPoint(visit: (x: number, y: number, index: number) => void) {
    this.basePoints.forEach((point, index) => visit(point[0], point[1], index))
  }

  private get basePoints() {
    return this.routedPoints?.length ? this.routedPoints : this._points
  }

  private get pathPoints() {
    if (this.userData.role === 'drawing') return this.outline ??= drawingPath(this.userData.pathKind ?? 'straight', this._points)
    const base = this.basePoints
    return this.jumpArcs?.length ? (this.outline ??= buildJumpPath(base, this.jumpArcs)) : base
  }

  forEachPathPoint(visit: (x: number, y: number) => void) {
    for (const [x, y] of this.pathPoints) visit(x, y)
  }

  get arcTable(): PathArcTable {
    return (this._arcTable ??= buildPolylineArcTable(this.pathPoints))
  }

  getPathLabelLocalPad(): number {
    if (!this._pathLabel?.text) return 0
    if (this._labelPad !== undefined) return this._labelPad
    const layout = layoutPathLabelGlyphs(this.arcTable, this._pathLabel, undefined, this.anchorWorldMatrixRef.elements)
    const base = this.getLocalContentBounds()
    if (!layout || base.minX > base.maxX) return (this._labelPad = 0)
    const lb = layout.bounds
    return (this._labelPad = Math.max(0, base.minX - lb.minX, lb.maxX - base.maxX, base.minY - lb.minY, lb.maxY - base.maxY))
  }

  setPoints(points: [number, number][]) {
    this._clearArcCache(); this.routedPoints = undefined
    this._points = points; this.markBoundsDirty(); this.computeBoundsBox()
  }

  addPoints(...rest: [number, number][]) {
    this._clearArcCache(); this.routedPoints = undefined
    this._points.push(...rest); this.markBoundsDirty(); this.computeBoundsBox()
  }

  replacePoints(i: number, n: number, ...rest: [number, number][]) {
    this._clearArcCache(); this.routedPoints = undefined
    this._points.splice(i, n, ...rest); this.markBoundsDirty(); this.computeBoundsBox()
  }

  tracePath(ctx: CanvasRenderingContext2D) {
    ctx.beginPath()
    const sc = this.getScene()
    const points =
      sc && shouldSkipJumpArcsForLod(sc.renderPassState.lod) && this.userData.role !== 'drawing'
        ? this.basePoints
        : this.pathPoints
    if (!points.length) return
    ctx.moveTo(points[0][0], points[0][1])
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1])
  }

  drawGeometry(ctx: CanvasRenderingContext2D) {
    if (this._points.length === 0) return
    const _style = this.applyStyle(ctx)
    this.tracePath(ctx)
    for (const method of _style.drawOrder) if (_style.hasPaint(method)) ctx[method]()
    if (this._pathLabel?.text) {
      const sc = this.getScene()
      const screenScale = sc && this.isEnableCamera ? Math.max(Math.abs(this.worldScale.x), Math.abs(this.worldScale.y)) * Math.abs(sc.camera.zoom) : 1
      const fallback = typeof _style.strokeStyle === 'string' ? _style.strokeStyle : '#183452'
      drawPathLabelOnCanvas(ctx, this.arcTable, this._pathLabel, fallback, sc?.themePalette, sc?.renderPassState.lod ?? 0, screenScale, this.anchorWorldMatrixRef.elements)
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    out.clear()
    const pts = this.pathPoints
    if (pts.length === 0) return out
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i]
      if (x < minX) minX = x; if (y < minY) minY = y
      if (x > maxX) maxX = x; if (y > maxY) maxY = y
    }
    out.min.set(minX, minY); out.max.set(maxX, maxY)
    return out
  }

  override expandTransformedContentBounds(target: Bounds, matrix: Matrix3): void {
    const pts = this.pathPoints
    for (let i = 0; i < pts.length; i++) target.expand(new Vector2(pts[i][0], pts[i][1]).applyMatrix3(matrix))
  }

  protected override _computeOwnBounds(): void {
    const points = this.pathPoints
    this._bounds.clear()
    if (points.length === 0) return
    const e = this.anchorWorldMatrixRef.elements
    const a = e[0], b = e[1], c = e[3], d = e[4], tx = e[6], ty = e[7]
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < points.length; i++) {
      const [x, y] = points[i]
      const wx = a * x + c * y + tx, wy = b * x + d * y + ty
      if (wx < minX) minX = wx; if (wy < minY) minY = wy
      if (wx > maxX) maxX = wx; if (wy > maxY) maxY = wy
    }
    const pad = this._pickingBuffer / 2
    const padX = pad * Math.hypot(a, c), padY = pad * Math.hypot(b, d)
    this._bounds.min.set(minX - padX, minY - padY)
    this._bounds.max.set(maxX + padX, maxY + padY)
  }

  override computeBoundsBox(updateParentBoundsBox = true) {
    this._clearArcCache()
    super.computeBoundsBox(updateParentBoundsBox)
  }

  /** 零分配标量拾取：世界空间直接计算点到折线段距离平方（0 Vector2 分配） */
  isPointInGraph(point: Vector2) {
    if (!this.isPointInBounds(point)) return false
    const pts = this.pathPoints
    const n = pts.length
    if (n < 2) return false
    const scene = this.getScene()
    if (!scene) return false
    const zoom = scene.camera?.zoom ?? 1
    if (!Number.isFinite(zoom) || zoom === 0) return false
    const tolPage = this._pickingBuffer + (this._style.lineWidth * zoom) * 0.5
    if (tolPage < 0) return false
    const tolWorld = tolPage / Math.abs(zoom)
    const tolWorldSq = tolWorld * tolWorld

    const e = this.anchorWorldMatrixRef.elements
    const m0 = e[0], m1 = e[1], m3 = e[3], m4 = e[4], m6 = e[6], m7 = e[7]
    const px = point.x, py = point.y
    let x1 = m0 * pts[0][0] + m3 * pts[0][1] + m6
    let y1 = m1 * pts[0][0] + m4 * pts[0][1] + m7

    for (let i = 1; i < n; i++) {
      const pt = pts[i]
      const x2 = m0 * pt[0] + m3 * pt[1] + m6
      const y2 = m1 * pt[0] + m4 * pt[1] + m7
      const cx = x2 - x1, cy = y2 - y1
      const ax = px - x1, ay = py - y1
      const lenSq = cx * cx + cy * cy
      let xx = x1, yy = y1
      if (lenSq !== 0) {
        const param = (ax * cx + ay * cy) / lenSq
        if (param > 1) { xx = x2; yy = y2 }
        else if (param >= 0) { xx = x1 + param * cx; yy = y1 + param * cy }
      }
      const dx = px - xx, dy = py - yy
      if (dx * dx + dy * dy <= tolWorldSq) return this
      x1 = x2; y1 = y2
    }
    return false
  }

  override toJSON() {
    const object = super.toJSON()
    object.points = this._points.map(([x, y]) => [x, y])
    if (this._pathLabel !== undefined) {
      object.pathLabel = cloneJsonObject(this._pathLabel as unknown as Record<string, unknown>)
    }
    return object
  }

  clone(): Line {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Line.one(data)
  }

  static one(data: IObject): Line { return new Line(data) }
}
