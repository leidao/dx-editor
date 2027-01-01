import { getActivePageIdOf } from '#core/doc/indexBuilder'
import type { Tx } from '#core/doc/types'
import { clonePlainValue } from '#core/doc/valueUtils'
import { applyAffineToPoint, getAnchorWorldMatrix, invertAffine } from '#core/geometry/transform2d'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import type { WireConnection, WireConnections } from '#core/topology/wireData'
import type { IObject } from '#core/types'
import isEqual from 'lodash/isEqual'

type PureWireIncident = {
  readonly wireId: string
  readonly side: 'start' | 'end'
}

function getWireWorldPointsInTx(tx: Tx, wireId: string): [number, number][] {
  const rec = tx.get(wireId)
  const anchor = getAnchorWorldMatrix(tx.index, wireId)
  if (!rec || !anchor || !Array.isArray(rec.points)) return []
  return rec.points.map((pt: [number, number]) => applyAffineToPoint(anchor, Number(pt[0]), Number(pt[1])))
}

function outgoingUnitDirInTx(tx: Tx, inc: PureWireIncident): [number, number] | undefined {
  const pts = getWireWorldPointsInTx(tx, inc.wireId)
  if (pts.length < 2) return undefined
  if (inc.side === 'start') {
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

function canHealPairInTx(tx: Tx, a: PureWireIncident, b: PureWireIncident): boolean {
  if (a.wireId === b.wireId) return false
  const ea = tx.getEntry(a.wireId)
  const eb = tx.getEntry(b.wireId)
  if (!ea || !eb || ea.pageId !== eb.pageId || ea.parentUuid !== eb.parentUuid) return false
  const ra = ea.record
  const rb = eb.record
  if (getEffectiveLineRole(ra) !== 'wire' || getEffectiveLineRole(rb) !== 'wire') return false
  if (ra.locked || rb.locked || ra.visible === false || rb.visible === false) return false
  if (ra.editable === false || rb.editable === false) return false

  const sa = ra.style ?? {}
  const sb = rb.style ?? {}
  if ((sa.strokeStyle ?? undefined) !== (sb.strokeStyle ?? undefined)) return false
  if ((sa.lineWidth ?? 1) !== (sb.lineWidth ?? 1)) return false
  if ((sa.lineCap ?? 'butt') !== (sb.lineCap ?? 'butt')) return false
  if ((sa.lineJoin ?? 'miter') !== (sb.lineJoin ?? 'miter')) return false
  if (!isEqual(sa.lineDash ?? [], sb.lineDash ?? [])) return false

  const da = ra.userData ?? {}
  const db = rb.userData ?? {}
  if ((da.entityId ?? undefined) !== (db.entityId ?? undefined)) return false
  if ((da.widget ?? undefined) !== (db.widget ?? undefined)) return false
  if (!isEqual(da.bindings ?? [], db.bindings ?? [])) return false
  return true
}

function isCollinearMiddle(
  prev: [number, number],
  mid: [number, number],
  next: [number, number]
): boolean {
  const vx1 = mid[0] - prev[0]
  const vy1 = mid[1] - prev[1]
  const vx2 = next[0] - mid[0]
  const vy2 = next[1] - mid[1]
  const len1 = Math.hypot(vx1, vy1)
  const len2 = Math.hypot(vx2, vy2)
  if (len1 <= 1e-4 || len2 <= 1e-4) return true
  const dot = (vx1 * vx2 + vy1 * vy2) / (len1 * len2)
  if (dot < 0.9999) return false
  const cross = Math.abs(vx1 * vy2 - vy1 * vx2)
  const dist = cross / Math.hypot(next[0] - prev[0], next[1] - prev[1])
  return dist <= 1e-2
}

function mergeWirePairInTx(tx: Tx, a: PureWireIncident, b: PureWireIncident): boolean {
  const ea = tx.getEntry(a.wireId)
  const eb = tx.getEntry(b.wireId)
  if (!ea || !eb || ea.parentUuid !== eb.parentUuid) return false

  const first = ea.index <= eb.index ? a : b
  const second = ea.index <= eb.index ? b : a
  const keepEntry = tx.getEntry(first.wireId)!
  const dropEntry = tx.getEntry(second.wireId)!

  const keepAnchor = getAnchorWorldMatrix(tx.index, first.wireId)
  const invKeep = keepAnchor ? invertAffine(keepAnchor) : null
  if (!invKeep) return false

  const keepLinks: WireConnections = keepEntry.record.userData?.connections ?? {}
  const dropLinks: WireConnections = dropEntry.record.userData?.connections ?? {}

  let ptsFirst = getWireWorldPointsInTx(tx, first.wireId)
  let farFirst: WireConnection | undefined
  if (first.side === 'start') {
    ptsFirst = ptsFirst.slice().reverse()
    farFirst = keepLinks.end ? clonePlainValue(keepLinks.end) : undefined
  } else {
    farFirst = keepLinks.start ? clonePlainValue(keepLinks.start) : undefined
  }

  let ptsSecond = getWireWorldPointsInTx(tx, second.wireId)
  let farSecond: WireConnection | undefined
  if (second.side === 'end') {
    ptsSecond = ptsSecond.slice().reverse()
    farSecond = dropLinks.start ? clonePlainValue(dropLinks.start) : undefined
  } else {
    farSecond = dropLinks.end ? clonePlainValue(dropLinks.end) : undefined
  }

  if (ptsFirst.length < 2 || ptsSecond.length < 2) return false
  const mergedWorld: [number, number][] = [...ptsFirst, ...ptsSecond.slice(1)]
  const joinIdx = ptsFirst.length - 1
  if (joinIdx > 0 && joinIdx < mergedWorld.length - 1) {
    if (isCollinearMiddle(mergedWorld[joinIdx - 1], mergedWorld[joinIdx], mergedWorld[joinIdx + 1])) {
      mergedWorld.splice(joinIdx, 1)
    }
  }

  const mergedLocal: [number, number][] = mergedWorld.map(([wx, wy]) =>
    applyAffineToPoint(invKeep, wx, wy)
  )
  if (mergedLocal.length < 2) return false

  const nextConnections: Record<string, WireConnection> = {}
  if (farFirst) nextConnections.start = farFirst
  if (farSecond) nextConnections.end = farSecond

  const nextUserData: Record<string, unknown> = {
    ...(keepEntry.record.userData ?? {}),
    connections: nextConnections
  }
  delete nextUserData._points
  delete nextUserData._movePoints

  tx.update(first.wireId, { points: mergedLocal, userData: nextUserData })
  tx.remove(dropEntry.record.uuid)
  return true
}

/**
 * 在当前事务 Tx 内对已删除的显式连接点做纯数据自动愈合（2 度直通 / 4 度十字正交恢复），
 * 利用 DocIndex.wiresByDevice 反向索引以 O(关联导线数) 定位，零全树扫描。
 */
export function healDeletedJunctionsInTx(tx: Tx, removedJunctionIds: readonly string[]): number {
  let healedPairs = 0
  const activePageId = getActivePageIdOf(tx.doc)

  for (const junctionId of removedJunctionIds) {
    const wireIds = [...(tx.index.wiresByDevice.get(junctionId) ?? [])]
    const incidents: PureWireIncident[] = []
    for (const wireId of wireIds) {
      const entry = tx.getEntry(wireId)
      if (!entry || entry.pageId !== activePageId) continue
      if (entry.record.tag !== 'Line' || getEffectiveLineRole(entry.record) !== 'wire') continue
      const links: WireConnections = entry.record.userData?.connections ?? {}
      const matchStart = links.start?.targetId === junctionId
      const matchEnd = links.end?.targetId === junctionId
      if (matchStart && matchEnd) continue
      if (matchStart) incidents.push({ wireId, side: 'start' })
      else if (matchEnd) incidents.push({ wireId, side: 'end' })
    }

    if (incidents.length === 2) {
      if (
        canHealPairInTx(tx, incidents[0], incidents[1]) &&
        mergeWirePairInTx(tx, incidents[0], incidents[1])
      ) {
        healedPairs++
      } else {
        // 不满足直通合并条件时解绑指向已删连接点的死链接（对齐既有 3 度 T 型删点解绑语义）
        for (const inc of incidents) detachWireSideInTx(tx, inc.wireId, inc.side, junctionId)
      }
      continue
    }

    if (incidents.length === 4) {
      const dirs = incidents.map(inc => outgoingUnitDirInTx(tx, inc))
      if (!dirs.some(d => !d)) {
        const pairings: Array<[[number, number], [number, number]]> = [
          [[0, 1], [2, 3]],
          [[0, 2], [1, 3]],
          [[0, 3], [1, 2]]
        ]
        let best: { pairs: [[number, number], [number, number]]; score: number } | undefined
        for (const pairs of pairings) {
          const [[i1, j1], [i2, j2]] = pairs
          if (
            !canHealPairInTx(tx, incidents[i1], incidents[j1]) ||
            !canHealPairInTx(tx, incidents[i2], incidents[j2])
          ) {
            continue
          }
          const dot1 = dirs[i1]![0] * dirs[j1]![0] + dirs[i1]![1] * dirs[j1]![1]
          const dot2 = dirs[i2]![0] * dirs[j2]![0] + dirs[i2]![1] * dirs[j2]![1]
          if (dot1 > -0.985 || dot2 > -0.985) continue
          const score = dot1 + dot2
          if (!best || score < best.score) best = { pairs, score }
        }
        if (best) {
          const [[i1, j1], [i2, j2]] = best.pairs
          if (mergeWirePairInTx(tx, incidents[i1], incidents[j1])) healedPairs++
          if (mergeWirePairInTx(tx, incidents[i2], incidents[j2])) healedPairs++
          continue
        }
      }
    }

    // 3 度 T 型连接点或其他度数：解绑指向已删连接点的连接字段
    for (const inc of incidents) {
      detachWireSideInTx(tx, inc.wireId, inc.side, junctionId)
    }
  }
  return healedPairs
}

function detachWireSideInTx(
  tx: Tx,
  wireId: string,
  side: 'start' | 'end',
  targetId: string
): void {
  const rec: IObject | undefined = tx.get(wireId)
  const rawConn = rec?.userData?.connections
  if (!rec || !rawConn || typeof rawConn !== 'object') return
  if (rawConn[side]?.targetId !== targetId) return
  const nextConn = { ...rawConn }
  delete nextConn[side]
  tx.update(wireId, {
    userData: { ...rec.userData, connections: nextConn }
  })
}
