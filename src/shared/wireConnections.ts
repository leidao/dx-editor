import { getLabelAnchor, withLabelAnchor } from '#core/doc/anchor'
import type { Tx } from '#core/doc/types'
import { applyAffineToPoint, getAnchorWorldMatrix } from '#core/geometry/transform2d'
import { isEffectiveBusbar } from '#core/topology/lineRole'
import { Group, Img, Line, Object2D, Vector2 } from '@/dxCanvas'
import {
  getConnectionWorldPoint,
  isBusbar,
  isBusbarConnection,
  type BusbarSegmentChange,
  type WireConnections
} from './wirePortSpatial'

export * from './wirePortSpatial'

/** Keep endpoints on their image ports or busbar segments while retaining every intermediate vertex. */
export function syncWireConnections(tree: Group) {
  const targets = new Map<string, Img | Line>()
  const wires: Line[] = []
  tree.traverse(item => {
    if (item instanceof Img || isBusbar(item)) targets.set(item.uuid, item)
    if (item instanceof Line && item.userData.connections && typeof item.userData.connections === 'object') {
      wires.push(item)
    }
  })
  for (const wire of wires) {
    const connections = wire.userData.connections as WireConnections
    const points = wire.getPoints()
    if (points.length < 2) continue
    let changed = false
    for (const end of ['start', 'end'] as const) {
      const connection = connections[end]
      if (!connection) continue
      if (connection.targetId === wire.uuid) {
        delete connections[end]
        continue
      }
      const position = getConnectionWorldPoint(targets.get(connection.targetId), connection)
      if (!position) {
        delete connections[end]
        continue
      }
      const local = position.applyMatrix3(wire.worldMatrix.clone().invert())
      const index = end === 'start' ? 0 : points.length - 1
      if (points[index][0] !== local.x || points[index][1] !== local.y) {
        points[index] = local.toArray() as [number, number]
        changed = true
      }
    }
    if (!changed) continue
    wire.setPoints(points)
    wire.userData._points = points.map(([x, y]) => {
      const world = new Vector2(x, y).applyMatrix3(wire.worldMatrix)
      return { x: world.x, y: world.y }
    })
  }
  return { targets, wires }
}

/** A copied wire only keeps links to images or busbars copied in the same operation. */
export function remapWireConnections(originals: Object2D[], copies: Object2D[]) {
  const idMap = new Map<string, string>()
  const pairs: [Object2D, Object2D][] = originals.map((item, index) => [item, copies[index]])
  for (let index = 0; index < pairs.length; index++) {
    const [original, copy] = pairs[index]
    idMap.set(original.uuid, copy.uuid)
    if (original instanceof Group && copy instanceof Group) {
      original.children.forEach((child, childIndex) => pairs.push([child, copy.children[childIndex]]))
    }
  }
  for (const [, copy] of pairs) {
    if (!(copy instanceof Line) || !copy.userData.connections) continue
    const connections = copy.userData.connections as WireConnections
    for (const end of ['start', 'end'] as const) {
      const connection = connections[end]
      if (!connection) continue
      const mapped = idMap.get(connection.targetId)
      if (mapped && mapped !== copy.uuid) connection.targetId = mapped
      else delete connections[end]
    }
  }
}

/** 复制宿主与附属标签时重映射克隆标签的 userData.anchor.id；若仅单独复制了标签本身则拆为独立文字防瞬移吸回 */
export function remapCopiedLabelAnchors(originals: Object2D[], copies: Object2D[]): void {
  const idMap = new Map<string, string>()
  const pairs: [Object2D, Object2D][] = originals.map((item, index) => [item, copies[index]])
  for (let index = 0; index < pairs.length; index++) {
    const [original, copy] = pairs[index]
    if (!original || !copy) continue
    idMap.set(original.uuid, copy.uuid)
    if (original instanceof Group && copy instanceof Group) {
      original.children.forEach((child, childIndex) => pairs.push([child, copy.children[childIndex]]))
    }
  }
  for (const [, copy] of pairs) {
    if (!copy) continue
    const anchor = getLabelAnchor(copy)
    if (!anchor) continue
    const mappedHost = idMap.get(anchor.id)
    if (mappedHost && mappedHost !== copy.uuid) {
      copy.userData = withLabelAnchor(copy.userData, {
        id: mappedHost,
        dx: anchor.dx,
        dy: anchor.dy
      })
    } else {
      copy.userData = withLabelAnchor(copy.userData, null)
    }
  }
}

