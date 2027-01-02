import type { IObject } from '#core/types'
import { applyRecordChanges } from '#core/doc/patchOps'
import type { ObjectRemovePatch, Patch } from '#core/doc/types'

export function collectSubtreeUuids(node: IObject, out: Set<string>): void {
  if (typeof node.uuid === 'string' && node.uuid) {
    out.add(node.uuid)
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectSubtreeUuids(node.children[i], out)
    }
  }
}

function subtreeIntersects(node: IObject, ids: ReadonlySet<string>): boolean {
  if (typeof node.uuid === 'string' && ids.has(node.uuid)) return true
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      if (subtreeIntersects(node.children[i], ids)) return true
    }
  }
  return false
}

function patchTouchesUuidSet(patch: Patch, ids: ReadonlySet<string>): boolean {
  switch (patch.op) {
    case 'update':
      return ids.has(patch.uuid)
    case 'reorder':
      return (
        ids.has(patch.uuid) ||
        (patch.fromParentUuid !== null && ids.has(patch.fromParentUuid)) ||
        (patch.toParentUuid !== null && ids.has(patch.toParentUuid))
      )
    case 'insert':
    case 'remove':
      return (patch.parentUuid !== null && ids.has(patch.parentUuid)) || subtreeIntersects(patch.node, ids)
    case 'insertPage':
    case 'removePage':
      return patch.page.children.some(child => subtreeIntersects(child, ids))
    default:
      return false
  }
}

/**
 * 若同一折叠窗口内某真正新建的临时节点先 insert、随后仅经历属性更新或同父兄弟增删、最终又被 remove，
 * 且其子树内全部 UUID 在窗口内从未与外部已存节点发生复用，则将该临时节点整条生命周期抵消消除。
 */
function tryCancelInsertedNodeOnRemove(out: Patch[], removePatch: ObjectRemovePatch): boolean {
  const targetUuid = removePatch.node.uuid
  if (typeof targetUuid !== 'string' || !targetUuid) return false

  let insSlot = -1
  for (let k = out.length - 1; k >= 0; k--) {
    const item = out[k]
    if ((item.op === 'insertPage' || item.op === 'removePage') && item.page.id === removePatch.pageId) {
      return false
    }
    if (item.op === 'remove' && item.pageId === removePatch.pageId && item.node.uuid === targetUuid) {
      return false
    }
    if (item.op === 'insert' && item.pageId === removePatch.pageId && item.node.uuid === targetUuid) {
      insSlot = k
      break
    }
  }
  if (insSlot < 0) return false

  const ins = out[insSlot]
  if (ins.op !== 'insert') return false

  // 仅从 insSlot 处实际插入的节点初始化存活临时集合；后续内部插入再逐步登记，外部同名 UUID 复用立即放弃消除
  const liveTransientIds = new Set<string>()
  collectSubtreeUuids(ins.node, liveTransientIds)
  const everTransientIds = new Set<string>(liveTransientIds)
  const remSubtreeIds = new Set<string>()
  collectSubtreeUuids(removePatch.node, remSubtreeIds)

  const currParent = ins.parentUuid
  let currIndex = ins.index
  const dropIndices = new Set<number>([insSlot])
  const adjusted = new Map<number, Patch>()

  for (let k = insSlot + 1; k < out.length; k++) {
    const item = out[k]
    if (item.op === 'insertPage' || item.op === 'removePage') {
      if (item.page.id === removePatch.pageId) return false
      if (patchTouchesUuidSet(item, everTransientIds) || patchTouchesUuidSet(item, remSubtreeIds)) return false
      continue
    }
    if (item.op === 'reorder') {
      if (
        patchTouchesUuidSet(item, everTransientIds) ||
        patchTouchesUuidSet(item, remSubtreeIds) ||
        (item.pageId === removePatch.pageId &&
          (item.fromParentUuid === currParent || item.toParentUuid === currParent))
      ) {
        return false
      }
      continue
    }
    if (item.op === 'update') {
      if (item.pageId === removePatch.pageId && liveTransientIds.has(item.uuid)) {
        dropIndices.add(k)
      } else if (everTransientIds.has(item.uuid) || remSubtreeIds.has(item.uuid)) {
        return false
      }
      continue
    }
    if (item.op === 'insert') {
      const subIds = new Set<string>()
      collectSubtreeUuids(item.node, subIds)
      if (item.pageId === removePatch.pageId && item.parentUuid !== null && liveTransientIds.has(item.parentUuid)) {
        for (const id of subIds) {
          if (everTransientIds.has(id)) return false
        }
        for (const id of subIds) {
          liveTransientIds.add(id)
          everTransientIds.add(id)
        }
        dropIndices.add(k)
        continue
      }
      for (const id of subIds) {
        if (everTransientIds.has(id) || remSubtreeIds.has(id)) return false
      }
      if (item.pageId === removePatch.pageId && item.parentUuid === currParent) {
        if (item.index <= currIndex) currIndex++
        else adjusted.set(k, { ...item, index: item.index - 1 })
      }
      continue
    }
    if (item.op === 'remove') {
      const subIds = new Set<string>()
      collectSubtreeUuids(item.node, subIds)
      if (item.pageId === removePatch.pageId && item.parentUuid !== null && liveTransientIds.has(item.parentUuid)) {
        for (const id of subIds) {
          if (!liveTransientIds.has(id)) return false
        }
        for (const id of subIds) liveTransientIds.delete(id)
        dropIndices.add(k)
        continue
      }
      for (const id of subIds) {
        if (everTransientIds.has(id) || remSubtreeIds.has(id)) return false
      }
      if (item.pageId === removePatch.pageId && item.parentUuid === currParent) {
        if (item.index < currIndex) currIndex--
        else if (item.index > currIndex) adjusted.set(k, { ...item, index: item.index - 1 })
        else return false
      }
    }
  }

  if (currParent !== removePatch.parentUuid || currIndex !== removePatch.index) return false
  if (liveTransientIds.size !== remSubtreeIds.size) return false
  for (const id of remSubtreeIds) {
    if (!liveTransientIds.has(id)) return false
  }
  for (let k = 0; k < insSlot; k++) {
    if (patchTouchesUuidSet(out[k], everTransientIds)) return false
  }

  const nextOut: Patch[] = []
  for (let k = 0; k < out.length; k++) {
    if (dropIndices.has(k)) continue
    nextOut.push(adjusted.get(k) ?? out[k])
  }
  out.length = 0
  out.push(...nextOut)
  return true
}

