import { getLabelAnchor, type LabelAnchor } from '#core/doc/anchorReverseIndex'
import { clonePlainValue } from '#core/doc/patchOps'
import type { DocIndex, Tx } from '#core/doc/types'
import { isPlainObject, type IObject } from '#core/types'

function round3(v: number): number {
  const r = Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? 0 : r
}

export function withLabelAnchor(
  userData: Record<string, unknown> | undefined,
  anchor: LabelAnchor | null
): Record<string, unknown> {
  const base = isPlainObject(userData) ? { ...userData } : {}
  if (anchor === null) {
    delete base.anchor
  } else {
    base.anchor = { id: anchor.id, dx: round3(anchor.dx), dy: round3(anchor.dy) }
  }
  return base
}

/** O(受影响节点) 收集删除目标宿主时需一并级联删除的同页挂靠标签 UUID */
export function collectCascadedRemoveUuids(
  index: DocIndex,
  targetUuids: Iterable<string>
): string[] {
  const ordered: string[] = []
  const seen = new Set<string>()
  const addWithCascade = (uuid: string, pageId: string, node: IObject): void => {
    if (!seen.has(uuid)) {
      seen.add(uuid)
      ordered.push(uuid)
    }
    const labels = index.labelsByHost.get(uuid)
    if (labels) {
      for (const lblId of labels) {
        if (!seen.has(lblId) && index.byUuid.get(lblId)?.pageId === pageId) {
          seen.add(lblId)
          ordered.push(lblId)
        }
      }
    }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i]
        if (typeof child?.uuid === 'string') addWithCascade(child.uuid, pageId, child)
      }
    }
  }
  for (const id of targetUuids) {
    const entry = index.byUuid.get(id)
    if (entry) addWithCascade(id, entry.pageId, entry.record)
  }
  return ordered
}

/** 在同一事务内删除宿主及其所有挂靠标签（1 次 undo 完整恢复宿主与标签） */
export function removeNodesWithAnchoredLabelsInTx(tx: Tx, targetUuids: Iterable<string>): string[] {
  const allIds = collectCascadedRemoveUuids(tx.index, targetUuids)
  const removed: string[] = []
  for (const id of allIds) {
    if (tx.remove(id)) removed.push(id)
  }
  return removed
}

export interface CloneAnchoredNodesOptions {
  readonly allocateUuid?: (oldUuid: string, tag: string) => string
  readonly offset?: readonly [number, number]
}

function collectSubtreeUuids(node: IObject, out: Set<string>): void {
  if (typeof node.uuid === 'string' && node.uuid) out.add(node.uuid)
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectSubtreeUuids(node.children[i], out)
    }
  }
}

/** 复制宿主（或含宿主的组合）时自动一并克隆其同页顶层挂靠标签，并将克隆标签的 anchor.id 重映射到新克隆宿主 UUID */
export function cloneNodesWithAnchoredLabels(
  index: DocIndex,
  sourceUuids: Iterable<string>,
  options?: CloneAnchoredNodesOptions
): { records: IObject[]; uuidMap: Map<string, string> } {
  const srcList = [...sourceUuids]
  const selectedSubtreeIds = new Set<string>()
  for (const id of srcList) {
    const entry = index.byUuid.get(id)
    if (entry) collectSubtreeUuids(entry.record, selectedSubtreeIds)
  }

  const topIds: string[] = []
  const topSeen = new Set<string>()
  const pushTop = (id: string) => {
    if (!topSeen.has(id) && index.byUuid.has(id)) {
      topSeen.add(id)
      topIds.push(id)
    }
  }
  for (const id of srcList) {
    const entry = index.byUuid.get(id)
    if (!entry) continue
    pushTop(id)
    const subtreeHosts = new Set<string>()
    collectSubtreeUuids(entry.record, subtreeHosts)
    for (const hostId of subtreeHosts) {
      const labels = index.labelsByHost.get(hostId)
      if (!labels) continue
      for (const lblId of labels) {
        if (selectedSubtreeIds.has(lblId)) continue
        const lblEntry = index.byUuid.get(lblId)
        if (lblEntry && lblEntry.pageId === entry.pageId && lblEntry.parentUuid === null) {
          pushTop(lblId)
        }
      }
    }
  }

  let seq = 1
  const used = new Set<string>(index.byUuid.keys())
  const alloc = (oldUuid: string, tag: string): string => {
    if (options?.allocateUuid) {
      const custom = options.allocateUuid(oldUuid, tag)
      used.add(custom)
      return custom
    }
    let candidate = `${oldUuid}-copy-${seq++}`
    while (used.has(candidate)) candidate = `${oldUuid}-copy-${seq++}`
    used.add(candidate)
    return candidate
  }

  const uuidMap = new Map<string, string>()
  const clonedTop = topIds.map(id => clonePlainValue(index.byUuid.get(id)!.record))

  const assignIds = (node: IObject) => {
    const oldId = String(node.uuid ?? '')
    const freshId = alloc(oldId, String(node.tag ?? 'shape'))
    if (oldId) uuidMap.set(oldId, freshId)
    node.uuid = freshId
    if (Array.isArray(node.children)) {
      for (const child of node.children) assignIds(child)
    }
  }
  for (const rec of clonedTop) assignIds(rec)

  const [ox, oy] = options?.offset ?? [0, 0]
  const remapLinks = (node: IObject) => {
    const anchor = getLabelAnchor(node)
    if (anchor) {
      const mappedHost = uuidMap.get(anchor.id)
      if (mappedHost) {
        node.userData = withLabelAnchor(node.userData, { id: mappedHost, dx: anchor.dx, dy: anchor.dy })
      } else if (ox !== 0 || oy !== 0) {
        node.userData = withLabelAnchor(node.userData, {
          id: anchor.id,
          dx: anchor.dx + ox,
          dy: anchor.dy + oy
        })
      }
    }
    if (node.tag === 'Line' && isPlainObject(node.userData?.connections)) {
      const nextConn: Record<string, unknown> = {}
      for (const side of ['start', 'end'] as const) {
        const link = (node.userData.connections as Record<string, unknown>)[side]
        if (isPlainObject(link) && typeof link.targetId === 'string') {
          const mappedTarget = uuidMap.get(link.targetId)
          if (mappedTarget) nextConn[side] = { ...link, targetId: mappedTarget }
        }
      }
      node.userData = { ...node.userData, connections: nextConn }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) remapLinks(child)
    }
  }

  for (const rec of clonedTop) {
    if (ox !== 0 || oy !== 0) {
      const pos = Array.isArray(rec.position) ? rec.position : [0, 0]
      rec.position = [round3(Number(pos[0]) + ox), round3(Number(pos[1]) + oy)]
    }
    remapLinks(rec)
  }

  return { records: clonedTop, uuidMap }
}

/** 在当前事务内克隆并插入宿主及其挂靠标签 */
export function duplicateNodesWithAnchoredLabelsInTx(
  tx: Tx,
  sourceUuids: Iterable<string>,
  options?: CloneAnchoredNodesOptions
): { insertedUuids: string[]; uuidMap: Map<string, string> } {
  const { records, uuidMap } = cloneNodesWithAnchoredLabels(tx.index, sourceUuids, options)
  for (const rec of records) tx.insert(rec)
  return { insertedUuids: records.map(r => String(r.uuid)), uuidMap }
}
