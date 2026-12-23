import { DisjointSet } from './topologyCore'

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
  /** 共线法向容差（px），默认 2 */
  collinearTolerance?: number
  /** 最小重叠长度（px），默认 4 */
  minOverlapLength?: number
  /** 交互态（拖拽/缩放）单帧时间预算（ms），默认 16 */
  frameBudgetMs?: number
  /** 交互态触发规模降级的活跃正交连线阈值，默认 200 */
  degradeWireThreshold?: number
  /** 是否处于拖拽/缩放等高频交互帧 */
  interactive?: boolean
  /** 可注入时钟函数，供单测确定性验证 16ms 帧预算降级 */
  now?: () => number
}

export type ParallelWireInput = {
  id: string
  netId: number
  order: number
  points: [number, number][]
  /** 可选导线渲染线宽（px），用于避免粗线在窄通道间距下视觉贴合重叠 */
  lineWidth?: number
  /** 显式起点锚点标识（例如 img:uuid:port 或 bus:uuid:seg:ratio） */
  startAnchorKey?: string
  /** 显式终点锚点标识 */
  endAnchorKey?: string
}

export type ParallelLaneResult = {
  /** 仅包含实际发生通道偏移的连线世界坐标折线 */
  routedPointsById: Map<string, [number, number][]>
  /** 本次分离的平行共线重叠组数 */
  groupCount: number
  /** 本次发生偏移的连线条数 */
  shiftedWireCount: number
  /** 是否触发降级或关闭 */
  degraded: boolean
  degradeReason?: 'disabled' | 'wire_threshold' | 'frame_budget'
  elapsedMs: number
}

type Orientation = 'H' | 'V'

type OrthoSegment = {
  wireIdx: number
  wireId: string
  segIndex: number
  orientation: Orientation
  coord: number
  minSpan: number
  maxSpan: number
  len: number
}

type NormalizedWire = {
  id: string
  netId: number
  order: number
  points: [number, number][]
  lineWidth: number
  startAnchorKey?: string
  endAnchorKey?: string
  hasBusAnchor: boolean
}

const ORTHO_TOL = 0.5
const MIN_LEG_LEN = 4
const EPS = 1e-4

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

function defaultNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function cleanPolyline(raw: [number, number][]): [number, number][] {
  const finite: [number, number][] = []
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue
    const [x, y] = pt
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const prev = finite[finite.length - 1]
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) > EPS) {
      finite.push([x, y])
    }
  }
  if (finite.length <= 2) return finite
  // 合并同向共线冗余中间点，同时严格保留首尾锚点
  const merged: [number, number][] = [finite[0]]
  for (let i = 1; i < finite.length - 1; i++) {
    const a = merged[merged.length - 1]
    const b = finite[i]
    const c = finite[i + 1]
    const dx1 = b[0] - a[0]
    const dy1 = b[1] - a[1]
    const dx2 = c[0] - b[0]
    const dy2 = c[1] - b[1]
    const len1 = Math.hypot(dx1, dy1)
    const len2 = Math.hypot(dx2, dy2)
    if (len1 <= EPS || len2 <= EPS) continue
    const cross = Math.abs(dx1 * dy2 - dy1 * dx2)
    const dot = dx1 * dx2 + dy1 * dy2
    if (cross <= 1e-3 * len1 * len2 && dot > 0) continue
    merged.push(b)
  }
  const last = finite[finite.length - 1]
  const tail = merged[merged.length - 1]
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > EPS) {
    merged.push(last)
  } else {
    merged[merged.length - 1] = last
  }
  return merged
}

function sharesExplicitAnchor(a: NormalizedWire, b: NormalizedWire): boolean {
  if (a.startAnchorKey && (a.startAnchorKey === b.startAnchorKey || a.startAnchorKey === b.endAnchorKey)) {
    return true
  }
  if (a.endAnchorKey && (a.endAnchorKey === b.startAnchorKey || a.endAnchorKey === b.endAnchorKey)) {
    return true
  }
  return false
}

/**
 * 判断两条导线是否属于同一显式合并分支/共享真实连接点：
 * - 共享同一端口、显式连接点或同一母线挂点 -> 视为合并分支，不分离；
 * - 同网但双方均挂在母线不同位置且无共享端口 -> 属于同一母线的不同并联出线，允许通道分离；
 * - 其他同网连线（例如通过显式连接点连通的分支网络）-> 不分离。
 */
