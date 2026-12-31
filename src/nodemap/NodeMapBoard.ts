import { Object2D, OrbitControler, OrbitEvent, Scene, Vector2 } from '@/dxCanvas'
import { computeVisibleLabelIds } from './lod'
import { GridSpatialIndex, type VisibilityFilter } from './spatialIndex'
import { externalCapsuleSize, NODE_MAP_THEMES, nodeVisualRadius, type ThemePalette } from './theme'
import type {
  EdgeCategory,
  GridDataset,
  GridEdgeRecord,
  GridNodeRecord,
  HitCandidate,
  MapSelection,
  NodeCategory,
  NodeMapTheme,
  TideRegimeKey
} from './types'

export type HoverSnapshot = {
  candidate: HitCandidate
  clientX: number
  clientY: number
}

type PathBatch = {
  all: Path2D
  dashed?: Path2D
  corridorLabels: Array<{ text: string; x: number; y: number; vertical: boolean }>
}

type FlyTween = {
  startZoom: number
  targetZoom: number
  startPosX: number
  startPosY: number
  targetPosX: number
  targetPosY: number
  startTime: number
  durationMs: number
}

const ALL_NODE_CATEGORIES: readonly NodeCategory[] = [
  'gasTurbine',
  'powerPlant',
  'converterStation',
  'storageStation',
  'substation',
  'switchStation',
  'offshoreWind',
  'onshoreWind',
  'solarStation',
  'externalNode',
  'linkPoint'
]

const EDGE_DRAW_ORDER: readonly EdgeCategory[] = [
  'sub220',
  'main500',
  'uhv1000',
  'keyChannel1014',
  'riverRed1012',
  'riverPurple1013',
  'hvdc1011'
]

const MAX_PARTICLES_PER_FRAME = 2800
const PARTICLE_FRAME_INTERVAL_MS = 32
const MOBILE_MOTION_MAX_DPR = 1.5

function isMobileCoarseViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    return true
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768
}

/** 节点地图双画布单层总物理像素面积预算（8.3M ≈ 4K@1x）：390×804 手机跑满原生 DPR=3.0，4K 大屏安全封顶 <= 1.5 */
export const NODEMAP_PIXEL_BUDGET = 8_300_000

export function computeNodeMapDpr(
  rawDpr: number,
  width: number,
  height: number,
  pixelBudget = NODEMAP_PIXEL_BUDGET
): number {
  const safeRaw = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1
  const safeW = Number.isFinite(width) && width > 0 ? width : 0
  const safeH = Number.isFinite(height) && height > 0 ? height : 0
  return Math.min(safeRaw, Math.sqrt(pixelBudget / Math.max(1, safeW * safeH)))
}

function readRawDeviceDpr(fallback: number): number {
  const winDpr = typeof window !== 'undefined' ? Number(window.devicePixelRatio) : NaN
  if (Number.isFinite(winDpr) && winDpr > 0) return winDpr
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 1
}

function splitPointsByArcRatio(points: [number, number][], ratio: number, tail: boolean): [number, number][] {
  if (points.length < 2) return points
  const lens: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const d = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
    lens.push(d)
    total += d
  }
  if (total <= 1e-3) return points
  const splitAt = total * ratio
  let acc = 0
  for (let i = 0; i < lens.length; i++) {
    if (acc + lens[i] >= splitAt) {
      const t = lens[i] > 0 ? (splitAt - acc) / lens[i] : 0
      const sx = points[i][0] + (points[i + 1][0] - points[i][0]) * t
      const sy = points[i][1] + (points[i + 1][1] - points[i][1]) * t
      const mid: [number, number] = [sx, sy]
      return tail ? [mid, ...points.slice(i + 1)] : [...points.slice(0, i + 1), mid]
    }
    acc += lens[i]
  }
  return points
}

function appendPolylineToPath(path: Path2D, points: [number, number][], nx = 0, ny = 0, offset = 0) {
  if (points.length < 2) return
  path.moveTo(points[0][0] + nx * offset, points[0][1] + ny * offset)
  for (let i = 1; i < points.length; i++) {
    path.lineTo(points[i][0] + nx * offset, points[i][1] + ny * offset)
  }
}

/** 在预计算的折线分段弧长表上按给定弧长二分查找世界坐标与切线方向 */
export function sampleEdgeAtDistance(
  edge: GridEdgeRecord,
  dist: number
): { x: number; y: number; dx: number; dy: number } | null {
  const segs = edge.segments
  if (!segs.length || edge.totalLength <= 0) return null
  const clamped = Math.max(0, Math.min(edge.totalLength, dist))
  let lo = 0
  let hi = segs.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (segs[mid].cumulativeStart <= clamped) lo = mid
    else hi = mid - 1
  }
  const seg = segs[lo]
  const local = Math.max(0, Math.min(seg.length, clamped - seg.cumulativeStart))
  return {
    x: seg.x0 + seg.dx * local,
    y: seg.y0 + seg.dy * local,
    dx: seg.dx,
    dy: seg.dy
  }
}

/** 承载底图合批矢量渲染的单一 dxCanvas Object2D 图层，挂在 Scene 下复用 Camera 变换 */
class GridBaseLayer extends Object2D {
  name = '电网底图合批图层'
  constructor(private readonly paintCallback: (ctx: CanvasRenderingContext2D) => void) {
    super()
    this.hitBounds = false
    this.hittable = false
    this.editable = false
    this.enableBoundsBoxOptimize = false
  }
  drawShape(ctx: CanvasRenderingContext2D) {
    this.paintCallback(ctx)
  }
}

export type NodeMapBoardCallbacks = {
  onSelect: (selection: MapSelection | null) => void
  onHover: (hover: HoverSnapshot | null) => void
  onZoomChange: (zoom: number) => void
}

/**
 * 基于 dxCanvas (Scene + Camera + OrbitControler) 构建的高帧率双层电网节点地图画布控制器：
 * 1. 底图 Canvas（Scene._canvas）：缓存世界坐标 Path2D 合批绘制 1,611 条线路 + 矢量厂站符号 + O(N) 防重叠标签，仅在相机/交互状态变更时重绘；
 * 2. 动效叠加 Canvas（motionCanvas）：独立承载六工况真实 tide 潮流粒子/方向箭头与选中脉冲光环，相机静止时底图零开销。
 */
export class NodeMapBoard extends Scene {
  private readonly controls: OrbitControler
  private readonly motionCanvas = document.createElement('canvas')
  private readonly motionCtx: CanvasRenderingContext2D
  private motionDpr = 1
  private dataset: GridDataset
  private spatial: GridSpatialIndex
  private batches = new Map<EdgeCategory, PathBatch>()

  private theme: NodeMapTheme = 'light'
  private regime: TideRegimeKey = 'sp'
  private motionEnabled: boolean
  private showAll220Flow = false
  private rightInsetPx = 0

  private enabledNodes = new Set<NodeCategory>(ALL_NODE_CATEGORIES)
  private enabledEdges = new Set<EdgeCategory>(EDGE_DRAW_ORDER)

  private selection: MapSelection | null = null
  private hovered: HitCandidate | null = null
  private focusNodeIds = new Set<string>()
  private focusEdgeIds = new Set<string>()
  private batchNodeIds = new Set<string>()
  private batchEdgeIds = new Set<string>()
  private prevShownLabels = new Set<string>()

  private lastClickSpot?: { x: number; y: number; index: number; candidateKey: string }
  private pointers = new Map<number, PointerEvent>()
  private pinch?: { anchor: Vector2; distance: number; zoom: number }
  private dragging = false
  private downClient = { x: 0, y: 0 }

  private flyTween: FlyTween | null = null
  private rafId: number | null = null
  private tickTimer: ReturnType<typeof setTimeout> | null = null
  private lastMotionDrawTime = -Infinity
  private elapsedSec = 0
  private lastTickTime: number | null = null
  private cleanedUp = false

