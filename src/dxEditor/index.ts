
/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-08-20 14:50:58
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 17:33:02
 */


import { getActivePageIdOf } from '#core/doc/indexBuilder'
import { anchorSyncHook } from '#core/doc/anchor'
import { createDocStore, type Commit, type DocStore, type StopId, type Tx } from '#core/doc/store'
import { clonePlainValue } from '#core/doc/valueUtils'
import { wireEndpointSyncHook } from '#core/topology/wireData'
import cloneDeep from 'lodash/cloneDeep'
import isEqual from 'lodash/isEqual'
import globalConfig from './config'
import {
  buildDrawingFromSlots,
  commitAffectsWireVisuals,
  emitReadonlyCommitUiEvents,
  resolveDrawingPages
} from './commands/docController'
import { IncrementalDocValidator } from './commands/docValidation'
import {
  canonicalizeDraftObject,
  insertRecordsCommand,
  moveSelectionToEdgeCommand
} from './commands/editorCommands'
import { SceneSync } from './sceneSync'
import { getClosestTimesVal } from './utils'
import { createSymbol } from './symbol'
import { instantiateCustomSymbol, type CustomSymbolDef } from './customSymbol/schema'
import { designChildren, hasRoom, pendingShape, snapshotChildren } from './design'
import {
  Camera,
  DEFAULT_MAX_LAYER_PIXELS,
  Group,
  IObject,
  Object2D,
  OrbitEvent,
  Scene,
  Text,
  Vector2,
  ViewportController,
  type FitPadding
} from '@/dxCanvas'
import { Ruler, Grid, Guideline } from './objects'
import { getEditingTextUuid, isVisibleInTree, visibleBounds } from './visibility'
import { EventDispatcher, IPointerEvent } from '@/dxCanvas/event'
import Selector from './selector'
import {
  AnchorAndAiOverlayLayer,
  type AiPreviewOverlayBox,
  type AnchorTetherSnapshot
} from './selector/anchorAndAiOverlayLayer'
import { LocateHighlightLayer } from './selector/locateHighlightLayer'
import { SelectionLayer } from './selector/selectionLayer'
import { ResizeGesture } from './selector/resize'
import { occupiedKey } from './keybord/focus'
import { MyPointerEvent, MyDragEvent, KeyEvent, EditorEvent } from './event'
import ToolManager from './tools/toolManager'
import KeybordManger from './keybord/keybordManger'
import HistoryManager, { type HistorySlotState } from './history/historyManager'
import CursorManger from './cursor/cursorManager'
import { Creator } from '@/dxCanvas/utils'
import { assertFileSize, assertObjectCount, copyProject, normalizeDocument } from '@/monitor/document'
import { ImportDiagnosticError } from '@/monitor/importDiagnostics'
import { readDrawingFile } from '@/monitor/openFile'
import {
  emptyProject,
  MAX_FILE_BYTES,
  MAX_PAGE_NAME_LENGTH,
  MAX_PAGES,
  newId,
  SCHEMA_VERSION,
  type Drawing,
  type DrawingPage,
  type Project
} from '@/monitor/model'
import {
  clonePageWithFreshUuids,
  DEFAULT_MAIN_PAGE_ID,
  DEFAULT_MAIN_PAGE_NAME,
  getActiveDrawingPage,
  getAllDrawingPages,
  normalizePageName
} from '@/monitor/pages'
import { assertBindings, visitObjects } from '@/monitor/validation'
import { chengjiangStation } from '@/monitor/chengjiang/drawing'
import { syncWireConnections } from './wireConnections'
import {
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  syncWireJumpArcs,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type RoutingConfig
} from './wireTopology'
import type { PartialRoutingConfig } from './parallelLanes'
import DocumentSession from './documentSession'
import LineVertexEditor from './lineVertexEditor'
import { installSceneThemeAdapter, resolveCanvasThemeProfile, subscribeCanvasFollowTheme } from './canvasThemeAdapter'
import { subscribeWorkbenchTheme } from './theme'

type Option = {
  container: HTMLDivElement
  reportError?: (message: string) => void
  requestDiscard: (backupName?: string) => Promise<boolean>
}

export type PageCameraState = {
  x: number
  y: number
  zoom: number
  fitToWindow: boolean
}

export type EditorPageSummary = {
  id: string
  name: string
  objectCount: number
}

export type EditorPageSlot = {
  id: string
  name: string
  children: IObject[]
  camera?: PageCameraState
  historySlot?: HistorySlotState
  cachedPageJson: string
  cachedBytes: number
  cachedObjectCount: number
}

function utf8ByteLength(text: string): number {
  return new Blob([text]).size
}

function isMobileCoarseViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    return true
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768
}

function countTreeObjects(children: IObject[]): number {
  let count = 0
  visitObjects(children, () => { count++ })
  return count
}

function buildPageSlotCache(id: string, name: string, children: IObject[]) {
  const cachedPageJson = JSON.stringify({ id, name, children })
  return {
    cachedPageJson,
    cachedBytes: utf8ByteLength(cachedPageJson),
    cachedObjectCount: countTreeObjects(children)
  }
}

function pickLightweightRefUserData(ud: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!ud || typeof ud !== 'object') return {}
  const out: Record<string, unknown> = {}
  if (ud.entityId !== undefined) out.entityId = ud.entityId
  if (Array.isArray(ud.bindings) && ud.bindings.length > 0) {
    out.bindings = ud.bindings.map(b => (b && typeof b === 'object' ? { ...b } : b))
  }
  if (ud.junction !== undefined) out.junction = ud.junction
  if (ud.table !== undefined) out.table = Boolean(ud.table)
  if (ud.role !== undefined) out.role = ud.role
  if (ud.pathKind !== undefined) out.pathKind = ud.pathKind
  if (ud.widget !== undefined) out.widget = ud.widget
  return out
}

function extractLightweightRefFromRaw(items: IObject[]): IObject[] {
  const out: IObject[] = []
  for (let i = 0; i < items.length; i++) {
    const raw = items[i]
    const item: IObject = {
      uuid: raw.uuid,
      name: raw.name,
      tag: raw.tag,
      position: Array.isArray(raw.position) ? [raw.position[0], raw.position[1]] : [0, 0],
      userData: pickLightweightRefUserData(raw.userData as Record<string, unknown> | undefined)
    }
    if (raw.visible === false) item.visible = false
    if (raw.locked) item.locked = true
    if (raw.hittable === false) item.hittable = false
    if (Array.isArray(raw.children) && raw.children.length > 0) {
      item.children = extractLightweightRefFromRaw(raw.children)
    }
    out.push(item)
  }
  return out
}

function captureActiveTreeChildren(editor: EditorView): IObject[] {
  const active = editor.selector?.editing ? editor.selector.element : null
  const editing =
    active && 'uuid' in active
      ? active instanceof Group
        ? active.children[0] ?? active
        : active
      : null
  return snapshotChildren(designChildren(editor), editing?.uuid)
}

export class EditorView extends EventDispatcher {
  suspended = false
  fitToWindow = false
  pages: EditorPageSlot[] = []
  activePageId: string = DEFAULT_MAIN_PAGE_ID
  projectRevision = 0
  private inactivePagesBytes = 0
  private inactiveObjectCount = 0
  private stagedPages = new WeakMap<Object2D[], DrawingPage[]>()
  private resizeWorkspace?: ResizeObserver
  private generation = 0
  /** 仅在导入/新建/切换工程时自增，用于通知检索弹窗等只读辅助层重置跨工程过滤状态 */
  documentGeneration = 0
  reportError: (message: string) => void = console.warn
  domElement!: HTMLDivElement
  /** 相机 */
  camera!: Camera
  /** 背景层 */
  ground!: Scene
  /** 内容层 */
  tree!: Scene
  private renderTreeRaw?: () => void
  private detachTreeTheme?: () => void
  private unsubscribeTheme?: () => void
  private unsubscribeFollowTheme?: () => void
  /** 变化层 */
  sky!: Scene
  /** 控制器 */
  orbitControler!: ViewportController
  guideline = new Guideline({
    visible: false,
    style: {
      lineWidth: 1,
      strokeStyle: globalConfig.guidelineColor,
      lineDash: [5, 5],
    }
  })
  grid = new Grid()
  ruler!:Ruler
  selector = new Selector(this)
  private selectionLayer = new SelectionLayer(this)
  private locateHighlight = new LocateHighlightLayer(this)
  private overlayLayer = new AnchorAndAiOverlayLayer(this)
  private resizing?: { pointer: number, gesture: ResizeGesture, stop?: StopId }
  private _docStore?: DocStore
  private _sceneSync?: SceneSync
  private _docValidator?: IncrementalDocValidator
  private _txContext: {
    interactive: boolean
    focusUuids?: readonly string[]
    historyGroup?: symbol
    suppressUiEvents: boolean
  } = { interactive: false, suppressUiEvents: false }
  private _activeStopDepth = 0
  private _activeHistoryGroup?: { group: symbol; key: string; stop: StopId }
  private _inHistoryBatch = false
  private _batchWireVisualsDirty = false
  downing: boolean = false
  dragging: boolean = false
  shiftKey: boolean = false
  ctrlKey: boolean = false
  altKey: boolean = false
  private pointer?: { id: number, x: number, y: number }
  private drawingPointer?: MouseEvent
  private lastTap?: { x: number, y: number, at: number }
  private static readonly DESKTOP_DRAG_THRESHOLD_PX = 2
  private static readonly TOUCH_DRAG_THRESHOLD_PX = 8
  tool = new ToolManager(this)
  keybord = new KeybordManger(this)
  project: Project = emptyProject()
  history = new HistoryManager(this)
  documentSession!: DocumentSession
  vertexEditor!: LineVertexEditor
  cursor = new CursorManger(this)
  pastetype = ''
  pasteData = new Group({ name: '粘贴组', hitBounds: false, style: { globalAlpha: 0.3 } })
  lastParallelLanes?: ParallelLaneResult
  constructor(option: Option) {
    super()
    if (!option.container) return
    // 场景相关
    this.domElement = option.container
    ;(this.domElement as HTMLDivElement & { __dxEditor?: EditorView }).__dxEditor = this
    if (this.domElement.style) {
      this.domElement.style.touchAction = 'none'
    }
    if (option.reportError) this.reportError = option.reportError
    this.camera = new Camera()
    this.ground = new Scene({
      container: this.domElement,
      camera: this.camera,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      maxDpr: () => (isMobileCoarseViewport() ? 1.5 : Infinity)
    })
    // 统一通过 Scene.beforeRender 正门挂接内容编辑路径的跨线跳弧同步；
    // 镜头纯平移/缩放走 renderLayers() -> renderTreeRaw (scheduleRender)，避免冗余重算与实例方法覆写。
    this.tree = new Scene({
      container: this.domElement,
      camera: this.camera,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      beforeRender: () => {
        this.syncWireVisuals()
      }
    })
    this.renderTreeRaw = this.tree.scheduleRender
    this.detachTreeTheme = installSceneThemeAdapter(this.tree, () => resolveCanvasThemeProfile(this.project?.background))
    this.sky = new Scene({
      container: this.domElement,
      camera: this.camera,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      maxDpr: () => (isMobileCoarseViewport() ? 2.0 : Infinity)
    })
    // 控制器相关（统一委托 ViewportController 处理滚轮平移/指数缩放、双指捏合、rAF 合批与异常清理）
    this.orbitControler = new ViewportController(this.tree, {
      minZoom: 0.04,
      maxZoom: 50,
      wheelMode: 'pan-unless-ctrl',
      desktopDragThreshold: EditorView.DESKTOP_DRAG_THRESHOLD_PX,
      touchDragThreshold: EditorView.TOUCH_DRAG_THRESHOLD_PX,
      windowPointerTracking: true,
      hooks: {
        enabled: () => !this.suspended,
        onBeforeWheel: event => {
          if (this.resizing || this.downing) return false
          if (this.guideline.visible) this.drawingPointer = event
        },
        classifyPointerDown: event => this.classifyEditorPointerDown(event),
        onAbortSinglePointer: () => this.abortSinglePointerAction(true),
        onPinchStart: () => {
          this.fitToWindow = false
          this.lastTap = undefined
          this.selector.hoverTarget = null
          this.dispatchEvent(EditorEvent.PINCH_START, new EditorEvent('pinch'))
        },
        onGestureStateChange: active => {
          if (active) {
            this.fitToWindow = false
            this.lastTap = undefined
            this.selector.hoverTarget = null
          }
        },
        onHoverMove: event => this.handleEditorHoverMove(event),
        onTap: (event, downEvent) => {
          this.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', downEvent))
          this.dispatchEvent(MyPointerEvent.UP, new MyPointerEvent('up', event))
          this.vertexEditor.cancel()
          if (!event.target || (this.domElement?.contains?.(event.target as Node) ?? true)) {
            this.onTap(event)
          }
        },
        onPassthroughMove: event => this.handleEditorPassthroughMove(event),
        onPassthroughUp: event => this.handleEditorPassthroughUp(event)
      }
    })

    this.ground.add(this.grid)
    this.addEventListener(EditorEvent.HISTORY_CHANGE, () => this.grid.adaptTo(this.project.background))
    this.ruler = new Ruler(this)
    this.sky.add(this.guideline, this.selectionLayer, this.locateHighlight, this.overlayLayer)
    this.vertexEditor = new LineVertexEditor(this)

    this.importJson(chengjiangStation())

    this.documentSession = new DocumentSession(this, option.requestDiscard)

    this.listen()

  }
  isInteractiveTransform(): boolean {
    const active = this.tool?.activeTool
    const drawingPreview = Boolean(
      active && (
        ('wire' in active && (active as { wire?: unknown }).wire) ||
        ('busbar' in active && (active as { busbar?: unknown }).busbar)
      )
    )
    return Boolean(this.resizing || this.dragging || this.selector?.dragging || this.vertexEditor?.capturing || drawingPreview)
  }

