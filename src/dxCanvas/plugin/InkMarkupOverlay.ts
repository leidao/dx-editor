import type { Camera } from '../core/Camera'
import type { Scene } from '../core/Scene'
import { getDprScale } from '../utils'
import type { CanvasOverlayPlugin, CanvasPlugin, CanvasPluginContext } from './CanvasPlugin'
import {
  INK_PRESET_COLORS,
  paintSingleInkStroke,
  resolveInkPressure,
  simplifyInkPoints,
  type InkPoint,
  type InkPointerEventLike,
  type InkPresetColor,
  type InkStroke,
  type InkToolKind
} from './inkMarkupMath'

export {
  INK_PRESET_COLORS,
  resolveInkPressure,
  simplifyInkPoints,
  type InkPoint,
  type InkPointerEventLike,
  type InkPresetColor,
  type InkStroke,
  type InkToolKind
}

export interface InkMarkupOverlayOptions {
  active?: boolean
  tool?: InkToolKind
  color?: InkPresetColor
  baseWidthPx?: number
  simplifyEpsilonPx?: number
  onChange?: (state: { strokeCount: number; canUndo: boolean; active: boolean; tool: InkToolKind; color: InkPresetColor }) => void
}

export class InkMarkupOverlay implements CanvasPlugin, CanvasOverlayPlugin {
  readonly id = 'dx-ink-markup-overlay'
  private scene: Scene | null = null
  private canvasEl: HTMLCanvasElement | null = null
  private overlayCtx: CanvasRenderingContext2D | null = null
  private readonly strokes: InkStroke[] = []
  private draftPoints: InkPoint[] = []
  private draftDynamic = false
  private draftBaseWidthWorld = 3
  private drawingPointerId: number | null = null
  private isDrawing = false
  private _active: boolean
  private _tool: InkToolKind
  private _color: InkPresetColor
  private disposed = false

  readonly baseWidthPx: number
  readonly simplifyEpsilonPx: number
  onChange?: InkMarkupOverlayOptions['onChange']

  constructor(options: InkMarkupOverlayOptions = {}) {
    this._active = options.active ?? false
    this._tool = options.tool ?? 'pen'
    this._color = INK_PRESET_COLORS.includes(options.color as InkPresetColor) ? (options.color as InkPresetColor) : '#D93829'
    this.baseWidthPx = Math.max(1.5, options.baseWidthPx ?? 3)
    this.simplifyEpsilonPx = Math.max(0.4, options.simplifyEpsilonPx ?? 1.5)
    this.onChange = options.onChange
  }

  get active(): boolean { return this._active }
  get tool(): InkToolKind { return this._tool }
  get color(): InkPresetColor { return this._color }
  get strokeCount(): number { return this.strokes.length }
  get canUndo(): boolean { return this.strokes.length > 0 }
  get canvas(): HTMLCanvasElement | null { return this.canvasEl }

  getStrokes(): readonly InkStroke[] { return [...this.strokes] }

  install(context: CanvasPluginContext): () => void {
    return context.mountOverlay(this)
  }

