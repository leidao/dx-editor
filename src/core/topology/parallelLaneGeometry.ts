import {
  LANE_EPS,
  MIN_LEG_LEN,
  ORTHO_TOL,
  type NormalizedWire,
  type Orientation
} from '#core/topology/parallelLaneTypes'

export function cleanPolyline(raw: [number, number][]): [number, number][] {
  const finite: [number, number][] = []
  for (const pt of raw) {
    if (!Array.isArray(pt) || pt.length < 2) continue
    const [x, y] = pt
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const prev = finite[finite.length - 1]
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) > LANE_EPS) {
      finite.push([x, y])
    }
  }
  if (finite.length <= 2) return finite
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
    if (len1 <= LANE_EPS || len2 <= LANE_EPS) continue
    const cross = Math.abs(dx1 * dy2 - dy1 * dx2)
    const dot = dx1 * dx2 + dy1 * dy2
    if (cross <= 1e-3 * len1 * len2 && dot > 0) continue
    merged.push(b)
  }
  const last = finite[finite.length - 1]
  const tail = merged[merged.length - 1]
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > LANE_EPS) {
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

export function isMergedBranch(a: NormalizedWire, b: NormalizedWire): boolean {
  if (a.id === b.id) return true
  if (sharesExplicitAnchor(a, b)) return true
  if (a.netId !== b.netId) return false
  if (a.hasBusAnchor && b.hasBusAnchor) return false
  return true
}

export function computeCrossSide(
  wire: NormalizedWire,
  segIndices: number[],
  orientation: Orientation,
  baseCoord: number
): number {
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
  if (dx <= LANE_EPS && dy <= LANE_EPS) return null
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
  if (cornerIndex <= 0 || cornerIndex >= lastIndex) return false
  const neighborIndex = side === 'start' ? cornerIndex - 1 : cornerIndex + 1
  const origNeighbor = pts[neighborIndex]
  const origCorner = pts[cornerIndex]
  const expectedNeighborOrientation: Orientation = segOrientation === 'H' ? 'V' : 'H'
  if (segmentOrientation(origNeighbor, origCorner) !== expectedNeighborOrientation) return false
  const normalAxis = segOrientation === 'H' ? 1 : 0
  const origDelta = origCorner[normalAxis] - origNeighbor[normalAxis]
  if (Math.abs(origDelta) <= LANE_EPS) return false
  const currNeighbor = work[neighborIndex]
  const nextDelta = targetCoord - currNeighbor[normalAxis]
  const nextLen = Math.abs(nextDelta)
  if (Math.sign(nextDelta) !== Math.sign(origDelta) || nextLen < MIN_LEG_LEN) return false
  const neighborSegIdx = side === 'start' ? cornerIndex - 1 : cornerIndex
  const stubInfo = committedStubs.get(neighborSegIdx)
  if (stubInfo) {
    const { required } = computeStubAndRequired(nextLen, stubInfo.needStartStub, stubInfo.needEndStub)
    if (nextLen < required) return false
  }
  return true
}

export function applySegmentTargets(
  pts: [number, number][],
  targets: Map<number, { orientation: Orientation; targetCoord: number }>
): [number, number][] | null {
  if (pts.length < 2 || targets.size === 0) return null
  const work: [number, number][] = pts.map(([x, y]) => [x, y])
  const segCount = pts.length - 1
  const activeTargets = new Map<number, { orientation: Orientation; targetCoord: number }>()
  const committedStubs = new Map<number, CommittedStubInfo>()

  const orderedSegs = Array.from(targets.entries()).sort((a, b) => a[0] - b[0])
  for (const [segIdx, target] of orderedSegs) {
    const { orientation, targetCoord } = target
    const normalAxis = orientation === 'H' ? 1 : 0
    const spanAxis = orientation === 'H' ? 0 : 1
    const origCoord = (pts[segIdx][normalAxis] + pts[segIdx + 1][normalAxis]) / 2
    if (Math.abs(targetCoord - origCoord) <= LANE_EPS) continue

    const shiftStart = canShiftCorner(pts, work, segIdx, orientation, targetCoord, 'start', committedStubs)
    const shiftEnd = canShiftCorner(pts, work, segIdx + 1, orientation, targetCoord, 'end', committedStubs)
    const needStartStub = !shiftStart
    const needEndStub = !shiftEnd
    const spanLen = Math.abs(work[segIdx + 1][spanAxis] - work[segIdx][spanAxis])
    if (needStartStub || needEndStub) {
      const { required } = computeStubAndRequired(spanLen, needStartStub, needEndStub)
      if (spanLen < required) continue
      committedStubs.set(segIdx, { needStartStub, needEndStub })
    }

    if (shiftStart) work[segIdx][normalAxis] = targetCoord
    if (shiftEnd) work[segIdx + 1][normalAxis] = targetCoord
    activeTargets.set(segIdx, target)
  }

  if (activeTargets.size === 0) return null

  const out: [number, number][] = [[work[0][0], work[0][1]]]
  const pushPoint = (pt: [number, number]) => {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > LANE_EPS) {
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
