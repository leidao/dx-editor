export type RoutingConfig = {
  /** 是否开启平行正交连线通道分离 */
  separateParallelConnectors: boolean
  /** 平行通道间距（世界坐标像素） */
  parallelLaneSpacing: number
  /** 单通道最大车道数上限，超出时按通道总宽封顶防发散 */
  maxLaneEdges: number
}

export type PartialRoutingConfig = Partial<RoutingConfig>

export const DEFAULT_ROUTING_CONFIG: Readonly<RoutingConfig> = {
  separateParallelConnectors: true,
  parallelLaneSpacing: 10,
  maxLaneEdges: 8
}

export const ROUTING_LIMITS = {
  minSpacing: 4,
  maxSpacing: 40,
  minMaxLaneEdges: 2,
  maxMaxLaneEdges: 16,
  defaultCollinearTolerance: 2,
  defaultMinOverlapLength: 4,
  defaultFrameBudgetMs: 16,
  defaultDegradeWireThreshold: 200
} as const

export type ParallelLaneOptions = PartialRoutingConfig & {
  collinearTolerance?: number
  minOverlapLength?: number
  frameBudgetMs?: number
  degradeWireThreshold?: number
  interactive?: boolean
  now?: () => number
}

export type ParallelWireInput = {
  id: string
  netId: number
  order: number
  points: [number, number][]
  lineWidth?: number
  startAnchorKey?: string
  endAnchorKey?: string
}

export type ParallelLaneResult = {
  routedPointsById: Map<string, [number, number][]>
  groupCount: number
  shiftedWireCount: number
  degraded: boolean
  degradeReason?: 'disabled' | 'wire_threshold' | 'frame_budget'
  elapsedMs: number
}

export type Orientation = 'H' | 'V'

export type OrthoSegment = {
  wireIdx: number
  wireId: string
  segIndex: number
  orientation: Orientation
  coord: number
  minSpan: number
  maxSpan: number
  len: number
}

export type NormalizedWire = {
  id: string
  netId: number
  order: number
  points: [number, number][]
  lineWidth: number
  startAnchorKey?: string
  endAnchorKey?: string
  hasBusAnchor: boolean
}

export const ORTHO_TOL = 0.5
export const MIN_LEG_LEN = 4
export const LANE_EPS = 1e-4

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** 规范化并合并路由配置，确保未含新字段的旧工程无缝兼容 */
export function resolveRoutingConfig(
  primary?: PartialRoutingConfig | null,
  fallback: PartialRoutingConfig = DEFAULT_ROUTING_CONFIG
): RoutingConfig {
  const separate =
    typeof primary?.separateParallelConnectors === 'boolean'
      ? primary.separateParallelConnectors
      : typeof fallback.separateParallelConnectors === 'boolean'
        ? fallback.separateParallelConnectors
        : DEFAULT_ROUTING_CONFIG.separateParallelConnectors

  const rawSpacing =
    typeof primary?.parallelLaneSpacing === 'number' && Number.isFinite(primary.parallelLaneSpacing)
      ? primary.parallelLaneSpacing
      : typeof fallback.parallelLaneSpacing === 'number' && Number.isFinite(fallback.parallelLaneSpacing)
        ? fallback.parallelLaneSpacing
        : DEFAULT_ROUTING_CONFIG.parallelLaneSpacing

  const rawMaxEdges =
    typeof primary?.maxLaneEdges === 'number' && Number.isFinite(primary.maxLaneEdges)
      ? primary.maxLaneEdges
      : typeof fallback.maxLaneEdges === 'number' && Number.isFinite(fallback.maxLaneEdges)
        ? fallback.maxLaneEdges
        : DEFAULT_ROUTING_CONFIG.maxLaneEdges

  return {
    separateParallelConnectors: separate,
    parallelLaneSpacing: clamp(rawSpacing, ROUTING_LIMITS.minSpacing, ROUTING_LIMITS.maxSpacing),
    maxLaneEdges: Math.round(clamp(rawMaxEdges, ROUTING_LIMITS.minMaxLaneEdges, ROUTING_LIMITS.maxMaxLaneEdges))
  }
}

export function collectOrthoSegments(
  inputs: ParallelWireInput[],
  minOverlapLength: number,
  cleanFn: (raw: [number, number][]) => [number, number][]
) {
  const wires: NormalizedWire[] = []
  const hSegs: OrthoSegment[] = []
  const vSegs: OrthoSegment[] = []
  let activeOrthoWireCount = 0

  for (const item of inputs) {
    const cleaned = cleanFn(item.points)
    if (cleaned.length < 2) continue
    const wireIdx = wires.length
    const hasBusAnchor = Boolean(item.startAnchorKey?.startsWith('bus:') || item.endAnchorKey?.startsWith('bus:'))
    const lineWidth =
      typeof item.lineWidth === 'number' && Number.isFinite(item.lineWidth) && item.lineWidth > 0
        ? item.lineWidth
        : 0
    wires.push({
      id: item.id,
      netId: item.netId,
      order: item.order,
      points: cleaned,
      lineWidth,
      startAnchorKey: item.startAnchorKey,
      endAnchorKey: item.endAnchorKey,
      hasBusAnchor
    })
    let wireHasOrtho = false
    for (let i = 0; i < cleaned.length - 1; i++) {
      const [x1, y1] = cleaned[i]
      const [x2, y2] = cleaned[i + 1]
      const dx = Math.abs(x2 - x1)
      const dy = Math.abs(y2 - y1)
      if (dy <= ORTHO_TOL && dx >= minOverlapLength) {
        wireHasOrtho = true
        hSegs.push({
          wireIdx,
          wireId: item.id,
          segIndex: i,
          orientation: 'H',
          coord: (y1 + y2) / 2,
          minSpan: Math.min(x1, x2),
          maxSpan: Math.max(x1, x2),
          len: dx
        })
      } else if (dx <= ORTHO_TOL && dy >= minOverlapLength) {
        wireHasOrtho = true
        vSegs.push({
          wireIdx,
          wireId: item.id,
          segIndex: i,
          orientation: 'V',
          coord: (x1 + x2) / 2,
          minSpan: Math.min(y1, y2),
          maxSpan: Math.max(y1, y2),
          len: dy
        })
      }
    }
    if (wireHasOrtho) activeOrthoWireCount++
  }

  return { wires, hSegs, vSegs, activeOrthoWireCount }
}
