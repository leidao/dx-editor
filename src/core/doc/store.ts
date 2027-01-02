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
  DocHistoryState,
  DocStore,
  DocStoreOptions,
  Patch,
  SquashOptions,
  StopId,
  TransactOptions,
  Tx
} from '#core/doc/types'

export type {
  Commit,
  DocCommitListener,
  DocDeriveContext,
  DocDeriveHook,
  DocHistoryState,
  DocIndex,
  DocNodeEntry,
  DocStore,
  DocStoreOptions,
  Patch,
  SquashOptions,
  StopId,
  TransactOptions,
  Tx
} from '#core/doc/types'

const DEFAULT_MAX_HISTORY = 100
const MAX_ACTIVE_STOP_SPAN = 32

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
  const activeStops = new Map<StopId, { depth: number; savedRedo: Commit[] }>()
  const listeners = new Set<DocCommitListener>()
  let inTransaction = false

  const emit = (commit: Commit): void => {
    for (const listener of [...listeners]) listener(commit)
  }

  /**
   * 历史栈维护铁律：
   * 1. 只要存在任何活动停靠点（activeStops.size > 0），严禁裁剪停靠点及之前的任何历史记录；
   *    仅当最内层停靠点之后的中间帧超过 32 帧时在停靠点内部安全折叠中间帧，防止超长拖拽内存线性膨胀。
   * 2. 仅当所有停靠点结算清零（activeStops.size === 0）后，才按 maxHistory 裁剪最旧历史记录。
   */
  const compactOrTrimHistory = (): void => {
    if (activeStops.size > 0) {
      let maxStopDepth = 0
      for (const info of activeStops.values()) {
        if (info.depth > maxStopDepth) maxStopDepth = info.depth
      }
      if (undoStack.length - maxStopDepth > MAX_ACTIVE_STOP_SPAN) {
        const tail = undoStack.splice(maxStopDepth)
        const folded = coalesceCommits(tail, tail[tail.length - 1].label)
        if (folded) undoStack.push(folded)
      }
      return
    }
    const overflow = undoStack.length - maxHistory
    if (overflow <= 0) return
    undoStack.splice(0, overflow)
    options.onHistoryTrim?.(overflow)
  }

  const invalidateStopsAbove = (maxValidDepth: number): void => {
    for (const [stopId, info] of activeStops.entries()) {
      if (info.depth > maxValidDepth) activeStops.delete(stopId)
    }
  }

  /** 结算指定停靠点时仅清理更深层或同深度但晚于当前序号的内层停靠点，绝不误删外层同深度停靠点 */
  const settleStopEntry = (stop: StopId, targetDepth: number, keepCurrent: boolean): void => {
    const stopNum = stop as number
    for (const [sid, sidInfo] of activeStops.entries()) {
      if (sid === stop) {
        if (!keepCurrent) activeStops.delete(sid)
      } else if (sidInfo.depth > targetDepth || (sidInfo.depth === targetDepth && (sid as number) > stopNum)) {
        activeStops.delete(sid)
      }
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
      compactOrTrimHistory()
      emit(res.commit)
      return res.commit
    },
    markStop(): StopId {
      if (inTransaction) throw new Error('禁止在事务回调内调用 markStop')
      const id = nextStopSeq++ as StopId
      activeStops.set(id, { depth: undoStack.length, savedRedo: [...redoStack] })
      return id
    },
    hasStop(stop: StopId): boolean {
      return activeStops.has(stop)
    },
    releaseStop(stop: StopId): void {
      if (inTransaction) throw new Error('禁止在事务回调内调用 releaseStop')
      if (activeStops.delete(stop)) {
        compactOrTrimHistory()
      }
    },
    squash(stop: StopId, label: string, squashOpts?: SquashOptions): Commit | null {
      if (inTransaction) throw new Error('禁止在事务回调内调用 squash')
      const info = activeStops.get(stop)
      if (info === undefined) throw new Error('无效或已失效的历史停靠点')
      settleStopEntry(stop, info.depth, Boolean(squashOpts?.keepStop))
      if (undoStack.length <= info.depth) {
        compactOrTrimHistory()
        return null
      }
      const slice = undoStack.splice(info.depth)
      const folded = coalesceCommits(slice, label)
      if (folded) {
        undoStack.push(folded)
      }
      compactOrTrimHistory()
      return folded
    },
    rollbackToStop(stop: StopId): Commit | null {
      if (inTransaction) throw new Error('禁止在事务回调内调用 rollbackToStop')
      const info = activeStops.get(stop)
      if (info === undefined) throw new Error('无效或已失效的历史停靠点')
      settleStopEntry(stop, info.depth, false)
      if (undoStack.length <= info.depth) {
        redoStack = [...info.savedRedo]
        compactOrTrimHistory()
        return null
      }
      const slice = undoStack.splice(info.depth)
      const folded = coalesceCommits(slice, '回滚停靠点')
      if (!folded) {
        for (let i = slice.length - 1; i >= 0; i--) applyPatchSequence(slice[i].inverse)
        redoStack = [...info.savedRedo]
        compactOrTrimHistory()
        return null
      }
      const rollbackCommit = invertCommit(folded, '回滚停靠点')
      applyPatchSequence(rollbackCommit.patches)
      redoStack = [...info.savedRedo]
      compactOrTrimHistory()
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
      compactOrTrimHistory()
      emit(commit)
      return commit
    },
    getHistory(): DocHistoryState {
      return { undoStack, redoStack }
    },
    exportHistory(): DocHistoryState {
      if (inTransaction) throw new Error('禁止在事务回调内调用 exportHistory')
      activeStops.clear()
      return { undoStack: [...undoStack], redoStack: [...redoStack] }
    },
    restoreHistory(state?: DocHistoryState): void {
      if (inTransaction) throw new Error('禁止在事务回调内调用 restoreHistory')
      activeStops.clear()
      undoStack = state ? [...state.undoStack] : []
      redoStack = state ? [...state.redoStack] : []
      compactOrTrimHistory()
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
