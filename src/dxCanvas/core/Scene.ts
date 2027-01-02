import { Bounds } from '../math/Bounds'
import { Vector2 } from '../math/Vector2'
import { clearTableTextCache } from '../objects/drawingTable'
import { Group } from '../objects/Group'
import type { Object2D } from '../objects/Object2D'
import { invalidateTextMeasureCache } from '../objects/Text'
import { CanvasPluginManager, type CanvasOverlayPlugin, type CanvasPlugin } from '../plugin/CanvasPlugin'
import { getDprScale } from '../utils'
import { Camera } from './Camera'
import { computeLayerDpr, DEFAULT_MAX_LAYER_PIXELS } from './LayerDpr'
import { RenderDecoratorPipeline, type SceneRenderDecorator } from './RenderDecorator'
import { SpatialHashGrid } from './SpatialHashGrid'
import { SvgRasterService } from './SvgRasterService'
import { ThemePaletteService } from './ThemePaletteService'

export type SceneType = {
  container: HTMLDivElement
  camera?: Camera
  autoCenter?: boolean
  maxDpr?: number | (() => number)
  maxPixels?: number | (() => number)
  beforeRender?: () => void
}

const VIEWPORT_CULL_MARGIN_PX = 64
const MIN_WORLD_CULL_MARGIN = 36

class Scene extends Group {
  private frame: number | null = null
  private pendingSize?: { width: number; height: number }
  private disposed = false
  private observer?: ResizeObserver
  private onFontsReady?: () => void
  readonly _spatialGrid = new SpatialHashGrid<Object2D>(this)
  readonly themePalette = new ThemePaletteService()
  readonly svgRasterService: SvgRasterService
  readonly _decorators = new RenderDecoratorPipeline()
  readonly _plugins = new CanvasPluginManager()
  container!: HTMLDivElement
  autoCenter = false
  maxDpr?: number | (() => number)
  maxPixels: number | (() => number) = DEFAULT_MAX_LAYER_PIXELS
  beforeRender?: () => void
  /** 视口外剔除安全包围盒（含 64px 屏幕边距，不影响对外暴露的精确视口 bounds） */
  readonly cullBounds = new Bounds()
  /** canvas 元素 */
  _canvas = document.createElement('canvas')
  /** canvas 上下文对象 */
  ctx: CanvasRenderingContext2D = this._canvas.getContext('2d') as CanvasRenderingContext2D
  /** 相机 */
  camera = new Camera()
  /** 是否自动清理画布 */
  autoClear = true
  /** 类型 */
  public override get tag() { return 'Scene' }
  /** 名称 */
  override name = '场景'
  dpr = getDprScale()

  get themeVersion(): number { return this.themePalette.version }

  constructor(attr: SceneType) {
    super()
    this.svgRasterService = new SvgRasterService(() => this.scheduleRender())
    this.setOption(attr)
    this._canvas.style.position = 'absolute'
    this._canvas.style.left = '0px'
    this._canvas.style.top = '0px'
    this._canvas.style.touchAction = 'none'
    if (getComputedStyle(this.container).position === 'static') this.container.style.position = 'relative'
    this.container.appendChild(this._canvas)
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    this.dpr = this.resolveEffectiveDpr(width, height)
    this.setViewPort(width, height)
    this.listen()
  }

  override get isEnableCamera() { return true }
  override get isHitBounds() { return true }

  get isDisposed(): boolean { return this.disposed }
  addDecorator(decorator: SceneRenderDecorator): () => void { return this.disposed ? () => {} : this._decorators.add(decorator, this) }
  removeDecorator(decorator: SceneRenderDecorator): boolean { return this._decorators.remove(decorator, this) }
  getDecorators(): readonly SceneRenderDecorator[] { return this._decorators.list }
  usePlugin(plugin: CanvasPlugin): () => void { return this.disposed ? () => {} : this._plugins.use(this, plugin) }
  mountOverlay(overlay: CanvasOverlayPlugin): () => void { return this.disposed ? () => {} : this._plugins.mountOverlay(this, overlay) }
  hasPlugin(pluginId: string): boolean { return !this.disposed && this._plugins.has(pluginId) }

  _notifySpatialNodeDirty(node: unknown): void { this._spatialGrid?.markNodeDirty(node as Object2D) }
  _markSpatialStructureDirty(): void { this._spatialGrid?.markStructureDirty() }

  private resolveEffectiveDpr(width = this.container?.clientWidth ?? 0, height = this.container?.clientHeight ?? 0): number {
    return computeLayerDpr(width, height, getDprScale(), { maxDpr: this.maxDpr, maxPixels: this.maxPixels })
  }

  setViewPort(width = 300, height = 150) {
    this.pendingSize = undefined
    if (width > 0 && height > 0) this.dpr = this.resolveEffectiveDpr(width, height)
    this._canvas.style.width = width + 'px'
    this._canvas.style.height = height + 'px'
    const pixels = this.bitmapSize(width, height)
    if (this._canvas.width !== pixels.width) this._canvas.width = pixels.width
    if (this._canvas.height !== pixels.height) this._canvas.height = pixels.height
  }

  private bitmapSize(width: number, height: number) {
    return { width: Math.trunc(width * this.dpr), height: Math.trunc(height * this.dpr) }
  }

