import type { Drawing, DrawingPage, IObject } from '#core/types'
import { collectSubtreeUuids, summarizePatches } from '#core/doc/coalesce'
import {
  applyPatchToIndex,
  getActivePageIdOf,
  resolveDrawingPages,
  type MutableDocIndex
} from '#core/doc/indexBuilder'
import {
  applyPatch,
  clonePlainValue,
  deepFreezeDoc,
  diffRecordChanges,
  hasExplicitPages,
  shouldUseExplicitPages,
  stripTransientFieldsInPlace
} from '#core/doc/patchOps'
import type {
  Commit,
  DocDeriveHook,
  DocIndex,
  InsertObjectOptions,
  InsertPageOptions,
  Patch,
  Tx
} from '#core/doc/types'

function isDescendantOrSelf(index: DocIndex, candidateParentUuid: string, targetUuid: string): boolean {
  let curr: string | null = candidateParentUuid
  while (curr !== null) {
    if (curr === targetUuid) return true
    curr = index.byUuid.get(curr)?.parentUuid ?? null
  }
  return false
}

function getContainerChildren(
  doc: Drawing,
  index: DocIndex,
  pageId: string,
  parentUuid: string | null
): IObject[] {
  if (parentUuid === null) {
    const page = resolveDrawingPages(doc).find(p => p.id === pageId)
    if (!page) throw new Error(`页面 "${pageId}" 不存在`)
    return page.children
  }
  const parentEntry = index.byUuid.get(parentUuid)
  if (!parentEntry || parentEntry.pageId !== pageId) {
    throw new Error(`父容器 "${parentUuid}" 不在页面 "${pageId}" 中`)
  }
  if (parentEntry.record.tag !== 'Group' && parentEntry.record.tag !== 'Box') {
    throw new Error(`节点 "${parentUuid}" (${String(parentEntry.record.tag)}) 不是可容纳子节点的容器`)
  }
  return Array.isArray(parentEntry.record.children) ? parentEntry.record.children : []
}

function assertFreshSubtreeUuids(nodes: readonly IObject[], index: DocIndex, msgPrefix: string): void {
  const ids = new Set<string>()
  for (let i = 0; i < nodes.length; i++) collectSubtreeUuids(nodes[i], ids)
  for (const id of ids) {
    if (index.byUuid.has(id)) throw new Error(`${msgPrefix} "${id}" 已存在`)
  }
}