  getRoutingConfig(): RoutingConfig {
    // 严格读取当前工程配置，未含 routing 的旧工程回退不可变默认配置，杜绝跨工程全局配置污染
    return resolveRoutingConfig(this.project?.routing, DEFAULT_ROUTING_CONFIG)
  }

  getRoutingOptions(interactive = this.isInteractiveTransform()): ParallelLaneOptions {
    return {
      ...this.getRoutingConfig(),
      interactive
    }
  }

  getDocStoreIfInitialized(): DocStore | undefined {
    return this._docStore
  }

  get docStore(): DocStore {
    this.ensureDocRuntime()
    return this._docStore!
  }

  get sceneSync(): SceneSync {
    this.ensureDocRuntime()
    return this._sceneSync!
  }

  getLiveNode(uuid: string): Object2D | undefined {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    return this._sceneSync!.getNode(uuid)
  }

  stagePreparedNode(node: Object2D): void {
    this.ensureDocRuntime()
    this._sceneSync!.stagePreparedNode(node)
  }

  clearStagedPreparedNodes(): void {
    this._sceneSync?.clearStagedPreparedNodes()
  }

  getStagedPreparedCount(): number {
    return this._sceneSync?.getStagedPreparedCount() ?? 0
  }

  /** 惰性初始化 DocStore + SceneSync + 增量校验器（同时兼容 new EditorView 与单元测试原型桩） */
  ensureDocRuntime(): void {
    if (this._docStore && this._sceneSync && this._docValidator) return
    if (!this._txContext) {
      this._txContext = { interactive: false, suppressUiEvents: false }
    }
    if (this._activeStopDepth === undefined) this._activeStopDepth = 0
    const validator = new IncrementalDocValidator()
    const sceneSync = new SceneSync({
      tree: this.tree,
      selector: this.selector,
      getEditingTextUuid: () => getEditingTextUuid(this)
    })
    const activeChildren = captureActiveTreeChildren(this)
    const slots = Array.isArray(this.pages) ? this.pages : []
    const activeId = this.activePageId || DEFAULT_MAIN_PAGE_ID
    const initialDoc = buildDrawingFromSlots(
      this.project ?? emptyProject(),
      slots,
      activeId,
      activeChildren
    )
    const store = createDocStore(initialDoc, {
      maxHistory: this.history?.maxQueueValue ?? 50,
      derive: [wireEndpointSyncHook, anchorSyncHook, ctx => validator.validateInTx(ctx)],
      onHistoryTrim: dropped => this.history?.notifyTrimmed?.(dropped)
    })
    validator.resetFromIndex(store.doc, store.index)
    sceneSync.adoptLiveTree(getActivePageIdOf(store.doc))

    this._docValidator = validator
    this._sceneSync = sceneSync
    this._docStore = store
    this.syncPageSlotsFromStore()

    store.subscribe(commit => {
      validator.syncAfterCommit(store.doc, store.index, commit)
      sceneSync.applyCommit(commit, store)
      const projectChanged = commit.projectChanged
      this.project = store.doc.project
      if (projectChanged) {
        this.bumpProjectRevision()
        this.grid?.adaptTo?.(this.project.background)
      }
      this.syncPageSlotsFromStore(commit)
      const affectsWires = commitAffectsWireVisuals(commit, store)
      if (this._inHistoryBatch) {
        if (affectsWires) this._batchWireVisualsDirty = true
        return
      }
      if (this._txContext.suppressUiEvents) return
      const interactive = this._txContext.interactive
      if (affectsWires) {
        this.renderContent(interactive)
      } else {
        this.renderTreeVisualOnly()
        this.sky?.render?.()
      }
    })
  }

  /** 仅在当前活动页已挂载且尚未发生任何编辑事务时收编测试夹具直接挂到 tree 上的初始节点 */
  private adoptInitialUntrackedFixturesIfClean(): void {
    const store = this._docStore
    const sync = this._sceneSync
    if (!store || !sync || (this._activeStopDepth ?? 0) > 0) return
    if (store.historyDepth > 0 || store.redoDepth > 0) return
    if (sync.getMountedPageId() !== getActivePageIdOf(store.doc)) return
    const live = designChildren(this)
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
    const activeChildren = captureActiveTreeChildren(this)
    const nextDoc = buildDrawingFromSlots(
      this.project ?? store.doc.project,
      Array.isArray(this.pages) ? this.pages : [],
      getActivePageIdOf(store.doc),
      activeChildren
    )
    store.resetDoc(nextDoc)
    this._docValidator!.resetFromIndex(store.doc, store.index)
    sync.adoptLiveTree(getActivePageIdOf(store.doc))
    this.syncPageSlotsFromStore()
  }

  private syncPageSlotsFromStore(commit?: Commit): void {
    const store = this._docStore
    if (!store) return
    const docPages = resolveDrawingPages(store.doc)
    const activeId = getActivePageIdOf(store.doc)
    this.activePageId = activeId
    const prevById = new Map((Array.isArray(this.pages) ? this.pages : []).map(s => [s.id, s]))
    const nextSlots: EditorPageSlot[] = []
    for (const p of docPages) {
      const prev = prevById.get(p.id)
      if (prev && prev.name === p.name && prev.children === p.children) {
        nextSlots.push(prev)
        continue
      }
      // 激活页常规图元编辑仅延迟刷新自身 children 引用与计数，不在每次编辑对激活页跑 JSON.stringify
      if (prev && p.id === activeId && !commit?.pagesChanged && prev.name === p.name) {
        const activeCount = this.countPageObjectsFromIndex(store, p.id)
        nextSlots.push({
          ...prev,
          children: p.children,
          cachedObjectCount: activeCount
        })
        continue
      }
      nextSlots.push({
        id: p.id,
        name: p.name,
        children: p.children,
        camera: prev?.camera,
        historySlot: prev?.historySlot,
        ...buildPageSlotCache(p.id, p.name, p.children)
      })
    }
    this.pages = nextSlots
    this.recomputeInactiveTotals()
  }

  private countPageObjectsFromIndex(store: DocStore, pageId: string): number {
    let count = 0
    for (const entry of store.index.byUuid.values()) {
      if (entry.pageId === pageId) count++
    }
    return count
  }

  private clearActiveHistoryGroup(): void {
    if (!this._activeHistoryGroup) return
    const prevStop = this._activeHistoryGroup.stop
    this._activeHistoryGroup = undefined
    this._docStore?.releaseStop(prevStop)
  }

  endHistoryGroup(group?: symbol): void {
    if (!group || this._activeHistoryGroup?.group === group) {
      this.clearActiveHistoryGroup()
    }
  }

  /** 在页面切换、建页、删页、改页名、复制页、导入或恢复前同步结算在途编辑态与活动停靠点 */
  settlePendingInteraction(cancelText = false): void {
    if (this.selector?.editing) {
      const editingEl = this.selector.element
      this.selector.closeInnerEditor(cancelText)
      if (!cancelText) {
        const candidateText =
          editingEl instanceof Group
            ? editingEl.children.find((c): c is Text => c instanceof Text)
            : editingEl instanceof Text
              ? editingEl
              : undefined
        if (candidateText && this._docStore) {
          const stored = this._docStore.index.byUuid.get(candidateText.uuid)?.record
          if (stored && stored.text !== candidateText.getText()) {
            this.transact(
              '编辑文字',
              tx => tx.update(candidateText.uuid, { text: candidateText.getText() }),
              { suppressUiEvents: true }
            )
          }
        }
      }
    }
    if (this.vertexEditor?.capturing) {
      this.vertexEditor.cancel()
    }
    if (this.downing || this.resizing || this.orbitControler?.hasActivePointers) {
      this.cancelPointer()
    }
    this.lastTap = undefined
    if (typeof this.finishTool === 'function') this.finishTool()
    if (typeof this.endSymbolDrag === 'function') this.endSymbolDrag()
    this.clearActiveHistoryGroup()
  }

