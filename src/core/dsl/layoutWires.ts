import {
  makeDeterministicUuid,
  simplifyOrthogonalPoints,
  WIRE_COLOR,
  type EdgePortAssignment,
  type LayoutItem,
  type PlacedBus,
  type PlacedDevice
} from '#core/dsl/layoutModel'
import { createOrthoRoutingContext } from '#core/dsl/layoutOrthoRoute'
import type { ParsedDslAst, PortDir } from '#core/dsl/types'
import { round3 } from '#core/symbol/imageSafety'
import type { WireConnection } from '#core/topology/wireData'
import type { IObject } from '#core/types'

/**
 * 逐边生成标准正交导线 Line 对象（完整绑定 userData.connections.{start, end}）。
 */
export function instantiateWires(
  ast: ParsedDslAst,
  maxTier: number,
  tierById: ReadonlyMap<string, number>,
  itemById: ReadonlyMap<string, LayoutItem>,
  itemByNodeId: ReadonlyMap<string, LayoutItem>,
  dummyIdsByEdgeIdx: ReadonlyMap<number, string[]>,
  itemCoord: ReadonlyMap<string, number>,
  tierPrimaryCoord: readonly number[],
  tierHalfPrimary: readonly number[],
  placedDevices: ReadonlyMap<string, PlacedDevice>,
  busSpanMap: ReadonlyMap<string, PlacedBus>,
  edgePorts: readonly EdgePortAssignment[],
  usedCountByPort: ReadonlyMap<string, number[]>,
  initialUuidSeq: number,
  children: IObject[]
): void {
  const dir = ast.direction
  let uuidSeq = initialUuidSeq
  const { allocateBusTap, routeSingleSegmentOrtho } = createOrthoRoutingContext(
    dir,
    ast.buses,
    maxTier,
    tierPrimaryCoord,
    tierHalfPrimary,
    itemByNodeId,
    usedCountByPort
  )

  ast.edges.forEach((edge, eIdx) => {
    const uId = edge.from.nodeId
    const vId = edge.to.nodeId
    const uDev = placedDevices.get(uId)
    const vDev = placedDevices.get(vId)
    const uBus = busSpanMap.get(uId)
    const vBus = busSpanMap.get(vId)

    let startPt: [number, number]
    let startDir: PortDir | undefined
    let startConn: WireConnection

    let endPt: [number, number]
    let endDir: PortDir | undefined
    let endConn: WireConnection

    const uPort = uDev ? uDev.ports[edgePorts[eIdx].fromPortIdx ?? 0] : undefined
    const vPort = vDev ? vDev.ports[edgePorts[eIdx].toPortIdx ?? 0] : undefined

    if (uDev && uPort) {
      startPt = [uPort.worldX, uPort.worldY]
      startDir = uPort.worldDir
      startConn = { targetId: uDev.uuid, portIndex: uPort.index }
    } else if (uBus) {
      let tieEnd: 'min' | 'max' | undefined
      if (edge.isTieWire && vDev) {
        const busMid = (uBus.spanStart + uBus.spanEnd) / 2
        const couplerCross = dir === 'tb' ? vDev.cx : vDev.cy
        tieEnd = couplerCross >= busMid ? 'max' : 'min'
      }
      const preferred = vPort
        ? dir === 'tb'
          ? vPort.worldX
          : vPort.worldY
        : vBus
          ? (vBus.spanStart + vBus.spanEnd) / 2
          : (uBus.spanStart + uBus.spanEnd) / 2
      const tap = allocateBusTap(uBus, preferred, tieEnd)
      startPt = tap.point
      startConn = tap.conn
    } else {
      return
    }

    if (vDev && vPort) {
      endPt = [vPort.worldX, vPort.worldY]
      endDir = vPort.worldDir
      endConn = { targetId: vDev.uuid, portIndex: vPort.index }
    } else if (vBus) {
      let tieEnd: 'min' | 'max' | undefined
      if (edge.isTieWire && uDev) {
        const busMid = (vBus.spanStart + vBus.spanEnd) / 2
        const couplerCross = dir === 'tb' ? uDev.cx : uDev.cy
        tieEnd = couplerCross <= busMid ? 'min' : 'max'
      }
      const preferred = uPort
        ? dir === 'tb'
          ? uPort.worldX
          : uPort.worldY
        : dir === 'tb'
          ? startPt[0]
          : startPt[1]
      const tap = allocateBusTap(vBus, preferred, tieEnd)
      endPt = tap.point
      endConn = tap.conn
    } else {
      return
    }

    const dummies = dummyIdsByEdgeIdx.get(eIdx) ?? []
    const tFrom = tierById.get(uId) ?? 0
    const tTo = tierById.get(vId) ?? 0

    let worldPoints: [number, number][]
    if (dummies.length === 0) {
      worldPoints = routeSingleSegmentOrtho(
        startPt,
        startDir,
        uDev,
        endPt,
        endDir,
        vDev,
        Math.min(tFrom, tTo),
        edge.isTieWire
      )
    } else {
      const waypoints: Array<{ pt: [number, number]; tier: number }> = []
      for (const dId of dummies) {
        const dItem = itemById.get(dId)!
        const cross = itemCoord.get(dId)!
        const prim = tierPrimaryCoord[dItem.tier]
        waypoints.push({
          pt: dir === 'tb' ? [cross, prim] : [prim, cross],
          tier: dItem.tier
        })
      }

      const forwardDir: PortDir =
        dir === 'tb' ? (tTo >= tFrom ? 'down' : 'up') : tTo >= tFrom ? 'right' : 'left'
      const backwardDir: PortDir =
        dir === 'tb' ? (tTo >= tFrom ? 'up' : 'down') : tTo >= tFrom ? 'left' : 'right'

      const combined: [number, number][] = []
      const seg0 = routeSingleSegmentOrtho(
        startPt,
        startDir,
        uDev,
        waypoints[0].pt,
        backwardDir,
        undefined,
        Math.min(tFrom, waypoints[0].tier),
        false
      )
      combined.push(...seg0)

      for (let w = 0; w < waypoints.length - 1; w++) {
        const segMid = routeSingleSegmentOrtho(
          waypoints[w].pt,
          forwardDir,
          undefined,
          waypoints[w + 1].pt,
          backwardDir,
          undefined,
          Math.min(waypoints[w].tier, waypoints[w + 1].tier),
          false
        )
        combined.push(...segMid.slice(1))
      }

      const lastWp = waypoints[waypoints.length - 1]
      const segLast = routeSingleSegmentOrtho(
        lastWp.pt,
        forwardDir,
        undefined,
        endPt,
        endDir,
        vDev,
        Math.min(lastWp.tier, tTo),
        false
      )
      combined.push(...segLast.slice(1))
      worldPoints = simplifyOrthogonalPoints(combined)
    }

    if (worldPoints.length < 2) {
      worldPoints = [startPt, endPt]
    } else {
      worldPoints[0] = startPt
      worldPoints[worldPoints.length - 1] = endPt
    }

    const [originX, originY] = startPt
    const lastIdx = worldPoints.length - 1
    const localPoints: [number, number][] = worldPoints.map(([wx, wy], idx) => {
      if (idx === 0) return [0, 0]
      if (idx === lastIdx) return [wx - originX, wy - originY]
      const lx =
        wx === originX ? 0 : wx === endPt[0] ? endPt[0] - originX : round3(wx - originX)
      const ly =
        wy === originY ? 0 : wy === endPt[1] ? endPt[1] - originY : round3(wy - originY)
      return [lx, ly]
    })

    const wireUuid = makeDeterministicUuid('dsl-wire', uuidSeq, `${uId}-${vId}`)
    uuidSeq++

    children.push({
      tag: 'Line',
      uuid: wireUuid,
      name: `导线 · ${uId} → ${vId}`,
      index: 0,
      position: [originX, originY],
      scale: [1, 1],
      rotate: 0,
      points: localPoints,
      style: {
        strokeStyle: WIRE_COLOR,
        lineWidth: 3,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        role: 'wire',
        connections: {
          start: startConn,
          end: endConn
        }
      }
    })
  })
}
