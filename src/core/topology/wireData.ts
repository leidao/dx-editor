import type { DocDeriveHook, DocIndex, Tx } from '#core/doc/types'
import {
  applyAffineToPoint,
  computeBusbarWorldPoint,
  computePortWorldPoint,
  getAnchorWorldMatrix,
  invertAffine
} from '#core/geometry/transform2d'
import { isEffectiveBusbar } from '#core/topology/lineRole'
import type { IObject } from '#core/types'
export {
  DEFAULT_WIRE_ENDPOINT_TOLERANCE,
  validateDrawingWireEndpoints,
  validateIndexWireEndpoints
} from '#core/topology/wireValidation'

export interface PortConnection {
  readonly targetId: string
  readonly portIndex: number
}

export interface BusbarConnection {
  readonly targetId: string
  readonly segmentIndex: number
  readonly ratio: number
}

export type WireConnection = PortConnection | BusbarConnection

export interface WireConnections {
  readonly start?: WireConnection
  readonly end?: WireConnection
}

export type WireDiagnosticCode =
  | 'WIRE_TOO_FEW_POINTS'
  | 'WIRE_MALFORMED_CONNECTION'
  | 'WIRE_SELF_CONNECTION'
  | 'WIRE_TARGET_MISSING'
  | 'WIRE_INVALID_PORT'
  | 'WIRE_INVALID_BUSBAR'
  | 'WIRE_SINGULAR_MATRIX'
  | 'WIRE_ENDPOINT_DRIFT'

export interface WireEndpointDiagnostic {
  readonly code: WireDiagnosticCode
  readonly pageId: string
  readonly wireId: string
  readonly side?: 'start' | 'end'
  readonly targetId?: string
  readonly storedWorld?: readonly [number, number]
  readonly expectedWorld?: readonly [number, number]
  readonly drift?: number
  readonly message: string
}

export function isPortConnection(conn: unknown): conn is PortConnection {
  if (!conn || typeof conn !== 'object') return false
  const { targetId, portIndex } = conn as Record<string, unknown>
  return typeof targetId === 'string' && targetId.length > 0 && typeof portIndex === 'number' && Number.isInteger(portIndex) && portIndex >= 0
}

export function isBusbarConnection(conn: unknown): conn is BusbarConnection {
  if (!conn || typeof conn !== 'object') return false
  const { targetId, segmentIndex, ratio } = conn as Record<string, unknown>
  return (
    typeof targetId === 'string' &&
    targetId.length > 0 &&
    typeof segmentIndex === 'number' &&
    Number.isInteger(segmentIndex) &&
    segmentIndex >= 0 &&
    typeof ratio === 'number' &&
    Number.isFinite(ratio) &&
    ratio >= 0 &&
    ratio <= 1
  )
}

export function isSameWireConnection(a?: WireConnection, b?: WireConnection): boolean {
  if (!a || !b || a.targetId !== b.targetId) return false
  if (isPortConnection(a) && isPortConnection(b)) return a.portIndex === b.portIndex
  if (isBusbarConnection(a) && isBusbarConnection(b)) {
    return a.segmentIndex === b.segmentIndex && Math.abs(a.ratio - b.ratio) < 1e-6
  }
  return false
}

type ResolvedTargetResult =
  | { readonly ok: true; readonly world: [number, number] }
  | {
      readonly ok: false
      readonly code: WireDiagnosticCode
      readonly targetId?: string
      readonly message: string
    }

/** 解析单端连接目标世界坐标；断链或非法目标返回明确错误码，绝不篡改原数据 */
export function resolveConnectionWorldPoint(
  index: DocIndex,
  wirePageId: string,
  wireUuid: string,
  rawConnection: unknown
): ResolvedTargetResult {
  if (!isPortConnection(rawConnection) && !isBusbarConnection(rawConnection)) {
    const rawTarget =
      rawConnection && typeof rawConnection === 'object'
        ? String((rawConnection as { targetId?: unknown }).targetId ?? '')
        : undefined
    return {
      ok: false,
      code: 'WIRE_MALFORMED_CONNECTION',
      targetId: rawTarget,
      message: `导线 "${wireUuid}" 连接描述格式无效`
    }
  }
  if (rawConnection.targetId === wireUuid) {
    return {
      ok: false,
      code: 'WIRE_SELF_CONNECTION',
      targetId: rawConnection.targetId,
      message: `导线 "${wireUuid}" 不能连接到自身`
    }
  }
  const targetEntry = index.byUuid.get(rawConnection.targetId)
  if (!targetEntry || targetEntry.pageId !== wirePageId) {
    return {
      ok: false,
      code: 'WIRE_TARGET_MISSING',
      targetId: rawConnection.targetId,
      message: `导线 "${wireUuid}" 绑定的目标图元 "${rawConnection.targetId}" 不存在或不在同一页面`
    }
  }
  const targetAnchor = getAnchorWorldMatrix(index, rawConnection.targetId)
  if (!targetAnchor) {
    return {
      ok: false,
      code: 'WIRE_TARGET_MISSING',
      targetId: rawConnection.targetId,
      message: `目标图元 "${rawConnection.targetId}" 无法解析世界变换矩阵`
    }
  }
  if (isPortConnection(rawConnection)) {
    const pt = computePortWorldPoint(targetEntry.record, targetAnchor, rawConnection.portIndex)
    if (!pt) {
      return {
        ok: false,
        code: 'WIRE_INVALID_PORT',
        targetId: rawConnection.targetId,
        message: `目标设备 "${rawConnection.targetId}" 不存在有效端口 #${rawConnection.portIndex}`
      }
    }
    return { ok: true, world: pt }
  }
  if (!isEffectiveBusbar(targetEntry.record)) {
    return {
      ok: false,
      code: 'WIRE_INVALID_BUSBAR',
      targetId: rawConnection.targetId,
      message: `目标图元 "${rawConnection.targetId}" 不是有效母线（需 role === 'busbar' 且 hittable !== false）`
    }
  }
  const pt = computeBusbarWorldPoint(
    targetEntry.record,
    targetAnchor,
    rawConnection.segmentIndex,
    rawConnection.ratio
  )
  if (!pt) {
    return {
      ok: false,
      code: 'WIRE_INVALID_BUSBAR',
      targetId: rawConnection.targetId,
      message: `目标母线 "${rawConnection.targetId}" 线段 #${rawConnection.segmentIndex} 无效`
    }
  }
  return { ok: true, world: pt }
}

