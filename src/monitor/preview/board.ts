import {
  type Bounds,
  Creator,
  DEFAULT_MAX_LAYER_PIXELS,
  Object2D,
  OrbitEvent,
  Scene,
  ViewportController,
  type FitPadding
} from '@dx/canvas'
import type { Grid25DVfxMeta, GridLabelLodEntry } from '#core/plugins/gridNodeMapPlugin'
import type { PartialRoutingConfig } from '#core/topology/parallelLanes'
import type { EnergizationResult, TopologyGraph } from '#core/topology/topologyEnergize'
import { createThemeColorResolver, type CanvasThemeProfile } from '@/shared/themeStore'
import type { Drawing, PageLink, RuntimeSnapshot } from '../model'
import { getActiveDrawingPage, getAllDrawingPages, isMultiPageDrawing } from '../pages'
import {
  applyBoardFocusAlpha,
  configureBoardGridMap,
  setBoardGridTheme,
  syncBoardFlowSuppression,
  updateBoardLabelLod
} from './boardGridController'
import {
  flushBoardHover,
  focusBoardEntity,
  focusBoardObjectById,
  handleBoardCanvasTap,
  handleBoardDblClick,
  handleBoardPointerLeave,
  selectBoardCandidateAt
} from './boardInteraction'
import { paintBoardOverlayPass } from './boardMonitorOverlay'
import {
  type CoLocatedState,
  HOVER_TRACK_ID,
  type HoverPreviewInfo,
  isDarkHex,
  isMobileCoarseViewport,
  type MapLocation,
  MOTION_TRACK_ID,
  OVERLAY_FLUSH_TRACK_ID,
  PULSE_TRACK_ID,
  type TopologySwitchClickPayload
} from './boardTypes'
import {
  applyBoardTopologyVisuals,
  centerBoardOn,
  computeBoardActiveFitGraph,
  fitBoardArea,
  fitBoardView,
  type MonitorBoardViewportHost,
  refreshBoardContentBounds,
  setBoardLayerVisible,
  setBoardTopologySimulation,
  syncBoardGridCameraLimits,
  zoomBoardBy
} from './boardViewportCamera'
import {
  applyFrame,
  createPresentationDecorator,
  createPreviewTrendFrameDecorator,
  createTopologyDeEnergizeDecorator,
  Presentation,
  type TopologyDeEnergizeDecoratorHandle
} from './presentation'
import { PreviewTargets, type PreviewSelection, shown, visibleBounds } from './targets'

export type {
  CoLocatedState,
  HoverPreviewInfo,
  HoverTopologySwitchInfo,
  MapLocation,
  TopologySwitchClickPayload
} from './boardTypes'

/** One preview = one scene + camera. It has no EditorView, keyboard commands,
 * history, storage or editing controls. */
export class MonitorBoard extends Scene implements MonitorBoardViewportHost {
  controls: ViewportController
  private destroyedBoard = false
  area?: Pick<Object2D, 'bounds'>[]
  effects: Presentation[] = []
  targets: PreviewTargets
  pointed?: Object2D
  fitToWindow = true
  pinned = false
  private resizeBoard: ResizeObserver
  pulseUntil = 0
  pulseDuration = 1600
  private lastFrame = -Infinity
  elapsed = 0
  private rate = 1
  private previousTime?: number
  private playing = false
  private hasMotion = false
  private hasBaseMotion = false
  pendingBaseFlush = false
  pendingOverlayFlush = false
  private _overlayOnlyFrame = false
  private readonly baseVisualSigs = new Map<Presentation, string>()