  mount(scene: Scene, container: HTMLDivElement): () => void {
    this.disposed = false
    this.scene = scene
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const cvs = document.createElement('canvas')
      cvs.className = 'dx-ink-markup-canvas'
      cvs.style.position = 'absolute'
      cvs.style.left = '0px'
      cvs.style.top = '0px'
      cvs.style.zIndex = '22'
      cvs.style.touchAction = 'none'
      container.appendChild(cvs)
      this.canvasEl = cvs
      this.overlayCtx = cvs.getContext('2d')
      this.syncPointerInterception()
      this.syncCanvasSize(scene)
      this.toggleDomEvents(cvs, true)
      this.repaintOverlay()
    }
    return () => this.cleanupMount()
  }

  unmount(): void { this.cleanupMount() }

  setActive(active: boolean): void {
    const next = Boolean(active)
    if (this._active === next) return
    if (!next && this.isDrawing) this.commitDraftStroke()
    this._active = next; this.syncPointerInterception(); this.emitChange()
  }

  setTool(tool: InkToolKind): void {
    if ((tool === 'pen' || tool === 'arrow') && this._tool !== tool) { this._tool = tool; this.emitChange() }
  }

  setColor(color: InkPresetColor): void {
    if (INK_PRESET_COLORS.includes(color) && this._color !== color) { this._color = color; this.emitChange() }
  }

  undoStroke(): boolean {
    if (this.isDrawing) { this.cancelDraftStroke(); return true }
    if (this.strokes.length === 0) return false
    this.strokes.pop(); this.repaintOverlay(); this.emitChange()
    return true
  }

  clear(): number {
    const count = this.strokes.length + (this.isDrawing ? 1 : 0)
    this.isDrawing = false
    this.drawingPointerId = null
    this.draftPoints = []
    this.strokes.length = 0
    this.repaintOverlay()
    if (count > 0) this.emitChange()
    return count
  }

  sync(scene: Scene): void {
    if (this.disposed || scene !== this.scene) return
    this.syncCanvasSize(scene)
    if (this.strokes.length > 0 || this.isDrawing) this.repaintOverlay()
  }

  paintToContext(ctx: CanvasRenderingContext2D, camera?: Camera): void {
    const cam = camera ?? this.scene?.camera
    const zoom = Math.max(1e-4, Math.abs(cam?.zoom ?? 1))
    ctx.save()
    try {
      if (cam) cam.transformInvert(ctx)
      for (let i = 0; i < this.strokes.length; i++) paintSingleInkStroke(ctx, this.strokes[i], zoom)
      if (this.isDrawing && this.draftPoints.length > 0) {
        paintSingleInkStroke(ctx, {
          tool: this._tool,
          color: this._color,
          baseWidthWorld: this.draftBaseWidthWorld,
          hasDynamicPressure: this.draftDynamic,
          points: this.draftPoints
        }, zoom)
      }
    } finally {
      ctx.restore()
    }
  }

  private toWorldPoint(ev: InkPointerEventLike): InkPoint {
    const { pressure, dynamic } = resolveInkPressure(ev)
    if (dynamic) this.draftDynamic = true
    const prev = this.draftPoints.length > 0 ? this.draftPoints[this.draftPoints.length - 1] : null
    const smoothedP = prev && dynamic ? prev.p * 0.35 + pressure * 0.65 : pressure
    if (this.scene) {
      const w = this.scene.getWorldByClient(ev.clientX, ev.clientY)
      return { x: w.x, y: w.y, p: smoothedP }
    }
    return { x: ev.clientX, y: ev.clientY, p: smoothedP }
  }

  private consumeEvent(ev?: Pick<InkPointerEventLike, 'preventDefault' | 'stopPropagation' | 'stopImmediatePropagation'>): void {
    ev?.preventDefault?.()
    ev?.stopPropagation?.()
    ev?.stopImmediatePropagation?.()
  }

  readonly handlePointerDown = (ev: InkPointerEventLike): boolean => {
    if (this.disposed || !this._active) return false
    this.consumeEvent(ev)
    if (ev.button !== undefined && ev.button !== 0) return true
    const zoom = Math.max(1e-4, Math.abs(this.scene?.camera.zoom ?? 1))
    this.isDrawing = true
    this.drawingPointerId = ev.pointerId ?? null
    this.draftDynamic = false
    this.draftBaseWidthWorld = this.baseWidthPx / zoom
    this.draftPoints = [this.toWorldPoint(ev)]
    if (ev.pointerId !== undefined) this.canvasEl?.setPointerCapture?.(ev.pointerId)
    this.repaintOverlay()
    return true
  }

  readonly handlePointerMove = (ev: InkPointerEventLike): boolean => {
    if (this.disposed || !this._active) return false
    this.consumeEvent(ev)
    if (!this.isDrawing) return true
    if (this.drawingPointerId !== null && ev.pointerId !== undefined && ev.pointerId !== this.drawingPointerId) return true
    const pt = this.toWorldPoint(ev)
    if (this._tool === 'arrow') {
      this.draftPoints = [this.draftPoints[0], pt]
    } else {
      const zoom = Math.max(1e-4, Math.abs(this.scene?.camera.zoom ?? 1))
      const last = this.draftPoints[this.draftPoints.length - 1]
      if (Math.hypot(pt.x - last.x, pt.y - last.y) * zoom >= 1.2) {
        this.draftPoints.push(pt)
        if (this.draftPoints.length > 96 && this.draftPoints.length % 32 === 0) {
          const head = simplifyInkPoints(this.draftPoints.slice(0, -8), (this.simplifyEpsilonPx * 0.7) / zoom)
          this.draftPoints = [...head, ...this.draftPoints.slice(-8)]
        }
      }
    }
    this.repaintOverlay()
    return true
  }

  readonly handlePointerUp = (ev?: InkPointerEventLike): boolean => {
    if (this.disposed || !this._active) return false
    this.consumeEvent(ev)
    if (!this.isDrawing) return true
    if (ev && Number.isFinite(ev.clientX) && Number.isFinite(ev.clientY)) {
      const pt = this.toWorldPoint(ev)
      if (this._tool === 'arrow') this.draftPoints = [this.draftPoints[0], pt]
      else {
        const last = this.draftPoints[this.draftPoints.length - 1]
        if (Math.hypot(pt.x - last.x, pt.y - last.y) > 1e-4) this.draftPoints.push(pt)
      }
    }
    if (this.drawingPointerId !== null) {
      try { this.canvasEl?.releasePointerCapture?.(this.drawingPointerId) } catch { /* ignore */ }
    }
    this.commitDraftStroke()
    return true
  }

  readonly handleShieldEvent = (ev: Event): boolean => {
    if (this.disposed || !this._active) return false
    ev.preventDefault?.()
    ev.stopPropagation?.()
    ev.stopImmediatePropagation?.()
    return true
  }

  private commitDraftStroke(): void {
    const zoom = Math.max(1e-4, Math.abs(this.scene?.camera.zoom ?? 1))
    const raw = this.draftPoints
    this.isDrawing = false
    this.drawingPointerId = null
    this.draftPoints = []
    if (raw.length === 0) return

    if (this._tool === 'arrow') {
      if (raw.length < 2 || Math.hypot(raw[1].x - raw[0].x, raw[1].y - raw[0].y) * zoom < 3) {
        this.repaintOverlay()
        return
      }
      this.strokes.push({ tool: 'arrow', color: this._color, baseWidthWorld: this.draftBaseWidthWorld, hasDynamicPressure: false, points: [raw[0], raw[raw.length - 1]] })
    } else {
      const simplified = simplifyInkPoints(raw, this.simplifyEpsilonPx / zoom)
      this.strokes.push({ tool: 'pen', color: this._color, baseWidthWorld: this.draftBaseWidthWorld, hasDynamicPressure: this.draftDynamic, points: simplified })
    }
    this.repaintOverlay()
    this.emitChange()
  }

  private cancelDraftStroke(): void {
    this.isDrawing = false
    this.drawingPointerId = null
    this.draftPoints = []
    this.repaintOverlay()
  }

  private syncPointerInterception(): void {
    if (!this.canvasEl) return
    this.canvasEl.style.pointerEvents = this._active ? 'auto' : 'none'
    this.canvasEl.style.cursor = this._active ? 'crosshair' : 'default'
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
      if (this.strokes.length === 0 && !this.isDrawing) return
      const dpr = scene.viewPort.viewportWidth > 0 ? cvs.width / scene.viewPort.viewportWidth : 1
      ctx.scale(dpr, dpr)
      this.paintToContext(ctx, scene.camera)
    } finally {
      ctx.restore()
    }
  }

  private emitChange(): void {
    this.onChange?.({ strokeCount: this.strokes.length, canUndo: this.strokes.length > 0, active: this._active, tool: this._tool, color: this._color })
  }

  private toggleDomEvents(cvs: HTMLCanvasElement, on: boolean): void {
    const fn = on ? cvs.addEventListener.bind(cvs) : cvs.removeEventListener.bind(cvs)
    fn('pointerdown', this.handlePointerDown as unknown as EventListener)
    fn('pointermove', this.handlePointerMove as unknown as EventListener)
    fn('pointerup', this.handlePointerUp as unknown as EventListener)
    fn('pointercancel', this.handlePointerUp as unknown as EventListener)
    fn('click', this.handleShieldEvent)
    fn('dblclick', this.handleShieldEvent)
    fn('contextmenu', this.handleShieldEvent)
  }

  private cleanupMount(): void {
    this.isDrawing = false
    this.drawingPointerId = null
    this.draftPoints = []
    if (this.canvasEl) {
      this.toggleDomEvents(this.canvasEl, false)
      this.canvasEl.width = 0; this.canvasEl.height = 0
      this.canvasEl.remove?.(); this.canvasEl = null
    }
    this.overlayCtx = null
    this.scene = null
  }

  destroy(): void { this.disposed = true; this.strokes.length = 0; this.cleanupMount() }
}