function isMergedBranch(a: NormalizedWire, b: NormalizedWire): boolean {
  if (a.id === b.id) return true
  if (sharesExplicitAnchor(a, b)) return true
  if (a.netId !== b.netId) return false
  if (a.hasBusAnchor && b.hasBusAnchor) return false
  return true
}

function computeCrossSide(wire: NormalizedWire, segIndices: number[], orientation: Orientation, baseCoord: number): number {
  const normalAxis = orientation === 'H' ? 1 : 0
  const pts = wire.points
  let sum = 0
  let count = 0
  for (const idx of segIndices) {
    if (idx > 0) {
      sum += pts[idx - 1][normalAxis] - baseCoord
      count++
    }
    if (idx + 2 < pts.length) {
      sum += pts[idx + 2][normalAxis] - baseCoord
      count++
    }
  }
  if (count === 0) return 0
  const avg = sum / count
  if (avg < -2) return -1
  if (avg > 2) return 1
  return 0
}

function segmentOrientation(a: [number, number], b: [number, number]): Orientation | null {
  const dx = Math.abs(b[0] - a[0])
  const dy = Math.abs(b[1] - a[1])
  if (dx <= EPS && dy <= EPS) return null
  if (dy <= ORTHO_TOL && dx > ORTHO_TOL) return 'H'
  if (dx <= ORTHO_TOL && dy > ORTHO_TOL) return 'V'
  return null
}

function computeStubAndRequired(spanLen: number, needStartStub: boolean, needEndStub: boolean) {
  const stub = Math.min(12, Math.max(MIN_LEG_LEN, spanLen * 0.15))
  const required = (needStartStub ? stub : 0) + (needEndStub ? stub : 0) + MIN_LEG_LEN
  return { stub, required }
}

type CommittedStubInfo = {
  needStartStub: boolean
  needEndStub: boolean
}

function canShiftCorner(
  pts: [number, number][],
  work: [number, number][],
  cornerIndex: number,
  segOrientation: Orientation,
  targetCoord: number,
  side: 'start' | 'end',
  committedStubs: Map<number, CommittedStubInfo>
): boolean {
  const lastIndex = pts.length - 1
  // 严格保护首尾端口锚点
  if (cornerIndex <= 0 || cornerIndex >= lastIndex) return false
  const neighborIndex = side === 'start' ? cornerIndex - 1 : cornerIndex + 1
  const origNeighbor = pts[neighborIndex]
  const origCorner = pts[cornerIndex]
  const expectedNeighborOrientation: Orientation = segOrientation === 'H' ? 'V' : 'H'
  if (segmentOrientation(origNeighbor, origCorner) !== expectedNeighborOrientation) return false
  const normalAxis = segOrientation === 'H' ? 1 : 0
  const origDelta = origCorner[normalAxis] - origNeighbor[normalAxis]
  if (Math.abs(origDelta) <= EPS) return false
  // 同时基于 work 当前邻点坐标校验，防止相邻两平行段向内偏移导致共享短腿反向折返或过短
  const currNeighbor = work[neighborIndex]
  const nextDelta = targetCoord - currNeighbor[normalAxis]
  const nextLen = Math.abs(nextDelta)
  if (Math.sign(nextDelta) !== Math.sign(origDelta) || nextLen < MIN_LEG_LEN) return false
  // 若相邻垂直段已承诺使用短桩让道，则本拐角位移不得将其剩余跨度压到短桩所需最小长度以下
  const neighborSegIdx = side === 'start' ? cornerIndex - 1 : cornerIndex
  const stubInfo = committedStubs.get(neighborSegIdx)
  if (stubInfo) {
    const { required } = computeStubAndRequired(nextLen, stubInfo.needStartStub, stubInfo.needEndStub)
    if (nextLen < required) return false
  }
  return true
}

