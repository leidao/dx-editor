import {
  MIN_BBOX_CLEARANCE_PX,
  snap10,
  snapUp10,
  type LayoutItem
} from '#core/dsl/layoutModel'
import type { LayoutGraphData } from '#core/dsl/layoutTiers'

export type SectionChainResult = {
  tierBuckets: Map<number, LayoutItem[]>
  chainIdByItem: Map<string, number>
  chainMembers: Map<number, LayoutItem[]>
  chainCoord: Map<number, number>
}

/**
 * 在单个 Section 内执行上下双向重心排序、1:1 串联支路锁列与多轮防碰撞居中对齐。
 */
export function solveSectionChains(
  sec: number,
  secItems: readonly LayoutItem[],
  maxTier: number,
  sectionStartCoord: number,
  defaultPitch: number,
  graph: LayoutGraphData
): SectionChainResult {
  const { itemById, upNeighbors, downNeighbors, itemBusNeighbors, busConnectedItems } = graph
  const tierBuckets = new Map<number, LayoutItem[]>()
  for (let t = 0; t <= maxTier; t++) tierBuckets.set(t, [])
  for (const it of secItems) {
    tierBuckets.get(it.tier)!.push(it)
  }

  const orderRank = new Map<string, number>()
  for (let t = 0; t <= maxTier; t++) {
    tierBuckets.get(t)!.forEach((it, idx) => orderRank.set(it.itemId, idx))
  }

  for (let sweep = 0; sweep < 3; sweep++) {
    for (let t = 1; t <= maxTier; t++) {
      const list = tierBuckets.get(t)!
      if (list.length <= 1) continue
      const bary = new Map<string, number>()
      list.forEach((it, idx) => {
        const ups = (upNeighbors.get(it.itemId) ?? []).filter(
          id => itemById.get(id)?.section === sec
        )
        if (ups.length > 0) {
          const avg = ups.reduce((acc, id) => acc + (orderRank.get(id) ?? 0), 0) / ups.length
          bary.set(it.itemId, avg)
        } else {
          bary.set(it.itemId, idx)
        }
      })
      list.sort((a, b) => {
        const diff = (bary.get(a.itemId) ?? 0) - (bary.get(b.itemId) ?? 0)
        return Math.abs(diff) > 1e-6 ? diff : a.declOrder - b.declOrder
      })
      list.forEach((it, idx) => orderRank.set(it.itemId, idx))
    }

    for (let t = maxTier - 1; t >= 0; t--) {
      const list = tierBuckets.get(t)!
      if (list.length <= 1) continue
      const bary = new Map<string, number>()
      list.forEach((it, idx) => {
        const downs = (downNeighbors.get(it.itemId) ?? []).filter(
          id => itemById.get(id)?.section === sec
        )
        if (downs.length > 0) {
          const avg = downs.reduce((acc, id) => acc + (orderRank.get(id) ?? 0), 0) / downs.length
          bary.set(it.itemId, avg)
        } else {
          bary.set(it.itemId, idx)
        }
      })
      list.sort((a, b) => {
        const diff = (bary.get(a.itemId) ?? 0) - (bary.get(b.itemId) ?? 0)
        return Math.abs(diff) > 1e-6 ? diff : a.declOrder - b.declOrder
      })
      list.forEach((it, idx) => orderRank.set(it.itemId, idx))
    }
  }

  const chainIdByItem = new Map<string, number>()
  const chainMembers = new Map<number, LayoutItem[]>()
  let nextChainId = 1

  for (let t = 0; t <= maxTier; t++) {
    for (const it of tierBuckets.get(t)!) {
      let cId = chainIdByItem.get(it.itemId)
      if (cId === undefined) {
        cId = nextChainId++
        chainIdByItem.set(it.itemId, cId)
        chainMembers.set(cId, [it])
      }
      const downs = (downNeighbors.get(it.itemId) ?? []).filter(
        id => itemById.get(id)?.section === sec && itemById.get(id)?.tier === it.tier + 1
      )
      if (downs.length === 1) {
        const childId = downs[0]
        const childUps = (upNeighbors.get(childId) ?? []).filter(
          id => itemById.get(id)?.section === sec
        )
        if (childUps.length === 1 && !chainIdByItem.has(childId)) {
          chainIdByItem.set(childId, cId)
          chainMembers.get(cId)!.push(itemById.get(childId)!)
        }
      }
    }
  }

  const chainExtentNeg = new Map<number, number>()
  const chainExtentPos = new Map<number, number>()
  for (const [cId, members] of chainMembers.entries()) {
    let neg = 0
    let pos = 0
    for (const m of members) {
      neg = Math.max(neg, m.extentNeg)
      pos = Math.max(pos, m.extentPos)
    }
    chainExtentNeg.set(cId, neg)
    chainExtentPos.set(cId, pos)
  }

  const minPairGap = (leftItem: LayoutItem, rightItem: LayoutItem): number => {
    const cL = chainIdByItem.get(leftItem.itemId)!
    const cR = chainIdByItem.get(rightItem.itemId)!
    const req =
      (chainExtentPos.get(cL) ?? leftItem.extentPos) +
      (chainExtentNeg.get(cR) ?? rightItem.extentNeg) +
      MIN_BBOX_CLEARANCE_PX
    return Math.max(defaultPitch, snapUp10(req))
  }

  const chainCoord = new Map<number, number>()
  for (const [cId] of chainMembers.entries()) {
    const minNeg = chainExtentNeg.get(cId) ?? 40
    chainCoord.set(cId, snap10(Math.max(sectionStartCoord, sectionStartCoord + minNeg - 40)))
  }

  for (let pass = 0; pass < chainMembers.size + 2; pass++) {
    let updated = false
    for (let t = 0; t <= maxTier; t++) {
      const list = tierBuckets.get(t)!
      for (let i = 0; i < list.length - 1; i++) {
        const leftIt = list[i]
        const rightIt = list[i + 1]
        const cL = chainIdByItem.get(leftIt.itemId)!
        const cR = chainIdByItem.get(rightIt.itemId)!
        if (cL === cR) continue
        const needed = (chainCoord.get(cL) ?? sectionStartCoord) + minPairGap(leftIt, rightIt)
        if ((chainCoord.get(cR) ?? 0) < needed) {
          chainCoord.set(cR, snap10(needed))
          updated = true
        }
      }
    }
    if (!updated) break
  }

  const allChainIds = [...chainMembers.keys()]
  for (let round = 0; round < 6; round++) {
    const order = round % 2 === 0 ? [...allChainIds].reverse() : allChainIds
    for (const cId of order) {
      const members = chainMembers.get(cId)!
      const peerCoords: number[] = []

      for (const m of members) {
        for (const nbId of [
          ...(upNeighbors.get(m.itemId) ?? []),
          ...(downNeighbors.get(m.itemId) ?? [])
        ]) {
          const nbChain = chainIdByItem.get(nbId)
          if (nbChain !== undefined && nbChain !== cId) {
            peerCoords.push(chainCoord.get(nbChain)!)
          }
        }
        for (const busId of itemBusNeighbors.get(m.itemId) ?? []) {
          const busPeers = (busConnectedItems.get(busId) ?? [])
            .map(id => chainIdByItem.get(id))
            .filter((oc): oc is number => oc !== undefined && oc !== cId)
          for (const oc of busPeers) {
            peerCoords.push(chainCoord.get(oc)!)
          }
        }
      }

      if (peerCoords.length === 0) continue
      const desired = snap10(peerCoords.reduce((a, b) => a + b, 0) / peerCoords.length)

      let lo = snap10(sectionStartCoord)
      let hi = Infinity
      for (const m of members) {
        const list = tierBuckets.get(m.tier)!
        const idx = list.indexOf(m)
        if (idx > 0) {
          const prevIt = list[idx - 1]
          const prevC = chainIdByItem.get(prevIt.itemId)!
          lo = Math.max(lo, (chainCoord.get(prevC) ?? lo) + minPairGap(prevIt, m))
        }
        if (idx >= 0 && idx < list.length - 1) {
          const nextIt = list[idx + 1]
          const nextC = chainIdByItem.get(nextIt.itemId)!
          hi = Math.min(hi, (chainCoord.get(nextC) ?? hi) - minPairGap(m, nextIt))
        }
      }

      if (lo <= hi) {
        const clamped = snap10(Math.max(lo, Math.min(hi, desired)))
        if (clamped >= lo && clamped <= hi) {
          chainCoord.set(cId, clamped)
        }
      }
    }
  }

  return { tierBuckets, chainIdByItem, chainMembers, chainCoord }
}
