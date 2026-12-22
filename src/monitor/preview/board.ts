import { type Bounds, type Vector2, Object2D, OrbitControler, OrbitEvent, Scene } from '@/dxCanvas'
import { Creator } from '@/dxCanvas/utils'
import type { PartialRoutingConfig } from '@/dxEditor/parallelLanes'
import type { Drawing, RuntimeSnapshot } from '../model'
import { applyFrame, Presentation } from './presentation'
import { drawBadge } from './readout'
import { kindOf } from '../references'
import { PreviewTargets, visibleBounds, shown, type PreviewSelection } from './targets'

export type MapLocation = {
  entityId: string, pointId?: string, index: number, total: number,
  kind: string, fallback: boolean
}

/** One preview = one scene + camera. It has no EditorView, keyboard commands,
 * history, storage or editing controls. */
export class MonitorBoard extends Scene {
  private controls: OrbitControler
  private fitGraph: Pick<Object2D, 'bounds'>[]
  private area?: Pick<Object2D, 'bounds'>[]
  private effects: Presentation[] = []
  private targets: PreviewTargets
  private pointed?: Object2D
  private fitToWindow = true
  private pinned = false
  private resizeBoard: ResizeObserver
  private animate?: number
  private pulseUntil = 0
  private pulseFrame?: number
  private lastFrame = 0
  private elapsed = 0
  private rate = 1
  private previousTime?: number
  private pointers = new Map<number, PointerEvent>()
  private pinch?: { anchor: Vector2, distance: number, zoom: number }
  private moving = false
  private playing = false
  private hasMotion = false
  constructor(
    container: HTMLDivElement, drawing: Drawing,
    private selectEntity: (item: PreviewSelection) => void,
    zoomChanged: (zoom: number) => void,
    private setLocation: (location?: MapLocation) => void,
    routing?: PartialRoutingConfig
  ) {
    super({ container })
    this.controls = new OrbitControler(this, { minZoom: 0.04, maxZoom: 16, zoomSpeed: 3 })
    this.controls.addEventListener(OrbitEvent.CHANGE, () => {
      zoomChanged(this.camera.zoom)
      this.render()
    })
    const points = new Map(drawing.project.points.map(point => [point.id, point]))
    // Recreate with the original UUIDs. The paste/clone API would replace them.
    const copy = JSON.parse(JSON.stringify(drawing.children)) as Drawing['children']
    this.add(...copy.map(raw => Creator.get(raw.tag).one(raw)))
    this.effects = Presentation.install(this, points, routing ?? drawing.project.routing)
    this.targets = new PreviewTargets(this, drawing)
    this.fitGraph = [...this.children, { bounds: Presentation.rotationBounds(this.effects) }]
    const reframe = () => {
      if (this.fitToWindow) this.controls.zoomGraph(this.area ?? this.fitGraph, 30, 2.5)
      else if (this.pinned && this.pointed) {
        const bounds = visibleBounds(this.pointed)
        if (bounds) this.centerOn(bounds)
      }
    }
    this.watchFonts(reframe)
    this.resizeBoard = new ResizeObserver(reframe)
    this.resizeBoard.observe(container)
    container.addEventListener('wheel', this.onWheel, { passive: false })
    container.addEventListener('pointerdown', this.onDown)
    container.addEventListener('pointermove', this.onMove)
    container.addEventListener('pointerup', this.onUp)
    container.addEventListener('pointercancel', this.onCancel)
    container.addEventListener('lostpointercapture', this.onCancel)
    window.addEventListener('blur', this.cancelPan)
    this.fit()
  }

  fit() {
    this.area = undefined
    this.fitToWindow = true
    this.clearFocus()
    this.controls.zoomGraph(this.fitGraph, 30, 2.5)
    this.render()
  }

  fitArea(include: (node: Object2D) => boolean) {
    const nodes: Object2D[] = []
    this.traverse(node => {
      if (node !== this && include(node) && visibleBounds(node)) nodes.push(node)
    })
    if (!nodes.length) return false
    this.clearFocus()
    this.fitToWindow = true
    this.area = nodes
    this.controls.zoomGraph(nodes, 30, 2.5)
    this.render()
    return true
  }

  zoomBy(factor: number) {
    this.fitToWindow = false
    this.pinned = false
    this.controls.zoom(factor)
  }

  get hasPinnedTarget() {
    return this.pinned
  }

  private centerOn(bounds: Bounds) {
    const { viewportWidth, viewportHeight } = this.viewPort
    this.camera.position.set(bounds.x * this.camera.zoom - viewportWidth / 2, bounds.y * this.camera.zoom - viewportHeight / 2)
    this.render()
  }

  private stopPulse() {
    if (this.pulseFrame !== undefined) {
      cancelAnimationFrame(this.pulseFrame)
      this.pulseFrame = undefined
    }
    this.pulseUntil = 0
  }

