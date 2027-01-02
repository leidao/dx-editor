import { AnimationScheduler } from '../animation/AnimationScheduler'
import { Bounds } from '../math/Bounds'
import { Vector2 } from '../math/Vector2'
import { clearTableTextCache } from '../objects/drawingTable'
import { Group } from '../objects/Group'
import type { Object2D } from '../objects/Object2D'
import { invalidateTextMeasureCache } from '../objects/Text'
import { CanvasPluginManager, type CanvasOverlayPlugin, type CanvasPlugin } from '../plugin/CanvasPlugin'
import { getDprScale } from '../utils'
import { Camera } from './Camera'
import { DirtyRectTracker, type DirtyFrameContext } from './DirtyRectTracker'
import { computeLayerDpr, DEFAULT_MAX_LAYER_PIXELS } from './LayerDpr'
import { createDefaultRenderPassState, resolveLodLevel, type RenderPassState } from './LodPolicy'
import { OverlaySurface, type OverlayMode } from './OverlaySurface'
import { RenderDecoratorPipeline, type SceneRenderDecorator } from './RenderDecorator'
import { executeSceneBaseAndOverlayPass, executeSceneOverlayPass, isSceneBaseClean } from './SceneRenderPass'
import { SpatialHashGrid } from './SpatialHashGrid'
import { SvgRasterService } from './SvgRasterService'
import { ThemePaletteService } from './ThemePaletteService'

export type SceneType = {
  container: HTMLDivElement
  camera?: Camera
  autoCenter?: boolean
  maxDpr?: number | (() => number)
  maxPixels?: number | (() => number)
  overlay?: OverlayMode
  overlayMaxDpr?: number | (() => number)
  overlayRenderer?: (ctx: CanvasRenderingContext2D, scene: Scene) => void
  beforeRender?: () => void
}

const VIEWPORT_CULL_MARGIN_PX = 64
const MIN_WORLD_CULL_MARGIN = 36

class Scene extends Group {
  private frame: number | null = null
  private overlayFrame: number | null = null
  private pendingSize?: { width: number; height: number }
  private disposed = false
  private observer?: ResizeObserver
  private onFontsReady?: () => void
  private _recordingFullFrame = false
  private _activeFrameCtx?: DirtyFrameContext
  readonly _spatialGrid = new SpatialHashGrid<Object2D>(this)
  readonly themePalette = new ThemePaletteService()
  readonly svgRasterService: SvgRasterService
  readonly _decorators = new RenderDecoratorPipeline()
  readonly _plugins = new CanvasPluginManager()
  readonly scheduler = new AnimationScheduler()
  readonly dirtyTracker = new DirtyRectTracker()
  readonly _overlaySurface = new OverlaySurface()
  readonly renderPassState: RenderPassState = createDefaultRenderPassState(1, 1)
  container!: HTMLDivElement
  autoCenter = false
  maxDpr?: number | (() => number)
  maxPixels: number | (() => number) = DEFAULT_MAX_LAYER_PIXELS
  overlay: OverlayMode = false
  overlayMaxDpr?: number | (() => number)
  overlayRenderer?: (ctx: CanvasRenderingContext2D, scene: Scene) => void
  beforeRender?: () => void
  baseRenderCount = 0
  overlayRenderCount = 0
  lastPassWasPartial = false
  readonly cullBounds = new Bounds()
  _canvas = document.createElement('canvas')
  ctx: CanvasRenderingContext2D = this._canvas.getContext('2d') as CanvasRenderingContext2D
  camera = new Camera()
  autoClear = true
  public override get tag() { return 'Scene' }
  override name = '场景'
  dpr = getDprScale()

  get themeVersion(): number { return this.themePalette.version }
  get overlayCanvas(): HTMLCanvasElement | null { return this._overlaySurface.canvas }
  get overlayCtx(): CanvasRenderingContext2D | null { return this._overlaySurface.ctx }
  get overlayDpr(): number { return this._overlaySurface.dpr }
  get hasPendingBaseRender(): boolean {
    return this.frame !== null || this.pendingSize !== undefined || !isSceneBaseClean(this)
  }

  constructor(attr: SceneType) {
    super()
    this.svgRasterService = new SvgRasterService(() => { this.markFullRedraw(); this.scheduleRender() })
    this.setOption(attr as unknown as Record<string, unknown>)
    this._canvas.style.position = 'absolute'
    this._canvas.style.left = '0px'
    this._canvas.style.top = '0px'
    this._canvas.style.touchAction = 'none'
    if (getComputedStyle(this.container).position === 'static') this.container.style.position = 'relative'
    this.container.appendChild(this._canvas)
    const width = this.container.clientWidth, height = this.container.clientHeight
    this.dpr = this.resolveEffectiveDpr(width, height)
    this.setViewPort(width, height)
    this.listen()
  }

  override get isEnableCamera() { return true }
  override get isHitBounds() { return true }
  get isDisposed(): boolean { return this.disposed }

