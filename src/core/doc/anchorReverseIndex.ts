import { isPlainObject, type IObject } from '#core/types'

/**
 * 标签显式挂靠契约（仅挂靠单个画布图元 uuid，绝不挂靠抽象台账 entityId）
 */
export interface LabelAnchor {
  readonly id: string   // 宿主画布图元的 uuid
  readonly dx: number   // 相对宿主旋转后世界外框中心的水平偏移
  readonly dy: number   // 相对宿主旋转后世界外框中心的垂直偏移
}

export interface AnchorReverseTables {
  readonly labelsByHost: Map<string, Set<string>>
  readonly hostByLabel: Map<string, string>
}

export function isValidAnchorHostId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.trim().length > 0 &&
    id.length <= 128 &&
    id !== '__proto__' &&
    id !== 'constructor' &&
    id !== 'prototype' &&
    !Object.hasOwn(Object.prototype, id)
  )
}

/** 读取图元上合法的显式挂靠配置；未配置或字段不合法时返回 null */
export function getLabelAnchor(record: IObject | null | undefined): LabelAnchor | null {
  if (!record || !isPlainObject(record.userData)) return null
  const raw = record.userData.anchor
  if (!isPlainObject(raw)) return null
  const { id, dx, dy } = raw
  if (!isValidAnchorHostId(id)) return null
  if (typeof record.uuid === 'string' && record.uuid === id) return null
  if (typeof dx !== 'number' || !Number.isFinite(dx)) return null
  if (typeof dy !== 'number' || !Number.isFinite(dy)) return null
  return { id, dx, dy }
}

export function unlinkLabelAnchor(tables: AnchorReverseTables, labelId: string): void {
  const prevHost = tables.hostByLabel.get(labelId)
  if (!prevHost) return
  tables.hostByLabel.delete(labelId)
  const set = tables.labelsByHost.get(prevHost)
  if (set) {
    set.delete(labelId)
    if (set.size === 0) tables.labelsByHost.delete(prevHost)
  }
}

/** O(1) 增量同步单条图元的标签挂靠反向索引（宿主未变时零分配跳过） */
export function syncAnchorLinkForRecord(
  tables: AnchorReverseTables,
  labelId: string,
  record: IObject
): void {
  const anchor = getLabelAnchor(record)
  const prevHost = tables.hostByLabel.get(labelId)
  if (!anchor) {
    if (prevHost) unlinkLabelAnchor(tables, labelId)
    return
  }
  if (prevHost === anchor.id) return
  if (prevHost) unlinkLabelAnchor(tables, labelId)
  tables.hostByLabel.set(labelId, anchor.id)
  let set = tables.labelsByHost.get(anchor.id)
  if (!set) {
    set = new Set<string>()
    tables.labelsByHost.set(anchor.id, set)
  }
  set.add(labelId)
}