  get viewPort() {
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

  /** 纯视觉排帧（不触发 beforeRender 预处理，供镜头纯平移/缩放及异步纹理就绪复用） */
  scheduleRender = () => {
    if (this.disposed || this.frame != null) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.drawFrame()
    })
  }

  render = () => {
    if (this.disposed) return
    this.beforeRender?.()
    this.scheduleRender()
  }

  /** 取消尚未触发的排队渲染并在当前帧立即同步重绘 */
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
    if (this.pendingSize) this.setViewPort(this.pendingSize.width, this.pendingSize.height)
    const { ctx, children, autoClear, camera } = this
    const { width, height } = this.viewPort
    if (this.svgRasterService?.active) {
      this.svgRasterService.notifyFrameStart(this.dpr, camera.zoom, camera.position.x, camera.position.y)
    }
    this._decorators?.runBeforeFrame(this, ctx)
    this._spatialGrid?.syncPaintOrder()
    this.computeBoundsBox()
    ctx.save()
    try {
      if (autoClear) ctx.clearRect(0, 0, width, height)
      ctx.scale(this.dpr, this.dpr)
      for (const obj of children) {
        ctx.save()
        try {
          if (obj.enableCamera) camera.transformInvert(ctx)
          obj.draw(ctx)
        } finally {
          ctx.restore()
        }
      }
      this._decorators?.runAfterFrame(this, ctx)
      this._plugins?.syncOverlays(this)
    } finally {
      ctx.restore()
    }
  }

  override computeBoundsBox = () => {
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

  getPageByClient(clientX: number, clientY: number) {
    const { left, top } = this.container.getBoundingClientRect()
    return new Vector2(clientX - left, clientY - top)
  }

  getWorldByPage(x: number, y: number): Vector2 {
    const { zoom, position } = this.camera
    return new Vector2(x, y).add(position).divideScalar(zoom)
  }

  getWorldByClient(clientX: number, clientY: number): Vector2 {
    return this.getWorldByPage(...this.getPageByClient(clientX, clientY).toArray())
  }

  getPageByWorld(x: number, y: number): Vector2 {
    const { zoom, position } = this.camera
    return new Vector2(x, y).multiplyScalar(zoom).sub(position)
  }

  getPageLenByWorld(x: number, y: number): Vector2 {
    return new Vector2(x, y).multiplyScalar(this.camera.zoom)
  }

  getWorldLenByPage(x: number, y: number): Vector2 {
    return new Vector2(x, y).divideScalar(this.camera.zoom)
  }

  /** 按世界坐标包围盒通过 128px 空间网格查询候选图元（按绘制顺序降序返回） */
  queryBounds(bounds: Bounds): Object2D[] {
    if (!this._spatialGrid) return []
    return this._spatialGrid.queryBounds(bounds)
  }

  /** 点位是否在图形中（优先走 128px 空间哈希网格，兼容 Group.call 裸调用回退） */
  override isPointInGraph(mp: Vector2): any {
    if (!this._spatialGrid) {
      const { children } = this
      for (let i = children.length - 1; i >= 0; i--) {
        const obj = children[i]
        if (!obj.visible || obj.locked || !obj.hittable) continue
        const hit = (obj as Group).isPointInGraph?.(mp)
        if (hit) return hit === true ? obj : hit
      }
      return null
    }

    const candidates = this._spatialGrid.queryPoint(mp.x, mp.y)
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i]
      if (!cand.visible || cand.locked || !cand.hittable) continue
      let cur = cand.parent
      let blocked = false
      let capture: Object2D | null = null
      while (cur && cur !== (this as unknown as Object2D)) {
        if (!cur.visible || cur.locked || !cur.hittable) {
          blocked = true
          break
        }
        if ((cur as Group).hitChildren === false) {
          capture = cur
        }
        cur = cur.parent
      }
      if (blocked) continue
      const hit = (cand as Group).isPointInGraph?.(mp)
      if (hit) {
        if (capture) return capture
        return hit === true ? cand : hit
      }
    }
    return null
  }

  override toJSON() {
    return super.toJSON()
  }

  resize = () => {
    if (this.disposed) return
    const width = this.container.clientWidth
    const height = this.container.clientHeight
    if (!width || !height) return
    const dpr = this.resolveEffectiveDpr(width, height)
    const { viewportWidth, viewportHeight } = this.viewPort
    if (width === viewportWidth && height === viewportHeight && dpr === this.dpr) return
    this.dpr = dpr
    this.pendingSize = { width, height }
    this.scheduleRender()
  }

  watchFonts(afterLayout: () => void) {
    this.onFontsReady = afterLayout
    document.fonts?.addEventListener('loadingdone', this.remeasure)
  }

  private remeasure = () => {
    if (this.disposed) return
    invalidateTextMeasureCache()
    clearTableTextCache()
    this.traverse(node => {
      if (node.tag === 'Text') node.markBoundsDirty()
    })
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

  override destroy() {
    this.disposed = true
    this.pendingSize = undefined
    if (this.onFontsReady) document.fonts?.removeEventListener('loadingdone', this.remeasure)
    this.onFontsReady = undefined
    this.observer?.disconnect()
    if (this.frame != null) cancelAnimationFrame(this.frame)
    window.removeEventListener('resize', this.resize)
    this._plugins?.clear(this)
    this._decorators?.clear(this)
    this.svgRasterService?.dispose()
    for (const obj of [...this.children]) obj.destroy()
    this.children = []
    this._spatialGrid?.clear()
    this.removeAllListeners()
    this._canvas.remove()
  }
}

export { Scene }