  constructor(
    container: HTMLDivElement,
    initialDataset: GridDataset,
    private readonly callbacks: NodeMapBoardCallbacks
  ) {
    super({ container })
    this.setViewPort(container.clientWidth || 800, container.clientHeight || 600)

    this.motionCanvas.style.position = 'absolute'
    this.motionCanvas.style.left = '0px'
    this.motionCanvas.style.top = '0px'
    this.motionCanvas.style.pointerEvents = 'none'
    this.motionCanvas.setAttribute('aria-hidden', 'true')
    container.appendChild(this.motionCanvas)
    this.motionCtx = this.motionCanvas.getContext('2d') as CanvasRenderingContext2D
    this.syncMotionCanvasSize()

    this.motionEnabled = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    this.dataset = initialDataset
    this.spatial = new GridSpatialIndex(initialDataset)
    this.rebuildPathBatches()

    this.controls = new OrbitControler(this, { minZoom: 0.1, maxZoom: 3.2, zoomSpeed: 2.8 })
    this.controls.addEventListener(OrbitEvent.CHANGE, () => {
      this.clampCamera()
      this.callbacks.onZoomChange(this.camera.zoom)
      this.render()
      this.drawMotionFrame()
    })

    this.add(new GridBaseLayer(ctx => this.paintBaseScene(ctx)))

    container.addEventListener('wheel', this.onWheel, { passive: false })
    container.addEventListener('pointerdown', this.onPointerDown)
    container.addEventListener('pointermove', this.onPointerMove)
    container.addEventListener('pointerup', this.onPointerUp)
    container.addEventListener('pointerleave', this.onPointerLeave)
    container.addEventListener('pointercancel', this.onPointerCancel)
    container.addEventListener('lostpointercapture', this.onLostPointerCapture)
    container.addEventListener('gesturestart', this.onGesture, { passive: false })
    container.addEventListener('gesturechange', this.onGesture, { passive: false })
    container.addEventListener('dblclick', this.onDoubleClick)
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    window.addEventListener('blur', this.resetPointerGesture)

    this.fitAll(false)
    this.ensureLoopState()
  }

  override setViewPort(width = 300, height = 150) {
    this.dpr = computeNodeMapDpr(readRawDeviceDpr(this.dpr), width, height)
    super.setViewPort(width, height)
    if (this.motionCanvas) this.syncMotionCanvasSize()
    if (this.controls && this.dataset) {
      this.syncCameraLimits()
      this.clampCamera()
    }
  }

  private getPaddedBounds() {
    const b = this.dataset.bounds
    const padX = b.width * 0.055
    const padY = b.height * 0.055
    return {
      minX: b.minX - padX,
      minY: b.minY - padY,
      maxX: b.maxX + padX,
      maxY: b.maxY + padY
    }
  }

  private syncCameraLimits() {
    const { viewportWidth, viewportHeight } = this.viewPort
    if (viewportWidth <= 20 || viewportHeight <= 20) return
    const usableW = Math.max(200, viewportWidth - this.rightInsetPx)
    const b = this.getPaddedBounds()
    const fitZoom = Math.min(
      Math.max(60, usableW - 48) / Math.max(100, b.maxX - b.minX),
      Math.max(60, viewportHeight - 48) / Math.max(100, b.maxY - b.minY)
    )
    this.controls.minZoom = Math.max(0.02, Math.min(0.05, Number((fitZoom * 0.65).toFixed(3))))
    this.controls.maxZoom = 3.2
    if (this.camera.zoom < this.controls.minZoom) this.camera.zoom = this.controls.minZoom
    else if (this.camera.zoom > this.controls.maxZoom) this.camera.zoom = this.controls.maxZoom
  }

  private clampCameraPos(zoom: number, rawX: number, rawY: number): { x: number; y: number } {
    const { viewportWidth, viewportHeight } = this.viewPort
    if (viewportWidth <= 20 || viewportHeight <= 20) return { x: rawX, y: rawY }
    const usableW = Math.max(200, viewportWidth - this.rightInsetPx)
    const b = this.getPaddedBounds()
    const scaledW = (b.maxX - b.minX) * zoom
    const scaledH = (b.maxY - b.minY) * zoom
    const keepX = Math.min(scaledW * 0.86, usableW * 0.48)
    const keepY = Math.min(scaledH * 0.86, viewportHeight * 0.48)

    const minCamX = b.minX * zoom - (usableW - keepX)
    const maxCamX = b.maxX * zoom - keepX
    const minCamY = b.minY * zoom - (viewportHeight - keepY)
    const maxCamY = b.maxY * zoom - keepY

    const x = minCamX <= maxCamX ? Math.max(minCamX, Math.min(maxCamX, rawX)) : (minCamX + maxCamX) / 2
    const y = minCamY <= maxCamY ? Math.max(minCamY, Math.min(maxCamY, rawY)) : (minCamY + maxCamY) / 2
    return { x, y }
  }

  private clampCamera() {
    const clampedZoom = Math.max(this.controls.minZoom, Math.min(this.controls.maxZoom, this.camera.zoom))
    if (clampedZoom !== this.camera.zoom) this.camera.zoom = clampedZoom
    const rawX = this.camera.position.x
    const rawY = this.camera.position.y
    const { x, y } = this.clampCameraPos(this.camera.zoom, rawX, rawY)
    if (x !== rawX || y !== rawY) {
      this.camera.position.set(x, y)
      if (this.controls.panning) {
        this.controls.stage.cameraPosition.x += x - rawX
        this.controls.stage.cameraPosition.y += y - rawY
      }
    }
  }

  private syncMotionCanvasSize() {
    const { viewportWidth, viewportHeight } = this.viewPort
    const targetDpr = isMobileCoarseViewport() ? Math.min(this.dpr, MOBILE_MOTION_MAX_DPR) : this.dpr
    this.motionDpr = targetDpr > 0 ? targetDpr : 1
    const mw = Math.max(1, Math.trunc(viewportWidth * this.motionDpr))
    const mh = Math.max(1, Math.trunc(viewportHeight * this.motionDpr))
    this.motionCanvas.style.width = viewportWidth + 'px'
    this.motionCanvas.style.height = viewportHeight + 'px'
    if (this.motionCanvas.width !== mw) this.motionCanvas.width = mw
    if (this.motionCanvas.height !== mh) this.motionCanvas.height = mh
  }

  getDataset(): GridDataset {
    return this.dataset
  }

  setDataset(nextDataset: GridDataset) {
    this.dataset = nextDataset
    this.spatial = new GridSpatialIndex(nextDataset)
    this.selection = null
    this.hovered = null
    this.focusNodeIds.clear()
    this.focusEdgeIds.clear()
    this.batchNodeIds.clear()
    this.batchEdgeIds.clear()
    this.prevShownLabels.clear()
    this.rebuildPathBatches()
    this.callbacks.onSelect(null)
    this.callbacks.onHover(null)
    this.fitAll(false)
    this.ensureLoopState()
  }

  setTheme(theme: NodeMapTheme) {
    if (this.theme === theme) return
    this.theme = theme
    this.render()
    this.drawMotionFrame()
  }

  setRegime(regime: TideRegimeKey) {
    if (this.regime === regime) return
    this.regime = regime
    this.render()
    this.drawMotionFrame()
    this.ensureLoopState()
  }

  setMotionEnabled(enabled: boolean) {
    if (this.motionEnabled === enabled) return
    this.motionEnabled = enabled
    this.lastTickTime = null
    this.drawMotionFrame()
    this.ensureLoopState()
  }

  setShowAll220Flow(show: boolean) {
    if (this.showAll220Flow === show) return
    this.showAll220Flow = show
    this.drawMotionFrame()
    this.ensureLoopState()
  }

  setRightInset(px: number) {
    this.rightInsetPx = Math.max(0, px)
  }

