import type { Drawing, DrawingPage, IObject, Project } from '#core/types'

export const DEFAULT_MAIN_PAGE_ID = 'page-main'
export const DEFAULT_MAIN_PAGE_NAME = '主画面'

/** 历史停靠点标识（供拖拽开始 markStop -> 松手 squash / 中断 rollbackToStop 使用） */
export type StopId = number & { readonly __docStopBrand?: unique symbol }

/** 文档节点索引条目：记录所属页、父容器 UUID（顶层为 null）、兄弟下标与纯数据对象引用 */
export interface DocNodeEntry {
  readonly pageId: string
  readonly parentUuid: string | null
  readonly index: number
  readonly record: IObject
}

/** 文档只读索引：UUID 主索引 + 设备/母线到关联导线及宿主到挂靠标签的反向索引 */
export interface DocIndex {
  readonly byUuid: ReadonlyMap<string, DocNodeEntry>
  readonly wiresByDevice: ReadonlyMap<string, ReadonlySet<string>>
  readonly wiresByBusbar: ReadonlyMap<string, ReadonlySet<string>>
  readonly labelsByHost: ReadonlyMap<string, ReadonlySet<string>>
}

/** 页面内对象属性更新补丁（changes 中属性值为 undefined 表示移除该可选键） */
export interface ObjectUpdatePatch {
  readonly op: 'update'
  readonly pageId: string
  readonly uuid: string
  readonly changes: Readonly<Record<string, unknown>>
}

/** 页面内对象（含子树）插入补丁 */
export interface ObjectInsertPatch {
  readonly op: 'insert'
  readonly pageId: string
  readonly parentUuid: string | null
  readonly index: number
  readonly node: IObject
}

/** 页面内对象（含子树）移除补丁 */
export interface ObjectRemovePatch {
  readonly op: 'remove'
  readonly pageId: string
  readonly parentUuid: string | null
  readonly index: number
  readonly node: IObject
}

/** 页面内对象重排或跨组换父补丁 */
export interface ObjectReorderPatch {
  readonly op: 'reorder'
  readonly pageId: string
  readonly uuid: string
  readonly fromParentUuid: string | null
  readonly fromIndex: number
  readonly toParentUuid: string | null
  readonly toIndex: number
}

/** 新增页面补丁 */
export interface PageInsertPatch {
  readonly op: 'insertPage'
  readonly index: number
  readonly page: DrawingPage
  readonly prevExplicitPages: boolean
}

/** 删除页面补丁 */
export interface PageRemovePatch {
  readonly op: 'removePage'
  readonly index: number
  readonly page: DrawingPage
  readonly nextExplicitPages: boolean
}

/** 页面元数据（名称）更新补丁 */
export interface PageUpdatePatch {
  readonly op: 'updatePage'
  readonly pageId: string
  readonly prevName: string
  readonly nextName: string
  readonly prevExplicitPages: boolean
  readonly nextExplicitPages: boolean
}

/** 页面顺序调整补丁 */
export interface PageReorderPatch {
  readonly op: 'reorderPage'
  readonly pageId: string
  readonly fromIndex: number
  readonly toIndex: number
}

/** 切换当前激活页补丁 */
export interface SetActivePagePatch {
  readonly op: 'setActivePage'
  readonly prevPageId: string
  readonly nextPageId: string
  readonly prevExplicitPages: boolean
  readonly nextExplicitPages: boolean
}

/** 工程级配置（project）浅层字段更新补丁 */
export interface ProjectUpdatePatch {
  readonly op: 'updateProject'
  readonly changes: Readonly<Record<string, unknown>>
}

/** 正反向对称结构化补丁 */
export type Patch =
  | ObjectUpdatePatch
  | ObjectInsertPatch
  | ObjectRemovePatch
  | ObjectReorderPatch
  | PageInsertPatch
  | PageRemovePatch
  | PageUpdatePatch
  | PageReorderPatch
  | SetActivePagePatch
  | ProjectUpdatePatch

/** 单次事务提交记录（或 squash 折叠后的历史提交） */
export interface Commit {
  readonly label: string
  readonly patches: readonly Patch[]
  readonly inverse: readonly Patch[]
  readonly changed: ReadonlySet<string>
  readonly added: ReadonlySet<string>
  readonly removed: ReadonlySet<string>
  readonly pagesChanged: boolean
  readonly projectChanged: boolean
}

export interface InsertObjectOptions {
  readonly pageId?: string
  readonly parentUuid?: string | null
  readonly index?: number
}

export interface InsertPageOptions {
  readonly index?: number
  readonly activate?: boolean
}

/** 事务写接口：所有文档修改必须经由 Tx 执行 */
export interface Tx {
  readonly doc: Drawing
  readonly index: DocIndex
  get(uuid: string): IObject | undefined
  getEntry(uuid: string): DocNodeEntry | undefined
  update(
    uuid: string,
    patch: Record<string, unknown> | ((prev: IObject) => Record<string, unknown>)
  ): boolean
  insert(node: IObject, opts?: InsertObjectOptions): void
  remove(uuid: string): boolean
  reorder(uuid: string, toIndex: number, toParentUuid?: string | null): boolean
  insertPage(page: DrawingPage, opts?: InsertPageOptions): void
  removePage(pageId: string): void
  updatePage(pageId: string, patch: { readonly name?: string }): boolean
  reorderPage(pageId: string, toIndex: number): boolean
  setActivePage(pageId: string): boolean
  updateProject(patch: Partial<Project> | ((prev: Project) => Partial<Project>)): boolean
}

export interface DocDeriveContext {
  readonly tx: Tx
  readonly added: ReadonlySet<string>
  readonly changed: ReadonlySet<string>
  readonly removed: ReadonlySet<string>
  readonly pagesChanged: boolean
  readonly projectChanged: boolean
  readonly patches?: readonly Patch[]
}

/** 事务内派生钩子（如设备移动后增量重算关联导线端点），所有派生写入一并归入同次 Commit */
export type DocDeriveHook = (ctx: DocDeriveContext) => void

export interface TransactOptions {
  readonly derive?: DocDeriveHook | readonly DocDeriveHook[]
  readonly skipDefaultDerive?: boolean
}

export interface SquashOptions {
  /** 为 true 时折叠后继续保留该停靠点，供长按方向键或连续滑块调色按步持续归并 */
  readonly keepStop?: boolean
}

export interface DocHistoryState {
  readonly undoStack: readonly Commit[]
  readonly redoStack: readonly Commit[]
}

export interface DocStoreOptions {
  readonly freezeDoc?: boolean
  readonly maxHistory?: number
  readonly derive?: DocDeriveHook | readonly DocDeriveHook[]
  readonly onHistoryTrim?: (droppedCount: number) => void
}

export type DocCommitListener = (commit: Commit) => void

export interface DocStore {
  readonly doc: Drawing
  readonly index: DocIndex
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly historyDepth: number
  readonly redoDepth: number
  transact(label: string, fn: (tx: Tx) => void, opts?: TransactOptions): Commit | null
  markStop(): StopId
  hasStop(stop: StopId): boolean
  releaseStop(stop: StopId): void
  squash(stop: StopId, label: string, opts?: SquashOptions): Commit | null
  rollbackToStop(stop: StopId): Commit | null
  undo(): Commit | null
  redo(): Commit | null
  getHistory(): DocHistoryState
  exportHistory(): DocHistoryState
  restoreHistory(state?: DocHistoryState): void
  clearHistory(): void
  resetDoc(nextDoc: Drawing): void
  subscribe(fn: DocCommitListener): () => void
}