export function executeTransaction(
  baseDoc: Drawing,
  mIndex: MutableDocIndex,
  label: string,
  fn: (tx: Tx) => void,
  hooks: readonly DocDeriveHook[],
  freeze: boolean
): { nextDoc: Drawing; commit: Commit } | null {
  let workingDoc = baseDoc
  const forwardPatches: Patch[] = []
  const inversePatches: Patch[] = []

  const step = (fwd: Patch, inv: Patch): void => {
    workingDoc = applyPatch(workingDoc, mIndex, fwd, freeze)
    applyPatchToIndex(mIndex, workingDoc, fwd)
    forwardPatches.push(fwd)
    inversePatches.push(inv)
  }

  const tx: Tx = {
    get doc() {
      return workingDoc
    },
    get index() {
      return mIndex
    },
    get: uuid => mIndex.byUuid.get(uuid)?.record,
    getEntry: uuid => mIndex.byUuid.get(uuid),
    update(uuid, patchOrFn): boolean {
      const entry = mIndex.byUuid.get(uuid)
      if (!entry) throw new Error(`待更新节点 "${uuid}" 不存在`)
      const raw = typeof patchOrFn === 'function' ? patchOrFn(entry.record) : patchOrFn
      const diff = diffRecordChanges(entry.record, raw, true)
      if (!diff) return false
      step(
        { op: 'update', pageId: entry.pageId, uuid, changes: diff.forward },
        { op: 'update', pageId: entry.pageId, uuid, changes: diff.inverse }
      )
      return true
    },
    insert(rawNode: IObject, insertOpts?: InsertObjectOptions): void {
      if (!rawNode || typeof rawNode.uuid !== 'string' || !rawNode.uuid) {
        throw new Error('插入节点必须包含非空字符串 uuid')
      }
      assertFreshSubtreeUuids([rawNode], mIndex, '节点 UUID')
      const parentUuid = insertOpts?.parentUuid ?? null
      const pageId =
        insertOpts?.pageId ??
        (parentUuid ? mIndex.byUuid.get(parentUuid)?.pageId : undefined) ??
        getActivePageIdOf(workingDoc)
      const targetChildren = getContainerChildren(workingDoc, mIndex, pageId, parentUuid)
      let defaultSlot = targetChildren.length
      if (insertOpts?.index === undefined) {
        const nodeLayerIdx =
          typeof rawNode.index === 'number' && Number.isFinite(rawNode.index) ? rawNode.index : 0
        for (let k = 0; k < targetChildren.length; k++) {
          const sibIdx = targetChildren[k].index
          const sibLayerIdx = typeof sibIdx === 'number' && Number.isFinite(sibIdx) ? sibIdx : 0
          if (sibLayerIdx > nodeLayerIdx) {
            defaultSlot = k
            break
          }
        }
      }
      const index =
        insertOpts?.index === undefined
          ? defaultSlot
          : Math.max(0, Math.min(insertOpts.index, targetChildren.length))
      const cloned = stripTransientFieldsInPlace(clonePlainValue(rawNode))
      const node = freeze ? deepFreezeDoc(cloned) : cloned
      step(
        { op: 'insert', pageId, parentUuid, index, node },
        { op: 'remove', pageId, parentUuid, index, node }
      )
    },
    remove(uuid: string): boolean {
      const entry = mIndex.byUuid.get(uuid)
      if (!entry) return false
      const { pageId, parentUuid, index, record } = entry
      step(
        { op: 'remove', pageId, parentUuid, index, node: record },
        { op: 'insert', pageId, parentUuid, index, node: record }
      )
      return true
    },
    reorder(uuid: string, toIndex: number, toParentUuid?: string | null): boolean {
      const entry = mIndex.byUuid.get(uuid)
      if (!entry) throw new Error(`待重排节点 "${uuid}" 不存在`)
      const nextParent = toParentUuid === undefined ? entry.parentUuid : toParentUuid
      if (nextParent !== null && isDescendantOrSelf(mIndex, nextParent, uuid)) {
        throw new Error(`禁止将节点 "${uuid}" 移入其自身或子孙容器内`)
      }
      const targetChildren = getContainerChildren(workingDoc, mIndex, entry.pageId, nextParent)
      const maxIdx =
        nextParent === entry.parentUuid ? Math.max(0, targetChildren.length - 1) : targetChildren.length
      const clamped = Math.max(0, Math.min(toIndex, maxIdx))
      if (nextParent === entry.parentUuid && clamped === entry.index) return false
      const { pageId, parentUuid: fromParentUuid, index: fromIndex } = entry
      step(
        { op: 'reorder', pageId, uuid, fromParentUuid, fromIndex, toParentUuid: nextParent, toIndex: clamped },
        { op: 'reorder', pageId, uuid, fromParentUuid: nextParent, fromIndex: clamped, toParentUuid: fromParentUuid, toIndex: fromIndex }
      )
      return true
    },
    insertPage(rawPage: DrawingPage, pageOpts?: InsertPageOptions): void {
      const pages = resolveDrawingPages(workingDoc)
      if (!rawPage.id || pages.some(p => p.id === rawPage.id)) {
        throw new Error(`页面 ID "${rawPage?.id}" 无效或已存在`)
      }
      assertFreshSubtreeUuids(rawPage.children, mIndex, '新页面内节点 UUID')
      const prevExplicit = hasExplicitPages(workingDoc)
      const index =
        pageOpts?.index === undefined ? pages.length : Math.max(0, Math.min(pageOpts.index, pages.length))
      const page = freeze ? deepFreezeDoc(clonePlainValue(rawPage)) : clonePlainValue(rawPage)
      step(
        { op: 'insertPage', index, page, prevExplicitPages: prevExplicit },
        { op: 'removePage', index, page, nextExplicitPages: prevExplicit }
      )
      if (pageOpts?.activate) tx.setActivePage(page.id)
    },
    removePage(pageId: string): void {
      const pages = resolveDrawingPages(workingDoc)
      if (pages.length <= 1) throw new Error('工程至少需要保留 1 个页面，无法删除最后一页')
      const idx = pages.findIndex(p => p.id === pageId)
      if (idx < 0) throw new Error(`页面 "${pageId}" 不存在`)
      if (getActivePageIdOf(workingDoc) === pageId) {
        tx.setActivePage(pages[idx > 0 ? idx - 1 : 1].id)
      }
      const refreshed = resolveDrawingPages(workingDoc)
      const prevExplicit = hasExplicitPages(workingDoc)
      const nextExplicit = shouldUseExplicitPages(refreshed.filter(p => p.id !== pageId), false)
      const removedPage = refreshed[idx]
      step(
        { op: 'removePage', index: idx, page: removedPage, nextExplicitPages: nextExplicit },
        { op: 'insertPage', index: idx, page: removedPage, prevExplicitPages: prevExplicit }
      )
    },
    updatePage(pageId: string, patch): boolean {
      const pages = resolveDrawingPages(workingDoc)
      const page = pages.find(p => p.id === pageId)
      if (!page) throw new Error(`页面 "${pageId}" 不存在`)
      if (patch.name === undefined || patch.name === page.name) return false
      const prevExplicit = hasExplicitPages(workingDoc)
      const preview = pages.map(p => (p.id === pageId ? { ...p, name: patch.name! } : p))
      const nextExplicit = shouldUseExplicitPages(preview, prevExplicit)
      step(
        { op: 'updatePage', pageId, prevName: page.name, nextName: patch.name, prevExplicitPages: prevExplicit, nextExplicitPages: nextExplicit },
        { op: 'updatePage', pageId, prevName: patch.name, nextName: page.name, prevExplicitPages: nextExplicit, nextExplicitPages: prevExplicit }
      )
      return true
    },
    reorderPage(pageId: string, toIndex: number): boolean {
      const pages = resolveDrawingPages(workingDoc)
      const fromIndex = pages.findIndex(p => p.id === pageId)
      if (fromIndex < 0) throw new Error(`页面 "${pageId}" 不存在`)
      const clamped = Math.max(0, Math.min(toIndex, pages.length - 1))
      if (clamped === fromIndex) return false
      step(
        { op: 'reorderPage', pageId, fromIndex, toIndex: clamped },
        { op: 'reorderPage', pageId, fromIndex: clamped, toIndex: fromIndex }
      )
      return true
    },
    setActivePage(pageId: string): boolean {
      const pages = resolveDrawingPages(workingDoc)
      if (!pages.some(p => p.id === pageId)) throw new Error(`页面 "${pageId}" 不存在`)
      const prevId = getActivePageIdOf(workingDoc)
      if (prevId === pageId) return false
      const prevExplicit = hasExplicitPages(workingDoc)
      const nextExplicit = shouldUseExplicitPages(pages, true)
      step(
        { op: 'setActivePage', prevPageId: prevId, nextPageId: pageId, prevExplicitPages: prevExplicit, nextExplicitPages: nextExplicit },
        { op: 'setActivePage', prevPageId: pageId, nextPageId: prevId, prevExplicitPages: nextExplicit, nextExplicitPages: prevExplicit }
      )
      return true
    },
    updateProject(patchOrFn): boolean {
      const raw = typeof patchOrFn === 'function' ? patchOrFn(workingDoc.project) : patchOrFn
      const diff = diffRecordChanges(
        workingDoc.project as unknown as Record<string, unknown>,
        raw as Record<string, unknown>,
        false
      )
      if (!diff) return false
      step(
        { op: 'updateProject', changes: diff.forward },
        { op: 'updateProject', changes: diff.inverse }
      )
      return true
    }
  }

  try {
    fn(tx)
    if (forwardPatches.length > 0 && hooks.length > 0) {
      for (const hook of hooks) {
        const s = summarizePatches(forwardPatches)
        hook({
          tx,
          added: s.added,
          changed: s.changed,
          removed: s.removed,
          pagesChanged: s.pagesChanged,
          projectChanged: s.projectChanged,
          patches: forwardPatches
        })
      }
    }
  } catch (err) {
    for (let i = inversePatches.length - 1; i >= 0; i--) {
      workingDoc = applyPatch(workingDoc, mIndex, inversePatches[i], false)
      applyPatchToIndex(mIndex, workingDoc, inversePatches[i])
    }
    throw err
  }

  if (forwardPatches.length === 0) return null
  inversePatches.reverse()
  const s = summarizePatches(forwardPatches)
  return {
    nextDoc: workingDoc,
    commit: {
      label,
      patches: forwardPatches,
      inverse: inversePatches,
      added: s.added,
      changed: s.changed,
      removed: s.removed,
      pagesChanged: s.pagesChanged,
      projectChanged: s.projectChanged
    }
  }
}
