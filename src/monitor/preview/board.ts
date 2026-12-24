import { Bounds, Box, Group, Line, Rect, Text, Vector2, Object2D, OrbitControler, OrbitEvent, Scene } from '@/dxCanvas'
import { Creator } from '@/dxCanvas/utils'
import type { PartialRoutingConfig } from '@/dxEditor/parallelLanes'
import type { GridLabelLodEntry } from '@/nodemap/dxDrawingCase'
import type { Binding, Drawing, RuntimeSnapshot } from '../model'
import { paintFlow } from './flow'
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
  private hoveredNode?: Object2D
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
        // 注意：BasicStyle.setOption 使用 Object.assign，必须显式写入数值 globalAlpha（不可 delete），否则旧降暗透明度会残留
        const style = { ...item.node.style, globalAlpha: nextAlpha }
        item.node.style = style
        item.node._style.setOption(style)
      }
    }
    // 1011 / 1014 走廊两侧平行护线同步降暗与恢复
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (uhvLayer instanceof Group) {
      for (const child of uhvLayer.children) {
        if (!child.uuid.startsWith('rail-')) continue
        const parts = child.uuid.split('-')
        const edgeId = parts[1]
        const focused = !active || (edgeId && active.has(edgeId))
        const style = { ...child.style, globalAlpha: focused ? 1 : dimFactor }
        child.style = style
        child._style.setOption(style)
      }
    }

    this.syncFlowSuppression()
    this.updateLabelLod()
    this.syncAnimationLoop()
    this.render()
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
          child.visible = zoom >= 0.22 || Boolean(focus && child.userData?.entityId && focus.has(child.userData.entityId))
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

    // 第一遍：强制显示选中、悬停及当前聚焦集合（但若聚焦集合超过 45 个仍做碰撞裁剪防糊屏）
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
      let desiredZoom: number
      if (match instanceof Line && (bounds.width > 80 || bounds.height > 80)) {
        const fitZ = Math.min(
          (viewportWidth - 140) / Math.max(60, bounds.width),
          (viewportHeight - 140) / Math.max(60, bounds.height),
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
        bounds.y * desiredZoom - viewportHeight / 2,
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
    const fitZoom = Math.min(
      bounds.width > 0 ? Math.max(1, viewportWidth - 96) / bounds.width : Infinity,
      bounds.height > 0 ? Math.max(1, viewportHeight - 96) / bounds.height : Infinity,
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
        bounds.y * desired - viewportHeight / 2,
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
    this.hoveredNode = undefined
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
        if (this.gridMode && (nextHoverId !== this.hoveredEntityId || target !== this.hoveredNode)) {
          this.hoveredEntityId = nextHoverId
          this.hoveredNode = target
          this.syncFlowSuppression()
          this.updateLabelLod()
          this.syncAnimationLoop()
          this.render()
        }
        if (this.onHover) {
          if (target && sel?.entityId) {
            this.onHover({
              entityId: sel.entityId,
              pointId: sel.pointId,
              objectName: target.name || kindOf(target),
              kind: kindOf(target),
              clientX: event.clientX,
              clientY: event.clientY,
              candidateCount: candidates.length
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
    this.hoveredNode = undefined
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
    if (this.hoveredEntityId || this.hoveredNode) {
      this.hoveredEntityId = ''
      this.hoveredNode = undefined
      if (this.gridMode) {
        this.syncFlowSuppression()
        this.updateLabelLod()
        this.render()
      }
    }
    this.onHover?.(undefined)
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

  private getLinePagePoints(line: Line): Vector2[] {
    const pts: Vector2[] = []
    const matrix = line.worldMatrix
    line.forEachPathPoint((lx, ly) => {
      const wp = new Vector2(lx, ly).applyMatrix3(matrix)
      pts.push(this.getPageByWorld(wp.x, wp.y))
    })
    return pts
  }

  private strokePagePolyline(ctx: CanvasRenderingContext2D, pts: Vector2[]) {
    if (pts.length < 2) return
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
    ctx.stroke()
  }

  /**
   * 节点地图专属贴合几何发光高亮渲染（取代生硬的矩形虚线包围框）：
   * - 线路：沿折线真实走向绘制多层霓虹发光光晕 + 白边描边 + 强化原色主干 + 首末两端锚点双环光圈 + 置顶流动箭头/粒子；
   * - 厂站 / 外送胶囊：绘制同心发光圆环或圆角胶囊光晕 + 动态扩散脉冲环；
   * - 悬停态：鼠标扫过任意细线或厂站时即时绘制轻量琥珀色贴合预高亮。
   */
  private paintGridHighlight(ctx: CanvasRenderingContext2D) {
    const zoom = this.camera.zoom
    const isLight = this.gridThemeMode === 'light'

    // 1. 悬停预高亮（非当前选中对象）
    const hovered = this.hoveredNode
    if (hovered && hovered !== this.pointed && shown(hovered)) {
      ctx.save()
      ctx.setLineDash([])
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (hovered instanceof Line) {
        const pts = this.getLinePagePoints(hovered)
        const basePx = Math.max(2, Number(hovered.style.lineWidth ?? 2.4) * zoom)
        ctx.strokeStyle = isLight ? 'rgba(234, 88, 12, 0.22)' : 'rgba(251, 191, 36, 0.26)'
        ctx.lineWidth = basePx + 9
        this.strokePagePolyline(ctx, pts)
        ctx.strokeStyle = isLight ? '#EA580C' : '#FBBF24'
        ctx.lineWidth = Math.max(3, basePx + 1.4)
        this.strokePagePolyline(ctx, pts)
      } else {
        const hb = visibleBounds(hovered)
        if (hb) {
          const pMin = this.getPageByWorld(hb.minX, hb.minY)
          const pw = hb.width * zoom
          const ph = hb.height * zoom
          const cx = pMin.x + pw / 2
          const cy = pMin.y + ph / 2
          if (hovered instanceof Box) {
            ctx.strokeStyle = isLight ? 'rgba(234, 88, 12, 0.28)' : 'rgba(251, 191, 36, 0.32)'
            ctx.lineWidth = 6
            ctx.beginPath()
            ctx.roundRect(pMin.x - 3, pMin.y - 3, pw + 6, ph + 6, 8)
            ctx.stroke()
            ctx.strokeStyle = isLight ? '#EA580C' : '#FBBF24'
            ctx.lineWidth = 2
            ctx.stroke()
          } else {
            const r = Math.max(8, Math.max(pw, ph) / 2)
            ctx.strokeStyle = isLight ? 'rgba(234, 88, 12, 0.24)' : 'rgba(251, 191, 36, 0.28)'
            ctx.lineWidth = 6
            ctx.beginPath()
            ctx.arc(cx, cy, r + 4, 0, Math.PI * 2)
            ctx.stroke()
            ctx.strokeStyle = isLight ? '#EA580C' : '#FBBF24'
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.arc(cx, cy, r + 4, 0, Math.PI * 2)
            ctx.stroke()
          }
        }
      }
      ctx.restore()
    }

    // 2. 选中对象贴合几何高亮 + 一度关联对端站柔和锚定环
    const selected = this.pointed
    const targetBounds = selected && visibleBounds(selected)
    if (!selected || !targetBounds) return

    const remaining = this.pulseUntil - performance.now()
    const pulseProgress = remaining > 0 ? Math.min(1, Math.max(0, 1 - remaining / 1600)) : -1
    const pulseFade = pulseProgress >= 0 ? 1 - pulseProgress * pulseProgress : 0

    // 为一度关联的对端厂站补一层柔和次级锚点环，拓扑连接关系一目了然
    if (this.focusEntities && this.focusEntities.size <= 36) {
      const primaryEid = this.targets.selection(selected)?.entityId
      ctx.save()
      ctx.setLineDash([])
      for (const eid of this.focusEntities) {
        if (eid === primaryEid || this.sub220EdgeIds.has(eid)) continue
        const statics = this.staticNodesByEntity.get(eid)
        const peerNode =
          statics?.find(s => s.node.tag === 'Img' || s.node.tag === 'Box')?.node ??
          this.effectsByEntity.get(eid)?.find(e => e.node.tag === 'Img')?.node
        if (!peerNode || peerNode === selected || !shown(peerNode)) continue
        const pb = visibleBounds(peerNode)
        if (!pb) continue
        const pPos = this.getPageByWorld(pb.minX, pb.minY)
        const pw = pb.width * zoom
        const ph = pb.height * zoom
        const cx = pPos.x + pw / 2
        const cy = pPos.y + ph / 2
        const r = Math.max(6, Math.max(pw, ph) / 2)
        ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.45)' : 'rgba(56, 189, 248, 0.55)'
        ctx.lineWidth = 2
        ctx.beginPath()
        if (peerNode instanceof Box) {
          ctx.roundRect(pPos.x - 3, pPos.y - 3, pw + 6, ph + 6, 8)
        } else {
          ctx.arc(cx, cy, r + 3.5, 0, Math.PI * 2)
        }
        ctx.stroke()
      }
      ctx.restore()
    }

    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (selected instanceof Line) {
      const pts = this.getLinePagePoints(selected)
      const basePx = Math.max(2.4, Number(selected.style.lineWidth ?? 3) * zoom)
      const baseColor =
        typeof selected.style.strokeStyle === 'string' && selected.style.strokeStyle !== '#CBD5E1'
          ? selected.style.strokeStyle
          : '#0284C7'

      // 外层柔光光晕
      ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.22)' : 'rgba(56, 189, 248, 0.28)'
      ctx.lineWidth = Math.max(15, basePx + 14)
      this.strokePagePolyline(ctx, pts)

      // 中层高饱和光带
      ctx.strokeStyle = isLight ? 'rgba(14, 165, 233, 0.45)' : 'rgba(56, 189, 248, 0.5)'
      ctx.lineWidth = Math.max(9.5, basePx + 7.5)
      this.strokePagePolyline(ctx, pts)

      // 脉冲扩散光带（点击或搜索飞达时沿整条折线扩散）
      if (pulseFade > 0) {
        ctx.save()
        ctx.globalAlpha = 0.72 * pulseFade
        ctx.strokeStyle = '#EA580C'
        ctx.lineWidth = Math.max(12, basePx + 10 + pulseProgress * 14)
        this.strokePagePolyline(ctx, pts)
        ctx.restore()
      }

      // 纯白反差隔离描边
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = Math.max(5.8, basePx + 3.6)
      this.strokePagePolyline(ctx, pts)

      // 鲜明主干芯线
      ctx.strokeStyle = baseColor
      ctx.lineWidth = Math.max(3.8, basePx + 1.6)
      this.strokePagePolyline(ctx, pts)

      // 若该线路有实时潮流，在发光芯线之上重绘一层高清置顶流动箭头/粒子，不被发光描边遮盖
      const eid = selected.userData?.entityId
      const lineEff = eid ? this.effectsByEntity.get(eid)?.find(e => e.node === selected) : undefined
      const rawBindings = (selected.userData?.bindings ?? []) as Binding[]
      const flowRule = rawBindings.find(b => b.effect === 'flow')
      if (lineEff && flowRule && lineEff.animated) {
        ctx.save()
        this.camera.transformInvert(ctx)
        selected.transform(ctx)
        const dir = (lineEff as unknown as { direction?: number }).direction ?? 1
        if (dir !== 0) {
          const boostRule: Binding = {
            ...flowRule,
            activeColor: baseColor === '#0284C7' ? '#FFFFFF' : '#FFFFFF'
          }
          paintFlow(ctx, selected, boostRule, this.elapsed / 1000, dir)
        }
        ctx.restore()
      }

      // 首末两端发光连接环
      if (pts.length >= 2) {
        for (const endPt of [pts[0], pts[pts.length - 1]]) {
          ctx.fillStyle = isLight ? 'rgba(2, 132, 199, 0.18)' : 'rgba(56, 189, 248, 0.24)'
          ctx.beginPath()
          ctx.arc(endPt.x, endPt.y, 11, 0, Math.PI * 2)
          ctx.fill()
          ctx.strokeStyle = '#FFFFFF'
          ctx.lineWidth = 3.2
          ctx.beginPath()
          ctx.arc(endPt.x, endPt.y, 6.5, 0, Math.PI * 2)
          ctx.stroke()
          ctx.strokeStyle = '#0284C7'
          ctx.lineWidth = 2.2
          ctx.beginPath()
          ctx.arc(endPt.x, endPt.y, 6.5, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
    } else if (selected instanceof Box) {
      const pos = this.getPageByWorld(targetBounds.minX, targetBounds.minY)
      const pw = targetBounds.width * zoom
      const ph = targetBounds.height * zoom
      ctx.fillStyle = isLight ? 'rgba(2, 132, 199, 0.14)' : 'rgba(56, 189, 248, 0.2)'
      ctx.strokeStyle = isLight ? 'rgba(2, 132, 199, 0.3)' : 'rgba(56, 189, 248, 0.38)'
      ctx.lineWidth = 7
      ctx.beginPath()
      ctx.roundRect(pos.x - 4, pos.y - 4, pw + 8, ph + 8, 10)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = '#0284C7'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.roundRect(pos.x - 4, pos.y - 4, pw + 8, ph + 8, 10)
      ctx.stroke()

      if (pulseFade > 0) {
        const exp = 8 + pulseProgress * 14
        ctx.globalAlpha = 0.85 * pulseFade
        ctx.strokeStyle = '#EA580C'
        ctx.lineWidth = 2.4
        ctx.beginPath()
        ctx.roundRect(pos.x - exp, pos.y - exp, pw + exp * 2, ph + exp * 2, 13)
        ctx.stroke()
      }
    } else {
      const pos = this.getPageByWorld(targetBounds.minX, targetBounds.minY)
      const pw = targetBounds.width * zoom
      const ph = targetBounds.height * zoom
      const cx = pos.x + pw / 2
      const cy = pos.y + ph / 2
      const r = Math.max(9, Math.max(pw, ph) / 2)
      const isGas = selected.name.includes('燃')
      const ringColor = isGas ? '#EA580C' : '#0284C7'
      const haloFill = isGas
        ? isLight ? 'rgba(234, 88, 12, 0.18)' : 'rgba(245, 158, 11, 0.26)'
        : isLight ? 'rgba(2, 132, 199, 0.18)' : 'rgba(56, 189, 248, 0.26)'

      // 外层柔光底盘
      ctx.fillStyle = haloFill
      ctx.beginPath()
      ctx.arc(cx, cy, r + 12, 0, Math.PI * 2)
      ctx.fill()

      // 纯白反差内环 + 高亮主锁定环
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cx, cy, r + 4.5, 0, Math.PI * 2)
      ctx.stroke()

      ctx.strokeStyle = ringColor
      ctx.lineWidth = 2.6
      ctx.beginPath()
      ctx.arc(cx, cy, r + 5, 0, Math.PI * 2)
      ctx.stroke()

      // 点击瞬间雷达扩散脉冲环
      if (pulseFade > 0) {
        const expR = r + 8 + pulseProgress * 18
        ctx.globalAlpha = 0.88 * pulseFade
        ctx.strokeStyle = isGas ? '#F59E0B' : '#0EA5E9'
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.arc(cx, cy, expR, 0, Math.PI * 2)
        ctx.stroke()
      }
    }

    // 3. 将当前聚焦集合内的厂站名称置顶重绘（带高反差描边衬底），防止高亮粗线压盖首末两端站名（如“星澜”“长原”）
    if (this.labelsEnabled && this.focusEntities && this.focusEntities.size <= 36) {
      ctx.globalAlpha = 1
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      for (const item of this.labelEntries) {
        if (!this.focusEntities.has(item.entityId)) continue
        const lblNode = this.labelNodeByUuid.get(item.uuid)
        if (!lblNode || !lblNode.visible) continue
        const p = this.getPageByWorld(item.x, item.y)
        const fontPx = Math.min(18, Math.max(12, Math.round(item.fontSize * lblNode.scale.x * zoom)))
        ctx.font = `700 ${fontPx}px "PingFang SC", "Microsoft YaHei", sans-serif`
        ctx.strokeStyle = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(17, 29, 46, 0.95)'
        ctx.lineWidth = 4.2
        ctx.strokeText(item.text, p.x, p.y)
        ctx.fillStyle = isLight ? '#0F172A' : '#F8FAFC'
        ctx.fillText(item.text, p.x, p.y)
      }
    }

    ctx.restore()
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
    if (this.gridMode) {
      this.paintGridHighlight(ctx)
      ctx.restore()
      return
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
        ctx.globalAlpha = 0.88 * fade
        ctx.lineWidth = 2.5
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
    this.stopFly()
    this.stopPulse()
    if (this.animate !== undefined) cancelAnimationFrame(this.animate)
    this.resizeBoard.disconnect()
    this.container.removeEventListener('wheel', this.onWheel)
    this.container.removeEventListener('pointerdown', this.onDown)
    this.container.removeEventListener('pointermove', this.onMove)
    this.container.removeEventListener('pointerup', this.onUp)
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
