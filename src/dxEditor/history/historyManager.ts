import type { IObject, Object2D } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import { EditorEvent } from '@/dxEditor/event'
import type { Project } from '@/monitor/model'
import { assertFileSize, assertEditGeometry } from '@/monitor/document'
import { produce, enablePatches, applyPatches, type Patch } from 'immer'
import cloneDeep from 'lodash/cloneDeep'
import isEqual from 'lodash/isEqual'
import { reconcileSnapshot } from './reconcileSnapshot'
import { syncWireConnections } from '../wireConnections'
import { syncWireJumpArcs } from '../wireTopology'
import { describeEdit } from './describeEdit'

function gestureTargetKey(target: unknown): string {
  if (!target) return ''
  if (Array.isArray(target)) {
    return target
      .map(item => (item && typeof item === 'object' && 'uuid' in item ? String((item as { uuid?: unknown }).uuid ?? '') : ''))
      .sort()
      .join(',')
  }
  return typeof target === 'object' && 'uuid' in target ? String((target as { uuid?: unknown }).uuid ?? '') : ''
}

export type Queue = { [key: number]: { redo: Patch[], undo: Patch[], label: string, focus: string[] } }
type Snapshot = { project?: Project, children: IObject[] }
export type HistorySlotState = {
  current: number
  queue: Queue
  initialState: Snapshot
  projectRevision: number
}
const edits = [EditorEvent.ADD, EditorEvent.REMOVE, EditorEvent.UPDATE]

export default class HistoryManager {
  current = -1
  maxQueueValue = 50
  queue: Queue = {}
  private initialState: Snapshot = { children: [] }
  private gesture?: { group: symbol, targetKey: string, start: Snapshot }

  get undoName() {
    if (this.editor.tool?.activeTool?.pending) return '上一个落点'
    return this.queue[this.current]?.label
  }
  get redoName() {
    const tool = this.editor.tool?.activeTool
    if (tool?.pending) return tool.canRedoPoint ? '恢复落点' : undefined
    return this.queue[this.current + 1]?.label
  }

  constructor(private editor: EditorView) {
    enablePatches()
    for (const type of edits) editor.addEventListener(type, this.change)
  }

  destroy() {
    for (const type of edits) this.editor.removeEventListener(type, this.change)
  }

  private snapshot(): Snapshot {
    // Keep scene order even when multiple objects share the same layer index.
    // 单页模式直接复用 getDocument()（仅单次序列化且无多页字段）；多页模式仅快照并 diff 当前激活页 { project, children }。
    if (this.editor.isMultiPageMode?.()) {
      return this.editor.getActivePageSnapshot()
    }
    return this.editor.getDocument?.() ?? { children: this.editor.tree.toJSON().children ?? [] }
  }

  exportSlot(projectRevision: number): HistorySlotState {
    this.gesture = undefined
    return {
      current: this.current,
      queue: cloneDeep(this.queue),
      initialState: cloneDeep(this.initialState),
      projectRevision
    }
  }