  get decorators(): readonly SceneRenderDecorator[] { return this._decorators.list }
  addDecorator(decorator: SceneRenderDecorator): () => void {
    if (this.disposed) return () => {}
    this.markFullRedraw(); const off = this._decorators.add(decorator, this)
    return () => { this.markFullRedraw(); off() }
  }
  removeDecorator(decorator: SceneRenderDecorator): boolean { this.markFullRedraw(); return this._decorators.remove(decorator, this) }
  getDecorators(): readonly SceneRenderDecorator[] { return this._decorators.list }
  usePlugin(plugin: CanvasPlugin): () => void { return this.disposed ? () => {} : this._plugins.use(this, plugin) }
  mountOverlay(overlay: CanvasOverlayPlugin): () => void { return this.disposed ? () => {} : this._plugins.mountOverlay(this, overlay) }
  hasPlugin(pluginId: string): boolean { return !this.disposed && this._plugins.has(pluginId) }

  setOverlayEnabled(mode: OverlayMode, overlayMaxDpr?: number | (() => number)): void {
    if (this.disposed) return
    this.overlay = mode
    if (overlayMaxDpr !== undefined) this.overlayMaxDpr = overlayMaxDpr
    const { viewportWidth, viewportHeight } = this.viewPort
    this._overlaySurface.configure(mode, this.container, viewportWidth, viewportHeight, this.dpr, this.maxPixels, this.overlayMaxDpr)
    this.markFullRedraw()
  }

  setOverlayRenderer(renderer?: (ctx: CanvasRenderingContext2D, scene: Scene) => void): void {
    this.overlayRenderer = renderer
  }
  setInteractive(active: boolean): void {
    const next = Boolean(active)
    if (this.renderPassState.interactive === next) return
    const prevLod = this.renderPassState.lod
    this.renderPassState.interactive = next
    const nextLod = resolveLodLevel(this.camera.zoom, next)
    this.renderPassState.lod = nextLod
    if (!next && prevLod !== nextLod) { this.markFullRedraw(); this.scheduleRender() }
  }

  markFullRedraw(): void {
    this.dirtyTracker?.markFullRedraw()
    this._overlaySurface?.invalidateBaseCache()
  }
  markFullFrameEffect(): void {
    this.dirtyTracker?.markCrossScreenEffect()
    this._overlaySurface?.invalidateBaseCache()
  }
  invalidateBaseLayer(): void { this.markFullRedraw() }

