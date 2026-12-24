import { Bounds, Box, Group, Line, Rect, Text, type Vector2, Object2D, OrbitControler, OrbitEvent, Scene } from '@/dxCanvas'
import { Creator } from '@/dxCanvas/utils'
import type { PartialRoutingConfig } from '@/dxEditor/parallelLanes'
import type { GridLabelLodEntry } from '@/nodemap/dxDrawingCase'
import type { Drawing, RuntimeSnapshot } from '../model'
import { applyFrame, Presentation } from './presentation'
import { drawBadge } from './readout'
import { kindOf } from '../references'
import { PreviewTargets, visibleBounds, shown, type PreviewSelection } from './targets'

export type MapLocation = {
  entityId: string, pointId?: string, index: number, total: number,
  kind: string, fallback: boolean
}

export type HoverPreviewInfo = {
  entityId: string
  pointId?: string
  objectName: string
  kind: string
  clientX: number
  clientY: number
  candidateCount: number
  mapRight?: number
  mapBottom?: number
}

export type CoLocatedState = {
  entities: Array<{ entityId: string; label: string; pointId?: string; node: Object2D }>
  activeIndex: number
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
  private flyFrame?: number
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

  // 大规模节点地图增强状态（按需启用，对常规变电站单线图零开销）
  private gridMode = false
  private gridThemeMode: 'dark' | 'light' = 'light'
  private labelsEnabled = true
  private full220Flow = false
  private hoveredEntityId = ''
  private focusEntities: ReadonlySet<string> | null = null
  private sub220EdgeIds: ReadonlySet<string> = new Set()
  private labelEntries: GridLabelLodEntry[] = []
  private labelNodeByUuid = new Map<string, Object2D>()
  private prevVisibleLabels = new Set<string>()
  private effectsByEntity = new Map<string, Presentation[]>()
  private staticNodesByEntity = new Map<string, Array<{ node: Object2D; baseAlpha: number }>>()
  private lastClickSpot?: { x: number; y: number; cycle: number }

  constructor(
    container: HTMLDivElement, drawing: Drawing,
    private selectEntity: (item: PreviewSelection) => void,
    private zoomChanged: (zoom: number) => void,
    private setLocation: (location?: MapLocation) => void,
    routing?: PartialRoutingConfig,
    private onHover?: (info?: HoverPreviewInfo) => void,
    private onCoLocated?: (state?: CoLocatedState) => void
  ) {
    super({ container })
    this.controls = new OrbitControler(this, { minZoom: 0.04, maxZoom: 16, zoomSpeed: 3 })
    this.controls.addEventListener(OrbitEvent.CHANGE, () => {
      this.zoomChanged(this.camera.zoom)
      if (this.gridMode) this.updateLabelLod()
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
      if (this.gridMode) this.updateLabelLod()
    }
    this.watchFonts(reframe)
    this.resizeBoard = new ResizeObserver(reframe)
    this.resizeBoard.observe(container)
    container.addEventListener('wheel', this.onWheel, { passive: false })
    container.addEventListener('pointerdown', this.onDown)
    container.addEventListener('pointermove', this.onMove)
    container.addEventListener('pointerup', this.onUp)
    container.addEventListener('dblclick', this.onDblClick)
    container.addEventListener('pointerleave', this.onLeave)
    container.addEventListener('pointercancel', this.onCancel)
    container.addEventListener('lostpointercapture', this.onCancel)
    window.addEventListener('blur', this.cancelPan)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    this.fit()
  }

  /** 为省级主干电网节点地图挂载智能标签抽稀（LOD）、一度拓扑透视降暗与 220kV 分级潮流控制 */
  configureGridMap(config: { labelEntries: GridLabelLodEntry[]; sub220EdgeIds: ReadonlySet<string> }) {
    this.gridMode = true
    this.labelEntries = config.labelEntries
    this.sub220EdgeIds = config.sub220EdgeIds
    this.labelNodeByUuid.clear()
    this.effectsByEntity.clear()
    this.staticNodesByEntity.clear()

    const presentationNodes = new Set<Object2D>()
    for (const eff of this.effects) {
      presentationNodes.add(eff.node)
      const eid = eff.node.userData?.entityId
      if (typeof eid === 'string' && eid) {
        const list = this.effectsByEntity.get(eid) ?? []
        list.push(eff)
        this.effectsByEntity.set(eid, list)
      }
    }

    const label220Group = this.getObjectById('layer-220kv-labels')
    if (label220Group) label220Group.visible = true

    this.traverse(node => {
      if (node === this || node instanceof Group && node.tag === 'Group') return
      if (node.uuid.startsWith('label-')) {
        this.labelNodeByUuid.set(node.uuid, node)
        return
      }
      if (node.uuid.startsWith('corridor-title-')) {
        const edgeId = node.uuid.slice('corridor-title-'.length)
        const list = this.staticNodesByEntity.get(edgeId) ?? []
        list.push({ node, baseAlpha: 1 })
        this.staticNodesByEntity.set(edgeId, list)
        return
      }
      const eid = node.userData?.entityId
      if (typeof eid === 'string' && eid && !presentationNodes.has(node)) {
        const list = this.staticNodesByEntity.get(eid) ?? []
        const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 1
        list.push({ node, baseAlpha })
        this.staticNodesByEntity.set(eid, list)
      }
    })

    this.syncFlowSuppression()
    this.updateLabelLod()
    this.syncAnimationLoop()
    this.render()
  }

  setFocusEntities(entityIds: ReadonlySet<string> | null) {
    this.focusEntities = entityIds && entityIds.size > 0 ? entityIds : null
    if (!this.gridMode) return
    this.applyFocusAlpha()
    this.syncFlowSuppression()
    this.updateLabelLod()
    this.syncAnimationLoop()
    this.render()
  }

  private applyFocusAlpha() {
    if (!this.gridMode) return
    const active = this.focusEntities
    const dimFactor = 0.14

    for (const [eid, list] of this.effectsByEntity) {
      const isFocused = !active || active.has(eid)
      const alpha = isFocused ? 1 : dimFactor
      const highlight220 = Boolean(active && active.size <= 45 && isFocused && this.sub220EdgeIds.has(eid))
      const base220 = this.gridThemeMode === 'light' ? '#CBD5E1' : '#4A6991'
      for (const eff of list) {
        eff.setDimAlpha(alpha)
        if (this.sub220EdgeIds.has(eid)) {
          eff.setBaseStroke(highlight220 ? '#0284C7' : base220)
        }
      }
    }
    for (const [eid, list] of this.staticNodesByEntity) {
      const focused = !active || active.has(eid)
      for (const item of list) {
        const nextAlpha = focused ? item.baseAlpha : Number((item.baseAlpha * dimFactor).toFixed(3))
        const style = { ...item.node.style, globalAlpha: nextAlpha }
        item.node.style = style
        item.node._style.setOption(style)
      }
    }
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (uhvLayer instanceof Group) {
      for (const child of uhvLayer.children) {
        if (!child.uuid.startsWith('rail-')) continue
        const parts = child.uuid.split('-')
        const edgeId = parts[1]
        const focused = !active || Boolean(edgeId && active.has(edgeId))
        const style = { ...child.style, globalAlpha: focused ? 1 : dimFactor }
        child.style = style
        child._style.setOption(style)
      }
    }
  }

  setFull220Flow(enabled: boolean) {
    if (this.full220Flow === enabled) return
    this.full220Flow = enabled
    this.syncFlowSuppression()
    this.syncAnimationLoop()
    this.render()
  }

  setLayerVisible(layerUuid: string, visible: boolean) {
    if (layerUuid === 'station-labels') {
      this.labelsEnabled = visible
      const g1 = this.getObjectById('layer-backbone-labels')
      const g2 = this.getObjectById('layer-220kv-labels')
      if (g1) g1.visible = visible
      if (g2) g2.visible = visible
      if (visible) this.updateLabelLod()
      this.render()
      return
    }
    const layer = this.getObjectById(layerUuid)
    if (layer) {
      layer.visible = visible
      this.syncAnimationLoop()
      this.render()
    }
  }

  setGridTheme(theme: 'dark' | 'light') {
    this.gridThemeMode = theme
    const isLight = theme === 'light'
    const frame = this.getObjectById('nm-bg-frame')
    if (frame instanceof Rect) {
      frame.style = {
        ...frame.style,
        fillStyle: isLight ? '#F8FAFC' : '#16253B',
        strokeStyle: isLight ? '#CBD5E1' : '#2A4365'
      }
      frame._style.setOption(frame.style)
    }
    const riverBed = this.getObjectById('nm-river-bed')
    if (riverBed instanceof Line) {
      riverBed.style = { ...riverBed.style, strokeStyle: isLight ? '#DBEAFE' : '#1B3F6B' }
      riverBed._style.setOption(riverBed.style)
    }
    const riverCore = this.getObjectById('nm-river-core')
    if (riverCore instanceof Line) {
      riverCore.style = { ...riverCore.style, strokeStyle: isLight ? '#BFDBFE' : '#285994' }
      riverCore._style.setOption(riverCore.style)
    }
    for (const zoneId of ['nm-zone-north', 'nm-zone-south']) {
      const z = this.getObjectById(zoneId)
      if (z instanceof Text) {
        z.style = { ...z.style, fillStyle: isLight ? '#64748B' : '#7A9CC6' }
        z._style.setOption(z.style)
      }
    }
    const riverZone = this.getObjectById('nm-zone-river')
    if (riverZone instanceof Text) {
      riverZone.style = { ...riverZone.style, fillStyle: isLight ? '#1D4ED8' : '#7DD3FC' }
      riverZone._style.setOption(riverZone.style)
    }
    const layer220 = this.getObjectById('layer-220kv-lines')
    if (layer220 instanceof Group) {
      const stroke = isLight ? '#CBD5E1' : '#4A6991'
      for (const line of layer220.children) {
        if (!(line instanceof Line)) continue
        line.style = { ...line.style, strokeStyle: stroke }
        line._style.setOption(line.style)
        const effs = this.effectsByEntity.get(line.userData?.entityId)
        if (effs) {
          for (const eff of effs) eff.setBaseStroke(stroke)
        }
      }
    }
    const portals = this.getObjectById('layer-converters-portals')
    if (portals instanceof Group) {
      for (const item of portals.children) {
        if (!(item instanceof Box)) continue
        item.style = {
          ...item.style,
          fillStyle: isLight ? '#FFFFFF' : '#1E3350',
          strokeStyle: isLight ? '#3B82F6' : '#60A5FA'
        }
        item._style.setOption(item.style)
        for (const child of item.children) {
          if (child instanceof Text) {
            child.style = { ...child.style, fillStyle: isLight ? '#0F172A' : '#F1F5F9' }
            child._style.setOption(child.style)
          }
        }
      }
    }
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (uhvLayer instanceof Group) {
      for (const item of uhvLayer.children) {
        if (item instanceof Text && item.uuid.startsWith('corridor-title-')) {
          item.style = { ...item.style, fillStyle: isLight ? '#1E40AF' : '#93C5FD' }
          item._style.setOption(item.style)
        }
      }
    }
    for (const groupUuid of ['layer-backbone-labels', 'layer-220kv-labels']) {
      const grp = this.getObjectById(groupUuid)
      if (!(grp instanceof Group)) continue
      for (const lbl of grp.children) {
        if (!(lbl instanceof Text)) continue
        const isHub = groupUuid === 'layer-backbone-labels'
        const isGas = lbl.name.includes('燃')
        const isConv = lbl.name.includes('换流')
        const color = isLight
          ? isGas ? '#9A3412' : isConv ? '#0E7490' : isHub ? '#0F172A' : '#475569'
          : isGas ? '#FDE68A' : isConv ? '#A5F3FC' : isHub ? '#F1F5F9' : '#B4C6DC'
        lbl.style = {
          ...lbl.style,
          fillStyle: color,
          shadowColor: isLight ? '#FFFFFF' : '#111D2E',
          shadowBlur: 5
        }
        lbl._style.setOption(lbl.style)
      }
    }
    this.render()
  }

  private syncFlowSuppression() {
    if (!this.gridMode) return
    const focus = this.focusEntities
    for (const eid of this.sub220EdgeIds) {
      const effs = this.effectsByEntity.get(eid)
      if (!effs) continue
      const allow = this.full220Flow || eid === this.hoveredEntityId || Boolean(focus && focus.has(eid))
      for (const eff of effs) eff.setFlowSuppressed(!allow)
    }
  }

  /** O(N) 屏幕像素网格防重叠标签抽稀 + 屏幕字号自适应补偿：鸟瞰全景下核心燃机/换流站站名依然清晰可读且互不压盖 */
  private updateLabelLod() {
    if (!this.gridMode || !this.labelsEnabled || !this.labelEntries.length) return
    const zoom = this.camera.zoom
    const camX = this.camera.position.x
    const camY = this.camera.position.y
    const { viewportWidth, viewportHeight } = this.viewPort
    const selectedEid = this.pointed ? this.targets.selection(this.pointed)?.entityId ?? '' : ''
    const focus = this.focusEntities
    const textScale = Math.max(0.88, Math.min(4.6, 0.86 / Math.max(0.08, zoom)))

    // 同步补偿特高压/直流走廊铭牌字号
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (uhvLayer instanceof Group) {
      const corridorScale = Math.max(0.9, Math.min(3.8, 0.82 / Math.max(0.08, zoom)))
      for (const child of uhvLayer.children) {
        if (child.uuid.startsWith('corridor-title-')) {
          const edgeId = child.uuid.slice('corridor-title-'.length)
          child.visible =
            (zoom >= 0.22 && (!focus || focus.has(edgeId))) ||
            edgeId === selectedEid ||
            edgeId === this.hoveredEntityId ||
            Boolean(focus && focus.size <= 36 && focus.has(edgeId))
          if (child.visible) child.scale.set(corridorScale, corridorScale)
        }
      }
    }

    const cellW = 58
    const cellH = 24
    const occupied = new Set<number>()
    const nextVisible = new Set<string>()

    const markAndCheck = (sx: number, sy: number, halfW: number, halfH: number, force: boolean): boolean => {
      const c0 = Math.floor((sx - halfW) / cellW)
      const c1 = Math.floor((sx + halfW) / cellW)
      const r0 = Math.floor((sy - halfH) / cellH)
      const r1 = Math.floor((sy + halfH) / cellH)
      if (!force) {
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            if (occupied.has((r + 4096) * 16384 + (c + 4096))) return false
          }
        }
      }
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          occupied.add((r + 4096) * 16384 + (c + 4096))
        }
      }
      return true
    }

    // 第一遍：强制显示选中、悬停及当前一度拓扑小集合内的全部厂站名
    const forceUnconditional = (eid: string) =>
      eid === selectedEid || eid === this.hoveredEntityId || Boolean(focus && focus.size <= 45 && focus.has(eid))

    for (const item of this.labelEntries) {
      if (!forceUnconditional(item.entityId)) continue
      const node = this.labelNodeByUuid.get(item.uuid)
      if (!node) continue
      node.scale.set(textScale, textScale)
      const sx = item.x * zoom - camX
      const sy = item.y * zoom - camY
      const screenFont = item.fontSize * textScale * zoom
      const halfW = Math.max(24, item.text.length * screenFont * 0.56 + 8)
      markAndCheck(sx, sy, halfW, screenFont * 0.65 + 3, true)
      node.visible = true
      nextVisible.add(item.uuid)
    }

    // 第二遍：按优先级与缩放阈值进行防碰撞排布（带迟滞防抖，避免缩放临界点闪烁）
    for (const item of this.labelEntries) {
      if (nextVisible.has(item.uuid)) continue
      const node = this.labelNodeByUuid.get(item.uuid)
      if (!node) continue

      const inLargeFocus = Boolean(focus && focus.size > 45 && focus.has(item.entityId))
      if (focus && !focus.has(item.entityId)) {
        node.visible = false
        continue
      }

      const wasVisible = this.prevVisibleLabels.has(item.uuid)
      const threshold = inLargeFocus ? item.minZoom * 0.55 : wasVisible ? item.minZoom * 0.86 : item.minZoom
      if (zoom < threshold) {
        node.visible = false
        continue
      }

      const sx = item.x * zoom - camX
      const sy = item.y * zoom - camY
      if (sx < -120 || sy < -40 || sx > viewportWidth + 120 || sy > viewportHeight + 40) {
        node.visible = false
        continue
      }

      const screenFont = item.fontSize * textScale * zoom
      const halfW = item.text.length * screenFont * 0.58 + 10
      const halfH = screenFont * 0.68 + 4
      if (markAndCheck(sx, sy, halfW, halfH, false)) {
        node.scale.set(textScale, textScale)
        node.visible = true
        nextVisible.add(item.uuid)
      } else {
        node.visible = false
      }
    }

    this.prevVisibleLabels = nextVisible
  }

  private stopFly() {
    if (this.flyFrame !== undefined) {
      cancelAnimationFrame(this.flyFrame)
      this.flyFrame = undefined
    }
  }

  private animateCameraTo(targetZoom: number, targetX: number, targetY: number, durationMs = 300) {
    this.stopFly()
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const clampedZoom = Math.max(this.controls.minZoom, Math.min(this.controls.maxZoom, targetZoom))
    const startZoom = this.camera.zoom
    const startX = this.camera.position.x
    const startY = this.camera.position.y

    if (
      reduced ||
      durationMs <= 0 ||
      (Math.abs(clampedZoom - startZoom) < 1e-4 && Math.hypot(targetX - startX, targetY - startY) < 1.5)
    ) {
      this.camera.zoom = clampedZoom
      this.camera.position.set(targetX, targetY)
      this.zoomChanged(this.camera.zoom)
      if (this.gridMode) this.updateLabelLod()
      this.render()
      return
    }

    const t0 = performance.now()
    const step = (now: number) => {
      this.flyFrame = undefined
      const raw = Math.min(1, (now - t0) / durationMs)
      const ease = 1 - Math.pow(1 - raw, 3)
      this.camera.zoom = startZoom + (clampedZoom - startZoom) * ease
      this.camera.position.set(startX + (targetX - startX) * ease, startY + (targetY - startY) * ease)
      this.zoomChanged(this.camera.zoom)
      if (this.gridMode) this.updateLabelLod()
      this.drawFrame()
      if (raw < 1) {
        this.flyFrame = requestAnimationFrame(step)
      }
    }
    this.flyFrame = requestAnimationFrame(step)
  }

  fit(smooth = false) {
    this.stopFly()
    this.area = undefined
    this.fitToWindow = true
    this.clearFocus()
    if (smooth) {
      this.flyBoundsList(this.fitGraph)
      return
    }
    this.controls.zoomGraph(this.fitGraph, 30, 2.5)
    if (this.gridMode) this.updateLabelLod()
    this.render()
  }

  fitArea(include: (node: Object2D) => boolean, smooth = false) {
    const nodes: Object2D[] = []
    this.traverse(node => {
      if (node !== this && include(node) && visibleBounds(node)) nodes.push(node)
    })
    if (!nodes.length) return false
    this.clearFocus()
    this.fitToWindow = true
    this.area = nodes
    if (smooth) {
      this.flyBoundsList(nodes)
      return true
    }
    this.controls.zoomGraph(nodes, 30, 2.5)
    if (this.gridMode) this.updateLabelLod()
    this.render()
    return true
  }

  private flyBoundsList(list: Pick<Object2D, 'bounds'>[]) {
    const box = new Bounds()
    for (const item of list) box.include(item.bounds)
    if (!Number.isFinite(box.x) || !Number.isFinite(box.y)) return
    const { viewportWidth, viewportHeight } = this.viewPort
    const pad = 44
    const zx = (viewportWidth - pad * 2) / Math.max(40, box.width)
    const zy = (viewportHeight - pad * 2) / Math.max(40, box.height)
    const targetZoom = Math.max(this.controls.minZoom, Math.min(2.2, Math.min(zx, zy)))
    const targetX = box.x * targetZoom - viewportWidth / 2
    const targetY = box.y * targetZoom - viewportHeight / 2
    this.animateCameraTo(targetZoom, targetX, targetY, 340)
  }

  zoomBy(factor: number) {
    this.stopFly()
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
    if (this.gridMode) this.updateLabelLod()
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
    this.onCoLocated?.(undefined)
    if (!this.pointed && !this.focusEntities) return
    this.stopPulse()
    this.pinned = false
    this.pointed = undefined
    this.setLocation(undefined)
    if (this.gridMode) this.updateLabelLod()
    this.render()
  }

  focusEntity(entityId: string, pointId?: string, step = 0, minZoom = 0, smooth = false) {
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
    this.setLocation({ entityId, pointId, index, total: nodes.length, kind: kindOf(match), fallback })

    if (smooth) {
      const { viewportWidth, viewportHeight } = this.viewPort
      const padTop = this.gridMode ? 96 : 70
      const padBottom = this.gridMode ? 88 : 70
      const padSide = this.gridMode ? 96 : 70
      const usableW = Math.max(80, viewportWidth - padSide * 2)
      const usableH = Math.max(80, viewportHeight - padTop - padBottom)
      const safeCenterY = padTop + usableH / 2
      let desiredZoom: number
      if (match instanceof Line && (bounds.width > 80 || bounds.height > 80)) {
        const fitZ = Math.min(
          usableW / Math.max(60, bounds.width),
          usableH / Math.max(60, bounds.height),
          1.35
        )
        desiredZoom = Math.max(0.22, Math.min(1.35, fitZ))
      } else {
        desiredZoom = Math.max(this.camera.zoom, minZoom || 0.72)
      }
      this.startPulse()
      this.animateCameraTo(
        desiredZoom,
        bounds.x * desiredZoom - viewportWidth / 2,
        bounds.y * desiredZoom - safeCenterY,
        300
      )
      return 'ready'
    }

    if (this.camera.zoom < minZoom) this.controls.zoom(minZoom / this.camera.zoom)
    this.centerOn(bounds)
    return 'ready'
  }

  /** 只读定位任意指定 UUID 图元并触发自动清理的临时高亮，绝不触发任何文档修改。 */
  focusObjectById(uuid: string, entityId?: string, pointId?: string, minZoom = 0.92, smooth = false) {
    const match = this.getObjectById(uuid)
    if (!match) {
      if (entityId) return this.focusEntity(entityId, pointId, 0, minZoom, smooth)
      return 'missing' as const
    }
    const bounds = visibleBounds(match)
    if (!bounds) return shown(match) ? 'empty' as const : 'hidden' as const
    this.fitToWindow = false
    this.pinned = true
    this.pointed = match
    const { viewportWidth, viewportHeight } = this.viewPort
    const padTop = this.gridMode ? 96 : 48
    const padBottom = this.gridMode ? 88 : 48
    const padSide = this.gridMode ? 96 : 48
    const usableW = Math.max(80, viewportWidth - padSide * 2)
    const usableH = Math.max(80, viewportHeight - padTop - padBottom)
    const safeCenterY = padTop + usableH / 2
    const fitZoom = Math.min(
      bounds.width > 0 ? usableW / bounds.width : Infinity,
      bounds.height > 0 ? usableH / bounds.height : Infinity,
      1.6
    )
    const desired = Number.isFinite(fitZoom)
      ? match instanceof Line && (bounds.width > 90 || bounds.height > 90)
        ? Math.max(0.22, fitZoom)
        : Math.min(fitZoom, Math.max(this.camera.zoom, minZoom))
      : Math.max(this.camera.zoom, minZoom)

    if (entityId) {
      this.setLocation({ entityId, pointId, index: 0, total: 1, kind: kindOf(match), fallback: false })
    } else {
      this.setLocation(undefined)
    }
    this.startPulse()

    if (smooth) {
      this.animateCameraTo(
        desired,
        bounds.x * desired - viewportWidth / 2,
        bounds.y * desired - safeCenterY,
        300
      )
      return 'ready' as const
    }

    if (desired > this.camera.zoom) {
      this.controls.zoom(desired / this.camera.zoom)
    }
    this.centerOn(bounds)
    return 'ready' as const
  }

  selectCandidateAt(index: number, candidates: CoLocatedState['entities']) {
    const item = candidates[index]
    if (!item) return
    this.pointed = item.node
    this.onCoLocated?.({ entities: candidates, activeIndex: index })
    this.selectEntity({ entityId: item.entityId, pointId: item.pointId })
    if (this.gridMode) this.updateLabelLod()
    this.startPulse(1100)
    this.render()
  }

  private hit(event: PointerEvent, cycleIndex = 0) {
    return this.targets.hitAt(this.getWorldByClient(event.clientX, event.clientY), this, cycleIndex)
  }

  private onWheel = (event: WheelEvent) => {
    event.preventDefault()
    this.stopFly()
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
    this.stopFly()
    const [first] = this.pointers.values()
    if (first ? event.pointerType !== 'touch' || first.pointerType !== 'touch' : !event.isPrimary) return
    if (this.pointers.size >= 2) return this.cancelPan()
    this.pointers.set(event.pointerId, event)
    this.container.setPointerCapture(event.pointerId)
    if (!first) return this.controls.pointerdown(event)
    // Once a second contact arrives, neither release can be a device tap.
    this.controls.pointerup()
    this.moving = true
    this.onHover?.(undefined)
    const { center, distance } = this.touchPair()
    this.pinch = { anchor: this.getWorldByPage(center.x, center.y), distance, zoom: this.camera.zoom }
  }

  private onMove = (event: PointerEvent) => {
    if (!this.pointers.size) {
      if (event.pointerType !== 'touch') {
        const { target, candidates } = this.hit(event)
        this.container.style.cursor = target ? 'pointer' : 'grab'
        const sel = target ? this.targets.selection(target) : undefined
        const nextHoverId = sel?.entityId ?? ''
        if (this.gridMode && nextHoverId !== this.hoveredEntityId) {
          this.hoveredEntityId = nextHoverId
          this.syncFlowSuppression()
          this.updateLabelLod()
          this.syncAnimationLoop()
          this.render()
        }
        if (this.onHover) {
          if (target && sel?.entityId) {
            const rect = this.container.getBoundingClientRect()
            this.onHover({
              entityId: sel.entityId,
              pointId: sel.pointId,
              objectName: target.name || kindOf(target),
              kind: kindOf(target),
              clientX: event.clientX,
              clientY: event.clientY,
              candidateCount: candidates.length,
              mapRight: rect.right,
              mapBottom: rect.bottom
            })
          } else {
            this.onHover(undefined)
          }
        }
      }
      return
    }
    const pointer = this.pointers.get(event.pointerId)
    if (!pointer) return
    if (!this.moving && Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) < 4) return
    this.pointers.set(event.pointerId, event)
    this.container.style.cursor = 'grabbing'
    this.moving = true
    this.onHover?.(undefined)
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

  private onLeave = () => {
    if (this.hoveredEntityId) {
      this.hoveredEntityId = ''
      if (this.gridMode) {
        this.syncFlowSuppression()
        this.updateLabelLod()
        this.render()
      }
    }
    this.onHover?.(undefined)
  }

  private onDblClick = (event: MouseEvent) => {
    if (!this.gridMode) return
    const worldPt = this.getWorldByClient(event.clientX, event.clientY)
    const { target } = this.targets.hitAt(worldPt, this, 0)
    if (target) return
    const pagePt = this.getPageByClient(event.clientX, event.clientY)
    const nextZoom = Math.min(this.controls.maxZoom, this.camera.zoom * 1.8)
    this.fitToWindow = false
    this.pinned = false
    this.animateCameraTo(nextZoom, worldPt.x * nextZoom - pagePt.x, worldPt.y * nextZoom - pagePt.y, 240)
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
      const sameSpot =
        this.lastClickSpot && Math.hypot(event.clientX - this.lastClickSpot.x, event.clientY - this.lastClickSpot.y) <= 6
      const nextCycle = sameSpot ? this.lastClickSpot!.cycle + 1 : 0
      const { target, candidates } = this.hit(event, nextCycle)
      this.lastClickSpot = target ? { x: event.clientX, y: event.clientY, cycle: nextCycle } : undefined
      this.pointed = target
      this.setLocation(undefined)

      if (this.pointed) {
        const sel = this.targets.selection(this.pointed)!
        this.selectEntity(sel)
        if (this.onCoLocated) {
          if (candidates.length > 1) {
            const entities = candidates
              .map(node => {
                const s = this.targets.selection(node)
                return s ? { entityId: s.entityId, label: node.name || s.entityId, pointId: s.pointId, node } : undefined
              })
              .filter((x): x is NonNullable<typeof x> => Boolean(x))
            const activeIndex = Math.max(0, entities.findIndex(e => e.entityId === sel.entityId))
            this.onCoLocated(entities.length > 1 ? { entities, activeIndex } : undefined)
          } else {
            this.onCoLocated(undefined)
          }
        }
        this.startPulse(1100)
      } else {
        this.onCoLocated?.(undefined)
        if (this.gridMode) {
          this.selectEntity({ entityId: '' })
        }
      }
      if (this.gridMode) this.updateLabelLod()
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

  private onVisibilityChange = () => {
    if (document.hidden) {
      if (this.animate !== undefined) {
        cancelAnimationFrame(this.animate)
        this.animate = undefined
      }
      this.previousTime = undefined
    } else {
      this.syncAnimationLoop()
    }
  }

  private syncAnimationLoop() {
    this.hasMotion = this.effects.some(effect => effect.animated && shown(effect.node))
    if (this.playing && this.hasMotion && !document.hidden) {
      this.previousTime ??= performance.now()
      if (this.animate === undefined) this.animate = requestAnimationFrame(this.tick)
    } else {
      this.previousTime = undefined
    }
  }

  update(snapshot: RuntimeSnapshot, motion: boolean, rate = 1) {
    for (const effect of this.effects) effect.update(snapshot)
    if (this.pointed && !visibleBounds(this.pointed)) this.clearFocus()
    this.playing = motion
    if (this.playing && rate !== this.rate) this.advanceClock()
    this.rate = rate
    this.syncAnimationLoop()
    this.render()
  }

  private tick = (now: number) => {
    this.animate = undefined
    if (!this.playing || !this.hasMotion || document.hidden) return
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
      ctx.strokeStyle = this.gridMode ? '#0284C7' : '#1767DD'
      ctx.setLineDash([5, 3])
      ctx.lineWidth = this.gridMode ? 2.2 : 1.5
      ctx.strokeRect(pos.x - 7, pos.y - 7, pw + 14, ph + 14)

      const remaining = this.pulseUntil - performance.now()
      if (remaining > 0) {
        const progress = Math.min(1, Math.max(0, 1 - remaining / 1600))
        const fade = 1 - progress * progress
        const expand = 10 + progress * 16
        ctx.save()
        ctx.setLineDash([])
        ctx.strokeStyle = this.gridMode ? '#EA580C' : '#00A896'
        ctx.globalAlpha = 0.88 * fade
        ctx.lineWidth = 2.5
        ctx.strokeRect(pos.x - expand, pos.y - expand, pw + expand * 2, ph + expand * 2)
        ctx.fillStyle = this.gridMode ? '#0284C7' : '#1767DD'
        ctx.globalAlpha = 0.14 * fade
        ctx.fillRect(pos.x - 7, pos.y - 7, pw + 14, ph + 14)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  destroy() {
    this.playing = false
    this.stopFly()
    this.stopPulse()
    if (this.animate !== undefined) cancelAnimationFrame(this.animate)
    this.resizeBoard.disconnect()
    this.container.removeEventListener('wheel', this.onWheel)
    this.container.removeEventListener('pointerdown', this.onDown)
    this.container.removeEventListener('pointermove', this.onMove)
    this.container.removeEventListener('pointerup', this.onUp)
    this.container.removeEventListener('dblclick', this.onDblClick)
    this.container.removeEventListener('pointerleave', this.onLeave)
    this.container.removeEventListener('pointercancel', this.onCancel)
    this.container.removeEventListener('lostpointercapture', this.onCancel)
    window.removeEventListener('blur', this.cancelPan)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.cancelPan()
    this.controls.removeAllListeners()
    this.pointed = undefined
    this.hoveredNode = undefined
    this.labelNodeByUuid.clear()
    this.effectsByEntity.clear()
    this.staticNodesByEntity.clear()
    for (const effect of this.effects) effect.destroy()
    this.effects = []
    super.destroy()
  }
}