  gridMode = false
  multiPageStage = false
  boundsLimitEnabled = true
  private rawBackground = '#F6F9FD'
  darkSurface = false
  canvasThemeProfile?: CanvasThemeProfile
  gridThemeMode: 'dark' | 'light' = 'light'
  labelsEnabled = true
  full220Flow = false
  hoveredEntityId = ''
  hoveredNode?: Object2D
  pendingHover?: { clientX: number; clientY: number; pointerType: string }
  gridWorldBounds?: { minX: number; minY: number; maxX: number; maxY: number }
  focusEntities: ReadonlySet<string> | null = null
  sub220EdgeIds: ReadonlySet<string> = new Set()
  labelEntries: GridLabelLodEntry[] = []
  labelNodeByUuid = new Map<string, Object2D>()
  prevVisibleLabels = new Set<string>()
  effectsByEntity = new Map<string, Presentation[]>()
  staticNodesByEntity = new Map<string, Array<{ node: Object2D; baseAlpha: number }>>()
  vfx25d?: Grid25DVfxMeta
  latestSamples: RuntimeSnapshot['samples'] = {}
  lastClickSpot?: { x: number; y: number; cycle: number }

  readonly validPageLinkIds: ReadonlySet<string> | null
  readonly currentStagePageId: string
  readonly presentationByUuid = new Map<string, Presentation>()
  readonly topologyDecorator: TopologyDeEnergizeDecoratorHandle
  topologySimActive = false
  topologyGraph: TopologyGraph | null = null
  topologyResult: EnergizationResult | null = null
  topologyConductiveNodes = new Map<string, Object2D>()
  topologySwitchNodes = new Map<string, Object2D>()
  topologySwitchPaintList: Object2D[] = []

  selectEntity: (item: PreviewSelection) => void
  private zoomChanged: (zoom: number) => void
  setLocation: (location?: MapLocation) => void
  onHover?: (info?: HoverPreviewInfo) => void
  onCoLocated?: (state?: CoLocatedState) => void
  onControlAction?: (pointId: string, mode: 'on' | 'off' | 'toggle') => void
  onPageLink?: (link: PageLink) => void
  onTopologySwitchClick?: (payload: TopologySwitchClickPayload) => void
  onViewportInteract?: () => void
  private onPinchStart?: () => void

  get sceneRef(): Scene { return this }