function applySegmentTargets(
  pts: [number, number][],
  targets: Map<number, { orientation: Orientation; targetCoord: number }>
): [number, number][] | null {
  if (pts.length < 2 || targets.size === 0) return null
  const work: [number, number][] = pts.map(([x, y]) => [x, y])
  const segCount = pts.length - 1
  const activeTargets = new Map<number, { orientation: Orientation; targetCoord: number }>()
  const committedStubs = new Map<number, CommittedStubInfo>()

  // Pass 1: 按确定性升序逐段预校验并提交可行拐角位移；若短段无法容纳短桩则整段跳过，绝不预改单边拐角产生斜线
  const orderedSegs = Array.from(targets.entries()).sort((a, b) => a[0] - b[0])
  for (const [segIdx, target] of orderedSegs) {
    const { orientation, targetCoord } = target
    const normalAxis = orientation === 'H' ? 1 : 0
    const spanAxis = orientation === 'H' ? 0 : 1
    const origCoord = (pts[segIdx][normalAxis] + pts[segIdx + 1][normalAxis]) / 2
    if (Math.abs(targetCoord - origCoord) <= EPS) continue

    const shiftStart = canShiftCorner(pts, work, segIdx, orientation, targetCoord, 'start', committedStubs)
    const shiftEnd = canShiftCorner(pts, work, segIdx + 1, orientation, targetCoord, 'end', committedStubs)
    const needStartStub = !shiftStart
    const needEndStub = !shiftEnd
    const spanLen = Math.abs(work[segIdx + 1][spanAxis] - work[segIdx][spanAxis])
    if (needStartStub || needEndStub) {
      const { required } = computeStubAndRequired(spanLen, needStartStub, needEndStub)
      if (spanLen < required) {
        // 过短段无法在不破坏端口引出方向/正交性的前提下让道：整段跳过，不修改任何拐角
        continue
      }
      committedStubs.set(segIdx, { needStartStub, needEndStub })
    }

    if (shiftStart) work[segIdx][normalAxis] = targetCoord
    if (shiftEnd) work[segIdx + 1][normalAxis] = targetCoord
    activeTargets.set(segIdx, target)
  }

  if (activeTargets.size === 0) return null

  // Pass 2: 逐段重建折线，仅对通过预校验的 activeTargets 生成正交短桩或直接连接，100% 保持正交与端口引出方向
  const out: [number, number][] = [[work[0][0], work[0][1]]]
  const pushPoint = (pt: [number, number]) => {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > EPS) {
      out.push([pt[0], pt[1]])
    }
  }

  for (let i = 0; i < segCount; i++) {
    const a = work[i]
    const b = work[i + 1]
    const target = activeTargets.get(i)
    if (!target) {
      pushPoint(b)
      continue
    }
    const { orientation, targetCoord } = target
    const normalAxis = orientation === 'H' ? 1 : 0
    const spanAxis = orientation === 'H' ? 0 : 1
    const startAtTarget = Math.abs(a[normalAxis] - targetCoord) <= 1e-3
    const endAtTarget = Math.abs(b[normalAxis] - targetCoord) <= 1e-3
    if (startAtTarget && endAtTarget) {
      pushPoint(b)
      continue
    }
    const spanDelta = b[spanAxis] - a[spanAxis]
    const spanLen = Math.abs(spanDelta)
    const dir = Math.sign(spanDelta)
    const needStartStub = !startAtTarget
    const needEndStub = !endAtTarget
    const { stub, required } = computeStubAndRequired(spanLen, needStartStub, needEndStub)
    if (dir === 0 || spanLen < required) {
      pushPoint(b)
      continue
    }
    if (needStartStub) {
      const p1: [number, number] = [a[0], a[1]]
      p1[spanAxis] = a[spanAxis] + dir * stub
      pushPoint(p1)
      const p2: [number, number] = [p1[0], p1[1]]
      p2[normalAxis] = targetCoord
      pushPoint(p2)
    }
    if (needEndStub) {
      const p3: [number, number] = [b[0], b[1]]
      p3[spanAxis] = b[spanAxis] - dir * stub
      p3[normalAxis] = targetCoord
      pushPoint(p3)
      const p4: [number, number] = [b[0], b[1]]
      p4[spanAxis] = b[spanAxis] - dir * stub
      pushPoint(p4)
    }
    pushPoint(b)
  }

  // 严格保证首尾坐标与输入完全一致
  out[0] = [pts[0][0], pts[0][1]]
  out[out.length - 1] = [pts[pts.length - 1][0], pts[pts.length - 1][1]]

  if (out.length === pts.length) {
    let changed = false
    for (let i = 0; i < out.length; i++) {
      if (Math.abs(out[i][0] - pts[i][0]) > 1e-3 || Math.abs(out[i][1] - pts[i][1]) > 1e-3) {
        changed = true
        break
      }
    }
    if (!changed) return null
  }
  return out
}

/**
 * 纯函数平行正交连线通道分离引擎（零 DOM/Canvas 依赖，支持 16ms 交互帧预算与规模降级保护）。
 */
