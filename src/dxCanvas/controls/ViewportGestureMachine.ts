import { Vector2 } from '../math/Vector2'

export interface ViewportGestureHooks {
  enabled?: () => boolean
  onBeforeWheel?: (event: WheelEvent) => boolean | void
  classifyPointerDown?: (event: PointerEvent) => 'pan' | 'passthrough' | 'ignore'
  onAbortSinglePointer?: () => void
  onPinchStart?: (event: PointerEvent) => void
  onGestureStateChange?: (active: boolean) => void
  onHoverMove?: (event: PointerEvent) => void
  onPointerLeave?: (event: PointerEvent) => void
  onTap?: (event: PointerEvent, downEvent: PointerEvent) => void
  onPassthroughMove?: (event: PointerEvent) => void
  onPassthroughUp?: (event: PointerEvent) => void
}

export interface GestureHostAdapter {
  isDestroyed(): boolean
  enableZoom(): boolean
  minZoom(): number
  maxZoom(): number
  zoomValue(): number
  panning(): boolean
  desktopDragThreshold(): number
  touchDragThreshold(): number
  windowPointerTracking(): boolean
  hooks(): ViewportGestureHooks
  getPagePoint(clientX: number, clientY: number): Vector2
  getWorldByPage(px: number, py: number): Vector2
  cancelFly(): void
  startPan(event: Pick<PointerEvent, 'clientX' | 'clientY'>): void
  movePan(event: Pick<PointerEvent, 'clientX' | 'clientY'>): void
  endPan(): void
  applyPinchPose(nextZoom: number, anchor: Vector2, center: Vector2, event: PointerEvent): void
  onWheel(event: WheelEvent): boolean
}

/** 统一多指触控与桌面指针手势状态机（左手虎口防瘫痪、世界锚点捏合、2指抬1指续拖、rAF 单帧合批与全异常清理） */
export class ViewportGestureMachine {
  private domElement: HTMLElement | null = null
  private moveTarget: (GlobalEventHandlers & EventTarget) | null = null
  private pointers = new Map<number, PointerEvent>()
  private pointerMode: 'pan' | 'passthrough' = 'pan'
  private pendingTap?: { pointerId: number; startX: number; startY: number; downEvent: PointerEvent }
  private pinch?: { anchor: Vector2; distance: number; zoom: number }
  private dragging = false
  private gestureMoved = false
  private pendingTouchMoves = new Map<number, PointerEvent>()
  private touchMoveRaf: number | null = null

  constructor(private readonly host: GestureHostAdapter) {}

  get isActive(): boolean { return this.dragging || this.host.panning() || Boolean(this.pinch) }
  get hasPointers(): boolean { return this.pointers.size > 0 || this.pendingTouchMoves.size > 0 }
  private isEnabled(): boolean {
    return !this.host.isDestroyed() && (this.host.hooks().enabled?.() ?? true)
  }

  private getTouchPair(): { center: Vector2; distance: number } {
    const [a, b] = this.pointers.values()
    return {
      center: this.host.getPagePoint((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))
    }
  }

  private applyPinch(event: PointerEvent): void {
    if (!this.pinch || this.pointers.size < 2 || !this.host.enableZoom()) return
    const { center, distance } = this.getTouchPair()
    const nextZoom = Math.max(this.host.minZoom(), Math.min(this.host.maxZoom(), (this.pinch.zoom * distance) / this.pinch.distance))
    if (!Number.isFinite(nextZoom) || nextZoom <= 0) return
    this.gestureMoved = true
    this.host.applyPinchPose(nextZoom, this.pinch.anchor, center, event)
  }

  discardPendingTouchMove = (): void => {
    if (this.touchMoveRaf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.touchMoveRaf)
    this.touchMoveRaf = null
    this.pendingTouchMoves.clear()
  }

  flushPendingTouchMove = (): void => {
    if (this.touchMoveRaf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.touchMoveRaf)
    this.touchMoveRaf = null
    if (!this.pendingTouchMoves.size) return
    const moves = Array.from(this.pendingTouchMoves.values())
    this.pendingTouchMoves.clear()
    if (!this.isEnabled()) return
    if (this.pinch && this.pointers.size >= 2) {
      let lastMatched: PointerEvent | undefined
      for (const ev of moves) {
        if (this.pointers.has(ev.pointerId)) {
          this.pointers.set(ev.pointerId, ev)
          lastMatched = ev
        }
      }
      if (lastMatched) this.applyPinch(lastMatched)
      return
    }
    for (const ev of moves) this.processSingleMove(ev)
  }

