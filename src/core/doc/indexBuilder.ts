import type { Drawing, DrawingPage, IObject } from '#core/types'
import {
  syncAnchorLinkForRecord,
  unlinkLabelAnchor,
  type AnchorReverseTables
} from '#core/doc/anchorReverseIndex'
import {
  DEFAULT_MAIN_PAGE_ID,
  DEFAULT_MAIN_PAGE_NAME,
  type DocIndex,
  type DocNodeEntry,
  type Patch
} from '#core/doc/types'
import {
  syncWireLinkForRecord,
  unlinkWire,
  type WireLinkRecord,
  type WireReverseTables
} from '#core/doc/wireReverseIndex'

export interface MutableDocIndex extends DocIndex, WireReverseTables, AnchorReverseTables {
  readonly byUuid: Map<string, DocNodeEntry>
  readonly wiresByDevice: Map<string, Set<string>>
  readonly wiresByBusbar: Map<string, Set<string>>
  readonly linksByWire: Map<string, WireLinkRecord>
  readonly labelsByHost: Map<string, Set<string>>
  readonly hostByLabel: Map<string, string>
}

export function resolveDrawingPages(doc: Drawing): readonly DrawingPage[] {
  if (Array.isArray(doc.pages) && doc.pages.length > 0) return doc.pages
  return [
    {
      id: DEFAULT_MAIN_PAGE_ID,
      name: DEFAULT_MAIN_PAGE_NAME,
      children: Array.isArray(doc.children) ? doc.children : []
    }
  ]
}

export function getActivePageIdOf(doc: Drawing): string {
  if (Array.isArray(doc.pages) && doc.pages.length > 0) {
    if (doc.activePageId && doc.pages.some(p => p.id === doc.activePageId)) {
      return doc.activePageId
    }
    return doc.pages[0].id
  }
  return DEFAULT_MAIN_PAGE_ID
}

function registerSubtree(
  mIndex: MutableDocIndex,
  pageId: string,
  parentUuid: string | null,
  index: number,
  node: IObject
): void {
  const uuid = node.uuid
  if (typeof uuid !== 'string' || !uuid) return
  mIndex.byUuid.set(uuid, { pageId, parentUuid, index, record: node })
  syncWireLinkForRecord(mIndex, uuid, node)
  syncAnchorLinkForRecord(mIndex, uuid, node)
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      registerSubtree(mIndex, pageId, uuid, i, node.children[i])
    }
  }
}

function unregisterSubtree(mIndex: MutableDocIndex, node: IObject): void {
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      unregisterSubtree(mIndex, node.children[i])
    }
  }
  const uuid = node.uuid
  if (typeof uuid !== 'string' || !uuid) return
  unlinkWire(mIndex, uuid)
  unlinkLabelAnchor(mIndex, uuid)
  mIndex.byUuid.delete(uuid)
}

/** 构造初始文档全量索引（仅在初始化与 resetDoc 时调用） */
export function buildDocIndex(doc: Drawing): MutableDocIndex {
  const mIndex: MutableDocIndex = {
    byUuid: new Map<string, DocNodeEntry>(),
    wiresByDevice: new Map<string, Set<string>>(),
    wiresByBusbar: new Map<string, Set<string>>(),
    linksByWire: new Map<string, WireLinkRecord>(),
    labelsByHost: new Map<string, Set<string>>(),
    hostByLabel: new Map<string, string>()
  }
  for (const page of resolveDrawingPages(doc)) {
    if (!Array.isArray(page.children)) continue
    for (let i = 0; i < page.children.length; i++) {
      registerSubtree(mIndex, page.id, null, i, page.children[i])
    }
  }
  return mIndex
}

/** 沿着 COW 祖先链刷新 record 引用并返回目标父容器的当前 children 数组（严格 O(嵌套深度)） */
function refreshSpineAndGetChildren(
  mIndex: MutableDocIndex,
  doc: Drawing,
  pageId: string,
  parentUuid: string | null
): IObject[] {
  const page = resolveDrawingPages(doc).find(p => p.id === pageId)
  if (!page) return []
  if (parentUuid === null) return page.children

  const chain: DocNodeEntry[] = []
  let curr: string | null = parentUuid
  while (curr !== null) {
    const entry = mIndex.byUuid.get(curr)
    if (!entry) return []
    chain.push(entry)
    curr = entry.parentUuid
  }

  let list = page.children
  for (let i = chain.length - 1; i >= 0; i--) {
    const entry = chain[i]
    const node =
      list[entry.index]?.uuid === entry.record.uuid
        ? list[entry.index]
        : list.find(item => item.uuid === entry.record.uuid)
    if (!node) return []
    if (node !== entry.record) {
      mIndex.byUuid.set(node.uuid, {
        pageId: entry.pageId,
        parentUuid: entry.parentUuid,
        index: entry.index,
        record: node
      })
    }
    list = Array.isArray(node.children) ? node.children : []
  }
  return list
}

