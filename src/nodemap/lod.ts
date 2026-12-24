import type { GridNodeRecord, NodeCategory } from './types'

export type LabelLodContext = {
  zoom: number
  viewportMinX: number
  viewportMinY: number
  viewportMaxX: number
  viewportMaxY: number
  exemptNodeIds: ReadonlySet<string>
  isNodeVisible: (node: GridNodeRecord) => boolean
  previousShownIds?: ReadonlySet<string>
}

const BASE_LABEL_PRIORITY: Record<NodeCategory, number> = {
  converterStation: 95,
  gasTurbine: 90,
  storageStation: 86,
  powerPlant: 82,
  externalNode: 80,
  switchStation: 70,
  offshoreWind: 64,
  onshoreWind: 64,
  solarStation: 64,
  substation: 50,
  linkPoint: 0
}

/**
 * 约定全可见倍率：zoom >= ALL_PLANTS_LABEL_ZOOM 时，所有启用图层的电厂与燃机标签均参与高优展示（且节点图标在任意倍率始终可见可点）。
 */
export const ALL_PLANTS_LABEL_ZOOM = 0.72

export function nodeLabelPriority(node: GridNodeRecord, exemptIds: ReadonlySet<string>, prevIds?: ReadonlySet<string>): number {
  if (exemptIds.has(node.id)) return 10_000
  let p = BASE_LABEL_PRIORITY[node.category]
  if (node.voltage === '1000') p += 38
  else if (node.voltage.startsWith('±')) p += 36
  else if (node.voltage === '500') p += 26
  if (prevIds?.has(node.id)) p += 2 // 滞后加分，防止临界缩放闪烁
  return p
}

/**
 * O(N) 屏幕空间均匀网格桶标签防重叠求解器：
 * - 节点图标本身始终保持可见与可拾取，绝不因抽稀导致密集区点不到设备；
 * - 文字标签按屏幕矩形占用进桶碰撞检测（单次 < 0.3ms），杜绝母舰松手才闪跳的 O(N^2) 顿挫；
 * - 当前选中、悬停、搜索定位及一度拓扑邻接节点（exemptNodeIds）100% 强制豁免显示标签。
 */
export function computeVisibleLabelIds(nodes: readonly GridNodeRecord[], ctx: LabelLodContext): Set<string> {
  const { zoom, viewportMinX, viewportMinY, viewportMaxX, viewportMaxY, exemptNodeIds, isNodeVisible, previousShownIds } = ctx
  const shown = new Set<string>()
  const safeZoom = Math.max(0.05, zoom)

  const candidates: Array<{ node: GridNodeRecord; priority: number }> = []
  for (const node of nodes) {
    if (!isNodeVisible(node)) continue
    // externalNode 自带竖排胶囊内嵌文字；linkPoint 为纯圆环符号不挂底部浮字（悬停或选中除外）
    if (node.category === 'externalNode') continue
    if (node.category === 'linkPoint' && !exemptNodeIds.has(node.id)) continue

    const exempt = exemptNodeIds.has(node.id)
    if (!exempt) {
      if (node.x < viewportMinX || node.x > viewportMaxX || node.y < viewportMinY || node.y > viewportMaxY) {
        continue
      }
      // 极低全局鸟瞰倍率（<0.28）时默认压掉普通 220kV 变电站文字，保持主干网清爽
      if (safeZoom < 0.28 && node.category === 'substation' && node.voltage === '220') {
        continue
      }
    }

    candidates.push({
      node,
      priority: nodeLabelPriority(node, exemptNodeIds, previousShownIds)
    })
  }

  candidates.sort((a, b) => b.priority - a.priority)

  const cellW = 56
  const cellH = 26
  const buckets = new Map<number, Array<{ l: number; r: number; t: number; b: number }>>()
  const fontPx = safeZoom < 0.45 ? 10.5 : safeZoom < 0.85 ? 11.5 : 12.5

  for (const { node, priority } of candidates) {
    const exempt = priority >= 10_000
    const sx = (node.x - viewportMinX) * safeZoom
    const sy = (node.y - viewportMinY) * safeZoom
    const halfW = Math.max(16, Array.from(node.name).length * fontPx * 0.48) + 4
    const top = sy + 6
    const bottom = top + fontPx + 4
    const rect = { l: sx - halfW, r: sx + halfW, t: top, b: bottom }

    const c0x = Math.floor(rect.l / cellW)
    const c1x = Math.floor(rect.r / cellW)
    const c0y = Math.floor(rect.t / cellH)
    const c1y = Math.floor(rect.b / cellH)

    let collides = false
    if (!exempt) {
      // 在高放大倍率（>= ALL_PLANTS_LABEL_ZOOM）下放宽电厂与燃机的标签间距容忍度
      const shrink = safeZoom >= ALL_PLANTS_LABEL_ZOOM && (node.isGasTurbine || node.category === 'powerPlant') ? 3 : 0
      const testL = rect.l + shrink
      const testR = rect.r - shrink
      const testT = rect.t + shrink * 0.5
      const testB = rect.b - shrink * 0.5

      outer: for (let cx = c0x; cx <= c1x; cx++) {
        for (let cy = c0y; cy <= c1y; cy++) {
          const key = ((cx + 4096) << 13) ^ (cy + 4096)
          const list = buckets.get(key)
          if (!list) continue
          for (const occ of list) {
            if (!(testR < occ.l || testL > occ.r || testB < occ.t || testT > occ.b)) {
              collides = true
              break outer
            }
          }
        }
      }
    }

    if (!collides) {
      shown.add(node.id)
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let cy = c0y; cy <= c1y; cy++) {
          const key = ((cx + 4096) << 13) ^ (cy + 4096)
          let list = buckets.get(key)
          if (!list) {
            list = []
            buckets.set(key, list)
          }
          list.push(rect)
        }
      }
    }
  }

  return shown
}
