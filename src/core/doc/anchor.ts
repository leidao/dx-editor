import { getLabelAnchor, isValidAnchorHostId, type LabelAnchor } from '#core/doc/anchorReverseIndex'
import {
  cloneNodesWithAnchoredLabels,
  collectCascadedRemoveUuids,
  duplicateNodesWithAnchoredLabelsInTx,
  removeNodesWithAnchoredLabelsInTx,
  withLabelAnchor,
  type CloneAnchoredNodesOptions
} from '#core/doc/anchorTreeOps'
import type { DocDeriveContext, DocDeriveHook, DocIndex, Patch, Tx } from '#core/doc/types'
import { computeIndexedWorldAabb, computeRecordWorldAabb } from '#core/geometry/bounds2d'
import { applyAffineToPoint, composeAffine, getAnchorWorldMatrix, invertAffine, multiplyAffine } from '#core/geometry/transform2d'
import { isPlainObject, type IObject } from '#core/types'

export type { CloneAnchoredNodesOptions, LabelAnchor }
export {
  cloneNodesWithAnchoredLabels, collectCascadedRemoveUuids, duplicateNodesWithAnchoredLabelsInTx,
  getLabelAnchor, isValidAnchorHostId, removeNodesWithAnchoredLabelsInTx, withLabelAnchor
}

export type AnchorSide = 'top' | 'bottom' | 'left' | 'right'

const DEFAULT_SIDE_GAP = 8

function round3(v: number): number {
  const r = Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? 0 : r
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000
  return Object.is(r, -0) ? 0 : r
}

/** 计算使挂靠标签在世界坐标系下保持水平正立（世界基线角度 0°）的局部 rotate 弧度 */
export function computeUprightLocalRotation(
  index: DocIndex,
  parentUuid: string | null,
  scaleX = 1
): number {
  const flip = scaleX < 0 ? Math.PI : 0
  if (parentUuid === null) return round6(flip)
  const pm = getAnchorWorldMatrix(index, parentUuid)
  if (!pm) return round6(flip)
  let rot = Math.atan2(-pm[1], pm[3])
  const wx = pm[0] * Math.cos(rot) + pm[2] * Math.sin(rot)
  if ((scaleX >= 0 && wx < 0) || (scaleX < 0 && wx > 0)) {
    rot += rot <= 0 ? Math.PI : -Math.PI
  }
  return round6(rot)
}

/** 获取宿主旋转/缩放后的世界外框参考点（世界轴对齐外框中心，旋转任意角度均稳定不乱跳） */
export function getHostWorldReferencePoint(index: DocIndex, hostUuid: string): [number, number] | null {
  const box = computeIndexedWorldAabb(index, hostUuid)
  if (box) return [box.cx, box.cy]
  const mat = getAnchorWorldMatrix(index, hostUuid)
  return mat ? applyAffineToPoint(mat, 0, 0) : null
}

const ZERO_AABB = { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0, cy: 0, width: 0, height: 0 }

/**
 * 4 方位快选计算：根据宿主世界外框与标签水平正立世界内容框（兼容嵌套缩放/旋转组及 Group 宿主），
 * 计算使标签位于宿主指定方位外侧 gap 像素处的 { dx, dy }。
 */
export function computeAnchorOffsetForSide(
  hostRecord: IObject,
  labelRecord: IObject,
  side: AnchorSide,
  gap = DEFAULT_SIDE_GAP,
  index?: DocIndex
): { dx: number; dy: number } {
  const safeGap = typeof gap === 'number' && Number.isFinite(gap) ? gap : DEFAULT_SIDE_GAP
  const hostUuid = typeof hostRecord.uuid === 'string' ? hostRecord.uuid : ''
  const hostBox =
    (index && hostUuid && index.byUuid.has(hostUuid)
      ? computeIndexedWorldAabb(index, hostUuid)
      : null) ??
    computeRecordWorldAabb(hostRecord) ??
    ZERO_AABB
  const sx = Array.isArray(labelRecord.scale) && typeof labelRecord.scale[0] === 'number' ? labelRecord.scale[0] : 1
  const sy = Array.isArray(labelRecord.scale) && typeof labelRecord.scale[1] === 'number' ? labelRecord.scale[1] : 1
  const lblUuid = typeof labelRecord.uuid === 'string' ? labelRecord.uuid : ''
  const lblParent = index && lblUuid ? (index.byUuid.get(lblUuid)?.parentUuid ?? null) : null
  const uprightRot = index ? computeUprightLocalRotation(index, lblParent, sx) : 0
  let labelWorldLinear = composeAffine(0, 0, uprightRot, sx, sy)
  if (index && lblParent !== null) {
    const pm = getAnchorWorldMatrix(index, lblParent)
    if (pm) labelWorldLinear = multiplyAffine([pm[0], pm[1], pm[2], pm[3], 0, 0], labelWorldLinear)
  }
  const labelAtZero = computeRecordWorldAabb(labelRecord, labelWorldLinear) ?? ZERO_AABB
  const hhw = hostBox.width / 2
  const hhh = hostBox.height / 2
  const centerFixX = -(labelAtZero.minX + labelAtZero.maxX) / 2
  const centerFixY = -(labelAtZero.minY + labelAtZero.maxY) / 2

  switch (side) {
    case 'top':
      return { dx: round3(centerFixX), dy: round3(-hhh - safeGap - labelAtZero.maxY) }
    case 'bottom':
      return { dx: round3(centerFixX), dy: round3(hhh + safeGap - labelAtZero.minY) }
    case 'left':
      return { dx: round3(-hhw - safeGap - labelAtZero.maxX), dy: round3(centerFixY) }
    case 'right':
      return { dx: round3(hhw + safeGap - labelAtZero.minX), dy: round3(centerFixY) }
  }
}