  private processSingleMove(event: PointerEvent): void {
    if (!this.isEnabled() || !this.pointers.has(event.pointerId)) return
    const hooks = this.host.hooks()
    this.pointers.set(event.pointerId, event)
    if (this.pinch && this.pointers.size >= 2) {
      this.applyPinch(event)
      return
    }
    if (this.pointerMode === 'passthrough') {
      hooks.onPassthroughMove?.(event)
      return
    }
    if (!this.dragging) {
      const start = this.pendingTap
      if (start && start.pointerId === event.pointerId) {
        const dist = Math.hypot(event.clientX - start.startX, event.clientY - start.startY)
        const isTouch = event.pointerType === 'touch'
        if (isTouch ? dist <= this.host.touchDragThreshold() : dist < this.host.desktopDragThreshold()) return
        this.host.startPan(start.downEvent)
      }
      this.pendingTap = undefined
      this.dragging = true
      this.gestureMoved = true
      hooks.onGestureStateChange?.(true)
    }
    this.host.movePan(event)
  }

  handleWheel = (event: WheelEvent): boolean => this.host.onWheel(event)

  handlePointerDown = (event: PointerEvent): boolean => {
    if (!this.isEnabled()) return false
    const hooks = this.host.hooks()
    if (event.pointerType === 'touch') {
      this.flushPendingTouchMove()
      for (const [id, existing] of this.pointers) {
        if (existing.pointerType !== 'touch') this.pointers.delete(id)
      }
      if (!this.pointers.has(event.pointerId) && this.pointers.size >= 2) return true
      this.host.cancelFly()
      this.pointers.set(event.pointerId, event)
      this.domElement?.setPointerCapture?.(event.pointerId)
      if (this.pointers.size === 2) {
        hooks.onAbortSinglePointer?.()
        this.host.endPan()
        this.pendingTap = undefined
        this.pointerMode = 'pan'
        this.dragging = true
        this.gestureMoved = true
        hooks.onPinchStart?.(event)
        hooks.onGestureStateChange?.(true)
        const { center, distance } = this.getTouchPair()
        this.pinch = { anchor: this.host.getWorldByPage(center.x, center.y), distance, zoom: this.host.zoomValue() }
        return true
      }
      this.pinch = undefined
      this.dragging = false
      this.gestureMoved = false
      const mode = hooks.classifyPointerDown?.(event) ?? 'pan'
      if (mode === 'ignore') {
        this.pointers.delete(event.pointerId)
        return false
      }
      this.pointerMode = mode
      this.pendingTap =
        mode === 'pan' ? { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, downEvent: event } : undefined
      return true
    }

    if (event.button !== 0 || event.isPrimary === false || this.pointers.size > 0) return false
    const mode = hooks.classifyPointerDown?.(event) ?? 'pan'
    if (mode === 'ignore') return false
    this.host.cancelFly()
    this.pointers.set(event.pointerId, event)
    this.pointerMode = mode
    this.pinch = undefined
    this.dragging = false
    this.gestureMoved = false
    if (mode === 'pan') this.domElement?.setPointerCapture?.(event.pointerId)
    this.pendingTap =
      mode === 'pan' ? { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, downEvent: event } : undefined
    return true
  }

  handlePointerMove = (event: PointerEvent): void => {
    if (!this.isEnabled()) return
    if (event.pointerType === 'touch') {
      if (!this.pointers.has(event.pointerId)) return
      this.pendingTouchMoves.set(event.pointerId, event)
      if (this.touchMoveRaf === null) {
        if (typeof requestAnimationFrame === 'function') {
          this.touchMoveRaf = requestAnimationFrame(() => { this.touchMoveRaf = null; this.flushPendingTouchMove() })
        } else this.flushPendingTouchMove()
      }
      return
    }
    if (this.pointers.size === 0) {
      this.host.hooks().onHoverMove?.(event)
      return
    }
    this.processSingleMove(event)
  }

  private resumeSingleTouchPan(): void {
    const [remaining] = this.pointers.values()
    if (!remaining) return
    this.pinch = undefined
    this.pendingTap = undefined
    this.pointerMode = 'pan'
    this.dragging = true
    this.gestureMoved = true
    this.host.startPan(remaining)
  }

  handlePointerUp = (event: PointerEvent): boolean => {
    if (!this.isEnabled()) return false
    const hooks = this.host.hooks()
    if (event.pointerType === 'touch') {
      this.flushPendingTouchMove()
      if (!this.pointers.delete(event.pointerId)) return false
      if (this.pointers.size > 0) {
        this.resumeSingleTouchPan()
        return true
      }
      if (!this.pinch && this.pointerMode === 'passthrough') {
        this.reset(false)
        hooks.onPassthroughUp?.(event)
        return true
      }
      if (this.pinch || this.host.panning() || this.gestureMoved) {
        this.reset(false)
        return true
      }
      const pending = this.pendingTap
      this.reset(false)
      if (pending) hooks.onTap?.(event, pending.downEvent)
      return true
    }

    if (typeof event.button === 'number' && event.button !== 0) return false
    if (!this.pointers.delete(event.pointerId)) return false
    if (this.pointerMode === 'passthrough') {
      this.reset(false)
      hooks.onPassthroughUp?.(event)
      return true
    }
    const pending = this.pendingTap
    const wasDragging = this.dragging
    this.reset(false)
    if (!wasDragging && pending) hooks.onTap?.(event, pending.downEvent)
    return true
  }