  restoreSlot(slot: HistorySlotState | undefined, currentProjectRevision: number) {
    this.gesture = undefined
    if (slot && slot.projectRevision === currentProjectRevision) {
      this.current = slot.current
      this.queue = cloneDeep(slot.queue)
      this.initialState = cloneDeep(slot.initialState)
      this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('reset'))
      return
    }
    this.reset()
  }

  reset() {
    this.gesture = undefined
    this.initialState = this.snapshot()
    this.queue = {}
    this.current = -1
    this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('reset'))
  }

  change = (event?: EditorEvent) => {
    syncWireConnections(this.editor.tree)
    syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(false))
    const data = this.snapshot()
    const change = new EditorEvent('redo')
    if (data.project) {
      try {
        const inactiveCount = this.editor.getInactiveObjectCount?.() ?? 0
        assertEditGeometry(data.children, inactiveCount)
        if (this.editor.isMultiPageMode?.() && typeof this.editor.serializeWithActiveSnapshot === 'function') {
          change.snapshot = this.editor.serializeWithActiveSnapshot({
            schemaVersion: 2,
            project: data.project,
            children: data.children
          })
        } else {
          change.snapshot = JSON.stringify(data)
          assertFileSize(change.snapshot)
        }
      } catch (error) {
        this.gesture = undefined
        // A label, property or SVG can exceed the file limit even when there
        // is room for another object. Never archive an unreopenable design.
        if (this.editor.selector.editing) this.editor.selector.closeInnerEditor(true)
        if (this.editor.tool?.activeTool) this.editor.finishTool()
        this.restoreScene(this.initialState)
        this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('reset'))
        this.editor.reportError('未应用本次修改。' + (error as Error).message)
        return
      }
    }
    // A held arrow emits many edits. Re-diff the gesture against its start so a
    // long press stores one patch pair while the current draft stays up to date.
    const group = event?.historyGroup
    const targetKey = gestureTargetKey(event?.target)
    const start = group && group === this.gesture?.group && targetKey === this.gesture.targetKey
      ? this.gesture.start : undefined
    const previous = start ?? this.initialState
    this.gesture = group ? { group, targetKey, start: previous } : undefined
    this.initialState = produce(previous, draft => {
      reconcileSnapshot(draft, data, previous)
    }, (redo, undo) => {
      if (start) delete this.queue[this.current--]
      if (!redo.length && !undo.length) return
      for (const index of Object.keys(this.queue)) {
        if (+index > this.current) delete this.queue[+index]
      }
      this.queue[++this.current] = { redo, undo, ...describeEdit(event, redo) }
      delete this.queue[this.current - this.maxQueueValue]
    })
    if (this.initialState === previous) this.gesture = undefined
    this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, change)
  }

  private restoreScene(snapshot: Snapshot, focus: string[] = []) {
    // Canvas constructors retain nested objects, while Immer snapshots are immutable.
    const { project, children } = cloneDeep(snapshot)
    if (project && typeof this.editor.assertInactivePagesBindings === 'function') {
      this.editor.assertInactivePagesBindings(project)
    }
    const selected = this.editor.selector.list?.map(node => node.uuid) ?? []
    // 先解除旧选区再销毁旧节点，防止 onUnSelect 回写已销毁 Img 的 src 触发无用解码
    this.editor.selector.cancel()
    this.editor.selector.hoverTarget = null
    // 先恢复 project 再重建场景树，确保 replaceChildren 同步平行通道时读取到对应历史版本的 project.routing
    if (project) {
      const projectChanged = !isEqual(project, this.editor.project)
      this.editor.project = project
      if (projectChanged && typeof this.editor.bumpProjectRevision === 'function') {
        this.editor.bumpProjectRevision()
      }
    }
    this.editor.exportJson(children)
    if (this.editor.selector.select && (selected.length || focus.length)) {
      const nodes = new Map<string, Object2D>()
      this.editor.tree.traverse(node => nodes.set(node.uuid, node))
      const remap = (ids: string[]) => ids.map(id => nodes.get(id)).filter((node): node is Object2D => !!node)
      const remaining = remap(selected)
      this.editor.selector.select(...(remaining.length ? remaining : remap(focus)))
    }
  }

  jump = (target: number) => {
    if (target === this.current || !Number.isInteger(target)) return
    const back = target < this.current
    const action = back ? 'undo' : 'redo'
    const patches: Patch[][] = []
    let focus: string[] = []
    for (let i = this.current; i !== target; i += back ? -1 : 1) {
      const command = this.queue[back ? i : i + 1]
      if (!command) return
      patches.push(command[action])
      if (command.focus.length) focus = command.focus
    }
    this.gesture = undefined
    if (this.editor.selector.editing) this.editor.selector.closeInnerEditor(true)
    if (this.editor.tool?.activeTool) this.editor.finishTool()
    // Only reconstruct the final drawing. Draft recovery cannot see intermediate states.
    const next = applyPatches(this.initialState, patches.flat())
    try {
      this.restoreScene(next, focus)
    } catch (error) {
      this.editor.reportError((error as Error).message)
      return
    }
    this.initialState = next
    this.current = target
    this.editor.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent(action))
  }

  redo = () => {
    const tool = this.editor.tool?.activeTool
    if (tool?.pending) return tool.redoPoint()
    this.jump(this.current + 1)
  }
  undo = () => {
    const tool = this.editor.tool?.activeTool
    if (tool?.pending) return tool.undoPoint()
    this.jump(this.current - 1)
  }
}