/** 合并同窗口内可交换的连续属性补丁，并安全消除无外部 UUID 复用的先插后删临时节点补丁 */
export function compactPatchStream(stream: readonly Patch[]): Patch[] {
  const out: Patch[] = []
  const activeSlotByKey = new Map<string, number>()

  for (let i = 0; i < stream.length; i++) {
    const p = stream[i]
    if (p.op === 'update') {
      const key = `${p.pageId}:${p.uuid}`
      const slot = activeSlotByKey.get(key)
      if (slot !== undefined) {
        const prev = out[slot]
        if (prev.op === 'update') {
          out[slot] = { ...prev, changes: { ...prev.changes, ...p.changes } }
          continue
        }
        if (prev.op === 'insert') {
          out[slot] = { ...prev, node: applyRecordChanges(prev.node, p.changes) }
          continue
        }
      }
      out.push(p)
      activeSlotByKey.set(key, out.length - 1)
      continue
    }

    if (p.op === 'insert') {
      out.push(p)
      if (typeof p.node.uuid === 'string' && p.node.uuid) {
        activeSlotByKey.set(`${p.pageId}:${p.node.uuid}`, out.length - 1)
      }
      continue
    }

    if (p.op === 'updateProject') {
      const slot = activeSlotByKey.get('__project__')
      if (slot !== undefined && out[slot].op === 'updateProject') {
        const prev = out[slot]
        if (prev.op === 'updateProject') {
          out[slot] = { op: 'updateProject', changes: { ...prev.changes, ...p.changes } }
          continue
        }
      }
      out.push(p)
      activeSlotByKey.set('__project__', out.length - 1)
      continue
    }

    activeSlotByKey.clear()
    if (p.op === 'remove' && tryCancelInsertedNodeOnRemove(out, p)) {
      continue
    }

    const last = out[out.length - 1]
    if (p.op === 'setActivePage' && last?.op === 'setActivePage') {
      if (last.prevPageId === p.nextPageId && last.prevExplicitPages === p.nextExplicitPages) {
        out.pop()
      } else {
        out[out.length - 1] = {
          op: 'setActivePage',
          prevPageId: last.prevPageId,
          nextPageId: p.nextPageId,
          prevExplicitPages: last.prevExplicitPages,
          nextExplicitPages: p.nextExplicitPages
        }
      }
      continue
    }
    if (p.op === 'updatePage' && last?.op === 'updatePage' && last.pageId === p.pageId) {
      if (last.prevName === p.nextName && last.prevExplicitPages === p.nextExplicitPages) {
        out.pop()
      } else {
        out[out.length - 1] = {
          op: 'updatePage',
          pageId: p.pageId,
          prevName: last.prevName,
          nextName: p.nextName,
          prevExplicitPages: last.prevExplicitPages,
          nextExplicitPages: p.nextExplicitPages
        }
      }
      continue
    }
    out.push(p)
  }

  return out
}
