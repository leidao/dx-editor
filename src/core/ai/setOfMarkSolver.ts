import type { LeaderSegment, PixelRect } from '#core/ai/setOfMarkTypes'
import type { DocIndex } from '#core/doc/types'
import { boxesOverlap, type WorldAabb } from '#core/geometry/bounds2d'
import { applyAffineToPoint, getAnchorWorldMatrix } from '#core/geometry/transform2d'
import type { IObject } from '#core/types'

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function rectToAabb(r: PixelRect): WorldAabb {
  return {
    minX: r.x,
    minY: r.y,
    maxX: r.x + r.width,
    maxY: r.y + r.height,
    cx: r.x + r.width / 2,
    cy: r.y + r.height / 2,
    width: r.width,
    height: r.height
  }
}

export function overlapArea(a: WorldAabb, b: WorldAabb): number {
  const ix = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
  const iy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
  return ix > 0 && iy > 0 ? ix * iy : 0
}

/** 计算两个轴对齐矩形的交并比 IoU（无交集时严格为 0） */
export function computeBoxIoU(a: WorldAabb, b: WorldAabb): number {
  const inter = overlapArea(a, b)
  if (inter <= 1e-9) return 0
  const union = Math.max(0, a.width) * Math.max(0, a.height) + Math.max(0, b.width) * Math.max(0, b.height) - inter
  return union > 1e-9 ? inter / union : 0
}

function segmentIntersectsRect(
  x0: number, y0: number, x1: number, y1: number,
  minX: number, minY: number, maxX: number, maxY: number
): boolean {
  let t0 = 0, t1 = 1
  const p = [x0 - x1, x1 - x0, y0 - y1, y1 - y0]
  const q = [x0 - minX, maxX - x0, y0 - minY, maxY - y0]
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false
    } else {
      const r = q[i] / p[i]
      if (p[i] < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t0 <= t1
}

/** 精确判断多段折线（母线/导线）的任意实际线段（含半线宽）是否与目标包围盒相交 */
export function polylineOverlapsWorldAabb(
  index: DocIndex,
  lineRecord: IObject,
  lineCoarseBox: WorldAabb,
  targetBox: WorldAabb
): boolean {
  if (!boxesOverlap(lineCoarseBox, targetBox, 0)) return false
  const pts = Array.isArray(lineRecord.points) ? lineRecord.points : []
  const mat = getAnchorWorldMatrix(index, lineRecord.uuid)
  if (!mat || pts.length < 2) return false
  const rawLw = lineRecord.style?.lineWidth
  const pad = typeof rawLw === 'number' && rawLw > 0 ? rawLw / 2 : 1.5
  let prev = applyAffineToPoint(mat, Number(pts[0][0]) || 0, Number(pts[0][1]) || 0)
  for (let i = 1; i < pts.length; i++) {
    const cur = applyAffineToPoint(mat, Number(pts[i][0]) || 0, Number(pts[i][1]) || 0)
    if (
      segmentIntersectsRect(
        prev[0], prev[1], cur[0], cur[1],
        targetBox.minX - pad, targetBox.minY - pad, targetBox.maxX + pad, targetBox.maxY + pad
      )
    ) {
      return true
    }
    prev = cur
  }
  return false
}

export function estimateBadgePixelSize(label: string): [number, number] {
  return [Math.max(20, 8 + Math.max(1, label.length) * 7), 18]
}

interface CandidatePose {
  readonly rect: PixelRect
  readonly aabb: WorldAabb
  readonly ring: number
  readonly leader?: LeaderSegment
}

function buildLeaderBetween(badge: WorldAabb, target: WorldAabb): LeaderSegment {
  const toX = clamp(badge.cx, target.minX, target.maxX)
  const toY = clamp(badge.cy, target.minY, target.maxY)
  const fromX = clamp(toX, badge.minX, badge.maxX)
  const fromY = clamp(toY, badge.minY, badge.maxY)
  return {
    fromX: Math.round(fromX * 10) / 10,
    fromY: Math.round(fromY * 10) / 10,
    toX: Math.round(toX * 10) / 10,
    toY: Math.round(toY * 10) / 10
  }
}

function generateBadgeCandidates(visTarget: WorldAabb, bw: number, bh: number, isLabelTarget: boolean): CandidatePose[] {
  const out: CandidatePose[] = []
  const push = (x: number, y: number, ring: number, withLeader: boolean) => {
    const rect: PixelRect = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, width: bw, height: bh }
    const aabb = rectToAabb(rect)
    out.push({ rect, aabb, ring, ...(withLeader ? { leader: buildLeaderBetween(aabb, visTarget) } : {}) })
  }
  const m0 = 2
  push(visTarget.minX, visTarget.minY - bh - m0, 0, false)
  push(visTarget.maxX - bw, visTarget.minY - bh - m0, 0, false)
  push(visTarget.cx - bw / 2, visTarget.minY - bh - m0, 0, false)
  push(visTarget.minX - bw - m0, visTarget.minY, 0, false)
  push(visTarget.maxX + m0, visTarget.minY, 0, false)
  push(visTarget.minX, visTarget.maxY + m0, 0, false)
  push(visTarget.maxX - bw, visTarget.maxY + m0, 0, false)
  push(visTarget.cx - bw / 2, visTarget.maxY + m0, 0, false)
  push(visTarget.minX - bw - m0, visTarget.cy - bh / 2, 0, false)
  push(visTarget.maxX + m0, visTarget.cy - bh / 2, 0, false)

  for (const [rIdx, d] of [13, 25].entries()) {
    const ring = rIdx + 1
    push(visTarget.minX - d * 0.5, visTarget.minY - bh - d, ring, true)
    push(visTarget.cx - bw / 2, visTarget.minY - bh - d, ring, true)
    push(visTarget.maxX - bw + d * 0.5, visTarget.minY - bh - d, ring, true)
    push(visTarget.maxX + d, visTarget.minY - bh * 0.3, ring, true)
    push(visTarget.maxX + d, visTarget.cy - bh / 2, ring, true)
    push(visTarget.maxX + d, visTarget.maxY - bh * 0.7, ring, true)
    push(visTarget.maxX - bw + d * 0.5, visTarget.maxY + d, ring, true)
    push(visTarget.cx - bw / 2, visTarget.maxY + d, ring, true)
    push(visTarget.minX - d * 0.5, visTarget.maxY + d, ring, true)
    push(visTarget.minX - bw - d, visTarget.maxY - bh * 0.7, ring, true)
    push(visTarget.minX - bw - d, visTarget.cy - bh / 2, ring, true)
    push(visTarget.minX - bw - d, visTarget.minY - bh * 0.3, ring, true)
  }

  if (!isLabelTarget && (visTarget.width > bw * 3 || visTarget.height > bh * 3)) {
    push(visTarget.minX + 3, visTarget.minY + 3, 2, false)
    push(visTarget.maxX - bw - 3, visTarget.minY + 3, 2, false)
  }
  return out
}

