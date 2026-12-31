import { Bounds, Box, Group, Img, Line, Rect, Text, Vector2, Object2D, OrbitControler, OrbitEvent, Scene, type FitPadding, type StandStyleType } from '@/dxCanvas'
import { Creator } from '@/dxCanvas/utils'
import {
  MAX_SVG_RASTER_PIXELS,
  MAX_SVG_RASTER_SIDE,
  RUNTIME_SVG_RASTER_CACHE_LIMIT,
  SVG_RASTER_IDLE_MS,
  computeSvgRasterBucket,
  createHiDpiPassthroughContext,
  createSvgRasterScheduler,
  createThemedCanvasContext,
  getContextColorMapper,
  resolveCanvasThemeProfile,
  rewriteSvgDataUri,
  rewriteSvgUriForRasterSize,
  type CanvasThemeProfile,
  type SvgRasterScheduler
} from '@/dxEditor/canvasThemeAdapter'
import type { PartialRoutingConfig } from '@/dxEditor/parallelLanes'
import type { GridLabelLodEntry } from '@/nodemap/dxDrawingCase'
import type { Grid25DVfxMeta } from '@/nodemap/iso25d'
import type { Binding, Drawing, PageLink, RuntimeSnapshot } from '../model'
import { getActiveDrawingPage, getAllDrawingPages, isMultiPageDrawing, readObjectPageLink } from '../pages'
import type { EnergizationResult, TopologyGraph } from '../topologyEnergize'
import { paintFlow } from './flow'
import { applyFrame, Presentation } from './presentation'
import { drawBadge } from './readout'
import { kindOf } from '../references'
import { PreviewTargets, visibleBounds, shown, type PreviewSelection } from './targets'

export type MapLocation = {
  entityId: string, pointId?: string, index: number, total: number,
  kind: string, fallback: boolean
}

export type HoverTopologySwitchInfo = {
  uuid: string
  name: string
  closed: boolean
  hasPageLink: boolean
}

export type HoverPreviewInfo = {
  entityId: string
  pointId?: string
  pageLink?: PageLink
  topologySwitch?: HoverTopologySwitchInfo
  objectName: string
  kind: string
  clientX: number
  clientY: number
  candidateCount: number
  mapRight?: number
  mapBottom?: number
}

export type TopologySwitchClickPayload = {
  uuid: string
  name: string
  closed: boolean
  shiftKey: boolean
  clientX: number
  clientY: number
  anchorLeft: number
  anchorTop: number
  anchorRight: number
  anchorBottom: number
  pageLink?: PageLink
}

export type CoLocatedState = {
  entities: Array<{ entityId: string; label: string; pointId?: string; node: Object2D }>
  activeIndex: number
}

// 30fps 目标节拍留出 VSync 抖动与帧内耗时余量，确保 60Hz（每 2 帧）/ 120Hz（每 4 帧）稳定命中 30fps 不掉至 20fps
const MOTION_FRAME_INTERVAL_MS = 30
const MOBILE_MOTION_FRAME_INTERVAL_MS = 50

function isMobileCoarseViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    return true
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768
}