  constructor(
    container: HTMLDivElement,
    drawing: Drawing,
    selectEntity: (item: PreviewSelection) => void,
    zoomChanged: (zoom: number) => void,
    setLocation: (location?: MapLocation) => void,
    routing?: PartialRoutingConfig,
    onHover?: (info?: HoverPreviewInfo) => void,
    onCoLocated?: (state?: CoLocatedState) => void,
    onControlAction?: (pointId: string, mode: 'on' | 'off' | 'toggle') => void,
    initialBoundsLimit = true,
    onPageLink?: (link: PageLink) => void,
    onTopologySwitchClick?: (payload: TopologySwitchClickPayload) => void,
    onViewportInteract?: () => void,
    onPinchStart?: () => void
  ) {
    super({
      container,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      overlay: 'composite',
      overlayRenderer: ctx => paintBoardOverlayPass(this, ctx)
    })
    this.selectEntity = selectEntity
    this.zoomChanged = zoomChanged
    this.setLocation = setLocation
    this.onHover = onHover
    this.onCoLocated = onCoLocated
    this.onControlAction = onControlAction
    this.onPageLink = onPageLink
    this.onTopologySwitchClick = onTopologySwitchClick
    this.onViewportInteract = onViewportInteract
    this.onPinchStart = onPinchStart

    this.scheduler.onAfterFrame(() => {
      if (this.destroyedBoard) return
      const needBase = this.pendingBaseFlush || this.hasPendingBaseRender
      const needOverlay = this.pendingOverlayFlush
      this.pendingBaseFlush = false
      this.pendingOverlayFlush = false
      if (needBase) {
        this.cancelScheduledOverlayFrame()
        this.flushRender()
      } else if (needOverlay) {
        this.cancelScheduledOverlayFrame()
        this._overlayOnlyFrame = true
        try {
          this.flushRender()
        } finally {
          this._overlayOnlyFrame = false
        }
      }
    })
    this.boundsLimitEnabled = initialBoundsLimit
    this.multiPageStage = isMultiPageDrawing(drawing)
    this.validPageLinkIds = this.multiPageStage
      ? new Set(getAllDrawingPages(drawing).map(page => page.id))
      : null
    this.currentStagePageId = this.multiPageStage ? getActiveDrawingPage(drawing).id : ''
    this.rawBackground = drawing.project.background
    this.darkSurface = isDarkHex(drawing.project.background)
    this.controls = new ViewportController(this, {
      minZoom: 0.04,
      maxZoom: 16,
      zoomSpeed: 3,
      desktopDragThreshold: 4,
      touchDragThreshold: 8,
      domElement: container,
      clampWorldBounds: {
        bounds: () => this.gridWorldBounds,
        enabled: () =>
          this.boundsLimitEnabled && Boolean(this.gridWorldBounds) && !this.isTinyContentFixture,
        keepRatio: () => (this.gridMode ? 0.48 : 0.40)
      },
      hooks: {
        onBeforeWheel: () => {
          this.fitToWindow = false
          this.pinned = false
        },
        onGestureStateChange: active => {
          if (active) {
            this.cancelHoverFrame()
            this.container.style.cursor = 'grabbing'
            this.pauseAnimationTick()
            this.hoveredNode = undefined
            this.onHover?.(undefined)
            this.fitToWindow = false
            this.pinned = false
          } else {
            this.container.style.cursor = 'grab'
            if (!this.destroyedBoard) this.syncAnimationLoop()
          }
        },
        onPinchStart: () => {
          this.cancelHoverFrame()
          this.pauseAnimationTick()
          this.hoveredNode = undefined
          this.onHover?.(undefined)
          this.onPinchStart?.()
        },
        onHoverMove: event => {
          this.pendingHover = {
            clientX: event.clientX,
            clientY: event.clientY,
            pointerType: event.pointerType
          }
          if (!this.scheduler.hasTrack(HOVER_TRACK_ID)) {
            this.scheduler.addTrack({
              id: HOVER_TRACK_ID,
              layer: 'overlay',
              respectReducedMotion: false,
              tick: () => {
                flushBoardHover(this)
                return false
              }
            })
          }
        },
        onPointerLeave: () => handleBoardPointerLeave(this),
        onTap: event => handleBoardCanvasTap(this, event)
      }
    })
    this.controls.addEventListener(OrbitEvent.CHANGE, event => {
      this.zoomChanged(this.camera.zoom)
      if (this.gridMode) this.updateLabelLod()
      if (event.type !== 'fly') this.onViewportInteract?.()
      if (event.type === 'fly') this.flushRender()
      else this.render()
    })
    const points = new Map(drawing.project.points.map(point => [point.id, point]))
    const copy = JSON.parse(JSON.stringify(drawing.children)) as Drawing['children']
    this.add(...copy.map(raw => Creator.get(raw.tag).one(raw)))
    this.svgRasterService.setActive(true)
    this.effects = Presentation.install(this, points, routing ?? drawing.project.routing)
    for (const eff of this.effects) {
      if (eff.node.uuid) this.presentationByUuid.set(eff.node.uuid, eff)
    }
    this.topologyDecorator = createTopologyDeEnergizeDecorator()
    this.addDecorator({
      id: 'monitor:theme-palette-sync',
      priority: -100,
      beforeFrame: () => this.syncThemePaletteForFrame()
    })
    this.addDecorator(this.topologyDecorator)
    this.addDecorator(
      createPresentationDecorator(this.effects, undefined, {
        splitOverlay: () => this._overlaySurface.mode !== false
      })
    )
    this.addDecorator(
      createPreviewTrendFrameDecorator(() =>
        this.isThemeRemapActive() ? this.canvasThemeProfile!.theme : null
      )
    )
    this.targets = new PreviewTargets(this, drawing)
    this.refreshContentBounds()
    const reframe = () => {
      this.syncGridCameraLimits()
      if (this.fitToWindow) {
        this.controls.zoomGraph(this.area ?? this.activeFitGraph, this.fitBoxPadding, 2.5)
      } else if (this.pinned && this.pointed) {
        const bounds = visibleBounds(this.pointed)
        if (bounds) this.centerOn(bounds)
      }
      if (this.boundsLimitEnabled) this.controls.applyClamp()
      if (this.gridMode) this.updateLabelLod()
    }
    this.watchFonts(reframe)
    this.resizeBoard = new ResizeObserver(reframe)
    this.resizeBoard.observe(container)
    container.addEventListener('dblclick', this.onDblClick)
    this.fit()
  }

