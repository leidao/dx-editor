import { anchorSyncHook } from '#core/doc/anchor'
import { getActivePageIdOf } from '#core/doc/indexBuilder'
import { createDocStore, type Commit, type StopId, type Tx } from '#core/doc/store'
import { wireEndpointSyncHook } from '#core/topology/wireData'
import { Group, Text } from '@dx/canvas'
import { emptyProject } from '@/monitor/model'
import { DEFAULT_MAIN_PAGE_ID } from '@/monitor/pages'
import { buildDrawingFromSlots, commitAffectsWireVisuals, emitReadonlyCommitUiEvents } from './commands/docController'
import { IncrementalDocValidator } from './commands/docValidation'
import { designChildren } from './design'
import type { EditorRuntimeHost, EditorTransactOptions, EditorView } from './editorTypes'
import { EditorEvent } from './event'
import { captureActiveTreeChildren, syncEditorPageSlotsFromStore } from './pageSlotUtils'
import { SceneSync } from './sceneSync'
import { getEditingTextUuid } from './visibility'

/** 惰性初始化 DocStore + SceneSync + 增量校验器（同时兼容 new EditorView 与单元测试原型桩） */
export function ensureEditorDocRuntime(host: EditorRuntimeHost): void {
  if (host._docStore && host._sceneSync && host._docValidator) return
  if (!host._txContext) host._txContext = { interactive: false, suppressUiEvents: false }
  if (host._activeStopDepth === undefined) host._activeStopDepth = 0
  const validator = new IncrementalDocValidator()
  const sceneSync = new SceneSync({
    tree: host.tree,
    selector: host.selector,
    getEditingTextUuid: () => getEditingTextUuid(host as unknown as EditorView)
  })
  const activeChildren = captureActiveTreeChildren(host)
  const slots = Array.isArray(host.pages) ? host.pages : []
  const initialDoc = buildDrawingFromSlots(
    host.project ?? emptyProject(),
    slots,
    host.activePageId || DEFAULT_MAIN_PAGE_ID,
    activeChildren
  )
  const store = createDocStore(initialDoc, {
    maxHistory: host.history?.maxQueueValue ?? 50,
    derive: [wireEndpointSyncHook, anchorSyncHook, ctx => validator.validateInTx(ctx)],
    onHistoryTrim: dropped => host.history?.notifyTrimmed?.(dropped)
  })
  validator.resetFromIndex(store.doc, store.index)
  sceneSync.adoptLiveTree(getActivePageIdOf(store.doc))

  host._docValidator = validator
  host._sceneSync = sceneSync
  host._docStore = store
  syncEditorPageSlotsFromStore(host)

  store.subscribe(commit => {
    validator.syncAfterCommit(store.doc, store.index, commit)
    sceneSync.applyCommit(commit, store)
    host.project = store.doc.project
    if (commit.projectChanged) {
      host.bumpProjectRevision()
      host.grid?.adaptTo?.(host.project.background)
    }
    syncEditorPageSlotsFromStore(host, commit)
    const affectsWires = commitAffectsWireVisuals(commit, store)
    if (host._inHistoryBatch) {
      if (affectsWires) host._batchWireVisualsDirty = true
      return
    }
    if (host._txContext.suppressUiEvents) return
    if (affectsWires) host.renderContent(host._txContext.interactive)
    else {
      host.renderTreeVisualOnly()
      host.sky?.render?.()
    }
  })
}

export function adoptInitialUntrackedFixtures(host: EditorRuntimeHost): void {
  const store = host._docStore
  const sync = host._sceneSync
  if (!store || !sync || (host._activeStopDepth ?? 0) > 0) return
  if (store.historyDepth > 0 || store.redoDepth > 0) return
  if (sync.getMountedPageId() !== getActivePageIdOf(store.doc)) return
  const live = designChildren(host as unknown as EditorView)
  const docChildren = store.doc.children
  let diverged = live.length !== docChildren.length
  if (!diverged) {
    for (let i = 0; i < live.length; i++) {
      if (live[i].uuid !== docChildren[i]?.uuid || sync.getNode(live[i].uuid) !== live[i]) {
        diverged = true
        break
      }
    }
  }
  if (!diverged) return
  const nextDoc = buildDrawingFromSlots(
    host.project ?? store.doc.project,
    Array.isArray(host.pages) ? host.pages : [],
    getActivePageIdOf(store.doc),
    captureActiveTreeChildren(host)
  )
  store.resetDoc(nextDoc)
  host._docValidator!.resetFromIndex(store.doc, store.index)
  sync.adoptLiveTree(getActivePageIdOf(store.doc))
  syncEditorPageSlotsFromStore(host)
}

export function clearActiveEditorHistoryGroup(host: EditorRuntimeHost): void {
  if (!host._activeHistoryGroup) return
  const prevStop = host._activeHistoryGroup.stop
  host._activeHistoryGroup = undefined
  host._docStore?.releaseStop(prevStop)
}

export function endEditorHistoryGroup(host: EditorRuntimeHost, group?: symbol): void {
  if (!group || host._activeHistoryGroup?.group === group) clearActiveEditorHistoryGroup(host)
}

