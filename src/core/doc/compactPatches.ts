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

/**
 * 若同一折叠窗口内某临时节点先 insert、随后仅经历属性更新或同父兄弟增删、最终又被 remove，
 * 则将该临时节点的整条生命周期抵消消除，并修正其后同父兄弟补丁的下标偏移。
 */
function tryCancelInsertedNodeOnRemove(out: Patch[], removePatch: ObjectRemovePatch): boolean {
  const targetUuid = removePatch.node.uuid
  if (typeof targetUuid !== 'string' || !targetUuid) return false

  let insSlot = -1
  for (let k = out.length - 1; k >= 0; k--) {
    const item = out[k]
    if (
      (item.op === 'insertPage' || item.op === 'removePage') &&
      item.page.id === removePatch.pageId
    ) {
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

  const transientIds = new Set<string>()
  collectSubtreeUuids(ins.node, transientIds)
  collectSubtreeUuids(removePatch.node, transientIds)

  const currParent = ins.parentUuid
  let currIndex = ins.index
  const dropIndices = new Set<number>([insSlot])
  const adjusted = new Map<number, Patch>()

  for (let k = insSlot + 1; k < out.length; k++) {
    const item = out[k]
    if (item.op === 'insertPage' || item.op === 'removePage') {
      if (item.page.id === removePatch.pageId) return false
      continue
    }
    if (item.op === 'reorder' && item.pageId === removePatch.pageId) {
      if (
        transientIds.has(item.uuid) ||
        item.fromParentUuid === currParent ||
        item.toParentUuid === currParent ||
        (item.fromParentUuid !== null && transientIds.has(item.fromParentUuid)) ||
        (item.toParentUuid !== null && transientIds.has(item.toParentUuid))
      ) {
        return false
      }
      continue
    }
    if (item.op === 'update' && item.pageId === removePatch.pageId) {
      if (transientIds.has(item.uuid)) dropIndices.add(k)
      continue
    }
    if (item.op === 'insert' && item.pageId === removePatch.pageId) {
      if (item.parentUuid !== null && transientIds.has(item.parentUuid)) {
        collectSubtreeUuids(item.node, transientIds)
        dropIndices.add(k)
        continue
      }
      if (item.parentUuid === currParent) {
        if (item.index <= currIndex) currIndex++
        else adjusted.set(k, { ...item, index: item.index - 1 })
      }
      continue
    }
    if (item.op === 'remove' && item.pageId === removePatch.pageId) {
      if (item.parentUuid !== null && transientIds.has(item.parentUuid)) {
        dropIndices.add(k)
        continue
      }
      if (item.parentUuid === currParent) {
        if (item.index < currIndex) currIndex--
        else if (item.index > currIndex) adjusted.set(k, { ...item, index: item.index - 1 })
        else return false
      }
    }
  }

  if (currParent !== removePatch.parentUuid || currIndex !== removePatch.index) {
    return false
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

/** 合并同窗口内可交换的连续属性补丁，并消除同窗口内先插后删的临时节点补丁 */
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
