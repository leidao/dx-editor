import { collectSubtreeUuids, compactPatchStream } from '#core/doc/compactPatches'
import { deepEqualPlain } from '#core/doc/patchOps'
import type { Commit, ObjectUpdatePatch, Patch, ProjectUpdatePatch } from '#core/doc/types'

export { collectSubtreeUuids }

export interface PatchDeltaSummary {
  readonly added: Set<string>
  readonly changed: Set<string>
  readonly removed: Set<string>
  readonly pagesChanged: boolean
  readonly projectChanged: boolean
}

/** 从一段顺序执行的正向 Patch 列表提取净增删改 UUID 集合与页面/工程变更标记 */
export function summarizePatches(patches: readonly Patch[]): PatchDeltaSummary {
  const added = new Set<string>()
  const changed = new Set<string>()
  const removed = new Set<string>()
  let pagesChanged = false
  let projectChanged = false

  const recordAdd = (uuid: string) => {
    if (removed.has(uuid)) {
      removed.delete(uuid)
      changed.add(uuid)
    } else {
      added.add(uuid)
    }
  }

  const recordRemove = (uuid: string) => {
    changed.delete(uuid)
    if (added.has(uuid)) {
      added.delete(uuid)
    } else {
      removed.add(uuid)
    }
  }

  const recordChange = (uuid: string) => {
    if (!added.has(uuid) && !removed.has(uuid)) {
      changed.add(uuid)
    }
  }

  for (let i = 0; i < patches.length; i++) {
    const p = patches[i]
    switch (p.op) {
      case 'update':
        recordChange(p.uuid)
        break
      case 'reorder':
        recordChange(p.uuid)
        break
      case 'insert': {
        const ids = new Set<string>()
        collectSubtreeUuids(p.node, ids)
        for (const id of ids) recordAdd(id)
        break
      }
      case 'remove': {
        const ids = new Set<string>()
        collectSubtreeUuids(p.node, ids)
        for (const id of ids) recordRemove(id)
        break
      }
      case 'insertPage': {
        pagesChanged = true
        const ids = new Set<string>()
        for (const child of p.page.children) collectSubtreeUuids(child, ids)
        for (const id of ids) recordAdd(id)
        break
      }
      case 'removePage': {
        pagesChanged = true
        const ids = new Set<string>()
        for (const child of p.page.children) collectSubtreeUuids(child, ids)
        for (const id of ids) recordRemove(id)
        break
      }
      case 'updatePage':
      case 'reorderPage':
      case 'setActivePage':
        pagesChanged = true
        break
      case 'updateProject':
        projectChanged = true
        break
    }
  }

  return { added, changed, removed, pagesChanged, projectChanged }
}

function isPureUpdateStream(
  list: readonly Patch[]
): list is readonly (ObjectUpdatePatch | ProjectUpdatePatch)[] {
  for (let i = 0; i < list.length; i++) {
    const op = list[i].op
    if (op !== 'update' && op !== 'updateProject') return false
  }
  return true
}

/**
 * 将一组连续 Commit（如 markStop 与 squash 之间的多帧中间提交）折叠为单条 Commit。
 * 若往返拖拽或先插后删最终完全抵消为 0 净改动，返回 null。
 */
export function coalesceCommits(commits: readonly Commit[], label: string): Commit | null {
  if (commits.length === 0) return null

  const rawForward: Patch[] = []
  for (let i = 0; i < commits.length; i++) {
    rawForward.push(...commits[i].patches)
  }
  const rawInverse: Patch[] = []
  for (let i = commits.length - 1; i >= 0; i--) {
    rawInverse.push(...commits[i].inverse)
  }

  let patches = compactPatchStream(rawForward)
  let inverse = compactPatchStream(rawInverse)

  // 纯属性/工程更新流支持逐键抵消（例如拖出后原路拖回起点时自动消去无净变化字段）
  if (isPureUpdateStream(patches) && isPureUpdateStream(inverse)) {
    const invByKey = new Map<string, Record<string, unknown>>()
    for (const inv of inverse) {
      const key = inv.op === 'update' ? `${inv.pageId}:${inv.uuid}` : '__project__'
      invByKey.set(key, { ...inv.changes })
    }
    const cleanFwd: Patch[] = []
    for (const fwd of patches) {
      const key = fwd.op === 'update' ? `${fwd.pageId}:${fwd.uuid}` : '__project__'
      const invChanges = invByKey.get(key)
      if (!invChanges) {
        cleanFwd.push(fwd)
        continue
      }
      const nextFwdChanges: Record<string, unknown> = {}
      let kept = 0
      for (const [prop, val] of Object.entries(fwd.changes)) {
        if (Object.prototype.hasOwnProperty.call(invChanges, prop) && deepEqualPlain(val, invChanges[prop])) {
          delete invChanges[prop]
        } else {
          nextFwdChanges[prop] = val
          kept++
        }
      }
      if (kept > 0) {
        cleanFwd.push(
          fwd.op === 'update'
            ? { op: 'update', pageId: fwd.pageId, uuid: fwd.uuid, changes: nextFwdChanges }
            : { op: 'updateProject', changes: nextFwdChanges }
        )
      }
    }
    const cleanInv: Patch[] = []
    for (const inv of inverse) {
      const key = inv.op === 'update' ? `${inv.pageId}:${inv.uuid}` : '__project__'
      const rem = invByKey.get(key)
      if (rem && Object.keys(rem).length > 0) {
        cleanInv.push(
          inv.op === 'update'
            ? { op: 'update', pageId: inv.pageId, uuid: inv.uuid, changes: rem }
            : { op: 'updateProject', changes: rem }
        )
      }
    }
    patches = cleanFwd
    inverse = cleanInv
  }

  if (patches.length === 0) return null

  const summary = summarizePatches(patches)
  return {
    label,
    patches,
    inverse,
    added: summary.added,
    changed: summary.changed,
    removed: summary.removed,
    pagesChanged: summary.pagesChanged,
    projectChanged: summary.projectChanged
  }
}

export function invertCommit(commit: Commit, overrideLabel?: string): Commit {
  return {
    label: overrideLabel ?? commit.label,
    patches: commit.inverse,
    inverse: commit.patches,
    added: commit.removed,
    changed: commit.changed,
    removed: commit.added,
    pagesChanged: commit.pagesChanged,
    projectChanged: commit.projectChanged
  }
}