function worldToLabelLocalPosition(
  index: DocIndex,
  parentUuid: string | null,
  wx: number,
  wy: number
): [number, number] {
  if (parentUuid === null) return [round3(wx), round3(wy)]
  const parentAnchor = getAnchorWorldMatrix(index, parentUuid)
  const invParent = parentAnchor ? invertAffine(parentAnchor) : null
  if (!invParent) return [round3(wx), round3(wy)]
  const [lx, ly] = applyAffineToPoint(invParent, wx, wy)
  return [round3(lx), round3(ly)]
}

function collectSubtreeHostIds(index: DocIndex, pageId: string, node: IObject, out: Set<string>): void {
  const uuid = node.uuid
  if (typeof uuid === 'string' && uuid && (index.labelsByHost.get(uuid)?.size ?? 0) > 0) {
    out.add(uuid)
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectSubtreeHostIds(index, pageId, node.children[i], out)
    }
  }
}

function inspectLabelPatchIntent(
  patches: readonly Patch[] | undefined,
  labelId: string
): { movedOrRotated: boolean; anchorUpdated: boolean } {
  if (!patches) return { movedOrRotated: true, anchorUpdated: false }
  let movedOrRotated = false
  let anchorUpdated = false
  for (let i = 0; i < patches.length; i++) {
    const p = patches[i]
    if (p.op === 'update' && p.uuid === labelId) {
      if ('position' in p.changes || 'rotate' in p.changes) movedOrRotated = true
      if ('userData' in p.changes) anchorUpdated = true
    } else if (p.op === 'insert' && p.node.uuid === labelId) {
      anchorUpdated = true
    }
  }
  return { movedOrRotated, anchorUpdated }
}

function collectSubtreeAnchoredLabels(node: IObject, out: Set<string>): void {
  const uuid = node.uuid
  if (typeof uuid === 'string' && uuid && getLabelAnchor(node)) {
    out.add(uuid)
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectSubtreeAnchoredLabels(node.children[i], out)
    }
  }
}

function syncSingleAnchoredLabelFromHost(tx: Tx, hostId: string, labelId: string): void {
  const hostEntry = tx.getEntry(hostId)
  const labelEntry = tx.getEntry(labelId)
  if (!hostEntry || !labelEntry || hostEntry.pageId !== labelEntry.pageId) return
  const anchor = getLabelAnchor(labelEntry.record)
  if (!anchor || anchor.id !== hostId) return
  const hostRef = getHostWorldReferencePoint(tx.index, hostId)
  if (!hostRef) return
  const nextPos = worldToLabelLocalPosition(
    tx.index,
    labelEntry.parentUuid,
    hostRef[0] + anchor.dx,
    hostRef[1] + anchor.dy
  )
  const curPos = labelEntry.record.position
  const posChanged =
    !Array.isArray(curPos) ||
    Math.abs(Number(curPos[0]) - nextPos[0]) > 1e-6 ||
    Math.abs(Number(curPos[1]) - nextPos[1]) > 1e-6
  const sx = Array.isArray(labelEntry.record.scale) && typeof labelEntry.record.scale[0] === 'number'
    ? labelEntry.record.scale[0]
    : 1
  const targetRot = computeUprightLocalRotation(tx.index, labelEntry.parentUuid, sx)
  const curRot = typeof labelEntry.record.rotate === 'number' ? labelEntry.record.rotate : 0
  const rotChanged = Math.abs(curRot - targetRot) > 1e-6
  if (!posChanged && !rotChanged) return
  const patch: Record<string, unknown> = {}
  if (posChanged) patch.position = nextPos
  if (rotChanged) patch.rotate = targetRot
  tx.update(labelId, patch)
}