function collectNodeAndSubtreeAffectedWires(
  index: DocIndex,
  pageId: string,
  node: IObject,
  out: Set<string>
): void {
  const uuid = node.uuid
  if (typeof uuid === 'string' && uuid) {
    const devWires = index.wiresByDevice.get(uuid)
    if (devWires) {
      for (const wId of devWires) {
        if (index.byUuid.get(wId)?.pageId === pageId) out.add(wId)
      }
    }
    const busWires = index.wiresByBusbar.get(uuid)
    if (busWires) {
      for (const wId of busWires) {
        if (index.byUuid.get(wId)?.pageId === pageId) out.add(wId)
      }
    }
    if (node.tag === 'Line' && node.userData?.connections && typeof node.userData.connections === 'object') {
      out.add(uuid)
    }
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectNodeAndSubtreeAffectedWires(index, pageId, node.children[i], out)
    }
  }
}

/**
 * 利用反向索引 wiresByDevice / wiresByBusbar 增量收集受 changedIds 影响的导线集合（O(受影响导线数)，绝不扫全页）。
 * 若改动节点为 Group / Box 容器，自动递归该容器子树内的设备、母线与导线。
 */
export function collectAffectedWireIds(index: DocIndex, changedIds: Iterable<string>): Set<string> {
  const affected = new Set<string>()
  for (const id of changedIds) {
    const entry = index.byUuid.get(id)
    if (!entry) continue
    collectNodeAndSubtreeAffectedWires(index, entry.pageId, entry.record, affected)
  }
  return affected
}

/**
 * 计算单条导线的最新局部 points[]（始终保留首尾点与全部中间折点；悬空端与断链端保持原坐标不变）。
 * 若端点未发生任何数值变化，返回 null。
 */
export function computeSyncedWirePoints(
  index: DocIndex,
  wireUuid: string
): [number, number][] | null {
  const wireEntry = index.byUuid.get(wireUuid)
  if (!wireEntry || wireEntry.record.tag !== 'Line') return null
  const rawPoints = wireEntry.record.points
  if (!Array.isArray(rawPoints) || rawPoints.length < 2) return null
  const rawConn = wireEntry.record.userData?.connections
  if (!rawConn || typeof rawConn !== 'object' || Array.isArray(rawConn)) return null

  const wireAnchor = getAnchorWorldMatrix(index, wireUuid)
  const invWireAnchor = wireAnchor ? invertAffine(wireAnchor) : null
  if (!invWireAnchor) return null

  const conn = rawConn as Record<string, unknown>
  let nextPoints: [number, number][] | null = null

  for (const side of ['start', 'end'] as const) {
    const link = conn[side]
    if (link === undefined || link === null) continue
    const resolved = resolveConnectionWorldPoint(index, wireEntry.pageId, wireUuid, link)
    if (!resolved.ok) continue
    const [lx, ly] = applyAffineToPoint(invWireAnchor, resolved.world[0], resolved.world[1])
    const ptIdx = side === 'start' ? 0 : rawPoints.length - 1
    const prevPt = rawPoints[ptIdx]
    if (!Array.isArray(prevPt) || prevPt[0] !== lx || prevPt[1] !== ly) {
      if (!nextPoints) {
        nextPoints = rawPoints.map(p => [Number(p[0]), Number(p[1])] as [number, number])
      }
      nextPoints[ptIdx] = [lx, ly]
    }
  }
  return nextPoints
}

/** 仅计算受 changedIds 影响的导线最新 points[] 映射（纯函数，不修改原文档） */
export function computeAffectedWirePointUpdates(
  index: DocIndex,
  changedIds: Iterable<string>
): Map<string, [number, number][]> {
  const updates = new Map<string, [number, number][]>()
  const candidates = collectAffectedWireIds(index, changedIds)
  for (const wireId of candidates) {
    const nextPts = computeSyncedWirePoints(index, wireId)
    if (nextPts) updates.set(wireId, nextPts)
  }
  return updates
}

/** 在当前事务 Tx 内增量同步受影响导线端点，返回实际更新了端点的导线 UUID 列表 */
export function syncAffectedWiresInTx(tx: Tx, changedIds: Iterable<string>): string[] {
  const updates = computeAffectedWirePointUpdates(tx.index, changedIds)
  const updatedIds: string[] = []
  for (const [wireId, nextPoints] of updates.entries()) {
    if (tx.update(wireId, { points: nextPoints })) {
      updatedIds.push(wireId)
    }
  }
  return updatedIds
}

/** 可直接挂入 createDocStore({ derive: wireEndpointSyncHook }) 的增量导线端点派生钩子 */
export const wireEndpointSyncHook: DocDeriveHook = ({ tx, added, changed }) => {
  if (added.size === 0 && changed.size === 0) return
  const seeds = new Set<string>()
  for (const id of changed) seeds.add(id)
  for (const id of added) seeds.add(id)
  syncAffectedWiresInTx(tx, seeds)
}
