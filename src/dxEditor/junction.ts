import isEqual from 'lodash/isEqual'
import { Group, Img, Line, Vector2, type IObject, type Object2D } from '@dx/canvas'
import type { EditorView } from './index'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import { assertProject } from '@/monitor/validation'
import { canonicalizeDraftObject } from './commands/editorCommands'
import { getCommandHost } from './commands/runtime'
import globalConfig from './config'
import { getClosestTimesVal, toURL } from './utils'
import {
  findWirePort,
  getLineRole,
  isBusbarConnection,
  isPortConnection,
  type WireConnection,
  type WireConnections
} from '@/shared/wireConnections'

export type Splice = { point: Vector2, wire: Line, segment: number, ratio: number }
export type CrossingPlacement = { point: Vector2, splices: Splice[], existingJunction?: Img }
export type Placement = Splice | CrossingPlacement | { point: Vector2, wire?: undefined, splices?: undefined }
export type Target = Placement | { error: string }

export type BranchTargetOptions = {
  /** 按住 Shift 时允许在交叉点（或穿过已有单线连接点的交叉处）一步多线切分连通 */
  connectCrossing?: boolean
}

const source = toURL('<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="#254F82"/></svg>', 'svg')
/** 已确定精确交点或连接点圆心后，用于判定穿过该点的导线的紧世界几何容差（与相机缩放无关，严防误拉相邻平行通道导线） */
const CROSSING_POINT_TOLERANCE = 1.5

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

function isWireEditable(wire: Object2D, tree: Group): boolean {
  for (let node: Object2D | undefined = wire; node && node !== tree; node = node.parent) {
    if (node.locked || !node.hittable || !node.editable || (node instanceof Group && !node.hitChildren)) {
      return false
    }
  }
  return true
}

function isCameraWire(item: Object2D, tree: Group): item is Line {
  if (!(item instanceof Line) || getLineRole(item) !== 'wire') return false
  let root: Object2D = item
  while (root.parent && root.parent !== tree) root = root.parent
  return Boolean(root.enableCamera)
}

/** 计算两条非平行线段在世界坐标下的交点（含端点），平行或共线返回 undefined。 */
function segmentIntersection(
  a1: Vector2,
  a2: Vector2,
  b1: Vector2,
  b2: Vector2
): Vector2 | undefined {
  const dax = a2.x - a1.x
  const day = a2.y - a1.y
  const dbx = b2.x - b1.x
  const dby = b2.y - b1.y
  const lenA = Math.hypot(dax, day)
  const lenB = Math.hypot(dbx, dby)
  if (lenA <= 1e-6 || lenB <= 1e-6) return undefined
  const den = dax * dby - day * dbx
  if (Math.abs(den) <= 1e-3 * lenA * lenB) return undefined
  const rx = b1.x - a1.x
  const ry = b1.y - a1.y
  const t = (rx * dby - ry * dbx) / den
  const u = (rx * day - ry * dax) / den
  const eps = 1e-4
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return undefined
  const ct = Math.max(0, Math.min(1, t))
  return new Vector2(a1.x + dax * ct, a1.y + day * ct)
}

/** 在命中的多条导线之间搜索距离点击点最近的真实几何交点。 */
function findNearestCrossingPoint(matches: Splice[], raw: Vector2, maxDistance: number): Vector2 | undefined {
  let bestPoint: Vector2 | undefined
  let bestDist = maxDistance
  for (let i = 0; i < matches.length; i++) {
    const wi = matches[i].wire
    const mi = wi.worldMatrix
    for (let j = i + 1; j < matches.length; j++) {
      const wj = matches[j].wire
      const mj = wj.worldMatrix
      for (let si = 0; si < wi.pointCount - 1; si++) {
        const a1 = wi.pointAt(si).applyMatrix3(mi)
        const a2 = wi.pointAt(si + 1).applyMatrix3(mi)
        for (let sj = 0; sj < wj.pointCount - 1; sj++) {
          const b1 = wj.pointAt(sj).applyMatrix3(mj)
          const b2 = wj.pointAt(sj + 1).applyMatrix3(mj)
          const hit = segmentIntersection(a1, a2, b1, b2)
          if (!hit) continue
          const dist = raw.distanceTo(hit)
          if (dist <= bestDist) {
            bestDist = dist
            bestPoint = hit
          }
        }
      }
    }
  }
  return bestPoint
}

