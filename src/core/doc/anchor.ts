import {
  getLabelAnchor,
  isValidAnchorHostId,
  type LabelAnchor
} from '#core/doc/anchorReverseIndex'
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
import {
  applyAffineToPoint,
  composeAffine,
  getAnchorWorldMatrix,
  invertAffine
} from '#core/geometry/transform2d'
import { isPlainObject, type IObject } from '#core/types'

export type { CloneAnchoredNodesOptions, LabelAnchor }
export {
  cloneNodesWithAnchoredLabels,
  collectCascadedRemoveUuids,
  duplicateNodesWithAnchoredLabelsInTx,
  getLabelAnchor,
  isValidAnchorHostId,
  removeNodesWithAnchoredLabelsInTx,
  withLabelAnchor
}

export type AnchorSide = 'top' | 'bottom' | 'left' | 'right'

const DEFAULT_SIDE_GAP = 8

function round3(v: number): number {
  const r = Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? 0 : r
}

/** 获取宿主旋转/缩放后的世界外框参考点（世界轴对齐外框中心，旋转任意角度均稳定不乱跳） */
export function getHostWorldReferencePoint(index: DocIndex, hostUuid: string): [number, number] | null {
  const box = computeIndexedWorldAabb(index, hostUuid)
  if (box) return [box.cx, box.cy]
  const mat = getAnchorWorldMatrix(index, hostUuid)
  return mat ? applyAffineToPoint(mat, 0, 0) : null
}

/**
 * 4 方位快选计算：根据宿主外框与标签自身局部内容框（含 textAlign/textBaseline/offset/scale），
 * 计算使标签水平正立（rotate: 0）且恰好位于宿主指定方位外侧 gap 像素处的 { dx, dy }。
 */
export function computeAnchorOffsetForSide(
  hostRecord: IObject,
  labelRecord: IObject,
  side: AnchorSide,
  gap = DEFAULT_SIDE_GAP
): { dx: number; dy: number } {
  const safeGap = typeof gap === 'number' && Number.isFinite(gap) ? gap : DEFAULT_SIDE_GAP
  const hostBox = computeRecordWorldAabb(hostRecord) ?? {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
    cx: 0,
    cy: 0,
    width: 0,
    height: 0
  }
  const sx = Array.isArray(labelRecord.scale) && typeof labelRecord.scale[0] === 'number' ? labelRecord.scale[0] : 1
  const sy = Array.isArray(labelRecord.scale) && typeof labelRecord.scale[1] === 'number' ? labelRecord.scale[1] : 1
  const labelAtZero = computeRecordWorldAabb(labelRecord, composeAffine(0, 0, 0, sx, sy)) ?? {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
    cx: 0,
    cy: 0,
    width: 0,
    height: 0
  }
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
  const curRot = typeof labelEntry.record.rotate === 'number' ? labelEntry.record.rotate : 0
  const rotChanged = curRot !== 0
  if (!posChanged && !rotChanged) return
  const patch: Record<string, unknown> = {}
  if (posChanged) patch.position = nextPos
  if (rotChanged) patch.rotate = 0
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
  const curRot = typeof labelEntry.record.rotate === 'number' ? labelEntry.record.rotate : 0
  const rotChanged = curRot !== 0
  if (!offsetChanged && !rotChanged) return
  const patch: Record<string, unknown> = {}
  if (offsetChanged) {
    patch.userData = withLabelAnchor(
      isPlainObject(labelEntry.record.userData) ? labelEntry.record.userData : undefined,
      { id: anchor.id, dx: nextDx, dy: nextDy }
    )
  }
  if (rotChanged) patch.rotate = 0
  tx.update(labelId, patch)
}

/** 在事务内增量同步受影响的挂靠标签位置（宿主变换 -> 更新标签位置且 rotate:0；单拖标签 -> 反算 dx/dy） */
export function syncAffectedAnchorsInTx(ctx: DocDeriveContext): void {
  const { tx, added, changed, patches } = ctx
  if (added.size === 0 && changed.size === 0) return

  const affectedHosts = new Set<string>()
  for (const id of changed) {
    const entry = tx.getEntry(id)
    if (entry) collectSubtreeHostIds(tx.index, entry.pageId, entry.record, affectedHosts)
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

  const candidateLabels = new Set<string>([...changed, ...added])
  for (const labelId of candidateLabels) {
    if (syncedLabels.has(labelId)) continue
    const labelEntry = tx.getEntry(labelId)
    if (!labelEntry) continue
    const anchor = getLabelAnchor(labelEntry.record)
    if (!anchor) continue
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
