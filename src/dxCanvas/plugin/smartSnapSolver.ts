import type { Camera } from '../core/Camera'
import type { WorldRect } from '../core/LodPolicy'
import type { Scene } from '../core/Scene'
import { Bounds } from '../math/Bounds'
import type { Object2D } from '../objects/Object2D'

export const SMART_SNAP_MAX_NEIGHBORS = 40
export const SMART_SNAP_DEFAULT_THRESHOLD_PX = 5
export const SMART_SNAP_MAX_GUIDES = 3

export type SnapAxis = 'x' | 'y'
export type SnapGuideKind = 'center' | 'edge' | 'spacing'

export interface SnapGuideLine {
  readonly axis: SnapAxis
  readonly kind: SnapGuideKind
  readonly pos: number
  readonly from: number
  readonly to: number
}

export interface SnapDistanceBadge {
  readonly axis: SnapAxis
  readonly crossPos: number
  readonly from: number
  readonly to: number
  readonly gapWorld: number
  readonly label: string
}

export interface SmartSnapQueryOptions {
  exclude?: ReadonlySet<Object2D | string>
  altKey?: boolean
  mode?: 'move' | 'resize'
  resizeAxes?: { x?: -1 | 0 | 1; y?: -1 | 0 | 1 }
  filter?: (node: Object2D) => boolean
  thresholdPx?: number
}

export interface NeighborBox {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  readonly cx: number
  readonly cy: number
  readonly dist: number
}

const _searchBounds = new Bounds()

function isExcluded(node: Object2D, exclude?: ReadonlySet<Object2D | string>): boolean {
  if (!exclude || exclude.size === 0) return false
  let cur: Object2D | undefined = node
  while (cur && cur.tag !== 'Scene') {
    if (exclude.has(cur) || (cur.uuid && exclude.has(cur.uuid))) return true
    cur = cur.parent as Object2D | undefined
  }
  return false
}

export function queryNearbySnapNeighbors(
  scene: Scene,
  moving: WorldRect,
  maxNeighbors: number,
  opts: SmartSnapQueryOptions
): NeighborBox[] {
  const zoom = Math.max(1e-4, Math.abs(scene.camera.zoom) || 1)
  const vp = scene.viewPort
  const vw = vp.viewportWidth || 1200
  const vh = vp.viewportHeight || 800
  const p0 = scene.getWorldByPage(0, 0)
  const p1 = scene.getWorldByPage(vw, vh)
  const vpMinX = Math.min(p0.x, p1.x), vpMaxX = Math.max(p0.x, p1.x)
  const vpMinY = Math.min(p0.y, p1.y), vpMaxY = Math.max(p0.y, p1.y)

  const maxRadius = Math.min(1536, Math.max(vw, vh) / zoom)
  const mcx = (moving.minX + moving.maxX) * 0.5
  const mcy = (moving.minY + moving.maxY) * 0.5
  _searchBounds.min.set(Math.max(vpMinX, mcx - maxRadius), Math.max(vpMinY, mcy - maxRadius))
  _searchBounds.max.set(Math.min(vpMaxX, mcx + maxRadius), Math.min(vpMaxY, mcy + maxRadius))
  if (_searchBounds.min.x > _searchBounds.max.x || _searchBounds.min.y > _searchBounds.max.y) {
    _searchBounds.min.set(mcx - 512, mcy - 512)
    _searchBounds.max.set(mcx + 512, mcy + 512)
  }

  const rawHits = scene.queryBounds(_searchBounds)
  const collected: NeighborBox[] = []
  const seen = new Set<Object2D>()

  for (let i = 0; i < rawHits.length; i++) {
    let node = rawHits[i]
    if (!node.visible || !node.enableCamera) continue
    while (node.parent && node.parent.tag !== 'Scene' && (node.parent as { hitChildren?: boolean }).hitChildren === false) {
      node = node.parent as Object2D
    }
    if (node.tag === 'Group' || seen.has(node)) continue
    seen.add(node)
    if (isExcluded(node, opts.exclude)) continue
    if (opts.filter && !opts.filter(node)) continue

    const b = node.bounds
    const x0 = b.min.x, y0 = b.min.y, x1 = b.max.x, y1 = b.max.y
    if (!(x0 <= x1 && y0 <= y1 && Number.isFinite(x0) && Number.isFinite(y0))) continue
    if (x1 - x0 < 1 && y1 - y0 < 1) continue

    const cx = (x0 + x1) * 0.5
    const cy = (y0 + y1) * 0.5
    collected.push({ minX: x0, minY: y0, maxX: x1, maxY: y1, cx, cy, dist: Math.abs(cx - mcx) + Math.abs(cy - mcy) })
  }

  collected.sort((a, b) => a.dist - b.dist)
  return collected.length > maxNeighbors ? collected.slice(0, maxNeighbors) : collected
}

