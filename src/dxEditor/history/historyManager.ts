import type { Commit, DocHistoryState, Patch } from '#core/doc/types'
import { applyRecordChanges } from '#core/doc/valueUtils'
import type { IObject, Project } from '#core/types'
import type { Object2D } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import { EditorEvent } from '@/dxEditor/event'
import { describeCommit } from './describeEdit'

export type QueueEntry = {
  redo: readonly Patch[]
  undo: readonly Patch[]
  label: string
  focus: string[]
}

export type Queue = { [key: number]: QueueEntry }

export type HistorySlotState = {
  baseOffset: number
  historyState: DocHistoryState
  metaEntries: Array<[Commit, { label: string; focus: string[] }]>
  projectRevision: number
}

/**
 * 补丁驱动历史控制器（Patch-First HistoryManager）：
 * 直接消费 EditorView.docStore 的正反向结构化补丁，彻底告别每次编辑的全页 toJSON + JSON.stringify + 整树比对。
 */
export default class HistoryManager {
  maxQueueValue = 50
  private baseOffset = 0
  private metaByCommit = new WeakMap<Commit, { label: string; focus: string[] }>()
  private retainedMetaPairs: Array<[Commit, { label: string; focus: string[] }]> = []

  constructor(private editor: EditorView) {}

  destroy(): void {
    this.retainedMetaPairs = []
  }

  /** 当 DocStore 因达到 maxQueueValue 上限裁剪最旧提交时同步推进窗口起点编号 */
  notifyTrimmed(droppedCount: number): void {
    if (droppedCount > 0) this.baseOffset += droppedCount
  }

  /** 记录提交对应的展示标题与焦点选区元数据 */
  recordCommitMeta(commit: Commit, focusOverride?: readonly string[]): void {
    const store = this.editor.docStore
    const meta = describeCommit(commit, store.index, focusOverride)
    this.metaByCommit.set(commit, meta)
    this.retainedMetaPairs.push([commit, meta])
    if (this.retainedMetaPairs.length > this.maxQueueValue * 3) {
      this.retainedMetaPairs.splice(0, this.retainedMetaPairs.length - this.maxQueueValue * 2)
    }
  }

  private getMeta(commit: Commit): { label: string; focus: string[] } {
    let cached = this.metaByCommit.get(commit)
    if (!cached) {
      cached = describeCommit(commit, this.editor.docStore.index)
      this.metaByCommit.set(commit, cached)
    }
    return cached
  }

  get current(): number {
    const store = this.editor.getDocStoreIfInitialized?.()
    if (!store) return -1
    return this.baseOffset + store.historyDepth - 1
  }

  set current(_ignored: number) {
    // 兼容旧恢复路径属性回写，真实指针由 DocStore.historyDepth + baseOffset 唯一决定
  }

  get queue(): Queue {
    const store = this.editor.getDocStoreIfInitialized?.()
    if (!store) return {}
    const { undoStack, redoStack } = store.getHistory()
    const out: Queue = {}
    let idx = this.baseOffset
    for (let i = 0; i < undoStack.length; i++) {
      const c = undoStack[i]
      const meta = this.getMeta(c)
      out[idx++] = { redo: c.patches, undo: c.inverse, label: meta.label, focus: meta.focus }
    }
    // redoStack 栈顶为紧邻的下一步重做记录
    for (let i = redoStack.length - 1; i >= 0; i--) {
      const c = redoStack[i]
      const meta = this.getMeta(c)
      out[idx++] = { redo: c.patches, undo: c.inverse, label: meta.label, focus: meta.focus }
    }
    return out
  }

  set queue(_ignored: Queue) {
    // 兼容旧恢复路径属性回写，真实队列由 DocStore.getHistory() 映射生成
  }

  get undoName(): string | undefined {
    if (this.editor.tool?.activeTool?.pending) return '上一个落点'
    const store = this.editor.getDocStoreIfInitialized?.()
    if (!store || !store.canUndo) return undefined
    const top = store.getHistory().undoStack.at(-1)
    return top ? this.getMeta(top).label : undefined
  }

  get redoName(): string | undefined {
    const tool = this.editor.tool?.activeTool
    if (tool?.pending) return tool.canRedoPoint ? '恢复落点' : undefined
    const store = this.editor.getDocStoreIfInitialized?.()
    if (!store || !store.canRedo) return undefined
    const top = store.getHistory().redoStack.at(-1)
    return top ? this.getMeta(top).label : undefined
  }

