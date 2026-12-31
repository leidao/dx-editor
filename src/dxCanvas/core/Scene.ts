/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-10-13 19:15:15
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-04 17:59:33
 */


import { Bounds } from "../math/Bounds";
import { Vector2 } from "../math/Vector2";
import { Group } from "../objects/Group";
import { invalidateTextMeasureCache } from "../objects/Text";
import { getDprScale } from "../utils";
import { Camera } from "./Camera";

type SceneType = {
  container: HTMLDivElement
  camera?: Camera
  autoCenter?: boolean
  maxDpr?: number | (() => number)
}

const VIEWPORT_CULL_MARGIN_PX = 64
const MIN_WORLD_CULL_MARGIN = 36

class Scene extends Group {
  private frame: number | null = null
  private pendingSize?: { width: number, height: number }
  private disposed = false
  private observer?: ResizeObserver
  private onFontsReady?: () => void
  maxDpr?: number | (() => number)
  /** 视口外剔除安全包围盒（含 64px 屏幕边距，不影响对外暴露的精确视口 bounds） */
  readonly cullBounds = new Bounds()
  /** canvas元素 */
  _canvas = document.createElement('canvas')
  /** canvas 上下文对象 */
  ctx: CanvasRenderingContext2D = this._canvas.getContext('2d') as CanvasRenderingContext2D
  /** 相机 */
  camera = new Camera()
  /** 是否自动清理画布 */
  autoClear = true
  /** 类型 */
  public get tag() { return 'Scene' }
  /** 名称 */
  name = '场景'
  dpr = getDprScale()
  constructor(attr: SceneType) {
    super()
    this.setOption(attr)
    this.dpr = this.resolveEffectiveDpr()
    this._canvas.style.position = 'absolute'
    this._canvas.style.left = '0px'
    this._canvas.style.top = '0px'
    this._canvas.style.touchAction = 'none'
    // Respect absolutely positioned editor and preview surfaces. Replacing their
    // positioning context can collapse the viewport to zero height.
    if (getComputedStyle(this.container).position === 'static') this.container.style.position = 'relative'
    this.container.appendChild(this._canvas)
    const width = this.container.clientWidth
    const height = this.container.clientHeight

    this.setViewPort(width, height)
    this.listen()
  }

  override get isEnableCamera() {
    return true
  }

  override get isHitBounds() {
    return true
  }

  private resolveEffectiveDpr(): number {
    const raw = getDprScale()
    const cap = typeof this.maxDpr === 'function' ? this.maxDpr() : this.maxDpr
    return typeof cap === 'number' && Number.isFinite(cap) && cap > 0 ? Math.min(raw, cap) : raw
  }

  /** 设置视口大小 */
  setViewPort(width = 300, height = 150) {
    this.pendingSize = undefined
    this._canvas.style.width = width + 'px'
    this._canvas.style.height = height + 'px'
    const pixels = this.bitmapSize(width, height)
    if (this._canvas.width !== pixels.width) this._canvas.width = pixels.width
    if (this._canvas.height !== pixels.height) this._canvas.height = pixels.height
  }
  private bitmapSize(width: number, height: number) {
    return { width: Math.trunc(width * this.dpr), height: Math.trunc(height * this.dpr) }
  }
  /** 获取视口大小 */
  get viewPort() {
    // Camera observers need the new projection before the next paint.
    if (this.pendingSize) {
      const { width, height } = this.pendingSize
      return { ...this.bitmapSize(width, height), viewportWidth: width, viewportHeight: height }
    }
    return {
      width: this._canvas.width,
      height: this._canvas.height,
      viewportWidth: this._canvas.clientWidth,
      viewportHeight: this._canvas.clientHeight
    }
  }

