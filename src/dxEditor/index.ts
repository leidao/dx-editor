import { getActivePageIdOf } from '#core/doc/indexBuilder'
import type { Commit, DocStore, StopId, Tx } from '#core/doc/store'
import isEqual from 'lodash/isEqual'
import {
  Camera,
  DEFAULT_MAX_LAYER_PIXELS,
  EventDispatcher,
  Group,
  Scene,
  ViewportController,
  type FitPadding,
  type IObject,
  type Object2D
} from '@dx/canvas'
import { chengjiangStation } from '@/monitor/chengjiang/drawing'
import {
  emptyProject,
  SCHEMA_VERSION,
  type Drawing,
  type DrawingPage,
  type Project
} from '@/monitor/model'
import { DEFAULT_MAIN_PAGE_ID } from '@/monitor/pages'
import { installSceneThemeAdapter, resolveCanvasThemeProfile } from './canvasThemeAdapter'
import type { IncrementalDocValidator } from './commands/docValidation'
import { moveSelectionToEdgeCommand } from './commands/editorCommands'
import globalConfig from './config'
import CursorManger from './cursor/cursorManager'
import type { CustomSymbolDef } from './customSymbol/schema'
import {
  adoptInitialUntrackedFixtures,
  beginEditorStop,
  endEditorHistoryGroup,
  ensureEditorDocRuntime,
  rollbackEditorStop,
  runEditorHistoryBatch,
  runEditorTransact,
  settleEditorPendingInteraction,
  squashEditorStop
} from './docRuntimeController'
import {
  applyEditorDocument,
  exportEditorJson,
  getEditorDocument,
  getEditorLightweightReferenceSnapshot,
  importEditorJson,
  openEditorFile,
  replaceEditorChildren,
  serializeEditorWithActiveSnapshot,
  stageEditorDocument,
  updateEditorProject
} from './documentIo'
import DocumentSession from './documentSession'
import { attachEditorListeners, setEditorSuspended } from './editorListeners'
import {
  DESKTOP_DRAG_THRESHOLD_PX,
  TOUCH_DRAG_THRESHOLD_PX,
  type DraggedSymbolPayload,
  type EditorPageSlot,
  type EditorPageSummary,
  type EditorResizeState,
  type EditorRuntimeHost,
  type EditorTransactOptions,
  type EditorTxContext,
  type EditorViewOption,
  type PageCameraState,
  type ViewportPaddingOverrides
} from './editorTypes'
import { EditorEvent, MyPointerEvent } from './event'
import HistoryManager from './history/historyManager'
import {
  abortEditorSinglePointerAction,
  classifyEditorPointerDown,
  handleEditorHoverMove,
  handleEditorKeyDown,
  handleEditorKeyUp,
  handleEditorPassthroughMove,
  handleEditorPassthroughUp,
  handleEditorTap
} from './interactionController'
import KeyboardManager from './keyboard/KeyboardManager'
import LineVertexEditor from './lineVertexEditor'
import { Grid, Guideline, Ruler } from './objects'
import {
  addEditorPage,
  assertInactivePagesBindings,
  deleteEditorPage,
  duplicateEditorPage,
  ensureEditorPageSlots,
  getEditorPages,
  getEditorPageSummaries,
  renameEditorPage,
  setEditorHomePage,
  shouldSerializeMultiPage,
  switchEditorPage
} from './pageController'
import { prepareEditorChildren } from './pageSlotUtils'
import type { PartialRoutingConfig } from '#core/topology/parallelLanes'
import type { SceneSync } from './sceneSync'
import Selector from './selector'
import {
  AnchorAndAiOverlayLayer,
  type AiPreviewOverlayBox,
  type AnchorTetherSnapshot
} from './selector/anchorAndAiOverlayLayer'
import { LocateHighlightLayer } from './selector/locateHighlightLayer'
import { SelectionLayer } from './selector/selectionLayer'
import { EditorSmartSnapController } from './selector/smartSnapController'
import ToolManager from './tools/toolManager'
import {
  beginEditorCustomSymbolDrag,
  beginEditorSymbolDrag,
  computeEditorViewportFitPadding,
  endEditorSymbolDrag,
  findAllEditorObjects,
  focusEditorObject,
  handleEditorDrop,
  placeEditorCustomSymbol,
  pruneEditorHiddenOverlays
} from './viewportAndDrop'
import {
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  syncWireJumpArcs,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type RoutingConfig
} from '@/shared/wireRouting'