function recomputeLabelAnchorOffsetInTx(tx: Tx, labelId: string): void {
  const labelEntry = tx.getEntry(labelId)
  if (!labelEntry) return
  const anchor = getLabelAnchor(labelEntry.record)
  if (!anchor) return
  const hostEntry = tx.getEntry(anchor.id)
  if (!hostEntry || hostEntry.pageId !== labelEntry.pageId) return
  const hostRef = getHostWorldReferencePoint(tx.index, anchor.id)
  const labelMat = getAnchorWorldMatrix(tx.index, labelId)
  if (!hostRef || !labelMat) return
  const [labelWx, labelWy] = applyAffineToPoint(labelMat, 0, 0)
  const nextDx = round3(labelWx - hostRef[0])
  const nextDy = round3(labelWy - hostRef[1])
  const offsetChanged = Math.abs(nextDx - anchor.dx) > 1e-6 || Math.abs(nextDy - anchor.dy) > 1e-6
  const sx = Array.isArray(labelEntry.record.scale) && typeof labelEntry.record.scale[0] === 'number'
    ? labelEntry.record.scale[0]
    : 1
  const targetRot = computeUprightLocalRotation(tx.index, labelEntry.parentUuid, sx)
  const curRot = typeof labelEntry.record.rotate === 'number' ? labelEntry.record.rotate : 0
  const rotChanged = Math.abs(curRot - targetRot) > 1e-6
  if (!offsetChanged && !rotChanged) return
  const patch: Record<string, unknown> = {}
  if (offsetChanged) {
    patch.userData = withLabelAnchor(
      isPlainObject(labelEntry.record.userData) ? labelEntry.record.userData : undefined,
      { id: anchor.id, dx: nextDx, dy: nextDy }
    )
  }
  if (rotChanged) patch.rotate = targetRot
  tx.update(labelId, patch)
}

/** 在事务内增量同步受影响的挂靠标签位置（宿主变换 -> 更新标签位置且正立不倒字；单拖标签或仅含标签的组 -> 反算 dx/dy） */
export function syncAffectedAnchorsInTx(ctx: DocDeriveContext): void {
  const { tx, added, changed, patches } = ctx
  if (added.size === 0 && changed.size === 0) return

  const affectedHosts = new Set<string>()
  const containerMovedLabels = new Set<string>()
  for (const id of changed) {
    const entry = tx.getEntry(id)
    if (!entry) continue
    collectSubtreeHostIds(tx.index, entry.pageId, entry.record, affectedHosts)
    if (Array.isArray(entry.record.children)) {
      for (let i = 0; i < entry.record.children.length; i++) {
        collectSubtreeAnchoredLabels(entry.record.children[i], containerMovedLabels)
      }
    }
  }
  for (const id of added) {
    const entry = tx.getEntry(id)
    if (entry) collectSubtreeHostIds(tx.index, entry.pageId, entry.record, affectedHosts)
  }

  const syncedLabels = new Set<string>()
  for (const hostId of affectedHosts) {
    const labels = tx.index.labelsByHost.get(hostId)
    if (!labels) continue
    for (const labelId of labels) {
      syncSingleAnchoredLabelFromHost(tx, hostId, labelId)
      syncedLabels.add(labelId)
    }
  }

  const candidateLabels = new Set<string>([...changed, ...added, ...containerMovedLabels])
  for (const labelId of candidateLabels) {
    if (syncedLabels.has(labelId)) continue
    const labelEntry = tx.getEntry(labelId)
    if (!labelEntry) continue
    const anchor = getLabelAnchor(labelEntry.record)
    if (!anchor) continue
    if (containerMovedLabels.has(labelId)) {
      recomputeLabelAnchorOffsetInTx(tx, labelId)
      continue
    }
    const intent = inspectLabelPatchIntent(patches, labelId)
    if (intent.anchorUpdated) {
      syncSingleAnchoredLabelFromHost(tx, anchor.id, labelId)
    } else if (intent.movedOrRotated) {
      recomputeLabelAnchorOffsetInTx(tx, labelId)
    }
  }
}

/** 可直接挂入 createDocStore({ derive: anchorSyncHook }) 的标签挂靠联动钩子 */
export const anchorSyncHook: DocDeriveHook = ctx => {
  syncAffectedAnchorsInTx(ctx)
}
