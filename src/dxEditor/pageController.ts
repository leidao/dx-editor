import cloneDeep from 'lodash/cloneDeep'
import { OrbitEvent } from '@dx/canvas'
import { assertObjectCount } from '@/monitor/document'
import { ImportDiagnosticError } from '@/monitor/importDiagnostics'
import { MAX_PAGE_NAME_LENGTH, MAX_PAGES, type DrawingPage } from '@/monitor/model'
import { clonePageWithFreshUuids, normalizePageName } from '@/monitor/pages'
import { resolveDrawingPages } from './commands/docController'
import { adoptInitialUntrackedFixtures, ensureEditorDocRuntime } from './docRuntimeController'
import type { EditorPageSummary, EditorRuntimeHost, PageCameraState } from './editorTypes'
import { EditorEvent } from './event'
import {
  allocateEditorPageId,
  assertInactivePagesBindings,
  buildPageSlotCache,
  countPageObjectsFromIndex,
  ensureEditorPageSlots,
  makeDefaultEditorPageName,
  makeDuplicateEditorPageName,
  prepareEditorChildren,
  recomputeInactivePageTotals,
  shouldSerializeMultiPage
} from './pageSlotUtils'

export { assertInactivePagesBindings, ensureEditorPageSlots, shouldSerializeMultiPage }

export function getEditorPages(host: EditorRuntimeHost): DrawingPage[] {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  return resolveDrawingPages(host._docStore!.doc).map(page => ({
    id: page.id,
    name: page.name,
    children: cloneDeep(page.children)
  }))
}

export function getEditorPageSummaries(host: EditorRuntimeHost): EditorPageSummary[] {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  const store = host._docStore!
  return resolveDrawingPages(store.doc).map(page => ({
    id: page.id,
    name: page.name,
    objectCount: countPageObjectsFromIndex(store, page.id)
  }))
}

function dispatchPageMutationEvents(host: EditorRuntimeHost): void {
  host.dispatchEvent(EditorEvent.PAGE_CHANGE, new EditorEvent('page'))
  host.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('page'))
}

export function switchEditorPage(host: EditorRuntimeHost, nextPageId: string): boolean {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  if (!ensureEditorPageSlots(host).some(slot => slot.id === nextPageId)) {
    const message = `页面「${nextPageId}」不存在`
    throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'activePageId', message }], 'schema')
  }
  if (nextPageId === host.activePageId) return true

  host.settlePendingInteraction(false)
  host.locateHighlight?.clear()
  host.overlayLayer?.clearAll()
  host.generation = (host.generation ?? 0) + 1

  const freshSlots = ensureEditorPageSlots(host)
  const targetSlot = freshSlots.find(slot => slot.id === nextPageId)
  if (!targetSlot) {
    const message = `页面「${nextPageId}」不存在`
    throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'activePageId', message }], 'schema')
  }

  const currentSlot = freshSlots.find(slot => slot.id === host.activePageId) ?? freshSlots[0]
  const pageAChildren = host._docStore!.doc.children
  const pageACamera: PageCameraState | undefined = host.camera
    ? { x: host.camera.position.x, y: host.camera.position.y, zoom: host.camera.zoom, fitToWindow: Boolean(host.fitToWindow) }
    : currentSlot.camera
  const pageAHistory = host.history?.exportSlot(host.projectRevision ?? 0)

  const prepared = prepareEditorChildren(targetSlot.children)
  currentSlot.children = pageAChildren
  currentSlot.camera = pageACamera
  currentSlot.historySlot = pageAHistory
  Object.assign(currentSlot, buildPageSlotCache(currentSlot.id, currentSlot.name, pageAChildren))

  host.vertexEditor?.cancel?.()
  host.selector?.cancel?.()
  if (host.selector) host.selector.hoverTarget = null
  host.locateHighlight?.clear()
  host._sceneSync!.mountPage(targetSlot.id, targetSlot.children, prepared)
  const prevCtx = host._txContext
  host._txContext = { interactive: false, suppressUiEvents: true }
  try {
    host._docStore!.transact('切换页面', tx => tx.setActivePage(targetSlot.id))
  } finally {
    host._txContext = prevCtx
  }
  host.activePageId = targetSlot.id
  recomputeInactivePageTotals(host)

  if (host.camera) {
    if (targetSlot.camera) {
      host.fitToWindow = targetSlot.camera.fitToWindow
      host.camera.zoom = targetSlot.camera.zoom
      host.camera.position.set(targetSlot.camera.x, targetSlot.camera.y)
      host.orbitControler?.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
    } else if (prepared.length > 0 && host.keyboard?.hotkeys) {
      host.keyboard.hotkeys.showAll()
    } else {
      host.fitToWindow = false
      host.camera.zoom = 1
      host.camera.position.set(0, 0)
      host.orbitControler?.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
    }
  }

  if (host.history) host.history.restoreSlot(targetSlot.historySlot, host.projectRevision ?? 0)
  else host._docStore!.clearHistory()

  host.render?.()
  host.dispatchEvent(EditorEvent.PAGE_CHANGE, new EditorEvent('page'))
  host.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  return true
}

