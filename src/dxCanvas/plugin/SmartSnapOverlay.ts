import type { Camera } from '../core/Camera'
import type { WorldRect } from '../core/LodPolicy'
import type { Scene } from '../core/Scene'
import { getDprScale } from '../utils'
import type { CanvasOverlayPlugin, CanvasPlugin, CanvasPluginContext } from './CanvasPlugin'
import {
  paintSmartSnapGuides,
  queryNearbySnapNeighbors,
  SMART_SNAP_DEFAULT_THRESHOLD_PX,
  SMART_SNAP_MAX_GUIDES,
  SMART_SNAP_MAX_NEIGHBORS,
  solveSnapAlignment,
  type SmartSnapQueryOptions,
  type SnapAxis,
  type SnapDistanceBadge,
  type SnapGuideKind,
  type SnapGuideLine
} from './smartSnapSolver'

export {
  SMART_SNAP_DEFAULT_THRESHOLD_PX,
  SMART_SNAP_MAX_GUIDES,
  SMART_SNAP_MAX_NEIGHBORS,
  type SmartSnapQueryOptions,
  type SnapAxis,
  type SnapDistanceBadge,
  type SnapGuideKind,
  type SnapGuideLine
}

export interface SmartSnapResult {
  readonly dx: number
  readonly dy: number
  readonly snappedX: boolean
  readonly snappedY: boolean
  readonly guides: readonly SnapGuideLine[]
  readonly badges: readonly SnapDistanceBadge[]
  readonly neighborCount: number
}

export interface SmartSnapOverlayOptions {
  enabled?: boolean
  compactMode?: boolean
  thresholdPx?: number
  maxNeighbors?: number
  theme?: 'light' | 'dark'
  mountDomCanvas?: boolean
}

const ZERO_RESULT: SmartSnapResult = {
  dx: 0,
  dy: 0,
  snappedX: false,
  snappedY: false,
  guides: [],
  badges: [],
  neighborCount: 0
}

export class SmartSnapOverlay implements CanvasPlugin, CanvasOverlayPlugin {
  readonly id = 'dx-smart-snap-overlay'
  private scene: Scene | null = null
  private canvasEl: HTMLCanvasElement | null = null
  private overlayCtx: CanvasRenderingContext2D | null = null
  private activeGuides: SnapGuideLine[] = []
  private activeBadges: SnapDistanceBadge[] = []
  private disposed = false

  enabled: boolean
  compactMode: boolean
  thresholdPx: number
  readonly maxNeighbors: number
  theme?: 'light' | 'dark'
  readonly mountDomCanvas: boolean
  lastNeighborCount = 0

  constructor(options: SmartSnapOverlayOptions = {}) {
    this.enabled = options.enabled ?? true
    this.compactMode = options.compactMode ?? false
    this.thresholdPx = options.thresholdPx ?? SMART_SNAP_DEFAULT_THRESHOLD_PX
    this.maxNeighbors = Math.min(SMART_SNAP_MAX_NEIGHBORS, Math.max(1, Math.trunc(options.maxNeighbors ?? SMART_SNAP_MAX_NEIGHBORS)))
    this.theme = options.theme
    this.mountDomCanvas = options.mountDomCanvas ?? true
  }

  get guides(): readonly SnapGuideLine[] { return this.activeGuides }
  get badges(): readonly SnapDistanceBadge[] { return this.activeBadges }
  get hasActiveGuides(): boolean { return this.activeGuides.length > 0 }

  install(context: CanvasPluginContext): () => void {
    return context.mountOverlay(this)
  }

  mount(scene: Scene, container: HTMLDivElement): () => void {
    this.disposed = false
    this.scene = scene
    if (this.mountDomCanvas && typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const cvs = document.createElement('canvas')
      cvs.className = 'dx-smart-snap-canvas'
      cvs.style.position = 'absolute'
      cvs.style.left = '0px'
      cvs.style.top = '0px'
      cvs.style.pointerEvents = 'none'
      cvs.style.zIndex = '16'
      cvs.setAttribute?.('aria-hidden', 'true')
      container.appendChild(cvs)
      this.canvasEl = cvs
      this.overlayCtx = cvs.getContext('2d')
      this.syncCanvasSize(scene)
    }
    return () => this.cleanupMount()
  }