export function settleEditorPendingInteraction(host: EditorRuntimeHost, cancelText = false): void {
  if (host.selector?.editing) {
    const editingEl = host.selector.element
    host.selector.closeInnerEditor(cancelText)
    if (!cancelText) {
      const candidateText =
        editingEl instanceof Group
          ? editingEl.children.find((c): c is Text => c instanceof Text)
          : editingEl instanceof Text
            ? editingEl
            : undefined
      if (candidateText && host._docStore) {
        const stored = host._docStore.index.byUuid.get(candidateText.uuid)?.record
        if (stored && stored.text !== candidateText.getText()) {
          host.transact(
            '编辑文字',
            tx => tx.update(candidateText.uuid, { text: candidateText.getText() }),
            { suppressUiEvents: true }
          )
        }
      }
    }
  }
  if (host.vertexEditor?.capturing) host.vertexEditor.cancel()
  if (host.downing || host.resizing || host.orbitControler?.hasActivePointers) host.cancelPointer()
  host.lastTap = undefined
  if (typeof host.finishTool === 'function') host.finishTool()
  if (typeof host.endSymbolDrag === 'function') host.endSymbolDrag()
  clearActiveEditorHistoryGroup(host)
}

export function runEditorTransact(
  host: EditorRuntimeHost,
  label: string,
  fn: (tx: Tx) => void,
  options?: EditorTransactOptions
): Commit | null {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  const store = host._docStore!
  const group = options?.historyGroup
  const key = options?.groupTargetKey ?? ''
  if (group) {
    if (!host._activeHistoryGroup || host._activeHistoryGroup.group !== group || host._activeHistoryGroup.key !== key) {
      clearActiveEditorHistoryGroup(host)
      host._activeHistoryGroup = { group, key, stop: store.markStop() }
    }
  } else {
    clearActiveEditorHistoryGroup(host)
  }

  const prevCtx = host._txContext
  host._txContext = {
    interactive: Boolean(options?.interactive),
    focusUuids: options?.focusUuids,
    historyGroup: group,
    suppressUiEvents: Boolean(options?.suppressUiEvents)
  }
  try {
    const commit = store.transact(label, fn)
    if (!commit) return null
    const recorded = host._activeHistoryGroup
      ? (store.squash(host._activeHistoryGroup.stop, label, { keepStop: true }) ?? commit)
      : commit
    host.history?.recordCommitMeta?.(recorded, options?.focusUuids)
    if (!options?.suppressUiEvents && !options?.interactive && (host._activeStopDepth ?? 0) === 0) {
      emitReadonlyCommitUiEvents((type, ev) => host.dispatchEvent(type, ev), host._sceneSync!, recorded, options?.focusUuids, group)
      host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('redo'))
    }
    return recorded
  } catch (error) {
    clearActiveEditorHistoryGroup(host)
    if (options?.rethrow) throw error
    if (host.selector?.editing) host.selector.closeInnerEditor(true)
    if (host.tool?.activeTool) host.finishTool()
    host.reportError('未应用本次修改。' + (error as Error).message)
    return null
  } finally {
    host._txContext = prevCtx
    host._sceneSync?.clearStagedPreparedNodes()
  }
}

export function beginEditorStop(host: EditorRuntimeHost): StopId {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  clearActiveEditorHistoryGroup(host)
  host._activeStopDepth = (host._activeStopDepth ?? 0) + 1
  return host._docStore!.markStop()
}

export function squashEditorStop(
  host: EditorRuntimeHost,
  stop: StopId,
  label: string,
  focusUuids?: readonly string[]
): Commit | null {
  ensureEditorDocRuntime(host)
  host._activeStopDepth = Math.max(0, (host._activeStopDepth ?? 0) - 1)
  const store = host._docStore!
  if (!store.hasStop(stop)) return null
  const folded = store.squash(stop, label)
  if (!folded) return null
  host.history?.recordCommitMeta?.(folded, focusUuids)
  if (commitAffectsWireVisuals(folded, store) || host.lastParallelLanes?.degraded) host.renderContent(false)
  else {
    host.renderTreeVisualOnly()
    host.sky?.render?.()
  }
  emitReadonlyCommitUiEvents((type, ev) => host.dispatchEvent(type, ev), host._sceneSync!, folded, focusUuids)
  host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('redo'))
  return folded
}

export function rollbackEditorStop(host: EditorRuntimeHost, stop: StopId): Commit | null {
  ensureEditorDocRuntime(host)
  host._activeStopDepth = Math.max(0, (host._activeStopDepth ?? 0) - 1)
  const store = host._docStore!
  if (!store.hasStop(stop)) return null
  const prevCtx = host._txContext
  host._txContext = { interactive: false, suppressUiEvents: true }
  let rolled: Commit | null = null
  try {
    rolled = store.rollbackToStop(stop)
  } finally {
    host._txContext = prevCtx
  }
  if (rolled) {
    if (commitAffectsWireVisuals(rolled, store) || host.lastParallelLanes?.degraded) host.renderContent(false)
    else {
      host.renderTreeVisualOnly()
      host.sky?.render?.()
    }
    host.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
    host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('undo'))
  }
  return rolled
}

export function runEditorHistoryBatch(host: EditorRuntimeHost, fn: () => void, action: 'undo' | 'redo'): void {
  ensureEditorDocRuntime(host)
  clearActiveEditorHistoryGroup(host)
  host._inHistoryBatch = true
  host._batchWireVisualsDirty = false
  try {
    fn()
  } finally {
    host._inHistoryBatch = false
  }
  if (host._batchWireVisualsDirty || host.lastParallelLanes?.degraded) host.renderContent(false)
  else {
    host.renderTreeVisualOnly()
    host.sky?.render?.()
  }
  host.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent(action))
}
