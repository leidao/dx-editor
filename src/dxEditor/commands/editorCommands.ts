import { collectCascadedRemoveUuids } from '#core/doc/anchor'
import type { Commit, StopId, Tx } from '#core/doc/types'
import { applyAffineToPoint, getAnchorWorldMatrix, invertAffine } from '#core/geometry/transform2d'
import type { IObject } from '#core/types'
import type { Object2D } from '@/dxCanvas'
import type { Pose } from '../affine'
import { snapshotChildren } from '../design'
import { healDeletedJunctionsInTx } from './junctionCommands'

export interface CommandCapableEditor {
  transact(
    label: string,
    fn: (tx: Tx) => void,
    options?: {
      interactive?: boolean
      historyGroup?: symbol
      groupTargetKey?: string
      focusUuids?: readonly string[]
      rethrow?: boolean
    }
  ): Commit | null
  beginStop(): StopId
  squashStop(stop: StopId, label: string, focusUuids?: readonly string[]): Commit | null
  rollbackStop(stop: StopId): Commit | null
  getLiveNode(uuid: string): Object2D | undefined
  stagePreparedNode?(node: Object2D): void
  clearStagedPreparedNodes?(): void
  endHistoryGroup?(group?: symbol): void
}

export function gestureTargetKeyOf(targets?: Object2D | readonly Object2D[] | null): string {
  if (!targets) return ''
  if (Array.isArray(targets)) return targets.map(t => t.uuid).sort().join(',')
  return (targets as Object2D).uuid ?? ''
}

/** 将尚未入库的临时 Object2D 实例清洗为符合 Schema v2 的纯数据记录（剥离 _points/_movePoints 并迁移数值样式） */
export function canonicalizeDraftObject(node: Object2D): IObject {
  return snapshotChildren([node])[0]
}
export function canonicalizeDraftObjects(nodes: readonly Object2D[]): IObject[] {
  return snapshotChildren([...nodes])
}

/** 批量插入纯数据图元（默认追加到当前激活页顶层或指定父组） */
export function insertRecordsCommand(
  editor: CommandCapableEditor,
  records: readonly IObject[],
  options?: { label?: string; parentUuid?: string | null; index?: number; interactive?: boolean }
): Commit | null {
  if (records.length === 0) return null
  const focusUuids = records.map(r => String(r.uuid ?? '')).filter(Boolean)
  try {
    return editor.transact(
      options?.label ?? '添加',
      tx => {
        let idx = options?.index
        for (const rec of records) {
          tx.insert(rec, { parentUuid: options?.parentUuid ?? null, ...(idx !== undefined ? { index: idx++ } : {}) })
        }
      },
      { interactive: options?.interactive, focusUuids }
    )
  } finally {
    editor.clearStagedPreparedNodes?.()
  }
}

/** 单节点或多节点属性更新命令（支持连续滑块/调色器 historyGroup 自动折叠） */
export function updateNodesCommand(
  editor: CommandCapableEditor,
  entries: ReadonlyArray<{
    readonly uuid: string
    readonly patch: Record<string, unknown> | ((prev: IObject) => Record<string, unknown>)
  }>,
  options?: {
    label?: string
    interactive?: boolean
    historyGroup?: symbol
    groupTargetKey?: string
  }
): Commit | null {
  if (entries.length === 0) return null
  const focusUuids = entries.map(e => e.uuid)
  const groupTargetKey = options?.groupTargetKey ?? [...focusUuids].sort().join(',')
  return editor.transact(
    options?.label ?? '编辑图形',
    tx => {
      for (const item of entries) {
        if (!tx.getEntry(item.uuid)) continue
        tx.update(item.uuid, item.patch)
      }
    },
    {
      interactive: options?.interactive,
      historyGroup: options?.historyGroup,
      groupTargetKey,
      focusUuids
    }
  )
}

/** 删除指定根节点集合，并在同一原子事务内自动执行 2 度 / 4 度显式连接点愈合 */
export function removeNodesCommand(
  editor: CommandCapableEditor,
  uuids: readonly string[],
  label = '删除'
): Commit | null {
  if (uuids.length === 0) return null
  return editor.transact(
    label,
    tx => {
      const removedJunctionIds: string[] = []
      const collectJunctionIds = (node: IObject) => {
        if (node.tag === 'Img' && node.userData?.junction === true && typeof node.uuid === 'string') {
          removedJunctionIds.push(node.uuid)
        } else if (Array.isArray(node.children)) {
          for (const child of node.children) collectJunctionIds(child)
        }
      }
      const cascadedIds = collectCascadedRemoveUuids(tx.index, uuids)
      for (const id of cascadedIds) {
        const rec = tx.get(id)
        if (rec) collectJunctionIds(rec)
        tx.remove(id)
      }
      if (removedJunctionIds.length > 0) {
        healDeletedJunctionsInTx(tx, removedJunctionIds)
      }
    },
    { focusUuids: uuids }
  )
}

