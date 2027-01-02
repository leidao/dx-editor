import { worldDeltaToParentLocalDelta } from '#core/ai/opPlacement'
import type { EditOpIssue, EditOpSide } from '#core/ai/opsSchema'
import { resolveNodeInPage } from '#core/ai/opWiring'
import {
  computeAnchorOffsetForSide,
  computeUprightLocalRotation,
  getHostWorldReferencePoint,
  getLabelAnchor,
  withLabelAnchor
} from '#core/doc/anchor'
import type { DocIndex, DocNodeEntry, Tx } from '#core/doc/types'
import { computeIndexedWorldAabb, computeRecordWorldAabb, type WorldAabb } from '#core/geometry/bounds2d'
import {
  applyAffineToPoint,
  composeAffine,
  getAnchorWorldMatrix,
  invertAffine,
  multiplyAffine
} from '#core/geometry/transform2d'
import { round3 } from '#core/symbol/imageSafety'
import { isEffectiveBusbar } from '#core/topology/lineRole'
import { isPlainObject, type IObject } from '#core/types'

const DEFAULT_LABEL_GAP = 8

function clamp(val: number, lo: number, hi: number): number {
  return val < lo ? lo : val > hi ? hi : val
}

function readFiniteCoord(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback
}

function computeUprightLabelZeroBox(
  index: DocIndex,
  parentUuid: string | null,
  labelRec: IObject
): { targetRot: number; zeroBox: WorldAabb } | null {
  const sx = Array.isArray(labelRec.scale) ? readFiniteCoord(labelRec.scale[0], 1) : 1
  const sy = Array.isArray(labelRec.scale) ? readFiniteCoord(labelRec.scale[1], 1) : 1
  const targetRot = computeUprightLocalRotation(index, parentUuid, sx)
  let linearMat = composeAffine(0, 0, targetRot, sx, sy)
  if (parentUuid !== null) {
    const pm = getAnchorWorldMatrix(index, parentUuid)
    if (!pm) return null
    linearMat = multiplyAffine([pm[0], pm[1], pm[2], pm[3], 0, 0], linearMat)
  }
  const zeroBox = computeRecordWorldAabb(labelRec, linearMat)
  return zeroBox ? { targetRot, zeroBox } : null
}

function resolveTextLabelInPage(
  index: DocIndex,
  pageId: string,
  ref: string
): { kind: 'ok'; entry: DocNodeEntry } | { kind: 'notText'; entry: DocNodeEntry } | { kind: 'missing' } {
  const direct = index.byUuid.get(ref)
  if (direct && direct.pageId === pageId) {
    return direct.record.tag === 'Text' ? { kind: 'ok', entry: direct } : { kind: 'notText', entry: direct }
  }
  const trimmed = ref.trim()
  for (const entry of index.byUuid.values()) {
    if (entry.pageId !== pageId || entry.record.tag !== 'Text') continue
    if (entry.record.name === trimmed || entry.record.text === trimmed) {
      return { kind: 'ok', entry }
    }
  }
  const fallback = resolveNodeInPage(index, pageId, ref)
  if (fallback) return { kind: 'notText', entry: fallback }
  return { kind: 'missing' }
}

function isAutoHostCandidate(record: IObject, excludeUuid: string): boolean {
  if (record.uuid === excludeUuid || record.visible === false) return false
  if (record.tag === 'Img') return true
  if (isEffectiveBusbar(record)) return true
  return record.tag === 'Ellipse'
}

/** 为自由未挂靠文本按最近包围盒自动关联同页宿主设备或有效母线 */
export function findNearestHostForFreeLabel(
  index: DocIndex,
  pageId: string,
  labelUuid: string,
  labelBox: WorldAabb
): DocNodeEntry | null {
  let bestEntry: DocNodeEntry | null = null
  let bestEdgeDist = Infinity
  let bestClampedDist = Infinity
  let bestCenterDist = Infinity

  const scan = (allowAnyVisible: boolean) => {
    for (const [uuid, entry] of index.byUuid.entries()) {
      if (entry.pageId !== pageId || uuid === labelUuid) continue
      const rec = entry.record
      if (rec.visible === false || rec.tag === 'Group' || rec.tag === 'Box') continue
      if (!allowAnyVisible && !isAutoHostCandidate(rec, labelUuid)) continue
      const candBox = computeIndexedWorldAabb(index, uuid, rec.tag === 'Line')
      if (!candBox) continue
      const dx = Math.max(0, labelBox.minX - candBox.maxX, candBox.minX - labelBox.maxX)
      const dy = Math.max(0, labelBox.minY - candBox.maxY, candBox.minY - labelBox.maxY)
      const edgeDist = Math.hypot(dx, dy)
      const nearX = clamp(labelBox.cx, candBox.minX, candBox.maxX)
      const nearY = clamp(labelBox.cy, candBox.minY, candBox.maxY)
      const clampedDist = Math.hypot(labelBox.cx - nearX, labelBox.cy - nearY)
      const centerDist = Math.hypot(labelBox.cx - candBox.cx, labelBox.cy - candBox.cy)
      if (
        edgeDist < bestEdgeDist - 1e-6 ||
        (Math.abs(edgeDist - bestEdgeDist) <= 1e-6 &&
          (clampedDist < bestClampedDist - 1e-6 ||
            (Math.abs(clampedDist - bestClampedDist) <= 1e-6 && centerDist < bestCenterDist)))
      ) {
        bestEdgeDist = edgeDist
        bestClampedDist = clampedDist
        bestCenterDist = centerDist
        bestEntry = entry
      }
    }
  }

  scan(false)
  if (!bestEntry) scan(true)
  return bestEntry
}

