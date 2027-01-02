import type { EditOpIssue } from '#core/ai/ops'
import type { DocIndex, DocNodeEntry } from '#core/doc/types'
import { computeIndexedWorldAabb } from '#core/geometry/bounds2d'
import {
  applyAffineToPoint,
  computeBusbarWorldPoint,
  getAnchorWorldMatrix,
  getPortWorldPointById
} from '#core/geometry/transform2d'
import { round3, round6 } from '#core/symbol/imageSafety'
import { getEffectiveLineRole, isEffectiveBusbar } from '#core/topology/lineRole'
import type { WireConnection } from '#core/topology/wireData'
import { getSymbolPorts, type IObject } from '#core/types'

export function resolveNodeInPage(index: DocIndex, pageId: string, ref: string): DocNodeEntry | undefined {
  const direct = index.byUuid.get(ref)
  if (direct && direct.pageId === pageId) return direct
  const trimmed = ref.trim()
  for (const entry of index.byUuid.values()) {
    if (entry.pageId !== pageId) continue
    if (entry.record.tag !== 'Text' && entry.record.name === trimmed) return entry
  }
  for (const entry of index.byUuid.values()) {
    if (entry.pageId !== pageId) continue
    if (entry.record.name === trimmed || entry.record.text === trimmed) return entry
  }
  return undefined
}

export function resolveWireInPage(index: DocIndex, pageId: string, ref: string): DocNodeEntry | undefined {
  const direct = index.byUuid.get(ref)
  if (direct && direct.pageId === pageId && direct.record.tag === 'Line' && getEffectiveLineRole(direct.record) === 'wire') {
    return direct
  }
  const trimmed = ref.trim()
  for (const entry of index.byUuid.values()) {
    if (entry.pageId !== pageId || entry.record.tag !== 'Line') continue
    if (getEffectiveLineRole(entry.record) === 'wire' && entry.record.name === trimmed) return entry
  }
  return undefined
}

export type ParsedEndpoint =
  | { readonly kind: 'port'; readonly uuid: string; readonly portIndex: number }
  | { readonly kind: 'deviceAuto'; readonly uuid: string }
  | { readonly kind: 'bus'; readonly uuid: string }

export function parseConnectEndpoint(
  index: DocIndex,
  pageId: string,
  spec: string,
  opIndex: number
): { ok: true; ep: ParsedEndpoint } | { ok: false; issue: EditOpIssue } {
  const wholeHit = resolveNodeInPage(index, pageId, spec)
  if (wholeHit) {
    if (isEffectiveBusbar(wholeHit.record)) {
      return { ok: true, ep: { kind: 'bus', uuid: wholeHit.record.uuid } }
    }
    if (wholeHit.record.tag === 'Img' && getSymbolPorts(wholeHit.record).length > 0) {
      return { ok: true, ep: { kind: 'deviceAuto', uuid: wholeHit.record.uuid } }
    }
    return {
      ok: false,
      issue: {
        opIndex,
        code: 'OP_INVALID_PORT',
        targetId: wholeHit.record.uuid,
        message: `第 ${opIndex} 条操作：目标 "${spec}" 不是有效母线或带端口的设备`
      }
    }
  }

  const colonIdx = spec.lastIndexOf(':')
  if (colonIdx <= 0) {
    return {
      ok: false,
      issue: { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: spec, message: `第 ${opIndex} 条操作：未找到连接目标 "${spec}"` }
    }
  }
  const nodePart = spec.slice(0, colonIdx).trim()
  const portPart = spec.slice(colonIdx + 1).trim()
  const targetEntry = resolveNodeInPage(index, pageId, nodePart)
  if (!targetEntry) {
    return {
      ok: false,
      issue: { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: nodePart, message: `第 ${opIndex} 条操作：未找到连接目标 "${nodePart}"` }
    }
  }
  if (!/^\d+$/.test(portPart)) {
    return {
      ok: false,
      issue: { opIndex, code: 'OP_INVALID_PORT', targetId: targetEntry.record.uuid, message: `第 ${opIndex} 条操作：端口索引 "${portPart}" 必须为非负整数` }
    }
  }
  const portIndex = Number(portPart)
  const ports = targetEntry.record.tag === 'Img' ? getSymbolPorts(targetEntry.record) : []
  if (portIndex < 0 || portIndex >= ports.length) {
    return {
      ok: false,
      issue: {
        opIndex,
        code: 'OP_INVALID_PORT',
        targetId: targetEntry.record.uuid,
        message: `第 ${opIndex} 条操作：设备 "${targetEntry.record.uuid}" 不存在端口 #${portIndex}（可用端口数：${ports.length}）`
      }
    }
  }
  return { ok: true, ep: { kind: 'port', uuid: targetEntry.record.uuid, portIndex } }
}

