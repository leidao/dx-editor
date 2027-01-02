import { anchorSyncHook } from '#core/doc/anchor'
import { createDocStore, type Commit, type DocStore, type StopId, type Tx } from '#core/doc/store'
import { DEFAULT_MAIN_PAGE_ID } from '#core/doc/types'
import { wireEndpointSyncHook } from '#core/topology/wireData'
import type { Drawing, Project } from '#core/types'
import { Group, type Object2D } from '@dx/canvas'
import { emptyProject, SCHEMA_VERSION } from '@/monitor/model'
import { snapshotChildren } from '../design'
import type { EditorEvent } from '../event'
import { SceneSync } from '../sceneSync'
import { renderEditorTree } from '@/shared/wireRouting'
import { commitAffectsWireVisuals, emitReadonlyCommitUiEvents } from './docController'
import { IncrementalDocValidator } from './docValidation'
import type { CommandCapableEditor } from './editorCommands'

type MockEditorShape = {
  tree: Group & { render?: () => void }
  project?: Project
  pasteData?: Group
  selector?: {
    list?: Object2D[]
    hoverTarget?: Object2D | null
    editing?: boolean
    element?: Object2D | null
    hasItem?: (node: Object2D) => boolean
    select?: (...nodes: Object2D[]) => void
    cancel?: () => void
  }
  dispatchEvent?: (type: string, event?: EditorEvent) => void
  renderContent?: (interactive?: boolean) => void
  renderTree?: (interactive?: boolean) => void
  render?: () => void
}

const mockHostRegistry = new WeakMap<object, CommandCapableEditor>()

function discoverMockRoots(mock: MockEditorShape): Object2D[] {
  if (mock.tree instanceof Group) {
    return mock.tree.children.filter(item => item !== mock.pasteData)
  }
  // 兼容极简测试桩未传真实 Group tree、仅把待测节点放在 selector.list / selector.element 或独立父组中的场景
  const seeds: Object2D[] = []
  if (Array.isArray(mock.selector?.list) && mock.selector.list.length > 0) {
    seeds.push(...mock.selector.list)
  } else if (mock.selector?.element && 'uuid' in mock.selector.element) {
    seeds.push(mock.selector.element)
  }
  const seen = new Set<Object2D>()
  const roots: Object2D[] = []
  for (const seed of seeds) {
    let top: Object2D = seed
    while (top.parent && top.parent !== (mock.tree as unknown as Object2D)) {
      top = top.parent
    }
    if (!seen.has(top)) {
      seen.add(top)
      roots.push(top)
    }
  }
  return roots
}

function buildInitialMockDrawing(mock: MockEditorShape): { drawing: Drawing; roots: Object2D[] } {
  const roots = discoverMockRoots(mock)
  const children = snapshotChildren(roots)
  return {
    drawing: {
      schemaVersion: SCHEMA_VERSION,
      project: mock.project ?? emptyProject(),
      children
    },
    roots
  }
}

function emitReadonlyUiNotifications(
  host: MockEditorShape,
  sceneSync: SceneSync,
  commit: Commit,
  focusUuids?: readonly string[],
  historyGroup?: symbol
): void {
  const dispatch = host.dispatchEvent
  if (typeof dispatch !== 'function') return
  emitReadonlyCommitUiEvents(
    (type, ev) => dispatch.call(host, type, ev),
    sceneSync,
    commit,
    focusUuids,
    historyGroup
  )
}