  // Drawing several objects or loading many SVGs in one tick only needs one frame.
  render = () => {
    if (this.disposed || this.frame != null) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.drawFrame()
    })
  }
  /** 取消尚未触发的排队渲染并在当前帧立即同步重绘（专供已在 rAF 回调内的动效/交互循环使用，防二次入队漏帧与双绘） */
  flushRender = () => {
    if (this.disposed) return
    if (this.frame != null) {
      cancelAnimationFrame(this.frame)
      this.frame = null
    }
    this.drawFrame()
  }
  drawFrame() {
      if (this.disposed) return
      // Changing either bitmap dimension clears it. Resize and paint in the same frame.
      if (this.pendingSize) this.setViewPort(this.pendingSize.width, this.pendingSize.height)
      const { ctx, children, autoClear, camera } = this
      const { width, height } = this.viewPort
      this.computeBoundsBox()
      ctx.save()
      autoClear && ctx.clearRect(0, 0, width, height)
      ctx.scale(this.dpr, this.dpr);
      // 渲染子对象
      for (const obj of children) {
        ctx.save()
         // 视图投影矩阵
         obj.enableCamera && camera.transformInvert(ctx)
        // 绘图
        obj.draw(ctx)
        ctx.restore()
      }
      ctx.restore()
  }

  computeBoundsBox = () => {
    const { bounds, cullBounds, viewPort } = this
    const v0 = this.getWorldByPage(0, 0)
    const v1 = this.getWorldByPage(viewPort.viewportWidth, viewPort.viewportHeight)
    bounds.min.set(Math.min(v0.x, v1.x), Math.min(v0.y, v1.y))
    bounds.max.set(Math.max(v0.x, v1.x), Math.max(v0.y, v1.y))
    const p0 = this.getWorldByPage(-VIEWPORT_CULL_MARGIN_PX, -VIEWPORT_CULL_MARGIN_PX)
    const p1 = this.getWorldByPage(
      viewPort.viewportWidth + VIEWPORT_CULL_MARGIN_PX,
      viewPort.viewportHeight + VIEWPORT_CULL_MARGIN_PX
    )
    cullBounds.min.set(
      Math.min(p0.x, p1.x, bounds.min.x - MIN_WORLD_CULL_MARGIN),
      Math.min(p0.y, p1.y, bounds.min.y - MIN_WORLD_CULL_MARGIN)
    )
    cullBounds.max.set(
      Math.max(p0.x, p1.x, bounds.max.x + MIN_WORLD_CULL_MARGIN),
      Math.max(p0.y, p1.y, bounds.max.y + MIN_WORLD_CULL_MARGIN)
    )
  }

  // page坐标指canvas坐标
  /* client坐标转page坐标 */
  getPageByClient(clientX: number, clientY: number) {
    const { container } = this
    const { left, top } = container.getBoundingClientRect()
    return new Vector2(clientX - left, clientY - top)
  }

  /* page坐标转世界坐标*/
  getWorldByPage(x: number, y: number): Vector2 {
    const {
      camera: { zoom, position }
    } = this
    return new Vector2(x, y).add(position).divideScalar(zoom)
  }
  /* client坐标转世界坐标*/
  getWorldByClient(clientX: number, clientY: number): Vector2 {
    return this.getWorldByPage(...this.getPageByClient(clientX, clientY).toArray())
  }

  /* 世界坐标转page坐标 */
  getPageByWorld(x: number, y: number): Vector2 {
    const {
      camera: { zoom, position }
    } = this
    return new Vector2(x, y).multiplyScalar(zoom).sub(position)
  }

  getPageLenByWorld(x: number, y: number): Vector2 {
    const { camera } = this
    return new Vector2(x, y).multiplyScalar(camera.zoom)
  }
  getWorldLenByPage(x: number, y: number): Vector2 {
    const { camera } = this
    return new Vector2(x, y).divideScalar(camera.zoom)
  }

  /** 点位是否在图形中 */
  isPointInGraph(mp: Vector2) {
    const { children } = this
    for (const obj of [...children].reverse()) {
      if (!obj.visible || obj.locked || !obj.hittable) continue
      const hit = obj.isPointInGraph(mp)
      if (hit) return hit === true ? obj : hit
    }
    return null
  }
  toJSON() {
    return super.toJSON()
  }

  resize = () => {
    if (this.disposed) return
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    if (!width || !height) return
    const dpr = this.resolveEffectiveDpr()
    const { viewportWidth, viewportHeight } = this.viewPort
    if (width === viewportWidth && height === viewportHeight && dpr === this.dpr) return
    this.dpr = dpr
    this.pendingSize = { width, height }
    this.render()
  }
  /** measureText can initially return fallback metrics while a bundled font loads. */
  watchFonts(afterLayout: () => void) {
    this.onFontsReady = afterLayout
    document.fonts?.addEventListener('loadingdone', this.remeasure)
  }

  private remeasure = () => {
    if (this.disposed) return
    invalidateTextMeasureCache()
    for (const child of this.children) {
      if (child.tag === 'Text' || child instanceof Group) child.computeBoundsBox(true)
    }
    this.onFontsReady?.()
    this.render()
  }

  listen() {
    window.addEventListener('resize', this.resize)
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.resize)
      this.observer.observe(this.container)
    }
  }
  destroy() {
    this.disposed = true
    this.pendingSize = undefined
    if (this.onFontsReady) document.fonts?.removeEventListener('loadingdone', this.remeasure)
    this.onFontsReady = undefined
    this.observer?.disconnect()
    if (this.frame != null) cancelAnimationFrame(this.frame)
    window.removeEventListener('resize', this.resize)
    for (const obj of [...this.children]) obj.destroy()
    this.children = []
    this.removeAllListeners()
    this._canvas.remove()
  }

}
export { Scene }
