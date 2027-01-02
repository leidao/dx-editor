import {
  simplifyOrthogonalPoints,
  TRACK_SPACING_PX,
  type LayoutItem,
  type PlacedBus,
  type PlacedDevice
} from '#core/dsl/layoutModel'
import type { DslBusDecl, DslDirection, PortDir } from '#core/dsl/types'
import { round3, round6 } from '#core/symbol/imageSafety'
import type { WireConnection } from '#core/topology/wireData'

export type OrthoRoutingContext = {
  allocateBusTap: (
    bus: PlacedBus,
    preferredCross: number,
    isTieEnd?: 'min' | 'max'
  ) => { point: [number, number]; conn: WireConnection }
  routeSingleSegmentOrtho: (
    p1: [number, number],
    dir1: PortDir | undefined,
    dev1: PlacedDevice | undefined,
    p2: [number, number],
    dir2: PortDir | undefined,
    dev2: PlacedDevice | undefined,
    corridorTier: number,
    isTieWire?: boolean
  ) => [number, number][]
}

/**
 * 构建正交布线与母线比例挂点分配状态机（16px 独立走廊轨道错位，0 共线重叠）。
 */
export function createOrthoRoutingContext(
  dir: DslDirection,
  buses: readonly DslBusDecl[],
  maxTier: number,
  tierPrimaryCoord: readonly number[],
  tierHalfPrimary: readonly number[],
  itemByNodeId: ReadonlyMap<string, LayoutItem>,
  usedCountByPort: ReadonlyMap<string, number[]>
): OrthoRoutingContext {
  const corridorTrackUsed = new Array<number>(Math.max(1, maxTier + 1)).fill(0)
  const busTapUsedCoords = new Map<string, number[]>()
  for (const b of buses) busTapUsedCoords.set(b.id, [])

  let sideBypassCounter = 0
  const startBackwardsCountByDev = new Map<string, number>()

  const allocateCorridorTrack = (tierLo: number): number => {
    const safeTier = Math.max(0, Math.min(maxTier - 1, tierLo))
    const idx = corridorTrackUsed[safeTier]++
    const pA = tierPrimaryCoord[safeTier] + tierHalfPrimary[safeTier]
    const pB = tierPrimaryCoord[safeTier + 1] - tierHalfPrimary[safeTier + 1]
    const center = Math.round((pA + pB) / 2)
    const signedStep =
      idx === 0 ? 0 : idx % 2 === 1 ? Math.ceil(idx / 2) : -Math.ceil(idx / 2)
    return center + signedStep * TRACK_SPACING_PX
  }

  const allocateBusTap = (
    bus: PlacedBus,
    preferredCross: number,
    isTieEnd?: 'min' | 'max'
  ): { point: [number, number]; conn: WireConnection } => {
    let tapCross: number
    if (isTieEnd === 'min') {
      tapCross = bus.spanStart
    } else if (isTieEnd === 'max') {
      tapCross = bus.spanEnd
    } else {
      const margin = Math.min(24, Math.max(8, (bus.spanEnd - bus.spanStart) * 0.08))
      tapCross = Math.max(bus.spanStart + margin, Math.min(bus.spanEnd - margin, preferredCross))
      const used = busTapUsedCoords.get(bus.decl.id)!
      let shiftTry = 0
      while (used.some(u => Math.abs(u - tapCross) < 12) && shiftTry < 12) {
        shiftTry++
        const delta =
          (shiftTry % 2 === 1 ? 1 : -1) * Math.ceil(shiftTry / 2) * TRACK_SPACING_PX
        const cand = Math.max(
          bus.spanStart + margin,
          Math.min(bus.spanEnd - margin, preferredCross + delta)
        )
        if (!used.some(u => Math.abs(u - cand) < 12)) {
          tapCross = cand
          break
        }
      }
      used.push(tapCross)
    }

    const spanLen = round3(bus.spanEnd - bus.spanStart)
    const totalSpan = Math.max(1, spanLen)
    const ratio = round6(Math.max(0, Math.min(1, (tapCross - bus.spanStart) / totalSpan)))
    const exactCross = bus.spanStart + ratio * spanLen
    const point: [number, number] =
      dir === 'tb' ? [exactCross, bus.fixedCoord] : [bus.fixedCoord, exactCross]
    return {
      point,
      conn: {
        targetId: bus.uuid,
        segmentIndex: 0,
        ratio
      }
    }
  }

  const routeSingleSegmentOrtho = (
    p1: [number, number],
    dir1: PortDir | undefined,
    dev1: PlacedDevice | undefined,
    p2: [number, number],
    dir2: PortDir | undefined,
    dev2: PlacedDevice | undefined,
    corridorTier: number,
    isTieWire?: boolean
  ): [number, number][] => {
    if (isTieWire && (Math.abs(p1[1] - p2[1]) < 1e-3 || Math.abs(p1[0] - p2[0]) < 1e-3)) {
      return [p1, p2]
    }

    if (dir === 'tb') {
      const goingDown = p2[1] >= p1[1]
      const startBackwards = (goingDown && dir1 === 'up') || (!goingDown && dir1 === 'down')
      const endBackwards = (goingDown && dir2 === 'down') || (!goingDown && dir2 === 'up')
      const startSideways = dir1 === 'left' || dir1 === 'right'
      const endSideways = dir2 === 'left' || dir2 === 'right'

      if (
        !startBackwards &&
        !endBackwards &&
        !startSideways &&
        !endSideways &&
        Math.abs(p1[0] - p2[0]) < 1e-3
      ) {
        return [p1, p2]
      }

      const pts: [number, number][] = [p1]
      let curX = p1[0]
      let curY = p1[1]

      if (startBackwards && dev1) {
        const portShared =
          (usedCountByPort.get(dev1.decl.id)?.[0] ?? 0) > 1 && dev1.ports.length === 1
        const backSeq = startBackwardsCountByDev.get(dev1.decl.id) ?? 0
        startBackwardsCountByDev.set(dev1.decl.id, backSeq + 1)

        if (portShared && backSeq === 0) {
          const bypassX = round3(dev1.bounds.minX - 16 - (sideBypassCounter++ % 3) * 12)
          pts.push([bypassX, curY])
          curX = bypassX
        } else if (portShared && backSeq === 1) {
          const rightExtent = itemByNodeId.get(dev1.decl.id)?.extentPos ?? dev1.rotW / 2 + 120
          const bypassX = round3(dev1.cx + rightExtent + 12)
          pts.push([bypassX, curY])
          curX = bypassX
        } else {
          const outY = round3(curY + (dir1 === 'up' ? -16 : 16) - backSeq * 12)
          const bypassX = round3(dev1.bounds.minX - 16 - (sideBypassCounter++ % 3) * 12)
          pts.push([curX, outY], [bypassX, outY])
          curX = bypassX
          curY = outY
        }
      } else if (startSideways) {
        const outX = round3(curX + (dir1 === 'left' ? -20 : 20))
        pts.push([outX, curY])
        curX = outX
      }

      let endEntryX = p2[0]
      let endEntryY = p2[1]
      const tailPts: [number, number][] = []

      if (endBackwards && dev2) {
        const outY = round3(p2[1] + (dir2 === 'up' ? -16 : 16))
        const bypassX = round3(dev2.bounds.minX - 16 - (sideBypassCounter++ % 3) * 12)
        endEntryX = bypassX
        endEntryY = outY
        tailPts.push([bypassX, outY], [p2[0], outY], p2)
      } else if (endSideways) {
        const outX = round3(p2[0] + (dir2 === 'left' ? -20 : 20))
        endEntryX = outX
        endEntryY = p2[1]
        tailPts.push([outX, p2[1]], p2)
      } else {
        tailPts.push(p2)
      }

      if (Math.abs(curX - endEntryX) < 1e-3) {
        pts.push(...tailPts)
      } else {
        const trackY = allocateCorridorTrack(corridorTier)
        pts.push([curX, trackY], [endEntryX, trackY], [endEntryX, endEntryY], ...tailPts)
      }
      return simplifyOrthogonalPoints(pts)
    }

    const goingRight = p2[0] >= p1[0]
    const startBackwards = (goingRight && dir1 === 'left') || (!goingRight && dir1 === 'right')
    const endBackwards = (goingRight && dir2 === 'right') || (!goingRight && dir2 === 'left')
    const startVertical = dir1 === 'up' || dir1 === 'down'
    const endVertical = dir2 === 'up' || dir2 === 'down'

    if (
      !startBackwards &&
      !endBackwards &&
      !startVertical &&
      !endVertical &&
      Math.abs(p1[1] - p2[1]) < 1e-3
    ) {
      return [p1, p2]
    }

    const pts: [number, number][] = [p1]
    let curX = p1[0]
    let curY = p1[1]

    if (startBackwards && dev1) {
      const outX = round3(curX + (dir1 === 'left' ? -16 : 16))
      const bypassY = round3(dev1.bounds.minY - 16 - (sideBypassCounter++ % 3) * 12)
      pts.push([outX, curY], [outX, bypassY])
      curX = outX
      curY = bypassY
    } else if (startVertical) {
      const outY = round3(curY + (dir1 === 'up' ? -18 : 18))
      pts.push([curX, outY])
      curY = outY
    }

    let endEntryX = p2[0]
    let endEntryY = p2[1]
    const tailPts: [number, number][] = []

    if (endBackwards && dev2) {
      const outX = round3(p2[0] + (dir2 === 'left' ? -16 : 16))
      const bypassY = round3(dev2.bounds.minY - 16 - (sideBypassCounter++ % 3) * 12)
      endEntryX = outX
      endEntryY = bypassY
      tailPts.push([outX, bypassY], [outX, p2[1]], p2)
    } else if (endVertical) {
      const outY = round3(p2[1] + (dir2 === 'up' ? -18 : 18))
      endEntryX = p2[0]
      endEntryY = outY
      tailPts.push([p2[0], outY], p2)
    } else {
      tailPts.push(p2)
    }

    if (Math.abs(curY - endEntryY) < 1e-3) {
      pts.push(...tailPts)
    } else {
      const trackX = allocateCorridorTrack(corridorTier)
      pts.push([trackX, curY], [trackX, endEntryY], [endEntryX, endEntryY], ...tailPts)
    }
    return simplifyOrthogonalPoints(pts)
  }

  return { allocateBusTap, routeSingleSegmentOrtho }
}
