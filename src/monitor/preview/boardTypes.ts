import {
  type AnimationScheduler,
  type Bounds,
  type Camera,
  type FitPadding,
  type Line,
  type Object2D,
  type RenderPassState,
  type Scene,
  type SvgRasterService,
  Vector2,
  type ViewportController
} from '@dx/canvas'
import type { Grid25DVfxMeta, GridLabelLodEntry } from '#core/plugins/gridNodeMapPlugin'
import type { EnergizationResult, TopologyGraph } from '#core/topology/topologyEnergize'
import type { PageLink, RuntimeSnapshot } from '../model'
import type { Presentation } from './presentation'
import type { PreviewSelection, PreviewTargets } from './targets'

export type MapLocation = {
  entityId: string
  pointId?: string
  index: number
  total: number
  kind: string
  fallback: boolean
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

export const MOTION_TRACK_ID = 'monitor:motion'
export const PULSE_TRACK_ID = 'monitor:pulse'
export const HOVER_TRACK_ID = 'monitor:hover'
export const OVERLAY_FLUSH_TRACK_ID = 'monitor:overlay-flush'

export function isMobileCoarseViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    return true
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768
}

export function isDarkHex(color?: string): boolean {
  if (typeof color !== 'string') return false
  const hex = color.trim().replace(/^#/, '')
  const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  return 0.299 * r + 0.587 * g + 0.114 * b < 110
}

export function getLinePagePoints(
  scene: Pick<Scene, 'getPageByWorld'>,
  line: Line
): Vector2[] {
  const pts: Vector2[] = []
  const matrix = line.worldMatrix
  line.forEachPathPoint((lx, ly) => {
    const wp = new Vector2(lx, ly).applyMatrix3(matrix)
    pts.push(scene.getPageByWorld(wp.x, wp.y))
  })
  return pts
}

export function strokePagePolyline(ctx: CanvasRenderingContext2D, pts: readonly Vector2[]) {
  if (pts.length < 2) return
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
  ctx.stroke()
}

export interface MonitorBoardHost {
  readonly sceneRef: Scene
  container: HTMLDivElement
  camera: Camera
  dpr: number
  readonly viewPort: {
    width: number
    height: number
    viewportWidth: number
    viewportHeight: number
  }
  readonly renderPassState: RenderPassState
  readonly scheduler: AnimationScheduler
  readonly svgRasterService: SvgRasterService
  controls: ViewportController
  effects: Presentation[]
  targets: PreviewTargets
  pointed?: Object2D
  fitToWindow: boolean
  pinned: boolean
  area?: Pick<Object2D, 'bounds'>[]
  pulseUntil: number
  pulseDuration: number
  elapsed: number
  gridMode: boolean
  multiPageStage: boolean
  boundsLimitEnabled: boolean
  darkSurface: boolean
  gridThemeMode: 'dark' | 'light'
  labelsEnabled: boolean
  full220Flow: boolean
  hoveredEntityId: string
  hoveredNode?: Object2D
  pendingHover?: { clientX: number; clientY: number; pointerType: string }
  pendingBaseFlush: boolean
  pendingOverlayFlush: boolean
  focusEntities: ReadonlySet<string> | null
  sub220EdgeIds: ReadonlySet<string>
  labelEntries: GridLabelLodEntry[]
  labelNodeByUuid: Map<string, Object2D>
  prevVisibleLabels: Set<string>
  effectsByEntity: Map<string, Presentation[]>
  staticNodesByEntity: Map<string, Array<{ node: Object2D; baseAlpha: number }>>
  vfx25d?: Grid25DVfxMeta
  latestSamples: RuntimeSnapshot['samples']
  lastClickSpot?: { x: number; y: number; cycle: number }
  readonly validPageLinkIds: ReadonlySet<string> | null
  readonly currentStagePageId: string
  readonly presentationByUuid: Map<string, Presentation>
  topologySimActive: boolean
  topologyGraph: TopologyGraph | null
  topologyResult: EnergizationResult | null
  topologyConductiveNodes: Map<string, Object2D>
  topologySwitchNodes: Map<string, Object2D>
  topologySwitchPaintList: Object2D[]
  readonly activeFitGraph: Pick<Object2D, 'bounds'>[]
  readonly fitBoxPadding: FitPadding

  selectEntity: (item: PreviewSelection) => void
  setLocation: (location?: MapLocation) => void
  onHover?: (info?: HoverPreviewInfo) => void
  onCoLocated?: (state?: CoLocatedState) => void
  onControlAction?: (pointId: string, mode: 'on' | 'off' | 'toggle') => void
  onPageLink?: (link: PageLink) => void
  onTopologySwitchClick?: (payload: TopologySwitchClickPayload) => void
  onViewportInteract?: () => void

  getObjectById(uuid: string): Object2D | null | undefined
  traverse(cb: (node: Object2D) => void): void
  getPageByWorld(x: number, y: number): Vector2
  getWorldByClient(clientX: number, clientY: number): Vector2
  getPageByClient(clientX: number, clientY: number): Vector2
  invalidateBaseLayer(): void
  render: () => void

  refreshContentBounds(): void
  syncGridCameraLimits(): void
  restoreTopologyVisuals(): void
  syncAnimationLoop(): void
  scheduleBoardOverlayRender(): void
  startPulse(durationMs?: number): void
  stopPulse(): void
  cancelHoverFrame(): void
  centerOn(bounds: Bounds): void
  updateLabelLod(): void
  applyFocusAlpha(): void
  syncFlowSuppression(): void
}
