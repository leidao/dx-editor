import { Group, Img, Line, Vector2, type Object2D } from '@/dxCanvas'
import type { EditorView } from './index'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import globalConfig from './config'
import { checkReplacement } from './grouping'
import { getClosestTimesVal, toURL } from './utils'
import { findWirePort, getLineRole, isBusbarConnection, type WireConnections } from './wireConnections'

type Splice = { point: Vector2, wire: Line, segment: number, ratio: number }
type Placement = Splice | { point: Vector2, wire?: undefined }
type Target = Placement | { error: string }

const source = toURL('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#254F82"/></svg>', 'svg')

function nearest(wire: Line, raw: Vector2, tolerance: number) {
  let best: Splice | undefined
  const matrix = wire.worldMatrix
  let a = wire.pointAt(0)?.applyMatrix3(matrix)
  for (let i = 1; i < wire.pointCount; i++) {
    const b = wire.pointAt(i).applyMatrix3(matrix)
    const dx = b.x - a.x, dy = b.y - a.y
    const lengthSq = dx * dx + dy * dy
    if (lengthSq > 0) {
      const projection = ((raw.x - a.x) * dx + (raw.y - a.y) * dy) / lengthSq
      const ratio = Math.max(0, Math.min(1, projection))
      const point = a.lerp(b, ratio)
      const distance = raw.distanceTo(point)
      if (distance <= tolerance) {
        best = { wire, point, segment: i - 1, ratio }
        tolerance = distance
      }
    }
    a = b
  }
  return best
}

/** Only the explicit junction tool may turn a point on a wire into an electrical port. */
export function branchTarget(tree: Group, raw: Vector2, tolerance: number, preferred?: Line): Target {
  const port = findWirePort(tree, raw, tolerance)
  if (port) return { error: isBusbarConnection(port.connection)
    ? '母线可直接接线，请用导线点击母线上的挂点'
    : '这里已有端口或连接点，请用导线直接连接' }

  const matches: Splice[] = []
  tree.traverseVisible(item => {
    if (!(item instanceof Line) || getLineRole(item) !== 'wire') return
    let root: Object2D = item
    while (root.parent && root.parent !== tree) root = root.parent
    if (!root.enableCamera) return
    const hit = nearest(item, raw, tolerance)
    if (hit) matches.push(hit)
  })
  if (!matches.length) {
    const step = globalConfig.moveSize
    return { point: new Vector2(getClosestTimesVal(raw.x, step), getClosestTimesVal(raw.y, step)) }
  }
  const match = matches.length === 1 ? matches[0] : matches.find(hit => hit.wire === preferred)
  if (!match) return { error: '附近有多条导线，请先选择要分支的导线，再放置连接点' }
  for (let node: Object2D | undefined = match.wire; node && node !== tree; node = node.parent) {
    if (node.locked || !node.hittable || !node.editable || (node instanceof Group && !node.hitChildren)) {
      return { error: '导线或上级组合已锁定或禁止编辑，无法插入连接点' }
    }
  }
  return match
}

function divide({ wire, segment, ratio }: Splice) {
  const points = wire.getPoints()
  const a = points[segment], b = points[segment + 1]
  const knot: [number, number] = [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio]
  const head = points.slice(0, segment + 1)
  const tail = points.slice(segment + 1)
  if (ratio > 1e-10) head.push(knot)
  if (ratio < 1 - 1e-10) tail.unshift(knot)
  return { head, tail }
}

export function insertJunction(editor: EditorView, target: Placement) {
  const { wire, point } = target
  const parent = wire?.parent ?? editor.tree
  const center = point.clone().applyMatrix3(parent.worldMatrix.invert())
  const dot = new Img({
    name: '连接点', src: source, size: [12, 12], offset: [-6, -6],
    position: [center.x, center.y], index: Math.min(MAX_DRAWING_NUMBER, Math.max(1, (wire?.index ?? 0) + 1)),
    userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
  })
  if (!wire) {
    checkReplacement(editor, parent, parent.children.length, 0, [dot.toJSON()])
    parent.add(dot)
    return dot
  }

  const first = parent.children.indexOf(wire)
  if (first < 0 || getLineRole(wire) !== 'wire') throw new Error('导线已变化，请重新选择')
  const { head, tail } = divide(target)
  const outer: WireConnections = wire.userData.connections ?? {}
  const link = { targetId: dot.uuid, portIndex: 0 }
  const raw = wire.toJSON()
  delete raw.userData._points
  delete raw.userData._movePoints
  let other: Line | undefined
  if (head.length < 2 || tail.length < 2) {
    const side = head.length < 2 ? 'start' : 'end'
    if (outer[side]) throw new Error('导线此端已有连接，请选择其他位置')
    raw.userData.connections = { ...outer, [side]: link }
  } else {
    raw.points = head
    raw.userData.connections = { ...(outer.start && { start: outer.start }), end: link }
    other = wire.clone()
    other.setPoints(tail)
    other.userData.connections = { start: { ...link }, ...(outer.end && { end: outer.end }) }
    delete other.userData._points
    delete other.userData._movePoints
  }
  // Check object count, file budget and every link with the original tree intact.
  const additions = other ? [other, dot] : [dot]
  checkReplacement(editor, parent, first, 1, [raw, ...additions.map(item => item.toJSON())])
  wire.setPoints(raw.points)
  wire.userData = raw.userData
  parent.add(...additions)
  if (other) {
    // Keep both parts at the same stacking position relative to other wires.
    parent.children.splice(parent.children.indexOf(other), 1)
    parent.children.splice(first + 1, 0, other)
  }
  return dot
}