export type { EditorPageSlot, EditorPageSummary, PageCameraState }

function isMobileCoarseViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    return true
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768
}

export class EditorView extends EventDispatcher implements EditorRuntimeHost {
  suspended = false
  fitToWindow = false
  pages: EditorPageSlot[] = []
  activePageId: string = DEFAULT_MAIN_PAGE_ID
  projectRevision = 0
  inactivePagesBytes = 0
  inactiveObjectCount = 0
  stagedPages = new WeakMap<Object2D[], DrawingPage[]>()
  resizeWorkspace?: ResizeObserver
  generation = 0
  documentGeneration = 0
  reportError: (message: string) => void = console.warn
  domElement!: HTMLDivElement
  camera!: Camera
  ground!: Scene
  tree!: Scene
  renderTreeRaw?: () => void
  detachTreeTheme?: () => void
  unsubscribeTheme?: () => void
  unsubscribeFollowTheme?: () => void
  sky!: Scene
  orbitControler!: ViewportController
  guideline = new Guideline({
    visible: false,
    style: { lineWidth: 1, strokeStyle: globalConfig.guidelineColor, lineDash: [5, 5] }
  })
  grid = new Grid()
  ruler!: Ruler
  selector = new Selector(this)
  selectionLayer = new SelectionLayer(this)
  locateHighlight = new LocateHighlightLayer(this)
  overlayLayer = new AnchorAndAiOverlayLayer(this)
  smartSnap: EditorSmartSnapController = new EditorSmartSnapController(this)
  resizing?: EditorResizeState
  _docStore?: DocStore
  _sceneSync?: SceneSync
  _docValidator?: IncrementalDocValidator
  _txContext: EditorTxContext = { interactive: false, suppressUiEvents: false }
  _activeStopDepth = 0
  _activeHistoryGroup?: { group: symbol; key: string; stop: StopId }
  _inHistoryBatch = false
  _batchWireVisualsDirty = false
  downing = false
  dragging = false
  shiftKey = false
  ctrlKey = false
  altKey = false
  pointer?: { id: number; x: number; y: number }
  drawingPointer?: MouseEvent
  lastTap?: { x: number; y: number; at: number }
  draggedSymbol?: DraggedSymbolPayload
  tool = new ToolManager(this)
  keyboard = new KeyboardManager(this)
  project: Project = emptyProject()
  history = new HistoryManager(this)
  documentSession!: DocumentSession
  vertexEditor!: LineVertexEditor
  cursor = new CursorManger(this)
  pastetype = ''
  pasteData = new Group({ name: '粘贴组', hitBounds: false, style: { globalAlpha: 0.3 } })
  lastParallelLanes?: ParallelLaneResult

