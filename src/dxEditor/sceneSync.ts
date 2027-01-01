import { getActivePageIdOf, resolveDrawingPages } from '#core/doc/indexBuilder'
import type { Commit, DocStore, ObjectInsertPatch, ObjectRemovePatch, Patch } from '#core/doc/types'
import { clonePlainValue } from '#core/doc/valueUtils'
import { Creator, Group, type IObject, type Object2D } from '@/dxCanvas'
import { applyChangesToCanvasNode } from './sceneNodePatch'

export interface SceneSyncHost {
  readonly tree: Group
  readonly selector?: {
    readonly list?: Object2D[]
    hoverTarget?: Object2D | null
    hasItem?: (node: Object2D) => boolean
    select?: (...nodes: Object2D[]) => void
    cancel?: () => void
  }
  getEditingTextUuid?: () => string | undefined
}

function instantiateNode(record: IObject): Object2D {
  const ctor = Creator.get(record.tag) as unknown as { one(data: IObject): Object2D }
  return ctor.one(clonePlainValue(record))
}

/**
 * 增量画布场景同步器（SceneSync）：
 * 编辑器中唯一允许根据文档提交（DocStore Commit）增删改排 dxCanvas 场景树图元的模块。
 * 严格保持正交跳弧与平行车道仅存于渲染期，绝不反向污染 DocStore。
 */
export class SceneSync {
  private readonly nodeByUuid = new Map<string, Object2D>()
  private readonly stagedPreparedByUuid = new Map<string, Object2D>()
  private mountedPageId: string = ''

  constructor(private readonly host: SceneSyncHost) {}

  getNode(uuid: string): Object2D | undefined {
    return this.nodeByUuid.get(uuid)
  }
  getMountedPageId(): string {
    return this.mountedPageId
  }

  /** 暂存工具已预先解码好的 Object2D 实例，供紧随其后的 insert 补丁一次性领养入树，避免大图二次解码 */
  stagePreparedNode(node: Object2D): void {
    if (node.uuid) this.stagedPreparedByUuid.set(node.uuid, node)
  }
  registerDetachedNode(node: Object2D): void {
    this.registerSubtree(node)
  }

  private registerSubtree(node: Object2D): void {
    if (node !== this.host.tree && node.uuid) this.nodeByUuid.set(node.uuid, node)
    if (node instanceof Group) {
      for (let i = 0; i < node.children.length; i++) this.registerSubtree(node.children[i])
    }
  }
  private unregisterSubtree(node: Object2D): void {
    if (node instanceof Group) {
      for (let i = 0; i < node.children.length; i++) this.unregisterSubtree(node.children[i])
    }
    if (node.uuid) this.nodeByUuid.delete(node.uuid)
  }

  /** 收编测试中预置在 host.tree 上的存量图元引用，保持对象标识 === 零重建 */
  adoptLiveTree(pageId: string): void {
    this.nodeByUuid.clear()
    this.stagedPreparedByUuid.clear()
    this.mountedPageId = pageId
    for (const child of this.host.tree.children) this.registerSubtree(child)
  }

  /** 离屏预构建整页节点（失败自动销毁已创建实例，绝不污染当前画布） */
  preparePageNodes(children: readonly IObject[]): Object2D[] {
    const prepared: Object2D[] = []
    try {
      for (let i = 0; i < children.length; i++) prepared.push(instantiateNode(children[i]))
      return prepared
    } catch (err) {
      for (const node of prepared) node.destroy()
      throw err
    }
  }

  /** 挂载指定页面节点树（用于打开工程、resetDoc 或多页切换） */
  mountPage(pageId: string, children: readonly IObject[], preparedNodes?: Object2D[]): void {
    const nodes = preparedNodes ?? this.preparePageNodes(children)
    this.evictFromSelection(new Set(this.nodeByUuid.keys()), true)
    const previous = [...this.host.tree.children]
    this.host.tree.clear()
    for (const old of previous) old.destroy()
    this.nodeByUuid.clear()
    this.stagedPreparedByUuid.clear()
    this.mountedPageId = pageId
    if (nodes.length > 0) {
      this.host.tree.add(...nodes)
      this.syncChildrenOrder(this.host.tree, children)
      for (const node of nodes) this.registerSubtree(node)
    }
  }

