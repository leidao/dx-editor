import type { Camera } from '../core/Camera'
import { EventDispatcher } from '../event/EventDispatcher'
import { OrbitEvent } from '../event/OrbitEvent'
import { Vector2 } from '../math/Vector2'
import {
  type BoundsLikeItem, clampCameraToWorldBounds, type ClampWorldBoundsInput, computeFitBoundsCamera,
  type FitBoundsOptions, type FitPadding, type FlyToOptions, type FlyToTarget, isEditableFocusActive,
  isReducedMotionPreferred, normalizeFitPadding, normalizeWheelDelta, resolveGraphWorldBounds, type WorldBoundsBox
} from './viewportClamp'
import { ViewportGestureMachine, type ViewportGestureHooks } from './ViewportGestureMachine'

export type { ViewportGestureHooks }
export type ViewportStage = { cameraZoom: number; cameraPosition: Vector2; panStart: Vector2 }

export interface ViewportSceneHost {
  camera: Pick<Camera, 'zoom' | 'position'>
  viewPort: { viewportWidth: number; viewportHeight: number }
  getPageByClient?(clientX: number, clientY: number): Vector2
  getWorldByPage?(x: number, y: number): Vector2
  setInteractive?(active: boolean): void
}

export interface ViewportControllerOptions {
  enableZoom?: boolean; zoomSpeed?: number; enablePan?: boolean; panSpeed?: number
  minZoom?: number; maxZoom?: number
  wheelMode?: 'zoom' | 'pan-unless-ctrl'
  wheelIntensity?: number; pinchWheelIntensity?: number
  desktopDragThreshold?: number; touchDragThreshold?: number
  windowPointerTracking?: boolean
  clampWorldBounds?: ClampWorldBoundsInput | null
  domElement?: HTMLElement | null
  hooks?: ViewportGestureHooks
}

/** 引擎级纯机制视口控制器（平移、平滑滚轮缩放、输入框聚焦保护、双指捏合、边界限位与非对称 fitBounds/flyTo） */
export class ViewportController extends EventDispatcher {
  camera: Pick<Camera, 'zoom' | 'position'>
  scene: ViewportSceneHost
  enableZoom = true
  zoomSpeed = 3.0
  enablePan = true
  panSpeed = 1.0
  panning = false
  minZoom = -Infinity
  maxZoom = Infinity
  scaleForMouse = false
  wheelMode: 'zoom' | 'pan-unless-ctrl' = 'zoom'
  wheelIntensity = 0.0022
  pinchWheelIntensity = 0.009
  desktopDragThreshold = 4
  touchDragThreshold = 8
  windowPointerTracking = false
  clampWorldBounds: ClampWorldBoundsInput | null = null
  hooks: ViewportGestureHooks = {}

  stage: ViewportStage = { cameraZoom: 1, cameraPosition: new Vector2(), panStart: new Vector2() }
  private readonly gesture: ViewportGestureMachine
  private flyRaf: number | null = null
  private destroyed = false

  readonly flushPendingTouchMove: () => void; readonly handleWheel: (event: WheelEvent) => boolean
  readonly handlePointerDown: (event: PointerEvent) => boolean; readonly handlePointerMove: (event: PointerEvent) => void
  readonly handlePointerUp: (event: PointerEvent) => boolean; readonly handlePointerCancel: (event?: PointerEvent) => void
  readonly handleLostPointerCapture: (event: PointerEvent) => void; readonly handlePointerLeave: (event: PointerEvent) => void
  readonly resetGesture: (abortSingle?: boolean) => void

