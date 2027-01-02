import {
  DEVICE_FONT_SIZE,
  estimateDslTextWidth,
  type LayoutItem
} from '#core/dsl/layoutModel'
import type { DslBusDecl, ParsedDslAst } from '#core/dsl/types'

export type LayoutGraphData = {
  items: LayoutItem[]
  itemById: Map<string, LayoutItem>
  itemByNodeId: Map<string, LayoutItem>
  dummyIdsByEdgeIdx: Map<number, string[]>
  downNeighbors: Map<string, string[]>
  upNeighbors: Map<string, string[]>
  itemBusNeighbors: Map<string, string[]>
  busConnectedItems: Map<string, string[]>
}

export function buildLayoutGraph(
  ast: ParsedDslAst,
  couplerIds: ReadonlySet<string>,
  busById: ReadonlyMap<string, DslBusDecl>,
  tierById: ReadonlyMap<string, number>,
  sectionByNodeId: ReadonlyMap<string, number>,
  dimsByDeviceId: ReadonlyMap<string, [number, number]>
): LayoutGraphData {
  const dir = ast.direction
  const items: LayoutItem[] = []
  const itemById = new Map<string, LayoutItem>()
  const itemByNodeId = new Map<string, LayoutItem>()
  let declCounter = 0

  for (const dev of ast.devices) {
    if (couplerIds.has(dev.id)) continue
    const [rotW, rotH] = dimsByDeviceId.get(dev.id)!
    const labelW = estimateDslTextWidth(dev.label, DEVICE_FONT_SIZE)
    const extentNeg = dir === 'tb' ? Math.ceil(rotW / 2) : Math.ceil(rotH / 2)
    const extentPos =
      dir === 'tb'
        ? Math.ceil(rotW / 2) + 10 + labelW
        : Math.ceil(rotH / 2) + 20 + DEVICE_FONT_SIZE

    const item: LayoutItem = {
      itemId: `node:${dev.id}`,
      kind: 'device',
      nodeId: dev.id,
      tier: tierById.get(dev.id) ?? 0,
      section: sectionByNodeId.get(dev.id) ?? 0,
      declOrder: declCounter++,
      extentNeg,
      extentPos
    }
    items.push(item)
    itemById.set(item.itemId, item)
    itemByNodeId.set(dev.id, item)
  }

  const dummyIdsByEdgeIdx = new Map<number, string[]>()
  ast.edges.forEach((edge, eIdx) => {
    if (edge.isTieWire || couplerIds.has(edge.from.nodeId) || couplerIds.has(edge.to.nodeId)) return
    const tFrom = tierById.get(edge.from.nodeId) ?? 0
    const tTo = tierById.get(edge.to.nodeId) ?? 0
    if (Math.abs(tTo - tFrom) <= 1) return
    const sec = sectionByNodeId.get(edge.from.nodeId) ?? sectionByNodeId.get(edge.to.nodeId) ?? 0
    const chainIds: string[] = []
    const step = tTo > tFrom ? 1 : -1
    for (let t = tFrom + step; t !== tTo; t += step) {
      const dummyId = `dummy:${eIdx}:${t}`
      const dummyItem: LayoutItem = {
        itemId: dummyId,
        kind: 'dummy',
        edgeIndex: eIdx,
        tier: t,
        section: sec,
        declOrder: declCounter++,
        extentNeg: 24,
        extentPos: 24
      }
      items.push(dummyItem)
      itemById.set(dummyId, dummyItem)
      chainIds.push(dummyId)
    }
    dummyIdsByEdgeIdx.set(eIdx, chainIds)
  })

  const downNeighbors = new Map<string, string[]>()
  const upNeighbors = new Map<string, string[]>()
  const itemBusNeighbors = new Map<string, string[]>()
  const busConnectedItems = new Map<string, string[]>()

  for (const it of items) {
    downNeighbors.set(it.itemId, [])
    upNeighbors.set(it.itemId, [])
    itemBusNeighbors.set(it.itemId, [])
  }
  for (const b of ast.buses) busConnectedItems.set(b.id, [])

  ast.edges.forEach((edge, eIdx) => {
    if (edge.isTieWire) return
    const uId = edge.from.nodeId
    const vId = edge.to.nodeId
    if (couplerIds.has(uId) || couplerIds.has(vId)) return
    const dummies = dummyIdsByEdgeIdx.get(eIdx) ?? []
    const seq: Array<{ kind: 'bus'; busId: string } | { kind: 'item'; itemId: string }> = [
      busById.has(uId) ? { kind: 'bus', busId: uId } : { kind: 'item', itemId: `node:${uId}` },
      ...dummies.map(dId => ({ kind: 'item' as const, itemId: dId })),
      busById.has(vId) ? { kind: 'bus', busId: vId } : { kind: 'item', itemId: `node:${vId}` }
    ]
    for (let k = 0; k < seq.length - 1; k++) {
      const a = seq[k]
      const b = seq[k + 1]
      if (a.kind === 'item' && b.kind === 'item') {
        const ta = itemById.get(a.itemId)!.tier
        const tb = itemById.get(b.itemId)!.tier
        if (ta < tb) {
          downNeighbors.get(a.itemId)?.push(b.itemId)
          upNeighbors.get(b.itemId)?.push(a.itemId)
        } else if (tb < ta) {
          downNeighbors.get(b.itemId)?.push(a.itemId)
          upNeighbors.get(a.itemId)?.push(b.itemId)
        }
      } else if (a.kind === 'bus' && b.kind === 'item') {
        itemBusNeighbors.get(b.itemId)?.push(a.busId)
        busConnectedItems.get(a.busId)?.push(b.itemId)
      } else if (a.kind === 'item' && b.kind === 'bus') {
        itemBusNeighbors.get(a.itemId)?.push(b.busId)
        busConnectedItems.get(b.busId)?.push(a.itemId)
      }
    }
  })

  return {
    items,
    itemById,
    itemByNodeId,
    dummyIdsByEdgeIdx,
    downNeighbors,
    upNeighbors,
    itemBusNeighbors,
    busConnectedItems
  }
}
