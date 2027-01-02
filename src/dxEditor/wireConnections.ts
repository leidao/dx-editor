import { getLabelAnchor, withLabelAnchor } from '#core/doc/anchor'
import type { Tx } from '#core/doc/types'
import {
  applyAffineToPoint,
  getAnchorWorldMatrix,
  type Affine2D
} from '#core/geometry/transform2d'
import { getEffectiveLineRole, isEffectiveBusbar, type LineRole } from '#core/topology/lineRole'
import {
  isBusbarConnection as coreIsBusbarConnection,
  isPortConnection as coreIsPortConnection,
  isSameWireConnection
} from '#core/topology/wireData'
import type { SymbolPortDir } from '#core/types'
import { getSymbolPorts, Group, Img, Line, Object2D, Vector2 } from '@/dxCanvas'

export { isEffectiveBusbar, type LineRole }
export type PortDir = SymbolPortDir
export type PortConnection = { targetId: string; portIndex: number }
export type BusbarConnection = { targetId: string; segmentIndex: number; ratio: number }
export type BusbarSegmentChange = { type: 'insert' | 'remove'; index: number }
export type WireConnection = PortConnection | BusbarConnection
export type WireConnections = { start?: WireConnection; end?: WireConnection }
export type WirePort = { connection: WireConnection; position: Vector2 }

/** 轻量只读端口与母线段世界坐标快照，供单次绘制会话内复用，避免 pointermove 重复全树矩阵遍历 */
export type WirePortIndex = {
  ports: Array<{ targetId: string; portIndex: number; x: number; y: number }>
  busSegments: Array<{
    targetId: string
    segmentIndex: number
    ax: number
    ay: number
    bx: number
    by: number
  }>
}

export function getLineRole(line: Line): LineRole {
  return getEffectiveLineRole(line)
}

export function isBusbar(item: Object2D): item is Line {
  return item instanceof Line && isEffectiveBusbar(item)
}

export function isPortConnection(connection: unknown): connection is PortConnection {
  return coreIsPortConnection(connection)
}

export function isBusbarConnection(connection: unknown): connection is BusbarConnection {
  return coreIsBusbarConnection(connection)
}

export function isSameConnection(a?: WireConnection, b?: WireConnection): boolean {
  return isSameWireConnection(a, b)
}

export function formatWireTerminalLabel(link: WireConnection, target?: Object2D): string {
  if (isPortConnection(link)) {
    const rawName = target instanceof Img ? getSymbolPorts(target)[link.portIndex]?.name : undefined
    const portName = typeof rawName === 'string' ? rawName.trim() : ''
    return portName ? `端口 ${link.portIndex + 1} · ${portName}` : '端口 ' + (link.portIndex + 1)
  }
  return '第 ' + (link.segmentIndex + 1) + ' 段 · ' + Number((link.ratio * 100).toFixed(1)) + '%'
}

const PORT_DIR_VECTORS: Record<PortDir, readonly [number, number]> = {
  up: [0, -1],
  right: [1, 0],
  down: [0, 1],
  left: [-1, 0]
}

const PORT_DIR_ANGLES: Record<PortDir, number> = {
  right: 0,
  down: 90,
  left: 180,
  up: 270
}

export function isPortDir(value: unknown): value is PortDir {
  return value === 'up' || value === 'right' || value === 'down' || value === 'left'
}

export function portDirToAngle(dir: PortDir): number {
  return PORT_DIR_ANGLES[dir]
}

function matrix3ToAffine(elements: readonly number[]): Affine2D {
  return [elements[0], elements[1], elements[3], elements[4], elements[6], elements[7]]
}