  unmount(): void { this.cleanupMount() }

  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled)
    if (!this.enabled) this.clear()
  }

  setCompactMode(compact: boolean): void {
    this.compactMode = Boolean(compact)
    if (this.compactMode && this.activeBadges.length > 0) {
      this.activeBadges = []
      this.repaintOverlay()
    }
  }

  sync(scene: Scene): void {
    if (this.disposed || scene !== this.scene) return
    this.syncCanvasSize(scene)
    if (this.activeGuides.length > 0) this.repaintOverlay()
  }

  clear(): void {
    const hadAny = this.activeGuides.length > 0 || this.activeBadges.length > 0
    this.activeGuides = []
    this.activeBadges = []
    this.lastNeighborCount = 0
    if (hadAny) this.repaintOverlay()
  }

  endSession(): void { this.clear() }

  computeSnap(scene: Scene, movingBounds: WorldRect, opts: SmartSnapQueryOptions = {}): SmartSnapResult {
    if (this.disposed || !this.enabled || opts.altKey || !scene) {
      this.clear()
      return ZERO_RESULT
    }
    const { minX, minY, maxX, maxY } = movingBounds
    if (!(minX <= maxX && minY <= maxY && Number.isFinite(minX) && Number.isFinite(minY))) {
      this.clear()
      return ZERO_RESULT
    }

    const neighbors = queryNearbySnapNeighbors(scene, movingBounds, this.maxNeighbors, opts)
    this.lastNeighborCount = neighbors.length
    if (neighbors.length === 0) {
      this.clear()
      return ZERO_RESULT
    }

    const zoom = Math.max(1e-4, Math.abs(scene.camera.zoom) || 1)
    const threshWorld = (opts.thresholdPx ?? this.thresholdPx) / zoom
    const solved = solveSnapAlignment(movingBounds, neighbors, zoom, threshWorld, this.compactMode, opts)

    this.activeGuides = solved.guides
    this.activeBadges = this.compactMode ? [] : solved.badges
    this.repaintOverlay()

    return {
      dx: solved.dx,
      dy: solved.dy,
      snappedX: solved.snappedX,
      snappedY: solved.snappedY,
      guides: this.activeGuides,
      badges: this.activeBadges,
      neighborCount: neighbors.length
    }
  }

  paintToContext(ctx: CanvasRenderingContext2D, camera: Camera): void {
    const isDark = (this.theme ?? this.scene?.themePalette?.theme) === 'dark'
    paintSmartSnapGuides(ctx, camera, this.activeGuides, this.activeBadges, this.compactMode, isDark)
  }

  private syncCanvasSize(scene: Scene): void {
    const cvs = this.canvasEl
    if (!cvs) return
    const { viewportWidth: vw, viewportHeight: vh } = scene.viewPort
    if (vw <= 0 || vh <= 0) return
    const dpr = Math.min(2, Math.max(1, scene.dpr || getDprScale()))
    cvs.style.width = `${vw}px`
    cvs.style.height = `${vh}px`
    const bw = Math.trunc(vw * dpr), bh = Math.trunc(vh * dpr)
    if (cvs.width !== bw) cvs.width = bw
    if (cvs.height !== bh) cvs.height = bh
  }

  private repaintOverlay(): void {
    const cvs = this.canvasEl
    const ctx = this.overlayCtx
    const scene = this.scene
    if (!cvs || !ctx || !scene) return
    ctx.save()
    try {
      ctx.clearRect(0, 0, cvs.width, cvs.height)
      if (this.activeGuides.length === 0) return
      const dpr = scene.viewPort.viewportWidth > 0 ? cvs.width / scene.viewPort.viewportWidth : 1
      ctx.scale(dpr, dpr)
      this.paintToContext(ctx, scene.camera)
    } finally {
      ctx.restore()
    }
  }

  private cleanupMount(): void {
    this.activeGuides = []
    this.activeBadges = []
    this.lastNeighborCount = 0
    if (this.canvasEl) {
      this.canvasEl.width = 0
      this.canvasEl.height = 0
      this.canvasEl.remove?.()
      this.canvasEl = null
    }
    this.overlayCtx = null
    this.scene = null
  }

  destroy(): void {
    this.disposed = true
    this.cleanupMount()
  }
}