export function addEditorPage(host: EditorRuntimeHost, name?: string): DrawingPage {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  if (ensureEditorPageSlots(host).length >= MAX_PAGES) {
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
  host.settlePendingInteraction(false)
  ensureEditorPageSlots(host)
  const pageName = normalizedExplicit ?? makeDefaultEditorPageName(host)
  const newPageId = allocateEditorPageId(host)
  const savedHistory = host._docStore!.exportHistory()
  host.transact('新增页面', tx => tx.insertPage({ id: newPageId, name: pageName, children: [] }), {
    rethrow: true,
    suppressUiEvents: true
  })
  host._docStore!.restoreHistory(savedHistory)
  switchEditorPage(host, newPageId)
  host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('page'))
  return { id: newPageId, name: pageName, children: [] }
}

export function renameEditorPage(host: EditorRuntimeHost, pageId: string, name: string): DrawingPage {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  if (!ensureEditorPageSlots(host).some(item => item.id === pageId)) {
    const message = `页面「${pageId}」不存在`
    throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
  }
  const validName = normalizePageName(name)
  if (!validName) {
    const message = `页面名称必填，最长 ${MAX_PAGE_NAME_LENGTH} 字且不能包含控制字符`
    throw new ImportDiagnosticError(message, [{ code: 'INVALID_PAGE_NAME', path: 'pages.name', message }], 'schema')
  }
  host.settlePendingInteraction(false)
  const freshSlot = ensureEditorPageSlots(host).find(item => item.id === pageId)!
  if (freshSlot.name === validName) {
    return { id: freshSlot.id, name: freshSlot.name, children: cloneDeep(freshSlot.children) }
  }
  const savedHistory = host._docStore!.exportHistory()
  host.transact('重命名页面', tx => tx.updatePage(pageId, { name: validName }), { rethrow: true, suppressUiEvents: true })
  host._docStore!.restoreHistory(savedHistory)
  const updated = ensureEditorPageSlots(host).find(item => item.id === pageId)!
  dispatchPageMutationEvents(host)
  return { id: updated.id, name: updated.name, children: cloneDeep(updated.children) }
}