  private startPulse(durationMs = 1600) {
    this.stopPulse()
    this.pulseUntil = performance.now() + Math.max(200, durationMs)
    const step = () => {
      this.pulseFrame = undefined
      if (!this.pointed || performance.now() >= this.pulseUntil) {
        this.pulseUntil = 0
        this.render()
        return
      }
      this.drawFrame()
      this.pulseFrame = requestAnimationFrame(step)
    }
    this.pulseFrame = requestAnimationFrame(step)
  }

  clearFocus() {
    if (!this.pointed) return
    this.stopPulse()
    this.pinned = false
    this.pointed = undefined
    this.setLocation(undefined)
    this.render()
  }

  focusEntity(entityId: string, pointId?: string, step = 0, minZoom = 0) {
    const { status, nodes, fallback } = this.targets.resolve(entityId, pointId)
    if (!nodes.length) return status
    const previous = this.pointed ? nodes.indexOf(this.pointed) : -1
    const index = step && previous >= 0 ? (previous + step + nodes.length) % nodes.length : 0
    const match = nodes[index]
    const bounds = visibleBounds(match)
    if (!bounds) return 'empty'
    this.fitToWindow = false
    this.pinned = true
    this.pointed = match
    if (this.camera.zoom < minZoom) this.controls.zoom(minZoom / this.camera.zoom)
    this.centerOn(bounds)
    this.setLocation({ entityId, pointId, index, total: nodes.length, kind: kindOf(match), fallback })
    return 'ready'
  }

  /** 只读定位任意指定 UUID 图元并触发自动清理的临时高亮，绝不触发任何文档修改。 */
  focusObjectById(uuid: string, entityId?: string, pointId?: string, minZoom = 0.92) {
    const match = this.getObjectById(uuid)
    if (!match) {
      if (entityId) return this.focusEntity(entityId, pointId, 0, minZoom)
      return 'missing' as const
    }
    const bounds = visibleBounds(match)
    if (!bounds) return shown(match) ? 'empty' as const : 'hidden' as const
    this.fitToWindow = false
    this.pinned = true
    this.pointed = match
    const { viewportWidth, viewportHeight } = this.viewPort
    const fitZoom = Math.min(
      bounds.width > 0 ? Math.max(1, viewportWidth - 96) / bounds.width : Infinity,
      bounds.height > 0 ? Math.max(1, viewportHeight - 96) / bounds.height : Infinity,
      1.6
    )
    const desired = Number.isFinite(fitZoom) ? Math.min(fitZoom, Math.max(this.camera.zoom, minZoom)) : Math.max(this.camera.zoom, minZoom)
    if (desired > this.camera.zoom) {
      this.controls.zoom(desired / this.camera.zoom)
    }
    this.centerOn(bounds)
    this.startPulse()
    if (entityId) {
      this.setLocation({ entityId, pointId, index: 0, total: 1, kind: kindOf(match), fallback: false })
    } else {
      this.setLocation(undefined)
    }
    return 'ready' as const
  }

  private hit(event: PointerEvent) {
    return this.targets.hit(this.getWorldByClient(event.clientX, event.clientY))
  }

  private onWheel = (event: WheelEvent) => {
    event.preventDefault()
    this.fitToWindow = false
    this.pinned = false
    this.controls.wheel(event)
  }

  private touchPair() {
    const [a, b] = this.pointers.values()
    const center = this.getPageByClient((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
    const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))
    return { center, distance }
  }