  setCategoryVisibility(nodes: ReadonlySet<NodeCategory>, edges: ReadonlySet<EdgeCategory>) {
    this.enabledNodes = new Set(nodes)
    this.enabledEdges = new Set(edges)
    this.rebuildPathBatches()
    this.render()
    this.drawMotionFrame()
  }

  private readonly visibilityFilter: VisibilityFilter = {
    isNodeVisible: (node: GridNodeRecord) => {
      if (node.virtual) return false
      if (this.focusNodeIds.has(node.id) || this.batchNodeIds.has(node.id)) return true
      return this.enabledNodes.has(node.category)
    },
    isEdgeVisible: (edge: GridEdgeRecord) => {
      if (this.focusEdgeIds.has(edge.id) || this.batchEdgeIds.has(edge.id)) return true
      return this.enabledEdges.has(edge.category)
    }
  }

  /** 供自动化测试或外部直接调用的确定性屏幕/世界坐标拾取接口（命中厂站节点时自动过滤汇交于该站中心的进出线端点，仅保留真正共址的厂站候选） */
  hitTestWorld(worldX: number, worldY: number): HitCandidate[] {
    const raw = this.spatial.queryPoint(worldX, worldY, this.camera.zoom, this.visibilityFilter)
    if (raw.some(h => h.kind === 'node' && h.distancePx <= 8)) {
      return raw.filter(h => h.kind === 'node')
    }
    return raw.slice(0, 1)
  }

  /** 返回当前工况下处于活跃流动状态的粒子线路快照（供 UI 统计与零信任自动化测试核验） */
  getActiveFlowEdges(): Array<{ edgeId: string; mw: number; direction: 1 | -1; speed: number }> {
    const result: Array<{ edgeId: string; mw: number; direction: 1 | -1; speed: number }> = []
    for (const edge of this.dataset.edges) {
      if (!this.shouldAnimateEdge(edge)) continue
      const mw = edge.tide[this.regime]
      if (mw === null || mw === 0) continue
      result.push({
        edgeId: edge.id,
        mw,
        direction: mw > 0 ? 1 : -1,
        speed: this.computeFlowSpeed(mw)
      })
    }
    return result
  }

  setBatchHighlight(refs: ReadonlyArray<{ kind: 'node' | 'edge'; id: string }>) {
    this.batchNodeIds.clear()
    this.batchEdgeIds.clear()
    for (const ref of refs) {
      if (ref.kind === 'node') this.batchNodeIds.add(ref.id)
      else this.batchEdgeIds.add(ref.id)
    }
    this.render()
    this.drawMotionFrame()
    this.ensureLoopState()
  }

  clearSelection() {
    if (!this.selection && !this.batchNodeIds.size && !this.batchEdgeIds.size) return
    this.selection = null
    this.focusNodeIds.clear()
    this.focusEdgeIds.clear()
    this.batchNodeIds.clear()
    this.batchEdgeIds.clear()
    this.callbacks.onSelect(null)
    this.render()
    this.drawMotionFrame()
    this.ensureLoopState()
  }

  selectItem(selection: MapSelection | null, fly = false) {
    if (!selection) {
      this.clearSelection()
      return
    }
    // 若通过搜索选中了当前被图层开关隐藏的类别，自动临时豁免显示（focusNodeIds/focusEdgeIds 在 visibilityFilter 中天然豁免）
    this.selection = selection
    this.batchNodeIds.clear()
    this.batchEdgeIds.clear()
    this.recomputeFocusTopology()
    this.callbacks.onSelect(selection)
    if (fly) {
      if (selection.kind === 'node') this.flyToNode(selection.id)
      else this.flyToEdge(selection.id)
    } else {
      this.render()
      this.drawMotionFrame()
    }
    this.ensureLoopState()
  }

  private recomputeFocusTopology() {
    this.focusNodeIds.clear()
    this.focusEdgeIds.clear()
    if (!this.selection) return
    if (this.selection.kind === 'node') {
      const node = this.dataset.nodeById.get(this.selection.id)
      if (!node) return
      this.focusNodeIds.add(node.id)
      for (const nid of node.neighborNodeIds) this.focusNodeIds.add(nid)
      for (const eid of node.connectedEdgeIds) this.focusEdgeIds.add(eid)
    } else {
      const edge = this.dataset.edgeById.get(this.selection.id)
      if (!edge) return
      for (const gid of edge.logicalGroupEdgeIds) this.focusEdgeIds.add(gid)
      for (const nid of edge.resolvedStartNodeIds) this.focusNodeIds.add(nid)
      for (const nid of edge.resolvedEndNodeIds) this.focusNodeIds.add(nid)
    }
  }

  zoomBy(factor: number) {
    this.cancelFly()
    const { viewportWidth, viewportHeight } = this.viewPort
    const usableW = Math.max(200, viewportWidth - this.rightInsetPx)
    this.controls.zoom(factor, new Vector2(usableW / 2, viewportHeight / 2))
  }

  fitAll(animate = true) {
    this.syncCameraLimits()
    const b = this.dataset.bounds
    this.flyToWorldBox(b.minX, b.minY, b.maxX, b.maxY, 44, 1.4, animate)
  }

  flyToNode(nodeId: string, animate = true) {
    const node = this.dataset.nodeById.get(nodeId)
    if (!node) return
    const targetZoom = Math.max(this.camera.zoom, 1.05)
    this.startFlyToCenter(node.x, node.y, Math.min(2.2, targetZoom), animate)
  }

  flyToEdge(edgeId: string, animate = true) {
    const edge = this.dataset.edgeById.get(edgeId)
    if (!edge) return
    const { minX, minY, maxX, maxY } = edge.bounds
    const span = Math.max(maxX - minX, maxY - minY)
    if (span < 90) {
      this.startFlyToCenter(edge.bounds.midX, edge.bounds.midY, Math.max(this.camera.zoom, 1.15), animate)
    } else {
      this.flyToWorldBox(minX, minY, maxX, maxY, 88, 1.85, animate)
    }
  }

  private flyToWorldBox(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    paddingPx: number,
    maxZoomCap: number,
    animate: boolean
  ) {
    const { viewportWidth, viewportHeight } = this.viewPort
    const usableW = Math.max(240, viewportWidth - this.rightInsetPx)
    const boxW = Math.max(40, maxX - minX)
    const boxH = Math.max(40, maxY - minY)
    const fitZoom = Math.min(
      Math.max(80, usableW - paddingPx * 2) / boxW,
      Math.max(80, viewportHeight - paddingPx * 2) / boxH,
      maxZoomCap
    )
    const targetZoom = Math.max(this.controls.minZoom, Math.min(this.controls.maxZoom, fitZoom))
    this.startFlyToCenter((minX + maxX) / 2, (minY + maxY) / 2, targetZoom, animate)
  }

  private startFlyToCenter(worldX: number, worldY: number, targetZoom: number, animate: boolean) {
    const { viewportWidth, viewportHeight } = this.viewPort
    const usableCenterX = Math.max(160, viewportWidth - this.rightInsetPx) / 2
    const centerY = viewportHeight / 2
    const rawPosX = worldX * targetZoom - usableCenterX
    const rawPosY = worldY * targetZoom - centerY
    const { x: targetPosX, y: targetPosY } = this.clampCameraPos(targetZoom, rawPosX, rawPosY)

    if (!animate || !this.motionEnabled) {
      this.cancelFly()
      this.camera.zoom = targetZoom
      this.camera.position.set(targetPosX, targetPosY)
      this.clampCamera()
      this.callbacks.onZoomChange(targetZoom)
      this.render()
      this.drawMotionFrame()
      return
    }

    this.flyTween = {
      startZoom: this.camera.zoom,
      targetZoom,
      startPosX: this.camera.position.x,
      startPosY: this.camera.position.y,
      targetPosX,
      targetPosY,
      startTime: performance.now(),
      durationMs: 380
    }
    this.ensureLoopState()
  }

