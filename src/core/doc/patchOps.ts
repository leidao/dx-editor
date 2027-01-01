import type { Drawing, DrawingPage, IObject, Project } from '#core/types'
import { getActivePageIdOf, resolveDrawingPages } from '#core/doc/indexBuilder'
import type { DocIndex, DocNodeEntry, Patch } from '#core/doc/types'
import {
  applyRecordChanges,
  clonePlainValue,
  composeDrawingEnvelope,
  deepEqualPlain,
  deepFreezeDoc,
  diffRecordChanges,
  hasExplicitPages,
  shouldUseExplicitPages,
  stripTransientFieldsInPlace
} from '#core/doc/valueUtils'

export {
  applyRecordChanges,
  clonePlainValue,
  composeDrawingEnvelope,
  deepEqualPlain,
  deepFreezeDoc,
  diffRecordChanges,
  hasExplicitPages,
  shouldUseExplicitPages,
  stripTransientFieldsInPlace
}

function buildAncestorChain(index: DocIndex, parentUuid: string | null): DocNodeEntry[] {
  const chain: DocNodeEntry[] = []
  let curr = parentUuid
  while (curr !== null) {
    const entry = index.byUuid.get(curr)
    if (!entry) throw new Error(`父容器节点 "${curr}" 不存在`)
    chain.push(entry)
    curr = entry.parentUuid
  }
  chain.reverse()
  return chain
}

function replacePageChildrenViaSpine(
  pageChildren: readonly IObject[],
  chain: readonly DocNodeEntry[],
  mutateLeafList: (leafChildren: readonly IObject[]) => IObject[]
): IObject[] {
  if (chain.length === 0) return mutateLeafList(pageChildren)
  const replaceAtDepth = (list: readonly IObject[], depth: number): IObject[] => {
    const anc = chain[depth]
    const idx =
      list[anc.index]?.uuid === anc.record.uuid
        ? anc.index
        : list.findIndex(item => item.uuid === anc.record.uuid)
    if (idx < 0) throw new Error(`父容器 "${anc.record.uuid}" 在页面树中未命中`)
    const target = list[idx]
    const prevNested = Array.isArray(target.children) ? target.children : []
    const nextNested =
      depth === chain.length - 1 ? mutateLeafList(prevNested) : replaceAtDepth(prevNested, depth + 1)
    if (nextNested === prevNested) return list as IObject[]
    const nextList = list.slice()
    nextList[idx] = { ...target, children: nextNested }
    return nextList
  }
  return replaceAtDepth(pageChildren, 0)
}

function updatePageInList(
  pages: readonly DrawingPage[],
  pageId: string,
  nextChildren: IObject[]
): DrawingPage[] {
  const idx = pages.findIndex(p => p.id === pageId)
  if (idx < 0) throw new Error(`页面 "${pageId}" 不存在`)
  if (pages[idx].children === nextChildren) return pages as DrawingPage[]
  const nextPages = pages.slice()
  nextPages[idx] = { ...pages[idx], children: nextChildren }
  return nextPages
}