export function solveSnapAlignment(
  moving: WorldRect,
  neighbors: readonly NeighborBox[],
  zoom: number,
  threshWorld: number,
  compactMode: boolean,
  opts: SmartSnapQueryOptions
): { dx: number; dy: number; snappedX: boolean; snappedY: boolean; guides: SnapGuideLine[]; badges: SnapDistanceBadge[] } {
  const { minX, minY, maxX, maxY } = moving
  const mw = maxX - minX, mh = maxY - minY
  const mcx = (minX + maxX) * 0.5, mcy = (minY + maxY) * 0.5
  const isResize = opts.mode === 'resize'
  const rx = opts.resizeAxes?.x ?? 0, ry = opts.resizeAxes?.y ?? 0

  const mFeaturesX: Array<{ val: number; kind: SnapGuideKind }> = isResize
    ? rx < 0 ? [{ val: minX, kind: 'edge' }] : rx > 0 ? [{ val: maxX, kind: 'edge' }] : []
    : [{ val: mcx, kind: 'center' }, { val: minX, kind: 'edge' }, { val: maxX, kind: 'edge' }]
  const mFeaturesY: Array<{ val: number; kind: SnapGuideKind }> = isResize
    ? ry < 0 ? [{ val: minY, kind: 'edge' }] : ry > 0 ? [{ val: maxY, kind: 'edge' }] : []
    : [{ val: mcy, kind: 'center' }, { val: minY, kind: 'edge' }, { val: maxY, kind: 'edge' }]

  let bestX: { dx: number; score: number; guide: SnapGuideLine; extraGuide?: SnapGuideLine; badges?: SnapDistanceBadge[] } | null = null
  let bestY: { dy: number; score: number; guide: SnapGuideLine; extraGuide?: SnapGuideLine; badges?: SnapDistanceBadge[] } | null = null

  for (let i = 0; i < neighbors.length; i++) {
    const n = neighbors[i]
    const nTargetsX: Array<{ val: number; kind: SnapGuideKind }> = [{ val: n.cx, kind: 'center' }, { val: n.minX, kind: 'edge' }, { val: n.maxX, kind: 'edge' }]
    for (const mf of mFeaturesX) {
      for (const nt of nTargetsX) {
        const dx = nt.val - mf.val
        const abs = Math.abs(dx)
        if (abs > threshWorld) continue
        const score = abs + (mf.kind === 'center' && nt.kind === 'center' ? -0.05 / zoom : 0)
        if (!bestX || score < bestX.score) {
          const spanFrom = Math.min(minY, n.minY), spanTo = Math.max(maxY, n.maxY)
          let extraGuide: SnapGuideLine | undefined
          if (!isResize && mf.kind === 'edge' && Math.abs(maxX + dx - n.maxX) < 0.5 / zoom && Math.abs(minX + dx - n.minX) < 0.5 / zoom) {
            const otherPos = Math.abs(nt.val - n.minX) < 1e-3 ? n.maxX : n.minX
            extraGuide = { axis: 'x', kind: 'edge', pos: otherPos, from: spanFrom, to: spanTo }
          }
          bestX = { dx, score, guide: { axis: 'x', kind: mf.kind === 'center' && nt.kind === 'center' ? 'center' : 'edge', pos: nt.val, from: spanFrom, to: spanTo }, extraGuide }
        }
      }
    }

    const nTargetsY: Array<{ val: number; kind: SnapGuideKind }> = [{ val: n.cy, kind: 'center' }, { val: n.minY, kind: 'edge' }, { val: n.maxY, kind: 'edge' }]
    for (const mf of mFeaturesY) {
      for (const nt of nTargetsY) {
        const dy = nt.val - mf.val
        const abs = Math.abs(dy)
        if (abs > threshWorld) continue
        const score = abs + (mf.kind === 'center' && nt.kind === 'center' ? -0.05 / zoom : 0)
        if (!bestY || score < bestY.score) {
          bestY = {
            dy, score,
            guide: { axis: 'y', kind: mf.kind === 'center' && nt.kind === 'center' ? 'center' : 'edge', pos: nt.val, from: Math.min(minX, n.minX), to: Math.max(maxX, n.maxX) }
          }
        }
      }
    }
  }

  if (!isResize && neighbors.length >= 2) {
    const rowNeighbors = neighbors
      .filter(n => Math.min(maxY, n.maxY) - Math.max(minY, n.minY) > -Math.max(mh, n.maxY - n.minY) * 0.5)
      .sort((a, b) => a.minX - b.minX)
    for (let i = 0; i < rowNeighbors.length - 1; i++) {
      const a = rowNeighbors[i], b = rowNeighbors[i + 1], gap = b.minX - a.maxX
      if (gap >= 4) {
        const label = `${Math.round(gap)}`
        const dxRight = b.maxX + gap - minX
        if (Math.abs(dxRight) <= threshWorld && (!bestX || Math.abs(dxRight) < bestX.score)) {
          bestX = {
            dx: dxRight, score: Math.abs(dxRight),
            guide: { axis: 'y', kind: 'spacing', pos: mcy, from: a.maxX, to: minX + dxRight },
            badges: [
              { axis: 'x', crossPos: mcy, from: a.maxX, to: b.minX, gapWorld: gap, label },
              { axis: 'x', crossPos: mcy, from: b.maxX, to: minX + dxRight, gapWorld: gap, label }
            ]
          }
        }
        const dxLeft = a.minX - gap - maxX
        if (Math.abs(dxLeft) <= threshWorld && (!bestX || Math.abs(dxLeft) < bestX.score)) {
          bestX = {
            dx: dxLeft, score: Math.abs(dxLeft),
            guide: { axis: 'y', kind: 'spacing', pos: mcy, from: maxX + dxLeft, to: b.minX },
            badges: [
              { axis: 'x', crossPos: mcy, from: maxX + dxLeft, to: a.minX, gapWorld: gap, label },
              { axis: 'x', crossPos: mcy, from: a.maxX, to: b.minX, gapWorld: gap, label }
            ]
          }
        }
      }
      if (gap > mw + 8) {
        const midGap = (gap - mw) * 0.5, dxMid = a.maxX + midGap - minX
        if (Math.abs(dxMid) <= threshWorld && (!bestX || Math.abs(dxMid) < bestX.score)) {
          const label = `${Math.round(midGap)}`
          bestX = {
            dx: dxMid, score: Math.abs(dxMid),
            guide: { axis: 'y', kind: 'spacing', pos: mcy, from: a.maxX, to: b.minX },
            badges: [
              { axis: 'x', crossPos: mcy, from: a.maxX, to: minX + dxMid, gapWorld: midGap, label },
              { axis: 'x', crossPos: mcy, from: maxX + dxMid, to: b.minX, gapWorld: midGap, label }
            ]
          }
        }
      }
    }

    const colNeighbors = neighbors
      .filter(n => Math.min(maxX, n.maxX) - Math.max(minX, n.minX) > -Math.max(mw, n.maxX - n.minX) * 0.5)
      .sort((a, b) => a.minY - b.minY)
    for (let i = 0; i < colNeighbors.length - 1; i++) {
      const a = colNeighbors[i], b = colNeighbors[i + 1], gap = b.minY - a.maxY
      if (gap >= 4) {
        const label = `${Math.round(gap)}`
        const dyBottom = b.maxY + gap - minY
        if (Math.abs(dyBottom) <= threshWorld && (!bestY || Math.abs(dyBottom) < bestY.score)) {
          bestY = {
            dy: dyBottom, score: Math.abs(dyBottom),
            guide: { axis: 'x', kind: 'spacing', pos: mcx, from: a.maxY, to: minY + dyBottom },
            badges: [
              { axis: 'y', crossPos: mcx, from: a.maxY, to: b.minY, gapWorld: gap, label },
              { axis: 'y', crossPos: mcx, from: b.maxY, to: minY + dyBottom, gapWorld: gap, label }
            ]
          }
        }
        const dyTop = a.minY - gap - maxY
        if (Math.abs(dyTop) <= threshWorld && (!bestY || Math.abs(dyTop) < bestY.score)) {
          bestY = {
            dy: dyTop, score: Math.abs(dyTop),
            guide: { axis: 'x', kind: 'spacing', pos: mcx, from: maxY + dyTop, to: b.minY },
            badges: [
              { axis: 'y', crossPos: mcx, from: maxY + dyTop, to: a.minY, gapWorld: gap, label },
              { axis: 'y', crossPos: mcx, from: a.maxY, to: b.minY, gapWorld: gap, label }
            ]
          }
        }
      }
    }
  }

  const guides: SnapGuideLine[] = []
  const badges: SnapDistanceBadge[] = []
  if (bestX) {
    guides.push(bestX.guide)
    if (!compactMode && bestX.badges) badges.push(...bestX.badges)
  }
  if (bestY && guides.length < SMART_SNAP_MAX_GUIDES) {
    guides.push(bestY.guide)
    if (!compactMode && bestY.badges) badges.push(...bestY.badges)
  }
  if (bestX?.extraGuide && guides.length < SMART_SNAP_MAX_GUIDES) {
    guides.push(bestX.extraGuide)
  }

  return { dx: bestX ? bestX.dx : 0, dy: bestY ? bestY.dy : 0, snappedX: bestX !== null, snappedY: bestY !== null, guides, badges }
}