/** 为单个目标求解与所有已放置角标严格 IoU = 0 且不遮挡文字核心的最优角标位置 */
export function solveSingleBadgePlacement(params: {
  readonly targetImgBox: WorldAabb
  readonly badgeWidth: number
  readonly badgeHeight: number
  readonly imageWidth: number
  readonly imageHeight: number
  readonly isLabelTarget: boolean
  readonly placedBadges: readonly WorldAabb[]
  readonly textImgBoxes: readonly WorldAabb[]
  readonly primaryImgBoxes: readonly WorldAabb[]
}): { readonly rect: PixelRect; readonly aabb: WorldAabb; readonly leader?: LeaderSegment } | null {
  const { targetImgBox, badgeWidth, badgeHeight, imageWidth, imageHeight, isLabelTarget, placedBadges, textImgBoxes, primaryImgBoxes } = params
  const pad = 2
  const visMinX = clamp(targetImgBox.minX, pad, Math.max(pad, imageWidth - pad))
  const visMaxX = clamp(targetImgBox.maxX, visMinX, Math.max(visMinX, imageWidth - pad))
  const visMinY = clamp(targetImgBox.minY, pad, Math.max(pad, imageHeight - pad))
  const visMaxY = clamp(targetImgBox.maxY, visMinY, Math.max(visMinY, imageHeight - pad))
  const visTarget: WorldAabb = {
    minX: visMinX, minY: visMinY, maxX: visMaxX, maxY: visMaxY,
    cx: (visMinX + visMaxX) / 2, cy: (visMinY + visMaxY) / 2,
    width: visMaxX - visMinX, height: visMaxY - visMinY
  }

  const candidates = generateBadgeCandidates(visTarget, badgeWidth, badgeHeight, isLabelTarget)
  let best: CandidatePose | null = null
  let bestScore = Infinity

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    const b = c.aabb
    if (b.minX < 1 || b.minY < 1 || b.maxX > imageWidth - 1 || b.maxY > imageHeight - 1) continue
    let clashes = false
    for (let j = 0; j < placedBadges.length; j++) {
      if (boxesOverlap(b, placedBadges[j], 1)) {
        clashes = true
        break
      }
    }
    if (clashes) continue
    if (isLabelTarget && overlapArea(b, visTarget) > 0.5) continue

    let cost = c.ring * 14 + i * 0.25
    for (let t = 0; t < textImgBoxes.length; t++) {
      const ov = overlapArea(b, textImgBoxes[t])
      if (ov > 0) cost += 120 + ov * 2.5
    }
    for (let p = 0; p < primaryImgBoxes.length; p++) {
      const ov = overlapArea(b, primaryImgBoxes[p])
      if (ov > 0) cost += 12 + ov * 0.3
    }
    if (cost < bestScore) {
      bestScore = cost
      best = c
      if (cost < 1) break
    }
  }
  return best ? { rect: best.rect, aabb: best.aabb, ...(best.leader ? { leader: best.leader } : {}) } : null
}

export function projectWorldBoxToImage(
  box: WorldAabb, vpMinX: number, vpMinY: number, scaleX: number, scaleY: number
): WorldAabb {
  const minX = (box.minX - vpMinX) * scaleX
  const minY = (box.minY - vpMinY) * scaleY
  const maxX = (box.maxX - vpMinX) * scaleX
  const maxY = (box.maxY - vpMinY) * scaleY
  return {
    minX, minY, maxX, maxY,
    cx: (minX + maxX) / 2, cy: (minY + maxY) / 2,
    width: maxX - minX, height: maxY - minY
  }
}