function refreshSiblingSlice(
  mIndex: MutableDocIndex,
  pageId: string,
  parentUuid: string | null,
  children: readonly IObject[],
  startIdx: number,
  endIdx: number
): void {
  const limit = Math.min(endIdx, children.length - 1)
  for (let i = Math.max(0, startIdx); i <= limit; i++) {
    const child = children[i]
    if (typeof child?.uuid !== 'string') continue
    mIndex.byUuid.set(child.uuid, { pageId, parentUuid, index: i, record: child })
  }
}

/** 按单条结构化补丁增量维护 DocIndex（严格 O(受影响节点)，绝不扫全树或重建索引） */
export function applyPatchToIndex(mIndex: MutableDocIndex, docAfter: Drawing, patch: Patch): void {
  switch (patch.op) {
    case 'update': {
      const prev = mIndex.byUuid.get(patch.uuid)
      if (!prev) return
      const siblings = refreshSpineAndGetChildren(mIndex, docAfter, patch.pageId, prev.parentUuid)
      const nextRecord =
        siblings[prev.index]?.uuid === patch.uuid
          ? siblings[prev.index]
          : siblings.find(n => n.uuid === patch.uuid)
      if (!nextRecord) return
      mIndex.byUuid.set(patch.uuid, {
        pageId: prev.pageId,
        parentUuid: prev.parentUuid,
        index: prev.index,
        record: nextRecord
      })
      syncWireLinkForRecord(mIndex, patch.uuid, nextRecord)
      syncAnchorLinkForRecord(mIndex, patch.uuid, nextRecord)
      return
    }
    case 'insert': {
      const siblings = refreshSpineAndGetChildren(mIndex, docAfter, patch.pageId, patch.parentUuid)
      const inserted = siblings[patch.index]
      if (inserted) registerSubtree(mIndex, patch.pageId, patch.parentUuid, patch.index, inserted)
      refreshSiblingSlice(mIndex, patch.pageId, patch.parentUuid, siblings, patch.index + 1, siblings.length - 1)
      return
    }
    case 'remove': {
      unregisterSubtree(mIndex, patch.node)
      const siblings = refreshSpineAndGetChildren(mIndex, docAfter, patch.pageId, patch.parentUuid)
      refreshSiblingSlice(mIndex, patch.pageId, patch.parentUuid, siblings, patch.index, siblings.length - 1)
      return
    }
    case 'reorder': {
      if (patch.fromParentUuid === patch.toParentUuid) {
        const siblings = refreshSpineAndGetChildren(mIndex, docAfter, patch.pageId, patch.fromParentUuid)
        refreshSiblingSlice(
          mIndex,
          patch.pageId,
          patch.fromParentUuid,
          siblings,
          Math.min(patch.fromIndex, patch.toIndex),
          Math.max(patch.fromIndex, patch.toIndex)
        )
      } else {
        const fromList = refreshSpineAndGetChildren(mIndex, docAfter, patch.pageId, patch.fromParentUuid)
        const toList = refreshSpineAndGetChildren(mIndex, docAfter, patch.pageId, patch.toParentUuid)
        refreshSiblingSlice(mIndex, patch.pageId, patch.fromParentUuid, fromList, patch.fromIndex, fromList.length - 1)
        refreshSiblingSlice(mIndex, patch.pageId, patch.toParentUuid, toList, patch.toIndex, toList.length - 1)
      }
      return
    }
    case 'insertPage': {
      const insertedPage = resolveDrawingPages(docAfter)[patch.index]
      if (insertedPage && Array.isArray(insertedPage.children)) {
        for (let i = 0; i < insertedPage.children.length; i++) {
          registerSubtree(mIndex, insertedPage.id, null, i, insertedPage.children[i])
        }
      }
      return
    }
    case 'removePage': {
      if (Array.isArray(patch.page.children)) {
        for (let i = 0; i < patch.page.children.length; i++) {
          unregisterSubtree(mIndex, patch.page.children[i])
        }
      }
      return
    }
    case 'updatePage':
    case 'reorderPage':
    case 'setActivePage':
    case 'updateProject':
      return
  }
}