  exportSlot(projectRevision: number): HistorySlotState {
    const store = this.editor.docStore
    const historyState = store.exportHistory()
    const activeCommits = new Set([...historyState.undoStack, ...historyState.redoStack])
    const metaEntries: Array<[Commit, { label: string; focus: string[] }]> = []
    for (const c of activeCommits) {
      metaEntries.push([c, this.getMeta(c)])
    }
    return {
      baseOffset: this.baseOffset,
      historyState,
      metaEntries,
      projectRevision
    }
  }

  restoreSlot(slot: HistorySlotState | undefined, currentProjectRevision: number): void {
    if (slot && slot.projectRevision === currentProjectRevision) {
      this.baseOffset = slot.baseOffset
      for (const [c, meta] of slot.metaEntries) {
        this.metaByCommit.set(c, meta)
      }
      this.retainedMetaPairs = [...slot.metaEntries]
      this.editor.docStore.restoreHistory(slot.historyState)
      this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('reset'))
      return
    }
    this.reset()
  }

  reset(): void {
    this.baseOffset = 0
    this.retainedMetaPairs = []
    this.editor.getDocStoreIfInitialized?.()?.clearHistory()
    this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('reset'))
  }

  /** 在多页工程下预检回退/重做涉及的共享 project 改动是否破坏其他非激活页的测点/实体引用 */
  private preflightCrossPageProjectPatches(patchesList: readonly (readonly Patch[])[]): void {
    if (typeof this.editor.assertInactivePagesBindings !== 'function') return
    let candidateProject: Project | null = null
    for (const patches of patchesList) {
      for (const p of patches) {
        if (p.op === 'updateProject') {
          const base = (candidateProject ?? this.editor.docStore.doc.project) as unknown as IObject
          candidateProject = applyRecordChanges(base, p.changes) as unknown as Project
        }
      }
    }
    if (candidateProject) {
      this.editor.assertInactivePagesBindings(candidateProject)
    }
  }

  jump = (target: number): void => {
    const cur = this.current
    if (target === cur || !Number.isInteger(target)) return
    const store = this.editor.docStore
    const { undoStack, redoStack } = store.getHistory()
    const minTarget = this.baseOffset - 1
    const maxTarget = this.baseOffset + undoStack.length + redoStack.length - 1
    if (target < minTarget || target > maxTarget) return

    const back = target < cur
    const steps = Math.abs(target - cur)
    const action = back ? 'undo' : 'redo'
    const plannedPatches: Array<readonly Patch[]> = []
    let focus: string[] = []

    if (back) {
      for (let s = 0; s < steps; s++) {
        const c = undoStack[undoStack.length - 1 - s]
        if (!c) return
        plannedPatches.push(c.inverse)
        const f = this.getMeta(c).focus
        if (f.length) focus = f
      }
    } else {
      for (let s = 0; s < steps; s++) {
        const c = redoStack[redoStack.length - 1 - s]
        if (!c) return
        plannedPatches.push(c.patches)
        const f = this.getMeta(c).focus
        if (f.length) focus = f
      }
    }

    if (this.editor.selector?.editing) this.editor.selector.closeInnerEditor(true)
    if (this.editor.tool?.activeTool) this.editor.finishTool()

    try {
      this.preflightCrossPageProjectPatches(plannedPatches)
    } catch (error) {
      this.editor.reportError((error as Error).message)
      return
    }

    const prevSelectedUuids = this.editor.selector?.list?.map(n => n.uuid) ?? []
    this.editor.runHistoryBatch(() => {
      for (let s = 0; s < steps; s++) {
        if (back) store.undo()
        else store.redo()
      }
    }, action)

    // 还原或顺延有效选区（存活节点优先保留，否则回落到该步焦点图元）
    if (this.editor.selector?.select && (prevSelectedUuids.length > 0 || focus.length > 0)) {
      const remap = (ids: readonly string[]) =>
        ids.map(id => this.editor.getLiveNode(id)).filter((n): n is Object2D => Boolean(n && n.parent))
      const remaining = remap(prevSelectedUuids)
      const nextSelection = remaining.length > 0 ? remaining : remap(focus)
      if (nextSelection.length > 0) this.editor.selector.select(...nextSelection)
      else this.editor.selector.cancel?.()
    }
  }

  redo = (): void => {
    const tool = this.editor.tool?.activeTool
    if (tool?.pending) {
      tool.redoPoint()
      return
    }
    this.jump(this.current + 1)
  }

  undo = (): void => {
    const tool = this.editor.tool?.activeTool
    if (tool?.pending) {
      tool.undoPoint()
      return
    }
    this.jump(this.current - 1)
  }
}