  _notifySpatialNodeDirty(node: unknown): void {
    this._spatialGrid?.markNodeDirty(node as Object2D)
    this.dirtyTracker?.markNodeDirty(node as Object2D)
    this._overlaySurface?.invalidateBaseCache()
  }
  _notifyNodePaintDirty(node: unknown): void {
    this.dirtyTracker?.markNodeDirty(node as Object2D)
    this._overlaySurface?.invalidateBaseCache()
  }
  _notifyNodeRemoved(node: unknown): void {
    this.dirtyTracker?.markNodeRemoved(node as Object2D)
    this._overlaySurface?.invalidateBaseCache()
  }
  _markSpatialStructureDirty(): void {
    this._spatialGrid?.markStructureDirty()
    this.markFullRedraw()
  }
  _recordPaintedNode(node: Object2D): void {
    if (this._recordingFullFrame && this._activeFrameCtx) this.dirtyTracker.recordPaintedNode(node, this._activeFrameCtx)
  }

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
    this._overlaySurface?.configure(this.overlay, this.container, width, height, this.dpr, this.maxPixels, this.overlayMaxDpr)
    this.markFullRedraw()
  }

  private bitmapSize(width: number, height: number) {
    return { width: Math.trunc(width * this.dpr), height: Math.trunc(height * this.dpr) }
  }

  get viewPort() {
    if (this.pendingSize) {
      const { width, height } = this.pendingSize
      return { ...this.bitmapSize(width, height), viewportWidth: width, viewportHeight: height }
    }
    return { width: this._canvas.width, height: this._canvas.height, viewportWidth: this._canvas.clientWidth, viewportHeight: this._canvas.clientHeight }
  }

  scheduleRender = () => {
    if (this.disposed || this.frame != null) return
    this.frame = requestAnimationFrame(() => { this.frame = null; this.drawFrame() })
  }
  render = () => {
    if (this.disposed) return
    this.beforeRender?.()
    this.scheduleRender()
  }
  flushRender = () => {
    if (this.disposed) return
    if (this.frame != null) { cancelAnimationFrame(this.frame); this.frame = null }
    if (this.overlayFrame != null) { cancelAnimationFrame(this.overlayFrame); this.overlayFrame = null }
    this.drawFrame()
  }
  scheduleOverlayRender = () => {
    if (this.disposed || this.frame != null || this.overlayFrame != null) return
    this.overlayFrame = requestAnimationFrame(() => { this.overlayFrame = null; this.drawOverlayFrame() })
  }
  flushOverlayRender = () => {
    if (this.disposed) return
    if (this.overlayFrame != null) { cancelAnimationFrame(this.overlayFrame); this.overlayFrame = null }
    if (this.frame != null) { this.flushRender(); return }
    this.drawOverlayFrame()
  }

  drawOverlayFrame(): void {
    if (this.disposed) return
    if (this.pendingSize) this.setViewPort(this.pendingSize.width, this.pendingSize.height)
    executeSceneOverlayPass(this)
  }

  drawFrame() {
    if (this.disposed) return
    if (this.pendingSize) this.setViewPort(this.pendingSize.width, this.pendingSize.height)
    executeSceneBaseAndOverlayPass(this, (rec, ctx) => {
      this._recordingFullFrame = rec
      this._activeFrameCtx = ctx
    })
  }

  override computeBoundsBox = () => {
    const { bounds, cullBounds, viewPort } = this
    const v0 = this.getWorldByPage(0, 0), v1 = this.getWorldByPage(viewPort.viewportWidth, viewPort.viewportHeight)
    bounds.min.set(Math.min(v0.x, v1.x), Math.min(v0.y, v1.y))
    bounds.max.set(Math.max(v0.x, v1.x), Math.max(v0.y, v1.y))
    const p0 = this.getWorldByPage(-VIEWPORT_CULL_MARGIN_PX, -VIEWPORT_CULL_MARGIN_PX)
    const p1 = this.getWorldByPage(viewPort.viewportWidth + VIEWPORT_CULL_MARGIN_PX, viewPort.viewportHeight + VIEWPORT_CULL_MARGIN_PX)
    cullBounds.min.set(Math.min(p0.x, p1.x, bounds.min.x - MIN_WORLD_CULL_MARGIN), Math.min(p0.y, p1.y, bounds.min.y - MIN_WORLD_CULL_MARGIN))
    cullBounds.max.set(Math.max(p0.x, p1.x, bounds.max.x + MIN_WORLD_CULL_MARGIN), Math.max(p0.y, p1.y, bounds.max.y + MIN_WORLD_CULL_MARGIN))
  }

  getPageByClient(clientX: number, clientY: number) {
    const { left, top } = this.container.getBoundingClientRect()
    return new Vector2(clientX - left, clientY - top)
  }
  getWorldByPage(x: number, y: number): Vector2 { return new Vector2(x, y).add(this.camera.position).divideScalar(this.camera.zoom) }
  getWorldByClient(clientX: number, clientY: number): Vector2 { return this.getWorldByPage(...this.getPageByClient(clientX, clientY).toArray()) }
  getPageByWorld(x: number, y: number): Vector2 { return new Vector2(x, y).multiplyScalar(this.camera.zoom).sub(this.camera.position) }
  getPageLenByWorld(x: number, y: number): Vector2 { return new Vector2(x, y).multiplyScalar(this.camera.zoom) }
  getWorldLenByPage(x: number, y: number): Vector2 { return new Vector2(x, y).divideScalar(this.camera.zoom) }
  queryBounds(bounds: Bounds): Object2D[] { return this._spatialGrid ? this._spatialGrid.queryBounds(bounds) : [] }

  override isPointInGraph(mp: Vector2): any {
    if (!this._spatialGrid) {
      for (let i = this.children.length - 1; i >= 0; i--) {
        const obj = this.children[i]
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
      let cur = cand.parent, blocked = false, capture: Object2D | null = null
      while (cur && cur !== (this as unknown as Object2D)) {
        if (!cur.visible || cur.locked || !cur.hittable || !(cur as Group).isWorldPointInClip(mp)) { blocked = true; break }
        if ((cur as Group).hitChildren === false) capture = cur
        cur = cur.parent
      }
      if (blocked) continue
      const hit = (cand as Group).isPointInGraph?.(mp)
      if (hit) return capture ?? (hit === true ? cand : hit)
    }
    return null
  }

  override toJSON() { return super.toJSON() }

  resize = () => {
    if (this.disposed) return
    const width = this.container.clientWidth, height = this.container.clientHeight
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
    this.traverse(node => { if (node.tag === 'Text') node.markBoundsDirty() })
    for (const child of this.children) if (child.tag === 'Text' || child instanceof Group) child.computeBoundsBox(true)
    this.markFullRedraw()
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
    if (this.overlayFrame != null) cancelAnimationFrame(this.overlayFrame)
    window.removeEventListener('resize', this.resize)
    this.scheduler?.destroy()
    this._plugins?.clear(this)
    this._decorators?.clear(this)
    this.svgRasterService?.dispose()
    for (const obj of [...this.children]) obj.destroy()
    this.children = []
    this._spatialGrid?.clear()
    this.dirtyTracker?.clear()
    this._overlaySurface?.destroy()
    this.removeAllListeners()
    this._canvas.remove()
  }
}

export { Scene }