export function separateParallelWireLanes(
  inputs: ParallelWireInput[],
  options: ParallelLaneOptions = {}
): ParallelLaneResult {
  const now = options.now ?? defaultNow
  const startMs = now()
  const config = resolveRoutingConfig(options)
  const collinearTolerance = Math.max(0, options.collinearTolerance ?? ROUTING_LIMITS.defaultCollinearTolerance)
  const minOverlapLength = Math.max(1, options.minOverlapLength ?? ROUTING_LIMITS.defaultMinOverlapLength)
  const frameBudgetMs = Math.max(1, options.frameBudgetMs ?? ROUTING_LIMITS.defaultFrameBudgetMs)
  const degradeWireThreshold = Math.max(1, options.degradeWireThreshold ?? ROUTING_LIMITS.defaultDegradeWireThreshold)
  const interactive = Boolean(options.interactive)

  const routedPointsById = new Map<string, [number, number][]>()

  if (!config.separateParallelConnectors) {
    return {
      routedPointsById,
      groupCount: 0,
      shiftedWireCount: 0,
      degraded: false,
      degradeReason: 'disabled',
      elapsedMs: now() - startMs
    }
  }

  if (inputs.length < 2) {
    return {
      routedPointsById,
      groupCount: 0,
      shiftedWireCount: 0,
      degraded: false,
      elapsedMs: now() - startMs
    }
  }

  const wires: NormalizedWire[] = []
  const hSegs: OrthoSegment[] = []
  const vSegs: OrthoSegment[] = []
  let activeOrthoWireCount = 0

  for (const item of inputs) {
    const cleaned = cleanPolyline(item.points)
    if (cleaned.length < 2) continue
    const wireIdx = wires.length
    const hasBusAnchor = Boolean(item.startAnchorKey?.startsWith('bus:') || item.endAnchorKey?.startsWith('bus:'))
    const lineWidth = typeof item.lineWidth === 'number' && Number.isFinite(item.lineWidth) && item.lineWidth > 0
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

  // 规模降级守护：交互拖拽/缩放期间活跃正交连线超阈值时跳过全局车道重算以保障 60fps
  if (interactive && activeOrthoWireCount > degradeWireThreshold) {
    return {
      routedPointsById,
      groupCount: 0,
      shiftedWireCount: 0,
      degraded: true,
      degradeReason: 'wire_threshold',
      elapsedMs: now() - startMs
    }
  }

  const exceededBudget = () => interactive && now() - startMs > frameBudgetMs
  if (exceededBudget()) {
    return {
      routedPointsById,
      groupCount: 0,
      shiftedWireCount: 0,
      degraded: true,
      degradeReason: 'frame_budget',
      elapsedMs: now() - startMs
    }
  }

  const perWireTargets = new Map<number, Map<number, { orientation: Orientation; targetCoord: number }>>()
  let groupCount = 0

  const processOrientation = (segs: OrthoSegment[], orientation: Orientation): boolean => {
    if (segs.length < 2) return true
    segs.sort((a, b) => {
      if (a.coord !== b.coord) return a.coord - b.coord
      if (a.minSpan !== b.minSpan) return a.minSpan - b.minSpan
      if (a.wireId !== b.wireId) return a.wireId < b.wireId ? -1 : 1
      return a.segIndex - b.segIndex
    })

    const dsu = new DisjointSet(segs.length)
    for (let i = 0; i < segs.length; i++) {
      if ((i & 31) === 0 && exceededBudget()) return false
      const a = segs[i]
      const wireA = wires[a.wireIdx]
      for (let j = i + 1; j < segs.length; j++) {
        const b = segs[j]
        if (b.coord - a.coord > collinearTolerance) break
        const overlap = Math.min(a.maxSpan, b.maxSpan) - Math.max(a.minSpan, b.minSpan)
        if (overlap < minOverlapLength) continue
        const wireB = wires[b.wireIdx]
        if (isMergedBranch(wireA, wireB)) continue
        dsu.union(i, j)
      }
    }

    const components = new Map<number, OrthoSegment[]>()
    for (let i = 0; i < segs.length; i++) {
      const root = dsu.find(i)
      let list = components.get(root)
      if (!list) {
        list = []
        components.set(root, list)
      }
      list.push(segs[i])
    }

    for (const group of components.values()) {
      if (exceededBudget()) return false
      if (group.length < 2) continue
      const byWire = new Map<number, OrthoSegment[]>()
      let minCoord = Infinity
      let maxCoord = -Infinity
      for (const seg of group) {
        if (seg.coord < minCoord) minCoord = seg.coord
        if (seg.coord > maxCoord) maxCoord = seg.coord
        let list = byWire.get(seg.wireIdx)
        if (!list) {
          list = []
          byWire.set(seg.wireIdx, list)
        }
        list.push(seg)
      }
      if (byWire.size < 2) continue

      // 在 DSU 连通分量内先按 isMergedBranch 聚合为分支单元（lane unit），
      // 防止第三条独立导线引发传递性合并而将共享锚点/同网合并分支拆开。
      const wireEntries = Array.from(byWire.entries()).map(([wireIdx, wireSegs]) => ({
        wireIdx,
        wireId: wires[wireIdx].id,
        segIndices: wireSegs.map(s => s.segIndex)
      }))
      const unitDsu = new DisjointSet(wireEntries.length)
      for (let i = 0; i < wireEntries.length; i++) {
        for (let j = i + 1; j < wireEntries.length; j++) {
          if (isMergedBranch(wires[wireEntries[i].wireIdx], wires[wireEntries[j].wireIdx])) {
            unitDsu.union(i, j)
          }
        }
      }

      const unitMap = new Map<number, typeof wireEntries>()
      for (let i = 0; i < wireEntries.length; i++) {
        const root = unitDsu.find(i)
        let members = unitMap.get(root)
        if (!members) {
          members = []
          unitMap.set(root, members)
        }
        members.push(wireEntries[i])
      }
      if (unitMap.size < 2) continue

      groupCount++
      const baseCoord = (minCoord + maxCoord) / 2
      const orderedUnits = Array.from(unitMap.values()).map(members => {
        members.sort((a, b) => (a.wireId < b.wireId ? -1 : a.wireId > b.wireId ? 1 : 0))
        let sideSum = 0
        for (const m of members) {
          sideSum += computeCrossSide(wires[m.wireIdx], m.segIndices, orientation, baseCoord)
        }
        const crossSide = sideSum < 0 ? -1 : sideSum > 0 ? 1 : 0
        return {
          unitId: members[0].wireId,
          crossSide,
          members
        }
      })

      // 确定性排序：优先按法向引出侧避免不必要交叉，同侧严格按稳定 unitId 排序防止拖拽抖动
      orderedUnits.sort((a, b) => {
        if (a.crossSide !== b.crossSide) return a.crossSide - b.crossSide
        return a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0
      })

      const n = orderedUnits.length
      const cap = config.maxLaneEdges
      let maxLineWidth = 0
      for (const unit of orderedUnits) {
        for (const member of unit.members) {
          const w = wires[member.wireIdx].lineWidth
          if (w > maxLineWidth) maxLineWidth = w
        }
      }
      // 当连线线宽大于设定间距时，安全抬升基础分离步长至少为 lineWidth + 2（封顶 maxSpacing），防止粗线视觉贴合
      const baseSpacing = maxLineWidth > 0
        ? Math.max(config.parallelLaneSpacing, Math.min(ROUTING_LIMITS.maxSpacing, maxLineWidth + 2))
        : config.parallelLaneSpacing
      // 超出 maxLaneEdges 时按最大通道总宽 ((cap - 1) * baseSpacing) 封顶压缩，防止无限发散偏移
      const effectiveSpacing = n <= cap ? baseSpacing : ((cap - 1) * baseSpacing) / (n - 1)

      for (let rank = 0; rank < n; rank++) {
        const offset = (rank - (n - 1) / 2) * effectiveSpacing
        const targetCoord = baseCoord + offset
        const unit = orderedUnits[rank]
        for (const member of unit.members) {
          let map = perWireTargets.get(member.wireIdx)
          if (!map) {
            map = new Map()
            perWireTargets.set(member.wireIdx, map)
          }
          for (const segIndex of member.segIndices) {
            map.set(segIndex, { orientation, targetCoord })
          }
        }
      }
    }
    return true
  }

  if (!processOrientation(hSegs, 'H') || !processOrientation(vSegs, 'V')) {
    return {
      routedPointsById: new Map(),
      groupCount: 0,
      shiftedWireCount: 0,
      degraded: true,
      degradeReason: 'frame_budget',
      elapsedMs: now() - startMs
    }
  }

  for (const [wireIdx, targets] of perWireTargets) {
    if (exceededBudget()) {
      return {
        routedPointsById: new Map(),
        groupCount: 0,
        shiftedWireCount: 0,
        degraded: true,
        degradeReason: 'frame_budget',
        elapsedMs: now() - startMs
      }
    }
    const wire = wires[wireIdx]
    const nextPoints = applySegmentTargets(wire.points, targets)
    if (nextPoints) {
      routedPointsById.set(wire.id, nextPoints)
    }
  }

  return {
    routedPointsById,
    groupCount,
    shiftedWireCount: routedPointsById.size,
    degraded: false,
    elapsedMs: now() - startMs
  }
}