  handlePointerCancel = (event?: PointerEvent): void => {
    if (event && typeof event.pointerId === 'number' && !this.pointers.has(event.pointerId)) return
    this.discardPendingTouchMove()
    this.reset(true)
  }

  handleLostPointerCapture = (event: PointerEvent): void => {
    if (!event || !this.pointers.has(event.pointerId)) return
    if (event.pointerType === 'touch' && this.pointers.size >= 2) {
      this.pendingTouchMoves.delete(event.pointerId)
      this.pointers.delete(event.pointerId)
      const [rem] = this.pointers.values()
      if (rem) this.pointers.set(rem.pointerId, this.pendingTouchMoves.get(rem.pointerId) ?? rem)
      this.discardPendingTouchMove()
      this.resumeSingleTouchPan()
      return
    }
    this.reset(true)
  }

  handlePointerLeave = (event: PointerEvent): void => {
    if (this.pointers.size === 0) this.host.hooks().onPointerLeave?.(event)
  }

  private onGesturePrevent = (event: Event): void => event.preventDefault()
  private onWindowBlur = (): void => this.reset(true)
  private onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) this.reset(true)
  }

  reset = (abortSingle = true): void => {
    const hooks = this.host.hooks()
    if (abortSingle) {
      this.discardPendingTouchMove()
      hooks.onAbortSinglePointer?.()
    } else {
      this.flushPendingTouchMove()
    }
    const wasActive = this.dragging || this.host.panning() || Boolean(this.pinch)
    this.pointers.clear()
    this.pinch = undefined
    this.pendingTap = undefined
    this.pointerMode = 'pan'
    this.dragging = false
    this.gestureMoved = false
    this.host.endPan()
    if (wasActive) hooks.onGestureStateChange?.(false)
  }

  attach(domElement: HTMLElement): void {
    if (this.domElement) this.detach()
    this.domElement = domElement
    const useWin = this.host.windowPointerTracking() && typeof window !== 'undefined'
    const moveHost: GlobalEventHandlers & EventTarget = useWin ? window : domElement
    this.moveTarget = moveHost
    domElement.addEventListener?.('wheel', this.handleWheel, { passive: false })
    domElement.addEventListener?.('pointerdown', this.handlePointerDown)
    domElement.addEventListener?.('pointerleave', this.handlePointerLeave)
    domElement.addEventListener?.('lostpointercapture', this.handleLostPointerCapture)
    domElement.addEventListener?.('gesturestart', this.onGesturePrevent, { passive: false })
    domElement.addEventListener?.('gesturechange', this.onGesturePrevent, { passive: false })
    moveHost.addEventListener?.('pointermove', this.handlePointerMove, useWin && moveHost !== domElement ? { passive: true } : undefined)
    moveHost.addEventListener?.('pointerup', this.handlePointerUp)
    moveHost.addEventListener?.('pointercancel', this.handlePointerCancel)
    if (typeof window !== 'undefined') window.addEventListener?.('blur', this.onWindowBlur)
    if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', this.onVisibilityChange)
  }

  detach(): void {
    const dom = this.domElement
    const moveHost = this.moveTarget
    if (!dom && !moveHost) return
    this.domElement = null
    this.moveTarget = null
    if (dom) {
      dom.removeEventListener?.('wheel', this.handleWheel)
      dom.removeEventListener?.('pointerdown', this.handlePointerDown)
      dom.removeEventListener?.('pointerleave', this.handlePointerLeave)
      dom.removeEventListener?.('lostpointercapture', this.handleLostPointerCapture)
      dom.removeEventListener?.('gesturestart', this.onGesturePrevent)
      dom.removeEventListener?.('gesturechange', this.onGesturePrevent)
    }
    if (moveHost) {
      moveHost.removeEventListener?.('pointermove', this.handlePointerMove)
      moveHost.removeEventListener?.('pointerup', this.handlePointerUp)
      moveHost.removeEventListener?.('pointercancel', this.handlePointerCancel)
    }
    if (typeof window !== 'undefined') window.removeEventListener?.('blur', this.onWindowBlur)
    if (typeof document !== 'undefined') document.removeEventListener?.('visibilitychange', this.onVisibilityChange)
  }
}