/** 计算端口在当前世界变换（含旋转、镜像与嵌套父组）下量化后的屏幕正交出线方向 */
export function getPortWorldDirection(target: Img, portIndex: number): PortDir | undefined {
  const dir = getSymbolPorts(target)[portIndex]?.dir
  if (!isPortDir(dir)) return undefined
  const [dx, dy] = PORT_DIR_VECTORS[dir]
  const [a, b, c, d] = matrix3ToAffine(target.worldMatrix.elements)
  const sx = target.size.x < 0 ? -1 : 1
  const sy = target.size.y < 0 ? -1 : 1
  const wx = a * (dx * sx) + c * (dy * sy)
  const wy = b * (dx * sx) + d * (dy * sy)
  if (!Number.isFinite(wx) || !Number.isFinite(wy) || (Math.abs(wx) < 1e-12 && Math.abs(wy) < 1e-12)) {
    return undefined
  }
  return Math.abs(wx) >= Math.abs(wy) ? (wx >= 0 ? 'right' : 'left') : (wy >= 0 ? 'down' : 'up')
}

/** 计算端口在当前世界变换下的屏幕正交出线角度（right=0, down=90, left=180, up=270） */
export function getPortWorldAngle(target: Img, portIndex: number): number | undefined {
  const dir = getPortWorldDirection(target, portIndex)
  return dir ? portDirToAngle(dir) : undefined
}

export function getPortWorldPoint(target: Img, portIndex: number): Vector2 | null {
  const port = getSymbolPorts(target)[portIndex]
  if (!port || !Number.isFinite(port.x) || !Number.isFinite(port.y)) return null
  const size = target.userData.portSize
  const baseWidth = Array.isArray(size) && Number.isFinite(size[0]) ? size[0] : target.size.x
  const baseHeight = Array.isArray(size) && Number.isFinite(size[1]) ? size[1] : target.size.y
  const x = baseWidth > 0 ? port.x * target.size.x / baseWidth : port.x
  const y = baseHeight > 0 ? port.y * target.size.y / baseHeight : port.y
  return new Vector2(x, y).applyMatrix3(target.moMatrix)
}

export function getBusbarWorldPoint(target: Line, segmentIndex: number, ratio: number): Vector2 | null {
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
    return null
  }
  const a = target.pointAt(segmentIndex)
  const b = target.pointAt(segmentIndex + 1)
  if (!a || !b) return null
  const matrix = target.worldMatrix
  return a.applyMatrix3(matrix).lerp(b.applyMatrix3(matrix), ratio)
}

export function getConnectionWorldPoint(target: Img | Line | undefined, connection: WireConnection): Vector2 | null {
  if (!target) return null
  if (isPortConnection(connection) && target instanceof Img) {
    return getPortWorldPoint(target, connection.portIndex)
  }
  if (isBusbarConnection(connection) && isBusbar(target)) {
    return getBusbarWorldPoint(target, connection.segmentIndex, connection.ratio)
  }
  return null
}

function isInteractiveTarget(item: Object2D, tree: Group): boolean {
  let ancestor: Object2D | undefined = item
  while (ancestor && ancestor !== tree) {
    if (!ancestor.visible || ancestor.locked) return false
    // Scene applies the camera to each top-level object and its whole subtree.
    if (ancestor.parent === tree && !ancestor.enableCamera) return false
    ancestor = ancestor.parent
  }
  return true
}

export function collectWirePortIndex(
  tree: Group,
  excludeIds?: Iterable<string>,
  target: 'all' | 'busbar' = 'all'
): WirePortIndex {
  const excluded = excludeIds ? new Set(excludeIds) : null
  const ports: WirePortIndex['ports'] = []
  const busSegments: WirePortIndex['busSegments'] = []

  tree.traverse(item => {
    if (excluded?.has(item.uuid)) return
    if (item instanceof Img) {
      if (target === 'busbar' || !isInteractiveTarget(item, tree)) return
      const symbolPorts = getSymbolPorts(item)
      symbolPorts.forEach((_, portIndex: number) => {
        const position = getPortWorldPoint(item, portIndex)
        if (!position) return
        ports.push({ targetId: item.uuid, portIndex, x: position.x, y: position.y })
      })
      return
    }
    if (isBusbar(item)) {
      if (!isInteractiveTarget(item, tree)) return
      const points = item.getPoints()
      if (points.length < 2) return
      const matrix = item.worldMatrix
      for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex++) {
        const a = new Vector2(points[segmentIndex][0], points[segmentIndex][1]).applyMatrix3(matrix)
        const b = new Vector2(points[segmentIndex + 1][0], points[segmentIndex + 1][1]).applyMatrix3(matrix)
        busSegments.push({
          targetId: item.uuid,
          segmentIndex,
          ax: a.x,
          ay: a.y,
          bx: b.x,
          by: b.y
        })
      }
    }
  })

  return { ports, busSegments }
}