function isDarkHex(color?: string): boolean {
  if (typeof color !== 'string') return false
  const hex = color.trim().replace(/^#/, '')
  const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  return (0.299 * r + 0.587 * g + 0.114 * b) < 110
}

/** One preview = one scene + camera. It has no EditorView, keyboard commands,
 * history, storage or editing controls. */
export class MonitorBoard extends Scene {
  private controls: OrbitControler
  private area?: Pick<Object2D, 'bounds'>[]
  private effects: Presentation[] = []
  private targets: PreviewTargets
  private pointed?: Object2D
  private fitToWindow = true
  private pinned = false
  private resizeBoard: ResizeObserver
  private animate?: number
  private animateTimer?: ReturnType<typeof setTimeout>
  private flyFrame?: number
  private pulseUntil = 0
  private pulseDuration = 1600
  private pulseFrame?: number
  private lastFrame = -Infinity
  private elapsed = 0
  private rate = 1
  private previousTime?: number
  private pointers = new Map<number, PointerEvent>()
  private pinch?: { anchor: Vector2, distance: number, zoom: number }
  private moving = false
  private playing = false
  private hasMotion = false

  // 大规模节点地图与全场景视野限位/性能加速状态
  private gridMode = false
  private multiPageStage = false
  private boundsLimitEnabled = true
  private rawBackground = '#F6F9FD'
  private darkSurface = false
  private canvasThemeProfile?: CanvasThemeProfile
  private themedCtx?: CanvasRenderingContext2D
  private passthroughSvgCtx?: CanvasRenderingContext2D
  private themedSvgScheduler?: SvgRasterScheduler
  private gridThemeMode: 'dark' | 'light' = 'light'
  private labelsEnabled = true
  private full220Flow = false
  private hoveredEntityId = ''
  private hoveredNode?: Object2D
  private hoverFrame?: number
  private pendingHover?: { clientX: number; clientY: number; pointerType: string }
  private svgBitmaps = new Map<string, HTMLCanvasElement>()
  private pendingSvgBitmapTasks = new Map<string, () => void>()
  private svgBitmapIdleTimer?: ReturnType<typeof setTimeout>
  private lastSvgCameraPose = ''
  private destroyedBoard = false
  private gridWorldBounds?: { minX: number; minY: number; maxX: number; maxY: number }
  private focusEntities: ReadonlySet<string> | null = null
  private sub220EdgeIds: ReadonlySet<string> = new Set()
  private labelEntries: GridLabelLodEntry[] = []
  private labelNodeByUuid = new Map<string, Object2D>()
  private prevVisibleLabels = new Set<string>()
  private effectsByEntity = new Map<string, Presentation[]>()
  private staticNodesByEntity = new Map<string, Array<{ node: Object2D; baseAlpha: number }>>()
  private vfx25d?: Grid25DVfxMeta
  private latestSamples: RuntimeSnapshot['samples'] = {}
  private lastClickSpot?: { x: number; y: number; cycle: number }

  // 拓扑带电推导仿真与手操倒闸瞬态渲染状态（默认关闭，对原工程 0 侵入）
  private readonly validPageLinkIds: ReadonlySet<string> | null
  private readonly currentStagePageId: string
  private readonly presentationByUuid = new Map<string, Presentation>()
  private topologySimActive = false
  private topologyGraph: TopologyGraph | null = null
  private topologyResult: EnergizationResult | null = null
  private topologyConductiveNodes = new Map<string, Object2D>()
  private topologySwitchNodes = new Map<string, Object2D>()
  private topologySwitchPaintList: Object2D[] = []
  private staticConductiveBackups = new Map<
    string,
    {
      node: Object2D
      strokeStyle: StandStyleType['strokeStyle']
      fillStyle: StandStyleType['fillStyle']
      globalAlpha: StandStyleType['globalAlpha']
      rawDrawShape?: (ctx: CanvasRenderingContext2D) => void
    }
  >()
  private staticImgTintTiles = new Map<string, { color: string; bitmap: HTMLCanvasElement }>()

  constructor(
    container: HTMLDivElement, drawing: Drawing,
    private selectEntity: (item: PreviewSelection) => void,
    private zoomChanged: (zoom: number) => void,
    private setLocation: (location?: MapLocation) => void,
    routing?: PartialRoutingConfig,
    private onHover?: (info?: HoverPreviewInfo) => void,
    private onCoLocated?: (state?: CoLocatedState) => void,
    private onControlAction?: (pointId: string, mode: 'on' | 'off' | 'toggle') => void,
    initialBoundsLimit = true,
    private onPageLink?: (link: PageLink) => void,
    private onTopologySwitchClick?: (payload: TopologySwitchClickPayload) => void,
    private onViewportInteract?: () => void,
    private onPinchStart?: () => void
  ) {
    super({ container })
    this.boundsLimitEnabled = initialBoundsLimit
    this.multiPageStage = isMultiPageDrawing(drawing)
    this.validPageLinkIds = this.multiPageStage
      ? new Set(getAllDrawingPages(drawing).map(page => page.id))
      : null
    this.currentStagePageId = this.multiPageStage ? getActiveDrawingPage(drawing).id : ''
    this.rawBackground = drawing.project.background
    this.darkSurface = isDarkHex(drawing.project.background)
    this.controls = new OrbitControler(this, { minZoom: 0.04, maxZoom: 16, zoomSpeed: 3 })
    this.controls.addEventListener(OrbitEvent.CHANGE, () => {
      if (this.boundsLimitEnabled) this.clampGridCamera()
      this.zoomChanged(this.camera.zoom)
      if (this.gridMode) this.updateLabelLod()
      this.onViewportInteract?.()
      this.render()
    })
    const points = new Map(drawing.project.points.map(point => [point.id, point]))
    // Recreate with the original UUIDs. The paste/clone API would replace them.
    const copy = JSON.parse(JSON.stringify(drawing.children)) as Drawing['children']
    this.add(...copy.map(raw => Creator.get(raw.tag).one(raw)))
    this.installSvgRasterCache()
    this.effects = Presentation.install(this, points, routing ?? drawing.project.routing)
    for (const eff of this.effects) {
      if (eff.node.uuid) this.presentationByUuid.set(eff.node.uuid, eff)
    }
    this.targets = new PreviewTargets(this, drawing)
    this.refreshContentBounds()
    const reframe = () => {
      this.syncGridCameraLimits()
      if (this.fitToWindow) this.controls.zoomGraph(this.area ?? this.activeFitGraph, this.fitBoxPadding, 2.5)
      else if (this.pinned && this.pointed) {
        const bounds = visibleBounds(this.pointed)
        if (bounds) this.centerOn(bounds)
      }
      if (this.boundsLimitEnabled) this.clampGridCamera()
      if (this.gridMode) {
        this.updateLabelLod()
      }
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
    container.addEventListener('lostpointercapture', this.onLostCapture)
    container.addEventListener('gesturestart', this.onGesture, { passive: false })
    container.addEventListener('gesturechange', this.onGesture, { passive: false })
    window.addEventListener('blur', this.cancelPan)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    this.fit()
  }

  /** 为省级主干电网节点地图挂载智能标签抽稀（LOD）、一度拓扑透视降暗、220kV 分级潮流与 2.5D 全息光效层 */
  configureGridMap(config: {
    labelEntries: GridLabelLodEntry[]
    sub220EdgeIds: ReadonlySet<string>
    vfx25d?: Grid25DVfxMeta
  }) {
    this.gridMode = true
    this.labelEntries = config.labelEntries
    this.sub220EdgeIds = config.sub220EdgeIds
    this.vfx25d = config.vfx25d
    this.restoreTopologyVisuals()
    this.topologyConductiveNodes.clear()
    this.topologySwitchNodes.clear()
    this.topologySwitchPaintList = []
    this.presentationByUuid.clear()
    this.labelNodeByUuid.clear()
    this.effectsByEntity.clear()
    this.staticNodesByEntity.clear()

    const presentationNodes = new Set<Object2D>()
    for (const eff of this.effects) {
      presentationNodes.add(eff.node)
      if (eff.node.uuid) {
        this.presentationByUuid.set(eff.node.uuid, eff)
      }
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
      if (node.uuid.startsWith('shadow-')) {
        const raw = node.uuid.slice('shadow-'.length)
        const edgeId = raw.endsWith('-river') ? raw.slice(0, -'-river'.length) : raw
        const list = this.staticNodesByEntity.get(edgeId) ?? []
        const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.14
        list.push({ node, baseAlpha })
        this.staticNodesByEntity.set(edgeId, list)
        return
      }
      if (node.uuid.startsWith('river-span-')) {
        const edgeId = node.uuid.slice('river-span-'.length)
        const list = this.staticNodesByEntity.get(edgeId) ?? []
        const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.92
        list.push({ node, baseAlpha })
        this.staticNodesByEntity.set(edgeId, list)
        return
      }
      if (node.uuid.startsWith('pylon-')) {
        const rest = node.uuid.slice('pylon-'.length)
        const cut = rest.lastIndexOf('-')
        const edgeId = cut > 0 ? rest.slice(0, cut) : rest
        const list = this.staticNodesByEntity.get(edgeId) ?? []
        const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.58
        list.push({ node, baseAlpha })
        this.staticNodesByEntity.set(edgeId, list)
        return
      }
      if (node.uuid.startsWith('portal-mast-')) {
        const nodeId = node.uuid.slice('portal-mast-'.length)
        const list = this.staticNodesByEntity.get(nodeId) ?? []
        const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.7
        list.push({ node, baseAlpha })
        this.staticNodesByEntity.set(nodeId, list)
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

    this.refreshContentBounds()
    this.syncGridCameraLimits()
    if (this.fitToWindow) this.controls.zoomGraph(this.area ?? this.activeFitGraph, this.fitBoxPadding, 2.5)
    if (this.boundsLimitEnabled) this.clampGridCamera()

    this.syncFlowSuppression()
    this.updateLabelLod()
    this.syncAnimationLoop()
    this.render()
  }

  private get fitPadding(): number {
    const w = this.viewPort.viewportWidth
    return w > 0 && w < 460 ? 16 : 30
  }

  private get fitBoxPadding(): FitPadding {
    const base = this.fitPadding
    if (!this.multiPageStage) return base
    return { top: base + 34, right: base, bottom: base, left: base }
  }

  private get isTinyContentFixture(): boolean {
    if (!this.gridWorldBounds) return false
    const { minX, minY, maxX, maxY } = this.gridWorldBounds
    return maxX - minX < 160 && maxY - minY < 160
  }

  private getSvgBitmapsPixelTotal(): number {
    let sum = 0
    for (const bmp of this.svgBitmaps.values()) {
      const w = Number(bmp.width) || 0
      const h = Number(bmp.height) || 0
      if (w > 0 && h > 0) sum += w * h
    }
    return sum
  }

  private putSvgBitmapLru(cacheKey: string, bitmap: HTMLCanvasElement) {
    const existing = this.svgBitmaps.get(cacheKey)
    if (existing) {
      if (existing !== bitmap) {
        existing.width = 0
        existing.height = 0
      }
      this.svgBitmaps.delete(cacheKey)
    }
    const incomingPixels = Math.max(0, (Number(bitmap.width) || 0) * (Number(bitmap.height) || 0))
    while (
      this.svgBitmaps.size >= RUNTIME_SVG_RASTER_CACHE_LIMIT ||
      (this.svgBitmaps.size > 0 && this.getSvgBitmapsPixelTotal() + incomingPixels > MAX_SVG_RASTER_PIXELS)
    ) {
      const oldestKey = this.svgBitmaps.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.svgBitmaps.get(oldestKey)
      this.svgBitmaps.delete(oldestKey)
      if (oldest) {
        oldest.width = 0
        oldest.height = 0
      }
    }
    this.svgBitmaps.set(cacheKey, bitmap)
  }

  private getSvgBitmapLru(cacheKey: string): HTMLCanvasElement | undefined {
    const hit = this.svgBitmaps.get(cacheKey)
    if (!hit) return undefined
    if (!(hit.width > 0 && hit.height > 0)) {
      this.svgBitmaps.delete(cacheKey)
      return undefined
    }
    this.svgBitmaps.delete(cacheKey)
    this.svgBitmaps.set(cacheKey, hit)
    return hit
  }

  private findFallbackSvgBitmap(prefix: string, targetPw?: number): HTMLCanvasElement | undefined {
    let candidate: HTMLCanvasElement | undefined
    let bestDist = Infinity
    for (const [key, bmp] of this.svgBitmaps) {
      if (!key.startsWith(prefix) || !(bmp.width > 0 && bmp.height > 0)) continue
      if (targetPw === undefined || !(targetPw > 0)) {
        candidate = bmp
        continue
      }
      const dist = Math.abs(bmp.width - targetPw)
      if (dist <= bestDist) {
        bestDist = dist
        candidate = bmp
      }
    }
    return candidate
  }

  private scheduleSvgBitmapUpgrade(cacheKey: string, task: () => void) {
    if (this.destroyedBoard) return
    this.pendingSvgBitmapTasks.set(cacheKey, task)
    if (this.svgBitmapIdleTimer === undefined) {
      this.svgBitmapIdleTimer = setTimeout(() => {
        this.svgBitmapIdleTimer = undefined
        if (this.destroyedBoard || this.pendingSvgBitmapTasks.size === 0) return
        const tasks = Array.from(this.pendingSvgBitmapTasks.values())
        this.pendingSvgBitmapTasks.clear()
        for (const fn of tasks) fn()
      }, SVG_RASTER_IDLE_MS)
    }
  }

  /**
   * 仅针对运行预览副本中的复杂多渐变工业 SVG 图元建立动态 DPR×Zoom 分档（2x/4x/8x，单边封顶 2048px）离屏位图缓存：
   * 交互平移/缩放期间零同步光栅化，静止 120ms 后异步升级高清缓存并重绘，LRU 上限 <= 64 且淘汰时显式归还 GPU 内存。
   */
  private installSvgRasterCache() {
    if (typeof document === 'undefined') return
    this.traverse(node => {
      if (!(node instanceof Img) || node.view) return
      const src = node.src
      if (typeof src !== 'string' || !src.startsWith('data:image/svg+xml')) return
      const isComplexSvg = src.includes('Gradient') || src.includes('gradient') || src.length > 1200
      if (!isComplexSvg) return
      const rawDraw = node.drawShape.bind(node)
      node.drawShape = (ctx: CanvasRenderingContext2D) => {
        if (!node.loaded) return
        const sx = Math.abs(node.size.x)
        const sy = Math.abs(node.size.y)
        if (sx < 1 || sy < 1 || typeof ctx.createLinearGradient !== 'function') {
          rawDraw(ctx)
          return
        }
        const rasterBucket = computeSvgRasterBucket(Number(this.dpr) || 1, this.camera.zoom)
        const scale = Math.min(rasterBucket, MAX_SVG_RASTER_SIDE / Math.max(sx, sy))
        const pw = Math.max(1, Math.round(sx * scale))
        const ph = Math.max(1, Math.round(sy * scale))
        const needsThemeRemap = Boolean(
          !this.gridMode &&
          this.canvasThemeProfile?.enabled &&
          (this.canvasThemeProfile.theme === 'dark' || this.canvasThemeProfile.sourceIsDark)
        )
        const profileSnap = needsThemeRemap ? this.canvasThemeProfile : undefined
        const themeKey = profileSnap ? profileSnap.cacheKey : 'raw'
        const prefix = `${themeKey}|${node.src}|`
        const cacheKey = `${prefix}${pw}x${ph}`
        const cached = this.getSvgBitmapLru(cacheKey)
        if (cached) {
          node.applyStyle(ctx)
          ctx.drawImage(cached, node.offset.x, node.offset.y, node.size.x, node.size.y)
          return
        }

        const rawSrcSnap = node.src
        this.scheduleSvgBitmapUpgrade(cacheKey, () => {
          if (this.destroyedBoard || this.getSvgBitmapLru(cacheKey)) return
          const bitmap = document.createElement('canvas')
          const bctx = bitmap.getContext('2d')
          if (!bctx) return

          if (typeof Image === 'function') {
            const baseUri = profileSnap ? rewriteSvgDataUri(rawSrcSnap, profileSnap) : rawSrcSnap
            const sizedUri = rewriteSvgUriForRasterSize(baseUri, pw, ph)
            const hiImg = new Image()
            let done = false
            const commitImg = () => {
              if (done || this.destroyedBoard) return
              done = true
              bitmap.width = pw
              bitmap.height = ph
              bctx.clearRect(0, 0, pw, ph)
              bctx.drawImage(hiImg, 0, 0, pw, ph)
              this.putSvgBitmapLru(cacheKey, bitmap)
              this.render()
            }
            hiImg.onload = commitImg
            hiImg.src = sizedUri
            if (hiImg.complete && hiImg.naturalWidth > 0) commitImg()
            return
          }

          bitmap.width = pw
          bitmap.height = ph
          bctx.scale(pw / node.size.x, ph / node.size.y)
          bctx.translate(-node.offset.x, -node.offset.y)
          const paintCtx = profileSnap
            ? createThemedCanvasContext(bctx, () => profileSnap, () => this.render())
            : bctx
          rawDraw(paintCtx)
          this.putSvgBitmapLru(cacheKey, bitmap)
          this.render()
        })

        const fallback = this.findFallbackSvgBitmap(prefix)
        if (fallback) {
          node.applyStyle(ctx)
          ctx.drawImage(fallback, node.offset.x, node.offset.y, node.size.x, node.size.y)
          return
        }
        rawDraw(ctx)
      }
    })
  }

  /** 动态提取当前可见图层与可见旋转动效扫掠范围，彻底排除 visible===false 的隐藏图层拉偏全图视野 */
  private get activeFitGraph(): Pick<Object2D, 'bounds'>[] {
    const items: Pick<Object2D, 'bounds'>[] = []
    for (const child of this.children) {
      const b = visibleBounds(child)
      if (b) items.push({ bounds: b })
    }
    const visibleEffects = this.effects.filter(eff => shown(eff.node))
    if (visibleEffects.length) {
      items.push({ bounds: Presentation.rotationBounds(visibleEffects) })
    }
    return items
  }

  /** 自动提取当前预览图纸的有效世界包围盒，供全局缩放倍率上下限与防拖出视口限位使用 */
  private refreshContentBounds() {
    const candidates = ['nm-bg-frame', 'scada-stage-bg', 'cj-25d-stage-bg']
    const bgFrame = candidates
      .map(id => this.getObjectById(id))
      .find(node => Boolean(node && shown(node)))
    if (bgFrame && Number.isFinite(bgFrame.bounds.minX) && Number.isFinite(bgFrame.bounds.maxX)) {
      this.gridWorldBounds = {
        minX: bgFrame.bounds.minX,
        minY: bgFrame.bounds.minY,
        maxX: bgFrame.bounds.maxX,
        maxY: bgFrame.bounds.maxY
      }
      return
    }
    const box = new Bounds()
    for (const item of this.activeFitGraph) box.include(item.bounds)
    if (Number.isFinite(box.minX) && Number.isFinite(box.maxX)) {
      this.gridWorldBounds = { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY }
    }
  }

  /** 动态同步运行监控 2D 视图的非破坏性主题适配配置 */
  setCanvasThemeProfile(profile?: CanvasThemeProfile) {
    this.canvasThemeProfile = profile
    const effectiveBg = !this.gridMode && profile?.enabled ? profile.canvasBg : this.rawBackground
    this.darkSurface = isDarkHex(effectiveBg)
    if (this.topologySimActive) {
      this.applyTopologyVisuals()
    }
    this.render()
  }

  /** 同步拓扑带电推导图与增量 BFS 推演结果（关闭或无电源页自动 100% 还原原图本色） */
  setTopologySimulation(graph: TopologyGraph | null, result: EnergizationResult | null) {
    const graphChanged = graph !== this.topologyGraph
    if (graphChanged) {
      this.restoreTopologyVisuals()
      this.topologyConductiveNodes.clear()
      this.topologySwitchNodes.clear()
      this.topologySwitchPaintList = []
      if (graph) {
        this.traverse(node => {
          if (node === (this as unknown as Object2D) || !node.uuid) return
          if (graph.conductiveUuids.has(node.uuid)) {
            this.topologyConductiveNodes.set(node.uuid, node)
          }
          if (graph.switches.has(node.uuid)) {
            this.topologySwitchNodes.set(node.uuid, node)
            this.topologySwitchPaintList.push(node)
          }
        })
      }
    }
    this.topologyGraph = graph
    this.topologyResult = result
    this.topologySimActive = Boolean(graph && result)
    this.applyTopologyVisuals()
    this.syncAnimationLoop()
    this.render()
  }

  private getTopologyDeEnergizedColor(): string {
    if (!this.darkSurface) return '#8C8880'
    const songDarkActive = Boolean(
      !this.gridMode &&
      this.canvasThemeProfile?.enabled &&
      this.canvasThemeProfile.theme === 'dark'
    )
    return songDarkActive ? '#5D6B69' : '#566D82'
  }

  private restoreTopologyVisuals() {
    for (const eff of this.effects) {
      eff.setTopologyState(false, undefined, 1)
    }
    for (const backup of this.staticConductiveBackups.values()) {
      const { node, strokeStyle, fillStyle, globalAlpha, rawDrawShape } = backup
      const restored = { ...node.style, strokeStyle, fillStyle, globalAlpha }
      node.style = restored
      node._style.setOption(restored)
      if (rawDrawShape) {
        node.drawShape = rawDrawShape
      }
    }
    this.staticConductiveBackups.clear()
    for (const tile of this.staticImgTintTiles.values()) {
      tile.bitmap.width = 0
      tile.bitmap.height = 0
    }
    this.staticImgTintTiles.clear()
  }

  private applyTopologyVisuals() {
    if (
      !this.topologySimActive ||
      !this.topologyGraph ||
      !this.topologyResult ||
      !this.topologyResult.hasSources
    ) {
      this.restoreTopologyVisuals()
      return
    }

    const deColor = this.getTopologyDeEnergizedColor()
    const { energizedUuids, switchStates } = this.topologyResult

    for (const [uuid, node] of this.topologyConductiveNodes) {
      const isEnergized = energizedUuids.has(uuid)
      const isSwitch = switchStates.has(uuid)
      const isDeEnergized = !isEnergized
      const targetAlpha = isDeEnergized ? (isSwitch ? 0.88 : 0.58) : 1

      const eff = this.presentationByUuid.get(uuid)
      if (eff) {
        eff.setTopologyState(isDeEnergized, isDeEnergized ? deColor : undefined, targetAlpha)
        continue
      }

      let backup = this.staticConductiveBackups.get(uuid)
      if (!backup) {
        const st = node.style as StandStyleType
        backup = {
          node,
          strokeStyle: st.strokeStyle,
          fillStyle: st.fillStyle,
          globalAlpha: st.globalAlpha,
          rawDrawShape: node instanceof Img ? node.drawShape.bind(node) : undefined
        }
        this.staticConductiveBackups.set(uuid, backup)
      }

      if (!isDeEnergized) {
        const restored = {
          ...node.style,
          strokeStyle: backup.strokeStyle,
          fillStyle: backup.fillStyle,
          globalAlpha: backup.globalAlpha
        }
        node.style = restored
        node._style.setOption(restored)
        if (backup.rawDrawShape) {
          node.drawShape = backup.rawDrawShape
        }
        continue
      }

      const baseAlpha = typeof backup.globalAlpha === 'number' ? backup.globalAlpha : 1
      if (node instanceof Img && backup.rawDrawShape) {
        const rawDraw = backup.rawDrawShape
        const restoredBase = { ...node.style, globalAlpha: backup.globalAlpha }
        node.style = restoredBase
        node._style.setOption(restoredBase)
        node.drawShape = (ctx: CanvasRenderingContext2D) => {
          if (!node.loaded) return
          const effectiveColor = getContextColorMapper(ctx)?.(deColor, 'stroke') ?? deColor
          const { size, offset } = node
          const sx = Math.abs(size.x)
          const sy = Math.abs(size.y)
          if (sx < 1 || sy < 1 || typeof document === 'undefined') {
            ctx.save()
            ctx.globalAlpha *= targetAlpha
            rawDraw(ctx)
            ctx.restore()
            return
          }
          let tile = this.staticImgTintTiles.get(uuid)
          if (!tile || tile.color !== effectiveColor) {
            const bitmap = tile?.bitmap || document.createElement('canvas')
            bitmap.width = Math.max(1, Math.min(512, Math.round(sx * 2)))
            bitmap.height = Math.max(1, Math.min(512, Math.round(sy * 2)))
            const bctx = bitmap.getContext('2d')
            if (!bctx) {
              rawDraw(ctx)
              return
            }
            bctx.clearRect(0, 0, bitmap.width, bitmap.height)
            bctx.scale(bitmap.width / size.x, bitmap.height / size.y)
            bctx.translate(-offset.x, -offset.y)
            rawDraw(bctx)
            bctx.globalCompositeOperation = 'source-in'
            bctx.fillStyle = effectiveColor
            bctx.fillRect(offset.x, offset.y, size.x, size.y)
            tile = { color: effectiveColor, bitmap }
            this.staticImgTintTiles.set(uuid, tile)
          }
          ctx.save()
          node.applyStyle(ctx)
          ctx.globalAlpha *= targetAlpha
          ctx.drawImage(tile.bitmap, offset.x, offset.y, size.x, size.y)
          ctx.restore()
        }
      } else {
        const nextAlpha = Number((baseAlpha * targetAlpha).toFixed(3))
        const hasStroke = node instanceof Line || Boolean(backup.strokeStyle)
        const dimmedStyle = {
          ...node.style,
          ...(hasStroke ? { strokeStyle: deColor } : {}),
          ...(backup.fillStyle && !(node instanceof Line) ? { fillStyle: deColor } : {}),
          globalAlpha: nextAlpha
        }
        node.style = dimmedStyle
        node._style.setOption(dimmedStyle)
      }
    }
  }

  private readValidDirectPageLink(node: Object2D): PageLink | undefined {
    if (!this.multiPageStage || !this.validPageLinkIds) return undefined
    const sel = this.targets.selection(node)
    if (sel?.pageLink) return sel.pageLink
    for (let cur: Object2D | undefined = node; cur && cur !== (this as unknown as Object2D); cur = cur.parent) {
      const link = readObjectPageLink(cur)
      if (
        link &&
        this.validPageLinkIds.has(link.targetPageId) &&
        link.targetPageId !== this.currentStagePageId
      ) {
        return link
      }
    }
    return undefined
  }

  private hitTopologySwitchAt(worldPt: Vector2): { node: Object2D; exact: boolean } | undefined {
    if (!this.topologySimActive || !this.topologySwitchPaintList.length) return undefined
    const zoom = Math.max(0.04, this.camera.zoom)
    const pagePt = this.getPageByWorld(worldPt.x, worldPt.y)
    const marginWorld = 10 / zoom

    let bestMarginHit: { node: Object2D; distPx: number } | undefined

    for (let i = this.topologySwitchPaintList.length - 1; i >= 0; i--) {
      const swNode = this.topologySwitchPaintList[i]
      if (!shown(swNode)) continue
      let hittable = true
      for (let cur: Object2D | undefined = swNode; cur; cur = cur.parent) {
        if (!cur.visible || !cur.hittable) {
          hittable = false
          break
        }
      }
      if (!hittable) continue

      const b = swNode.bounds
      if (
        worldPt.x < b.minX - marginWorld ||
        worldPt.x > b.maxX + marginWorld ||
        worldPt.y < b.minY - marginWorld ||
        worldPt.y > b.maxY + marginWorld
      ) {
        continue
      }

      if (swNode.isPointInBounds(worldPt) && swNode.isPointInGraph(worldPt)) {
        return { node: swNode, exact: true }
      }

      const pMin = this.getPageByWorld(b.minX, b.minY)
      const pMax = this.getPageByWorld(b.maxX, b.maxY)
      const dx = Math.max(0, pMin.x - pagePt.x, pagePt.x - pMax.x)
      const dy = Math.max(0, pMin.y - pagePt.y, pagePt.y - pMax.y)
      const distPx = Math.hypot(dx, dy)
      if (distPx <= 7.5 && (!bestMarginHit || distPx < bestMarginHit.distPx)) {
        bestMarginHit = { node: swNode, distPx }
      }
    }

    return bestMarginHit ? { node: bestMarginHit.node, exact: false } : undefined
  }

  /** 动态开启或关闭运行预览的缩放上下限与平移边界保护（所有案例均可实时切换） */
  setBoundsLimitEnabled(enabled: boolean) {
    this.boundsLimitEnabled = enabled
    this.syncGridCameraLimits()
    if (enabled) {
      this.clampGridCamera()
      this.zoomChanged(this.camera.zoom)
    }
    this.render()
  }

  /** 动态收敛全案例最大/最小缩放倍率（开启限位时防缩成黑点、防过度放大失焦；关闭限位或极小单图元测试夹具保持自由范围） */
  private syncGridCameraLimits() {
    if (!this.boundsLimitEnabled || !this.gridWorldBounds || this.isTinyContentFixture) {
      this.controls.minZoom = 0.04
      this.controls.maxZoom = 16
      return
    }
    const { minX, minY, maxX, maxY } = this.gridWorldBounds
    const { viewportWidth, viewportHeight } = this.viewPort
    if (viewportWidth <= 20 || viewportHeight <= 20) return
    const mapW = Math.max(24, maxX - minX)
    const mapH = Math.max(24, maxY - minY)
    const pad = this.fitPadding * 2
    const rawFit = Math.min(
      Math.max(40, viewportWidth - pad) / mapW,
      Math.max(40, viewportHeight - pad) / mapH
    )
    const baseFit = Math.min(2.5, rawFit)
    if (this.gridMode) {
      this.controls.minZoom = Math.max(0.08, Number((rawFit * 0.85).toFixed(3)))
      this.controls.maxZoom = 3.2
    } else {
      this.controls.minZoom = Math.max(0.02, Math.min(0.08, Number((baseFit * 0.5).toFixed(3))))
      this.controls.maxZoom = Math.max(4.0, Number((baseFit * 8).toFixed(2)))
    }
    if (this.camera.zoom < this.controls.minZoom) this.camera.zoom = this.controls.minZoom
    else if (this.camera.zoom > this.controls.maxZoom) this.camera.zoom = this.controls.maxZoom
  }

  /** 计算给定缩放与目标相机坐标在图幅边界内的安全限位坐标（始终保留主体画幅在屏内，绝不拖出可视区域） */
  private clampGridCameraPos(zoom: number, rawX: number, rawY: number): { x: number; y: number } {
    if (!this.boundsLimitEnabled || !this.gridWorldBounds || this.isTinyContentFixture) return { x: rawX, y: rawY }
    const { minX, minY, maxX, maxY } = this.gridWorldBounds
    const { viewportWidth, viewportHeight } = this.viewPort
    if (viewportWidth <= 20 || viewportHeight <= 20) return { x: rawX, y: rawY }

    const scaledW = (maxX - minX) * zoom
    const scaledH = (maxY - minY) * zoom
    const ratio = this.gridMode ? 0.48 : 0.40
    const keepX = Math.min(scaledW * 0.86, viewportWidth * ratio)
    const keepY = Math.min(scaledH * 0.86, viewportHeight * ratio)

    const minCamX = minX * zoom - (viewportWidth - keepX)
    const maxCamX = maxX * zoom - keepX
    const minCamY = minY * zoom - (viewportHeight - keepY)
    const maxCamY = maxY * zoom - keepY

    const x = minCamX <= maxCamX ? Math.max(minCamX, Math.min(maxCamX, rawX)) : (minCamX + maxCamX) / 2
    const y = minCamY <= maxCamY ? Math.max(minCamY, Math.min(maxCamY, rawY)) : (minCamY + maxCamY) / 2
    return { x, y }
  }

  private clampGridCamera() {
    if (!this.boundsLimitEnabled || !this.gridWorldBounds || this.isTinyContentFixture) return
    const clampedZoom = Math.max(this.controls.minZoom, Math.min(this.controls.maxZoom, this.camera.zoom))
    if (clampedZoom !== this.camera.zoom) this.camera.zoom = clampedZoom

    const rawX = this.camera.position.x
    const rawY = this.camera.position.y
    const { x, y } = this.clampGridCameraPos(this.camera.zoom, rawX, rawY)
    if (x !== rawX || y !== rawY) {
      this.camera.position.set(x, y)
      // 同步修正拖拽基准点，保证撞到边界后反向回拖第 1 像素即可跟手响应，零死区粘滞
      if (this.controls.panning) {
        this.controls.stage.cameraPosition.x += x - rawX
        this.controls.stage.cameraPosition.y += y - rawY
      }
    }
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
    const hoverEid = this.hoveredEntityId
    // 背景降暗保持温和退后（0.28），既凸显一度拓扑又不让周围网架变成突兀白板
    const dimFactor = 0.28

    for (const [eid, list] of this.effectsByEntity) {
      const isFocused = !active || active.has(eid)
      const isHovered = Boolean(hoverEid && eid === hoverEid)
      const alpha = isFocused ? 1 : isHovered ? 0.72 : dimFactor
      const highlight220 = Boolean(
        ((active && active.size <= 45 && isFocused) || isHovered) && this.sub220EdgeIds.has(eid)
      )
      const base220 = this.gridThemeMode === 'light' ? '#CBD5E1' : this.vfx25d ? '#254C78' : '#4A6991'
      const active220 = this.gridThemeMode === 'light' ? '#64748B' : this.vfx25d ? '#38BDF8' : '#7C9CBF'
      for (const eff of list) {
        eff.setDimAlpha(alpha)
        if (this.sub220EdgeIds.has(eid)) {
          eff.setBaseStroke(highlight220 ? active220 : base220)
        }
      }
    }
    for (const [eid, list] of this.staticNodesByEntity) {
      const focused = !active || active.has(eid)
      const isHovered = Boolean(hoverEid && eid === hoverEid)
      for (const item of list) {
        const nextAlpha = focused ? item.baseAlpha : isHovered ? Math.max(0.72, item.baseAlpha * 0.72) : Number((item.baseAlpha * dimFactor).toFixed(3))
        const style = { ...item.node.style, globalAlpha: nextAlpha }
        item.node.style = style
        item.node._style.setOption(style)
      }
    }
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (uhvLayer instanceof Group) {
      for (const child of uhvLayer.children) {
        if (!child.uuid.startsWith('rail-')) continue
        const rest = child.uuid.slice('rail-'.length)
        const parts = rest.split('-')
        const edgeId = parts.length >= 3 ? parts.slice(0, -2).join('-') : parts[0]
        const focused = !active || Boolean(edgeId && (active.has(edgeId) || edgeId === hoverEid))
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
      this.refreshContentBounds()
      this.syncGridCameraLimits()
      if (this.boundsLimitEnabled) this.clampGridCamera()
      this.syncAnimationLoop()
      this.render()
    }
  }

  setGridTheme(theme: 'dark' | 'light') {
    this.gridThemeMode = theme
    const isLight = theme === 'light'
    const haloStroke = isLight ? '#F8FAFC' : '#0E1716'
    const frame = this.getObjectById('nm-bg-frame')
    if (frame instanceof Rect) {
      const hiddenFrame = frame.style.globalAlpha === 0
      frame.style = {
        ...frame.style,
        fillStyle: isLight ? '#F8FAFC' : '#132220',
        ...(hiddenFrame ? {} : { strokeStyle: isLight ? '#CBD5E1' : '#243F3B' })
      }
      frame._style.setOption(frame.style)
    }
    const slabLight = this.getObjectById('nm-25d-slab-light')
    const slabDark = this.getObjectById('nm-25d-slab-dark')
    if (slabLight) slabLight.visible = isLight
    if (slabDark) slabDark.visible = !isLight
    const shadowLayer = this.getObjectById('layer-uhv-shadows')
    if (shadowLayer instanceof Group) {
      for (const item of shadowLayer.children) {
        if (!(item instanceof Line)) continue
        if (item.uuid.startsWith('shadow-')) {
          const raw = item.uuid.slice('shadow-'.length)
          const edgeId = raw.endsWith('-river') ? raw.slice(0, -'-river'.length) : raw
          const nextAlpha = this.vfx25d ? (isLight ? 0.22 : 0.28) : (isLight ? 0.15 : 0.44)
          item.style = {
            ...item.style,
            ...(this.vfx25d ? {} : { strokeStyle: isLight ? '#0F172A' : '#020610' }),
            globalAlpha: nextAlpha
          }
          item._style.setOption(item.style)
          const tracked = this.staticNodesByEntity.get(edgeId)?.find(entry => entry.node === item)
          if (tracked) tracked.baseAlpha = nextAlpha
        } else if (item.uuid.startsWith('pylon-')) {
          const rest = item.uuid.slice('pylon-'.length)
          const cut = rest.lastIndexOf('-')
          const edgeId = cut > 0 ? rest.slice(0, cut) : rest
          const nextAlpha = isLight ? 0.58 : 0.52
          item.style = { ...item.style, strokeStyle: isLight ? '#64748B' : '#7DD3FC', globalAlpha: nextAlpha }
          item._style.setOption(item.style)
          const tracked = this.staticNodesByEntity.get(edgeId)?.find(entry => entry.node === item)
          if (tracked) tracked.baseAlpha = nextAlpha
        } else if (item.uuid.startsWith('portal-mast-')) {
          item.style = { ...item.style, strokeStyle: isLight ? '#3B82F6' : '#60A5FA' }
          item._style.setOption(item.style)
        }
      }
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
        z.style = {
          ...z.style,
          fillStyle: isLight ? '#64748B' : '#8AA9CF',
          ...(z.style.order === 0 ? { strokeStyle: haloStroke } : {})
        }
        z._style.setOption(z.style)
      }
    }
    const riverZone = this.getObjectById('nm-zone-river')
    if (riverZone instanceof Text) {
      riverZone.style = {
        ...riverZone.style,
        fillStyle: isLight ? '#1D4ED8' : '#7DD3FC',
        ...(riverZone.style.order === 0 ? { strokeStyle: haloStroke } : {})
      }
      riverZone._style.setOption(riverZone.style)
    }
    const layer220 = this.getObjectById('layer-220kv-lines')
    if (layer220 instanceof Group) {
      const stroke = isLight ? '#CBD5E1' : this.vfx25d ? '#254C78' : '#4A6991'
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
          item.style = {
            ...item.style,
            fillStyle: isLight ? '#1E40AF' : '#93C5FD',
            ...(item.style.order === 0
              ? { strokeStyle: haloStroke }
              : { shadowColor: isLight ? '#FFFFFF' : '#111D2E' })
          }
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
          ...(lbl.style.order === 0
            ? { strokeStyle: haloStroke }
            : { shadowColor: isLight ? '#FFFFFF' : '#111D2E', shadowBlur: 5 })
        }
        lbl._style.setOption(lbl.style)
      }
    }
    if (this.focusEntities) this.applyFocusAlpha()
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

    // 同步补偿特高压/直流走廊铭牌字号（选中线路改由顶层无框描边文字避让渲染）
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (uhvLayer instanceof Group) {
      const corridorScale = Math.max(0.9, Math.min(3.6, 0.8 / Math.max(0.08, zoom)))
      for (const child of uhvLayer.children) {
        if (child.uuid.startsWith('corridor-title-')) {
          const edgeId = child.uuid.slice('corridor-title-'.length)
          if (edgeId === selectedEid && this.pointed instanceof Line) {
            child.visible = false
            continue
          }
          child.visible =
            (zoom >= 0.22 && (!focus || focus.has(edgeId))) ||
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

    // 第一遍：强制显示选中、悬停及当前一度拓扑小集合内的全部厂站名（聚焦数 <= 24 时由高亮层做无框纸质光晕避让排版）
    const topHaloManaged = Boolean(focus && focus.size > 0 && focus.size <= 24 && selectedEid)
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
      node.visible = !(topHaloManaged && Boolean(focus?.has(item.entityId)))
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
    const clampedTarget = this.clampGridCameraPos(clampedZoom, targetX, targetY)
    const finalX = clampedTarget.x
    const finalY = clampedTarget.y
    const startZoom = this.camera.zoom
    const startX = this.camera.position.x
    const startY = this.camera.position.y

    if (
      reduced ||
      durationMs <= 0 ||
      (Math.abs(clampedZoom - startZoom) < 1e-4 && Math.hypot(finalX - startX, finalY - startY) < 1.5)
    ) {
      this.camera.zoom = clampedZoom
      this.camera.position.set(finalX, finalY)
      this.clampGridCamera()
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
      this.camera.position.set(startX + (finalX - startX) * ease, startY + (finalY - startY) * ease)
      this.clampGridCamera()
      this.zoomChanged(this.camera.zoom)
      if (this.gridMode) this.updateLabelLod()
      this.flushRender()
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
    const fitTargets = this.activeFitGraph
    if (smooth) {
      this.flyBoundsList(fitTargets)
      return
    }
    this.controls.zoomGraph(fitTargets, this.fitBoxPadding, 2.5)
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
    this.controls.zoomGraph(nodes, this.fitBoxPadding, 2.5)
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
    if (this.gridMode) {
      const { viewportWidth, viewportHeight } = this.viewPort
      const cx = viewportWidth / 2
      const cy = viewportHeight / 2
      const nextZoom = Math.max(this.controls.minZoom, Math.min(this.controls.maxZoom, this.camera.zoom * factor))
      if (Math.abs(nextZoom - this.camera.zoom) < 1e-4) return
      const worldX = (this.camera.position.x + cx) / this.camera.zoom
      const worldY = (this.camera.position.y + cy) / this.camera.zoom
      this.animateCameraTo(nextZoom, worldX * nextZoom - cx, worldY * nextZoom - cy, 150)
      return
    }
    this.controls.zoom(factor)
  }

  get hasPinnedTarget() {
    return this.pinned
  }

  private centerOn(bounds: Bounds) {
    const { viewportWidth, viewportHeight } = this.viewPort
    this.camera.position.set(bounds.x * this.camera.zoom - viewportWidth / 2, bounds.y * this.camera.zoom - viewportHeight / 2)
    if (this.boundsLimitEnabled) this.clampGridCamera()
    if (this.gridMode) {
      this.updateLabelLod()
    }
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
    const dur = Math.max(200, durationMs)
    this.pulseDuration = dur
    this.pulseUntil = performance.now() + dur
    const step = () => {
      this.pulseFrame = undefined
      if (!this.pointed || performance.now() >= this.pulseUntil) {
        this.pulseUntil = 0
        this.flushRender()
        return
      }
      if (performance.now() - this.lastFrame >= 8) {
        this.flushRender()
      }
      this.pulseFrame = requestAnimationFrame(step)
    }
    this.pulseFrame = requestAnimationFrame(step)
  }

  /** 在 2D / 2.5D 视图热切换后恢复当前选中实体的高亮锚点，不打断全局鸟瞰镜头 */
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
      this.startPulse(pulseMs || 1600)
      this.animateCameraTo(
        desiredZoom,
        bounds.x * desiredZoom - viewportWidth / 2,
        bounds.y * desiredZoom - safeCenterY,
        300
      )
      return 'ready'
    }

    if (pulseMs > 0) this.startPulse(pulseMs)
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
    const worldPt = this.getWorldByClient(event.clientX, event.clientY)
    const base = this.targets.hitAt(worldPt, this, cycleIndex)
    if (!this.topologySimActive) return base
    const swHit = this.hitTopologySwitchAt(worldPt)
    if (!swHit) return base
    if (base.target && this.topologySwitchNodes.has(base.target.uuid)) return base
    if (!base.target || base.target instanceof Line || swHit.exact) {
      return { target: swHit.node, candidates: [swHit.node] }
    }
    return base
  }

  private onWheel = (event: WheelEvent) => {
    event.preventDefault()
    this.stopFly()
    this.fitToWindow = false
    this.pinned = false
    const dy = event.deltaMode === 1 ? event.deltaY * 18 : event.deltaMode === 2 ? event.deltaY * 120 : event.deltaY
    if (dy === 0) return
    const intensity = event.ctrlKey ? 0.009 : 0.0022
    const factor = Math.exp(-Math.max(-160, Math.min(160, dy)) * intensity)
    this.controls.zoom(factor, this.getPageByClient(event.clientX, event.clientY), event)
  }

  private touchPair() {
    const [a, b] = this.pointers.values()
    const center = this.getPageByClient((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
    const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))
    return { center, distance }
  }

  private onGesture = (event: Event) => {
    event.preventDefault()
  }

  private onDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') {
      if (event.button !== 0 || !event.isPrimary || this.pointers.size > 0) return
      this.stopFly()
      this.pointers.set(event.pointerId, event)
      this.container.setPointerCapture(event.pointerId)
      this.controls.pointerdown(event)
      return
    }
    // 触控输入：放行任意 pointerId 进入 pointers Map，不因持机手指擦碰外层 UI 占走 isPrimary=true 而瘫痪
    for (const [id, existing] of this.pointers) {
      if (existing.pointerType !== 'touch') this.pointers.delete(id)
    }
    this.stopFly()
    if (!this.pointers.has(event.pointerId) && this.pointers.size >= 2) {
      return
    }
    this.pointers.set(event.pointerId, event)
    this.container.setPointerCapture(event.pointerId)
    if (this.pointers.size === 1) {
      this.controls.pointerdown(event)
      return
    }
    // Once a second contact arrives, neither release can be a device tap.
    this.controls.pointerup()
    this.moving = true
    this.pauseAnimationTick()
    this.hoveredNode = undefined
    this.onHover?.(undefined)
    this.onPinchStart?.()
    const { center, distance } = this.touchPair()
    this.pinch = { anchor: this.getWorldByPage(center.x, center.y), distance, zoom: this.camera.zoom }
  }

  private cancelHoverFrame() {
    if (this.hoverFrame !== undefined) {
      cancelAnimationFrame(this.hoverFrame)
      this.hoverFrame = undefined
    }
    this.pendingHover = undefined
  }

  private flushHover = () => {
    this.hoverFrame = undefined
    const pending = this.pendingHover
    this.pendingHover = undefined
    if (!pending || this.pointers.size > 0) return
    const worldPt = this.getWorldByClient(pending.clientX, pending.clientY)
    let { target, candidates } = this.targets.hitAt(worldPt, this, 0)
    if (this.topologySimActive) {
      const swHit = this.hitTopologySwitchAt(worldPt)
      if (
        swHit &&
        !(target && this.topologySwitchNodes.has(target.uuid)) &&
        (!target || target instanceof Line || swHit.exact)
      ) {
        target = swHit.node
        candidates = [swHit.node]
      }
    }
    this.container.style.cursor = target ? 'pointer' : 'grab'
    const sel = target ? this.targets.selection(target) : undefined
    const swMeta =
      this.topologySimActive && target && this.topologyGraph
        ? this.topologyGraph.switches.get(target.uuid)
        : undefined
    const nextHoverId = sel?.entityId ?? ''
    if (nextHoverId !== this.hoveredEntityId || target !== this.hoveredNode) {
      this.hoveredEntityId = nextHoverId
      this.hoveredNode = target
      if (this.gridMode) {
        if (this.focusEntities) this.applyFocusAlpha()
        this.syncFlowSuppression()
        this.updateLabelLod()
        this.syncAnimationLoop()
      }
      this.flushRender()
    }
    if (this.onHover) {
      const effectivePageLink = target ? (sel?.pageLink ?? this.readValidDirectPageLink(target)) : undefined
      const topologySwitch: HoverTopologySwitchInfo | undefined = swMeta
        ? {
            uuid: swMeta.uuid,
            name: swMeta.name,
            closed: this.topologyResult?.switchStates.get(swMeta.uuid) ?? swMeta.defaultClosed,
            hasPageLink: Boolean(effectivePageLink)
          }
        : undefined
      if (target && (sel?.entityId || effectivePageLink || topologySwitch)) {
        const rect = this.container.getBoundingClientRect()
        this.onHover({
          entityId: sel?.entityId ?? '',
          pointId: sel?.pointId,
          pageLink: effectivePageLink,
          topologySwitch,
          objectName: target.name || kindOf(target),
          kind: kindOf(target),
          clientX: pending.clientX,
          clientY: pending.clientY,
          candidateCount: candidates.length,
          mapRight: rect.right,
          mapBottom: rect.bottom
        })
      } else {
        this.onHover(undefined)
      }
    }
  }

  private onMove = (event: PointerEvent) => {
    if (!this.pointers.size) {
      if (event.pointerType !== 'touch') {
        this.pendingHover = {
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType
        }
        this.hoverFrame ??= requestAnimationFrame(this.flushHover)
      }
      return
    }
    this.cancelHoverFrame()
    const pointer = this.pointers.get(event.pointerId)
    if (!pointer) return
    if (!this.moving && Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) < 4) return
    this.pointers.set(event.pointerId, event)
    this.container.style.cursor = 'grabbing'
    if (!this.moving) {
      this.moving = true
      this.pauseAnimationTick()
    }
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
    this.cancelHoverFrame()
    if (this.hoveredEntityId || this.hoveredNode) {
      this.hoveredEntityId = ''
      this.hoveredNode = undefined
      if (this.gridMode) {
        if (this.focusEntities) this.applyFocusAlpha()
        this.syncFlowSuppression()
        this.updateLabelLod()
      }
      this.render()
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
        const swMeta =
          this.topologySimActive && this.topologyGraph
            ? this.topologyGraph.switches.get(this.pointed.uuid)
            : undefined
        if (swMeta && this.onTopologySwitchClick) {
          const sel = this.targets.selection(this.pointed)
          const effectiveLink = sel?.pageLink ?? this.readValidDirectPageLink(this.pointed)
          const closed =
            this.topologyResult?.switchStates.get(swMeta.uuid) ?? swMeta.defaultClosed
          const containerRect = this.container.getBoundingClientRect()
          const b = visibleBounds(this.pointed)
          const pMin = b ? this.getPageByWorld(b.minX, b.minY) : { x: event.clientX - containerRect.left, y: event.clientY - containerRect.top }
          const pMax = b ? this.getPageByWorld(b.maxX, b.maxY) : pMin
          this.onTopologySwitchClick({
            uuid: swMeta.uuid,
            name: swMeta.name,
            closed,
            shiftKey: event.shiftKey,
            clientX: event.clientX,
            clientY: event.clientY,
            anchorLeft: containerRect.left + Math.min(pMin.x, pMax.x),
            anchorTop: containerRect.top + Math.min(pMin.y, pMax.y),
            anchorRight: containerRect.left + Math.max(pMin.x, pMax.x),
            anchorBottom: containerRect.top + Math.max(pMin.y, pMax.y),
            pageLink: effectiveLink
          })
          if (sel?.entityId) {
            this.selectEntity(sel)
          }
          this.onCoLocated?.(undefined)
          this.startPulse(900)
          this.render()
          this.cancelPan()
          return
        }

        this.onViewportInteract?.()
        const w = this.pointed.userData?.widget
        const sel = this.targets.selection(this.pointed)!
        const isSwitchControl =
          w === 'breaker' || w === 'tie' || w === 'actionOn' || w === 'actionOff' || w === 'actionToggle'
        if (sel.pageLink && !isSwitchControl && this.onPageLink) {
          this.pointed = undefined
          this.hoveredNode = undefined
          this.hoveredEntityId = ''
          this.onHover?.(undefined)
          this.onCoLocated?.(undefined)
          this.cancelPan()
          this.onPageLink(sel.pageLink)
          return
        }
        if (this.onControlAction && (w === 'actionOn' || w === 'actionOff' || w === 'actionToggle')) {
          const actionRule = ((this.pointed.userData?.bindings ?? []) as Binding[]).find(b => Boolean(b.pointId))
          if (actionRule) {
            this.onControlAction(
              actionRule.pointId,
              w === 'actionOn' ? 'on' : w === 'actionOff' ? 'off' : 'toggle'
            )
          }
        }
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
        this.onViewportInteract?.()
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

  private onLostCapture = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return
    const [remaining] = this.pointers.values()
    if (remaining) {
      this.pinch = undefined
      this.controls.pointerdown(remaining)
      return
    }
    this.cancelPan()
  }

  private pauseAnimationTick() {
    if (this.animateTimer !== undefined) {
      clearTimeout(this.animateTimer)
      this.animateTimer = undefined
    }
    if (this.animate !== undefined) {
      cancelAnimationFrame(this.animate)
      this.animate = undefined
    }
  }

  private scheduleNextAnimationTick(now = performance.now()) {
    if (this.destroyedBoard || this.animate !== undefined || this.animateTimer !== undefined) return
    if (!isMobileCoarseViewport()) {
      this.animate = requestAnimationFrame(this.tick)
      return
    }
    const elapsedSinceLast = now - this.lastFrame
    const waitMs = Math.max(0, Math.floor(MOBILE_MOTION_FRAME_INTERVAL_MS - elapsedSinceLast - 12))
    if (waitMs >= 14) {
      this.animateTimer = setTimeout(() => {
        this.animateTimer = undefined
        if (this.destroyedBoard || !this.playing || !this.hasMotion || document.hidden || this.moving || this.pinch) {
          return
        }
        this.animate = requestAnimationFrame(this.tick)
      }, waitMs)
    } else {
      this.animate = requestAnimationFrame(this.tick)
    }
  }

  private cancelPan = () => {
    const wasActive = this.moving || Boolean(this.pinch)
    this.pointers.clear()
    this.pinch = undefined
    this.moving = false
    this.controls.pointerup()
    this.container.style.cursor = 'grab'
    if (wasActive && !this.destroyedBoard) {
      this.syncAnimationLoop()
    }
  }

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.pauseAnimationTick()
      this.previousTime = undefined
    } else {
      this.syncAnimationLoop()
    }
  }

  private syncAnimationLoop() {
    this.hasMotion = Boolean(this.vfx25d) || this.effects.some(effect => effect.animated && shown(effect.node))
    const gestureActive = this.moving || Boolean(this.pinch)
    if (this.playing && this.hasMotion && !document.hidden && !gestureActive) {
      this.previousTime ??= performance.now()
      this.scheduleNextAnimationTick()
    } else {
      this.pauseAnimationTick()
      if (!this.playing || !this.hasMotion || document.hidden) {
        this.previousTime = undefined
      }
    }
  }

  update(snapshot: RuntimeSnapshot, motion: boolean, rate = 1) {
    this.latestSamples = snapshot.samples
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
    if (!this.playing || !this.hasMotion || document.hidden || this.moving || this.pinch) return
    const targetInterval = isMobileCoarseViewport()
      ? MOBILE_MOTION_FRAME_INTERVAL_MS
      : MOTION_FRAME_INTERVAL_MS
    if (now - this.lastFrame >= targetInterval) {
      this.flushRender()
      this.lastFrame = Math.min(this.lastFrame, now)
    }
    this.scheduleNextAnimationTick(now)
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

  /** 无边框纸质光晕地图文字（替代突兀的方框胶囊按钮，保持干净可读且不抢夺图元焦点） */
  private drawHaloLabel(
    ctx: CanvasRenderingContext2D,
    text: string,
    cx: number,
    cy: number,
    isLight: boolean,
    color?: string,
    bold = false
  ) {
    if (!text) return
    ctx.save()
    const fontSize = bold ? 12.5 : 11.5
    ctx.font = `${bold ? 650 : 550} ${fontSize}px "Inter", "PingFang SC", "Microsoft YaHei", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.strokeStyle = isLight ? 'rgba(248, 250, 252, 0.96)' : 'rgba(17, 29, 46, 0.94)'
    ctx.lineWidth = 3.8
    ctx.strokeText(text, cx, cy)
    ctx.fillStyle = color ?? (isLight ? '#1E293B' : '#E2E8F0')
    ctx.fillText(text, cx, cy)
    ctx.restore()
  }

  /**
   * 克制低饱和的地图级悬停与选中反馈（不改图元固有电压语义色、不堆蓝色胶囊方框、不抢夺视觉重心）：
   * - 悬停：紧贴图元边缘的浅墨灰柔晕 + 1.2px 半透明石板灰细线圈；折线保持原电压色仅略微加粗 0.7px；
   * - 选中：厂站采用 1.8px 白边 + 1.6px 深石板灰精密细环（对端关联站不额外套圈）；线路采用 1.1px 白边间隔 + 原电压色 + 3px 小端点；
   * - 标签：采用无框纸质光晕文字自动避让出线方向，彻底消除刺眼浮框感。
   */
  private paintGridHighlight(ctx: CanvasRenderingContext2D) {
    const zoom = this.camera.zoom
    const isLight = this.gridThemeMode === 'light'

    // 1. 悬停微反馈（克制低饱和墨灰晕，零艳色干扰）
    const hovered = this.hoveredNode
    if (hovered && hovered !== this.pointed && shown(hovered)) {
      ctx.save()
      ctx.setLineDash([])
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (hovered instanceof Line) {
        const pts = this.getLinePagePoints(hovered)
        const basePx = Math.max(1.6, Number(hovered.style.lineWidth ?? 2.2) * zoom)
        const rawStroke = typeof hovered.style.strokeStyle === 'string' ? hovered.style.strokeStyle : '#64748B'
        const hoverColor =
          rawStroke === '#CBD5E1' || rawStroke === '#4A6991'
            ? isLight ? '#64748B' : '#94A3B8'
            : rawStroke
        ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(2, 8, 23, 0.45)'
        ctx.shadowBlur = 4
        ctx.strokeStyle = hoverColor
        ctx.lineWidth = Math.min(6.4, Math.max(2.2, basePx + 0.75))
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
            ctx.strokeStyle = isLight ? 'rgba(71, 85, 105, 0.52)' : 'rgba(203, 213, 225, 0.55)'
            ctx.lineWidth = 1.4
            ctx.beginPath()
            ctx.roundRect(pMin.x - 1.8, pMin.y - 1.8, pw + 3.6, ph + 3.6, 7)
            ctx.stroke()
          } else if (hovered.uuid.startsWith('25d-node-')) {
            const baseY = pMin.y + ph * 0.8
            const rx = Math.max(5.5, pw * 0.56)
            const ry = Math.max(3.4, rx * 0.48)
            ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(186, 230, 253, 0.14)'
            ctx.beginPath()
            ctx.ellipse(cx, baseY, rx + 3, ry + 1.8, 0, 0, Math.PI * 2)
            ctx.fill()

            ctx.strokeStyle = isLight ? 'rgba(51, 65, 85, 0.55)' : 'rgba(186, 230, 253, 0.62)'
            ctx.lineWidth = 1.3
            ctx.beginPath()
            ctx.ellipse(cx, baseY, rx + 1, ry + 0.6, 0, 0, Math.PI * 2)
            ctx.stroke()
          } else {
            const actualR = Math.max(3, Math.max(pw, ph) / 2)
            ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.065)' : 'rgba(226, 232, 240, 0.12)'
            ctx.beginPath()
            ctx.arc(cx, cy, actualR + 4, 0, Math.PI * 2)
            ctx.fill()

            ctx.strokeStyle = isLight ? 'rgba(71, 85, 105, 0.48)' : 'rgba(203, 213, 225, 0.52)'
            ctx.lineWidth = 1.25
            ctx.beginPath()
            ctx.arc(cx, cy, actualR + 1.8, 0, Math.PI * 2)
            ctx.stroke()
          }
        }
      }
      ctx.restore()
    }

    // 2. 选中态克制聚焦
    const selected = this.pointed
    const targetBounds = selected && visibleBounds(selected)
    if (!selected || !targetBounds) return

    const primaryEid = this.targets.selection(selected)?.entityId ?? ''
    const remaining = this.pulseUntil - performance.now()
    const pulseProgress = remaining > 0 ? Math.min(1, Math.max(0, 1 - remaining / this.pulseDuration)) : -1
    const pulseFade = pulseProgress >= 0 ? 1 - pulseProgress * pulseProgress : 0
    const slateRing = isLight ? '#334155' : '#CBD5E1'

    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    let selectedLinePts: Vector2[] | undefined
    let selectedLineLabelColor = isLight ? '#1E293B' : '#F1F5F9'

    if (selected instanceof Line) {
      const pts = this.getLinePagePoints(selected)
      selectedLinePts = pts
      const basePx = Math.max(1.8, Number(selected.style.lineWidth ?? 2.6) * zoom)
      const rawStroke = typeof selected.style.strokeStyle === 'string' ? selected.style.strokeStyle : '#475569'
      const baseColor =
        rawStroke === '#CBD5E1' || rawStroke === '#4A6991'
          ? isLight ? '#475569' : '#94A3B8'
          : rawStroke
      selectedLineLabelColor = isLight ? '#1E293B' : '#F1F5F9'
      const corePx = Math.min(7.2, Math.max(3.1, basePx + 0.85))

      if (pulseFade > 0) {
        ctx.save()
        ctx.globalAlpha = 0.22 * pulseFade
        ctx.strokeStyle = slateRing
        ctx.lineWidth = corePx + 4 + pulseProgress * 7
        this.strokePagePolyline(ctx, pts)
        ctx.restore()
      }

      // 柔和中性纸面投影 + 1.1px 细白纸切边（衬托原色线路而不发艳）
      ctx.save()
      ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(2, 8, 23, 0.5)'
      ctx.shadowBlur = 5
      ctx.strokeStyle = isLight ? '#FFFFFF' : '#0F172A'
      ctx.lineWidth = corePx + 2.2
      this.strokePagePolyline(ctx, pts)
      ctx.restore()

      ctx.strokeStyle = baseColor
      ctx.lineWidth = corePx
      this.strokePagePolyline(ctx, pts)

      const lineEff = primaryEid ? this.effectsByEntity.get(primaryEid)?.find(e => e.node === selected) : undefined
      const rawBindings = (selected.userData?.bindings ?? []) as Binding[]
      const flowRule = rawBindings.find(b => b.effect === 'flow')
      if (lineEff && flowRule && lineEff.animated) {
        ctx.save()
        this.camera.transformInvert(ctx)
        selected.transform(ctx)
        const dir = (lineEff as unknown as { direction?: number }).direction ?? 1
        if (dir !== 0) {
          paintFlow(ctx, selected, { ...flowRule, activeColor: '#FFFFFF' }, this.elapsed / 1000, dir)
        }
        ctx.restore()
      }

      if (pts.length >= 2) {
        for (const endPt of [pts[0], pts[pts.length - 1]]) {
          ctx.fillStyle = '#FFFFFF'
          ctx.strokeStyle = baseColor
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.arc(endPt.x, endPt.y, 3.1, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
        }
      }

      // 若关联端点包含跨江/外送竖排胶囊 Box（如“至溪坞”），置顶重绘胶囊实体，防止选中线段压住文字
      if (this.focusEntities && this.focusEntities.size <= 24) {
        for (const eid of this.focusEntities) {
          if (eid === primaryEid) continue
          const portalBox = this.staticNodesByEntity.get(eid)?.find(s => s.node instanceof Box)?.node
          if (!portalBox || !shown(portalBox)) continue
          ctx.save()
          this.camera.transformInvert(ctx)
          portalBox.draw(ctx)
          ctx.restore()
        }
      }
    } else if (selected instanceof Box) {
      const pos = this.getPageByWorld(targetBounds.minX, targetBounds.minY)
      const pw = targetBounds.width * zoom
      const ph = targetBounds.height * zoom
      ctx.save()
      ctx.shadowColor = 'rgba(15, 23, 42, 0.14)'
      ctx.shadowBlur = 6
      ctx.strokeStyle = slateRing
      ctx.lineWidth = 1.75
      ctx.beginPath()
      ctx.roundRect(pos.x - 2.5, pos.y - 2.5, pw + 5, ph + 5, 8)
      ctx.stroke()
      ctx.restore()

      if (pulseFade > 0) {
        const exp = 4 + pulseProgress * 9
        ctx.globalAlpha = 0.36 * pulseFade
        ctx.strokeStyle = slateRing
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.roundRect(pos.x - exp, pos.y - exp, pw + exp * 2, ph + exp * 2, 10)
        ctx.stroke()
      }
    } else if (selected.uuid.startsWith('25d-node-')) {
      const pos = this.getPageByWorld(targetBounds.minX, targetBounds.minY)
      const pw = targetBounds.width * zoom
      const ph = targetBounds.height * zoom
      const cx = pos.x + pw / 2
      const baseY = pos.y + ph * 0.8
      const rx = Math.max(7, pw * 0.56)
      const ry = Math.max(4.2, rx * 0.48)

      ctx.save()
      ctx.strokeStyle = isLight ? '#FFFFFF' : '#0F172A'
      ctx.lineWidth = 2.6
      ctx.beginPath()
      ctx.ellipse(cx, baseY, rx + 1.6, ry + 1, 0, 0, Math.PI * 2)
      ctx.stroke()

      ctx.strokeStyle = slateRing
      ctx.lineWidth = 1.7
      ctx.beginPath()
      ctx.ellipse(cx, baseY, rx + 2.2, ry + 1.35, 0, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()

      if (pulseFade > 0) {
        const expX = rx + 4 + pulseProgress * 12
        const expY = ry + 2.2 + pulseProgress * 6.5
        ctx.globalAlpha = 0.38 * pulseFade
        ctx.strokeStyle = slateRing
        ctx.lineWidth = 1.35
        ctx.beginPath()
        ctx.ellipse(cx, baseY, expX, expY, 0, 0, Math.PI * 2)
        ctx.stroke()
      }
    } else {
      const pos = this.getPageByWorld(targetBounds.minX, targetBounds.minY)
      const pw = targetBounds.width * zoom
      const ph = targetBounds.height * zoom
      const cx = pos.x + pw / 2
      const cy = pos.y + ph / 2
      const actualR = Math.max(4, Math.max(pw, ph) / 2)

      ctx.save()
      ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(2, 8, 23, 0.5)'
      ctx.shadowBlur = 6
      ctx.strokeStyle = isLight ? '#FFFFFF' : '#0F172A'
      ctx.lineWidth = 2.4
      ctx.beginPath()
      ctx.arc(cx, cy, actualR + 1.8, 0, Math.PI * 2)
      ctx.stroke()

      ctx.shadowBlur = 0
      ctx.strokeStyle = slateRing
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.arc(cx, cy, actualR + 2.4, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()

      if (pulseFade > 0) {
        const expR = actualR + 4 + pulseProgress * 11
        ctx.globalAlpha = 0.38 * pulseFade
        ctx.strokeStyle = slateRing
        ctx.lineWidth = 1.35
        ctx.beginPath()
        ctx.arc(cx, cy, expR, 0, Math.PI * 2)
        ctx.stroke()
      }
    }

    // 3. 聚焦集合站名与选中线路名采用无框纸质光晕排版（干净避让不遮线，无刺眼胶囊方框）
    if (this.labelsEnabled && this.focusEntities && this.focusEntities.size <= 24) {
      for (const item of this.labelEntries) {
        if (!this.focusEntities.has(item.entityId)) continue
        const statics = this.staticNodesByEntity.get(item.entityId)
        const stationNode =
          statics?.find(s => s.node.tag === 'Img')?.node ??
          this.effectsByEntity.get(item.entityId)?.find(e => e.node.tag === 'Img')?.node
        const sb = stationNode && visibleBounds(stationNode)
        const centerWorldX = sb ? sb.x : item.x
        const centerWorldY = sb ? sb.y : item.y
        const sc = this.getPageByWorld(centerWorldX, centerWorldY)
        const iconR = sb ? Math.max(4, (Math.max(sb.width, sb.height) * zoom) / 2) : 4.5

        const isPrimary = item.entityId === primaryEid
        let placeAbove = false
        if (selectedLinePts && selectedLinePts.length >= 2) {
          const p0 = selectedLinePts[0]
          const p1 = selectedLinePts[1]
          const pLast = selectedLinePts[selectedLinePts.length - 1]
          const pPrev = selectedLinePts[selectedLinePts.length - 2]
          if (Math.hypot(sc.x - p0.x, sc.y - p0.y) < 18 && p1.y > p0.y + 6) {
            placeAbove = true
          } else if (Math.hypot(sc.x - pLast.x, sc.y - pLast.y) < 18 && pPrev.y > pLast.y + 6) {
            placeAbove = true
          }
        } else if (isPrimary && this.focusEntities) {
          let belowCount = 0
          let aboveCount = 0
          for (const peer of this.labelEntries) {
            if (peer.entityId === item.entityId || !this.focusEntities.has(peer.entityId)) continue
            if (peer.y > centerWorldY + 24) belowCount++
            else if (peer.y < centerWorldY - 24) aboveCount++
          }
          if (belowCount > aboveCount) placeAbove = true
        }

        const gap = isPrimary ? 13 : 11
        const halfH = sb ? Math.max(4, (sb.height * zoom) / 2) : iconR
        const labelY = placeAbove ? sc.y - halfH - gap : sc.y + halfH + gap
        this.drawHaloLabel(
          ctx,
          item.text,
          sc.x,
          labelY,
          isLight,
          isPrimary ? (isLight ? '#0F172A' : '#FFFFFF') : (isLight ? '#334155' : '#CBD5E1'),
          isPrimary
        )
      }

      if (selected instanceof Line && selectedLinePts && selectedLinePts.length >= 2 && selected.name) {
        const midIdx = Math.floor((selectedLinePts.length - 1) / 2)
        const a = selectedLinePts[midIdx]
        const b = selectedLinePts[Math.min(selectedLinePts.length - 1, midIdx + 1)]
        const mx = (a.x + b.x) / 2
        const my = (a.y + b.y) / 2
        const dx = b.x - a.x
        const dy = b.y - a.y
        const segLen = Math.hypot(dx, dy) || 1
        const isVertical = Math.abs(dy) > Math.abs(dx) * 1.15
        const labelX = isVertical ? mx + (mx > this.viewPort.viewportWidth * 0.58 ? -64 : 64) : mx
        const labelY = isVertical ? my : my - 15
        if (segLen > 36) {
          this.drawHaloLabel(ctx, selected.name, labelX, labelY, isLight, selectedLineLabelColor, true)
        }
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
    this.lastFrame = performance.now()
    this.advanceClock()
    applyFrame(this.effects, this.elapsed / 1000)

    const poseKey = `${this.dpr}|${this.camera.zoom}|${this.camera.position.x}|${this.camera.position.y}`
    if (poseKey !== this.lastSvgCameraPose) {
      this.lastSvgCameraPose = poseKey
      this.pendingSvgBitmapTasks.clear()
      if (this.svgBitmapIdleTimer !== undefined) {
        clearTimeout(this.svgBitmapIdleTimer)
        this.svgBitmapIdleTimer = undefined
      }
    }
    this.themedSvgScheduler?.notifyFrameStart(
      this.dpr,
      this.camera.zoom,
      this.camera.position.x,
      this.camera.position.y
    )

    const rawCtx = this.ctx
    const needsThemeRemap = Boolean(
      !this.gridMode &&
      this.canvasThemeProfile?.enabled &&
      (this.canvasThemeProfile.theme === 'dark' || this.canvasThemeProfile.sourceIsDark)
    )
    if (needsThemeRemap && this.canvasThemeProfile) {
      this.themedSvgScheduler ??= createSvgRasterScheduler(() => this.render(), SVG_RASTER_IDLE_MS)
      this.themedCtx ??= createThemedCanvasContext(
        rawCtx,
        () => this.canvasThemeProfile!,
        () => this.render(),
        {
          getScale: () => ({ dpr: this.dpr, zoom: this.camera.zoom }),
          scheduler: this.themedSvgScheduler
        }
      )
      this.ctx = this.themedCtx
      try {
        super.drawFrame()
      } finally {
        this.ctx = rawCtx
      }
      this.paintThemedTrendFrames(rawCtx, this.canvasThemeProfile)
    } else if (!this.gridMode) {
      this.themedSvgScheduler ??= createSvgRasterScheduler(() => this.render(), SVG_RASTER_IDLE_MS)
      this.passthroughSvgCtx ??= createHiDpiPassthroughContext(
        rawCtx,
        () => this.canvasThemeProfile ?? resolveCanvasThemeProfile(this.rawBackground, 'light', false),
        () => this.render(),
        () => ({ dpr: this.dpr, zoom: this.camera.zoom }),
        this.themedSvgScheduler
      )
      this.ctx = this.passthroughSvgCtx
      try {
        super.drawFrame()
      } finally {
        this.ctx = rawCtx
      }
    } else {
      super.drawFrame()
    }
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
      if (this.vfx25d) this.paintGrid25DTechOverlay(ctx)
      this.paintGridHighlight(ctx)
      ctx.restore()
      return
    }
    if (this.topologySimActive) {
      this.paintTopologySwitchHud(ctx)
    }
    this.paintMonitorHighlight(ctx)
    ctx.restore()
  }

  /**
   * 屏幕空间开关分合状态微标 HUD（仅拓扑仿真开启且存在电源时绘制）：
   * - zoom < 0.35（极小缩放全景态，如移动端 19% 全站适配）：改绘精致小圆点状态指示（合闸青绿实心圆、分闸中性灰空心环，不挤占密集馈线排）；
   * - zoom >= 0.35：展示完整「合」（宋韵青绿实心） / 「分」（中性灰空心，严禁用告警红）胶囊徽标。
   */
  private paintTopologySwitchHud(ctx: CanvasRenderingContext2D) {
    if (!this.topologyGraph || !this.topologyResult || !this.topologyResult.hasSources) return
    const zoom = this.camera.zoom
    const compactDot = zoom < 0.35
    const minPx = compactDot ? 2.5 : 7
    const { viewportWidth, viewportHeight } = this.viewPort
    const isDark = this.darkSurface

    ctx.save()
    ctx.setLineDash([])
    if (!compactDot) {
      ctx.font = '700 10px "PingFang SC", "Microsoft YaHei", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
    }

    for (const [uuid, isClosed] of this.topologyResult.switchStates) {
      const swNode = this.topologySwitchNodes.get(uuid)
      if (!swNode || !shown(swNode)) continue
      const b = visibleBounds(swNode)
      if (!b) continue
      const pMin = this.getPageByWorld(b.minX, b.minY)
      const pw = b.width * zoom
      const ph = b.height * zoom
      if (pw < minPx && ph < minPx) continue
      if (
        pMin.x + pw < -20 ||
        pMin.y + ph < -20 ||
        pMin.x > viewportWidth + 20 ||
        pMin.y > viewportHeight + 20
      ) {
        continue
      }

      const hasLink = Boolean(this.readValidDirectPageLink(swNode))
      const isHovered = swNode === this.hoveredNode

      if (compactDot) {
        const r = isHovered ? 3.8 : 2.9
        const cx = pMin.x + pw - (hasLink ? r * 2.4 : r * 0.4)
        const cy = pMin.y + r * 0.4
        ctx.beginPath()
        ctx.arc(cx, cy, r, 0, Math.PI * 2)
        if (isClosed) {
          ctx.fillStyle = isDark ? '#55B4A6' : '#2A6B62'
          ctx.strokeStyle = isDark ? '#0E1716' : '#FBF9F4'
          ctx.lineWidth = 1.05
          ctx.fill()
          ctx.stroke()
        } else {
          ctx.fillStyle = isDark ? 'rgba(21, 36, 35, 0.94)' : 'rgba(251, 249, 244, 0.96)'
          ctx.strokeStyle = isDark ? '#9EB0AD' : '#6E6A63'
          ctx.lineWidth = 1.35
          ctx.fill()
          ctx.stroke()
        }
        continue
      }

      const size = isHovered ? 16 : 15
      const shiftLeft = hasLink ? size + 2 : 0
      const bx = Math.round(pMin.x + pw - size * 0.52 - shiftLeft)
      const by = Math.round(pMin.y - size * 0.38)

      if (isClosed) {
        // 实心宋韵青绿「合」微标（双主题文本对比度均 >= 6.1:1）
        ctx.fillStyle = isDark ? '#55B4A6' : '#2A6B62'
        ctx.strokeStyle = isDark ? '#0E1716' : '#FBF9F4'
        ctx.lineWidth = 1.25
        ctx.beginPath()
        ctx.roundRect(bx, by, size, size, 4)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = isDark ? '#0C1917' : '#FBF9F4'
        ctx.fillText('合', bx + size / 2, by + size / 2 + 0.5)
      } else {
        // 中性灰空心「分」微标（严禁用告警红）
        ctx.fillStyle = isDark ? 'rgba(21, 36, 35, 0.94)' : 'rgba(251, 249, 244, 0.96)'
        ctx.strokeStyle = isDark ? '#8E9E9B' : '#6E6A63'
        ctx.lineWidth = 1.3
        ctx.beginPath()
        ctx.roundRect(bx, by, size, size, 4)
        ctx.fill()
        ctx.stroke()

        ctx.fillStyle = isDark ? '#D5DFDD' : '#43403B'
        ctx.fillText('分', bx + size / 2, by + size / 2 + 0.5)
      }
    }

    ctx.restore()
  }

  /** 运行态下为无自带描边的趋势槽（如澄江 net-trend）补齐 1px 青墨细外框，不侵入内部趋势曲线绘制区 */
  private paintThemedTrendFrames(ctx: CanvasRenderingContext2D, profile: CanvasThemeProfile) {
    const borderColor = profile.theme === 'light' ? 'rgba(27, 46, 44, 0.24)' : 'rgba(142, 184, 174, 0.26)'
    this.traverse(node => {
      if (!(node instanceof Rect) || node.userData?.widget !== 'trend' || node.style?.strokeStyle) return
      if (!shown(node) || node.width < 16 || node.height < 16) return
      const chain: Object2D[] = []
      for (let cur: Object2D | undefined = node; cur && cur !== (this as unknown as Object2D); cur = cur.parent) {
        chain.unshift(cur)
      }
      ctx.save()
      ctx.scale(this.dpr, this.dpr)
      if (chain[0]?.enableCamera !== false) this.camera.transformInvert(ctx)
      for (const item of chain) item.transform(ctx)
      ctx.strokeStyle = borderColor
      ctx.lineWidth = 1
      ctx.setLineDash([])
      ctx.strokeRect(0.5, 0.5, node.width - 1, node.height - 1)
      ctx.restore()
    })
  }

  private isIso25DNode(node: Object2D): boolean {
    if (node.uuid.startsWith('25d-')) return true
    for (let cur: Object2D | undefined = node.parent; cur; cur = cur.parent) {
      if (cur.uuid === 'heat-view-25d') return true
    }
    return false
  }

  /**
   * 通用监控预览克制悬停与选中渲染（延续节点地图的低干扰美学，自动适配深色大屏与浅色变电单线图）：
   * - 管线/导线（Line）：沿真实折线路径微提线宽与对比衬边，绝不套突兀的矩形大虚线框；
   * - 2.5D 轴测立体设备：在设备底座贴地绘制 30° 等轴测菱形取景脚印与四角折角，不套平面正交方框；
   * - 2D 设备与卡片：外缘绘制精密四角 L 型取景折角 + 极细参考边，绝不涂抹图元内部色彩像素。
   */
  private paintMonitorHighlight(ctx: CanvasRenderingContext2D) {
    const zoom = this.camera.zoom
    const isDark = this.darkSurface

    const drawCornerBrackets = (x: number, y: number, w: number, h: number, arm: number) => {
      ctx.beginPath()
      // 左上
      ctx.moveTo(x, y + arm)
      ctx.lineTo(x, y)
      ctx.lineTo(x + arm, y)
      // 右上
      ctx.moveTo(x + w - arm, y)
      ctx.lineTo(x + w, y)
      ctx.lineTo(x + w, y + arm)
      // 右下
      ctx.moveTo(x + w, y + h - arm)
      ctx.lineTo(x + w, y + h)
      ctx.lineTo(x + w - arm, y + h)
      // 左下
      ctx.moveTo(x + arm, y + h)
      ctx.lineTo(x, y + h)
      ctx.lineTo(x, y + h - arm)
      ctx.stroke()
    }

    const drawIsoFootprint = (
      cx: number,
      baseY: number,
      rx: number,
      ry: number,
      mode: 'hover' | 'select',
      pulseProgress: number
    ) => {
      const top = { x: cx, y: baseY - ry }
      const right = { x: cx + rx, y: baseY }
      const bottom = { x: cx, y: baseY + ry }
      const left = { x: cx - rx, y: baseY }

      ctx.save()
      if (mode === 'hover') {
        ctx.fillStyle = isDark ? 'rgba(125, 211, 252, 0.09)' : 'rgba(51, 65, 85, 0.07)'
        ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.52)' : 'rgba(71, 85, 105, 0.48)'
        ctx.lineWidth = 1.25
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(top.x, top.y)
        ctx.lineTo(right.x, right.y)
        ctx.lineTo(bottom.x, bottom.y)
        ctx.lineTo(left.x, left.y)
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
        ctx.restore()
        return
      }

      // 2.5D 选中态：贴地等轴测细虚线框 + 四顶点精密 L 型折角 + 衰减扩散菱形波
      ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.28)' : 'rgba(51, 65, 85, 0.26)'
      ctx.lineWidth = 1
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(top.x, top.y)
      ctx.lineTo(right.x, right.y)
      ctx.lineTo(bottom.x, bottom.y)
      ctx.lineTo(left.x, left.y)
      ctx.closePath()
      ctx.stroke()

      ctx.setLineDash([])
      const t = 0.24
      const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, k: number) => ({
        x: a.x + (b.x - a.x) * k,
        y: a.y + (b.y - a.y) * k
      })
      const corners: Array<[{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }]> = [
        [lerp(top, left, t), top, lerp(top, right, t)],
        [lerp(right, top, t), right, lerp(right, bottom, t)],
        [lerp(bottom, right, t), bottom, lerp(bottom, left, t)],
        [lerp(left, bottom, t), left, lerp(left, top, t)]
      ]

      for (const pass of ['back', 'front'] as const) {
        ctx.strokeStyle =
          pass === 'back'
            ? isDark ? 'rgba(4, 10, 20, 0.85)' : 'rgba(255, 255, 255, 0.92)'
            : isDark ? '#BAE6FD' : '#334155'
        ctx.lineWidth = pass === 'back' ? 3 : 1.75
        ctx.beginPath()
        for (const [p1, apex, p2] of corners) {
          ctx.moveTo(p1.x, p1.y)
          ctx.lineTo(apex.x, apex.y)
          ctx.lineTo(p2.x, p2.y)
        }
        ctx.stroke()
      }

      if (pulseProgress >= 0) {
        const fade = 1 - pulseProgress * pulseProgress
        const scale = 1 + 0.22 * pulseProgress
        ctx.globalAlpha = 0.36 * fade
        ctx.strokeStyle = isDark ? '#7DD3FC' : '#475569'
        ctx.lineWidth = 1.35
        ctx.beginPath()
        ctx.moveTo(cx, baseY - ry * scale)
        ctx.lineTo(cx + rx * scale, baseY)
        ctx.lineTo(cx, baseY + ry * scale)
        ctx.lineTo(cx - rx * scale, baseY)
        ctx.closePath()
        ctx.stroke()
      }
      ctx.restore()
    }

    const drawDrilldownCornerBadge = (rightX: number, topY: number, emphasized: boolean) => {
      const size = emphasized ? 16 : 14
      const bx = rightX - size * 0.55
      const by = topY - size * 0.45
      ctx.save()
      ctx.setLineDash([])
      ctx.fillStyle = isDark
        ? emphasized ? '#245850' : 'rgba(25, 58, 53, 0.88)'
        : emphasized ? '#2C5E58' : 'rgba(44, 94, 88, 0.86)'
      ctx.strokeStyle = isDark ? 'rgba(142, 212, 196, 0.85)' : 'rgba(251, 249, 244, 0.92)'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.roundRect(bx, by, size, size, 4)
      ctx.fill()
      ctx.stroke()

      const cx = bx + size / 2
      const cy = by + size / 2
      const d = size * 0.22
      ctx.strokeStyle = '#FBF9F4'
      ctx.lineWidth = 1.35
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      ctx.moveTo(cx - d, cy + d)
      ctx.lineTo(cx + d, cy - d)
      ctx.moveTo(cx - d * 0.25, cy - d)
      ctx.lineTo(cx + d, cy - d)
      ctx.lineTo(cx + d, cy + d * 0.25)
      ctx.stroke()
      ctx.restore()
    }

    // 0. 移动端/触控屏可下钻图元角落轻量 ↗ 提示标
    const showTouchDrillHint =
      this.targets.pageLinkNodes.length > 0 &&
      (this.viewPort.viewportWidth < 768 ||
        (typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches)))
    if (showTouchDrillHint) {
      for (const linkNode of this.targets.pageLinkNodes) {
        if (!shown(linkNode) || linkNode === this.hoveredNode) continue
        const lb = visibleBounds(linkNode)
        if (!lb) continue
        const pMin = this.getPageByWorld(lb.minX, lb.minY)
        const pw = lb.width * zoom
        const ph = lb.height * zoom
        if (pw < 10 && ph < 10) continue
        drawDrilldownCornerBadge(pMin.x + pw, pMin.y, false)
      }
    }

    // 1. 悬停态微反馈（带有效 pageLink 时呈现宋韵青绿微描边高亮）
    const hovered = this.hoveredNode
    const hoverHasPageLink = Boolean(hovered && this.targets.selection(hovered)?.pageLink)
    if (hovered && (hovered !== this.pointed || hoverHasPageLink) && shown(hovered)) {
      ctx.save()
      ctx.setLineDash([])
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (hovered instanceof Line) {
        const pts = this.getLinePagePoints(hovered)
        const basePx = Math.max(1.8, Number(hovered.style.lineWidth ?? 2.4) * zoom)
        const rawStroke = typeof hovered.style.strokeStyle === 'string' ? hovered.style.strokeStyle : '#64748B'
        ctx.strokeStyle = hoverHasPageLink
          ? isDark ? 'rgba(126, 200, 183, 0.46)' : 'rgba(44, 94, 88, 0.28)'
          : isDark ? 'rgba(186, 230, 253, 0.38)' : 'rgba(15, 23, 42, 0.18)'
        ctx.lineWidth = Math.min(14, basePx + 3.2)
        this.strokePagePolyline(ctx, pts)

        ctx.strokeStyle = rawStroke
        ctx.lineWidth = Math.min(11, basePx + 0.8)
        this.strokePagePolyline(ctx, pts)
      } else {
        const hb = visibleBounds(hovered)
        if (hb) {
          const pMin = this.getPageByWorld(hb.minX, hb.minY)
          const pw = hb.width * zoom
          const ph = hb.height * zoom
          if (this.isIso25DNode(hovered)) {
            const rx = Math.max(18, pw * 0.56)
            const ry = Math.max(10, rx * 0.52)
            drawIsoFootprint(pMin.x + pw / 2, pMin.y + ph - Math.min(14, ph * 0.14), rx, ry, 'hover', -1)
          } else if (hoverHasPageLink) {
            const pad = 4
            ctx.fillStyle = isDark ? 'rgba(126, 200, 183, 0.11)' : 'rgba(44, 94, 88, 0.07)'
            ctx.strokeStyle = isDark ? 'rgba(126, 200, 183, 0.88)' : 'rgba(44, 94, 88, 0.82)'
            ctx.lineWidth = 1.65
            ctx.beginPath()
            ctx.roundRect(pMin.x - pad, pMin.y - pad, pw + pad * 2, ph + pad * 2, 6)
            ctx.fill()
            ctx.stroke()
            drawDrilldownCornerBadge(pMin.x + pw + pad * 0.5, pMin.y - pad * 0.5, true)
          } else {
            const pad = 3.5
            ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.50)' : 'rgba(71, 85, 105, 0.46)'
            ctx.lineWidth = 1.2
            ctx.beginPath()
            ctx.roundRect(pMin.x - pad, pMin.y - pad, pw + pad * 2, ph + pad * 2, 5)
            ctx.stroke()
          }
        }
      }
      ctx.restore()
    }

    // 2. 选中态克制取景反馈
    const selected = this.pointed
    const target = selected && visibleBounds(selected)
    if (!selected || !target) return

    const remaining = this.pulseUntil - performance.now()
    const pulseProgress = remaining > 0 ? Math.min(1, Math.max(0, 1 - remaining / this.pulseDuration)) : -1
    const pulseFade = pulseProgress >= 0 ? 1 - pulseProgress * pulseProgress : 0
    const primaryAccent = isDark ? '#BAE6FD' : '#334155'
    const backingColor = isDark ? 'rgba(4, 10, 20, 0.88)' : 'rgba(255, 255, 255, 0.94)'

    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (selected instanceof Line) {
      const pts = this.getLinePagePoints(selected)
      const basePx = Math.max(2, Number(selected.style.lineWidth ?? 2.6) * zoom)
      const rawStroke = typeof selected.style.strokeStyle === 'string' ? selected.style.strokeStyle : primaryAccent
      const corePx = Math.min(12, Math.max(3, basePx + 0.85))

      if (pulseFade > 0) {
        ctx.save()
        ctx.globalAlpha = 0.26 * pulseFade
        ctx.strokeStyle = primaryAccent
        ctx.lineWidth = corePx + 4 + pulseProgress * 8
        this.strokePagePolyline(ctx, pts)
        ctx.restore()
      }

      ctx.strokeStyle = backingColor
      ctx.lineWidth = corePx + 2.6
      this.strokePagePolyline(ctx, pts)

      ctx.strokeStyle = rawStroke
      ctx.lineWidth = corePx
      this.strokePagePolyline(ctx, pts)

      if (pts.length >= 2) {
        for (const endPt of [pts[0], pts[pts.length - 1]]) {
          ctx.fillStyle = isDark ? '#0B1526' : '#FFFFFF'
          ctx.strokeStyle = primaryAccent
          ctx.lineWidth = 1.65
          ctx.beginPath()
          ctx.arc(endPt.x, endPt.y, 3.2, 0, Math.PI * 2)
          ctx.fill()
          ctx.stroke()
        }
      }
      ctx.restore()
      return
    }

    const pos = this.getPageByWorld(target.minX, target.minY)
    const pw = target.width * zoom
    const ph = target.height * zoom

    if (this.isIso25DNode(selected)) {
      const rx = Math.max(20, pw * 0.58)
      const ry = Math.max(11, rx * 0.52)
      drawIsoFootprint(pos.x + pw / 2, pos.y + ph - Math.min(14, ph * 0.14), rx, ry, 'select', pulseProgress)
      ctx.restore()
      return
    }

    const pad = 4.5
    const bx = pos.x - pad
    const by = pos.y - pad
    const bw = pw + pad * 2
    const bh = ph + pad * 2
    const arm = Math.min(10, Math.max(4.5, Math.min(bw, bh) * 0.26))

    ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.22)' : 'rgba(51, 65, 85, 0.20)'
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.strokeRect(bx, by, bw, bh)

    ctx.setLineDash([])
    ctx.strokeStyle = backingColor
    ctx.lineWidth = 3
    drawCornerBrackets(bx, by, bw, bh, arm)

    ctx.strokeStyle = primaryAccent
    ctx.lineWidth = 1.7
    drawCornerBrackets(bx, by, bw, bh, arm)

    if (pulseFade > 0) {
      const exp = 4 + pulseProgress * 10
      ctx.globalAlpha = 0.36 * pulseFade
      ctx.strokeStyle = primaryAccent
      ctx.lineWidth = 1.35
      drawCornerBrackets(bx - exp, by - exp, bw + exp * 2, bh + exp * 2, arm + 2)
    }
    ctx.restore()
  }

  /**
   * 2.5D 赛博全息沙盘单次合批 GPU 光效渲染（零 ctx.shadowBlur、基于 'lighter' 加色混合，整帧开销 < 1.2ms）：
   * 1. 沿海与陆上风电场实时旋转三叶发光风轮；
   * 2. 特高压 / 直流 / 跨江高空光弧飞线的全息垂直激光垂幕、等离子外辉光与双向流光彗星尾迹；
   * 3. 29 座燃机、5 座换流站及主力枢纽的透视地面旋转雷达环、随实时 MW 出力升降的全息立式能量光柱与悬浮晶钻。
   */
  private paintGrid25DTechOverlay(ctx: CanvasRenderingContext2D) {
    const vfx = this.vfx25d
    if (!vfx) return
    const zoom = this.camera.zoom
    const camX = this.camera.position.x
    const camY = this.camera.position.y
    const { viewportWidth, viewportHeight } = this.viewPort
    const sec = this.elapsed / 1000
    const isDark = this.gridThemeMode === 'dark'
    const focus = this.focusEntities
    const hoverEid = this.hoveredEntityId
    const selectedEid = this.pointed ? this.targets.selection(this.pointed)?.entityId ?? '' : ''

    // 1. 沿海与陆上风电集群动态旋转发光三叶风轮
    const renewLayer = this.getObjectById('layer-renewables')
    if (!renewLayer || renewLayer.visible) {
      ctx.save()
      ctx.lineCap = 'round'
      for (const w of vfx.windRotors) {
        const sx = w.hubX * zoom - camX
        const sy = w.hubY * zoom - camY
        if (sx < -40 || sy < -40 || sx > viewportWidth + 40 || sy > viewportHeight + 40) continue
        const focused = !focus || focus.has(w.entityId) || w.entityId === hoverEid
        const alpha = focused ? (isDark ? 0.92 : 0.85) : 0.16
        const r = Math.max(3.2, w.bladeWorld * zoom)
        const baseAngle = w.phaseOffset + sec * (w.offshore ? 2.5 : 2.0)

        ctx.strokeStyle = w.offshore
          ? `rgba(${isDark ? '94, 234, 212' : '13, 148, 136'}, ${alpha})`
          : `rgba(${isDark ? '125, 211, 252' : '2, 132, 199'}, ${alpha})`
        ctx.lineWidth = Math.max(1.2, Math.min(2.6, r * 0.16))
        ctx.beginPath()
        for (let b = 0; b < 3; b++) {
          const a = baseAngle + (b * Math.PI * 2) / 3
          ctx.moveTo(sx, sy)
          ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r * 0.9)
        }
        ctx.stroke()
      }
      ctx.restore()
    }

    // 2. 高空 3D 光弧飞线：全息垂直激光垂幕 + 加色霓虹辉光 + 双向高速流光彗星
    const uhvLayer = this.getObjectById('layer-uhv-river-lines')
    if (!uhvLayer || uhvLayer.visible) {
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      for (const f of vfx.flylines) {
        const n = f.elevatedPts.length
        if (n < 2) continue
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        const eScreen: Array<[number, number]> = new Array(n)
        const gScreen: Array<[number, number]> = new Array(n)
        for (let i = 0; i < n; i++) {
          const ex = f.elevatedPts[i][0] * zoom - camX
          const ey = f.elevatedPts[i][1] * zoom - camY
          const gx = f.groundPts[i][0] * zoom - camX
          const gy = f.groundPts[i][1] * zoom - camY
          eScreen[i] = [ex, ey]
          gScreen[i] = [gx, gy]
          if (ex < minX) minX = ex
          if (gx < minX) minX = gx
          if (ex > maxX) maxX = ex
          if (gx > maxX) maxX = gx
          if (ey < minY) minY = ey
          if (gy < minY) minY = gy
          if (ey > maxY) maxY = ey
          if (gy > maxY) maxY = gy
        }
        if (maxX < -30 || maxY < -30 || minX > viewportWidth + 30 || minY > viewportHeight + 30) continue

        const isFocused = !focus || focus.has(f.entityId) || f.entityId === hoverEid
        const dim = isFocused ? 1 : 0.14

        // 2a. 半透明全息光幕带（连接高空拱弧与沙盘地面轨迹，直接锚定空间高度感）
        if (maxY - minY > 7 && typeof ctx.createLinearGradient === 'function') {
          const grad = ctx.createLinearGradient(0, minY, 0, maxY)
          grad.addColorStop(0, `rgba(${f.glowRgb}, ${(isDark ? 0.2 : 0.13) * dim})`)
          grad.addColorStop(0.75, `rgba(${f.glowRgb}, ${(isDark ? 0.05 : 0.03) * dim})`)
          grad.addColorStop(1, `rgba(${f.glowRgb}, 0.01)`)
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.moveTo(eScreen[0][0], eScreen[0][1])
          for (let i = 1; i < n; i++) ctx.lineTo(eScreen[i][0], eScreen[i][1])
          for (let i = n - 1; i >= 0; i--) ctx.lineTo(gScreen[i][0], gScreen[i][1])
          ctx.closePath()
          ctx.fill()

          // 垂直全息激光扫描肋线 + 甲板落点微光斑
          const step = Math.max(1, Math.floor(n / 8))
          ctx.strokeStyle = `rgba(${f.glowRgb}, ${(isDark ? 0.32 : 0.2) * dim})`
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let i = step; i < n - 1; i += step) {
            ctx.moveTo(eScreen[i][0], eScreen[i][1])
            ctx.lineTo(gScreen[i][0], gScreen[i][1])
          }
          ctx.stroke()

          if (isFocused) {
            ctx.fillStyle = `rgba(${f.glowRgb}, ${isDark ? 0.52 : 0.35})`
            for (let i = step; i < n - 1; i += step) {
              ctx.beginPath()
              ctx.arc(gScreen[i][0], gScreen[i][1], 1.7, 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }

        // 2b. 加色混合霓虹等离子外光晕 + 高速流光能量彗星（无高斯模糊开销）
        ctx.save()
        if (isDark) ctx.globalCompositeOperation = 'lighter'
        const baseW = Math.max(1.8, f.widthWorld * zoom)
        ctx.strokeStyle = `rgba(${f.glowRgb}, ${(isDark ? 0.34 : 0.2) * dim})`
        ctx.lineWidth = baseW * 2.25
        ctx.beginPath()
        ctx.moveTo(eScreen[0][0], eScreen[0][1])
        for (let i = 1; i < n; i++) ctx.lineTo(eScreen[i][0], eScreen[i][1])
        ctx.stroke()

        // 细白炽内芯线提亮
        ctx.strokeStyle = `rgba(255, 255, 255, ${(isDark ? 0.45 : 0.35) * dim})`
        ctx.lineWidth = Math.max(1, baseW * 0.34)
        ctx.stroke()

        // 流光彗星：严格按当前工况潮流正负号定向疾驰，无潮流线路绝不伪造流动
        const sampleVal = this.latestSamples[f.pointId]?.value
        const mw = typeof sampleVal === 'number' ? sampleVal : f.hasTide ? 1 : 0
        if (f.hasTide && Math.abs(mw) > 0.05 && isFocused) {
          const dir = mw < 0 ? -1 : 1
          const segLen: number[] = new Array(n - 1)
          let totalPx = 0
          for (let i = 0; i < n - 1; i++) {
            const d = Math.hypot(eScreen[i + 1][0] - eScreen[i][0], eScreen[i + 1][1] - eScreen[i][1])
            segLen[i] = d
            totalPx += d
          }
          if (totalPx > 26) {
            const cometCount = totalPx > 180 ? 3 : 2
            const tailPx = Math.min(48, Math.max(18, totalPx * 0.16))
            const pointAtDist = (dist: number): [number, number] => {
              const clamped = Math.max(0, Math.min(totalPx, dist))
              let acc = 0
              for (let i = 0; i < n - 1; i++) {
                const L = segLen[i]
                if (acc + L >= clamped || i === n - 2) {
                  const t = L > 0.01 ? (clamped - acc) / L : 0
                  return [
                    eScreen[i][0] + (eScreen[i + 1][0] - eScreen[i][0]) * t,
                    eScreen[i][1] + (eScreen[i + 1][1] - eScreen[i][1]) * t
                  ]
                }
                acc += L
              }
              return eScreen[n - 1]
            }

            for (let c = 0; c < cometCount; c++) {
              const rawPhase = (sec * f.speed * 0.36 + c / cometCount) % 1
              const u = dir > 0 ? rawPhase : 1 - rawPhase
              const headDist = u * totalPx
              const tailDist = headDist - dir * tailPx
              const midDist = headDist - dir * tailPx * 0.45
              const pTail = pointAtDist(tailDist)
              const pMid = pointAtDist(midDist)
              const pHead = pointAtDist(headDist)

              ctx.strokeStyle = `rgba(${f.glowRgb}, ${isDark ? 0.55 : 0.45})`
              ctx.lineWidth = Math.max(2.2, baseW * 1.15)
              ctx.beginPath()
              ctx.moveTo(pTail[0], pTail[1])
              ctx.lineTo(pMid[0], pMid[1])
              ctx.lineTo(pHead[0], pHead[1])
              ctx.stroke()

              ctx.strokeStyle = '#FFFFFF'
              ctx.lineWidth = Math.max(1.5, baseW * 0.65)
              ctx.beginPath()
              ctx.moveTo(pMid[0], pMid[1])
              ctx.lineTo(pHead[0], pHead[1])
              ctx.stroke()

              ctx.fillStyle = `rgba(${f.glowRgb}, 0.55)`
              ctx.beginPath()
              ctx.arc(pHead[0], pHead[1], Math.max(4, baseW * 1.3), 0, Math.PI * 2)
              ctx.fill()

              ctx.fillStyle = '#FFFFFF'
              ctx.beginPath()
              ctx.arc(pHead[0], pHead[1], Math.max(2, baseW * 0.58), 0, Math.PI * 2)
              ctx.fill()
            }
          }
        }
        ctx.restore()
      }
      ctx.restore()
    }

    // 3. 29 座燃机、5 座换流站与核心电源：地面透视旋转雷达光环 + 随实时 MW 升降的立式全息能量光柱
    const gasLayer = this.getObjectById('layer-gas-main-plants')
    const convLayer = this.getObjectById('layer-converters-portals')
    const subLayer = this.getObjectById('layer-substations')

    ctx.save()
    for (const b of vfx.beacons) {
      if (b.kind === 'converter' && convLayer && !convLayer.visible) continue
      if ((b.kind === 'gas' || b.kind === 'plant' || b.kind === 'storage') && gasLayer && !gasLayer.visible) continue
      if (b.kind === 'uhv' && subLayer && !subLayer.visible) continue

      const sx = b.gx * zoom - camX
      const sy = b.gy * zoom - camY
      if (sx < -80 || sy < -60 || sx > viewportWidth + 80 || sy > viewportHeight + 220) continue

      const isSelected = b.entityId === selectedEid
      const isFocused = !focus || focus.has(b.entityId) || b.entityId === hoverEid
      const dim = isFocused ? 1 : 0.13

      const rawVal = this.latestSamples[b.pointId]?.value
      const absMw = typeof rawVal === 'number' ? Math.abs(rawVal) : b.refMw * 0.62
      const ratio = Math.min(1.12, Math.max(0.22, Math.sqrt(absMw / Math.max(1, b.refMw))))
      const breathe = 1 + Math.sin(sec * 2.3 + b.gx * 0.013) * 0.045
      const pillarH = Math.max(
        b.kind === 'converter' || b.kind === 'gas' ? 18 : 11,
        (b.minPillarWorld + (b.maxPillarWorld - b.minPillarWorld) * ratio) * zoom * breathe
      )
      const rx = Math.max(b.kind === 'converter' ? 11 : b.kind === 'gas' ? 9 : 6.5, b.baseRadius * zoom)

      ctx.save()
      if (isDark) ctx.globalCompositeOperation = 'lighter'

      // 3a. 地面 2.5D 透视旋转全息雷达环（换流站与燃机双环反向旋转）
      if (b.kind === 'converter' || b.kind === 'gas' || b.kind === 'uhv' || zoom >= 0.3) {
        ctx.save()
        ctx.translate(sx, sy)
        ctx.scale(1, 0.44)
        const spin = sec * (b.kind === 'converter' ? -0.95 : 0.7) + (b.gx % 6.28)
        ctx.rotate(spin)
        ctx.strokeStyle = `rgba(${b.glowRgb}, ${(isDark ? 0.58 : 0.42) * dim})`
        ctx.lineWidth = isSelected ? 2 : 1.35
        ctx.setLineDash([Math.max(4, rx * 0.48), Math.max(3, rx * 0.32)])
        ctx.beginPath()
        ctx.arc(0, 0, rx * 1.18, 0, Math.PI * 2)
        ctx.stroke()

        if (b.kind === 'converter' || b.kind === 'gas') {
          ctx.rotate(-spin * 1.8)
          ctx.setLineDash([Math.max(3, rx * 0.26), Math.max(4, rx * 0.38)])
          ctx.strokeStyle = `rgba(${b.glowRgb}, ${(isDark ? 0.34 : 0.25) * dim})`
          ctx.lineWidth = 1.1
          ctx.beginPath()
          ctx.arc(0, 0, rx * 1.52, 0, Math.PI * 2)
          ctx.stroke()
        }
        ctx.restore()
      }

      // 3b. 垂直全息能量光柱（随六工况实时 MW 动态伸缩高度）
      const colW = Math.max(
        b.kind === 'converter' ? 6.5 : b.kind === 'gas' ? 5.2 : 3.6,
        (b.kind === 'converter' ? 22 : b.kind === 'gas' ? 17 : 11) * zoom
      )
      const baseLiftY = sy - Math.max(4, 14 * zoom)
      const topY = baseLiftY - pillarH

      if (typeof ctx.createLinearGradient === 'function') {
        const beamGrad = ctx.createLinearGradient(sx, baseLiftY, sx, topY)
        beamGrad.addColorStop(0, `rgba(${b.glowRgb}, ${(isDark ? 0.72 : 0.5) * dim})`)
        beamGrad.addColorStop(0.38, `rgba(${b.glowRgb}, ${(isDark ? 0.34 : 0.24) * dim})`)
        beamGrad.addColorStop(0.84, `rgba(${b.glowRgb}, ${(isDark ? 0.11 : 0.08) * dim})`)
        beamGrad.addColorStop(1, `rgba(${b.glowRgb}, 0)`)

        ctx.fillStyle = beamGrad
        ctx.beginPath()
        ctx.moveTo(sx - colW * 0.5, baseLiftY)
        ctx.lineTo(sx - colW * 0.28, topY)
        ctx.lineTo(sx + colW * 0.28, topY)
        ctx.lineTo(sx + colW * 0.5, baseLiftY)
        ctx.closePath()
        ctx.fill()

        // 光柱中心高能激光脊线
        const spineGrad = ctx.createLinearGradient(sx, baseLiftY, sx, topY)
        spineGrad.addColorStop(0, `rgba(255, 255, 255, ${(isDark ? 0.92 : 0.78) * dim})`)
        spineGrad.addColorStop(0.7, `rgba(${b.glowRgb}, ${(isDark ? 0.55 : 0.42) * dim})`)
        spineGrad.addColorStop(1, `rgba(${b.glowRgb}, 0)`)
        ctx.strokeStyle = spineGrad
        ctx.lineWidth = Math.max(1.2, colW * 0.18)
        ctx.beginPath()
        ctx.moveTo(sx, baseLiftY)
        ctx.lineTo(sx, topY + 3)
        ctx.stroke()
      }

      // 3c. 光柱顶端悬浮菱形能量晶核
      if (isFocused && (b.kind === 'converter' || b.kind === 'gas' || b.kind === 'uhv')) {
        const dSize = Math.max(2.6, Math.min(5.4, colW * 0.38))
        const cy = topY + 2
        ctx.fillStyle = '#FFFFFF'
        ctx.strokeStyle = `rgba(${b.glowRgb}, 0.9)`
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.moveTo(sx, cy - dSize * 1.25)
        ctx.lineTo(sx + dSize, cy)
        ctx.lineTo(sx, cy + dSize * 1.25)
        ctx.lineTo(sx - dSize, cy)
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      }

      ctx.restore()

      // 3d. 核心换流站与聚焦燃机光柱顶端实时功率微铭牌
      if (
        isFocused &&
        typeof rawVal === 'number' &&
        (b.kind === 'converter' || (b.kind === 'gas' && (zoom >= 0.34 || Boolean(focus && focus.size <= 32))))
      ) {
        const mwText = `${Math.round(Math.abs(rawVal))} MW`
        ctx.save()
        ctx.font = '700 10px "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'bottom'
        const tw = ctx.measureText(mwText).width
        const bx = sx - tw / 2 - 5
        const by = topY - 17
        ctx.fillStyle = isDark ? 'rgba(6, 15, 30, 0.86)' : 'rgba(15, 23, 42, 0.84)'
        ctx.strokeStyle = `rgba(${b.glowRgb}, 0.72)`
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(bx, by, tw + 10, 15, 4)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = b.coreHex
        ctx.fillText(mwText, sx, by + 12.5)
        ctx.restore()
      }
    }
    ctx.restore()
  }

  destroy() {
    this.destroyedBoard = true
    this.playing = false
    this.stopFly()
    this.stopPulse()
    this.cancelHoverFrame()
    if (this.svgBitmapIdleTimer !== undefined) {
      clearTimeout(this.svgBitmapIdleTimer)
      this.svgBitmapIdleTimer = undefined
    }
    this.pendingSvgBitmapTasks.clear()
    this.themedSvgScheduler?.dispose()
    this.themedSvgScheduler = undefined
    this.passthroughSvgCtx = undefined
    this.pauseAnimationTick()
    for (const bmp of this.svgBitmaps.values()) {
      bmp.width = 0
      bmp.height = 0
    }
    this.svgBitmaps.clear()
    this.resizeBoard.disconnect()
    this.container.removeEventListener('wheel', this.onWheel)
    this.container.removeEventListener('pointerdown', this.onDown)
    this.container.removeEventListener('pointermove', this.onMove)
    this.container.removeEventListener('pointerup', this.onUp)
    this.container.removeEventListener('dblclick', this.onDblClick)
    this.container.removeEventListener('pointerleave', this.onLeave)
    this.container.removeEventListener('pointercancel', this.onCancel)
    this.container.removeEventListener('lostpointercapture', this.onLostCapture)
    this.container.removeEventListener('gesturestart', this.onGesture)
    this.container.removeEventListener('gesturechange', this.onGesture)
    window.removeEventListener('blur', this.cancelPan)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    this.cancelPan()
    this.controls.removeAllListeners()
    this.pointed = undefined
    this.hoveredNode = undefined
    this.hoveredNode = undefined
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