function worldPointToLocal(index: DocIndex, parentUuid: string | null, wx: number, wy: number): [number, number] | null {
  if (parentUuid === null) return [round3(wx), round3(wy)]
  const parentMat = getAnchorWorldMatrix(index, parentUuid)
  const inv = parentMat ? invertAffine(parentMat) : null
  if (!inv) return null
  const [lx, ly] = applyAffineToPoint(inv, wx, wy)
  return [round3(lx), round3(ly)]
}

/** 在事务中执行 moveLabel：兼容显式挂靠标签与老图/DSL 自由未挂靠文本，其余图元 0 改动 */
export function executeMoveLabelInTx(
  tx: Tx,
  pageId: string,
  op: { readonly id: string; readonly side: EditOpSide; readonly gap?: number; readonly near?: string },
  opIndex: number
): EditOpIssue | null {
  const found = resolveTextLabelInPage(tx.index, pageId, op.id)
  if (found.kind === 'missing') {
    return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.id, message: `第 ${opIndex} 条操作：未找到文本标签 "${op.id}"` }
  }
  if (found.kind === 'notText') {
    return {
      opIndex,
      code: 'OP_INVALID_PAYLOAD',
      targetId: found.entry.record.uuid,
      message: `第 ${opIndex} 条操作：moveLabel 目标 "${op.id}" 必须为 Text 文本节点（实际为 ${found.entry.record.tag}）`
    }
  }

  const labelEntry = found.entry
  const labelRec = labelEntry.record
  const gap = op.gap ?? DEFAULT_LABEL_GAP
  const existingAnchor = getLabelAnchor(labelRec)
  const anchoredHost = existingAnchor ? tx.index.byUuid.get(existingAnchor.id) : undefined
  const hasSamePageAnchor = Boolean(existingAnchor && anchoredHost && anchoredHost.pageId === pageId)

  let explicitNear: DocNodeEntry | undefined
  if (op.near !== undefined) {
    explicitNear = resolveNodeInPage(tx.index, pageId, op.near)
    if (!explicitNear) {
      return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.near, message: `第 ${opIndex} 条操作：未找到参考图元 "${op.near}"` }
    }
    if (explicitNear.record.uuid === labelRec.uuid) {
      return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：moveLabel 参考目标不能为标签自身` }
    }
  }

  // 1. 已有显式 userData.anchor 且参考宿主即挂靠宿主：复用 computeAnchorOffsetForSide 精确更新 dx/dy 与世界坐标
  if (hasSamePageAnchor && (!explicitNear || explicitNear.record.uuid === existingAnchor!.id)) {
    const hostId = existingAnchor!.id
    const { dx, dy } = computeAnchorOffsetForSide(anchoredHost!.record, labelRec, op.side, gap, tx.index)
    const hostRef = getHostWorldReferencePoint(tx.index, hostId)
    if (!hostRef) {
      return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: hostId, message: `第 ${opIndex} 条操作：无法计算宿主 "${hostId}" 世界参考点` }
    }
    const nextPos = worldPointToLocal(tx.index, labelEntry.parentUuid, hostRef[0] + dx, hostRef[1] + dy)
    if (!nextPos) {
      return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：父容器变换矩阵奇异` }
    }
    const sx = Array.isArray(labelRec.scale) ? readFiniteCoord(labelRec.scale[0], 1) : 1
    const targetRot = computeUprightLocalRotation(tx.index, labelEntry.parentUuid, sx)
    const rotChanged =
      typeof labelRec.rotate === 'number' && !Number.isFinite(labelRec.rotate)
        ? true
        : Math.abs(readFiniteCoord(labelRec.rotate, 0) - targetRot) > 1e-6
    const prevUd = isPlainObject(labelRec.userData) ? labelRec.userData : undefined
    tx.update(labelRec.uuid, {
      position: nextPos,
      ...(rotChanged ? { rotate: targetRot } : {}),
      userData: withLabelAnchor(prevUd, { id: hostId, dx, dy })
    })
    return null
  }

  // 2. 老图/DSL 自由未挂靠文本（或指定了外部参考 near）：贴着宿主指定 side + gap 重排，不篡改其他图元
  const curBox = computeIndexedWorldAabb(tx.index, labelRec.uuid)
  if (!curBox) {
    return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：无法计算标签 "${labelRec.uuid}" 外框` }
  }
  const refEntry = explicitNear ?? findNearestHostForFreeLabel(tx.index, pageId, labelRec.uuid, curBox)
  if (!refEntry) {
    return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：页面内未找到可供标签关联的宿主图元` }
  }
  const refBox = computeIndexedWorldAabb(tx.index, refEntry.record.uuid, refEntry.record.tag === 'Line')
  if (!refBox) {
    return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: refEntry.record.uuid, message: `第 ${opIndex} 条操作：无法计算参考图元外框` }
  }

  const upright = hasSamePageAnchor ? computeUprightLabelZeroBox(tx.index, labelEntry.parentUuid, labelRec) : null
  if (hasSamePageAnchor && !upright) {
    return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：无法计算正立标签外框` }
  }
  const boxW = upright ? upright.zeroBox.width : curBox.width
  const boxH = upright ? upright.zeroBox.height : curBox.height

  const isBus = isEffectiveBusbar(refEntry.record)
  let targetCx = refBox.cx
  let targetCy = refBox.cy
  if (isBus && refBox.width >= 160 && refBox.width > refBox.height * 3 && (op.side === 'top' || op.side === 'bottom')) {
    const lo = refBox.minX + boxW / 2
    const hi = Math.max(lo, refBox.maxX - boxW / 2)
    targetCx = clamp(curBox.cx, lo, hi)
  } else if (isBus && refBox.height >= 160 && refBox.height > refBox.width * 3 && (op.side === 'left' || op.side === 'right')) {
    const lo = refBox.minY + boxH / 2
    const hi = Math.max(lo, refBox.maxY - boxH / 2)
    targetCy = clamp(curBox.cy, lo, hi)
  }

  if (op.side === 'top') targetCy = refBox.minY - gap - boxH / 2
  else if (op.side === 'bottom') targetCy = refBox.maxY + gap + boxH / 2
  else if (op.side === 'left') targetCx = refBox.minX - gap - boxW / 2
  else targetCx = refBox.maxX + gap + boxW / 2

  if (hasSamePageAnchor && upright) {
    const hostId = existingAnchor!.id
    const hostRef = getHostWorldReferencePoint(tx.index, hostId)
    if (!hostRef) {
      return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: hostId, message: `第 ${opIndex} 条操作：无法计算宿主 "${hostId}" 世界参考点` }
    }
    const nextDx = round3(targetCx - upright.zeroBox.cx - hostRef[0])
    const nextDy = round3(targetCy - upright.zeroBox.cy - hostRef[1])
    const nextLocalPos = worldPointToLocal(tx.index, labelEntry.parentUuid, hostRef[0] + nextDx, hostRef[1] + nextDy)
    if (!nextLocalPos) {
      return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：父容器变换矩阵奇异` }
    }
    const rotChanged =
      typeof labelRec.rotate === 'number' && !Number.isFinite(labelRec.rotate)
        ? true
        : Math.abs(readFiniteCoord(labelRec.rotate, 0) - upright.targetRot) > 1e-6
    const prevUd = isPlainObject(labelRec.userData) ? labelRec.userData : undefined
    tx.update(labelRec.uuid, {
      position: nextLocalPos,
      ...(rotChanged ? { rotate: upright.targetRot } : {}),
      userData: withLabelAnchor(prevUd, { id: hostId, dx: nextDx, dy: nextDy })
    })
    return null
  }

  const localDelta = worldDeltaToParentLocalDelta(tx.index, labelEntry.parentUuid, targetCx - curBox.cx, targetCy - curBox.cy)
  if (!localDelta) {
    return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: labelRec.uuid, message: `第 ${opIndex} 条操作：父容器变换矩阵奇异` }
  }
  const prevPos = labelRec.position
  const prevX = Array.isArray(prevPos) ? readFiniteCoord(prevPos[0], 0) : 0
  const prevY = Array.isArray(prevPos) ? readFiniteCoord(prevPos[1], 0) : 0
  const nextLocalPos: [number, number] = [
    round3(prevX + localDelta[0]),
    round3(prevY + localDelta[1])
  ]

  tx.update(labelRec.uuid, { position: nextLocalPos })
  return null
}