export function findWirePortFromIndex(
  index: WirePortIndex,
  point: Vector2,
  tolerance: number
): WirePort | null {
  let nearest: WirePort | null = null
  // Matrix rotation can place a point a few floating-point units beyond the
  // inclusive radius. Adjust the initial boundary only, not candidate ranking.
  const roundoff = Math.max(1, Math.abs(point.x), Math.abs(point.y), tolerance) * Number.EPSILON * 8
  let nearestDistance = tolerance + roundoff
  let nearestIsPort = false

  for (const entry of index.ports) {
    const distance = Math.hypot(entry.x - point.x, entry.y - point.y)
    if (distance < nearestDistance || (distance <= nearestDistance && (!nearest || !nearestIsPort || distance === nearestDistance))) {
      nearestDistance = distance
      nearestIsPort = true
      nearest = {
        connection: { targetId: entry.targetId, portIndex: entry.portIndex },
        position: new Vector2(entry.x, entry.y)
      }
    }
  }

  for (const seg of index.busSegments) {
    const dx = seg.bx - seg.ax
    const dy = seg.by - seg.ay
    const lenSq = dx * dx + dy * dy
    const ratio = lenSq > 0 ? Math.max(0, Math.min(1, ((point.x - seg.ax) * dx + (point.y - seg.ay) * dy) / lenSq)) : 0
    const px = seg.ax + dx * ratio
    const py = seg.ay + dy * ratio
    const distance = Math.hypot(px - point.x, py - point.y)
    const beatsNearest = nearestIsPort ? distance < nearestDistance : distance <= nearestDistance
    if (beatsNearest) {
      nearestDistance = distance
      nearestIsPort = false
      nearest = {
        connection: { targetId: seg.targetId, segmentIndex: seg.segmentIndex, ratio },
        position: new Vector2(px, py)
      }
    }
  }

  return nearest
}

export function findWirePort(
  tree: Group,
  point: Vector2,
  tolerance: number,
  excludeIds?: Iterable<string>,
  target: 'all' | 'busbar' = 'all'
): WirePort | null {
  return findWirePortFromIndex(collectWirePortIndex(tree, excludeIds, target), point, tolerance)
}

/** Keep endpoints on their image ports or busbar segments while retaining every intermediate vertex. */
export function syncWireConnections(tree: Group) {
  const targets = new Map<string, Img | Line>()
  const wires: Line[] = []
  tree.traverse(item => {
    if (item instanceof Img || isBusbar(item)) targets.set(item.uuid, item)
    if (item instanceof Line && item.userData.connections && typeof item.userData.connections === 'object') wires.push(item)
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
export function remapBusbarSegments(
  tree: Group,
  busbar: Line,
  change: BusbarSegmentChange
) {
  if (!isBusbar(busbar)) return
  const points = busbar.getPoints()
  const { type, index } = change
  if (!Number.isInteger(index) || index <= 0) return

  if (type === 'insert') {
    if (index >= points.length - 1) return
    const splitSegment = index - 1
    tree.traverse(item => {
      if (!(item instanceof Line) || item === busbar || !item.userData.connections || typeof item.userData.connections !== 'object') {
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
    const b = new Vector2(points[mergedSegment + 1][0], points[mergedSegment + 1][1]).applyMatrix3(busbar.worldMatrix)
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy

    tree.traverse(item => {
      if (!(item instanceof Line) || item === busbar || !item.userData.connections || typeof item.userData.connections !== 'object') {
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
    const b = applyAffineToPoint(busAnchor, Number(points[mergedSegment + 1][0]), Number(points[mergedSegment + 1][1]))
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
