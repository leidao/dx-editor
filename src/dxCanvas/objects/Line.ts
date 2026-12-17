/*
 * @Description: 线段
 * @Author: ldx
 * @Date: 2023-11-15 12:21:19
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 13:51:23
 */
import { generateUUID } from '../math'
import { Vector2 } from '../math/Vector2'
import { StandStyle, StandStyleType } from '../style/StandStyle'
import { Creator } from '../utils'
import { IObject, Object2D, Object2DType } from './Object2D'
import { distancePointToLineSegment } from './ObjectUtils'
import { drawingPath, type PathPoint } from './drawingPath'

export type LineType = Object2DType & {
  style?: StandStyleType
  hoverStyle?: StandStyleType
  selectStyle?: StandStyleType
  points?: [number, number][]
  pickingBuffer?: number
}

export class Line extends Object2D {
  /** 图层拾取缓存机制，如 1px 宽度的线鼠标很难拾取(点击)到, 通过设置该参数可扩大拾取的范围 */
  pickingBuffer = 4
  name = '线段'
  style: StandStyleType = {}
  _style: StandStyle = new StandStyle()
  private points: [number, number][] = []
  private outline?: PathPoint[]
  /** 类型 */
  public get tag() { return 'Line' }
  constructor(attr: LineType = {}) {
    super()
    this.setOption(attr)
  }

  /* 属性设置 */
  setOption(attr: LineType) {
    this.outline = undefined
    for (const [key, val] of Object.entries(attr)) {
      switch (key) {
        case 'position':
        case 'scale':
          this[key].fromArray(val)
          break
        case 'tag':
          break
        default:
          this[key] = val
      }
    }
  }

  get pointCount() { return this.points.length }

  /** 复制点位 */
  getPoints(): [number, number][] {
    return this.points.map(([x, y]) => [x, y])
  }
  pointAt(index: number) {
    const point = this.points[index]
    return point && new Vector2(point[0], point[1])
  }
  /** 更新运行副本的端点。调用方在同帧的全部端点就位后统一刷新边界。 */
  moveEndpoint(end: 'start' | 'end', position: Vector2) {
    const point = this.points[end === 'start' ? 0 : this.points.length - 1]
    if (!point || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return false
    if (point[0] === position.x && point[1] === position.y) return false
    point[0] = position.x
    point[1] = position.y
    this.outline = undefined
    return true
  }
  /** 只读遍历坐标，避免绘制手柄时逐帧复制整条线路。 */
  forEachPoint(visit: (x: number, y: number, index: number) => void) {
    this.points.forEach((point, index) => visit(point[0], point[1], index))
  }
  private get pathPoints() {
    if (this.userData.role !== 'drawing') return this.points
    return this.outline ??= drawingPath(this.userData.pathKind, this.points)
  }
  forEachPathPoint(visit: (x: number, y: number) => void) {
    for (const [x, y] of this.pathPoints) visit(x, y)
  }
  setPoints(points: [number, number][]) {
    this.outline = undefined
    this.points = points
    this.computeBoundsBox()
  }
  /** 追加点位 */
  addPoints(...rest: [number, number][]) {
    this.outline = undefined
    this.points.push(...rest)
    this.computeBoundsBox()
  }
  /** 替换坐标 */
  replacePoints(i: number, n: number, ...rest: [number, number][]) {
    this.outline = undefined
    const { points } = this
    points.splice(i, n, ...rest)
    this.computeBoundsBox()
  }
  /** 设计描边和流动虚线共用当前折线，不复制路径。 */
  tracePath(ctx: CanvasRenderingContext2D) {
    ctx.beginPath()
    const points = this.pathPoints
    if (!points.length) return
    ctx.moveTo(points[0][0], points[0][1])
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1])
  }
  /* 绘图 */
  drawShape(ctx: CanvasRenderingContext2D) {
    const { points } = this
    if (points.length === 0) return
    // 应用样式
    const _style = this.applyStyle(ctx)
    // 绘制图像
    this.tracePath(ctx)
    for (const method of _style.drawOrder) {
      _style[`${method}Style`] &&
        ctx[method]();
    }
  }
  /** 获取包围盒数据 */
  computeBoundsBox(updateParentBoundsBox = true) {
    const points = this.pathPoints
    const {
      bounds: { min, max },
      pickingBuffer
    } = this
    // 根据点计算边界
    this.bounds.clear()
    if (points.length === 0) {
      updateParentBoundsBox && this.parent?.computeBoundsBox()
      return
    }
    const matrix = this.worldMatrix
    for (const [x, y] of points) {
      this.bounds.expand(new Vector2(x, y).applyMatrix3(matrix))
    }
    const [a, b, , c, d] = matrix.elements
    const pad = pickingBuffer / 2
    const padX = pad * Math.hypot(a, c)
    const padY = pad * Math.hypot(b, d)
    min.x -= padX
    min.y -= padY
    max.x += padX
    max.y += padY
    updateParentBoundsBox && this.parent?.computeBoundsBox()
  }
  /** 点位是否在图形中 */
  isPointInGraph(point: Vector2) {
    const isPointInBounds = this.isPointInBounds(point)
    if (isPointInBounds) {
      const { pickingBuffer } = this
      const scene = this.getScene()
      if (!scene) return false
      // 计算线宽，包围盒计算时需要考虑线宽
      const len = this._style.lineWidth * scene.camera.zoom / 2
      const matrix = this.worldMatrix
      const worldPoint = this.pathPoints.map(([x, y]) => new Vector2(x, y).applyMatrix3(matrix))
      for (let i = 0; i < worldPoint.length - 1; i++) {
        const p1 = worldPoint[i]
        const p2 = worldPoint[i + 1]
        // 这里转成像素来判断，鼠标范围更精确
        const distance = distancePointToLineSegment(scene.getPageByWorld(point.x, point.y), scene.getPageByWorld(p1.x, p1.y), scene.getPageByWorld(p2.x, p2.y))
        if (Math.abs(distance) <= pickingBuffer + len) {
          return this
        }
      }
    }
    return false
  }

  toJSON() {
    const object = super.toJSON();
    object.points = JSON.parse(JSON.stringify(this.points))
    // object.style = JSON.parse(JSON.stringify(this.style))
    return object
  }
  clone(): Line {
    const data = this.toJSON()
    data.uuid = generateUUID()
    return Line.one(data)
  }
  static one(data: IObject): Line {
    return new Line(data)
  }
}

Creator.register(Line)