  private onDblClick = (event: MouseEvent) => handleBoardDblClick(this, event)

  configureGridMap(config: {
    labelEntries: GridLabelLodEntry[]
    sub220EdgeIds: ReadonlySet<string>
    vfx25d?: Grid25DVfxMeta
  }) {
    configureBoardGridMap(this, config)
  }

  get fitPadding(): number {
    const w = this.viewPort.viewportWidth
    return w > 0 && w < 460 ? 16 : 30
  }

  get fitBoxPadding(): FitPadding {
    const base = this.fitPadding
    return this.multiPageStage ? { top: base + 34, right: base, bottom: base, left: base } : base
  }

  get isTinyContentFixture(): boolean {
    if (!this.gridWorldBounds) return false
    const { minX, minY, maxX, maxY } = this.gridWorldBounds
    return maxX - minX < 160 && maxY - minY < 160
  }

  private isThemeRemapActive(): boolean {
    return Boolean(
      !this.gridMode &&
      this.canvasThemeProfile?.enabled &&
      (this.canvasThemeProfile.theme === 'dark' || this.canvasThemeProfile.sourceIsDark)
    )
  }

  private syncThemePaletteForFrame(): void {
    if (this.isThemeRemapActive() && this.canvasThemeProfile) {
      this.themePalette.setResolver(createThemeColorResolver(this.canvasThemeProfile))
    } else {
      this.themePalette.setResolver(null)
    }
  }

  get activeFitGraph(): Pick<Object2D, 'bounds'>[] { return computeBoardActiveFitGraph(this) }
  refreshContentBounds() { refreshBoardContentBounds(this) }
  syncGridCameraLimits() { syncBoardGridCameraLimits(this) }

  setCanvasThemeProfile(profile?: CanvasThemeProfile) {
    this.canvasThemeProfile = profile
    const effectiveBg = !this.gridMode && profile?.enabled ? profile.canvasBg : this.rawBackground
    this.darkSurface = isDarkHex(effectiveBg)
    if (this.topologySimActive) applyBoardTopologyVisuals(this)
    this.invalidateBaseLayer()
    this.render()
  }

  setTopologySimulation(graph: TopologyGraph | null, result: EnergizationResult | null) {
    setBoardTopologySimulation(this, graph, result)
  }

  restoreTopologyVisuals() {
    for (const eff of this.effects) eff.setTopologyState(false, undefined, 1)
    this.topologyDecorator?.clear()
  }

  setBoundsLimitEnabled(enabled: boolean) {
    this.boundsLimitEnabled = enabled
    this.syncGridCameraLimits()
    if (enabled) {
      this.controls.applyClamp()
      this.zoomChanged(this.camera.zoom)
    }
    this.render()
  }

  setFocusEntities(entityIds: ReadonlySet<string> | null) {
    this.focusEntities = entityIds && entityIds.size > 0 ? entityIds : null
    if (!this.gridMode) return
    this.applyFocusAlpha()
    this.syncFlowSuppression()
    this.updateLabelLod()
    this.invalidateBaseLayer()
    this.syncAnimationLoop()
    this.render()
  }