  /** 在销毁节点前先将其从选区与悬停目标解绑，防止 onUnSelect 回写已销毁 Img.src 造成解码泄漏 */
  private evictFromSelection(evictedUuids: ReadonlySet<string>, clearAll = false): void {
    const sel = this.host.selector
    if (!sel || evictedUuids.size === 0) return
    if (sel.hoverTarget && evictedUuids.has(sel.hoverTarget.uuid)) sel.hoverTarget = null
    if (clearAll) {
      sel.cancel?.()
      return
    }
    const currentList = sel.list ?? []
    if (currentList.length === 0) return
    const kept = currentList.filter(item => {
      for (let cur: Object2D | undefined = item; cur && cur !== this.host.tree; cur = cur.parent) {
        if (evictedUuids.has(cur.uuid)) return false
      }
      return true
    })
    if (kept.length !== currentList.length) {
      if (kept.length === 0) sel.cancel?.()
      else sel.select?.(...kept)
    }
  }

  private resolveParentContainer(parentUuid: string | null): Group | null {
    if (parentUuid === null) return this.host.tree
    const found = this.nodeByUuid.get(parentUuid)
    return found instanceof Group ? found : null
  }

  private resolveDocContainerChildren(store: DocStore, pageId: string, parentUuid: string | null): readonly IObject[] | null {
    if (parentUuid === null) return resolveDrawingPages(store.doc).find(p => p.id === pageId)?.children ?? null
    const parentEntry = store.index.byUuid.get(parentUuid)
    if (!parentEntry || parentEntry.pageId !== pageId) return null
    return Array.isArray(parentEntry.record.children) ? parentEntry.record.children : null
  }

  /** 对齐父容器 children 数组顺序与文档真源一致，并通知 SpatialHashGrid 重排绘制与命中序 */
  private syncChildrenOrder(parent: Group, docChildren: readonly IObject[]): void {
    if (parent.children.length !== docChildren.length) {
      // 保留可能的未提交临时辅助形状在末尾，按文档序重排已注册设计图元
      const docOrder = new Map<string, number>()
      for (let i = 0; i < docChildren.length; i++) {
        if (typeof docChildren[i].uuid === 'string') docOrder.set(docChildren[i].uuid, i)
      }
      let needsOrder = false
      for (let i = 0; i < docChildren.length; i++) {
        if (parent.children[i]?.uuid !== docChildren[i]?.uuid) {
          needsOrder = true
          break
        }
      }
      if (!needsOrder) return
      const sorted = [...parent.children].sort((a, b) => {
        const ia = docOrder.get(a.uuid) ?? Number.MAX_SAFE_INTEGER
        const ib = docOrder.get(b.uuid) ?? Number.MAX_SAFE_INTEGER
        return ia - ib
      })
      parent.children = sorted
      parent.getScene()?._markSpatialStructureDirty?.()
      return
    }
    let mismatch = false
    for (let i = 0; i < docChildren.length; i++) {
      if (parent.children[i]?.uuid !== docChildren[i]?.uuid) {
        mismatch = true
        break
      }
    }
    if (!mismatch) return
    const nextOrder: Object2D[] = []
    for (let i = 0; i < docChildren.length; i++) {
      const node = this.nodeByUuid.get(docChildren[i].uuid)
      if (node && node.parent === parent) nextOrder.push(node)
    }
    if (nextOrder.length === parent.children.length) {
      parent.children = nextOrder
      parent.getScene()?._markSpatialStructureDirty?.()
    }
  }