/** Remap wire busbar connections after inserting a midpoint or removing a bend vertex. */
export function remapBusbarSegments(tree: Group, busbar: Line, change: BusbarSegmentChange) {
  if (!isBusbar(busbar)) return
  const points = busbar.getPoints()
  const { type, index } = change
  if (!Number.isInteger(index) || index <= 0) return

  if (type === 'insert') {
    if (index >= points.length - 1) return
    const splitSegment = index - 1
    tree.traverse(item => {
      if (
        !(item instanceof Line) ||
        item === busbar ||
        !item.userData.connections ||
        typeof item.userData.connections !== 'object'
      ) {
        return
      }
      const connections = item.userData.connections as WireConnections
      for (const end of ['start', 'end'] as const) {
        const connection = connections[end]
        if (!isBusbarConnection(connection) || connection.targetId !== busbar.uuid) continue
        if (connection.segmentIndex < splitSegment) continue
        if (connection.segmentIndex > splitSegment) {
          connection.segmentIndex += 1
          continue
        }
        if (connection.ratio <= 0.5) {
          connection.segmentIndex = splitSegment
          connection.ratio = Math.max(0, Math.min(1, connection.ratio * 2))
        } else {
          connection.segmentIndex = index
          connection.ratio = Math.max(0, Math.min(1, (connection.ratio - 0.5) * 2))
        }
      }
    })
    return
  }

  if (type === 'remove') {
    if (index >= points.length) return
    const mergedSegment = index - 1
    const a = new Vector2(points[mergedSegment][0], points[mergedSegment][1]).applyMatrix3(busbar.worldMatrix)
    const b = new Vector2(points[mergedSegment + 1][0], points[mergedSegment + 1][1]).applyMatrix3(
      busbar.worldMatrix
    )
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy

    tree.traverse(item => {
      if (
        !(item instanceof Line) ||
        item === busbar ||
        !item.userData.connections ||
        typeof item.userData.connections !== 'object'
      ) {
        return
      }
      const connections = item.userData.connections as WireConnections
      const wirePoints = item.getPoints()
      for (const end of ['start', 'end'] as const) {
        const connection = connections[end]
        if (!isBusbarConnection(connection) || connection.targetId !== busbar.uuid) continue
        if (connection.segmentIndex < mergedSegment) continue
        if (connection.segmentIndex > index) {
          connection.segmentIndex -= 1
          continue
        }
        let ratio = 0
        if (lenSq > 0 && Number.isFinite(lenSq) && wirePoints.length >= 2) {
          const endpoint = wirePoints[end === 'start' ? 0 : wirePoints.length - 1]
          const world = new Vector2(endpoint[0], endpoint[1]).applyMatrix3(item.worldMatrix)
          const projected = ((world.x - a.x) * dx + (world.y - a.y) * dy) / lenSq
          ratio = Number.isNaN(projected) ? 0 : Math.max(0, Math.min(1, projected))
        }
        connection.segmentIndex = mergedSegment
        connection.ratio = ratio
      }
    })
  }
}

