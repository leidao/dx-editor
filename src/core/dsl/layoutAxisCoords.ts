import { solveSectionChains } from '#core/dsl/layoutChainOrder'
import {
  BUS_FONT_SIZE,
  BUS_OVERHANG_PX,
  DEFAULT_COL_PITCH_TB,
  DEFAULT_ROW_PITCH_LR,
  DEFAULT_TIER_GAP_LR,
  DEFAULT_TIER_GAP_TB,
  DEVICE_FONT_SIZE,
  estimateDslTextWidth,
  MIN_BUS_SPAN_PX,
  snap10,
  snapUp10,
  TIE_CORRIDOR_MIN_PX,
  TRACK_SPACING_PX,
  type CouplerPlacementInfo,
  type PlacedBus,
  type TieChainGroup
} from '#core/dsl/layoutModel'
import type { LayoutGraphData } from '#core/dsl/layoutTiers'
import type { DslBusDecl, DslDeviceDecl, ParsedDslAst } from '#core/dsl/types'

export type SolvedAxisCoords = {
  itemCoord: Map<string, number>
  busSpanMap: Map<string, PlacedBus>
  couplerPlacementInfo: CouplerPlacementInfo[]
  tierPrimaryCoord: number[]
  tierHalfPrimary: number[]
}

export function solveAxisCoordinates(
  ast: ParsedDslAst,
  maxTier: number,
  sectionCount: number,
  tieGroups: readonly TieChainGroup[],
  couplerIds: ReadonlySet<string>,
  busById: ReadonlyMap<string, DslBusDecl>,
  deviceById: ReadonlyMap<string, DslDeviceDecl>,
  tierById: ReadonlyMap<string, number>,
  sectionByNodeId: ReadonlyMap<string, number>,
  dimsByDeviceId: ReadonlyMap<string, [number, number]>,
  graph: LayoutGraphData
): SolvedAxisCoords {
  const dir = ast.direction
  const { items, itemById, dummyIdsByEdgeIdx, busConnectedItems } = graph
  const itemCoord = new Map<string, number>()
  const busSpanMap = new Map<string, PlacedBus>()
  const defaultPitch = dir === 'tb' ? DEFAULT_COL_PITCH_TB : DEFAULT_ROW_PITCH_LR
  let sectionStartCoord = 140

  const busesBySection = new Map<number, DslBusDecl[]>()
  for (let s = 0; s < sectionCount; s++) busesBySection.set(s, [])
  for (const b of ast.buses) {
    const s = sectionByNodeId.get(b.id) ?? 0
    if (!busesBySection.has(s)) busesBySection.set(s, [])
    busesBySection.get(s)!.push(b)
  }

  const couplerAfterSection = new Map<number, DslDeviceDecl>()
  for (const group of tieGroups) {
    for (let i = 0; i < group.busIds.length - 1; i++) {
      const leftBus = group.busIds[i]
      const couplerId = group.couplersByLeftBus.get(leftBus)
      const sec = sectionByNodeId.get(leftBus)
      if (couplerId && sec !== undefined && deviceById.has(couplerId)) {
        couplerAfterSection.set(sec, deviceById.get(couplerId)!)
      }
    }
  }

  const couplerPlacementInfo: CouplerPlacementInfo[] = []

  for (let sec = 0; sec < sectionCount; sec++) {
    const secItems = items.filter(it => it.section === sec)
    const secBuses = busesBySection.get(sec) ?? []
    if (secItems.length === 0 && secBuses.length === 0) continue

    const { tierBuckets, chainIdByItem, chainMembers, chainCoord } = solveSectionChains(
      sec,
      secItems,
      maxTier,
      sectionStartCoord,
      defaultPitch,
      graph
    )

    for (const [cId, members] of chainMembers.entries()) {
      const coord = chainCoord.get(cId) ?? sectionStartCoord
      for (const m of members) itemCoord.set(m.itemId, coord)
    }

    let sectionRightBound = sectionStartCoord
    for (const it of secItems) {
      const c = itemCoord.get(it.itemId) ?? sectionStartCoord
      sectionRightBound = Math.max(sectionRightBound, c + it.extentPos)
    }

    for (const bus of secBuses) {
      const busTier = tierById.get(bus.id) ?? 0
      const connected = (busConnectedItems.get(bus.id) ?? [])
        .map(id => itemCoord.get(id))
        .filter((v): v is number => v !== undefined)

      const labelW = estimateDslTextWidth(bus.label, BUS_FONT_SIZE)
      const minSpan = Math.max(MIN_BUS_SPAN_PX, snapUp10(labelW + 40))

      let spanStart: number
      let spanEnd: number
      if (connected.length > 0) {
        spanStart = snap10(Math.min(...connected) - BUS_OVERHANG_PX)
        spanEnd = snap10(Math.max(...connected) + BUS_OVERHANG_PX)
      } else {
        spanStart = snap10(sectionStartCoord)
        spanEnd = snap10(sectionStartCoord + minSpan)
      }

      if (spanEnd - spanStart < minSpan) {
        const center = snap10((spanStart + spanEnd) / 2)
        const half = snapUp10(minSpan / 2)
        spanStart = center - half
        spanEnd = center + half
      }

      const sameTierItems = tierBuckets.get(busTier) ?? []
      for (const stItem of sameTierItems) {
        const stCoord = itemCoord.get(stItem.itemId) ?? 0
        const stLeft = stCoord - stItem.extentNeg
        const stRight = stCoord + stItem.extentPos
        if (stCoord >= (spanStart + spanEnd) / 2 && stLeft < spanEnd + 40) {
          const shift = snapUp10(spanEnd + 40 - stLeft)
          const targetChain = chainIdByItem.get(stItem.itemId)!
          for (const [otherCid, members] of chainMembers.entries()) {
            if ((chainCoord.get(otherCid) ?? 0) >= (chainCoord.get(targetChain) ?? 0)) {
              const nextVal = (chainCoord.get(otherCid) ?? 0) + shift
              chainCoord.set(otherCid, nextVal)
              for (const m of members) itemCoord.set(m.itemId, nextVal)
            }
          }
        } else if (stCoord < (spanStart + spanEnd) / 2 && stRight > spanStart - 40) {
          const shift = snapUp10(stRight + 40 - spanStart)
          spanStart += shift
          spanEnd += shift
        }
      }

      busSpanMap.set(bus.id, {
        decl: bus,
        uuid: '',
        direction: dir,
        fixedCoord: 0,
        spanStart,
        spanEnd
      })
      sectionRightBound = Math.max(sectionRightBound, spanEnd)
    }

    for (const it of secItems) {
      const c = itemCoord.get(it.itemId) ?? sectionStartCoord
      sectionRightBound = Math.max(sectionRightBound, c + it.extentPos)
    }

    const coupler = couplerAfterSection.get(sec)
    if (coupler) {
      const [cRotW, cRotH] = dimsByDeviceId.get(coupler.id)!
      const couplerSpan = dir === 'tb' ? cRotW : cRotH
      const couplerLabelW = estimateDslTextWidth(coupler.label, DEVICE_FONT_SIZE)
      const corridorSpan = Math.max(
        TIE_CORRIDOR_MIN_PX,
        snapUp10(
          Math.max(couplerSpan + 80, (dir === 'tb' ? couplerLabelW : DEVICE_FONT_SIZE * 2) + 56)
        )
      )

      const tieDecl = ast.ties.find(t => t.couplerId === coupler.id)!
      const leftBusPlaced = busSpanMap.get(tieDecl.busAId)
      const leftAnchorEnd = leftBusPlaced
        ? Math.max(leftBusPlaced.spanEnd, snap10(sectionRightBound - 20))
        : snap10(sectionRightBound)
      if (leftBusPlaced && leftAnchorEnd > leftBusPlaced.spanEnd) {
        leftBusPlaced.spanEnd = leftAnchorEnd
      }
      const couplerCenter = snap10(leftAnchorEnd + corridorSpan / 2)
      const nextBusStart = snap10(leftAnchorEnd + corridorSpan)

      couplerPlacementInfo.push({
        couplerDecl: coupler,
        leftBusId: tieDecl.busAId,
        rightBusId: tieDecl.busBId,
        couplerCoord: couplerCenter,
        tier: tierById.get(coupler.id) ?? 0
      })
      sectionStartCoord = snap10(nextBusStart + BUS_OVERHANG_PX)
    } else {
      sectionStartCoord = snapUp10(sectionRightBound + 100)
    }
  }

  for (const info of couplerPlacementInfo) {
    const leftBus = busSpanMap.get(info.leftBusId)
    const rightBus = busSpanMap.get(info.rightBusId)
    if (leftBus && rightBus) {
      const halfCorridor = info.couplerCoord - leftBus.spanEnd
      const targetRightStart = snap10(info.couplerCoord + halfCorridor)
      if (rightBus.spanStart > targetRightStart) rightBus.spanStart = targetRightStart
    }
  }

  let globalMinCross = Infinity
  for (const it of items) globalMinCross = Math.min(globalMinCross, (itemCoord.get(it.itemId) ?? 0) - it.extentNeg)
  for (const b of busSpanMap.values()) globalMinCross = Math.min(globalMinCross, b.spanStart)
  if (Number.isFinite(globalMinCross) && globalMinCross < 60) {
    const shift = snapUp10(80 - globalMinCross)
    for (const [k, v] of itemCoord.entries()) itemCoord.set(k, v + shift)
    for (const b of busSpanMap.values()) { b.spanStart += shift; b.spanEnd += shift }
    for (const info of couplerPlacementInfo) info.couplerCoord += shift
  }

  const corridorCrossCount = new Array<number>(Math.max(1, maxTier)).fill(0)
  ast.edges.forEach((edge, eIdx) => {
    if (edge.isTieWire || couplerIds.has(edge.from.nodeId) || couplerIds.has(edge.to.nodeId)) return
    const uId = edge.from.nodeId
    const vId = edge.to.nodeId
    const dummies = dummyIdsByEdgeIdx.get(eIdx) ?? []
    const seqIds = [
      busById.has(uId) ? `bus:${uId}` : `node:${uId}`,
      ...dummies,
      busById.has(vId) ? `bus:${vId}` : `node:${vId}`
    ]
    for (let k = 0; k < seqIds.length - 1; k++) {
      const aKey = seqIds[k]
      const bKey = seqIds[k + 1]
      const ta = aKey.startsWith('bus:') ? (tierById.get(aKey.slice(4)) ?? 0) : (itemById.get(aKey)?.tier ?? 0)
      const tb = bKey.startsWith('bus:') ? (tierById.get(bKey.slice(4)) ?? 0) : (itemById.get(bKey)?.tier ?? 0)
      const cIdx = Math.min(ta, tb)
      if (cIdx < 0 || cIdx >= corridorCrossCount.length) continue
      const ca = aKey.startsWith('bus:') ? null : (itemCoord.get(aKey) ?? 0)
      const cb = bKey.startsWith('bus:') ? null : (itemCoord.get(bKey) ?? 0)
      if (ca === null || cb === null || Math.abs(ca - cb) > 1 || dir === 'lr') {
        corridorCrossCount[cIdx] += 1
      }
    }
  })

  const tierHalfPrimary = new Array<number>(maxTier + 1).fill(20)
  for (const dev of ast.devices) {
    const t = tierById.get(dev.id) ?? 0
    const [rotW, rotH] = dimsByDeviceId.get(dev.id)!
    if (dir === 'tb') {
      tierHalfPrimary[t] = Math.max(tierHalfPrimary[t], Math.ceil(rotH / 2))
    } else {
      const labelW = estimateDslTextWidth(dev.label, DEVICE_FONT_SIZE)
      tierHalfPrimary[t] = Math.max(tierHalfPrimary[t], Math.ceil(Math.max(rotW / 2, labelW / 2)))
    }
  }

  const tierPrimaryCoord = new Array<number>(maxTier + 1).fill(0)
  tierPrimaryCoord[0] = snap10(Math.max(100, tierHalfPrimary[0] + 60))
  const baseTierGap = dir === 'tb' ? DEFAULT_TIER_GAP_TB : DEFAULT_TIER_GAP_LR
  for (let t = 0; t < maxTier; t++) {
    const tracksReserve = Math.max(0, corridorCrossCount[t] - 1) * TRACK_SPACING_PX + 56
    const minNeeded = tierHalfPrimary[t] + tierHalfPrimary[t + 1] + Math.max(72, tracksReserve)
    tierPrimaryCoord[t + 1] = snap10(tierPrimaryCoord[t] + Math.max(baseTierGap, snapUp10(minNeeded)))
  }

  return { itemCoord, busSpanMap, couplerPlacementInfo, tierPrimaryCoord, tierHalfPrimary }
}