  private cancelFly() {
    this.flyTween = null
  }

  private rebuildPathBatches() {
    this.batches.clear()
    for (const cat of EDGE_DRAW_ORDER) {
      if (!this.enabledEdges.has(cat)) continue
      const all = new Path2D()
      let dashed: Path2D | undefined
      const corridorLabels: PathBatch['corridorLabels'] = []

      if (cat === 'keyChannel1014') dashed = new Path2D()

      for (const edge of this.dataset.edges) {
        if (edge.category !== cat || edge.points.length < 2) continue
        if (cat === 'hvdc1011') {
          const p0 = edge.points[0]
          const pN = edge.points[edge.points.length - 1]
          const len = Math.hypot(pN[0] - p0[0], pN[1] - p0[1]) || 1
          const nx = -(pN[1] - p0[1]) / len
          const ny = (pN[0] - p0[0]) / len
          for (const off of [-8, 0, 8]) appendPolylineToPath(all, edge.points, nx, ny, off)
          corridorLabels.push(this.computeCorridorLabelPose(edge))
        } else if (cat === 'keyChannel1014') {
          const p0 = edge.points[0]
          const pN = edge.points[edge.points.length - 1]
          const len = Math.hypot(pN[0] - p0[0], pN[1] - p0[1]) || 1
          const nx = -(pN[1] - p0[1]) / len
          const ny = (pN[0] - p0[0]) / len
          const solidPts = splitPointsByArcRatio(edge.points, 0.6, false)
          const dashPts = splitPointsByArcRatio(edge.points, 0.6, true)
          for (const off of [-8, 0, 8]) {
            appendPolylineToPath(all, solidPts, nx, ny, off)
            appendPolylineToPath(dashed!, dashPts, nx, ny, off)
          }
          corridorLabels.push(this.computeCorridorLabelPose(edge))
        } else {
          appendPolylineToPath(all, edge.points)
        }
      }

      this.batches.set(cat, { all, dashed, corridorLabels })
    }
  }

