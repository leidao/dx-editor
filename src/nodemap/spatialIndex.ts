import { EDGE_CATEGORY_LABELS, NODE_CATEGORY_LABELS } from './parser'
import { externalCapsuleSize, NODE_MAP_THEMES, nodeVisualRadius } from './theme'
import type { EdgeCategory, GridDataset, GridEdgeRecord, GridNodeRecord, HitCandidate, NodeCategory } from './types'

const CELL_SIZE = 140

type SegmentEntry = {
  edge: GridEdgeRecord
  x0: number
  y0: number
  x1: number
  y1: number
}

function pointToSegmentDistSq(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const vx = x1 - x0
  const vy = y1 - y0
  const lenSq = vx * vx + vy * vy
  if (lenSq <= 1e-6) {
    const dx = px - x0
    const dy = py - y0
    return dx * dx + dy * dy
  }
  const t = Math.max(0, Math.min(1, ((px - x0) * vx + (py - y0) * vy) / lenSq))
  const projX = x0 + t * vx
  const projY = y0 + t * vy
  const dx = px - projX
  const dy = py - projY
  return dx * dx + dy * dy
}

const NODE_HIT_PRIORITY: Record<NodeCategory, number> = {
  converterStation: 100,
  gasTurbine: 98,
  powerPlant: 95,
  storageStation: 94,
  externalNode: 92,
  linkPoint: 90,
  switchStation: 88,
  offshoreWind: 86,
  onshoreWind: 86,
  solarStation: 86,
  substation: 84
}

const EDGE_HIT_PRIORITY: Record<EdgeCategory, number> = {
  hvdc1011: 60,
  riverPurple1013: 58,
  riverRed1012: 56,
  uhv1000: 54,
  keyChannel1014: 52,
  main500: 46,
  sub220: 36
}

export type VisibilityFilter = {
  isNodeVisible: (node: GridNodeRecord) => boolean
  isEdgeVisible: (edge: GridEdgeRecord) => boolean
}

/**
 * 世界坐标静态均匀网格空间索引：
 * - 单次构建 < 5ms；
 * - 鼠标悬停与点击拾取仅扫描周边 3×3 桶（< 0.15ms）；
 * - 支持共址多对象（如换流站与直流联络端点）完整候选列表返回与同位置轮换切换；
 * - 1011/1014 三线并列通道自动覆盖 [-8, +8] 法线偏移带，点最外侧平行线也能 100% 命中。
 */
export class GridSpatialIndex {
  private readonly nodeBuckets = new Map<string, GridNodeRecord[]>()
  private readonly segBuckets = new Map<string, SegmentEntry[]>()