function createMockCommandHost(mock: MockEditorShape): CommandCapableEditor {
  const validator = new IncrementalDocValidator()
  const effectiveTree = mock.tree instanceof Group ? mock.tree : new Group()
  const sceneSync = new SceneSync({
    tree: effectiveTree,
    selector: mock.selector,
    getEditingTextUuid: () => {
      const active = mock.selector?.editing ? mock.selector.element : null
      if (!active || !('uuid' in active)) return undefined
      return active instanceof Group ? (active.children[0] ?? active).uuid : active.uuid
    }
  })
  const initial = buildInitialMockDrawing(mock)
  const store: DocStore = createDocStore(initial.drawing, {
    derive: [wireEndpointSyncHook, anchorSyncHook, ctx => validator.validateInTx(ctx)]
  })
  validator.resetFromIndex(store.doc, store.index)
  sceneSync.adoptLiveTree(DEFAULT_MAIN_PAGE_ID)
  if (!(mock.tree instanceof Group)) {
    for (const r of initial.roots) sceneSync.registerDetachedNode(r)
  }

  let pendingInteractive = false
  let pendingFocus: readonly string[] | undefined
  let pendingGroup: symbol | undefined
  let activeStopCount = 0
  let activeGroupState: { group: symbol; key: string; stop: StopId } | null = null

  store.subscribe(commit => {
    validator.syncAfterCommit(store.doc, store.index, commit)
    sceneSync.applyCommit(commit, store)
    if (mock.project) mock.project = store.doc.project
    if (commitAffectsWireVisuals(commit, store)) {
      if (typeof mock.renderContent === 'function') {
        mock.renderContent(pendingInteractive)
      } else {
        renderEditorTree(mock, pendingInteractive)
      }
    } else {
      mock.tree?.render?.()
    }
    if (!pendingInteractive && activeStopCount === 0) {
      emitReadonlyUiNotifications(mock, sceneSync, commit, pendingFocus, pendingGroup)
    }
  })

  const syncUntrackedNodesIfNeeded = () => {
    if (activeStopCount > 0) return
    const live = discoverMockRoots(mock)
    let outOfSync = live.length !== store.doc.children.length
    if (!outOfSync) {
      for (let i = 0; i < live.length; i++) {
        if (live[i].uuid !== store.doc.children[i]?.uuid || sceneSync.getNode(live[i].uuid) !== live[i]) {
          outOfSync = true
          break
        }
      }
    }
    if (outOfSync) {
      const refreshed = buildInitialMockDrawing(mock)
      store.resetDoc(refreshed.drawing)
      validator.resetFromIndex(store.doc, store.index)
      sceneSync.adoptLiveTree(DEFAULT_MAIN_PAGE_ID)
      if (!(mock.tree instanceof Group)) {
        for (const r of refreshed.roots) sceneSync.registerDetachedNode(r)
      }
    }
  }

  const clearActiveGroup = () => {
    if (!activeGroupState) return
    const prevStop = activeGroupState.stop
    activeGroupState = null
    store.releaseStop(prevStop)
  }

  return {
    transact(label, fn: (tx: Tx) => void, options) {
      syncUntrackedNodesIfNeeded()
      const group = options?.historyGroup
      const key = options?.groupTargetKey ?? ''
      if (group) {
        if (!activeGroupState || activeGroupState.group !== group || activeGroupState.key !== key) {
          clearActiveGroup()
          activeGroupState = { group, key, stop: store.markStop() }
        }
      } else {
        clearActiveGroup()
      }
      pendingInteractive = Boolean(options?.interactive)
      pendingFocus = options?.focusUuids
      pendingGroup = group
      try {
        const commit = store.transact(label, fn)
        if (commit && activeGroupState) {
          store.squash(activeGroupState.stop, label, { keepStop: true })
        }
        return commit
      } finally {
        pendingInteractive = false
        pendingFocus = undefined
        pendingGroup = undefined
        sceneSync.clearStagedPreparedNodes()
      }
    },
    beginStop() {
      syncUntrackedNodesIfNeeded()
      clearActiveGroup()
      activeStopCount++
      return store.markStop()
    },
    squashStop(stop, label, focusUuids) {
      activeStopCount = Math.max(0, activeStopCount - 1)
      if (!store.hasStop(stop)) return null
      const folded = store.squash(stop, label)
      if (folded) {
        if (commitAffectsWireVisuals(folded, store)) {
          if (typeof mock.renderContent === 'function') mock.renderContent(false)
          else renderEditorTree(mock, false)
        } else {
          mock.tree?.render?.()
        }
        emitReadonlyUiNotifications(mock, sceneSync, folded, focusUuids)
      }
      return folded
    },
    rollbackStop(stop) {
      activeStopCount = Math.max(0, activeStopCount - 1)
      if (!store.hasStop(stop)) return null
      return store.rollbackToStop(stop)
    },
    getLiveNode(uuid) {
      syncUntrackedNodesIfNeeded()
      return sceneSync.getNode(uuid)
    },
    stagePreparedNode(node) {
      sceneSync.stagePreparedNode(node)
    },
    clearStagedPreparedNodes() {
      sceneSync.clearStagedPreparedNodes()
    },
    endHistoryGroup(group?: symbol) {
      if (!group || activeGroupState?.group === group) {
        clearActiveGroup()
      }
    }
  }
}

/**
 * 获取任意 EditorView（含单元测试 Object.create 原型桩与纯对象桩）的统一命令执行宿主，
 * 确保工具、选择器、折点编辑器与快捷键 100% 走 DocStore.transact + SceneSync。
 */
export function getCommandHost(editor: unknown): CommandCapableEditor {
  if (!editor || typeof editor !== 'object') {
    throw new Error('缺少有效的编辑器实例')
  }
  const candidate = editor as CommandCapableEditor & { ensureDocRuntime?: () => void }
  if (typeof candidate.transact === 'function' && typeof candidate.beginStop === 'function') {
    candidate.ensureDocRuntime?.()
    return candidate
  }
  let cached = mockHostRegistry.get(editor)
  if (!cached) {
    cached = createMockCommandHost(editor as MockEditorShape)
    mockHostRegistry.set(editor, cached)
  }
  return cached
}
