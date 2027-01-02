import type { ViewportController } from '../controls/ViewportController'
import { createRenderSurface, type RenderSurface } from '../core/RenderSurface'
import type { Scene } from '../core/Scene'
import { ChildEvent } from '../event/ChildEvent'
import { OrbitEvent } from '../event/OrbitEvent'
import { getDprScale } from '../utils'
import type { CanvasOverlayPlugin, CanvasPlugin, CanvasPluginContext } from './CanvasPlugin'
import {
  computeContentSignature,
  computeMinimapViewportRect,
  computeThumbProjection,
  paintMinimapDisplayFrame,
  paintMinimapThumbnail,
  type ThumbProjection
} from './minimapThumb'

export interface MinimapOverlayOptions {
  hostElement?: HTMLElement | null
  width?: number
  height?: number
  thumbWidth?: number
  thumbHeight?: number
  debounceMs?: number
  theme?: 'light' | 'dark'
  viewportController?: ViewportController | null
  onNavigate?: (worldX: number, worldY: number, dragging: boolean) => void
}

export interface MinimapPointerLike {
  clientX: number
  clientY: number
  pointerId?: number
  button?: number
  preventDefault?: () => void
  stopPropagation?: () => void
}

export class MinimapOverlay implements CanvasPlugin, CanvasOverlayPlugin {
  readonly id = 'dx-minimap-overlay'
  private scene: Scene | null = null
  private hostEl: HTMLElement | null = null
  private ownsWrapper = false
  private wrapperEl: HTMLDivElement | null = null
  private canvasEl: HTMLCanvasElement | null = null
  private displayCtx: CanvasRenderingContext2D | null = null
  private thumbSurface: RenderSurface | null = null
  private pixelMask: Uint8Array | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private proj: ThumbProjection = { minX: 0, minY: 0, maxX: 1000, maxY: 700, scale: 0.14, offsetX: 10, offsetY: 10 }
  private hasInitialThumb = false
  private lastSignature = -1
  private lastThemeKey = ''
  private syncCamX = NaN
  private syncCamY = NaN
  private syncZoom = NaN
  private syncVpW = NaN
  private syncVpH = NaN
  private lastBaseCount = -1
  private dragging = false
  private activePointerId: number | null = null
  private grabOffsetWorldX = 0
  private grabOffsetWorldY = 0
  private disposed = false

  width: number
  height: number
  readonly thumbWidth: number
  readonly thumbHeight: number
  readonly debounceMs: number
  private explicitTheme?: 'light' | 'dark'
  viewportController: ViewportController | null
  onNavigate?: (worldX: number, worldY: number, dragging: boolean) => void

  thumbRenderCount = 0
  viewportRenderCount = 0
  lastThumbRenderMs = 0

  constructor(options: MinimapOverlayOptions = {}) {
    this.hostEl = options.hostElement ?? null
    this.width = Math.max(64, Math.trunc(options.width ?? 168))
    this.height = Math.max(48, Math.trunc(options.height ?? 116))
    this.thumbWidth = Math.max(64, Math.trunc(options.thumbWidth ?? 200))
    this.thumbHeight = Math.max(48, Math.trunc(options.thumbHeight ?? 140))
    this.debounceMs = Math.max(0, Math.trunc(options.debounceMs ?? 200))
    this.explicitTheme = options.theme
    this.viewportController = options.viewportController ?? null
    this.onNavigate = options.onNavigate
  }

  get canvas(): HTMLCanvasElement | null { return this.canvasEl }
  get projection(): Readonly<ThumbProjection> { return this.proj }

  install(context: CanvasPluginContext): () => void { return context.mountOverlay(this) }

  mount(scene: Scene, container: HTMLDivElement): () => void {
    this.disposed = false
    this.scene = scene
    this.thumbSurface = createRenderSurface(this.thumbWidth, this.thumbHeight)
    this.pixelMask = new Uint8Array(this.thumbWidth * this.thumbHeight)

    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const targetHost = this.hostEl ?? (() => {
        const wrap = document.createElement('div')
        wrap.className = 'dx-minimap-host'
        Object.assign(wrap.style, {
          position: 'absolute', right: '12px', bottom: '52px',
          width: `${this.width}px`, height: `${this.height}px`, zIndex: '18'
        })
        container.appendChild(wrap)
        this.wrapperEl = wrap
        this.ownsWrapper = true
        return wrap
      })()

      const cvs = document.createElement('canvas')
      cvs.className = 'dx-minimap-canvas'
      const dpr = Math.min(2, Math.max(1, getDprScale()))
      cvs.width = Math.trunc(this.width * dpr)
      cvs.height = Math.trunc(this.height * dpr)
      Object.assign(cvs.style, { width: `${this.width}px`, height: `${this.height}px`, display: 'block', touchAction: 'none', cursor: 'pointer' })
      targetHost.appendChild(cvs)
      this.canvasEl = cvs
      this.displayCtx = cvs.getContext('2d')
      this.toggleDomEvents(cvs, true)
    }

