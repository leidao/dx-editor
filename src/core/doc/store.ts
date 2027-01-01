import type { Drawing } from '#core/types'
import { coalesceCommits, invertCommit } from '#core/doc/coalesce'
import {
  applyPatchToIndex,
  buildDocIndex,
  getActivePageIdOf,
  resolveDrawingPages,
  type MutableDocIndex
} from '#core/doc/indexBuilder'
import { applyPatch, composeDrawingEnvelope, hasExplicitPages } from '#core/doc/patchOps'
import { executeTransaction } from '#core/doc/txBuilder'
import type {
  Commit,
  DocCommitListener,
  DocDeriveHook,
  DocStore,
  DocStoreOptions,
  Patch,
  StopId,
  TransactOptions,
  Tx
} from '#core/doc/types'

export type {
  Commit,
  DocCommitListener,
  DocDeriveContext,
  DocDeriveHook,
  DocIndex,
  DocNodeEntry,
  DocStore,
  DocStoreOptions,
  Patch,
  StopId,
  TransactOptions,
  Tx
} from '#core/doc/types'

const DEFAULT_MAX_HISTORY = 100

function toHookArray(hooks?: DocDeriveHook | readonly DocDeriveHook[]): DocDeriveHook[] {
  if (!hooks) return []
  return Array.isArray(hooks) ? [...hooks] : [hooks as DocDeriveHook]
}

export function createDocStore(initialDoc: Drawing, options: DocStoreOptions = {}): DocStore {
  const freeze = Boolean(options.freezeDoc)
  const maxHistory = Math.max(1, options.maxHistory ?? DEFAULT_MAX_HISTORY)
  const defaultDeriveHooks = toHookArray(options.derive)

  const normalizeInitial = (input: Drawing): Drawing => {
    const pages = resolveDrawingPages(input)
    const activeId = getActivePageIdOf(input)
    return composeDrawingEnvelope(input, input.project, pages, activeId, hasExplicitPages(input), freeze)
  }

  let currentDoc: Drawing = normalizeInitial(initialDoc)
  let mIndex: MutableDocIndex = buildDocIndex(currentDoc)
  let undoStack: Commit[] = []
  let redoStack: Commit[] = []
  let nextStopSeq = 1
  const activeStops = new Map<StopId, number>()
  const listeners = new Set<DocCommitListener>()
  let inTransaction = false

  const emit = (commit: Commit): void => {
    for (const listener of [...listeners]) listener(commit)
  }

  const trimHistoryRespectingStops = (): void => {
    let minProtectedIdx = undoStack.length
    for (const depth of activeStops.values()) {
      if (depth < minProtectedIdx) minProtectedIdx = depth
    }
    const overflow = undoStack.length - maxHistory
    if (overflow <= 0 || minProtectedIdx === 0) return
    const dropCount = Math.min(overflow, minProtectedIdx)
    if (dropCount <= 0) return
    undoStack.splice(0, dropCount)
    for (const [stopId, depth] of activeStops.entries()) {
      activeStops.set(stopId, depth - dropCount)
    }
  }

  const invalidateStopsAbove = (maxValidDepth: number): void => {
    for (const [stopId, depth] of activeStops.entries()) {
      if (depth > maxValidDepth) activeStops.delete(stopId)
    }
  }

  const applyPatchSequence = (patches: readonly Patch[]): void => {
    for (let i = 0; i < patches.length; i++) {
      const p = patches[i]
      currentDoc = applyPatch(currentDoc, mIndex, p, freeze)
      applyPatchToIndex(mIndex, currentDoc, p)
    }
  }

  return {
    get doc() {
      return currentDoc
    },
    get index() {
      return mIndex
    },
    get canUndo() {
      return undoStack.length > 0
    },
    get canRedo() {
      return redoStack.length > 0
    },
    get historyDepth() {
      return undoStack.length
    },
    get redoDepth() {
      return redoStack.length
    },
    transact(label: string, fn: (tx: Tx) => void, opts?: TransactOptions): Commit | null {
      if (inTransaction) {
        throw new Error('禁止在事务回调内嵌套调用 store.transact，请直接使用当前 tx')
      }
      inTransaction = true
      const hooks = [
        ...(opts?.skipDefaultDerive ? [] : defaultDeriveHooks),
        ...toHookArray(opts?.derive)
      ]
      let res: { nextDoc: Drawing; commit: Commit } | null
      try {
        res = executeTransaction(currentDoc, mIndex, label, fn, hooks, freeze)
      } finally {
        inTransaction = false
      }
      if (!res) return null
      currentDoc = res.nextDoc
      undoStack.push(res.commit)
      redoStack = []
      trimHistoryRespectingStops()
      emit(res.commit)
      return res.commit
    },
    markStop(): StopId {
      if (inTransaction) throw new Error('禁止在事务回调内调用 markStop')
      const id = nextStopSeq++ as StopId
      activeStops.set(id, undoStack.length)
      return id
    },
    squash(stop: StopId, label: string): Commit | null {
      if (inTransaction) throw new Error('禁止在事务回调内调用 squash')
      const depth = activeStops.get(stop)
      if (depth === undefined) throw new Error('无效或已失效的历史停靠点')
      invalidateStopsAbove(depth - 1)
      if (undoStack.length <= depth) return null
      const slice = undoStack.splice(depth)
      const folded = coalesceCommits(slice, label)
      if (folded) {
        undoStack.push(folded)
        trimHistoryRespectingStops()
      }
      return folded
    },
    rollbackToStop(stop: StopId): Commit | null {
      if (inTransaction) throw new Error('禁止在事务回调内调用 rollbackToStop')
      const depth = activeStops.get(stop)
      if (depth === undefined) throw new Error('无效或已失效的历史停靠点')
      invalidateStopsAbove(depth - 1)
      if (undoStack.length <= depth) return null
      const slice = undoStack.splice(depth)
      const folded = coalesceCommits(slice, '回滚停靠点')
      if (!folded) {
        for (let i = slice.length - 1; i >= 0; i--) applyPatchSequence(slice[i].inverse)
        return null
      }
      const rollbackCommit = invertCommit(folded, '回滚停靠点')
      applyPatchSequence(rollbackCommit.patches)
      trimHistoryRespectingStops()
      emit(rollbackCommit)
      return rollbackCommit
    },
    undo(): Commit | null {
      if (inTransaction) throw new Error('禁止在事务回调内调用 undo')
      const commit = undoStack.pop()
      if (!commit) return null
      invalidateStopsAbove(undoStack.length)
      applyPatchSequence(commit.inverse)
      redoStack.push(commit)
      const undone = invertCommit(commit)
      emit(undone)
      return undone
    },
    redo(): Commit | null {
      if (inTransaction) throw new Error('禁止在事务回调内调用 redo')
      const commit = redoStack.pop()
      if (!commit) return null
      applyPatchSequence(commit.patches)
      undoStack.push(commit)
      trimHistoryRespectingStops()
      emit(commit)
      return commit
    },
    clearHistory(): void {
      if (inTransaction) throw new Error('禁止在事务回调内调用 clearHistory')
      undoStack = []
      redoStack = []
      activeStops.clear()
    },
    resetDoc(nextDoc: Drawing): void {
      if (inTransaction) throw new Error('禁止在事务回调内调用 resetDoc')
      currentDoc = normalizeInitial(nextDoc)
      mIndex = buildDocIndex(currentDoc)
      undoStack = []
      redoStack = []
      activeStops.clear()
    },
    subscribe(fn: DocCommitListener): () => void {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    }
  }
}