  /** 增量消费单次 Commit（支持同父批量增删合并、跨组原实例换父与 SpatialHashGrid 即时同步） */
  applyCommit(commit: Commit, store: DocStore): void {
    const activePageId = getActivePageIdOf(store.doc)
    if (activePageId !== this.mountedPageId) {
      const activePage = resolveDrawingPages(store.doc).find(p => p.id === activePageId)
      this.mountPage(activePageId, activePage ? activePage.children : store.doc.children)
      return
    }

    if (commit.removed.size > 0) {
      this.evictFromSelection(commit.removed, false)
    }

    const patches = commit.patches
    const touchedParents = new Set<string | null>()
    const editingTextUuid = this.host.getEditingTextUuid?.()

    let i = 0
    while (i < patches.length) {
      const patch: Patch = patches[i]

      // 合并同一页面、同一父容器的连续 insert 补丁为一次批量 parent.add(...batch)
      if (patch.op === 'insert') {
        if (patch.pageId !== activePageId) {
          i++
          continue
        }
        const batch: Object2D[] = []
        const parentUuid = patch.parentUuid
        while (i < patches.length) {
          const cur = patches[i]
          if (cur.op !== 'insert' || cur.pageId !== activePageId || cur.parentUuid !== parentUuid) break
          const targetUuid = (cur as ObjectInsertPatch).node.uuid
          const staged = this.stagedPreparedByUuid.get(targetUuid)
          if (staged) this.stagedPreparedByUuid.delete(targetUuid)
          const created = staged ?? instantiateNode(cur.node)
          this.registerSubtree(created)
          batch.push(created)
          i++
        }
        const parent = this.resolveParentContainer(parentUuid)
        if (parent && batch.length > 0) {
          parent.add(...batch)
          touchedParents.add(parentUuid)
        }
        continue
      }

      // 合并同一页面、同一父容器的连续 remove 补丁为一次批量 parent.remove(...batch)
      if (patch.op === 'remove') {
        if (patch.pageId !== activePageId) {
          i++
          continue
        }
        const batch: Object2D[] = []
        const parentUuid = patch.parentUuid
        while (i < patches.length) {
          const cur = patches[i]
          if (cur.op !== 'remove' || cur.pageId !== activePageId || cur.parentUuid !== parentUuid) break
          const targetUuid = (cur as ObjectRemovePatch).node.uuid
          const existing = this.nodeByUuid.get(targetUuid)
          if (existing) {
            this.unregisterSubtree(existing)
            batch.push(existing)
          }
          i++
        }
        const parent = this.resolveParentContainer(parentUuid)
        if (parent && batch.length > 0) {
          parent.remove(...batch)
          for (const removedNode of batch) removedNode.destroy()
          touchedParents.add(parentUuid)
        }
        continue
      }

      if (patch.op === 'update') {
        if (patch.pageId === activePageId) {
          const node = this.nodeByUuid.get(patch.uuid)
          const latestRecord = store.index.byUuid.get(patch.uuid)?.record
          if (node && latestRecord) {
            applyChangesToCanvasNode(node, latestRecord, patch.changes, { editingTextUuid })
          }
        }
        i++
        continue
      }

      if (patch.op === 'reorder') {
        if (patch.pageId === activePageId) {
          const node = this.nodeByUuid.get(patch.uuid)
          const fromParent = this.resolveParentContainer(patch.fromParentUuid)
          const toParent = this.resolveParentContainer(patch.toParentUuid)
          if (node && fromParent && toParent) {
            if (fromParent === toParent) {
              touchedParents.add(patch.fromParentUuid)
            } else {
              // 跨组换父严格保留存活 Object2D 实例引用 ===，不销毁不重解码
              fromParent.remove(node)
              toParent.add(node)
              touchedParents.add(patch.fromParentUuid)
              touchedParents.add(patch.toParentUuid)
            }
          }
        }
        i++
        continue
      }

      i++
    }

    for (const parentUuid of touchedParents) {
      const parent = this.resolveParentContainer(parentUuid)
      const docChildren = this.resolveDocContainerChildren(store, activePageId, parentUuid)
      if (parent && docChildren) this.syncChildrenOrder(parent, docChildren)
    }
  }
}