export function paintSmartSnapGuides(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  guides: readonly SnapGuideLine[],
  badges: readonly SnapDistanceBadge[],
  compactMode: boolean,
  isDark: boolean
): void {
  if (guides.length === 0) return
  const lineColor = isDark ? '#38bdf8' : '#0e7c6b'
  const spacingColor = isDark ? '#fbbf24' : '#d97706'
  const zoom = camera.zoom || 1
  const camX = camera.position.x, camY = camera.position.y
  const toPageX = (wx: number) => wx * zoom - camX
  const toPageY = (wy: number) => wy * zoom - camY

  ctx.save()
  try {
    for (const g of guides) {
      ctx.strokeStyle = g.kind === 'spacing' ? spacingColor : lineColor
      ctx.lineWidth = 1.15
      ctx.setLineDash(g.kind === 'center' ? [5, 3] : g.kind === 'spacing' ? [2, 2] : [])
      ctx.beginPath()
      if (g.axis === 'x') {
        const px = Math.round(toPageX(g.pos)) + 0.5
        ctx.moveTo(px, toPageY(g.from) - 8)
        ctx.lineTo(px, toPageY(g.to) + 8)
      } else {
        const py = Math.round(toPageY(g.pos)) + 0.5
        ctx.moveTo(toPageX(g.from) - 8, py)
        ctx.lineTo(toPageX(g.to) + 8, py)
      }
      ctx.stroke()
    }

    if (!compactMode && badges.length > 0) {
      ctx.setLineDash([])
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const b of badges) {
        const cx = b.axis === 'x' ? toPageX((b.from + b.to) * 0.5) : toPageX(b.crossPos)
        const cy = b.axis === 'x' ? toPageY(b.crossPos) : toPageY((b.from + b.to) * 0.5)
        const tw = Math.max(20, b.label.length * 6.5 + 8), th = 15
        ctx.fillStyle = isDark ? 'rgba(20, 27, 36, 0.92)' : 'rgba(255, 253, 249, 0.94)'
        ctx.strokeStyle = spacingColor
        ctx.lineWidth = 1
        ctx.fillRect(cx - tw * 0.5, cy - th * 0.5, tw, th)
        ctx.strokeRect(cx - tw * 0.5, cy - th * 0.5, tw, th)
        ctx.fillStyle = spacingColor
        ctx.fillText(b.label, cx, cy + 0.5)
      }
    }
  } finally {
    ctx.restore()
  }
}
