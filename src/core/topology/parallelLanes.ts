import { DisjointSet } from '#core/topology/disjointSet'
import {
  applySegmentTargets,
  cleanPolyline,
  computeCrossSide,
  isMergedBranch
} from '#core/topology/parallelLaneGeometry'
import {
  collectOrthoSegments,
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  ROUTING_LIMITS,
  type Orientation,
  type OrthoSegment,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type ParallelWireInput,
  type PartialRoutingConfig,
  type RoutingConfig
} from '#core/topology/parallelLaneTypes'

export {
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  ROUTING_LIMITS,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type ParallelWireInput,
  type PartialRoutingConfig,
  type RoutingConfig
}

function defaultNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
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

  const { wires, hSegs, vSegs, activeOrthoWireCount } = collectOrthoSegments(
    inputs,
    minOverlapLength,
    cleanPolyline
  )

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
        return { unitId: members[0].wireId, crossSide, members }
      })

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
      const baseSpacing =
        maxLineWidth > 0
          ? Math.max(config.parallelLaneSpacing, Math.min(ROUTING_LIMITS.maxSpacing, maxLineWidth + 2))
          : config.parallelLaneSpacing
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