  applyFocusAlpha() { applyBoardFocusAlpha(this) }
  syncFlowSuppression() { syncBoardFlowSuppression(this) }
  updateLabelLod() { updateBoardLabelLod(this) }
  setGridTheme(theme: 'dark' | 'light') { setBoardGridTheme(this, theme) }

  setFull220Flow(enabled: boolean) {
    if (this.full220Flow === enabled) return
    this.full220Flow = enabled
    this.syncFlowSuppression()
    this.syncAnimationLoop()
    this.scheduleBoardOverlayRender()
  }

  setLayerVisible(layerUuid: string, visible: boolean) { setBoardLayerVisible(this, layerUuid, visible) }
  fit(smooth = false) { fitBoardView(this, smooth) }
  fitArea(include: (node: Object2D) => boolean, smooth = false) { return fitBoardArea(this, include, smooth) }
  zoomBy(factor: number) { zoomBoardBy(this, factor) }
  get hasPinnedTarget() { return this.pinned }
  centerOn(bounds: Bounds) { centerBoardOn(this, bounds) }

  private cancelScheduledOverlayFrame() { this.scheduler.removeTrack(OVERLAY_FLUSH_TRACK_ID) }

  scheduleBoardOverlayRender() {
    if (this.destroyedBoard) return
    if (this.hasPendingBaseRender) {
      this.render()
      return
    }
    if (this.scheduler.hasTrack(OVERLAY_FLUSH_TRACK_ID)) return
    this.scheduler.addTrack({
      id: OVERLAY_FLUSH_TRACK_ID,
      layer: 'overlay',
      respectReducedMotion: false,
      tick: () => {
        if (!this.destroyedBoard) this.pendingOverlayFlush = true
        return false
      }
    })
  }

  stopPulse() {
    this.scheduler.removeTrack(PULSE_TRACK_ID)
    this.pulseUntil = 0
  }

  startPulse(durationMs = 1600) {
    this.stopPulse()
    const dur = Math.max(200, durationMs)
    this.pulseDuration = dur
    this.pulseUntil = performance.now() + dur
    this.scheduler.addTrack({
      id: PULSE_TRACK_ID,
      targetFps: 60,
      layer: 'overlay',
      respectReducedMotion: false,
      tick: nowMs => {
        if (!this.pointed || nowMs >= this.pulseUntil) {
          this.pulseUntil = 0
          this.pendingOverlayFlush = true
          return false
        }
        if (nowMs - this.lastFrame >= 8) this.pendingOverlayFlush = true
        return true
      }
    })
  }