  constructor(option: EditorViewOption) {
    super()
    if (!option.container) return
    this.domElement = option.container
    ;(this.domElement as HTMLDivElement & { __dxEditor?: EditorView }).__dxEditor = this
    if (this.domElement.style) this.domElement.style.touchAction = 'none'
    if (option.reportError) this.reportError = option.reportError
    this.camera = new Camera()
    this.ground = new Scene({
      container: this.domElement,
      camera: this.camera,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      maxDpr: () => (isMobileCoarseViewport() ? 1.5 : Infinity)
    })
    this.tree = new Scene({
      container: this.domElement,
      camera: this.camera,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      beforeRender: () => { this.syncWireVisuals() }
    })
    this.renderTreeRaw = this.tree.scheduleRender
    this.detachTreeTheme = installSceneThemeAdapter(this.tree, () =>
      resolveCanvasThemeProfile(this.project?.background)
    )
    this.sky = new Scene({
      container: this.domElement,
      camera: this.camera,
      maxPixels: DEFAULT_MAX_LAYER_PIXELS,
      maxDpr: () => (isMobileCoarseViewport() ? 2.0 : Infinity)
    })
    this.orbitControler = new ViewportController(this.tree, {
      minZoom: 0.04,
      maxZoom: 50,
      wheelMode: 'pan-unless-ctrl',
      desktopDragThreshold: DESKTOP_DRAG_THRESHOLD_PX,
      touchDragThreshold: TOUCH_DRAG_THRESHOLD_PX,
      windowPointerTracking: true,
      hooks: {
        enabled: () => !this.suspended,
        onBeforeWheel: event => {
          if (this.resizing || this.downing) return false
          if (this.guideline.visible) this.drawingPointer = event
        },
        classifyPointerDown: event => classifyEditorPointerDown(this, event),
        onAbortSinglePointer: () => abortEditorSinglePointerAction(this, true),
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
        onHoverMove: event => handleEditorHoverMove(this, event),
        onTap: (event, downEvent) => {
          this.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', downEvent))
          this.dispatchEvent(MyPointerEvent.UP, new MyPointerEvent('up', event))
          this.vertexEditor.cancel()
          if (!event.target || (this.domElement?.contains?.(event.target as Node) ?? true)) {
            this.onTap(event)
          }
        },
        onPassthroughMove: event => handleEditorPassthroughMove(this, event),
        onPassthroughUp: event => handleEditorPassthroughUp(this, event)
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
      active &&
        (('wire' in active && (active as { wire?: unknown }).wire) ||
          ('busbar' in active && (active as { busbar?: unknown }).busbar))
    )
    return Boolean(
      this.resizing || this.dragging || this.selector?.dragging || this.vertexEditor?.capturing || drawingPreview
    )
  }

  getRoutingConfig(): RoutingConfig {
    return resolveRoutingConfig(this.project?.routing, DEFAULT_ROUTING_CONFIG)
  }
  getRoutingOptions(interactive = this.isInteractiveTransform()): ParallelLaneOptions {
    return { ...this.getRoutingConfig(), interactive }
  }
  setRoutingConfig(patch: PartialRoutingConfig): void {
    const current = this.getRoutingConfig()
    const next = resolveRoutingConfig(patch, current)
    if (isEqual(current, next) && (this.project?.routing === undefined || isEqual(this.project.routing, next))) return
    this.updateProject({ ...(this.project ?? emptyProject()), routing: next }, '修改连线通道配置')
    this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  }

  getDocStoreIfInitialized(): DocStore | undefined { return this._docStore }
  get docStore(): DocStore { this.ensureDocRuntime(); return this._docStore! }
  get sceneSync(): SceneSync { this.ensureDocRuntime(); return this._sceneSync! }
  ensureDocRuntime(): void { ensureEditorDocRuntime(this) }
  getLiveNode(uuid: string): Object2D | undefined {
    this.ensureDocRuntime()
    adoptInitialUntrackedFixtures(this)
    return this._sceneSync!.getNode(uuid)
  }
  stagePreparedNode(node: Object2D): void { this.ensureDocRuntime(); this._sceneSync!.stagePreparedNode(node) }
  clearStagedPreparedNodes(): void { this._sceneSync?.clearStagedPreparedNodes() }
  getStagedPreparedCount(): number { return this._sceneSync?.getStagedPreparedCount() ?? 0 }

  endHistoryGroup(group?: symbol): void { endEditorHistoryGroup(this, group) }
  settlePendingInteraction(cancelText = false): void { settleEditorPendingInteraction(this, cancelText) }
  transact(label: string, fn: (tx: Tx) => void, options?: EditorTransactOptions): Commit | null {
    return runEditorTransact(this, label, fn, options)
  }
  beginStop(): StopId { return beginEditorStop(this) }
  squashStop(stop: StopId, label: string, focusUuids?: readonly string[]): Commit | null {
    return squashEditorStop(this, stop, label, focusUuids)
  }
  rollbackStop(stop: StopId): Commit | null { return rollbackEditorStop(this, stop) }
  runHistoryBatch(fn: () => void, action: 'undo' | 'redo'): void { runEditorHistoryBatch(this, fn, action) }

  syncWireVisuals(interactive = this.isInteractiveTransform()) {
    const res = syncWireJumpArcs(this.tree, this.getRoutingOptions(interactive))
    this.lastParallelLanes = res.parallelLanes
    return res
  }
  renderTreeVisualOnly(): void {
    if (this.renderTreeRaw) this.renderTreeRaw()
    else this.tree?.render?.()
  }
  renderContent(interactive = this.isInteractiveTransform()): void {
    this.syncWireVisuals(interactive)
    this.renderTreeVisualOnly()
    this.sky?.render?.()
  }
  renderTree(interactive = this.isInteractiveTransform()): void {
    this.syncWireVisuals(interactive)
    this.renderTreeVisualOnly()
  }
  render = () => {
    this.syncWireVisuals()
    this.renderLayers()
  }

  private hasActiveSkyOverlay(): boolean {
    if (this.guideline?.visible || this.smartSnap?.hasActiveGuides()) return true
    if ((this.selector?.list.length ?? 0) > 0 || Boolean(this.selector?.hoverTarget)) return true
    if (this.tool?.activeTool?.pending || this.locateHighlight?.activeTarget || this.overlayLayer?.hasActiveContent()) return true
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

  renderLayers(skipIdleSky = false): void {
    this.ground.render()
    this.renderTreeVisualOnly()
    if (!skipIdleSky) this.ruler?.scheduleRender?.()
    if (!skipIdleSky || this.hasActiveSkyOverlay()) this.sky.render()
  }

  isSuspended(): boolean { return Boolean(this.suspended) }
  setSuspended(value: boolean): void { setEditorSuspended(this, value) }
  setAiPreviewOverlay(boxes: readonly AiPreviewOverlayBox[] | null): void { this.overlayLayer?.setAiPreviewBoxes(boxes) }
  clearAiPreviewOverlay(notify = true): void {
    this.overlayLayer?.clearAll()
    if (notify) this.dispatchEvent(EditorEvent.AI_PREVIEW_CLEAR, new EditorEvent('update'))
  }
  getAiPreviewOverlay(): readonly AiPreviewOverlayBox[] { return this.overlayLayer?.getAiPreviewBoxes() ?? [] }
  getActiveAnchorTethers(): AnchorTetherSnapshot[] { return this.overlayLayer?.getActiveTethers() ?? [] }

  onWheel = (event: WheelEvent) => { this.orbitControler?.handleWheel?.(event) }
  flushPendingTouchMove = () => { this.orbitControler?.flushPendingTouchMove?.() }
  cancelPointer = () => {
    if (this.orbitControler?.resetGesture) this.orbitControler.resetGesture(true)
    else abortEditorSinglePointerAction(this, true)
  }
  onPointercancel = (event: PointerEvent) => { this.orbitControler?.handlePointerCancel?.(event) }
  onLostPointerCapture = (event: PointerEvent) => { this.orbitControler?.handleLostPointerCapture?.(event) }
  onPointerdown = (event: PointerEvent) => { this.orbitControler?.handlePointerDown?.(event) }
  onPointermove = (event: PointerEvent) => { this.orbitControler?.handlePointerMove?.(event) }
  onPointerup = (event: PointerEvent) => { this.orbitControler?.handlePointerUp?.(event) }
  onTap = (event: PointerEvent) => { handleEditorTap(this, event) }
  onContextMenu = (event: MouseEvent) => {
    if (this.suspended) return
    event.preventDefault()
    this.dispatchEvent(MyPointerEvent.MENU, new MyPointerEvent('menu', event))
  }
  onKeyDown = (event: KeyboardEvent) => { handleEditorKeyDown(this, event) }
  onKeyUp = (event: KeyboardEvent) => { handleEditorKeyUp(this, event) }
  onWindowBlur = () => {
    if (this.downing || this.resizing || this.orbitControler?.hasActivePointers) this.cancelPointer()
    this.onDomPointerLeave()
  }
  onDomPointerLeave = () => {
    if (this.dragging || this.selector?.dragging) return
    if (this.selector?.hoverTarget) {
      const prev = this.selector.hoverTarget
      this.selector.hoverTarget = null
      this.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverLeave', { target: prev }))
      this.sky?.render?.()
    }
  }

  beginSymbolDrag(item: { url: string; name: string }): void { beginEditorSymbolDrag(this, item) }
  beginCustomSymbolDrag(def: CustomSymbolDef): void { beginEditorCustomSymbolDrag(this, def) }
  placeCustomSymbol(def: CustomSymbolDef, worldCenter?: [number, number]) { return placeEditorCustomSymbol(this, def, worldCenter) }
  endSymbolDrag(): void { endEditorSymbolDrag(this) }
  dragenter = (event: DragEvent) => { if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy' }
  dragover = (event: DragEvent) => { event.preventDefault(); this.dragenter(event) }
  drop = async (event: DragEvent) => { await handleEditorDrop(this, event) }

  finishInput(): void {
    if (this.downing || this.resizing || this.orbitControler?.hasActivePointers) this.cancelPointer()
    this.lastTap = undefined
    if (this.selector?.editing) this.selector.closeInnerEditor()
  }
  finishTool(): void {
    this.finishInput()
    if (this.tool?.toolMap?.has('operationGraph') && this.tool.getActiveToolName?.() !== 'operationGraph') {
      this.tool.setActiveTool('operationGraph')
    }
  }

  isMultiPageMode(): boolean { return shouldSerializeMultiPage(this) }
  getInactivePagesBytes(): number { this.ensureDocRuntime(); ensureEditorPageSlots(this); return this.inactivePagesBytes ?? 0 }
  getInactiveObjectCount(): number { this.ensureDocRuntime(); ensureEditorPageSlots(this); return this.inactiveObjectCount ?? 0 }
  bumpProjectRevision(): void { this.projectRevision = (this.projectRevision ?? 0) + 1 }
  assertInactivePagesBindings(nextProject: Project): void { assertInactivePagesBindings(this, nextProject) }
  getActivePageSnapshot(): { schemaVersion: 2; project: Project; children: IObject[] } {
    this.ensureDocRuntime()
    adoptInitialUntrackedFixtures(this)
    const doc = this._docStore!.doc
    return { schemaVersion: SCHEMA_VERSION, project: doc.project, children: doc.children }
  }
  serializeWithActiveSnapshot(activeSnapshot: { schemaVersion: 2; project: Project; children: IObject[] }): string {
    return serializeEditorWithActiveSnapshot(this, activeSnapshot)
  }
  getLightweightReferenceSnapshot() { return getEditorLightweightReferenceSnapshot(this) }
  getDocument(): Drawing { return getEditorDocument(this) }
  getPages(): DrawingPage[] { return getEditorPages(this) }
  getPageSummaries(): EditorPageSummary[] { return getEditorPageSummaries(this) }
  getActivePageId(): string { this.ensureDocRuntime(); return getActivePageIdOf(this._docStore!.doc) }
  switchPage(nextPageId: string): boolean { return switchEditorPage(this, nextPageId) }
  addPage(name?: string): DrawingPage { return addEditorPage(this, name) }
  renamePage(pageId: string, name: string): DrawingPage { return renameEditorPage(this, pageId, name) }
  duplicatePage(pageId: string): DrawingPage { return duplicateEditorPage(this, pageId) }
  setHomePage(pageId: string): void { setEditorHomePage(this, pageId) }
  deletePage(pageId: string): void { deleteEditorPage(this, pageId) }
  updateProject(next: Project, label = '修改工程信息'): void { updateEditorProject(this, next, label) }

  prepareChildren(children: IObject[]): Object2D[] { return prepareEditorChildren(children) }
  replaceChildren(children: Object2D[]): void { replaceEditorChildren(this, children) }
  exportJson(children: IObject[]): void { exportEditorJson(this, children) }
  async openFile(file: File, signal: AbortSignal): Promise<void> { await openEditorFile(this, file, signal) }
  importJson(data: unknown): void { importEditorJson(this, data) }
  stageDocument(drawing: Drawing): Object2D[] { return stageEditorDocument(this, drawing) }
  applyDocument(prepared: Object2D[], project: Project, drawing?: Drawing): void { applyEditorDocument(this, prepared, project, drawing) }

  moveSelectionToEdge(edge: 'top' | 'bottom'): void {
    moveSelectionToEdgeCommand(this, (this.selector?.list ?? []).map(item => item.uuid), edge)
  }
  findAll(query: string): Object2D[] { return findAllEditorObjects(this, query) }
  highlightObject(target: Object2D, durationMs?: number): void { this.locateHighlight?.highlight(target, durationMs) }
  pruneHiddenOverlays(): void { pruneEditorHiddenOverlays(this) }
  getViewportFitPadding(base?: number, overrides?: ViewportPaddingOverrides): Exclude<FitPadding, number> {
    return computeEditorViewportFitPadding(this, base, overrides)
  }
  focusObject(target: Object2D, options?: { select?: boolean; highlight?: boolean; paddingOverrides?: ViewportPaddingOverrides }): void {
    focusEditorObject(this, target, options)
  }
  find(query: string): boolean {
    const found = this.findAll(query)[0]
    if (!found) return false
    this.focusObject(found)
    return true
  }

  listen(): void { attachEditorListeners(this) }

  destroy(): void {
    this.endSymbolDrag()
    this.generation++
    this.finishInput()
    this.resizeWorkspace?.disconnect()
    this.documentSession?.destroy()
    this.vertexEditor?.destroy()
    this.tool.activeTool?.inactive()
    this.tool.destroy()
    this.keyboard.destroy()
    this.history.destroy()
    if (typeof this.orbitControler?.destroy === 'function') this.orbitControler.destroy()
    else this.orbitControler?.removeAllListeners?.()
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
    this.smartSnap?.destroy()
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