/** 纯数据事务版母线段索引重映射：利用 DocIndex.wiresByBusbar 仅更新关联导线，零全树扫描 */
export function remapBusbarSegmentsInTx(
  tx: Tx,
  busbarUuid: string,
  change: BusbarSegmentChange
): void {
  const busEntry = tx.getEntry(busbarUuid)
  if (!busEntry || !isEffectiveBusbar(busEntry.record)) return
  const points = Array.isArray(busEntry.record.points) ? busEntry.record.points : []
  const { type, index } = change
  if (!Number.isInteger(index) || index <= 0) return
  const incidentWires = [...(tx.index.wiresByBusbar.get(busbarUuid) ?? [])]
  if (incidentWires.length === 0) return

  if (type === 'insert') {
    if (index >= points.length - 1) return
    const splitSegment = index - 1
    for (const wireId of incidentWires) {
      if (wireId === busbarUuid) continue
      const wireRec = tx.get(wireId)
      const rawConn = wireRec?.userData?.connections
      if (!wireRec || !rawConn || typeof rawConn !== 'object') continue
      let mutated = false
      const nextConn: WireConnections = { ...(rawConn as WireConnections) }
      for (const end of ['start', 'end'] as const) {
        const c = nextConn[end]
        if (!isBusbarConnection(c) || c.targetId !== busbarUuid) continue
        if (c.segmentIndex < splitSegment) continue
        if (c.segmentIndex > splitSegment) {
          nextConn[end] = { ...c, segmentIndex: c.segmentIndex + 1 }
          mutated = true
        } else if (c.ratio <= 0.5) {
          nextConn[end] = {
            ...c,
            segmentIndex: splitSegment,
            ratio: Math.max(0, Math.min(1, c.ratio * 2))
          }
          mutated = true
        } else {
          nextConn[end] = {
            ...c,
            segmentIndex: index,
            ratio: Math.max(0, Math.min(1, (c.ratio - 0.5) * 2))
          }
          mutated = true
        }
      }
      if (mutated) {
        tx.update(wireId, { userData: { ...wireRec.userData, connections: nextConn } })
      }
    }
    return
  }

  if (type === 'remove') {
    if (index >= points.length) return
    const mergedSegment = index - 1
    const busAnchor = getAnchorWorldMatrix(tx.index, busbarUuid)
    if (!busAnchor) return
    const a = applyAffineToPoint(busAnchor, Number(points[mergedSegment][0]), Number(points[mergedSegment][1]))
    const b = applyAffineToPoint(
      busAnchor,
      Number(points[mergedSegment + 1][0]),
      Number(points[mergedSegment + 1][1])
    )
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const lenSq = dx * dx + dy * dy

    for (const wireId of incidentWires) {
      if (wireId === busbarUuid) continue
      const wireRec = tx.get(wireId)
      const rawConn = wireRec?.userData?.connections
      if (!wireRec || !rawConn || typeof rawConn !== 'object') continue
      const wirePts = Array.isArray(wireRec.points) ? wireRec.points : []
      const wireAnchor = getAnchorWorldMatrix(tx.index, wireId)
      let mutated = false
      const nextConn: WireConnections = { ...(rawConn as WireConnections) }
      for (const end of ['start', 'end'] as const) {
        const c = nextConn[end]
        if (!isBusbarConnection(c) || c.targetId !== busbarUuid) continue
        if (c.segmentIndex < mergedSegment) continue
        if (c.segmentIndex > index) {
          nextConn[end] = { ...c, segmentIndex: c.segmentIndex - 1 }
          mutated = true
          continue
        }
        let ratio = 0
        if (lenSq > 0 && Number.isFinite(lenSq) && wirePts.length >= 2 && wireAnchor) {
          const ep = wirePts[end === 'start' ? 0 : wirePts.length - 1]
          const world = applyAffineToPoint(wireAnchor, Number(ep[0]), Number(ep[1]))
          const projected = ((world[0] - a[0]) * dx + (world[1] - a[1]) * dy) / lenSq
          ratio = Number.isNaN(projected) ? 0 : Math.max(0, Math.min(1, projected))
        }
        nextConn[end] = { targetId: busbarUuid, segmentIndex: mergedSegment, ratio }
        mutated = true
      }
      if (mutated) {
        tx.update(wireId, { userData: { ...wireRec.userData, connections: nextConn } })
      }
    }
  }
}