  transact(
    label: string,
    fn: (tx: Tx) => void,
    options?: {
      interactive?: boolean
      historyGroup?: symbol
      groupTargetKey?: string
      focusUuids?: readonly string[]
      rethrow?: boolean
      suppressUiEvents?: boolean
    }
  ): Commit | null {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const store = this._docStore!
    const group = options?.historyGroup
    const key = options?.groupTargetKey ?? ''
    if (group) {
      if (
        !this._activeHistoryGroup ||
        this._activeHistoryGroup.group !== group ||
        this._activeHistoryGroup.key !== key
      ) {
        this.clearActiveHistoryGroup()
        this._activeHistoryGroup = { group, key, stop: store.markStop() }
      }
    } else {
      this.clearActiveHistoryGroup()
    }

    const prevCtx = this._txContext
    this._txContext = {
      interactive: Boolean(options?.interactive),
      focusUuids: options?.focusUuids,
      historyGroup: group,
      suppressUiEvents: Boolean(options?.suppressUiEvents)
    }
    try {
      const commit = store.transact(label, fn)
      if (!commit) return null
      let recorded = commit
      if (this._activeHistoryGroup) {
        recorded = store.squash(this._activeHistoryGroup.stop, label, { keepStop: true }) ?? commit
      }
      this.history?.recordCommitMeta?.(recorded, options?.focusUuids)
      if (!options?.suppressUiEvents && !options?.interactive && (this._activeStopDepth ?? 0) === 0) {
        emitReadonlyCommitUiEvents(
          (type, ev) => this.dispatchEvent(type, ev),
          this._sceneSync!,
          recorded,
          options?.focusUuids,
          group
        )
        this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('redo'))
      }
      return recorded
    } catch (error) {
      this.clearActiveHistoryGroup()
      if (options?.rethrow) throw error
      if (this.selector?.editing) this.selector.closeInnerEditor(true)
      if (this.tool?.activeTool) this.finishTool()
      this.reportError('未应用本次修改。' + (error as Error).message)
      return null
    } finally {
      this._txContext = prevCtx
      this._sceneSync?.clearStagedPreparedNodes()
    }
  }

  beginStop(): StopId {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    this.clearActiveHistoryGroup()
    this._activeStopDepth = (this._activeStopDepth ?? 0) + 1
    return this._docStore!.markStop()
  }

  squashStop(stop: StopId, label: string, focusUuids?: readonly string[]): Commit | null {
    this.ensureDocRuntime()
    this._activeStopDepth = Math.max(0, (this._activeStopDepth ?? 0) - 1)
    const store = this._docStore!
    if (!store.hasStop(stop)) return null
    const folded = store.squash(stop, label)
    if (!folded) return null
    this.history?.recordCommitMeta?.(folded, focusUuids)
    if (commitAffectsWireVisuals(folded, store) || this.lastParallelLanes?.degraded) {
      this.renderContent(false)
    } else {
      this.renderTreeVisualOnly()
      this.sky?.render?.()
    }
    emitReadonlyCommitUiEvents(
      (type, ev) => this.dispatchEvent(type, ev),
      this._sceneSync!,
      folded,
      focusUuids
    )
    this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('redo'))
    return folded
  }

  rollbackStop(stop: StopId): Commit | null {
    this.ensureDocRuntime()
    this._activeStopDepth = Math.max(0, (this._activeStopDepth ?? 0) - 1)
    const store = this._docStore!
    if (!store.hasStop(stop)) return null
    const prevCtx = this._txContext
    this._txContext = { interactive: false, suppressUiEvents: true }
    let rolled: Commit | null = null
    try {
      rolled = store.rollbackToStop(stop)
    } finally {
      this._txContext = prevCtx
    }
    if (rolled) {
      if (commitAffectsWireVisuals(rolled, store) || this.lastParallelLanes?.degraded) {
        this.renderContent(false)
      } else {
        this.renderTreeVisualOnly()
        this.sky?.render?.()
      }
      this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
      this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('undo'))
    }
    return rolled
  }

  runHistoryBatch(fn: () => void, action: 'undo' | 'redo'): void {
    this.ensureDocRuntime()
    this.clearActiveHistoryGroup()
    this._inHistoryBatch = true
    this._batchWireVisualsDirty = false
    try {
      fn()
    } finally {
      this._inHistoryBatch = false
    }
    if (this._batchWireVisualsDirty || this.lastParallelLanes?.degraded) {
      this.renderContent(false)
    } else {
      this.renderTreeVisualOnly()
      this.sky?.render?.()
    }
    this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
    this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent(action))
  }

  setRoutingConfig(patch: PartialRoutingConfig) {
    const current = this.getRoutingConfig()
    const next = resolveRoutingConfig(patch, current)
    if (isEqual(current, next) && (this.project?.routing === undefined || isEqual(this.project.routing, next))) {
      return
    }
    this.updateProject({ ...(this.project ?? emptyProject()), routing: next }, '修改连线通道配置')
    this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  }

  private syncWireVisuals(interactive = this.isInteractiveTransform()) {
    const res = syncWireJumpArcs(this.tree, this.getRoutingOptions(interactive))
    this.lastParallelLanes = res.parallelLanes
    return res
  }

  /** 仅纯视觉重绘 tree 画布，不触发全图连线拓扑、平行车道或跨线跳弧重算（供 Hover/选中态切换使用） */
  renderTreeVisualOnly() {
    if (this.renderTreeRaw) this.renderTreeRaw()
    else this.tree?.render?.()
  }

  /** 同步跳弧与平行车道后仅重绘 tree 与 sky，避免画布视口未移动时无谓重绘静止的 ground 网格层 */
  renderContent(interactive = this.isInteractiveTransform()) {
    this.syncWireVisuals(interactive)
    this.renderTreeVisualOnly()
    this.sky?.render?.()
  }

  /** 统一收口单帧内容层同步与渲染，避免包装钩子触发重复全图计算。 */
  renderTree(interactive = this.isInteractiveTransform()) {
    this.syncWireVisuals(interactive)
    this.renderTreeVisualOnly()
  }

  render = () => {
    this.syncWireVisuals()
    this.renderLayers()
  }

  private hasActiveSkyOverlay(): boolean {
    if (this.guideline?.visible) return true
    if ((this.selector?.list.length ?? 0) > 0 || Boolean(this.selector?.hoverTarget)) return true
    if (this.tool?.activeTool?.pending) return true
    if (this.locateHighlight?.activeTarget) return true
    if (this.overlayLayer?.hasActiveContent()) return true
    for (const child of this.sky?.children ?? []) {
      if (
        child !== this.guideline &&
        child !== this.selectionLayer &&
        child !== this.locateHighlight &&
        child !== this.overlayLayer &&
        child !== this.ruler?.group &&
        child.visible
      ) {
        return true
      }
    }
    return false
  }

  isSuspended(): boolean {
    return Boolean(this.suspended)
  }

  setAiPreviewOverlay(boxes: readonly AiPreviewOverlayBox[] | null): void {
    this.overlayLayer?.setAiPreviewBoxes(boxes)
  }

  clearAiPreviewOverlay(notify = true): void {
    this.overlayLayer?.clearAll()
    if (notify) {
      this.dispatchEvent(EditorEvent.AI_PREVIEW_CLEAR, new EditorEvent('update'))
    }
  }

  getAiPreviewOverlay(): readonly AiPreviewOverlayBox[] {
    return this.overlayLayer?.getAiPreviewBoxes() ?? []
  }

  getActiveAnchorTethers(): AnchorTetherSnapshot[] {
    return this.overlayLayer?.getActiveTethers() ?? []
  }

  private renderLayers(skipIdleSky = false) {
    this.ground.render()
    this.renderTreeVisualOnly()
    if (!skipIdleSky) {
      this.ruler?.scheduleRender?.()
    }
    if (!skipIdleSky || this.hasActiveSkyOverlay()) {
      this.sky.render()
    }
  }

  onWheel = (event: WheelEvent) => {
    this.orbitControler?.handleWheel?.(event)
  }

  private resizeAt(event: PointerEvent) {
    if (!this.resizing || this.resizing.pointer !== event.pointerId) return
    const { gesture } = this.resizing
    const point = this.tree.getWorldByClient(event.clientX, event.clientY)
    const patch = gesture.computePatch(point, event.shiftKey, globalConfig.moveSize)
    if (patch) {
      this.transact('调整尺寸', tx => tx.update(gesture.shape.uuid, patch), {
        interactive: true,
        focusUuids: [gesture.shape.uuid]
      })
    }
    this.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: gesture.shape }))
  }

  private cancelResize = () => {
    if (!this.resizing) return
    const { gesture, stop } = this.resizing
    this.resizing = undefined
    if (stop !== undefined) {
      this.rollbackStop(stop)
    } else {
      gesture.restore()
      this.renderContent(false)
    }
    this.cursor.setCursor('auto')
    this.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: gesture.shape }))
  }

  private isTouchOnSelectedTarget(event: PointerEvent): boolean {
    const selectedLine = this.vertexEditor?.selectedLine
    if (selectedLine) {
      const click = this.tree.getWorldByClient(event.clientX, event.clientY)
      const matrix = selectedLine.worldMatrix
      const world = new Vector2()
      const maxSq = (12 / Math.max(0.01, this.camera.zoom)) ** 2
      let hitVertex = false
      selectedLine.forEachPoint((x, y) => {
        if (!hitVertex && world.set(x, y).applyMatrix3(matrix).distanceToSquared(click) <= maxSq) {
          hitVertex = true
        }
      })
      if (hitVertex) return true
    }
    const hitObj = this.selector?.findUI(new MyPointerEvent('down', event))
    if (!hitObj) return false
    for (let cur: Object2D | undefined = hitObj; cur && cur !== this.tree; cur = cur.parent) {
      if (this.selector.hasItem(cur)) return true
    }
    return false
  }

  /** 立即同步消费尚未派发的触控 pointermove，防止在 pointerup / pointercancel / cancelPointer 丢失最后一帧坐标 */
  flushPendingTouchMove = () => {
    this.orbitControler?.flushPendingTouchMove?.()
  }

  private abortSinglePointerAction(resetTool = true) {
    this.lastTap = undefined
    this.shiftKey = this.ctrlKey = this.altKey = false
    this.cancelResize()
    if (!this.downing) {
      // A wire or busbar remains live between pointer presses.
      if (resetTool && (pendingShape(this) || this.tool.activeTool?.pending) && this.tool.toolMap.has('operationGraph')) {
        this.tool.setActiveTool('operationGraph')
      }
      return
    }
    const wasDragging = this.dragging
    this.pointer = undefined
    this.downing = false
    // 先清交互标志再执行还原与渲染，确保中断取消时以 interactive=false 恢复完整平行通道与跳弧
    this.dragging = false
    this.vertexEditor.cancel()
    this.selector.cancelDrag()
    this.orbitControler?.pointerup?.()
    if (wasDragging && this.lastParallelLanes?.degraded) {
      this.render()
    }
    if (resetTool && this.tool.toolMap.has('operationGraph') && this.tool.getActiveToolName() !== 'operationGraph') {
      this.tool.setActiveTool('operationGraph')
    }
  }

  cancelPointer = () => {
    if (this.orbitControler?.resetGesture) {
      this.orbitControler.resetGesture(true)
    } else {
      this.abortSinglePointerAction(true)
    }
  }

  onPointercancel = (event: PointerEvent) => {
    this.orbitControler?.handlePointerCancel?.(event)
  }

  onLostPointerCapture = (event: PointerEvent) => {
    this.orbitControler?.handleLostPointerCapture?.(event)
  }

  private classifyEditorPointerDown(event: PointerEvent): 'pan' | 'passthrough' | 'ignore' {
    if (event.pointerType !== 'touch' && (this.downing || this.resizing)) return 'ignore'
    if (this.selector.editing) this.selector.closeInnerEditor()
    const corner = this.selectionLayer.hit(event)
    if (corner) {
      this.lastTap = undefined
      const point = this.tree.getWorldByClient(event.clientX, event.clientY)
      const stop = this.beginStop()
      this.resizing = {
        pointer: event.pointerId,
        gesture: new ResizeGesture(corner.shape, corner.index, point),
        stop
      }
      this.cursor.setCursor(corner.cursor)
      return 'passthrough'
    }
    if (event.pointerType === 'touch' && this.tool.getActiveToolName() === 'operationGraph' && !this.isTouchOnSelectedTarget(event)) {
      return 'pan'
    }
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
    this.downing = true
    this.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', event))
    return 'passthrough'
  }

  private handleEditorHoverMove(event: PointerEvent) {
    if (this.resizing) {
      this.resizeAt(event)
      return
    }
    this.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', event))
    if (!this.downing) {
      const corner = this.selectionLayer.hit(event)
      if (corner) this.cursor.setCursor(corner.cursor)
      else if (this.cursor.getCursor()?.endsWith('-resize')) {
        this.cursor.setCursor(this.selector.hoverTarget ? 'move' : 'auto')
      }
    }
  }

  private handleEditorPassthroughMove(event: PointerEvent) {
    if (this.resizing) {
      this.resizeAt(event)
      return
    }
    if (this.pointer && this.pointer.id !== event.pointerId) return
    if (event.pointerType !== 'touch') {
      this.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', event))
    }
    if (this.downing) {
      if (!this.dragging) {
        const dist = this.pointer ? Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) : 0
        const isTouch = event.pointerType === 'touch'
        if (isTouch ? dist <= EditorView.TOUCH_DRAG_THRESHOLD_PX : dist < EditorView.DESKTOP_DRAG_THRESHOLD_PX) {
          return
        }
        this.lastTap = undefined
        this.dragging = true
        this.dispatchEvent(MyDragEvent.START, new MyDragEvent('start', event))
      } else {
        this.dispatchEvent(MyDragEvent.DRAG, new MyDragEvent('drag', event))
      }
    }
  }

  private handleEditorPassthroughUp(event: PointerEvent) {
    if (this.resizing) {
      if (this.resizing.pointer !== event.pointerId) return
      const { gesture, stop } = this.resizing
      this.resizeAt(event)
      this.resizing = undefined
      if (stop !== undefined) {
        if (!this.squashStop(stop, '调整尺寸', [gesture.shape.uuid])) {
          this.renderContent(false)
        }
      } else {
        this.renderContent(false)
      }
      return
    }
    if (!this.downing || this.pointer?.id !== event.pointerId) return
    this.pointer = undefined
    this.downing = false
    this.dispatchEvent(MyPointerEvent.UP, new MyPointerEvent('up', event))
    if (this.dragging) {
      this.dragging = false
      this.dispatchEvent(MyDragEvent.END, new MyDragEvent('end', event))
    } else {
      this.vertexEditor.cancel()
      const hitInside =
        event.pointerType === 'touch'
          ? !event.target || (this.domElement?.contains?.(event.target as Node) ?? true)
          : Boolean(event.target && this.domElement.contains(event.target as Node))
      if (hitInside) this.onTap(event)
    }
  }

  onPointerdown = (event: PointerEvent) => {
    this.orbitControler?.handlePointerDown?.(event)
  }

  onPointermove = (event: PointerEvent) => {
    this.orbitControler?.handlePointerMove?.(event)
  }

  onPointerup = (event: PointerEvent) => {
    this.orbitControler?.handlePointerUp?.(event)
  }
  onTap = (event: PointerEvent) => {
    // Each drawing click is a vertex. Only nearby clicks in selection mode
    // can open a text editor, and no delayed tap may leak into a new tool.
    const previous = this.lastTap
    const { clientX: x, clientY: y, timeStamp: at } = event
    const selecting = this.tool.getActiveToolName() === 'operationGraph' && !event.ctrlKey && !event.metaKey && !event.shiftKey
    const doubleTapRadius = event.pointerType === 'touch' ? 16 : 5
    this.lastTap = undefined
    if (selecting && previous && at - previous.at < 350 && Math.hypot(x - previous.x, y - previous.y) <= doubleTapRadius) {
      this.dispatchEvent(MyPointerEvent.DOUBLE_TAP, new MyPointerEvent('double_tap', event))
      return
    }
    if (selecting) this.lastTap = { x, y, at }
    this.dispatchEvent(MyPointerEvent.TAP, new MyPointerEvent('tap', event))
  }

  /** 右键事件 */
  onContextMenu = (event: MouseEvent) => {
    if (this.suspended) return
    event.preventDefault()
    this.dispatchEvent(MyPointerEvent.MENU, new MyPointerEvent('menu', event))
  }

  onKeyDown = (event: KeyboardEvent) => {
    if (!this.acceptsKey(event)) return
    if (this.resizing || this.downing) {
      if (event.key === 'Escape') {
        this.clearAiPreviewOverlay(true)
        this.cancelPointer()
      }
      event.preventDefault()
      return
    }
    if (event.key === 'Escape' && !this.selector.editing) {
      this.clearAiPreviewOverlay(true)
      const tool = this.tool.activeTool
      const pending = tool && (('wire' in tool && tool.wire) || ('busbar' in tool && tool.busbar))
      if (!pending) {
        if (tool?.type === 'operationGraph') this.selector.cancel()
        else this.finishTool()
        this.onDomPointerLeave()
        this.sky?.render?.()
        event.preventDefault()
        return
      }
    }
    const { shiftKey, altKey, ctrlKey, metaKey } = event
    this.ctrlKey = ctrlKey || metaKey
    this.shiftKey = shiftKey
    this.altKey = altKey
    this.dispatchEvent(KeyEvent.DOWN, new KeyEvent('down', event))
    if (!event.repeat) {
      this.dispatchEvent(KeyEvent.HOLD, new KeyEvent('hold', event))
    }
  }
  onKeyUp = (event: KeyboardEvent) => {
    if (!this.acceptsKey(event)) return
    const { shiftKey, altKey, ctrlKey, metaKey } = event
    this.ctrlKey = ctrlKey || metaKey
    this.shiftKey = shiftKey
    this.altKey = altKey
    this.dispatchEvent(KeyEvent.UP, new KeyEvent('up', event))
  }


  private draggedSymbol?: { url: string; name: string } | { customSymbol: CustomSymbolDef }

  beginSymbolDrag(item: { url: string, name: string }) {
    this.finishTool()
    this.draggedSymbol = item
    this.domElement.addEventListener('dragenter', this.dragenter)
    this.domElement.addEventListener('dragover', this.dragover)
    this.domElement.addEventListener('drop', this.drop)
  }

  beginCustomSymbolDrag(def: CustomSymbolDef) {
    this.finishTool()
    this.draggedSymbol = { customSymbol: def }
    this.domElement.addEventListener('dragenter', this.dragenter)
    this.domElement.addEventListener('dragover', this.dragover)
    this.domElement.addEventListener('drop', this.drop)
  }

  placeCustomSymbol(def: CustomSymbolDef, worldCenter?: [number, number]) {
    if (this.suspended || !hasRoom(this)) return null
    try {
      const draft = instantiateCustomSymbol(def)
      const cx = worldCenter ? worldCenter[0] : this.camera.position.x
      const cy = worldCenter ? worldCenter[1] : this.camera.position.y
      draft.position.set(
        getClosestTimesVal(cx - draft.size.x / 2, globalConfig.moveSize),
        getClosestTimesVal(cy - draft.size.y / 2, globalConfig.moveSize)
      )
      const rec = canonicalizeDraftObject(draft)
      draft.destroy()
      const committed = insertRecordsCommand(this, [rec], { label: '添加' })
      if (!committed) return null
      const live = this.getLiveNode(rec.uuid) ?? null
      if (live) this.selector.select(live)
      return live
    } catch {
      this.reportError('无法放置自定义图元，请重试')
      return null
    }
  }

  endSymbolDrag() {
    if (!this.draggedSymbol) return
    this.draggedSymbol = undefined
    this.domElement.removeEventListener('dragenter', this.dragenter)
    this.domElement.removeEventListener('dragover', this.dragover)
    this.domElement.removeEventListener('drop', this.drop)
  }

  dragenter = (event: DragEvent) => {
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  dragover = (event: DragEvent) => {
    event.preventDefault()
    this.dragenter(event)
  }
  drop = async (event: DragEvent) => {
    event.preventDefault()
    const item = this.draggedSymbol
    this.endSymbolDrag()
    if (this.suspended || !item) return
    if ('customSymbol' in item) {
      if (event.dataTransfer?.getData('customSymbolId') !== item.customSymbol.id) return
      const coord = this.tree.getWorldByClient(event.clientX, event.clientY)
      this.placeCustomSymbol(item.customSymbol, [coord.x, coord.y])
      return
    }
    if (event.dataTransfer?.getData('img') !== item.url ||
      event.dataTransfer?.getData('name') !== item.name) return
    const generation = this.generation
    const coord = this.tree.getWorldByClient(event.clientX, event.clientY)
    try {
      // Never fetch a URL supplied only by the OS or another browser tab.
      const draft = await createSymbol(item.url, item.name)
      if (generation !== this.generation || this.suspended || !hasRoom(this)) {
        draft.destroy()
        return
      }
      draft.position.set(
        getClosestTimesVal(coord.x - draft.size.x / 2, globalConfig.moveSize),
        getClosestTimesVal(coord.y - draft.size.y / 2, globalConfig.moveSize)
      )
      const rec = canonicalizeDraftObject(draft)
      this.stagePreparedNode(draft)
      const committed = insertRecordsCommand(this, [rec], { label: '添加' })
      if (!committed) draft.destroy()
      const live = committed ? this.getLiveNode(rec.uuid) : undefined
      if (live) this.selector.select(live)
    } catch {
      if (generation === this.generation) this.reportError('无法加载图元，请重新拖入')
    }
  }

  private finishInput() {
    if (this.downing || this.resizing || this.orbitControler?.hasActivePointers) {
      this.cancelPointer()
    }
    this.lastTap = undefined
    if (this.selector?.editing) this.selector.closeInnerEditor()
  }

  finishTool() {
    this.finishInput()
    if (this.tool?.toolMap?.has('operationGraph') && this.tool.getActiveToolName?.() !== 'operationGraph') {
      this.tool.setActiveTool('operationGraph')
    }
  }

  setSuspended(value: boolean) {
    if (this.suspended === value) return
    this.suspended = value
    if (!value) {
      this.sky?.render?.()
      return
    }
    if (this.selector?.hoverTarget) {
      const prev = this.selector.hoverTarget
      this.selector.hoverTarget = null
      this.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverLeave', { target: prev }))
    }
    this.locateHighlight?.clear()
    this.overlayLayer?.clearAll()
    this.sky?.render?.()
    this.finishTool()
    this.endSymbolDrag()
    this.generation++
    this.downing = this.dragging = false
    this.shiftKey = this.ctrlKey = this.altKey = false
    this.orbitControler.pointerup()
  }

  private acceptsKey(event: KeyboardEvent) {
    if (this.suspended || occupiedKey(event)) return false
    return !(event.target instanceof HTMLElement && event.target.closest('[role="dialog"]'))
  }

  private snapshotActiveTreeChildren(): IObject[] {
    return captureActiveTreeChildren(this)
  }

  private ensurePageSlots(): EditorPageSlot[] {
    if (this.projectRevision === undefined) this.projectRevision = 0
    if (this.inactivePagesBytes === undefined) this.inactivePagesBytes = 0
    if (this.inactiveObjectCount === undefined) this.inactiveObjectCount = 0
    if (!Array.isArray(this.pages) || this.pages.length === 0) {
      const children = this.snapshotActiveTreeChildren()
      const slot: EditorPageSlot = {
        id: DEFAULT_MAIN_PAGE_ID,
        name: DEFAULT_MAIN_PAGE_NAME,
        children,
        ...buildPageSlotCache(DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, children)
      }
      this.pages = [slot]
      this.activePageId = DEFAULT_MAIN_PAGE_ID
      this.inactivePagesBytes = 0
      this.inactiveObjectCount = 0
    } else if (!this.activePageId || !this.pages.some(slot => slot.id === this.activePageId)) {
      this.activePageId = this.pages[0].id
      this.recomputeInactiveTotals()
    }
    return this.pages
  }

  private recomputeInactiveTotals() {
    const slots = Array.isArray(this.pages) ? this.pages : []
    let bytes = 0
    let count = 0
    for (const slot of slots) {
      if (slot.id === this.activePageId) continue
      bytes += slot.cachedBytes
      count += slot.cachedObjectCount
    }
    this.inactivePagesBytes = bytes
    this.inactiveObjectCount = count
  }

  private shouldSerializeMultiPage(): boolean {
    const slots = this.ensurePageSlots()
    if (slots.length > 1) return true
    const only = slots[0]
    return Boolean(only && (only.id !== DEFAULT_MAIN_PAGE_ID || only.name !== DEFAULT_MAIN_PAGE_NAME))
  }

  isMultiPageMode(): boolean {
    return this.shouldSerializeMultiPage()
  }

  getInactivePagesBytes(): number {
    this.ensureDocRuntime()
    this.ensurePageSlots()
    return this.inactivePagesBytes ?? 0
  }

  getInactiveObjectCount(): number {
    this.ensureDocRuntime()
    this.ensurePageSlots()
    return this.inactiveObjectCount ?? 0
  }

  bumpProjectRevision() {
    this.projectRevision = (this.projectRevision ?? 0) + 1
  }

  assertInactivePagesBindings(nextProject: Project) {
    const slots = this.ensurePageSlots()
    for (const slot of slots) {
      if (slot.id === this.activePageId) continue
      assertBindings(slot.children, nextProject, slot.name)
    }
  }

  /** 直接从 DocStore 读取当前激活页纯数据快照（零全页 toJSON 重扫） */
  getActivePageSnapshot(): { schemaVersion: 2; project: Project; children: IObject[] } {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const doc = this._docStore!.doc
    return {
      schemaVersion: SCHEMA_VERSION,
      project: doc.project,
      children: doc.children
    }
  }

  /**
   * 结合后台非激活页 O(1) 缓存字节与缓存 JSON 校验 16MB 文件上限并输出完整工程 JSON 字符串。
   */
  serializeWithActiveSnapshot(activeSnapshot: { schemaVersion: 2; project: Project; children: IObject[] }): string {
    if (!this.shouldSerializeMultiPage()) {
      const json = JSON.stringify(activeSnapshot)
      assertFileSize(json)
      return json
    }
    const slots = this.ensurePageSlots()
    const activeId = this.activePageId
    const activeSlot = slots.find(slot => slot.id === activeId) ?? slots[0]
    const projectJson = JSON.stringify(activeSnapshot.project)
    const childrenJson = JSON.stringify(activeSnapshot.children)
    const activePageJson = `{"id":${JSON.stringify(activeSlot.id)},"name":${JSON.stringify(activeSlot.name)},"children":${childrenJson}}`
    const envelopeOverhead =
      `{"schemaVersion":${SCHEMA_VERSION},"project":,"children":,"pages":[],"activePageId":${JSON.stringify(activeId)}}`.length +
      Math.max(0, slots.length - 1)
    const activeUpperUtf8 = (projectJson.length + childrenJson.length + activePageJson.length + envelopeOverhead) * 3
    if (activeUpperUtf8 + (this.inactivePagesBytes ?? 0) > MAX_FILE_BYTES) {
      const exactActiveBytes =
        utf8ByteLength(projectJson) +
        utf8ByteLength(childrenJson) +
        utf8ByteLength(activePageJson) +
        envelopeOverhead
      if (exactActiveBytes + (this.inactivePagesBytes ?? 0) > MAX_FILE_BYTES) {
        const message = '工程文件超过 16 MB，请减少内嵌图片或图形数量'
        throw new ImportDiagnosticError(message, [{ code: 'FILE_TOO_LARGE', path: '$', message }], 'size')
      }
    }
    const pagesJson = slots
      .map(slot => (slot.id === activeSlot.id ? activePageJson : slot.cachedPageJson))
      .join(',')
    const fullJson = `{"schemaVersion":${SCHEMA_VERSION},"project":${projectJson},"children":${childrenJson},"pages":[${pagesJson}],"activePageId":${JSON.stringify(activeId)}}`
    assertFileSize(fullJson)
    return fullJson
  }

  /**
   * 专为 DataManager 打开与引用索引构建提供的轻量只读快照：
   * 仅提取 buildReferenceIndex / buildMultiPageReferenceIndex 所需的拓扑元数据，
   * 彻底跳过 247+ 图元的内嵌 SVG data URI、全量样式与顶点数组的序列化深拷贝。
   */
  getLightweightReferenceSnapshot(): {
    project: Project
    children: IObject[]
    pages: DrawingPage[]
    multiPage: boolean
  } {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const doc = this._docStore!.doc
    const project = doc.project ?? emptyProject()
    const activeLite = extractLightweightRefFromRaw(doc.children)
    if (!Array.isArray(doc.pages) || doc.pages.length === 0) {
      return {
        project,
        children: activeLite,
        pages: [{ id: DEFAULT_MAIN_PAGE_ID, name: DEFAULT_MAIN_PAGE_NAME, children: activeLite }],
        multiPage: false
      }
    }
    const activeId = getActivePageIdOf(doc)
    const pages: DrawingPage[] = doc.pages.map(p => ({
      id: p.id,
      name: p.name,
      children: p.id === activeId ? activeLite : extractLightweightRefFromRaw(p.children)
    }))
    return {
      project,
      children: activeLite,
      pages,
      multiPage: true
    }
  }

  getDocument(): Drawing {
    if (typeof this.ensureDocRuntime !== 'function') {
      const mockChildren = snapshotChildren(
        (this.tree?.children ?? []).filter((item: Object2D) => item !== this.pasteData)
      )
      return {
        schemaVersion: SCHEMA_VERSION,
        project: cloneDeep(this.project ?? emptyProject()),
        children: mockChildren
      }
    }
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const doc = this._docStore!.doc
    if (Array.isArray(doc.pages) && doc.pages.length > 0) {
      return clonePlainValue({
        schemaVersion: SCHEMA_VERSION,
        project: doc.project,
        children: doc.children,
        pages: doc.pages,
        activePageId: doc.activePageId
      })
    }
    return clonePlainValue({
      schemaVersion: SCHEMA_VERSION,
      project: doc.project,
      children: doc.children
    })
  }

  getPages(): DrawingPage[] {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    return resolveDrawingPages(this._docStore!.doc).map(page => ({
      id: page.id,
      name: page.name,
      children: cloneDeep(page.children)
    }))
  }

  getPageSummaries(): EditorPageSummary[] {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const store = this._docStore!
    return resolveDrawingPages(store.doc).map(page => ({
      id: page.id,
      name: page.name,
      objectCount: this.countPageObjectsFromIndex(store, page.id)
    }))
  }

  getActivePageId(): string {
    this.ensureDocRuntime()
    return getActivePageIdOf(this._docStore!.doc)
  }

  private allocatePageId(): string {
    const slots = this.ensurePageSlots()
    const existing = new Set(slots.map(slot => slot.id))
    let candidate = newId('page')
    while (existing.has(candidate)) {
      candidate = newId('page')
    }
    return candidate
  }

  private makeDefaultPageName(): string {
    const slots = this.ensurePageSlots()
    const usedNames = new Set(slots.map(slot => slot.name))
    let n = slots.length + 1
    while (usedNames.has(`页面 ${n}`)) n++
    return `页面 ${n}`
  }

  private makeDuplicatePageName(sourceName: string): string {
    const slots = this.ensurePageSlots()
    const usedNames = new Set(slots.map(slot => slot.name))
    const trimBase = (base: string, suffix: string) => {
      const maxBase = Math.max(1, MAX_PAGE_NAME_LENGTH - suffix.length)
      return base.slice(0, maxBase).trimEnd() + suffix
    }
    const first = trimBase(sourceName, ' 副本')
    if (!usedNames.has(first)) return first
    let index = 2
    while (true) {
      const candidate = trimBase(sourceName, ` 副本 ${index}`)
      if (!usedNames.has(candidate)) return candidate
      index++
    }
  }

  private dispatchPageMutationEvents() {
    this.dispatchEvent(EditorEvent.PAGE_CHANGE, new EditorEvent('page'))
    this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
    this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('page'))
  }

  /**
   * 7 步安全切页：
   * 1) 结束在途输入（先提交正在编辑文本防丢字，再取消指针/工具/拖拽图元/定位高亮并推进 generation）；
   * 2) 采集当前页 A 快照 + 相机 + 历史槽；
   * 3) 离屏预构建目标页 B（prepareChildren 失败即中止，页 A 0 损）；
   * 4) 清理选区/悬停并销毁旧 tree.children 挂载新页节点（保留 pasteData 支持跨页复制粘贴）；
   * 5) 恢复页 B 记忆相机（首次进入有图元调 showAll()，空页归零 zoom = 1）；
   * 6) 恢复或重锚定页 B 历史栈；
   * 7) 派发页面变化与视图刷新事件。
   */
  switchPage(nextPageId: string): boolean {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const initialSlots = this.ensurePageSlots()
    if (!initialSlots.some(slot => slot.id === nextPageId)) {
      const message = `页面「${nextPageId}」不存在`
      throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'activePageId', message }], 'schema')
    }
    if (nextPageId === this.activePageId) return true

    // 1) 结束在途输入（先提交内联文本编辑防丢字并结算停靠点，再中断指针手势与绘制工具）
    this.settlePendingInteraction(false)
    this.locateHighlight?.clear()
    this.overlayLayer?.clearAll()
    this.generation = (this.generation ?? 0) + 1

    // 结算事务可能通过 syncPageSlotsFromStore 替换了 this.pages，必须重新读取最新页槽引用
    const freshSlots = this.ensurePageSlots()
    const targetSlot = freshSlots.find(slot => slot.id === nextPageId)
    if (!targetSlot) {
      const message = `页面「${nextPageId}」不存在`
      throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'activePageId', message }], 'schema')
    }

    // 2) 采集当前页 A 相机与历史槽（在步骤 3 成功前暂不落盘，确保失败时页 A 0 损）
    const currentSlot = freshSlots.find(slot => slot.id === this.activePageId) ?? freshSlots[0]
    const pageAChildren = this._docStore!.doc.children
    const pageACamera: PageCameraState | undefined = this.camera
      ? {
          x: this.camera.position.x,
          y: this.camera.position.y,
          zoom: this.camera.zoom,
          fitToWindow: Boolean(this.fitToWindow)
        }
      : currentSlot.camera
    const pageAHistory = this.history?.exportSlot(this.projectRevision ?? 0)

    // 3) 离屏预构建目标页 B（失败则直接抛错中止，当前页 A 0 损）
    const prepared = this.prepareChildren(targetSlot.children)

    currentSlot.children = pageAChildren
    currentSlot.camera = pageACamera
    currentSlot.historySlot = pageAHistory
    Object.assign(currentSlot, buildPageSlotCache(currentSlot.id, currentSlot.name, pageAChildren))

    // 4) 清理选区/悬停并经 SceneSync 挂载新页节点，再同步 DocStore 活动页指针
    this.vertexEditor?.cancel?.()
    this.selector?.cancel?.()
    if (this.selector) this.selector.hoverTarget = null
    this.locateHighlight?.clear()
    this._sceneSync!.mountPage(targetSlot.id, targetSlot.children, prepared)
    const prevCtx = this._txContext
    this._txContext = { interactive: false, suppressUiEvents: true }
    try {
      this._docStore!.transact('切换页面', tx => tx.setActivePage(targetSlot.id))
    } finally {
      this._txContext = prevCtx
    }
    this.activePageId = targetSlot.id
    this.recomputeInactiveTotals()

    // 5) 恢复页 B 记忆相机（首次进入有图元调 showAll()，空页归零 zoom = 1）
    if (this.camera) {
      if (targetSlot.camera) {
        this.fitToWindow = targetSlot.camera.fitToWindow
        this.camera.zoom = targetSlot.camera.zoom
        this.camera.position.set(targetSlot.camera.x, targetSlot.camera.y)
        this.orbitControler?.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
      } else if (prepared.length > 0 && this.keybord?.hotkeys) {
        this.keybord.hotkeys.showAll()
      } else {
        this.fitToWindow = false
        this.camera.zoom = 1
        this.camera.position.set(0, 0)
        this.orbitControler?.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
      }
    }

    // 6) 恢复或重锚定页 B 历史栈
    if (this.history) {
      this.history.restoreSlot(targetSlot.historySlot, this.projectRevision ?? 0)
    } else {
      this._docStore!.clearHistory()
    }

    // 7) 渲染并派发页面切换与状态刷新事件
    this.render?.()
    this.dispatchEvent(EditorEvent.PAGE_CHANGE, new EditorEvent('page'))
    this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
    return true
  }

  addPage(name?: string): DrawingPage {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    if (this.ensurePageSlots().length >= MAX_PAGES) {
      const message = `工程页面数量不能超过 ${MAX_PAGES} 页`
      throw new ImportDiagnosticError(message, [{ code: 'TOO_MANY_PAGES', path: 'pages', message }], 'schema')
    }
    let normalizedExplicit: string | undefined
    if (name !== undefined) {
      const normalized = normalizePageName(name)
      if (!normalized) {
        const message = `页面名称必填，最长 ${MAX_PAGE_NAME_LENGTH} 字且不能包含控制字符`
        throw new ImportDiagnosticError(message, [{ code: 'INVALID_PAGE_NAME', path: 'pages.name', message }], 'schema')
      }
      normalizedExplicit = normalized
    }
    this.settlePendingInteraction(false)
    this.ensurePageSlots()
    const pageName = normalizedExplicit ?? this.makeDefaultPageName()
    const newPageId = this.allocatePageId()
    const savedHistory = this._docStore!.exportHistory()
    this.transact(
      '新增页面',
      tx => tx.insertPage({ id: newPageId, name: pageName, children: [] }),
      { rethrow: true, suppressUiEvents: true }
    )
    this._docStore!.restoreHistory(savedHistory)
    this.switchPage(newPageId)
    this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('page'))
    return { id: newPageId, name: pageName, children: [] }
  }

  renamePage(pageId: string, name: string): DrawingPage {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    if (!this.ensurePageSlots().some(item => item.id === pageId)) {
      const message = `页面「${pageId}」不存在`
      throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
    }
    const validName = normalizePageName(name)
    if (!validName) {
      const message = `页面名称必填，最长 ${MAX_PAGE_NAME_LENGTH} 字且不能包含控制字符`
      throw new ImportDiagnosticError(message, [{ code: 'INVALID_PAGE_NAME', path: 'pages.name', message }], 'schema')
    }
    this.settlePendingInteraction(false)
    const freshSlot = this.ensurePageSlots().find(item => item.id === pageId)!
    if (freshSlot.name === validName) {
      return { id: freshSlot.id, name: freshSlot.name, children: cloneDeep(freshSlot.children) }
    }
    const savedHistory = this._docStore!.exportHistory()
    this.transact('重命名页面', tx => tx.updatePage(pageId, { name: validName }), {
      rethrow: true,
      suppressUiEvents: true
    })
    this._docStore!.restoreHistory(savedHistory)
    const updated = this.ensurePageSlots().find(item => item.id === pageId)!
    this.dispatchPageMutationEvents()
    return { id: updated.id, name: updated.name, children: cloneDeep(updated.children) }
  }

  duplicatePage(pageId: string): DrawingPage {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const initialSlots = this.ensurePageSlots()
    if (initialSlots.length >= MAX_PAGES) {
      const message = `工程页面数量不能超过 ${MAX_PAGES} 页`
      throw new ImportDiagnosticError(message, [{ code: 'TOO_MANY_PAGES', path: 'pages', message }], 'schema')
    }
    if (!initialSlots.some(slot => slot.id === pageId)) {
      const message = `页面「${pageId}」不存在`
      throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
    }
    this.settlePendingInteraction(false)
    const freshSlots = this.ensurePageSlots()
    const sourceIdx = freshSlots.findIndex(slot => slot.id === pageId)
    const sourceSlot = freshSlots[sourceIdx]
    const sourceChildren = sourceSlot.children
    assertObjectCount(sourceChildren, this._docStore!.index.byUuid.size)

    const existingUuids = new Set(this._docStore!.index.byUuid.keys())
    const newPageId = this.allocatePageId()
    const copyName = this.makeDuplicatePageName(sourceSlot.name)
    const cloned = clonePageWithFreshUuids(
      { id: sourceSlot.id, name: sourceSlot.name, children: sourceChildren },
      existingUuids,
      newPageId,
      copyName
    )
    const sourceCamera: PageCameraState | undefined =
      pageId === this.activePageId && this.camera
        ? {
            x: this.camera.position.x,
            y: this.camera.position.y,
            zoom: this.camera.zoom,
            fitToWindow: Boolean(this.fitToWindow)
          }
        : sourceSlot.camera
          ? { ...sourceSlot.camera }
          : undefined

    const savedHistory = this._docStore!.exportHistory()
    this.transact(
      '复制页面',
      tx => tx.insertPage({ id: cloned.id, name: cloned.name, children: cloned.children }, { index: sourceIdx + 1 }),
      { rethrow: true, suppressUiEvents: true }
    )
    this._docStore!.restoreHistory(savedHistory)
    const insertedSlot = this.ensurePageSlots().find(s => s.id === cloned.id)
    if (insertedSlot) insertedSlot.camera = sourceCamera
    this.switchPage(cloned.id)
    this.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('page'))
    return { id: cloned.id, name: cloned.name, children: cloneDeep(cloned.children) }
  }

  setHomePage(pageId: string): void {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const initialIdx = this.ensurePageSlots().findIndex(slot => slot.id === pageId)
    if (initialIdx < 0) {
      const message = `页面「${pageId}」不存在`
      throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
    }
    this.settlePendingInteraction(false)
    const freshIdx = this.ensurePageSlots().findIndex(slot => slot.id === pageId)
    if (freshIdx <= 0) return
    const savedHistory = this._docStore!.exportHistory()
    this.transact('设为主页', tx => tx.reorderPage(pageId, 0), {
      rethrow: true,
      suppressUiEvents: true
    })
    this._docStore!.restoreHistory(savedHistory)
    this.dispatchPageMutationEvents()
  }

  deletePage(pageId: string): void {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const initialSlots = this.ensurePageSlots()
    if (initialSlots.length <= 1) {
      const message = '工程至少需要保留 1 个页面，无法删除最后一页'
      throw new ImportDiagnosticError(message, [{ code: 'LAST_PAGE_PROTECTED', path: 'pages', message }], 'schema')
    }
    if (!initialSlots.some(slot => slot.id === pageId)) {
      const message = `页面「${pageId}」不存在`
      throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
    }
    this.settlePendingInteraction(false)
    const freshSlots = this.ensurePageSlots()
    const freshIdx = freshSlots.findIndex(slot => slot.id === pageId)
    if (pageId === this.activePageId) {
      const fallback = freshSlots[freshIdx > 0 ? freshIdx - 1 : 1]
      this.switchPage(fallback.id)
    }

    const savedHistory = this._docStore!.exportHistory()
    const strippedPages = new Set<string>()
    this.transact(
      '删除页面',
      tx => {
        tx.removePage(pageId)
        for (const [uuid, entry] of tx.index.byUuid.entries()) {
          const rawLink = entry.record.userData?.pageLink
          if (rawLink && typeof rawLink === 'object' && rawLink.targetPageId === pageId) {
            const nextUd = { ...entry.record.userData }
            delete nextUd.pageLink
            tx.update(uuid, { userData: nextUd })
            strippedPages.add(entry.pageId)
          }
        }
      },
      { rethrow: true, suppressUiEvents: true }
    )
    for (const slot of this.ensurePageSlots()) {
      if (strippedPages.has(slot.id)) slot.historySlot = undefined
    }
    if (strippedPages.has(this.activePageId)) {
      this.history?.reset()
    } else {
      this._docStore!.restoreHistory(savedHistory)
    }
    this.render?.()
    this.dispatchPageMutationEvents()
  }

  updateProject(next: Project, label = '修改工程信息') {
    this.ensureDocRuntime()
    this.adoptInitialUntrackedFixturesIfClean()
    const project = copyProject(next)
    if (isEqual(project, this._docStore!.doc.project)) return
    this.transact(
      label,
      tx =>
        tx.updateProject({
          ...project,
          ...(project.routing === undefined && tx.doc.project.routing !== undefined
            ? { routing: undefined }
            : {})
        }),
      { rethrow: true }
    )
  }

  private prepareChildren(children: IObject[]): Object2D[] {
    const prepared: Object2D[] = []
    try {
      for (const item of children) prepared.push(Creator.get(item.tag).one(item))
      // Compute geometry before touching the open document. Invalid nested data can throw here.
      const staging = new Group()
      staging.add(...prepared)
      syncWireConnections(staging)
      const ordered = [...staging.children]
      staging.clear()
      return ordered
    } catch (error) {
      for (const node of prepared) node.destroy()
      throw error
    }
  }

  private replaceChildren(children: Object2D[]) {
    this.locateHighlight?.clear()
    this.overlayLayer?.clearAll()
    this.ensureDocRuntime()
    const canonical = snapshotChildren(children)
    this._sceneSync!.mountPage(this.activePageId, canonical, children)
    this.renderTree(false)
  }

  exportJson(children: IObject[]) {
    const prepared = this.prepareChildren(children)
    const canonical = snapshotChildren(prepared)
    this.ensureDocRuntime()
    const activeId = getActivePageIdOf(this._docStore!.doc)
    const nextDoc = buildDrawingFromSlots(
      this.project ?? this._docStore!.doc.project,
      Array.isArray(this.pages) ? this.pages : [],
      activeId,
      canonical
    )
    this.settlePendingInteraction(true)
    this._activeStopDepth = 0
    this._docStore!.resetDoc(nextDoc)
    this._docValidator!.resetFromIndex(this._docStore!.doc, this._docStore!.index)
    this.locateHighlight?.clear()
    this.overlayLayer?.clearAll()
    this._sceneSync!.mountPage(activeId, canonical, prepared)
    this.syncPageSlotsFromStore()
    this.renderTree(false)
  }

  async openFile(file: File, signal: AbortSignal) {
    const generation = this.generation
    const stale = () => signal.aborted || generation !== this.generation || this.suspended
    let drawing: Drawing
    try { drawing = await readDrawingFile(file, signal) }
    catch (error) {
      if (stale()) return
      throw error
    }
    if (stale()) return
    const prepared = this.stageDocument(drawing)
    this.settlePendingInteraction(false)
    if (await this.documentSession.confirmDiscard() && !stale()) {
      this.applyDocument(prepared, drawing.project, drawing)
    } else {
      for (const node of prepared) node.destroy()
    }
  }

  importJson(data: unknown) {
    const drawing = normalizeDocument(data)
    this.applyDocument(this.stageDocument(drawing), drawing.project, drawing)
  }

  private stageDocument(drawing: Drawing) {
    const { project } = drawing
    const hasExplicitPages = Array.isArray(drawing.pages) && drawing.pages.length > 0
    if (!hasExplicitPages) {
      const prepared = this.prepareChildren(drawing.children)
      try {
        // Legacy files can grow during migration. Refuse before disturbing the
        // active drawing if the resulting v2 file could not be saved and reopened.
        assertFileSize(JSON.stringify({ schemaVersion: SCHEMA_VERSION, project, children: snapshotChildren(prepared) }))
        return prepared
      } catch (error) {
        for (const node of prepared) node.destroy()
        throw error
      }
    }

    const activePage = getActiveDrawingPage(drawing)
    const prepared = this.prepareChildren(activePage.children)
    try {
      const activeCanonical = snapshotChildren(prepared)
      const allPages = getAllDrawingPages(drawing)
      const canonicalPages: DrawingPage[] = allPages.map(page => {
        if (page.id === activePage.id) {
          return { id: page.id, name: page.name, children: activeCanonical }
        }
        const tempNodes = this.prepareChildren(page.children)
        try {
          return { id: page.id, name: page.name, children: snapshotChildren(tempNodes) }
        } finally {
          for (const node of tempNodes) node.destroy()
        }
      })
      const isDefaultSingle =
        canonicalPages.length === 1 &&
        canonicalPages[0].id === DEFAULT_MAIN_PAGE_ID &&
        canonicalPages[0].name === DEFAULT_MAIN_PAGE_NAME
      const candidate: Drawing = isDefaultSingle
        ? { schemaVersion: SCHEMA_VERSION, project, children: activeCanonical }
        : {
            schemaVersion: SCHEMA_VERSION,
            project,
            children: activeCanonical,
            pages: canonicalPages,
            activePageId: activePage.id
          }
      assertFileSize(JSON.stringify(candidate))
      ;(this.stagedPages ??= new WeakMap()).set(prepared, canonicalPages)
      return prepared
    } catch (error) {
      for (const node of prepared) node.destroy()
      throw error
    }
  }

  private applyDocument(prepared: Object2D[], project: Project, drawing?: Drawing) {
    this.settlePendingInteraction(true)
    this.locateHighlight?.clear()
    this.overlayLayer?.clearAll()
    this.generation++
    this.documentGeneration++
    if (this.tool.toolMap.has('operationGraph')) this.tool.setActiveTool('operationGraph')
    this.selector.cancel()
    this.selector.hoverTarget = null
    // Clipboard links belong to this project's entity and point IDs. Keep the
    // clipboard intact on validation errors, discard it on actual replacement.
    if (this.pasteData?.children.length) {
      const staleClipboard = [...this.pasteData.children]
      this.pasteData.clear()
      for (const node of staleClipboard) node.destroy()
      this.dispatchEvent(EditorEvent.PASTE_CHANGE, new EditorEvent('reset'))
    }
    this.project = project
    this.projectRevision = (this.projectRevision ?? 0) + 1

    const stagedCanonical = this.stagedPages?.get(prepared)
    this.stagedPages?.delete(prepared)
    const activeChildren = snapshotChildren(prepared)
    if (stagedCanonical && stagedCanonical.length > 0) {
      const resolvedActiveId =
        drawing?.activePageId && stagedCanonical.some(page => page.id === drawing.activePageId)
          ? drawing.activePageId
          : stagedCanonical[0].id
      this.pages = stagedCanonical.map(page => ({
        id: page.id,
        name: page.name,
        children: page.children,
        ...buildPageSlotCache(page.id, page.name, page.children)
      }))
      this.activePageId = resolvedActiveId
    } else if (drawing && Array.isArray(drawing.pages) && drawing.pages.length > 0) {
      const activePage = getActiveDrawingPage(drawing)
      this.pages = drawing.pages.map(page => {
        const children = page.id === activePage.id ? activeChildren : cloneDeep(page.children)
        return {
          id: page.id,
          name: page.name,
          children,
          ...buildPageSlotCache(page.id, page.name, children)
        }
      })
      this.activePageId = activePage.id
    } else {
      this.pages = [
        {
          id: DEFAULT_MAIN_PAGE_ID,
          name: DEFAULT_MAIN_PAGE_NAME,
          children: activeChildren,
          ...buildPageSlotCache(DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, activeChildren)
        }
      ]
      this.activePageId = DEFAULT_MAIN_PAGE_ID
    }
    this.recomputeInactiveTotals()

    this.ensureDocRuntime()
    const nextDoc = buildDrawingFromSlots(project, this.pages, this.activePageId, activeChildren)
    this.settlePendingInteraction(true)
    this._activeStopDepth = 0
    this._docStore!.resetDoc(nextDoc)
    this._docValidator!.resetFromIndex(this._docStore!.doc, this._docStore!.index)
    this._sceneSync!.mountPage(this.activePageId, activeChildren, prepared)
    this.syncPageSlotsFromStore()
    this.renderTree(false)

    this.documentSession?.markSaved()
    this.history.reset()
    if (this.keybord) {
      if (prepared.length) this.keybord.hotkeys.showAll()
      else {
        this.fitToWindow = false
        this.camera.zoom = 1
        this.camera.position.set(0, 0)
        this.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
      }
    }
    this.render()
    this.dispatchEvent(EditorEvent.PAGE_CHANGE, new EditorEvent('page'))
  }

  moveSelectionToEdge(edge: 'top' | 'bottom') {
    const selectedUuids = (this.selector?.list ?? []).map(item => item.uuid)
    moveSelectionToEdgeCommand(this, selectedUuids, edge)
  }

  findAll(query: string): Object2D[] {
    const value = query.trim().toLocaleLowerCase()
    if (!value) return []
    const found: Object2D[] = []
    this.tree.traverse(item => {
      if (item === this.tree) return
      let ancestor: Object2D | undefined = item
      while (ancestor && ancestor !== this.tree) {
        if (!ancestor.visible || ancestor.locked) return
        ancestor = ancestor.parent
      }
      const content = item instanceof Text ? item.getText() : ''
      if (item.name.toLocaleLowerCase().includes(value) || content.toLocaleLowerCase().includes(value)) found.push(item)
    })
    return found
  }

  highlightObject(target: Object2D, durationMs?: number) {
    this.locateHighlight?.highlight(target, durationMs)
  }

  /**
   * 清理已变为隐藏/锁定/禁选状态的选区、悬停预览、缩放手势与脉冲定位高亮，
   * 确保隐藏图元或其父级组合后 sky 覆盖层零幽灵残留。
   */
  pruneHiddenOverlays() {
    const editingUuid = getEditingTextUuid(this)
    if (this.selector?.hoverTarget && !isVisibleInTree(this.selector.hoverTarget, this.tree, editingUuid)) {
      this.selector.hoverTarget = null
    }
    const activeLocate = this.locateHighlight?.activeTarget
    if (activeLocate && (!activeLocate.parent || !isVisibleInTree(activeLocate, this.tree, editingUuid))) {
      this.locateHighlight.clear()
    }
    if (this.resizing && !isVisibleInTree(this.resizing.gesture.shape, this.tree, editingUuid)) {
      this.cancelResize()
    }
    const currentSelection = this.selector?.list ?? []
    if (currentSelection.length) {
      const visibleSelection = currentSelection.filter(item => {
        if (!isVisibleInTree(item, this.tree, editingUuid)) return false
        for (let cur: Object2D | undefined = item; cur && cur !== this.tree; cur = cur.parent) {
          if (cur.locked || !cur.hittable) return false
        }
        return true
      })
      if (visibleSelection.length !== currentSelection.length) {
        this.selector.select(...visibleSelection)
      }
    }
    this.sky?.render()
  }

  /**
   * 计算扣除 20px 标尺（桌面最小安全净距保底 20+28=48px；未显式传 base 且 <480px 窄屏收窄为 12px 基础留白、标尺侧 28px）
   * 与窄屏悬浮侧栏（<=990px 右栏 284px、<=820px 左栏 213px）遮挡后的四边非对称 FitView 内边距。
   */
  getViewportFitPadding(
    base?: number,
    overrides?: { leftOverlay?: number; rightOverlay?: number }
  ): Exclude<FitPadding, number> {
    const dom = this.domElement
    const stageRect =
      dom && typeof dom.getBoundingClientRect === 'function' ? dom.getBoundingClientRect() : null
    const stageWidth = Number(stageRect?.width) || 0
    const isDesktopMouseWindow =
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      (navigator.maxTouchPoints ?? 0) === 0 &&
      typeof window.matchMedia === 'function' &&
      !window.matchMedia('(pointer: coarse)').matches
    const isCompactMobile =
      base === undefined && stageWidth > 0 && stageWidth < 480 && !isDesktopMouseWindow

    const safeBase =
      base !== undefined ? (Number.isFinite(base) ? Math.max(0, base) : 48) : isCompactMobile ? 12 : 48
    const rulerThickness = 20
    const rulerMinClearance = isCompactMobile ? 8 : 28
    const rulerVisible = Boolean(this.ruler?.visible)

    let measuredLeft = 0
    let measuredRight = 0
    let measuredBottom = 0
    const workArea = dom && typeof dom.closest === 'function' ? dom.closest('.dx-work-area') : null
    if (workArea && stageRect && typeof getComputedStyle === 'function') {
      const leftSide = workArea.querySelector<HTMLElement>('.dx-library-side')
      if (leftSide && !leftSide.hidden) {
        const style = getComputedStyle(leftSide)
        if (style.display !== 'none' && style.position === 'absolute') {
          const rect = typeof leftSide.getBoundingClientRect === 'function' ? leftSide.getBoundingClientRect() : null
          measuredLeft = rect && rect.width > 0
            ? Math.max(0, rect.right - stageRect.left)
            : Math.max(0, leftSide.offsetWidth || 0)
        }
      }
      const rightSide = workArea.querySelector<HTMLElement>('.dx-property-side')
      if (rightSide && !rightSide.hidden) {
        const style = getComputedStyle(rightSide)
        if (style.display !== 'none' && style.position === 'absolute') {
          const rect = typeof rightSide.getBoundingClientRect === 'function' ? rightSide.getBoundingClientRect() : null
          measuredRight = rect && rect.width > 0
            ? Math.max(0, stageRect.right - rect.left)
            : Math.max(0, rightSide.offsetWidth || 0)
        }
      }
      const dock = workArea.querySelector<HTMLElement>('.dx-floating-dock')
      if (dock && !dock.hidden) {
        const style = getComputedStyle(dock)
        if (style.display !== 'none') {
          const rect = typeof dock.getBoundingClientRect === 'function' ? dock.getBoundingClientRect() : null
          if (rect && rect.height > 0) {
            measuredBottom = Math.max(0, stageRect.bottom - rect.top)
          }
        }
      }
      if (isCompactMobile) {
        const hud = workArea.querySelector<HTMLElement>('.dx-stage-hud')
        if (hud && !hud.hidden) {
          const hudStyle = getComputedStyle(hud)
          if (hudStyle.display !== 'none') {
            const hudRect = typeof hud.getBoundingClientRect === 'function' ? hud.getBoundingClientRect() : null
            if (hudRect && hudRect.height > 0) {
              measuredBottom = Math.max(measuredBottom, stageRect.bottom - hudRect.top)
            }
          }
        }
      }
    }

    const leftOverlay = Math.max(0, overrides?.leftOverlay ?? measuredLeft)
    const rightOverlay = Math.max(0, overrides?.rightOverlay ?? measuredRight)
    const minWithRuler = Math.max(safeBase, rulerThickness + rulerMinClearance)

    const top = rulerVisible ? minWithRuler : safeBase
    const left = leftOverlay > 0
      ? Math.max(rulerVisible ? rulerThickness : 0, leftOverlay) + safeBase
      : rulerVisible
        ? minWithRuler
        : safeBase
    const right = rightOverlay > 0 ? rightOverlay + safeBase : safeBase
    const bottom = measuredBottom > 0 ? Math.max(safeBase, measuredBottom + (isCompactMobile ? 8 : 16)) : safeBase

    return { top, right, bottom, left }
  }

  focusObject(
    target: Object2D,
    options?: {
      select?: boolean
      highlight?: boolean
      paddingOverrides?: { leftOverlay?: number; rightOverlay?: number }
    }
  ) {
    if (options?.select !== false) this.selector.select(target)
    this.fitToWindow = false
    const b = visibleBounds(target, this.tree, getEditingTextUuid(this))
    const fitTargets = b ? [{ bounds: b }] : [target]
    this.orbitControler.zoomGraph(fitTargets, this.getViewportFitPadding(48, options?.paddingOverrides), 1.6)
    this.render()
    if (options?.highlight !== false) this.locateHighlight?.highlight(target)
  }

  find(query: string) {
    const found = this.findAll(query)[0]
    if (!found) return false
    this.focusObject(found)
    return true
  }

  onWindowBlur = () => {
    if (this.downing || this.resizing || this.orbitControler?.hasActivePointers) {
      this.cancelPointer()
    }
    this.onDomPointerLeave()
  }

  private onDomPointerLeave = () => {
    if (this.dragging || this.selector?.dragging) return
    if (this.selector?.hoverTarget) {
      const prev = this.selector.hoverTarget
      this.selector.hoverTarget = null
      this.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverLeave', { target: prev }))
      this.sky?.render?.()
    }
  }

  listen() {
    /* 视口滚轮、双指捏合与指针手势监听统一挂载至 ViewportController */
    this.orbitControler.attach(this.domElement)
    this.addEventListener(EditorEvent.VIEW_CHANGE, () => {
      this.drawingPointer = undefined
      this.sky.render()
    })
    this.addEventListener(EditorEvent.OPENINNEREDIT, this.sky.render)
    this.addEventListener(EditorEvent.CLOSEINNEREDIT, this.sky.render)
    this.addEventListener(EditorEvent.SELECTION_CHANGE, () => this.sky?.render?.())
    this.addEventListener(EditorEvent.HOVER, () => this.sky?.render?.())
    this.addEventListener(EditorEvent.PAGE_CHANGE, () => this.sky?.render?.())
    this.domElement.addEventListener('contextmenu', this.onContextMenu)
    this.domElement.addEventListener('pointerleave', this.onDomPointerLeave)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onWindowBlur)

    this.addEventListener(MyPointerEvent.MOVE, (event) => {
      if (!this.guideline.visible) return
      const origin = event.origin as IPointerEvent
      this.drawingPointer = origin.target instanceof Node && this.domElement.contains(origin.target) ? origin : undefined
      if (!globalConfig.guidelineVisible) return
      const worldPoint = this.sky.getWorldByClient(origin.clientX, origin.clientY)
      const x = getClosestTimesVal(worldPoint.x, globalConfig.moveSize)
      const y = getClosestTimesVal(worldPoint.y, globalConfig.moveSize)
      const pagePoint = this.sky.getPageByWorld(x, y)
      let pageX = pagePoint.x, pageY = pagePoint.y
      if (pagePoint.x <= 20) pageX = 20
      if (pagePoint.x >= this.sky.viewPort.viewportWidth) pageX = this.sky.viewPort.viewportWidth
      if (pagePoint.y <= 20) pageY = 20
      if (pagePoint.y >= this.sky.viewPort.viewportHeight) pageY = this.sky.viewPort.viewportHeight
      this.guideline.coord.set(pageX, pageY)
      this.sky.render()
    })

    // Scene observers run first. Project into their new size once per resize.
    let previous = this.tree.viewPort
    this.resizeWorkspace = new ResizeObserver(() => {
      const next = this.tree.viewPort
      const dx = previous.viewportWidth - next.viewportWidth
      const dy = previous.viewportHeight - next.viewportHeight
      if (!next.viewportWidth || !next.viewportHeight || (!dx && !dy)) return
      previous = next
      if (this.fitToWindow && this.tree.children.length) {
        this.keybord.hotkeys.showAll()
      } else {
        if (this.tree.children.length) {
          this.camera.position.x += dx / 2
          this.camera.position.y += dy / 2
        }
        this.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('resize'))
      }
    })
    this.resizeWorkspace.observe(this.domElement)
    this.tree.watchFonts(() => {
      if (this.fitToWindow) this.keybord.hotkeys.showAll()
      this.sky.render()
    })

    this.orbitControler.addEventListener(OrbitEvent.CHANGE, (event) => {
      const isPanOrZoom = event.type === 'move' || event.type === 'wheel'
      if (isPanOrZoom) this.fitToWindow = false
      // A wheel pan changes the world point under a stationary pointer.
      // Reuse the active tool's move logic, without starting a drag or a tap.
      if (this.drawingPointer && this.guideline.visible && !this.suspended && !this.downing && !this.resizing) {
        this.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', this.drawingPointer))
      }
      this.renderLayers(isPanOrZoom)
    })

    const refreshThemeLayers = () => this.renderLayers()
    this.unsubscribeTheme = subscribeWorkbenchTheme(refreshThemeLayers)
    this.unsubscribeFollowTheme = subscribeCanvasFollowTheme(refreshThemeLayers)
  }

  destroy() {
    this.endSymbolDrag()
    this.generation++
    this.finishInput()
    this.resizeWorkspace?.disconnect()
    this.documentSession?.destroy()
    this.vertexEditor?.destroy()
    this.tool.activeTool?.inactive()
    this.tool.destroy()
    this.keybord.destroy()
    this.history.destroy()
    if (typeof this.orbitControler?.destroy === 'function') {
      this.orbitControler.destroy()
    } else {
      this.orbitControler?.removeAllListeners?.()
    }
    this.domElement.removeEventListener('contextmenu', this.onContextMenu)
    this.domElement.removeEventListener('pointerleave', this.onDomPointerLeave)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onWindowBlur)
    this.selector.destroy()
    this.pasteData?.destroy()
    this.selectionLayer?.destroy()
    this.locateHighlight?.destroy()
    this.overlayLayer?.destroy()
    this.unsubscribeTheme?.()
    this.unsubscribeTheme = undefined
    this.unsubscribeFollowTheme?.()
    this.unsubscribeFollowTheme = undefined
    this.detachTreeTheme?.()
    this.detachTreeTheme = undefined
    this.ground.destroy()
    this.tree.destroy()
    this.sky.destroy()
    this.guideline.destroy()
    this.ruler.destroy()
    delete (this.domElement as HTMLDivElement & { __dxEditor?: EditorView }).__dxEditor

    this.removeAllListeners()
  }


}