/** Only the explicit junction tool may turn a point on a wire into an electrical port. */
export function branchTarget(
  tree: Group,
  raw: Vector2,
  tolerance: number,
  preferred?: Line,
  options?: BranchTargetOptions
): Target {
  const connectCrossing = Boolean(options?.connectCrossing)
  const port = findWirePort(tree, raw, tolerance)
  if (port) {
    if (connectCrossing && isPortConnection(port.connection)) {
      const existing = tree.getObjectById(port.connection.targetId)
      if (existing instanceof Img && existing.userData?.junction === true) {
        const extraSplices: Splice[] = []
        const snapTol = Math.min(tolerance, CROSSING_POINT_TOLERANCE)
        tree.traverseVisible(item => {
          if (!isCameraWire(item, tree)) return
          const links: WireConnections = item.userData?.connections ?? {}
          if (links.start?.targetId === existing.uuid || links.end?.targetId === existing.uuid) return
          const hit = nearest(item, port.position, snapTol)
          if (hit) extraSplices.push({ ...hit, point: port.position.clone() })
        })
        if (extraSplices.length > 0) {
          if (extraSplices.some(hit => !isWireEditable(hit.wire, tree))) {
            return { error: '导线或上级组合已锁定或禁止编辑，无法插入连接点' }
          }
          return { point: port.position.clone(), existingJunction: existing, splices: extraSplices }
        }
      }
    }
    return {
      error: isBusbarConnection(port.connection)
        ? '母线可直接接线，请用导线点击母线上的挂点'
        : '这里已有端口或连接点，请用导线直接连接'
    }
  }

  const matches: Splice[] = []
  tree.traverseVisible(item => {
    if (!isCameraWire(item, tree)) return
    const hit = nearest(item, raw, tolerance)
    if (hit) matches.push(hit)
  })
  if (!matches.length) {
    const step = globalConfig.moveSize
    return { point: new Vector2(getClosestTimesVal(raw.x, step), getClosestTimesVal(raw.y, step)) }
  }
  if (matches.length === 1) {
    if (!isWireEditable(matches[0].wire, tree)) {
      return { error: '导线或上级组合已锁定或禁止编辑，无法插入连接点' }
    }
    return matches[0]
  }

  if (connectCrossing) {
    const crossing = findNearestCrossingPoint(matches, raw, Math.max(tolerance * 1.5, 12))
    if (!crossing) {
      return { error: '附近有多条导线且无交点，请先选择要分支的导线，再放置连接点' }
    }
    const crossingSplices: Splice[] = []
    const tightTol = Math.min(tolerance, CROSSING_POINT_TOLERANCE)
    tree.traverseVisible(item => {
      if (!isCameraWire(item, tree)) return
      const hit = nearest(item, crossing, tightTol)
      if (hit) crossingSplices.push({ ...hit, point: crossing.clone() })
    })
    if (crossingSplices.length < 2) {
      return { error: '附近有多条导线，请先选择要分支的导线，或按住 Shift 点击交点一步连通' }
    }
    if (crossingSplices.some(hit => !isWireEditable(hit.wire, tree))) {
      return { error: '导线或上级组合已锁定或禁止编辑，无法插入连接点' }
    }
    return { point: crossing, splices: crossingSplices }
  }

  const match = matches.find(hit => hit.wire === preferred)
  if (!match) return { error: '附近有多条导线，请先选择要分支的导线，或按住 Shift 点击交点一步连通' }
  if (!isWireEditable(match.wire, tree)) {
    return { error: '导线或上级组合已锁定或禁止编辑，无法插入连接点' }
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

function isCrossingPlacement(target: Placement): target is CrossingPlacement {
  return 'splices' in target && Array.isArray(target.splices)
}

export function insertJunction(editor: EditorView, target: Placement): Img {
  if (isCrossingPlacement(target)) {
    return insertCrossingJunction(editor, target)
  }
  const host = getCommandHost(editor)
  const { wire, point } = target
  const parent = wire?.parent ?? editor.tree
  const parentUuid = parent === editor.tree ? null : parent.uuid
  const center = point.clone().applyMatrix3(parent.worldMatrix.invert())
  const draftDot = new Img({
    name: '连接点',
    src: source,
    size: [12, 12],
    offset: [-6, -6],
    position: [center.x, center.y],
    index: Math.min(MAX_DRAWING_NUMBER, Math.max(1, (wire?.index ?? 0) + 1)),
    userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
  })
  const dotRec = canonicalizeDraftObject(draftDot)
  draftDot.destroy()

  if (!wire) {
    host.transact(
      '添加',
      tx => {
        if (editor.project) assertProject(editor.project)
        tx.insert(dotRec, { parentUuid })
      },
      { rethrow: true, focusUuids: [dotRec.uuid] }
    )
    return host.getLiveNode(dotRec.uuid) as Img
  }

  const first = parent.children.indexOf(wire)
  if (first < 0 || getLineRole(wire) !== 'wire') throw new Error('导线已变化，请重新选择')
  const { head, tail } = divide(target)
  const outer: WireConnections = wire.userData.connections ?? {}
  const link = { targetId: dotRec.uuid, portIndex: 0 }
  const nextWireUd: Record<string, unknown> = { ...wire.userData }
  delete nextWireUd._points
  delete nextWireUd._movePoints
  let otherRec: IObject | undefined
  let nextWirePoints: [number, number][] | undefined

  if (head.length < 2 || tail.length < 2) {
    const side = head.length < 2 ? 'start' : 'end'
    if (outer[side]) throw new Error('导线此端已有连接，请选择其他位置')
    nextWireUd.connections = { ...outer, [side]: link }
  } else {
    nextWirePoints = head
    nextWireUd.connections = { ...(outer.start && { start: outer.start }), end: link }
    const draftOther = wire.clone()
    draftOther.setPoints(tail)
    draftOther.userData.connections = { start: { ...link }, ...(outer.end && { end: outer.end }) }
    delete draftOther.userData._points
    delete draftOther.userData._movePoints
    otherRec = canonicalizeDraftObject(draftOther)
    draftOther.destroy()
  }

  host.transact(
    '添加',
    tx => {
      if (editor.project) assertProject(editor.project)
      tx.update(wire.uuid, {
        ...(nextWirePoints ? { points: nextWirePoints } : {}),
        userData: nextWireUd
      })
      if (otherRec) {
        tx.insert(otherRec, { parentUuid, index: first + 1 })
      }
      tx.insert(dotRec, { parentUuid })
    },
    { rethrow: true, focusUuids: [dotRec.uuid] }
  )
  return host.getLiveNode(dotRec.uuid) as Img
}

function insertCrossingJunction(editor: EditorView, target: CrossingPlacement): Img {
  const { splices, point, existingJunction } = target
  if (!splices.length) throw new Error('未找到可接入的导线')

  const parents = new Set<Group>()
  let maxIndex = 0
  for (const s of splices) {
    if (!s.wire.parent || getLineRole(s.wire) !== 'wire') throw new Error('导线已变化，请重新选择')
    parents.add(s.wire.parent)
    maxIndex = Math.max(maxIndex, s.wire.index ?? 0)
  }

  const host = getCommandHost(editor)
  let dotUuid: string
  let dotRec: IObject | undefined
  let dotParentUuid: string | null | undefined

  if (existingJunction) {
    if (!existingJunction.parent) throw new Error('连接点已不存在，请重新选择')
    dotUuid = existingJunction.uuid
  } else {
    const dotParent = parents.size === 1 ? Array.from(parents)[0] : editor.tree
    dotParentUuid = dotParent === editor.tree ? null : dotParent.uuid
    const center = point.clone().applyMatrix3(dotParent.worldMatrix.invert())
    const draftDot = new Img({
      name: '连接点',
      src: source,
      size: [12, 12],
      offset: [-6, -6],
      position: [center.x, center.y],
      index: Math.min(MAX_DRAWING_NUMBER, Math.max(1, maxIndex + 1)),
      userData: { junction: true, ellipseData: [{ x: 6, y: 6 }], portSize: [12, 12] }
    })
    dotRec = canonicalizeDraftObject(draftDot)
    dotUuid = dotRec.uuid
    draftDot.destroy()
  }

  const link = { targetId: dotUuid, portIndex: 0 }
  type PlannedSplice = {
    wireUuid: string
    parentUuid: string | null
    nextPoints?: [number, number][]
    nextUserData: Record<string, unknown>
    otherRec?: IObject
  }
  const plans: PlannedSplice[] = []
  for (const s of splices) {
    const parent = s.wire.parent!
    const parentUuid = parent === editor.tree ? null : parent.uuid
    const { head, tail } = divide(s)
    const outer: WireConnections = s.wire.userData.connections ?? {}
    const nextUd: Record<string, unknown> = { ...s.wire.userData }
    delete nextUd._points
    delete nextUd._movePoints
    let otherRec: IObject | undefined
    let nextPoints: [number, number][] | undefined

    if (head.length < 2 || tail.length < 2) {
      const side = head.length < 2 ? 'start' : 'end'
      if (outer[side] && outer[side]?.targetId !== dotUuid) {
        throw new Error('导线此端已有连接，请选择其他位置')
      }
      nextUd.connections = { ...outer, [side]: { ...link } }
    } else {
      nextPoints = head
      nextUd.connections = { ...(outer.start && { start: outer.start }), end: { ...link } }
      const draftOther = s.wire.clone()
      draftOther.setPoints(tail)
      draftOther.userData.connections = { start: { ...link }, ...(outer.end && { end: outer.end }) }
      delete draftOther.userData._points
      delete draftOther.userData._movePoints
      otherRec = canonicalizeDraftObject(draftOther)
      draftOther.destroy()
    }
    plans.push({ wireUuid: s.wire.uuid, parentUuid, nextPoints, nextUserData: nextUd, otherRec })
  }

  host.transact(
    '添加',
    tx => {
      if (editor.project) assertProject(editor.project)
      if (dotRec && dotParentUuid !== undefined) {
        tx.insert(dotRec, { parentUuid: dotParentUuid })
      }
      for (const plan of plans) {
        const currentEntry = tx.getEntry(plan.wireUuid)
        if (!currentEntry) throw new Error('导线已变化，请重新选择')
        tx.update(plan.wireUuid, {
          ...(plan.nextPoints ? { points: plan.nextPoints } : {}),
          userData: plan.nextUserData
        })
        if (plan.otherRec) {
          tx.insert(plan.otherRec, { parentUuid: plan.parentUuid, index: currentEntry.index + 1 })
        }
      }
    },
    { rethrow: true, focusUuids: [dotUuid] }
  )

  return host.getLiveNode(dotUuid) as Img
}

type WireIncident = {
  wire: Line
  side: 'start' | 'end'
}

function wireWorldPoints(wire: Line): [number, number][] {
  const matrix = wire.worldMatrix
  const p = new Vector2()
  const out: [number, number][] = []
  wire.forEachPoint((x, y) => {
    p.set(x, y).applyMatrix3(matrix)
    out.push([p.x, p.y])
  })
  return out
}

/** 计算导线在指定端点处朝向内部折点的世界坐标出射单位方向向量。 */
function outgoingUnitDirection(incident: WireIncident): [number, number] | undefined {
  const pts = wireWorldPoints(incident.wire)
  if (pts.length < 2) return undefined
  if (incident.side === 'start') {
    const [x0, y0] = pts[0]
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - x0
      const dy = pts[i][1] - y0
      const len = Math.hypot(dx, dy)
      if (len > 1e-4) return [dx / len, dy / len]
    }
    return undefined
  }
  const [x0, y0] = pts[pts.length - 1]
  for (let i = pts.length - 2; i >= 0; i--) {
    const dx = pts[i][0] - x0
    const dy = pts[i][1] - y0
    const len = Math.hypot(dx, dy)
    if (len > 1e-4) return [dx / len, dy / len]
  }
  return undefined
}

function canHealPair(a: WireIncident, b: WireIncident): boolean {
  if (a.wire === b.wire) return false
  if (!a.wire.parent || a.wire.parent !== b.wire.parent) return false
  if (getLineRole(a.wire) !== 'wire' || getLineRole(b.wire) !== 'wire') return false
  if (a.wire.locked || b.wire.locked || !a.wire.visible || !b.wire.visible) return false
  if (!a.wire.editable || !b.wire.editable) return false

  const sa = a.wire.style ?? {}
  const sb = b.wire.style ?? {}
  if ((sa.strokeStyle ?? undefined) !== (sb.strokeStyle ?? undefined)) return false
  if ((sa.lineWidth ?? 1) !== (sb.lineWidth ?? 1)) return false
  if ((sa.lineCap ?? 'butt') !== (sb.lineCap ?? 'butt')) return false
  if ((sa.lineJoin ?? 'miter') !== (sb.lineJoin ?? 'miter')) return false
  if (!isEqual(sa.lineDash ?? [], sb.lineDash ?? [])) return false

  const da = a.wire.userData ?? {}
  const db = b.wire.userData ?? {}
  if ((da.entityId ?? undefined) !== (db.entityId ?? undefined)) return false
  if ((da.widget ?? undefined) !== (db.widget ?? undefined)) return false
  if (!isEqual(da.bindings ?? [], db.bindings ?? [])) return false
  return true
}

function isCollinearMiddle(prev: [number, number], mid: [number, number], next: [number, number]): boolean {
  const vx1 = mid[0] - prev[0]
  const vy1 = mid[1] - prev[1]
  const vx2 = next[0] - mid[0]
  const vy2 = next[1] - mid[1]
  const len1 = Math.hypot(vx1, vy1)
  const len2 = Math.hypot(vx2, vy2)
  if (len1 <= 1e-4 || len2 <= 1e-4) return true
  // 点积为正（同向延续）且垂距小于 1e-2 px 即视为可消去的共线冗余折点
  const dot = (vx1 * vx2 + vy1 * vy2) / (len1 * len2)
  if (dot < 0.9999) return false
  const cross = Math.abs(vx1 * vy2 - vy1 * vx2)
  const dist = cross / Math.hypot(next[0] - prev[0], next[1] - prev[1])
  return dist <= 1e-2
}

function mergeWirePair(a: WireIncident, b: WireIncident): boolean {
  const parent = a.wire.parent
  if (!parent || parent !== b.wire.parent) return false
  const idxA = parent.children.indexOf(a.wire)
  const idxB = parent.children.indexOf(b.wire)
  if (idxA < 0 || idxB < 0) return false

  // 保留图层序靠前的一条作为主体导线，减少叠放抖动
  const first = idxA <= idxB ? a : b
  const second = idxA <= idxB ? b : a
  const keep = first.wire
  const drop = second.wire

  const worldMatrix = keep.worldMatrix
  if (!worldMatrix.determinant()) return false
  const invWorld = worldMatrix.clone().invert()

  const keepLinks: WireConnections = keep.userData?.connections ?? {}
  const dropLinks: WireConnections = drop.userData?.connections ?? {}

  let ptsFirst = wireWorldPoints(keep)
  let farFirst: WireConnection | undefined
  if (first.side === 'start') {
    ptsFirst = ptsFirst.slice().reverse()
    farFirst = keepLinks.end ? { ...keepLinks.end } : undefined
  } else {
    farFirst = keepLinks.start ? { ...keepLinks.start } : undefined
  }

  let ptsSecond = wireWorldPoints(drop)
  let farSecond: WireConnection | undefined
  if (second.side === 'end') {
    ptsSecond = ptsSecond.slice().reverse()
    farSecond = dropLinks.start ? { ...dropLinks.start } : undefined
  } else {
    farSecond = dropLinks.end ? { ...dropLinks.end } : undefined
  }

  if (ptsFirst.length < 2 || ptsSecond.length < 2) return false
  const mergedWorld: [number, number][] = [...ptsFirst, ...ptsSecond.slice(1)]
  const joinIdx = ptsFirst.length - 1
  if (joinIdx > 0 && joinIdx < mergedWorld.length - 1) {
    if (isCollinearMiddle(mergedWorld[joinIdx - 1], mergedWorld[joinIdx], mergedWorld[joinIdx + 1])) {
      mergedWorld.splice(joinIdx, 1)
    }
  }

  const tmp = new Vector2()
  const mergedLocal: [number, number][] = mergedWorld.map(([wx, wy]) => {
    tmp.set(wx, wy).applyMatrix3(invWorld)
    return [tmp.x, tmp.y]
  })
  if (mergedLocal.length < 2) return false

  keep.setPoints(mergedLocal)
  const nextConnections: { start?: WireConnection; end?: WireConnection } = {}
  if (farFirst) nextConnections.start = farFirst
  if (farSecond) nextConnections.end = farSecond
  keep.userData = {
    ...keep.userData,
    connections: nextConnections
  }
  delete keep.userData._points
  delete keep.userData._movePoints

  parent.remove(drop)
  return true
}

/**
 * 删除显式连接点后的自动愈合逻辑：
 * - 存活 2 段兼容导线（2 度直通，含删 2 度点或同时删掉 T 型支路+连接点仅剩 2 段干线）：合并为 1 根导线；
 * - 存活 4 段成对 180° 共线兼容导线（4 度十字连接点）：成对合并回 2 根交叉导线并自动恢复跨线跳弧；
 * - 单独删除 3 度 T 型连接点（3 段均存活）或其他度数：保持既有解绑语义不变。
 */
export function healDeletedJunctions(tree: Group, removedJunctions: Img[]): number {
  let healedPairs = 0
  for (const junction of removedJunctions) {
    if (!junction.userData?.junction) continue
    const incidents: WireIncident[] = []
    tree.traverse(node => {
      if (!(node instanceof Line) || getLineRole(node) !== 'wire') return
      const links: WireConnections = node.userData?.connections ?? {}
      const matchStart = links.start?.targetId === junction.uuid
      const matchEnd = links.end?.targetId === junction.uuid
      // 自环导线两端均连在同一连接点上，不参与直通合并
      if (matchStart && matchEnd) return
      if (matchStart) incidents.push({ wire: node, side: 'start' })
      else if (matchEnd) incidents.push({ wire: node, side: 'end' })
    })

    if (incidents.length === 2) {
      if (canHealPair(incidents[0], incidents[1]) && mergeWirePair(incidents[0], incidents[1])) {
        healedPairs++
      }
      continue
    }

    if (incidents.length === 4) {
      const dirs = incidents.map(outgoingUnitDirection)
      if (dirs.some(dir => !dir)) continue
      const pairings: Array<[[number, number], [number, number]]> = [
        [[0, 1], [2, 3]],
        [[0, 2], [1, 3]],
        [[0, 3], [1, 2]]
      ]
      let best: { pairs: [[number, number], [number, number]]; score: number } | undefined
      for (const pairs of pairings) {
        const [[i1, j1], [i2, j2]] = pairs
        if (!canHealPair(incidents[i1], incidents[j1]) || !canHealPair(incidents[i2], incidents[j2])) continue
        const dot1 = dirs[i1]![0] * dirs[j1]![0] + dirs[i1]![1] * dirs[j1]![1]
        const dot2 = dirs[i2]![0] * dirs[j2]![0] + dirs[i2]![1] * dirs[j2]![1]
        if (dot1 > -0.985 || dot2 > -0.985) continue
        const score = dot1 + dot2
        if (!best || score < best.score) best = { pairs, score }
      }
      if (best) {
        const [[i1, j1], [i2, j2]] = best.pairs
        if (mergeWirePair(incidents[i1], incidents[j1])) healedPairs++
        if (mergeWirePair(incidents[i2], incidents[j2])) healedPairs++
      }
    }
  }
  return healedPairs
}