  private onDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    const [first] = this.pointers.values()
    if (first ? event.pointerType !== 'touch' || first.pointerType !== 'touch' : !event.isPrimary) return
    if (this.pointers.size >= 2) return this.cancelPan()
    this.pointers.set(event.pointerId, event)
    this.container.setPointerCapture(event.pointerId)
    if (!first) return this.controls.pointerdown(event)
    // Once a second contact arrives, neither release can be a device tap.
    this.controls.pointerup()
    this.moving = true
    const { center, distance } = this.touchPair()
    this.pinch = { anchor: this.getWorldByPage(center.x, center.y), distance, zoom: this.camera.zoom }
  }

  private onMove = (event: PointerEvent) => {
    if (!this.pointers.size) {
      if (event.pointerType !== 'touch') this.container.style.cursor = this.hit(event) ? 'pointer' : 'grab'
      return
    }
    const pointer = this.pointers.get(event.pointerId)
    if (!pointer) return
    if (!this.moving && Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) < 4) return
    this.pointers.set(event.pointerId, event)
    this.container.style.cursor = 'grabbing'
    this.moving = true
    this.fitToWindow = false
    this.pinned = false
    if (!this.pinch) return this.controls.pointermove(event)
    const { center, distance } = this.touchPair()
    const { minZoom, maxZoom } = this.controls
    const { anchor, zoom } = this.pinch
    const scale = Math.max(minZoom, Math.min(maxZoom, zoom * distance / this.pinch.distance))
    this.camera.zoom = scale
    this.camera.position.set(anchor.x * scale - center.x, anchor.y * scale - center.y)
    this.controls.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move', event))
  }

  private onUp = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return
    const [remaining] = this.pointers.values()
    if (remaining) {
      this.pinch = undefined
      this.controls.pointerdown(remaining)
      return
    }
    if (!this.moving) {
      this.pinned = false
      this.pointed = this.hit(event)
      this.setLocation(undefined)
      if (this.pointed) this.selectEntity(this.targets.selection(this.pointed)!)
      this.render()
    }
    this.cancelPan()
  }

  private onCancel = (event: PointerEvent) => {
    if (this.pointers.has(event.pointerId)) this.cancelPan()
  }

  private cancelPan = () => {
    this.pointers.clear()
    this.pinch = undefined
    this.moving = false
    this.controls.pointerup()
    this.container.style.cursor = 'grab'
  }

  update(snapshot: RuntimeSnapshot, motion: boolean, rate = 1) {
    for (const effect of this.effects) effect.update(snapshot)
    if (this.pointed && !visibleBounds(this.pointed)) this.clearFocus()
    this.playing = motion
    if (this.playing && rate !== this.rate) this.advanceClock()
    this.rate = rate
    this.hasMotion = this.effects.some(effect => effect.animated && shown(effect.node))
    if (this.playing && this.hasMotion) {
      this.previousTime ??= performance.now()
      if (this.animate === undefined) this.animate = requestAnimationFrame(this.tick)
    } else {
      // Freeze exactly the last visible frame. Readings and quality still update.
      this.previousTime = undefined
    }
    this.render()
  }

  private tick = (now: number) => {
    this.animate = undefined
    if (!this.playing || !this.hasMotion) return
    if (now - this.lastFrame > 1000 / 30) {
      this.lastFrame = now
      this.drawFrame()
    }
    this.animate = requestAnimationFrame(this.tick)
  }

  private advanceClock() {
    if (this.previousTime !== undefined) {
      const now = performance.now()
      this.elapsed += (now - this.previousTime) * this.rate
      this.previousTime = now
    }
  }

  drawFrame() {
    if (!this.effects) return
    this.advanceClock()
    applyFrame(this.effects, this.elapsed / 1000)
    super.drawFrame()
    const { ctx, dpr } = this
    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.textBaseline = 'middle'
    ctx.font = '600 12px Arial, sans-serif'
    const viewport = this.viewPort
    const zoom = this.camera.zoom
    // A visible meter already spells out the quality. Keep the fallback on
    // the wire when that meter is hidden or panned outside the viewport.
    const inView = (bounds: Bounds) => {
      const p = this.getPageByWorld(bounds.x, bounds.y)
      return p.x >= 0 && p.y >= 0 && p.x <= viewport.viewportWidth && p.y <= viewport.viewportHeight
    }
    for (const { node, badge, badgeColor, flowFaultId } of this.effects) {
      if (!badge || !shown(node) || !Number.isFinite(node.bounds.x) || !Number.isFinite(node.bounds.maxY)) continue
      if (flowFaultId && this.targets.hasReadout(flowFaultId, node.userData.entityId, inView)) continue
      const pos = this.getPageByWorld(node.bounds.x, node.bounds.maxY)
      drawBadge(ctx, badge, {
        x: pos.x, bottom: pos.y, width: node.bounds.width * zoom, height: node.bounds.height * zoom
      }, viewport, badgeColor)
    }
    const target = this.pointed && visibleBounds(this.pointed)
    if (target) {
      const { minX, minY, width, height } = target
      const pos = this.getPageByWorld(minX, minY)
      const pw = width * this.camera.zoom
      const ph = height * this.camera.zoom
      ctx.strokeStyle = '#1767DD'
      ctx.setLineDash([5, 3])
      ctx.lineWidth = 1.5
      ctx.strokeRect(pos.x - 7, pos.y - 7, pw + 14, ph + 14)

      const remaining = this.pulseUntil - performance.now()
      if (remaining > 0) {
        const progress = Math.min(1, Math.max(0, 1 - remaining / 1600))
        const fade = 1 - progress * progress
        const expand = 10 + progress * 16
        ctx.save()
        ctx.setLineDash([])
        ctx.strokeStyle = '#00A896'
        ctx.globalAlpha = 0.85 * fade
        ctx.lineWidth = 2.4
        ctx.strokeRect(pos.x - expand, pos.y - expand, pw + expand * 2, ph + expand * 2)
        ctx.fillStyle = '#1767DD'
        ctx.globalAlpha = 0.14 * fade
        ctx.fillRect(pos.x - 7, pos.y - 7, pw + 14, ph + 14)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  destroy() {
    this.playing = false
    this.stopPulse()
    if (this.animate !== undefined) cancelAnimationFrame(this.animate)
    this.resizeBoard.disconnect()
    this.container.removeEventListener('wheel', this.onWheel)
    this.container.removeEventListener('pointerdown', this.onDown)
    this.container.removeEventListener('pointermove', this.onMove)
    this.container.removeEventListener('pointerup', this.onUp)
    this.container.removeEventListener('pointercancel', this.onCancel)
    this.container.removeEventListener('lostpointercapture', this.onCancel)
    window.removeEventListener('blur', this.cancelPan)
    this.cancelPan()
    this.controls.removeAllListeners()
    this.pointed = undefined
    for (const effect of this.effects) effect.destroy()
    this.effects = []
    super.destroy()
  }
}