/** 将目标世界点正交投影到有效母线最近线段，返回精确 { connection, world } */
export function projectPointOntoBusbar(
  index: DocIndex,
  busUuid: string,
  targetWorld: readonly [number, number]
): { connection: WireConnection; world: [number, number] } | null {
  const entry = index.byUuid.get(busUuid)
  const mat = entry ? getAnchorWorldMatrix(index, busUuid) : null
  const pts = entry?.record.points
  if (!entry || !mat || !Array.isArray(pts) || pts.length < 2) return null

  let bestSeg = 0
  let bestRatio = 0.5
  let bestDist = Infinity
  for (let i = 0; i < pts.length - 1; i++) {
    const wa = applyAffineToPoint(mat, Number(pts[i][0]) || 0, Number(pts[i][1]) || 0)
    const wb = applyAffineToPoint(mat, Number(pts[i + 1][0]) || 0, Number(pts[i + 1][1]) || 0)
    const vx = wb[0] - wa[0]
    const vy = wb[1] - wa[1]
    const lenSq = vx * vx + vy * vy
    const rawT = lenSq > 1e-9 ? ((targetWorld[0] - wa[0]) * vx + (targetWorld[1] - wa[1]) * vy) / lenSq : 0
    const ratio = round6(Math.max(0, Math.min(1, rawT)))
    const proj = computeBusbarWorldPoint(entry.record, mat, i, ratio)
    if (!proj) continue
    const d = Math.hypot(targetWorld[0] - proj[0], targetWorld[1] - proj[1])
    if (d < bestDist) {
      bestDist = d
      bestSeg = i
      bestRatio = ratio
    }
  }
  const world = computeBusbarWorldPoint(entry.record, mat, bestSeg, bestRatio)
  if (!world) return null
  return { connection: { targetId: busUuid, segmentIndex: bestSeg, ratio: bestRatio }, world }
}

/** 挑选设备朝向目标参考点距离最近的端口下标 */
export function pickNearestPortIndex(
  index: DocIndex,
  deviceUuid: string,
  refWorld: readonly [number, number]
): number | null {
  const entry = index.byUuid.get(deviceUuid)
  if (!entry || entry.record.tag !== 'Img') return null
  const ports = getSymbolPorts(entry.record)
  if (ports.length === 0) return null
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < ports.length; i++) {
    const pt = getPortWorldPointById(index, deviceUuid, i)
    if (!pt) continue
    const d = Math.hypot(pt[0] - refWorld[0], pt[1] - refWorld[1])
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  return bestIdx
}

export function resolveBothWireEndpoints(
  index: DocIndex,
  fromEp: ParsedEndpoint,
  toEp: ParsedEndpoint
): { start: { conn: WireConnection; world: [number, number] }; end: { conn: WireConnection; world: [number, number] } } | null {
  const centerOf = (id: string): [number, number] => {
    const b = computeIndexedWorldAabb(index, id)
    return b ? [b.cx, b.cy] : [0, 0]
  }
  const resolvePortSide = (ep: ParsedEndpoint, peerId: string): { conn: WireConnection; world: [number, number] } | null => {
    if (ep.kind === 'bus') return null
    const pIdx = ep.kind === 'port' ? ep.portIndex : pickNearestPortIndex(index, ep.uuid, centerOf(peerId))
    if (pIdx === null) return null
    const pt = getPortWorldPointById(index, ep.uuid, pIdx)
    return pt ? { conn: { targetId: ep.uuid, portIndex: pIdx }, world: pt } : null
  }
  let start = resolvePortSide(fromEp, toEp.uuid)
  let end = resolvePortSide(toEp, fromEp.uuid)
  if (!start && fromEp.kind === 'bus') {
    const proj = projectPointOntoBusbar(index, fromEp.uuid, end ? end.world : centerOf(toEp.uuid))
    if (proj) start = { conn: proj.connection, world: proj.world }
  }
  if (!end && toEp.kind === 'bus') {
    const proj = projectPointOntoBusbar(index, toEp.uuid, start ? start.world : centerOf(fromEp.uuid))
    if (proj) end = { conn: proj.connection, world: proj.world }
  }
  return start && end ? { start, end } : null
}

/** 构建首尾精确对齐连接端点的正交/直连导线记录 */
export function buildConnectedWireRecord(
  wireUuid: string,
  wireName: string,
  startWorld: readonly [number, number],
  endWorld: readonly [number, number],
  startConn: WireConnection,
  endConn: WireConnection,
  darkBg: boolean
): IObject {
  const dx = endWorld[0] - startWorld[0]
  const dy = endWorld[1] - startWorld[1]
  const localPoints: [number, number][] =
    Math.abs(dx) < 1e-3 || Math.abs(dy) < 1e-3
      ? [[0, 0], [dx, dy]]
      : [[0, 0], [0, round3(dy / 2)], [dx, round3(dy / 2)], [dx, dy]]

  return {
    tag: 'Line',
    uuid: wireUuid,
    name: wireName,
    position: [startWorld[0], startWorld[1]],
    points: localPoints,
    index: 1,
    style: {
      strokeStyle: darkBg ? '#56B6FF' : '#1B68D7',
      lineWidth: 3.2,
      lineCap: 'round',
      lineJoin: 'round'
    },
    userData: {
      role: 'wire',
      connections: { start: startConn, end: endConn }
    }
  }
}