export function duplicateEditorPage(host: EditorRuntimeHost, pageId: string): DrawingPage {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  const initialSlots = ensureEditorPageSlots(host)
  if (initialSlots.length >= MAX_PAGES) {
    const message = `工程页面数量不能超过 ${MAX_PAGES} 页`
    throw new ImportDiagnosticError(message, [{ code: 'TOO_MANY_PAGES', path: 'pages', message }], 'schema')
  }
  if (!initialSlots.some(slot => slot.id === pageId)) {
    const message = `页面「${pageId}」不存在`
    throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
  }
  host.settlePendingInteraction(false)
  const freshSlots = ensureEditorPageSlots(host)
  const sourceIdx = freshSlots.findIndex(slot => slot.id === pageId)
  const sourceSlot = freshSlots[sourceIdx]
  assertObjectCount(sourceSlot.children, host._docStore!.index.byUuid.size)

  const cloned = clonePageWithFreshUuids(
    { id: sourceSlot.id, name: sourceSlot.name, children: sourceSlot.children },
    new Set(host._docStore!.index.byUuid.keys()),
    allocateEditorPageId(host),
    makeDuplicateEditorPageName(host, sourceSlot.name)
  )
  const sourceCamera: PageCameraState | undefined =
    pageId === host.activePageId && host.camera
      ? { x: host.camera.position.x, y: host.camera.position.y, zoom: host.camera.zoom, fitToWindow: Boolean(host.fitToWindow) }
      : sourceSlot.camera ? { ...sourceSlot.camera } : undefined

  const savedHistory = host._docStore!.exportHistory()
  host.transact('复制页面', tx => tx.insertPage({ id: cloned.id, name: cloned.name, children: cloned.children }, { index: sourceIdx + 1 }), {
    rethrow: true,
    suppressUiEvents: true
  })
  host._docStore!.restoreHistory(savedHistory)
  const insertedSlot = ensureEditorPageSlots(host).find(s => s.id === cloned.id)
  if (insertedSlot) insertedSlot.camera = sourceCamera
  switchEditorPage(host, cloned.id)
  host.dispatchEvent(EditorEvent.HISTORY_CHANGE, new EditorEvent('page'))
  return { id: cloned.id, name: cloned.name, children: cloneDeep(cloned.children) }
}

export function setEditorHomePage(host: EditorRuntimeHost, pageId: string): void {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  if (ensureEditorPageSlots(host).findIndex(slot => slot.id === pageId) < 0) {
    const message = `页面「${pageId}」不存在`
    throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
  }
  host.settlePendingInteraction(false)
  if (ensureEditorPageSlots(host).findIndex(slot => slot.id === pageId) <= 0) return
  const savedHistory = host._docStore!.exportHistory()
  host.transact('设为主页', tx => tx.reorderPage(pageId, 0), { rethrow: true, suppressUiEvents: true })
  host._docStore!.restoreHistory(savedHistory)
  dispatchPageMutationEvents(host)
}

export function deleteEditorPage(host: EditorRuntimeHost, pageId: string): void {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  const initialSlots = ensureEditorPageSlots(host)
  if (initialSlots.length <= 1) {
    const message = '工程至少需要保留 1 个页面，无法删除最后一页'
    throw new ImportDiagnosticError(message, [{ code: 'LAST_PAGE_PROTECTED', path: 'pages', message }], 'schema')
  }
  if (!initialSlots.some(slot => slot.id === pageId)) {
    const message = `页面「${pageId}」不存在`
    throw new ImportDiagnosticError(message, [{ code: 'PAGE_NOT_FOUND', path: 'pages', message }], 'schema')
  }
  host.settlePendingInteraction(false)
  const freshSlots = ensureEditorPageSlots(host)
  const freshIdx = freshSlots.findIndex(slot => slot.id === pageId)
  if (pageId === host.activePageId) switchEditorPage(host, freshSlots[freshIdx > 0 ? freshIdx - 1 : 1].id)
  const savedHistory = host._docStore!.exportHistory()
  const strippedPages = new Set<string>()
  host.transact('删除页面', tx => {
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
  }, { rethrow: true, suppressUiEvents: true })
  for (const slot of ensureEditorPageSlots(host)) {
    if (strippedPages.has(slot.id)) slot.historySlot = undefined
  }
  if (strippedPages.has(host.activePageId)) host.history?.reset()
  else host._docStore!.restoreHistory(savedHistory)
  host.render?.()
  dispatchPageMutationEvents(host)
}