/** 结构共享（Copy-On-Write）应用单条 Patch，未触碰页面与未触碰图元严格保持 === 引用 */
export function applyPatch(doc: Drawing, index: DocIndex, patch: Patch, freeze = false): Drawing {
  const pages = resolveDrawingPages(doc)
  const activeId = getActivePageIdOf(doc)
  const explicit = hasExplicitPages(doc)

  switch (patch.op) {
    case 'update': {
      const entry = index.byUuid.get(patch.uuid)
      if (!entry) throw new Error(`节点 "${patch.uuid}" 不存在`)
      const page = pages.find(p => p.id === patch.pageId)
      if (!page) throw new Error(`页面 "${patch.pageId}" 不存在`)
      const chain = buildAncestorChain(index, entry.parentUuid)
      const nextChildren = replacePageChildrenViaSpine(page.children, chain, list => {
        const idx =
          list[entry.index]?.uuid === patch.uuid
            ? entry.index
            : list.findIndex(n => n.uuid === patch.uuid)
        if (idx < 0) throw new Error(`节点 "${patch.uuid}" 未命中`)
        const nextList = list.slice()
        nextList[idx] = applyRecordChanges(list[idx], patch.changes)
        return nextList
      })
      return composeDrawingEnvelope(
        doc,
        doc.project,
        updatePageInList(pages, patch.pageId, nextChildren),
        activeId,
        explicit,
        freeze
      )
    }
    case 'insert': {
      const page = pages.find(p => p.id === patch.pageId)
      if (!page) throw new Error(`页面 "${patch.pageId}" 不存在`)
      const chain = buildAncestorChain(index, patch.parentUuid)
      const nextChildren = replacePageChildrenViaSpine(page.children, chain, list => {
        const nextList = list.slice()
        nextList.splice(Math.max(0, Math.min(patch.index, nextList.length)), 0, patch.node)
        return nextList
      })
      return composeDrawingEnvelope(
        doc,
        doc.project,
        updatePageInList(pages, patch.pageId, nextChildren),
        activeId,
        explicit,
        freeze
      )
    }
    case 'remove': {
      const page = pages.find(p => p.id === patch.pageId)
      if (!page) throw new Error(`页面 "${patch.pageId}" 不存在`)
      const chain = buildAncestorChain(index, patch.parentUuid)
      const nextChildren = replacePageChildrenViaSpine(page.children, chain, list => {
        const idx =
          list[patch.index]?.uuid === patch.node.uuid
            ? patch.index
            : list.findIndex(n => n.uuid === patch.node.uuid)
        if (idx < 0) throw new Error(`待移除节点 "${patch.node.uuid}" 未命中`)
        const nextList = list.slice()
        nextList.splice(idx, 1)
        return nextList
      })
      return composeDrawingEnvelope(
        doc,
        doc.project,
        updatePageInList(pages, patch.pageId, nextChildren),
        activeId,
        explicit,
        freeze
      )
    }
    case 'reorder': {
      const page = pages.find(p => p.id === patch.pageId)
      if (!page) throw new Error(`页面 "${patch.pageId}" 不存在`)
      if (patch.fromParentUuid === patch.toParentUuid) {
        const chain = buildAncestorChain(index, patch.fromParentUuid)
        const nextChildren = replacePageChildrenViaSpine(page.children, chain, list => {
          const nextList = list.slice()
          const [moved] = nextList.splice(patch.fromIndex, 1)
          nextList.splice(patch.toIndex, 0, moved)
          return nextList
        })
        return composeDrawingEnvelope(
          doc,
          doc.project,
          updatePageInList(pages, patch.pageId, nextChildren),
          activeId,
          explicit,
          freeze
        )
      }
      const movedNode = index.byUuid.get(patch.uuid)?.record
      if (!movedNode) throw new Error(`重排节点 "${patch.uuid}" 不存在`)
      const fromChain = buildAncestorChain(index, patch.fromParentUuid)
      const afterRemove = replacePageChildrenViaSpine(page.children, fromChain, list => {
        const nextList = list.slice()
        nextList.splice(patch.fromIndex, 1)
        return nextList
      })
      const toChain = buildAncestorChain(index, patch.toParentUuid)
      const afterInsert = replacePageChildrenViaSpine(afterRemove, toChain, list => {
        const nextList = list.slice()
        nextList.splice(Math.max(0, Math.min(patch.toIndex, nextList.length)), 0, movedNode)
        return nextList
      })
      return composeDrawingEnvelope(
        doc,
        doc.project,
        updatePageInList(pages, patch.pageId, afterInsert),
        activeId,
        explicit,
        freeze
      )
    }
    case 'insertPage': {
      const nextPages = pages.slice()
      nextPages.splice(Math.max(0, Math.min(patch.index, nextPages.length)), 0, patch.page)
      return composeDrawingEnvelope(doc, doc.project, nextPages, activeId, true, freeze)
    }
    case 'removePage': {
      const nextPages = pages.slice()
      const idx =
        nextPages[patch.index]?.id === patch.page.id
          ? patch.index
          : nextPages.findIndex(p => p.id === patch.page.id)
      if (idx < 0) throw new Error(`待删除页面 "${patch.page.id}" 未命中`)
      nextPages.splice(idx, 1)
      const nextActive = nextPages.some(p => p.id === activeId) ? activeId : nextPages[0].id
      return composeDrawingEnvelope(doc, doc.project, nextPages, nextActive, patch.nextExplicitPages, freeze)
    }
    case 'updatePage': {
      const idx = pages.findIndex(p => p.id === patch.pageId)
      if (idx < 0) throw new Error(`页面 "${patch.pageId}" 不存在`)
      const nextPages = pages.slice()
      nextPages[idx] = { ...pages[idx], name: patch.nextName }
      return composeDrawingEnvelope(doc, doc.project, nextPages, activeId, patch.nextExplicitPages, freeze)
    }
    case 'reorderPage': {
      const nextPages = pages.slice()
      const [moved] = nextPages.splice(patch.fromIndex, 1)
      nextPages.splice(patch.toIndex, 0, moved)
      return composeDrawingEnvelope(doc, doc.project, nextPages, activeId, explicit, freeze)
    }
    case 'setActivePage':
      return composeDrawingEnvelope(doc, doc.project, pages, patch.nextPageId, patch.nextExplicitPages, freeze)
    case 'updateProject': {
      const nextProject = applyRecordChanges(
        doc.project as unknown as IObject,
        patch.changes
      ) as unknown as Project
      return composeDrawingEnvelope(doc, nextProject, pages, activeId, explicit, freeze)
    }
  }
}
