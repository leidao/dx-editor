import type { Commit, DocStore, StopId, Tx } from '#core/doc/store'
import type { ParallelLaneOptions, ParallelLaneResult, PartialRoutingConfig, RoutingConfig } from '#core/topology/parallelLanes'
import type {
  Camera,
  FitPadding,
  Group,
  IObject,
  Object2D,
  Scene,
  ViewportController
} from '@dx/canvas'
import type { Drawing, DrawingPage, Project } from '@/monitor/model'
import type CursorManger from './cursor/cursorManager'
import type { CustomSymbolDef } from './customSymbol/schema'
import type DocumentSession from './documentSession'
import type HistoryManager from './history/historyManager'
import type { HistorySlotState } from './history/historyManager'
import type { IncrementalDocValidator } from './commands/docValidation'
import type KeyboardManager from './keyboard/KeyboardManager'
import type LineVertexEditor from './lineVertexEditor'
import type { Grid, Guideline, Ruler } from './objects'
import type { SceneSync } from './sceneSync'
import type Selector from './selector'
import type {
  AiPreviewOverlayBox,
  AnchorAndAiOverlayLayer,
  AnchorTetherSnapshot
} from './selector/anchorAndAiOverlayLayer'
import type { LocateHighlightLayer } from './selector/locateHighlightLayer'
import type { ResizeGesture } from './selector/resize'
import type { SelectionLayer } from './selector/selectionLayer'
import type { EditorSmartSnapController } from './selector/smartSnapController'
import type ToolManager from './tools/toolManager'
import type { EditorView } from './index'

export type { EditorView }

export const DESKTOP_DRAG_THRESHOLD_PX = 2
export const TOUCH_DRAG_THRESHOLD_PX = 8

export type EditorViewOption = {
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

export type EditorTransactOptions = {
  interactive?: boolean
  historyGroup?: symbol
  groupTargetKey?: string
  focusUuids?: readonly string[]
  rethrow?: boolean
  suppressUiEvents?: boolean
}

export type EditorTxContext = {
  interactive: boolean
  focusUuids?: readonly string[]
  historyGroup?: symbol
  suppressUiEvents: boolean
}

export type EditorResizeState = {
  pointer: number
  gesture: ResizeGesture
  stop?: StopId
  lastClient?: { clientX: number; clientY: number; shiftKey: boolean }
}

export type DraggedSymbolPayload =
  | { url: string; name: string }
  | { customSymbol: CustomSymbolDef }

export type ViewportPaddingOverrides = {
  leftOverlay?: number
  rightOverlay?: number
}

/**
 * 编辑器内部子模块（pageController / documentIo / interactionController / docRuntimeController / viewportAndDrop）
 * 共享的结构化宿主契约，彻底切断子模块对 src/dxEditor/index.ts 的反向运行时依赖。
 */
export interface EditorRuntimeHost {
  suspended: boolean
  fitToWindow: boolean
  pages: EditorPageSlot[]
  activePageId: string
  projectRevision: number
  inactivePagesBytes: number
  inactiveObjectCount: number
  stagedPages: WeakMap<Object2D[], DrawingPage[]>
  resizeWorkspace?: ResizeObserver
  generation: number
  documentGeneration: number
  reportError: (message: string) => void
  domElement: HTMLDivElement
  camera: Camera
  ground: Scene
  tree: Scene
  renderTreeRaw?: () => void
  detachTreeTheme?: () => void
  unsubscribeTheme?: () => void
  unsubscribeFollowTheme?: () => void
  sky: Scene
  orbitControler: ViewportController
  guideline: Guideline
  grid: Grid
  ruler: Ruler
  selector: Selector
  selectionLayer: SelectionLayer
  locateHighlight: LocateHighlightLayer
  overlayLayer: AnchorAndAiOverlayLayer
  smartSnap?: EditorSmartSnapController
  resizing?: EditorResizeState
  _docStore?: DocStore
  _sceneSync?: SceneSync
  _docValidator?: IncrementalDocValidator
  _txContext: EditorTxContext
  _activeStopDepth: number
  _activeHistoryGroup?: { group: symbol; key: string; stop: StopId }
  _inHistoryBatch: boolean
  _batchWireVisualsDirty: boolean
  downing: boolean
  dragging: boolean
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  pointer?: { id: number; x: number; y: number }
  drawingPointer?: MouseEvent
  lastTap?: { x: number; y: number; at: number }
  draggedSymbol?: DraggedSymbolPayload
  tool: ToolManager
  keyboard: KeyboardManager
  project: Project
  history: HistoryManager
  documentSession: DocumentSession
  vertexEditor: LineVertexEditor
  cursor: CursorManger
  pastetype: string
  pasteData: Group
  lastParallelLanes?: ParallelLaneResult

  readonly docStore: DocStore
  readonly sceneSync: SceneSync
  dispatchEvent(type: string, event?: unknown): void
  addEventListener(type: string, listener: (event: any) => void): void
  removeEventListener(type: string, listener: (event: any) => void): void
  ensureDocRuntime(): void
  getDocStoreIfInitialized(): DocStore | undefined
  getLiveNode(uuid: string): Object2D | undefined
  stagePreparedNode(node: Object2D): void
  clearStagedPreparedNodes(): void
  settlePendingInteraction(cancelText?: boolean): void
  transact(label: string, fn: (tx: Tx) => void, options?: EditorTransactOptions): Commit | null
  beginStop(): StopId
  squashStop(stop: StopId, label: string, focusUuids?: readonly string[]): Commit | null
  rollbackStop(stop: StopId): Commit | null
  endHistoryGroup(group?: symbol): void
  getRoutingConfig(): RoutingConfig
  getRoutingOptions(interactive?: boolean): ParallelLaneOptions
  setRoutingConfig(patch: PartialRoutingConfig): void
  isInteractiveTransform(): boolean
  renderTreeVisualOnly(): void
  renderContent(interactive?: boolean): void
  renderTree(interactive?: boolean): void
  renderLayers(skipIdleSky?: boolean): void
  render(): void
  finishInput(): void
  finishTool(): void
  cancelPointer(): void
  endSymbolDrag(): void
  bumpProjectRevision(): void
  getActivePageId(): string
  getActivePageSnapshot(): { schemaVersion: 2; project: Project; children: IObject[] }
  getDocument(): Drawing
  switchPage(nextPageId: string): boolean
  updateProject(next: Project, label?: string): void
  importJson(data: unknown): void
  setAiPreviewOverlay(boxes: readonly AiPreviewOverlayBox[] | null): void
  clearAiPreviewOverlay(notify?: boolean): void
  getAiPreviewOverlay(): readonly AiPreviewOverlayBox[]
  getActiveAnchorTethers(): AnchorTetherSnapshot[]
  getViewportFitPadding(
    base?: number,
    overrides?: ViewportPaddingOverrides
  ): Exclude<FitPadding, number>
  focusObject(
    target: Object2D,
    options?: {
      select?: boolean
      highlight?: boolean
      paddingOverrides?: ViewportPaddingOverrides
    }
  ): void
  dragenter: (event: DragEvent) => void
  dragover: (event: DragEvent) => void
  drop: (event: DragEvent) => Promise<void>
  onContextMenu: (event: MouseEvent) => void
  onDomPointerLeave: () => void
  onKeyDown: (event: KeyboardEvent) => void
  onKeyUp: (event: KeyboardEvent) => void
  onWindowBlur: () => void
  onTap: (event: PointerEvent) => void
}