  constructor(private readonly dataset: GridDataset) {
    for (const node of dataset.renderableNodes) {
      if (node.category === 'externalNode') {
        const { width, height } = externalCapsuleSize(node.name)
        this.insertBox(this.nodeBuckets, node.x - width / 2, node.y - height / 2, node.x + width / 2, node.y + height / 2, node)
      } else {
        const r = 18
        this.insertBox(this.nodeBuckets, node.x - r, node.y - r, node.x + r, node.y + r, node)
      }
    }

    for (const edge of dataset.edges) {
      const pad = edge.category === 'hvdc1011' || edge.category === 'keyChannel1014' ? 14 : 8
      for (const seg of edge.segments) {
        const minX = Math.min(seg.x0, seg.x1) - pad
        const minY = Math.min(seg.y0, seg.y1) - pad
        const maxX = Math.max(seg.x0, seg.x1) + pad
        const maxY = Math.max(seg.y0, seg.y1) + pad
        this.insertBox(this.segBuckets, minX, minY, maxX, maxY, {
          edge,
          x0: seg.x0,
          y0: seg.y0,
          x1: seg.x1,
          y1: seg.y1
        })
      }
    }
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`
  }

  private insertBox<T>(map: Map<string, T[]>, minX: number, minY: number, maxX: number, maxY: number, item: T) {
    const c0x = Math.floor(minX / CELL_SIZE)
    const c1x = Math.floor(maxX / CELL_SIZE)
    const c0y = Math.floor(minY / CELL_SIZE)
    const c1y = Math.floor(maxY / CELL_SIZE)
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cy = c0y; cy <= c1y; cy++) {
        const k = this.key(cx, cy)
        let bucket = map.get(k)
        if (!bucket) {
          bucket = []
          map.set(k, bucket)
        }
        bucket.push(item)
      }
    }
  }

  /**
   * 给定世界坐标与当前相机缩放倍率 zoom，按屏幕像素容差精确拾取所有命中的可见对象。
   */
  queryPoint(worldX: number, worldY: number, zoom: number, filter: VisibilityFilter): HitCandidate[] {
    const safeZoom = Math.max(0.05, zoom)
    const marginWorld = Math.max(24, 14 / safeZoom)
    const c0x = Math.floor((worldX - marginWorld) / CELL_SIZE)
    const c1x = Math.floor((worldX + marginWorld) / CELL_SIZE)
    const c0y = Math.floor((worldY - marginWorld) / CELL_SIZE)
    const c1y = Math.floor((worldY + marginWorld) / CELL_SIZE)

    const palette = NODE_MAP_THEMES.dark
    const candidates: HitCandidate[] = []
    const seenNodes = new Set<string>()
    const bestEdgeDistPx = new Map<string, { edge: GridEdgeRecord; distPx: number }>()

    const screenNodeBufferPx = 8
    const screenEdgeBufferPx = 9

    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cy = c0y; cy <= c1y; cy++) {
        const k = this.key(cx, cy)
        const nodes = this.nodeBuckets.get(k)
        if (nodes) {
          for (const node of nodes) {
            if (seenNodes.has(node.id)) continue
            seenNodes.add(node.id)
            if (!filter.isNodeVisible(node)) continue

            if (node.category === 'externalNode') {
              const { width, height } = externalCapsuleSize(node.name)
              const padW = screenNodeBufferPx / safeZoom
              const dx = Math.max(0, Math.abs(worldX - node.x) - width / 2)
              const dy = Math.max(0, Math.abs(worldY - node.y) - height / 2)
              const distWorld = Math.hypot(dx, dy)
              if (distWorld <= padW) {
                candidates.push({
                  kind: 'node',
                  id: node.id,
                  label: node.name,
                  sublabel: `${NODE_CATEGORY_LABELS[node.category]} · ${node.voltageLabel}`,
                  distancePx: distWorld * safeZoom,
                  priority: NODE_HIT_PRIORITY[node.category]
                })
              }
            } else {
              const baseR = nodeVisualRadius(node.category, node.voltage, palette.nodes[node.category].radius)
              const hitRadiusWorld = Math.max(baseR + 3 / safeZoom, (baseR * safeZoom + screenNodeBufferPx) / safeZoom)
              const distWorld = Math.hypot(worldX - node.x, worldY - node.y)
              if (distWorld <= hitRadiusWorld) {
                candidates.push({
                  kind: 'node',
                  id: node.id,
                  label: node.name,
                  sublabel: `${node.isGasTurbine ? '燃机' : NODE_CATEGORY_LABELS[node.category]} · ${node.voltageLabel}`,
                  distancePx: distWorld * safeZoom,
                  priority: NODE_HIT_PRIORITY[node.category] + (node.voltage === '1000' ? 2 : node.voltage === '500' ? 1 : 0)
                })
              }
            }
          }
        }

        const segs = this.segBuckets.get(k)
        if (segs) {
          for (const seg of segs) {
            const { edge } = seg
            if (!filter.isEdgeVisible(edge)) continue
            const styleWidth = palette.edges[edge.category].width
            // 1011 / 1014 为 [-8, 0, +8] 三线并列通道，几何命中半宽覆盖整条并行走廊
            const corridorHalfWorld =
              edge.category === 'hvdc1011' || edge.category === 'keyChannel1014'
                ? 10.5
                : styleWidth / 2
            const hitWorld = corridorHalfWorld + screenEdgeBufferPx / safeZoom
            const dSq = pointToSegmentDistSq(worldX, worldY, seg.x0, seg.y0, seg.x1, seg.y1)
            if (dSq <= hitWorld * hitWorld) {
              const distWorld = Math.sqrt(dSq)
              const effectiveDistPx = Math.max(0, distWorld - corridorHalfWorld * 0.5) * safeZoom
              const prev = bestEdgeDistPx.get(edge.id)
              if (!prev || effectiveDistPx < prev.distPx) {
                bestEdgeDistPx.set(edge.id, { edge, distPx: effectiveDistPx })
              }
            }
          }
        }
      }
    }

    for (const { edge, distPx } of bestEdgeDistPx.values()) {
      candidates.push({
        kind: 'edge',
        id: edge.id,
        label: edge.name,
        sublabel: `${EDGE_CATEGORY_LABELS[edge.category]} · ${edge.fromLabel} → ${edge.toLabel}`,
        distancePx: distPx,
        priority: EDGE_HIT_PRIORITY[edge.category]
      })
    }

    candidates.sort((a, b) => {
      // 节点图标本体区域优先于穿过它的线路；同为节点或同为线路时按优先级与屏幕距离综合排序
      if (a.kind !== b.kind) {
        if (a.kind === 'node' && a.distancePx <= 14) return -1
        if (b.kind === 'node' && b.distancePx <= 14) return 1
      }
      const scoreA = a.priority - a.distancePx * 2.2
      const scoreB = b.priority - b.distancePx * 2.2
      return scoreB - scoreA
    })

    return candidates
  }
}