  syncSelectedEntity(entityId: string, pointId?: string) {
    if (!entityId) return
    const { nodes } = this.targets.resolve(entityId, pointId)
    if (!nodes.length) return
    this.pointed = nodes[0]
    if (this.gridMode) this.updateLabelLod()
    this.render()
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

  focusEntity(entityId: string, pointId?: string, step = 0, minZoom = 0, smooth = false, pulseMs = 0) {
    return focusBoardEntity(this, entityId, pointId, step, minZoom, smooth, pulseMs)
  }
  focusObjectById(uuid: string, entityId?: string, pointId?: string, minZoom = 0.92, smooth = false) {
    return focusBoardObjectById(this, uuid, entityId, pointId, minZoom, smooth)
  }
  selectCandidateAt(index: number, candidates: CoLocatedState['entities']) {
    selectBoardCandidateAt(this, index, candidates)
  }

  cancelHoverFrame() {
    this.scheduler.removeTrack(HOVER_TRACK_ID)
    this.pendingHover = undefined
  }
  private pauseAnimationTick() { this.scheduler.removeTrack(MOTION_TRACK_ID) }

  syncAnimationLoop() {
    const hasBase = this.effects.some(eff => eff.hasBaseMotion && shown(eff.node))
    const hasOverlay =
      Boolean(this.vfx25d) || this.effects.some(eff => eff.hasOverlayMotion && shown(eff.node))
    this.hasBaseMotion = hasBase
    this.hasMotion = hasBase || hasOverlay
    if (
      this.playing &&
      this.hasMotion &&
      !this.scheduler.isDocumentHidden &&
      !this.controls.isGestureActive
    ) {
      this.previousTime ??= performance.now()
      this.scheduler.addTrack({
        id: MOTION_TRACK_ID,
        targetFps: isMobileCoarseViewport() ? 24 : 30,
        layer: hasBase ? 'base' : 'overlay',
        respectReducedMotion: false,
        tick: (nowMs, dtMs) => {
          if (!this.playing || !this.hasMotion || this.controls.isGestureActive) return false
          if (this.previousTime !== undefined && nowMs - this.previousTime > Math.max(500, dtMs + 120)) {
            this.previousTime = nowMs - dtMs
          }
          if (this.hasBaseMotion) this.pendingBaseFlush = true
          else this.pendingOverlayFlush = true
          return true
        }
      })
    } else {
      this.pauseAnimationTick()
      if (!this.playing || !this.hasMotion || this.scheduler.isDocumentHidden) {
        this.previousTime = undefined
      }
    }
  }

  update(snapshot: RuntimeSnapshot, motion: boolean, rate = 1) {
    this.latestSamples = snapshot.samples
    const hadBaseMotion = this.hasBaseMotion
    let baseVisualChanged = this.baseVisualSigs.size === 0
    for (const effect of this.effects) {
      effect.update(snapshot)
      const nextSig = effect.getBaseVisualSignature()
      if (this.baseVisualSigs.get(effect) !== nextSig) {
        this.baseVisualSigs.set(effect, nextSig)
        baseVisualChanged = true
      }
    }
    if (this.pointed && !visibleBounds(this.pointed)) this.clearFocus()
    this.playing = motion
    if (this.playing && rate !== this.rate) this.advanceClock()
    this.rate = rate
    this.syncAnimationLoop()
    if (baseVisualChanged || hadBaseMotion || this.hasBaseMotion || !this._overlaySurface.baseCacheValid) {
      this.invalidateBaseLayer()
      this.cancelScheduledOverlayFrame()
      this.render()
    } else {
      this.scheduleBoardOverlayRender()
    }
  }

  private advanceClock() {
    if (this.previousTime !== undefined) {
      const now = performance.now()
      this.elapsed += (now - this.previousTime) * this.rate
      this.previousTime = now
    }
  }

  override drawFrame() {
    if (!this.effects) return
    this.cancelScheduledOverlayFrame()
    this.lastFrame = performance.now()
    this.advanceClock()
    const sec = this.elapsed / 1000
    if (this._overlayOnlyFrame && !this.hasPendingBaseRender) {
      for (const eff of this.effects) eff.setNow(sec)
      super.drawOverlayFrame()
      return
    }
    applyFrame(this.effects, sec)
    super.drawFrame()
  }

  override destroy() {
    this.destroyedBoard = true
    this.playing = false
    this.cancelScheduledOverlayFrame()
    this.stopPulse()
    this.cancelHoverFrame()
    this.pauseAnimationTick()
    this.resizeBoard.disconnect()
    this.container.removeEventListener('dblclick', this.onDblClick)
    this.controls.destroy()
    this.pointed = undefined
    this.hoveredNode = undefined
    this.baseVisualSigs.clear()
    this.restoreTopologyVisuals()
    this.topologyConductiveNodes.clear()
    this.topologySwitchNodes.clear()
    this.topologySwitchPaintList = []
    this.presentationByUuid.clear()
    this.labelNodeByUuid.clear()
    this.effectsByEntity.clear()
    this.staticNodesByEntity.clear()
    for (const effect of this.effects) effect.destroy()
    this.effects = []
    super.destroy()
  }
}
