import type { IObject } from '@/dxCanvas'
import { createPoint, emptyProject, type Drawing, type Entity, type Point } from '@/monitor/model'
import { EDGE_CATEGORY_LABELS, NODE_CATEGORY_LABELS } from './parser'
import { NODE_MAP_THEMES, nodeVisualRadius } from './theme'
import type { GridDataset, GridEdgeRecord, GridNodeRecord, TideRegimeKey } from './types'

export type ExportSubgraphOptions = {
  /** 指定中心节点导出其 1~2 度邻域子图；未指定时导出当前提供的节点与线路子集 */
  focusNodeId?: string
  hops?: 1 | 2
  regime?: TideRegimeKey
  theme?: 'dark' | 'light'
}

/**
 * 将节点地图（推荐局部一度/二度拓扑子图，或自定义筛选子集）无损转换为标准 DX v2 Drawing 工程 JSON：
 * - 所有导出的线路均标记 userData.role = 'drawing'，严格遵循架构不变量（地理线路交叉不触发电气网络合并与跨线跳弧）；
 * - 有实测潮流的线路自动生成对应 DX 设备实体、测点与流动动效绑定规则，在 DX 编辑器与运行查看器中可直接二次编辑与播放！
 */
export function convertGridToDxDrawing(dataset: GridDataset, options: ExportSubgraphOptions = {}): {
  drawing: Drawing
  exportedNodeCount: number
  exportedEdgeCount: number
} {
  const regime = options.regime ?? 'sp'
  const palette = NODE_MAP_THEMES[options.theme ?? 'dark']
  const hops = options.hops ?? 1

  let targetNodes: GridNodeRecord[]
  let targetEdges: GridEdgeRecord[]

  if (options.focusNodeId && dataset.nodeById.has(options.focusNodeId)) {
    const keepNodes = new Set<string>([options.focusNodeId])
    let frontier = [options.focusNodeId]
    for (let step = 0; step < hops; step++) {
      const next: string[] = []
      for (const nid of frontier) {
        const n = dataset.nodeById.get(nid)
        if (!n) continue
        for (const peerId of n.neighborNodeIds) {
          if (!keepNodes.has(peerId)) {
            keepNodes.add(peerId)
            next.push(peerId)
          }
        }
      }
      frontier = next
    }
    targetNodes = dataset.renderableNodes.filter(n => keepNodes.has(n.id))
    targetEdges = dataset.edges.filter(e =>
      e.resolvedStartNodeIds.some(id => keepNodes.has(id)) &&
      e.resolvedEndNodeIds.some(id => keepNodes.has(id))
    )
  } else {
    targetNodes = dataset.renderableNodes
    targetEdges = dataset.edges
  }

  const focusNode = options.focusNodeId ? dataset.nodeById.get(options.focusNodeId) : undefined
  const title = focusNode
    ? `${focusNode.name} · ${hops}度拓扑子图 (${dataset.name})`
    : dataset.name

  const project = emptyProject(title)
  project.background = palette.boardFill
  project.description = `由 DX 电网节点地图导出 · 含 ${targetNodes.length} 座厂站、${targetEdges.length} 条线路（基准工况：${regime.toUpperCase()}）。注意：转换后仅保留当前基准工况静态快照与模拟测点，完整六工况切换请在节点地图模式查看。`

  const sourceId = project.sources[0].id
  const entities: Entity[] = []
  const points: Point[] = []
  const children: IObject[] = []

  for (const node of targetNodes) {
    const entityId = `nm-node-${node.id}`
    entities.push({
      id: entityId,
      code: `N${node.id.padStart(4, '0')}`,
      name: node.name,
      kind: NODE_CATEGORY_LABELS[node.category],
      voltage: node.voltageLabel,
      location: node.zone
    })
  }

  let index = 1
  for (const edge of targetEdges) {
    const edgeStyle = palette.edges[edge.category]
    const entityId = `nm-edge-${edge.id}`
    entities.push({
      id: entityId,
      code: `L${edge.id.padStart(4, '0')}`,
      name: edge.name,
      kind: EDGE_CATEGORY_LABELS[edge.category],
      voltage: edge.voltageLabel,
      location: `${edge.fromLabel} → ${edge.toLabel}`
    })

    const mw = edge.hasTide ? edge.tide[regime] : null
    if (mw !== null) {
      points.push(
        createPoint(entityId, sourceId, {
          id: `pt-flow-${edge.id}`,
          key: `grid.edge.${edge.id}.${regime}`,
          name: `${edge.name} · 潮流有功`,
          unit: 'MW',
          precision: 1,
          simulation: {
            mode: 'constant',
            value: mw,
            amplitude: 0,
            periodSec: 20
          }
        })
      )
    }

    const [x0, y0] = edge.points[0]
    const localPts = edge.points.slice(0, 64).map(([x, y]) => [x - x0, y - y0])
    children.push({
      uuid: `nm-line-obj-${edge.id}`,
      tag: 'Line',
      name: edge.name,
      index: index++,
      position: [x0, y0],
      scale: [1, 1],
      rotate: 0,
      points: localPts,
      style: {
        strokeStyle: edgeStyle.stroke,
        lineWidth: Math.max(2, Number((edgeStyle.width * 0.55).toFixed(1))),
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        role: 'drawing',
        pathKind: localPts.length === 2 ? 'straight' : 'curve',
        entityId
      }
    })
  }

  for (const node of targetNodes) {
    const nTheme = palette.nodes[node.category]
    const r = nodeVisualRadius(node.category, node.voltage, nTheme.radius)
    const entityId = `nm-node-${node.id}`
    children.push({
      uuid: `nm-node-obj-${node.id}`,
      tag: 'Ellipse',
      name: node.name,
      index: index++,
      position: [node.x, node.y],
      scale: [1, 1],
      rotate: 0,
      width: r * 2,
      height: r * 2,
      innerRadius: 0,
      startAngle: 0,
      endAngle: 360,
      style: {
        fillStyle: nTheme.fill,
        strokeStyle: nTheme.stroke,
        lineWidth: 2
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        entityId
      }
    })
    children.push({
      uuid: `nm-label-obj-${node.id}`,
      tag: 'Text',
      name: `${node.name} · 标签`,
      index: index++,
      position: [node.x, node.y + r + 12],
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      text: node.name,
      style: {
        fillStyle: nTheme.labelColor,
        fontSize: 15,
        fontWeight: node.isGasTurbine || node.category === 'converterStation' ? 700 : 500,
        textAlign: 'center',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        entityId
      }
    })
  }

  project.entities = entities
  project.points = points

  return {
    drawing: {
      schemaVersion: 2,
      project,
      children
    },
    exportedNodeCount: targetNodes.length,
    exportedEdgeCount: targetEdges.length
  }
}