  constructor(scene: ViewportSceneHost, option: ViewportControllerOptions = {}) {
    super()
    this.camera = scene.camera
    this.scene = scene
    this.gesture = new ViewportGestureMachine({
      isDestroyed: () => this.destroyed,
      enableZoom: () => this.enableZoom,
      minZoom: () => this.minZoom,
      maxZoom: () => this.maxZoom,
      zoomValue: () => this.camera.zoom,
      panning: () => this.panning,
      desktopDragThreshold: () => this.desktopDragThreshold,
      touchDragThreshold: () => this.touchDragThreshold,
      windowPointerTracking: () => this.windowPointerTracking,
      hooks: () => ({
        ...this.hooks,
        onGestureStateChange: active => {
          this.scene.setInteractive?.(active)
          this.hooks.onGestureStateChange?.(active)
        }
      }),
      getPagePoint: (cx, cy) => this.getPagePoint(cx, cy),
      getWorldByPage: (px, py) => this.getWorldByPage(px, py),
      cancelFly: () => this.cancelFly(),
      startPan: ev => this.pointerdown(ev),
      movePan: ev => this.pointermove(ev),
      endPan: () => this.pointerup(),
      applyPinchPose: (nextZoom, anchor, center, ev) => {
        this.camera.zoom = nextZoom
        this.camera.position.set(anchor.x * nextZoom - center.x, anchor.y * nextZoom - center.y)
        this.applyClamp()
        this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move', ev))
      },
      onWheel: ev => this.onWheelInternal(ev)
    })
    this.flushPendingTouchMove = this.gesture.flushPendingTouchMove
    this.handleWheel = this.gesture.handleWheel
    this.handlePointerDown = this.gesture.handlePointerDown
    this.handlePointerMove = this.gesture.handlePointerMove
    this.handlePointerUp = this.gesture.handlePointerUp
    this.handlePointerCancel = this.gesture.handlePointerCancel
    this.handleLostPointerCapture = this.gesture.handleLostPointerCapture
    this.handlePointerLeave = this.gesture.handlePointerLeave
    this.resetGesture = this.gesture.reset
    this.setOption(option)
  }

  setOption(option: ViewportControllerOptions): void {
    const { domElement, hooks, ...rest } = option
    Object.assign(this, rest)
    if (hooks) this.hooks = { ...this.hooks, ...hooks }
    if (domElement !== undefined) { if (domElement) this.attach(domElement); else this.detach() }
  }

  get isGestureActive(): boolean { return this.gesture.isActive }
  get hasActivePointers(): boolean { return this.gesture.hasPointers }
  get isFlying(): boolean { return this.flyRaf !== null }
  private isEnabled(): boolean { return !this.destroyed && (this.hooks.enabled ? this.hooks.enabled() : true) }

  private getPagePoint(clientX: number, clientY: number): Vector2 {
    return typeof this.scene.getPageByClient === 'function' ? this.scene.getPageByClient(clientX, clientY) : new Vector2(clientX, clientY)
  }
  private getWorldByPage(px: number, py: number): Vector2 {
    return typeof this.scene.getWorldByPage === 'function'
      ? this.scene.getWorldByPage(px, py)
      : new Vector2((px + this.camera.position.x) / this.camera.zoom, (py + this.camera.position.y) / this.camera.zoom)
  }