/** 在纯数据层将一组节点沿世界坐标系平移 (dx, dy)，自动兼容旋转/镜像/缩放父组与双端锚定导线跳过规则 */
export function translateNodesInTx(tx: Tx, uuids: readonly string[], dx: number, dy: number): void {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return
  for (const uuid of uuids) {
    const entry = tx.getEntry(uuid)
    if (!entry) continue
    const rec = entry.record
    const links = rec.userData?.connections
    // 两端已绑定的双点直连导线没有自由中间折点，交由 wireEndpointSyncHook 跟随端点移动
    if (
      rec.tag === 'Line' &&
      links?.start &&
      links?.end &&
      Array.isArray(rec.points) &&
      rec.points.length === 2
    ) {
      continue
    }
    const prevPos = Array.isArray(rec.position) ? rec.position : [0, 0]
    let ldx = dx
    let ldy = dy
    if (entry.parentUuid !== null) {
      const parentAnchor = getAnchorWorldMatrix(tx.index, entry.parentUuid)
      const invParent = parentAnchor ? invertAffine(parentAnchor) : null
      if (invParent) {
        // 纯向量逆变换（不含平移分量 tx/ty）
        ldx = invParent[0] * dx + invParent[2] * dy
        ldy = invParent[1] * dx + invParent[3] * dy
      }
    }
    tx.update(uuid, { position: [Number(prevPos[0]) + ldx, Number(prevPos[1]) + ldy] })
  }
}

export function translateNodesCommand(
  editor: CommandCapableEditor,
  uuids: readonly string[],
  dx: number,
  dy: number,
  options?: {
    label?: string
    interactive?: boolean
    historyGroup?: symbol
  }
): Commit | null {
  if (uuids.length === 0 || (!dx && !dy)) return null
  return editor.transact(
    options?.label ?? '移动',
    tx => translateNodesInTx(tx, uuids, dx, dy),
    {
      interactive: options?.interactive,
      historyGroup: options?.historyGroup,
      groupTargetKey: [...uuids].sort().join(','),
      focusUuids: uuids
    }
  )
}

export function applyPosesCommand(
  editor: CommandCapableEditor,
  items: ReadonlyArray<{ readonly uuid: string; readonly pose: Pose }>,
  label = '旋转'
): Commit | null {
  if (items.length === 0) return null
  const focusUuids = items.map(i => i.uuid)
  return editor.transact(
    label,
    tx => {
      for (const { uuid, pose } of items) {
        tx.update(uuid, {
          position: [pose.position[0], pose.position[1]],
          scale: [pose.scale[0], pose.scale[1]],
          rotate: pose.rotate
        })
      }
    },
    { focusUuids }
  )
}

/** 将选中节点置顶或置底（重排兄弟顺序并同步连续 index，保证 SpatialHashGrid 命中与绘制序一致） */
export function moveSelectionToEdgeCommand(
  editor: CommandCapableEditor,
  selectedUuids: readonly string[],
  edge: 'top' | 'bottom'
): Commit | null {
  if (selectedUuids.length === 0) return null
  const selectedSet = new Set(selectedUuids)
  return editor.transact(
    '调整图层',
    tx => {
      const parentUuids = new Set<string | null>()
      for (const id of selectedUuids) {
        const entry = tx.getEntry(id)
        if (entry) parentUuids.add(entry.parentUuid)
      }
      for (const parentUuid of parentUuids) {
        const siblings =
          parentUuid === null
            ? tx.doc.children
            : (tx.get(parentUuid)?.children as IObject[] | undefined) ?? []
        const moving = siblings.filter(item => selectedSet.has(item.uuid))
        const remaining = siblings.filter(item => !selectedSet.has(item.uuid))
        if (moving.length === 0 || remaining.length === 0) continue
        const targetOrder = edge === 'top' ? [...remaining, ...moving] : [...moving, ...remaining]
        if (targetOrder.every((item, idx) => item.uuid === siblings[idx]?.uuid)) continue
        for (let targetIdx = 0; targetIdx < targetOrder.length; targetIdx++) {
          tx.reorder(targetOrder[targetIdx].uuid, targetIdx, parentUuid)
        }
        const refreshed =
          parentUuid === null
            ? tx.doc.children
            : (tx.get(parentUuid)?.children as IObject[] | undefined) ?? []
        for (let idx = 0; idx < refreshed.length; idx++) {
          if (refreshed[idx].index !== idx) tx.update(refreshed[idx].uuid, { index: idx })
        }
      }
    },
    { focusUuids: selectedUuids }
  )
}

/** 图层面板拖拽重排：将 sourceUuid 移动到同父级 targetUuid 之后（渲染序上方） */
export function moveLayerAfterTargetCommand(
  editor: CommandCapableEditor,
  sourceUuid: string,
  targetUuid: string
): Commit | null {
  if (!sourceUuid || !targetUuid || sourceUuid === targetUuid) return null
  return editor.transact(
    '调整图层',
    tx => {
      const srcEntry = tx.getEntry(sourceUuid)
      const dstEntry = tx.getEntry(targetUuid)
      if (!srcEntry || !dstEntry || srcEntry.parentUuid !== dstEntry.parentUuid) return
      const parentUuid = srcEntry.parentUuid
      const siblings =
        parentUuid === null
          ? tx.doc.children
          : (tx.get(parentUuid)?.children as IObject[] | undefined) ?? []
      const order = siblings.map(s => s.uuid)
      const fromIdx = order.indexOf(sourceUuid)
      if (fromIdx < 0) return
      order.splice(fromIdx, 1)
      const dstIdx = order.indexOf(targetUuid)
      if (dstIdx < 0) return
      const toIdx = dstIdx + 1
      tx.reorder(sourceUuid, toIdx, parentUuid)
      const refreshed =
        parentUuid === null
          ? tx.doc.children
          : (tx.get(parentUuid)?.children as IObject[] | undefined) ?? []
      for (let idx = 0; idx < refreshed.length; idx++) {
        if (refreshed[idx].index !== idx) {
          tx.update(refreshed[idx].uuid, { index: idx })
        }
      }
    },
    { focusUuids: [sourceUuid] }
  )
}

export { applyAffineToPoint }