  private computeCorridorLabelPose(edge: GridEdgeRecord): { text: string; x: number; y: number; vertical: boolean } {
    const midIdx = Math.floor(edge.points.length / 2)
    const a = edge.points[Math.max(0, midIdx - 1)]
    const b = edge.points[Math.min(edge.points.length - 1, midIdx)]
    const vertical = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0])
    return {
      text: edge.name,
      x: vertical ? (a[0] + b[0]) / 2 + 24 : (a[0] + b[0]) / 2,
      y: vertical ? (a[1] + b[1]) / 2 : (a[1] + b[1]) / 2 - 22,
      vertical
    }
  }

  /* ── 底图合批矢量渲染 ───────────────────────────────────── */

  private paintBaseScene(ctx: CanvasRenderingContext2D) {
    const palette = NODE_MAP_THEMES[this.theme]
    const zoom = Math.max(0.05, this.camera.zoom)
    const hasFocus = this.focusNodeIds.size > 0 || this.focusEdgeIds.size > 0 || this.batchNodeIds.size > 0 || this.batchEdgeIds.size > 0

    // 1. 电网画布底板与长江矢量河道
    this.paintBackdropAndRiver(ctx, palette)

    // 2. 合批绘制全部电压等级线路
    ctx.save()
    if (hasFocus) ctx.globalAlpha = palette.dimAlpha
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    for (const cat of EDGE_DRAW_ORDER) {
      const batch = this.batches.get(cat)
      if (!batch) continue
      const style = palette.edges[cat]

      if (cat === 'hvdc1011' || cat === 'keyChannel1014') {
        // 先画半透明通道走廊光带，再画三回并列实/虚线
        ctx.save()
        ctx.strokeStyle = style.stroke
        ctx.globalAlpha *= 0.22
        ctx.lineWidth = style.width
        ctx.stroke(batch.all)
        if (batch.dashed) ctx.stroke(batch.dashed)
        ctx.restore()

        ctx.strokeStyle = style.stroke
        ctx.lineWidth = Math.max(2.6, 1.8 / zoom)
        ctx.setLineDash([])
        ctx.stroke(batch.all)
        if (batch.dashed) {
          ctx.setLineDash([12, 8])
          ctx.stroke(batch.dashed)
          ctx.setLineDash([])
        }

        if (zoom >= 0.2) {
          ctx.save()
          ctx.fillStyle = style.stroke
          ctx.font = '700 23px "PingFang SC", "Microsoft YaHei", sans-serif'
          for (const lbl of batch.corridorLabels) {
            ctx.textAlign = lbl.vertical ? 'left' : 'center'
            ctx.textBaseline = lbl.vertical ? 'middle' : 'bottom'
            ctx.fillText(lbl.text, lbl.x, lbl.y)
          }
          ctx.restore()
        }
      } else {
        ctx.strokeStyle = style.stroke
        // 缩小鸟瞰时保持最小清晰屏幕像素线宽，不因极低 zoom 消失
        const minWorldW = (cat === 'sub220' ? 1.15 : 1.9) / zoom
        ctx.lineWidth = Math.max(style.width, minWorldW)
        ctx.stroke(batch.all)
      }
    }
    ctx.restore()

    // 3. 若处于一度拓扑聚焦 / 批量搜索高亮 / 悬停线路，置顶清晰重绘高亮边
    if (hasFocus || (this.hovered && this.hovered.kind === 'edge')) {
      this.paintHighlightedEdges(ctx, palette, zoom)
    }

    // 4. 绘制全部可见厂站矢量图标（分层降暗非关联节点，确保高亮节点一目了然）
    const viewMin = this.bounds.min
    const viewMax = this.bounds.max
    const padWorld = 80 / zoom

    for (const node of this.dataset.renderableNodes) {
      if (!this.visibilityFilter.isNodeVisible(node)) continue
      const isFocused =
        this.focusNodeIds.has(node.id) ||
        this.batchNodeIds.has(node.id) ||
        (this.hovered?.kind === 'node' && this.hovered.id === node.id)
      if (!isFocused) {
        if (
          node.x < viewMin.x - padWorld ||
          node.x > viewMax.x + padWorld ||
          node.y < viewMin.y - padWorld ||
          node.y > viewMax.y + padWorld
        ) {
          continue
        }
      }
      ctx.save()
      if (hasFocus && !isFocused) ctx.globalAlpha = palette.dimAlpha + 0.06
      this.paintNodeSymbol(ctx, node, palette, zoom, isFocused)
      ctx.restore()
    }

    // 5. O(N) 防重叠标签求解与批量渲染
    const exemptIds = new Set<string>([...this.focusNodeIds, ...this.batchNodeIds])
    if (this.hovered?.kind === 'node') exemptIds.add(this.hovered.id)
    if (this.selection?.kind === 'node') exemptIds.add(this.selection.id)

    const shownLabels = computeVisibleLabelIds(this.dataset.renderableNodes, {
      zoom,
      viewportMinX: viewMin.x - padWorld,
      viewportMinY: viewMin.y - padWorld,
      viewportMaxX: viewMax.x + padWorld,
      viewportMaxY: viewMax.y + padWorld,
      exemptNodeIds: exemptIds,
      isNodeVisible: this.visibilityFilter.isNodeVisible,
      previousShownIds: this.prevShownLabels
    })
    this.prevShownLabels = shownLabels

    this.paintNodeLabels(ctx, palette, zoom, shownLabels, exemptIds, hasFocus)
  }

  private paintBackdropAndRiver(ctx: CanvasRenderingContext2D, palette: ThemePalette) {
    const b = this.dataset.bounds
    const padX = b.width * 0.055
    const padY = b.height * 0.055
    const x0 = b.minX - padX
    const y0 = b.minY - padY
    const w = b.width + padX * 2
    const h = b.height + padY * 2

    ctx.save()
    ctx.fillStyle = palette.boardFill
    ctx.strokeStyle = palette.boardStroke
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(x0, y0, w, h, 24)
    ctx.fill()
    ctx.stroke()

    // 长江蜿蜒矢量宽带（横贯江北与江南断面）
    const ry = this.dataset.riverY
    const riverH = 92
    ctx.beginPath()
    ctx.moveTo(x0, ry - riverH * 0.38)
    ctx.bezierCurveTo(
      x0 + w * 0.3, ry + riverH * 0.42,
      x0 + w * 0.68, ry - riverH * 0.62,
      x0 + w, ry - riverH * 0.25
    )
    ctx.lineTo(x0 + w, ry + riverH * 0.58)
    ctx.bezierCurveTo(
      x0 + w * 0.68, ry + riverH * 0.18,
      x0 + w * 0.3, ry + riverH * 1.18,
      x0, ry + riverH * 0.44
    )
    ctx.closePath()
    ctx.fillStyle = palette.riverFill
    ctx.fill()
    ctx.strokeStyle = palette.riverStroke
    ctx.lineWidth = 2.5
    ctx.stroke()

    // 河道内水流纹理线与“长江”淡雅水印
    ctx.strokeStyle = palette.riverWave
    ctx.lineWidth = 1.6
    for (const shift of [-14, 14]) {
      ctx.beginPath()
      ctx.moveTo(x0 + 30, ry + shift)
      ctx.bezierCurveTo(
        x0 + w * 0.3, ry + riverH * 0.75 + shift,
        x0 + w * 0.68, ry - riverH * 0.22 + shift,
        x0 + w - 30, ry + 12 + shift
      )
      ctx.stroke()
    }

    ctx.fillStyle = palette.zoneWatermark
    ctx.font = '800 96px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillText('江北电网', x0 + 64, y0 + 54)
    ctx.textBaseline = 'bottom'
    ctx.fillText('江南电网', x0 + 64, y0 + h - 54)
    ctx.restore()
  }

  private paintHighlightedEdges(ctx: CanvasRenderingContext2D, palette: ThemePalette, zoom: number) {
    const activeIds = new Set<string>([...this.focusEdgeIds, ...this.batchEdgeIds])
    if (this.hovered?.kind === 'edge') activeIds.add(this.hovered.id)

    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    for (const eid of activeIds) {
      const edge = this.dataset.edgeById.get(eid)
      if (!edge || edge.points.length < 2) continue
      const style = palette.edges[edge.category]
      const isPrimarySelected = this.selection?.kind === 'edge' && edge.logicalGroupEdgeIds.includes(this.selection.id)
      const isHover = this.hovered?.kind === 'edge' && this.hovered.id === eid

      const path = new Path2D()
      appendPolylineToPath(path, edge.points)

      // 发光外廓
      ctx.save()
      ctx.strokeStyle = isHover ? palette.hoverRing : isPrimarySelected ? palette.selectedRing : style.glow
      ctx.globalAlpha = 0.34
      ctx.lineWidth = Math.max(style.width + 7, 10 / zoom)
      ctx.stroke(path)
      ctx.restore()

      // 高亮主线
      ctx.strokeStyle = isHover ? palette.hoverRing : style.stroke
      ctx.lineWidth = Math.max(style.width + 1.8, 3.6 / zoom)
      ctx.stroke(path)
    }
    ctx.restore()
  }

  private paintNodeSymbol(
    ctx: CanvasRenderingContext2D,
    node: GridNodeRecord,
    palette: ThemePalette,
    zoom: number,
    emphasized: boolean
  ) {
    const nStyle = palette.nodes[node.category]

    if (node.category === 'externalNode') {
      const { width, height } = externalCapsuleSize(node.name)
      ctx.fillStyle = palette.externalPillFill
      ctx.strokeStyle = emphasized ? palette.selectedRing : palette.externalPillStroke
      ctx.lineWidth = emphasized ? 2.5 : 1.4
      ctx.beginPath()
      ctx.roundRect(node.x - width / 2, node.y - height / 2, width, height, width / 2)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = palette.externalPillText
      ctx.font = '700 14.5px "PingFang SC", "Microsoft YaHei", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      const chars = Array.from(node.name).slice(0, 8)
      const startY = node.y - ((chars.length - 1) * 16.5) / 2
      for (let i = 0; i < chars.length; i++) {
        ctx.fillText(chars[i], node.x, startY + i * 16.5)
      }
      return
    }

    const baseR = nodeVisualRadius(node.category, node.voltage, nStyle.radius)
    // 缩小全局视图时柔和收敛 220kV 普通变电站圆点尺寸，避免粘连，同时确保最小 >= 2.6px 清晰可点
    const r =
      !emphasized && node.category === 'substation' && node.voltage === '220' && zoom < 0.48
        ? Math.max(2.6 / zoom, baseR * 0.62)
        : Math.max(baseR, (emphasized ? 6.5 : 3.2) / zoom)

    if (node.category === 'linkPoint') {
      ctx.fillStyle = palette.boardFill
      ctx.strokeStyle = nStyle.fill
      ctx.lineWidth = 2.6
      ctx.beginPath()
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      // 内部交直流换流斜线与波形
      ctx.beginPath()
      ctx.moveTo(node.x - r * 0.55, node.y + r * 0.55)
      ctx.lineTo(node.x + r * 0.55, node.y - r * 0.55)
      ctx.stroke()
      return
    }

    if (node.category === 'converterStation') {
      // 换流站：醒目菱形/八角晶格徽章 + 交直流符号
      ctx.fillStyle = nStyle.fill
      ctx.strokeStyle = emphasized ? palette.selectedRing : nStyle.stroke
      ctx.lineWidth = emphasized ? 2.8 : 2
      ctx.beginPath()
      ctx.moveTo(node.x, node.y - r * 1.18)
      ctx.lineTo(node.x + r * 1.18, node.y)
      ctx.lineTo(node.x, node.y + r * 1.18)
      ctx.lineTo(node.x - r * 1.18, node.y)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.moveTo(node.x - r * 0.45, node.y - r * 0.2)
      ctx.lineTo(node.x + r * 0.45, node.y - r * 0.2)
      ctx.moveTo(node.x - r * 0.45, node.y + r * 0.22)
      ctx.lineTo(node.x + r * 0.45, node.y + r * 0.22)
      ctx.stroke()
      return
    }

    if (node.category === 'gasTurbine') {
      // 燃机专属琥珀光晕徽章 + 涡轮/火焰标识，一眼区别于常规煤电和变电站
      ctx.save()
      ctx.fillStyle = nStyle.fill
      ctx.globalAlpha *= 0.26
      ctx.beginPath()
      ctx.arc(node.x, node.y, r * 1.48, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()

      ctx.fillStyle = nStyle.fill
      ctx.strokeStyle = emphasized ? palette.selectedRing : nStyle.stroke
      ctx.lineWidth = emphasized ? 2.8 : 2
      ctx.beginPath()
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // 内部白色火焰/燃气叶轮几何图标
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.moveTo(node.x, node.y - r * 0.62)
      ctx.quadraticCurveTo(node.x + r * 0.55, node.y - r * 0.1, node.x + r * 0.28, node.y + r * 0.48)
      ctx.quadraticCurveTo(node.x, node.y + r * 0.68, node.x - r * 0.28, node.y + r * 0.48)
      ctx.quadraticCurveTo(node.x - r * 0.55, node.y - r * 0.08, node.x, node.y - r * 0.62)
      ctx.fill()
      return
    }

    if (node.category === 'powerPlant') {
      const w = r * 1.85
      const h = r * 1.28
      ctx.fillStyle = nStyle.fill
      ctx.strokeStyle = emphasized ? palette.selectedRing : nStyle.stroke
      ctx.lineWidth = emphasized ? 2.6 : 1.7
      ctx.beginPath()
      ctx.roundRect(node.x - w / 2, node.y - h / 2, w, h, 4)
      ctx.fill()
      ctx.stroke()

      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.7
      ctx.beginPath()
      ctx.moveTo(node.x - r * 0.52, node.y)
      ctx.quadraticCurveTo(node.x - r * 0.25, node.y - r * 0.45, node.x, node.y)
      ctx.quadraticCurveTo(node.x + r * 0.25, node.y + r * 0.45, node.x + r * 0.52, node.y)
      ctx.stroke()
      return
    }

    if (node.category === 'offshoreWind' || node.category === 'onshoreWind') {
      ctx.fillStyle = nStyle.fill
      ctx.strokeStyle = nStyle.stroke
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(node.x, node.y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.6
      for (const a of [-Math.PI / 2, Math.PI / 6, (Math.PI * 5) / 6]) {
        ctx.beginPath()
        ctx.moveTo(node.x, node.y)
        ctx.lineTo(node.x + Math.cos(a) * r * 0.68, node.y + Math.sin(a) * r * 0.68)
        ctx.stroke()
      }
      return
    }

    if (node.category === 'switchStation') {
      ctx.fillStyle = nStyle.fill
      ctx.strokeStyle = nStyle.stroke
      ctx.lineWidth = 1.8
      ctx.beginPath()
      ctx.roundRect(node.x - r * 0.85, node.y - r * 0.85, r * 1.7, r * 1.7, 3)
      ctx.fill()
      ctx.stroke()
      return
    }

    // 变电站 / 抽蓄 / 光伏圆环
    ctx.fillStyle = nStyle.fill
    ctx.strokeStyle = emphasized ? palette.selectedRing : nStyle.stroke
    ctx.lineWidth = emphasized ? 2.6 : node.voltage === '1000' || node.voltage === '500' ? 2.1 : 1.3
    ctx.beginPath()
    ctx.arc(node.x, node.y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    if (node.voltage === '1000' || node.voltage === '500' || node.category === 'storageStation') {
      ctx.strokeStyle = '#FFFFFF'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.arc(node.x, node.y, r * 0.5, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  private paintNodeLabels(
    ctx: CanvasRenderingContext2D,
    palette: ThemePalette,
    zoom: number,
    shownLabels: ReadonlySet<string>,
    exemptIds: ReadonlySet<string>,
    hasFocus: boolean
  ) {
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    // 反算固定屏幕字号对应的世界字号，保证任意缩放下文字清晰锐利不糊成大字块
    const screenFontPx = zoom < 0.4 ? 10.5 : zoom < 0.9 ? 11.5 : 12.5
    const worldFont = screenFontPx / zoom
    const boldFont = `700 ${worldFont.toFixed(2)}px "PingFang SC", "Microsoft YaHei", sans-serif`
    const regularFont = `500 ${worldFont.toFixed(2)}px "PingFang SC", "Microsoft YaHei", sans-serif`

    for (const node of this.dataset.renderableNodes) {
      if (!shownLabels.has(node.id)) continue
      const isExempt = exemptIds.has(node.id)
      const nStyle = palette.nodes[node.category]
      const baseR = nodeVisualRadius(node.category, node.voltage, nStyle.radius)
      const yOffset = Math.max(baseR, 4 / zoom) + 4 / zoom
      const isKey = isExempt || node.isGasTurbine || node.category === 'converterStation' || node.voltage === '1000' || node.voltage === '500'

      ctx.save()
      if (hasFocus && !isExempt) ctx.globalAlpha = palette.dimAlpha + 0.08
      ctx.font = isKey ? boldFont : regularFont

      if (isKey) {
        ctx.strokeStyle = palette.textHalo
        ctx.lineWidth = 3 / zoom
        ctx.lineJoin = 'round'
        ctx.strokeText(node.name, node.x, node.y + yOffset)
      }
      ctx.fillStyle = isExempt ? palette.textPrimary : nStyle.labelColor
      ctx.fillText(node.name, node.x, node.y + yOffset)
      ctx.restore()
    }
    ctx.restore()
  }

  /* ── 动效叠加 Canvas（真实六工况潮流粒子 + 选中锁定波纹） ── */

  private computeFlowSpeed(mw: number): number {
    return 0.22 + 0.85 * Math.min(1, Math.sqrt(Math.abs(mw) / 2400))
  }

  private shouldAnimateEdge(edge: GridEdgeRecord): boolean {
    if (!edge.hasTide) return false
    const mw = edge.tide[this.regime]
    if (mw === null || mw === 0) return false
    if (!this.visibilityFilter.isEdgeVisible(edge)) return false

    // 一度拓扑选中或悬停该边时，直连 220kV 支路自动激活潮流
    if (this.focusEdgeIds.has(edge.id) || this.batchEdgeIds.has(edge.id)) return true
    if (this.hovered?.kind === 'edge' && this.hovered.id === edge.id) return true

    // 默认常驻流动只开主干网（1000kV + 500kV），避免 1,405 条 220kV 满屏糊字；开启全网 220kV 开关时放行
    if (edge.category === 'uhv1000' || edge.category === 'main500') return true
    if (this.showAll220Flow && edge.category === 'sub220') return true
    return false
  }

  private hasActiveAnimations(): boolean {
    if (this.flyTween) return true
    if (!this.motionEnabled || document.hidden) return false
    if (this.selection || this.batchNodeIds.size > 0) return true
    for (const edge of this.dataset.edges) {
      if (this.shouldAnimateEdge(edge)) return true
    }
    return false
  }

  private cancelLoopHandles() {
    if (this.tickTimer !== null) {
      clearTimeout(this.tickTimer)
      this.tickTimer = null
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  private scheduleNextLoopTick(now: number) {
    if (this.cleanedUp || this.rafId !== null || this.tickTimer !== null) return
    // flyTween 飞行动画保持 60fps 逐帧推进；纯潮流粒子层锁 30fps 并以低唤醒定时器避免高刷屏空转
    if (this.flyTween !== null) {
      this.rafId = requestAnimationFrame(this.tick)
      return
    }
    const elapsedSinceDraw = now - this.lastMotionDrawTime
    const waitMs = Math.max(0, Math.floor(PARTICLE_FRAME_INTERVAL_MS - elapsedSinceDraw - 10))
    if (waitMs >= 12) {
      this.tickTimer = setTimeout(() => {
        this.tickTimer = null
        if (this.cleanedUp || !this.motionEnabled || document.hidden) return
        this.rafId = requestAnimationFrame(this.tick)
      }, waitMs)
    } else {
      this.rafId = requestAnimationFrame(this.tick)
    }
  }

  private ensureLoopState() {
    if (this.cleanedUp) return
    const gestureActive = this.dragging || Boolean(this.pinch)
    const needLoop =
      this.flyTween !== null ||
      (!gestureActive && this.motionEnabled && !document.hidden && this.hasActiveAnimations())
    if (needLoop) {
      if (this.rafId === null && this.tickTimer === null) {
        this.lastTickTime = performance.now()
        this.scheduleNextLoopTick(this.lastTickTime)
      }
    } else {
      this.cancelLoopHandles()
      this.lastTickTime = null
    }
  }

  private tick = (now: number) => {
    this.rafId = null
    if (this.cleanedUp) return

    let cameraMoved = false
    if (this.flyTween) {
      const t = Math.min(1, (now - this.flyTween.startTime) / this.flyTween.durationMs)
      const ease = 1 - Math.pow(1 - t, 3)
      const nextZoom = this.flyTween.startZoom + (this.flyTween.targetZoom - this.flyTween.startZoom) * ease
      const nextX = this.flyTween.startPosX + (this.flyTween.targetPosX - this.flyTween.startPosX) * ease
      const nextY = this.flyTween.startPosY + (this.flyTween.targetPosY - this.flyTween.startPosY) * ease
      this.camera.zoom = nextZoom
      this.camera.position.set(nextX, nextY)
      this.clampCamera()
      this.callbacks.onZoomChange(this.camera.zoom)
      if (t >= 1) this.flyTween = null
      cameraMoved = true
    }

    const shouldPaintMotion = cameraMoved || now - this.lastMotionDrawTime >= PARTICLE_FRAME_INTERVAL_MS
    if (shouldPaintMotion) {
      if (this.motionEnabled && !document.hidden) {
        const dt = this.lastTickTime !== null ? Math.min(0.08, Math.max(0, (now - this.lastTickTime) / 1000)) : 0
        this.elapsedSec += dt
      }
      this.lastTickTime = now
      this.lastMotionDrawTime = now

      if (cameraMoved) this.drawFrame()
      this.drawMotionFrame()
    }

    const gestureActive = this.dragging || Boolean(this.pinch)
    if (
      this.flyTween !== null ||
      (!gestureActive && this.motionEnabled && !document.hidden && this.hasActiveAnimations())
    ) {
      this.scheduleNextLoopTick(now)
    } else {
      this.lastTickTime = null
    }
  }

  drawMotionFrame() {
    if (this.cleanedUp) return
    this.syncMotionCanvasSize()
    const ctx = this.motionCtx
    ctx.clearRect(0, 0, this.motionCanvas.width, this.motionCanvas.height)

    const palette = NODE_MAP_THEMES[this.theme]
    const zoom = Math.max(0.05, this.camera.zoom)
    this.computeBoundsBox()
    const viewMin = this.bounds.min
    const viewMax = this.bounds.max
    const hasFocus = this.focusNodeIds.size > 0 || this.focusEdgeIds.size > 0 || this.batchNodeIds.size > 0 || this.batchEdgeIds.size > 0

    ctx.save()
    ctx.scale(this.motionDpr, this.motionDpr)
    this.camera.transformInvert(ctx)

    // 1. 绘制潮流发光粒子与方向箭头（仅在动效开启时绘制动态流动；暂停时仍保留静态选中标记）
    if (this.motionEnabled) {
      let particleCount = 0
      const particleGroups = new Map<string, Array<{ x: number; y: number; dx: number; dy: number; r: number; chevron: boolean }>>()

      for (const edge of this.dataset.edges) {
        if (particleCount >= MAX_PARTICLES_PER_FRAME) break
        if (!this.shouldAnimateEdge(edge)) continue
        // 视口包围盒快速裁剪
        if (
          edge.bounds.maxX < viewMin.x ||
          edge.bounds.minX > viewMax.x ||
          edge.bounds.maxY < viewMin.y ||
          edge.bounds.minY > viewMax.y
        ) {
          continue
        }
        const mw = edge.tide[this.regime]
        if (mw === null || mw === 0 || edge.totalLength <= 8) continue

        const isFocused = this.focusEdgeIds.has(edge.id) || this.batchEdgeIds.has(edge.id) || (this.hovered?.kind === 'edge' && this.hovered.id === edge.id)
        if (hasFocus && !isFocused && edge.category === 'sub220') continue

        const dir = mw >= 0 ? 1 : -1
        const speed = this.computeFlowSpeed(mw)
        const spacingWorld = Math.max(46, Math.min(180, 92 / Math.sqrt(Math.max(0.25, zoom))))
        const count = Math.min(28, Math.max(1, Math.round(edge.totalLength / spacingWorld)))
        const step = edge.totalLength / count
        const phase = (this.elapsedSec * speed * dir) % 1
        const normalizedPhase = phase < 0 ? phase + 1 : phase

        const style = palette.edges[edge.category]
        const colorKey = hasFocus && !isFocused ? `${style.particle}|dim` : style.particle
        let bucket = particleGroups.get(colorKey)
        if (!bucket) {
          bucket = []
          particleGroups.set(colorKey, bucket)
        }

        const baseDotR = Math.max(
          (edge.category === 'uhv1000' ? 3.8 : edge.category === 'main500' ? 3.0 : 2.3) / zoom,
          style.width * 0.36
        )
        const useChevron = zoom >= 0.62 && (isFocused || edge.category === 'uhv1000' || edge.category === 'main500')

        for (let i = 0; i < count && particleCount < MAX_PARTICLES_PER_FRAME; i++) {
          const dist = (i + normalizedPhase) * step
          const sample = sampleEdgeAtDistance(edge, dist)
          if (!sample) continue
          if (sample.x < viewMin.x - 20 || sample.x > viewMax.x + 20 || sample.y < viewMin.y - 20 || sample.y > viewMax.y + 20) {
            continue
          }
          bucket.push({
            x: sample.x,
            y: sample.y,
            dx: sample.dx * dir,
            dy: sample.dy * dir,
            r: isFocused ? baseDotR * 1.22 : baseDotR,
            chevron: useChevron
          })
          particleCount++
        }
      }

      // 按颜色合批一次性填充粒子与方向箭头
      for (const [colorKey, list] of particleGroups) {
        if (!list.length) continue
        const [color, dimFlag] = colorKey.split('|')
        ctx.save()
        ctx.globalAlpha = dimFlag ? 0.24 : 0.94
        ctx.fillStyle = color
        ctx.strokeStyle = color
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.lineWidth = Math.max(1.8 / zoom, 2.2)

        ctx.beginPath()
        for (const p of list) {
          // 彗星主核 + 尾迹微粒
          ctx.moveTo(p.x + p.r, p.y)
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
          const tailX = p.x - p.dx * p.r * 2.1
          const tailY = p.y - p.dy * p.r * 2.1
          const tr = p.r * 0.52
          ctx.moveTo(tailX + tr, tailY)
          ctx.arc(tailX, tailY, tr, 0, Math.PI * 2)
        }
        ctx.fill()

        // 高倍率下叠加清晰方向箭头翼
        ctx.beginPath()
        let hasChevrons = false
        for (const p of list) {
          if (!p.chevron) continue
          hasChevrons = true
          const s = p.r * 1.65
          ctx.moveTo(p.x - (p.dx + p.dy * 0.85) * s, p.y - (p.dy - p.dx * 0.85) * s)
          ctx.lineTo(p.x + p.dx * s * 0.55, p.y + p.dy * s * 0.55)
          ctx.lineTo(p.x - (p.dx - p.dy * 0.85) * s, p.y - (p.dy + p.dx * 0.85) * s)
        }
        if (hasChevrons) ctx.stroke()
        ctx.restore()
      }
    }

    // 2. 选中目标双层扩散波纹锁定环（即使 prefers-reduced-motion 暂停动效也绘制静态高亮环，确保清晰可见反馈）
    if (this.selection) {
      let cx: number | undefined
      let cy: number | undefined
      if (this.selection.kind === 'node') {
        const n = this.dataset.nodeById.get(this.selection.id)
        if (n) { cx = n.x; cy = n.y }
      } else {
        const e = this.dataset.edgeById.get(this.selection.id)
        if (e) { cx = e.bounds.midX; cy = e.bounds.midY }
      }
      if (cx !== undefined && cy !== undefined) {
        this.paintPulseBeacon(ctx, cx, cy, palette.selectedRing, zoom, this.motionEnabled)
      }
    }

    // 3. 批量搜索集合命中信标环
    if (this.batchNodeIds.size > 0) {
      for (const nid of this.batchNodeIds) {
        const n = this.dataset.nodeById.get(nid)
        if (!n) continue
        if (n.x < viewMin.x - 40 || n.x > viewMax.x + 40 || n.y < viewMin.y - 40 || n.y > viewMax.y + 40) continue
        this.paintPulseBeacon(ctx, n.x, n.y, palette.batchRing, zoom, this.motionEnabled, 0.75)
      }
    }

    ctx.restore()
  }

  private paintPulseBeacon(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    color: string,
    zoom: number,
    animated: boolean,
    scale = 1
  ) {
    ctx.save()
    ctx.strokeStyle = color
    const baseR = (14 * scale) / zoom
    if (!animated) {
      ctx.lineWidth = 2.6 / zoom
      ctx.beginPath()
      ctx.arc(x, y, baseR, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
      return
    }
    const phase = (this.elapsedSec * 0.95) % 1
    for (const offset of [0, 0.5]) {
      const cycle = (phase + offset) % 1
      ctx.globalAlpha = (1 - cycle) * 0.88
      ctx.lineWidth = (2.6 - cycle * 1.1) / zoom
      ctx.beginPath()
      ctx.arc(x, y, baseR + ((28 * scale) / zoom) * cycle, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.restore()
  }

  /* ── 指针手势、防误触点击、共址轮换与缩放交互 ────────────── */

  private onWheel = (event: WheelEvent) => {
    event.preventDefault()
    this.cancelFly()
    const dy = event.deltaMode === 1 ? event.deltaY * 18 : event.deltaMode === 2 ? event.deltaY * 120 : event.deltaY
    if (dy === 0) return
    const intensity = event.ctrlKey ? 0.009 : 0.0022
    const factor = Math.exp(-Math.max(-160, Math.min(160, dy)) * intensity)
    this.controls.zoom(factor, this.getPageByClient(event.clientX, event.clientY), event)
  }

  private onDoubleClick = (event: MouseEvent) => {
    event.preventDefault()
    this.cancelFly()
    const origin = this.getPageByClient(event.clientX, event.clientY)
    this.controls.zoom(1.45, origin)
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

  private onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== 'touch') {
      if (event.button !== 0 || !event.isPrimary || this.pointers.size > 0) return
      this.cancelFly()
      this.pointers.set(event.pointerId, event)
      this.container.setPointerCapture?.(event.pointerId)
      this.dragging = false
      this.downClient = { x: event.clientX, y: event.clientY }
      this.controls.pointerdown(event)
      return
    }
    // 触控输入：放行任意触点进入 pointers Map，防止左手擦碰顶栏占走 isPrimary=true 后右手双指瘫痪
    for (const [id, existing] of this.pointers) {
      if (existing.pointerType !== 'touch') this.pointers.delete(id)
    }
    if (!this.pointers.has(event.pointerId) && this.pointers.size >= 2) {
      return
    }
    this.cancelFly()
    this.pointers.set(event.pointerId, event)
    this.container.setPointerCapture?.(event.pointerId)
    if (this.pointers.size === 1) {
      this.dragging = false
      this.downClient = { x: event.clientX, y: event.clientY }
      this.controls.pointerdown(event)
      return
    }
    this.controls.pointerup()
    this.dragging = true
    this.cancelLoopHandles()
    this.callbacks.onHover(null)
    const { center, distance } = this.touchPair()
    this.pinch = { anchor: this.getWorldByPage(center.x, center.y), distance, zoom: this.camera.zoom }
  }

  private onPointerMove = (event: PointerEvent) => {
    if (!this.pointers.size) {
      if (event.pointerType === 'touch') return
      const world = this.getWorldByClient(event.clientX, event.clientY)
      const hits = this.hitTestWorld(world.x, world.y)
      const top = hits[0] ?? null
      const changed = (this.hovered?.kind !== top?.kind) || (this.hovered?.id !== top?.id)
      this.hovered = top
      this.container.style.cursor = top ? 'pointer' : 'grab'
      this.callbacks.onHover(top ? { candidate: top, clientX: event.clientX, clientY: event.clientY } : null)
      if (changed) {
        this.render()
        this.drawMotionFrame()
        this.ensureLoopState()
      }
      return
    }

    const prev = this.pointers.get(event.pointerId)
    if (!prev) return
    if (!this.dragging && Math.hypot(event.clientX - this.downClient.x, event.clientY - this.downClient.y) < 4) {
      return
    }
    this.pointers.set(event.pointerId, event)
    if (!this.dragging) {
      this.dragging = true
      this.cancelLoopHandles()
    }
    this.container.style.cursor = 'grabbing'
    if (this.hovered) {
      this.hovered = null
      this.callbacks.onHover(null)
    }

    if (!this.pinch) {
      this.controls.pointermove(event)
      return
    }

    const { center, distance } = this.touchPair()
    const scale = Math.max(
      this.controls.minZoom,
      Math.min(this.controls.maxZoom, (this.pinch.zoom * distance) / this.pinch.distance)
    )
    this.camera.zoom = scale
    this.camera.position.set(this.pinch.anchor.x * scale - center.x, this.pinch.anchor.y * scale - center.y)
    this.controls.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move', event))
  }

  private onPointerUp = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return
    const [remaining] = this.pointers.values()
    if (remaining) {
      this.pinch = undefined
      this.controls.pointerdown(remaining)
      return
    }

    if (!this.dragging) {
      const world = this.getWorldByClient(event.clientX, event.clientY)
      const candidates = this.hitTestWorld(world.x, world.y)
      if (!candidates.length) {
        this.lastClickSpot = undefined
        this.clearSelection()
      } else {
        const candidateKey = candidates.map(c => `${c.kind}:${c.id}`).join('|')
        let pickIdx = 0
        if (
          candidates.length > 1 &&
          this.lastClickSpot &&
          this.lastClickSpot.candidateKey === candidateKey &&
          Math.hypot(event.clientX - this.lastClickSpot.x, event.clientY - this.lastClickSpot.y) <= 10
        ) {
          pickIdx = (this.lastClickSpot.index + 1) % candidates.length
        }
        this.lastClickSpot = { x: event.clientX, y: event.clientY, index: pickIdx, candidateKey }
        const chosen = candidates[pickIdx]
        this.selectItem({ kind: chosen.kind, id: chosen.id, candidates }, false)
      }
    }

    this.resetPointerGesture()
  }

  private onPointerLeave = () => {
    if (!this.pointers.size && this.hovered) {
      this.hovered = null
      this.callbacks.onHover(null)
      this.render()
      this.drawMotionFrame()
    }
  }

  private onPointerCancel = (event: PointerEvent) => {
    if (this.pointers.has(event.pointerId)) this.resetPointerGesture()
  }

  private onLostPointerCapture = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return
    const [remaining] = this.pointers.values()
    if (remaining) {
      this.pinch = undefined
      this.controls.pointerdown(remaining)
      return
    }
    this.resetPointerGesture()
  }

  private resetPointerGesture = () => {
    this.pointers.clear()
    this.pinch = undefined
    this.dragging = false
    this.controls.pointerup()
    if (!this.cleanedUp) {
      this.container.style.cursor = this.hovered ? 'pointer' : 'grab'
      this.ensureLoopState()
    }
  }

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.cancelLoopHandles()
      this.lastTickTime = null
    } else {
      this.ensureLoopState()
    }
  }

  override destroy() {
    if (this.cleanedUp) return
    this.cleanedUp = true
    this.cancelFly()
    this.cancelLoopHandles()
    this.container.removeEventListener('wheel', this.onWheel)
    this.container.removeEventListener('pointerdown', this.onPointerDown)
    this.container.removeEventListener('pointermove', this.onPointerMove)
    this.container.removeEventListener('pointerup', this.onPointerUp)
    this.container.removeEventListener('pointerleave', this.onPointerLeave)
    this.container.removeEventListener('pointercancel', this.onPointerCancel)
    this.container.removeEventListener('lostpointercapture', this.onLostPointerCapture)
    this.container.removeEventListener('gesturestart', this.onGesture)
    this.container.removeEventListener('gesturechange', this.onGesture)
    this.container.removeEventListener('dblclick', this.onDoubleClick)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    window.removeEventListener('blur', this.resetPointerGesture)
    this.controls.removeAllListeners()
    this.motionCanvas.width = 0
    this.motionCanvas.height = 0
    this.motionCanvas.remove()
    this.batches.clear()
    super.destroy()
  }
}