  /** 执行缩放与世界边界限位，并在平移期间同步修正基准点实现撞边回拖零死区 */
  applyClamp(): boolean {
    let changed = false
    const clampedZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.camera.zoom))
    if (Number.isFinite(clampedZoom) && clampedZoom > 0 && clampedZoom !== this.camera.zoom) {
      this.camera.zoom = clampedZoom
      changed = true
    }
    if (!this.clampWorldBounds) return changed
    const { viewportWidth, viewportHeight } = this.scene.viewPort
    const rawX = this.camera.position.x
    const rawY = this.camera.position.y
    const { x, y } = clampCameraToWorldBounds(this.camera.zoom, rawX, rawY, viewportWidth, viewportHeight, this.clampWorldBounds)
    if (x !== rawX || y !== rawY) {
      this.camera.position.set(x, y)
      if (this.panning) {
        this.stage.cameraPosition.x += x - rawX
        this.stage.cameraPosition.y += y - rawY
      }
      changed = true
    }
    return changed
  }

  setWorldBounds(bounds: ClampWorldBoundsInput | null): void {
    this.clampWorldBounds = bounds
    this.applyClamp()
  }

  panBy(dx: number, dy: number, event?: Event): boolean {
    if (!this.enablePan || !Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return false
    this.cancelFly()
    this.camera.position.set(this.camera.position.x + dx * this.panSpeed, this.camera.position.y + dy * this.panSpeed)
    this.applyClamp()
    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move', event as PointerEvent | undefined))
    return true
  }

  /** 键盘方向平移（自动应用 Meta2d.js 19e15399 输入框聚焦保护） */
  panByKey(event: KeyboardEvent, stepPx = 48): boolean {
    if (!this.isEnabled() || !this.enablePan || isEditableFocusActive(event?.target)) return false
    if (event.ctrlKey || event.metaKey || event.altKey) return false
    let dx = 0
    let dy = 0
    if (event.key === 'ArrowLeft') dx = -stepPx
    else if (event.key === 'ArrowRight') dx = stepPx
    else if (event.key === 'ArrowUp') dy = -stepPx
    else if (event.key === 'ArrowDown') dy = stepPx
    else return false
    event.preventDefault?.()
    return this.panBy(dx, dy, event)
  }

  private onWheelInternal(event: WheelEvent): boolean {
    if (!this.isEnabled() || isEditableFocusActive(event?.target)) return false
    event.preventDefault?.()
    if (this.hooks.onBeforeWheel?.(event) === false) return false
    this.cancelFly()
    const { dx, dy } = normalizeWheelDelta(event)
    const isPinchWheel = Boolean(event.ctrlKey || event.metaKey)
    if (this.wheelMode === 'pan-unless-ctrl' && !isPinchWheel) return this.panBy(dx, dy, event)
    if (!this.enableZoom || dy === 0) return false
    const intensity = isPinchWheel ? this.pinchWheelIntensity : this.wheelIntensity
    const factor = Math.exp(-Math.max(-160, Math.min(160, dy)) * intensity)
    this.zoom(factor, this.getPagePoint(event.clientX, event.clientY), event)
    return true
  }

  wheel = (event: WheelEvent): void => {
    if (!this.enableZoom || isEditableFocusActive(event?.target)) return
    this.stage.cameraZoom = this.camera.zoom
    const origin = this.getPagePoint(event.clientX, event.clientY)
    if (event.deltaY < 0) this.zoomIn(origin, event)
    else if (event.deltaY > 0) this.zoomOut(origin, event)
  }

  zoom(scale: number, origin?: Vector2, event?: WheelEvent): void {
    const { enableZoom, camera, scene } = this
    if (!enableZoom || !Number.isFinite(scale) || scale <= 0 || camera.zoom <= 0) return
    const nextZoom = Math.max(this.minZoom, Math.min(this.maxZoom, camera.zoom * scale))
    if (!Number.isFinite(nextZoom) || nextZoom <= 0 || nextZoom === camera.zoom) return
    const appliedScale = nextZoom / camera.zoom
    camera.zoom = nextZoom
    const anchor = origin ?? new Vector2(scene.viewPort.viewportWidth / 2, scene.viewPort.viewportHeight / 2)
    const p1 = new Vector2().addVectors(anchor, camera.position)
    const p2 = p1.clone().multiplyScalar(appliedScale)
    camera.position.add(p2.sub(p1))
    this.applyClamp()
    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('wheel', event))
  }

  zoomIn(origin?: Vector2, event?: WheelEvent): void {
    if (this.camera.zoom >= this.maxZoom) return
    this.zoom(1 / Math.pow(0.95, this.zoomSpeed), origin, event)
  }

  zoomOut(origin?: Vector2, event?: WheelEvent): void {
    if (this.camera.zoom <= this.minZoom) return
    this.zoom(Math.pow(0.95, this.zoomSpeed), origin, event)
  }

  zoomGraph(graph: Pick<BoundsLikeItem, 'bounds'>[], padding: FitPadding = 0, fitLimit = this.maxZoom): void {
    this.fitBounds(graph, { padding, maxZoom: fitLimit, animate: false })
  }

  fitBounds(target: WorldBoundsBox | ReadonlyArray<BoundsLikeItem>, options: FitBoundsOptions = {}): boolean {
    const box = Array.isArray(target) ? resolveGraphWorldBounds(target) : (target as WorldBoundsBox)
    if (!box) return false
    const { viewportWidth, viewportHeight } = this.scene.viewPort
    const pose = computeFitBoundsCamera(
      box, viewportWidth, viewportHeight, this.minZoom, this.maxZoom,
      this.camera.zoom, options.padding ?? 0, options.maxZoom ?? this.maxZoom, options.minBoxSize ?? 0
    )
    if (!pose) return false
    if (options.animate) { this.flyTo(pose, options); return true }
    this.cancelFly()
    this.camera.zoom = pose.zoom
    this.camera.position.set(pose.x, pose.y)
    this.applyClamp()
    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
    options.onUpdate?.()
    options.onComplete?.()
    return true
  }

  cancelFly(): void {
    if (this.flyRaf !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.flyRaf)
      this.flyRaf = null
    }
  }

  flyTo(target: FlyToTarget, options: FlyToOptions = {}): void {
    this.cancelFly()
    const { viewportWidth, viewportHeight } = this.scene.viewPort
    const clampedZoom = Math.max(this.minZoom, Math.min(this.maxZoom, target.zoom))
    if (!Number.isFinite(clampedZoom) || clampedZoom <= 0) return

    let rawX = target.x ?? this.camera.position.x
    let rawY = target.y ?? this.camera.position.y
    if (Number.isFinite(target.worldX) && Number.isFinite(target.worldY)) {
      const { top, left, usableW, usableH } = normalizeFitPadding(target.padding, viewportWidth, viewportHeight)
      rawX = (target.worldX as number) * clampedZoom - (left + usableW / 2)
      rawY = (target.worldY as number) * clampedZoom - (top + usableH / 2)
    }
    const { x: finalX, y: finalY } = clampCameraToWorldBounds(
      clampedZoom, rawX, rawY, viewportWidth, viewportHeight, this.clampWorldBounds
    )
    const startZoom = this.camera.zoom
    const startX = this.camera.position.x
    const startY = this.camera.position.y
    const durationMs = options.durationMs ?? 320
    const reduced = options.respectReducedMotion !== false && isReducedMotionPreferred()

    if (
      options.animate === false || reduced || durationMs <= 0 || typeof requestAnimationFrame !== 'function' ||
      (Math.abs(clampedZoom - startZoom) < 1e-4 && Math.hypot(finalX - startX, finalY - startY) < 1.5)
    ) {
      this.camera.zoom = clampedZoom
      this.camera.position.set(finalX, finalY)
      this.applyClamp()
      this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
      options.onUpdate?.()
      options.onComplete?.()
      return
    }

    const nowFn = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
    const t0 = nowFn()
    const step = (ts?: number) => {
      this.flyRaf = null
      if (this.destroyed) return
      const now = typeof ts === 'number' && ts >= t0 ? ts : nowFn()
      const raw = Math.min(1, Math.max(0, (now - t0) / durationMs))
      const ease = 1 - Math.pow(1 - raw, 3)
      this.camera.zoom = startZoom + (clampedZoom - startZoom) * ease
      this.camera.position.set(startX + (finalX - startX) * ease, startY + (finalY - startY) * ease)
      this.applyClamp()
      this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('fly'))
      options.onUpdate?.()
      if (raw < 1) this.flyRaf = requestAnimationFrame(step)
      else options.onComplete?.()
    }
    this.flyRaf = requestAnimationFrame(step)
  }

  pointerdown = (event: Pick<PointerEvent, 'clientX' | 'clientY'>): void => {
    if (!this.enablePan) return
    this.panning = true
    this.stage.cameraPosition.copy(this.camera.position)
    this.stage.panStart.set(event.clientX, event.clientY)
  }

  pointerup = (): void => { this.panning = false }

  pointermove = (event: Pick<PointerEvent, 'clientX' | 'clientY'>): void => {
    if (!this.enablePan || !this.panning) return
    const dx = (this.stage.panStart.x - event.clientX) * this.panSpeed
    const dy = (this.stage.panStart.y - event.clientY) * this.panSpeed
    this.camera.position.set(this.stage.cameraPosition.x + dx, this.stage.cameraPosition.y + dy)
    this.applyClamp()
    this.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move', event as PointerEvent))
  }

  attach(domElement: HTMLElement): this { this.gesture.attach(domElement); return this }
  detach(): void { this.gesture.detach() }

  destroy(): void {
    this.destroyed = true
    this.cancelFly()
    this.gesture.reset(false)
    this.gesture.detach()
    this.removeAllListeners()
  }
}