    scene.addEventListener(ChildEvent.ADD, this.onSceneTreeChanged)
    scene.addEventListener(ChildEvent.REMOVE, this.onSceneTreeChanged)
    this.viewportController?.addEventListener(OrbitEvent.CHANGE, this.onOrbitChanged)

    this.redrawThumbnail()
    this.redrawDisplay()
    this.snapshotCameraAndBase(scene)
    this.lastSignature = computeContentSignature(scene)
    this.lastThemeKey = this.resolveTheme(scene)
    return () => this.cleanupMount()
  }

  unmount(): void { this.cleanupMount() }

  setTheme(theme?: 'light' | 'dark'): void {
    this.explicitTheme = theme
    if (!this.scene || this.disposed) return
    const nextKey = this.resolveTheme(this.scene)
    if (nextKey !== this.lastThemeKey) {
      this.lastThemeKey = nextKey
      this.redrawThumbnail()
      this.redrawDisplay()
    }
  }

  notifyContentChanged(): void {
    if (!this.disposed && this.scene) this.scheduleDebouncedThumb()
  }

  syncViewportOnly(): void {
    if (this.disposed || !this.scene) return
    this.redrawDisplay()
  }

  sync(scene: Scene): void {
    if (this.disposed || scene !== this.scene) return
    const themeKey = this.resolveTheme(scene)
    if (!this.hasInitialThumb || themeKey !== this.lastThemeKey) {
      this.lastThemeKey = themeKey
      this.redrawThumbnail()
      this.redrawDisplay()
      this.snapshotCameraAndBase(scene)
      this.lastSignature = computeContentSignature(scene)
      return
    }
    const cam = scene.camera, vp = scene.viewPort
    const camMoved =
      cam.position.x !== this.syncCamX || cam.position.y !== this.syncCamY ||
      cam.zoom !== this.syncZoom || vp.viewportWidth !== this.syncVpW || vp.viewportHeight !== this.syncVpH

    const sig = computeContentSignature(scene)
    const baseChangedAtRest = !camMoved && scene.baseRenderCount !== this.lastBaseCount && this.lastBaseCount >= 0
    if (sig !== this.lastSignature || baseChangedAtRest) {
      this.lastSignature = sig
      this.scheduleDebouncedThumb()
    }
    this.snapshotCameraAndBase(scene)
    if (camMoved) this.redrawDisplay()
  }

  private readonly onSceneTreeChanged = () => { this.notifyContentChanged() }
  private readonly onOrbitChanged = () => { this.syncViewportOnly() }

  private scheduleDebouncedThumb(): void {
    if (this.debounceTimer !== null) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (this.disposed || !this.scene) return
      this.lastSignature = computeContentSignature(this.scene)
      this.redrawThumbnail()
      this.redrawDisplay()
    }, this.debounceMs)
  }

  private resolveTheme(scene: Scene): 'light' | 'dark' {
    return this.explicitTheme ?? (scene.themePalette?.theme === 'dark' ? 'dark' : 'light')
  }

  private snapshotCameraAndBase(scene: Scene): void {
    this.syncCamX = scene.camera.position.x
    this.syncCamY = scene.camera.position.y
    this.syncZoom = scene.camera.zoom
    this.syncVpW = scene.viewPort.viewportWidth
    this.syncVpH = scene.viewPort.viewportHeight
    this.lastBaseCount = scene.baseRenderCount
  }

  redrawThumbnail(): void {
    const scene = this.scene, surface = this.thumbSurface
    if (!scene || !surface || this.disposed) return
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.proj = computeThumbProjection(scene, this.thumbWidth, this.thumbHeight)
    paintMinimapThumbnail(surface.ctx, scene, this.proj, this.thumbWidth, this.thumbHeight, this.resolveTheme(scene) === 'dark', this.pixelMask)
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.lastThumbRenderMs = Math.max(0, t1 - t0)
    this.thumbRenderCount++
    this.hasInitialThumb = true
  }

  redrawDisplay(): void {
    if (!this.scene || this.disposed) return
    this.viewportRenderCount++
    if (!this.displayCtx || !this.canvasEl) return
    const vr = computeMinimapViewportRect(this.scene, this.proj, this.width, this.height, this.thumbWidth, this.thumbHeight)
    paintMinimapDisplayFrame(this.displayCtx, this.canvasEl, this.thumbSurface?.imageSource ?? null, vr, this.width, this.height, this.resolveTheme(this.scene) === 'dark')
  }

  private displayPointToWorld(localX: number, localY: number): { x: number; y: number } {
    const tx = (localX / Math.max(1, this.width)) * this.thumbWidth
    const ty = (localY / Math.max(1, this.height)) * this.thumbHeight
    const s = Math.max(1e-9, this.proj.scale)
    return { x: this.proj.minX + (tx - this.proj.offsetX) / s, y: this.proj.minY + (ty - this.proj.offsetY) / s }
  }

  private moveCameraCenterTo(worldX: number, worldY: number, isDrag: boolean): void {
    const scene = this.scene
    if (!scene) return
    const zoom = scene.camera.zoom || 1
    const vw = scene.viewPort.viewportWidth || 800, vh = scene.viewPort.viewportHeight || 600
    const nextCamX = worldX * zoom - vw * 0.5, nextCamY = worldY * zoom - vh * 0.5

    if (this.viewportController) {
      this.viewportController.cancelFly()
      scene.camera.position.set(nextCamX, nextCamY)
      this.viewportController.applyClamp()
      this.viewportController.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move'))
    } else {
      scene.camera.position.set(nextCamX, nextCamY)
    }
    this.onNavigate?.(worldX, worldY, isDrag)
    scene.scheduleRender?.()
    this.syncViewportOnly()
  }

  private resolveLocalCoords(ev: MinimapPointerLike): { x: number; y: number } {
    const rect = this.canvasEl?.getBoundingClientRect?.()
    if (rect && rect.width > 0 && rect.height > 0) {
      return { x: ((ev.clientX - rect.left) / rect.width) * this.width, y: ((ev.clientY - rect.top) / rect.height) * this.height }
    }
    return { x: ev.clientX, y: ev.clientY }
  }

  readonly handlePointerDown = (ev: MinimapPointerLike): boolean => {
    if (this.disposed || !this.scene || (ev.button !== undefined && ev.button !== 0)) return false
    ev.preventDefault?.(); ev.stopPropagation?.()
    const local = this.resolveLocalCoords(ev)
    const world = this.displayPointToWorld(local.x, local.y)
    const vr = computeMinimapViewportRect(this.scene, this.proj, this.width, this.height, this.thumbWidth, this.thumbHeight)
    const hitBox = local.x >= vr.x && local.x <= vr.x + vr.w && local.y >= vr.y && local.y <= vr.y + vr.h
    this.dragging = true
    this.activePointerId = ev.pointerId ?? null
    if (ev.pointerId !== undefined) this.canvasEl?.setPointerCapture?.(ev.pointerId)
    if (hitBox) {
      this.grabOffsetWorldX = world.x - vr.worldCx
      this.grabOffsetWorldY = world.y - vr.worldCy
    } else {
      this.grabOffsetWorldX = 0; this.grabOffsetWorldY = 0
      this.moveCameraCenterTo(world.x, world.y, false)
    }
    return true
  }

  readonly handlePointerMove = (ev: MinimapPointerLike): boolean => {
    if (!this.dragging || this.disposed || !this.scene) return false
    if (this.activePointerId !== null && ev.pointerId !== undefined && ev.pointerId !== this.activePointerId) return false
    ev.preventDefault?.(); ev.stopPropagation?.()
    const local = this.resolveLocalCoords(ev)
    const world = this.displayPointToWorld(local.x, local.y)
    this.moveCameraCenterTo(world.x - this.grabOffsetWorldX, world.y - this.grabOffsetWorldY, true)
    return true
  }

  readonly handlePointerUp = (ev?: MinimapPointerLike): boolean => {
    if (!this.dragging) return false
    ev?.preventDefault?.(); ev?.stopPropagation?.()
    if (this.activePointerId !== null) {
      try { this.canvasEl?.releasePointerCapture?.(this.activePointerId) } catch { /* ignore */ }
    }
    this.dragging = false
    this.activePointerId = null
    return true
  }

  private toggleDomEvents(cvs: HTMLCanvasElement, on: boolean): void {
    const fn = on ? cvs.addEventListener.bind(cvs) : cvs.removeEventListener.bind(cvs)
    fn('pointerdown', this.handlePointerDown as unknown as EventListener)
    fn('pointermove', this.handlePointerMove as unknown as EventListener)
    fn('pointerup', this.handlePointerUp as unknown as EventListener)
    fn('pointercancel', this.handlePointerUp as unknown as EventListener)
  }

  private cleanupMount(): void {
    if (this.debounceTimer !== null) { clearTimeout(this.debounceTimer); this.debounceTimer = null }
    this.dragging = false
    this.activePointerId = null
    if (this.scene) {
      this.scene.removeEventListener(ChildEvent.ADD, this.onSceneTreeChanged)
      this.scene.removeEventListener(ChildEvent.REMOVE, this.onSceneTreeChanged)
    }
    this.viewportController?.removeEventListener(OrbitEvent.CHANGE, this.onOrbitChanged)
    if (this.canvasEl) {
      this.toggleDomEvents(this.canvasEl, false)
      this.canvasEl.width = 0; this.canvasEl.height = 0
      this.canvasEl.remove?.(); this.canvasEl = null
    }
    if (this.ownsWrapper && this.wrapperEl) {
      this.wrapperEl.remove?.(); this.wrapperEl = null; this.ownsWrapper = false
    }
    this.displayCtx = null
    this.thumbSurface?.dispose(); this.thumbSurface = null
    this.pixelMask = null; this.hasInitialThumb = false; this.scene = null
  }

  destroy(): void { this.disposed = true; this.cleanupMount() }
}
