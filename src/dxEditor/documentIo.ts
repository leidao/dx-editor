import { getActivePageIdOf } from '#core/doc/indexBuilder'
import { clonePlainValue } from '#core/doc/valueUtils'
import cloneDeep from 'lodash/cloneDeep'
import isEqual from 'lodash/isEqual'
import { OrbitEvent, type IObject, type Object2D } from '@dx/canvas'
import { assertFileSize, copyProject, normalizeDocument } from '@/monitor/document'
import { ImportDiagnosticError } from '@/monitor/importDiagnostics'
import { emptyProject, MAX_FILE_BYTES, SCHEMA_VERSION, type Drawing, type DrawingPage, type Project } from '@/monitor/model'
import { readDrawingFile } from '@/monitor/openFile'
import { DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, getActiveDrawingPage, getAllDrawingPages } from '@/monitor/pages'
import { buildDrawingFromSlots } from './commands/docController'
import { snapshotChildren } from './design'
import { adoptInitialUntrackedFixtures, ensureEditorDocRuntime } from './docRuntimeController'
import type { EditorRuntimeHost } from './editorTypes'
import { EditorEvent } from './event'
import {
  buildLightweightReferenceSnapshotFromDoc,
  buildPageSlotCache,
  ensureEditorPageSlots,
  prepareEditorChildren,
  recomputeInactivePageTotals,
  shouldSerializeMultiPage,
  syncEditorPageSlotsFromStore,
  utf8ByteLength
} from './pageSlotUtils'

export function replaceEditorChildren(host: EditorRuntimeHost, children: Object2D[]): void {
  host.locateHighlight?.clear()
  host.overlayLayer?.clearAll()
  ensureEditorDocRuntime(host)
  const canonical = snapshotChildren(children)
  host._sceneSync!.mountPage(host.activePageId, canonical, children)
  host.renderTree(false)
}

export function serializeEditorWithActiveSnapshot(
  host: EditorRuntimeHost,
  activeSnapshot: { schemaVersion: 2; project: Project; children: IObject[] }
): string {
  if (!shouldSerializeMultiPage(host)) {
    const json = JSON.stringify(activeSnapshot)
    assertFileSize(json)
    return json
  }
  const slots = ensureEditorPageSlots(host)
  const activeId = host.activePageId
  const activeSlot = slots.find(slot => slot.id === activeId) ?? slots[0]
  const projectJson = JSON.stringify(activeSnapshot.project)
  const childrenJson = JSON.stringify(activeSnapshot.children)
  const activePageJson = `{"id":${JSON.stringify(activeSlot.id)},"name":${JSON.stringify(activeSlot.name)},"children":${childrenJson}}`
  const envelopeOverhead =
    `{"schemaVersion":${SCHEMA_VERSION},"project":,"children":,"pages":[],"activePageId":${JSON.stringify(activeId)}}`.length +
    Math.max(0, slots.length - 1)
  const activeUpperUtf8 =
    (projectJson.length + childrenJson.length + activePageJson.length + envelopeOverhead) * 3
  if (activeUpperUtf8 + (host.inactivePagesBytes ?? 0) > MAX_FILE_BYTES) {
    const exactActiveBytes =
      utf8ByteLength(projectJson) +
      utf8ByteLength(childrenJson) +
      utf8ByteLength(activePageJson) +
      envelopeOverhead
    if (exactActiveBytes + (host.inactivePagesBytes ?? 0) > MAX_FILE_BYTES) {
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

export function getEditorLightweightReferenceSnapshot(host: EditorRuntimeHost): {
  project: Project
  children: IObject[]
  pages: DrawingPage[]
  multiPage: boolean
} {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  return buildLightweightReferenceSnapshotFromDoc(host._docStore!.doc)
}

export function getEditorDocument(host: EditorRuntimeHost): Drawing {
  if (typeof host.ensureDocRuntime !== 'function') {
    const mockChildren = snapshotChildren(
      (host.tree?.children ?? []).filter((item: Object2D) => item !== host.pasteData)
    )
    return {
      schemaVersion: SCHEMA_VERSION,
      project: cloneDeep(host.project ?? emptyProject()),
      children: mockChildren
    }
  }
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  const doc = host._docStore!.doc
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

export function updateEditorProject(host: EditorRuntimeHost, next: Project, label = '修改工程信息'): void {
  ensureEditorDocRuntime(host)
  adoptInitialUntrackedFixtures(host)
  const project = copyProject(next)
  if (isEqual(project, host._docStore!.doc.project)) return
  host.transact(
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

export function exportEditorJson(host: EditorRuntimeHost, children: IObject[]): void {
  const prepared = prepareEditorChildren(children)
  const canonical = snapshotChildren(prepared)
  ensureEditorDocRuntime(host)
  const activeId = getActivePageIdOf(host._docStore!.doc)
  const nextDoc = buildDrawingFromSlots(
    host.project ?? host._docStore!.doc.project,
    Array.isArray(host.pages) ? host.pages : [],
    activeId,
    canonical
  )
  host.settlePendingInteraction(true)
  host._activeStopDepth = 0
  host._docStore!.resetDoc(nextDoc)
  host._docValidator!.resetFromIndex(host._docStore!.doc, host._docStore!.index)
  host.locateHighlight?.clear()
  host.overlayLayer?.clearAll()
  host._sceneSync!.mountPage(activeId, canonical, prepared)
  syncEditorPageSlotsFromStore(host)
  host.renderTree(false)
}

export function stageEditorDocument(host: EditorRuntimeHost, drawing: Drawing): Object2D[] {
  const { project } = drawing
  if (!Array.isArray(drawing.pages) || drawing.pages.length === 0) {
    const prepared = prepareEditorChildren(drawing.children)
    try {
      assertFileSize(JSON.stringify({ schemaVersion: SCHEMA_VERSION, project, children: snapshotChildren(prepared) }))
      return prepared
    } catch (error) {
      for (const node of prepared) node.destroy()
      throw error
    }
  }
  const activePage = getActiveDrawingPage(drawing)
  const prepared = prepareEditorChildren(activePage.children)
  try {
    const activeCanonical = snapshotChildren(prepared)
    const canonicalPages: DrawingPage[] = getAllDrawingPages(drawing).map(page => {
      if (page.id === activePage.id) return { id: page.id, name: page.name, children: activeCanonical }
      const tempNodes = prepareEditorChildren(page.children)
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
      : { schemaVersion: SCHEMA_VERSION, project, children: activeCanonical, pages: canonicalPages, activePageId: activePage.id }
    assertFileSize(JSON.stringify(candidate))
    ;(host.stagedPages ??= new WeakMap()).set(prepared, canonicalPages)
    return prepared
  } catch (error) {
    for (const node of prepared) node.destroy()
    throw error
  }
}

export function applyEditorDocument(
  host: EditorRuntimeHost,
  prepared: Object2D[],
  project: Project,
  drawing?: Drawing
): void {
  host.settlePendingInteraction(true)
  host.locateHighlight?.clear()
  host.overlayLayer?.clearAll()
  host.generation = (host.generation ?? 0) + 1
  host.documentGeneration = (host.documentGeneration ?? 0) + 1
  if (host.tool?.toolMap?.has('operationGraph')) host.tool.setActiveTool('operationGraph')
  host.selector?.cancel?.()
  if (host.selector) host.selector.hoverTarget = null
  if (host.pasteData?.children.length) {
    const staleClipboard = [...host.pasteData.children]
    host.pasteData.clear()
    for (const node of staleClipboard) node.destroy()
    host.dispatchEvent(EditorEvent.PASTE_CHANGE, new EditorEvent('reset'))
  }
  host.project = project
  host.projectRevision = (host.projectRevision ?? 0) + 1

  const stagedCanonical = host.stagedPages?.get(prepared)
  host.stagedPages?.delete(prepared)
  const activeChildren = snapshotChildren(prepared)
  if (stagedCanonical && stagedCanonical.length > 0) {
    host.pages = stagedCanonical.map(page => ({
      id: page.id,
      name: page.name,
      children: page.children,
      ...buildPageSlotCache(page.id, page.name, page.children)
    }))
    host.activePageId =
      drawing?.activePageId && stagedCanonical.some(page => page.id === drawing.activePageId)
        ? drawing.activePageId
        : stagedCanonical[0].id
  } else if (drawing && Array.isArray(drawing.pages) && drawing.pages.length > 0) {
    const activePage = getActiveDrawingPage(drawing)
    host.pages = drawing.pages.map(page => {
      const children = page.id === activePage.id ? activeChildren : cloneDeep(page.children)
      return { id: page.id, name: page.name, children, ...buildPageSlotCache(page.id, page.name, children) }
    })
    host.activePageId = activePage.id
  } else {
    host.pages = [{ id: DEFAULT_MAIN_PAGE_ID, name: DEFAULT_MAIN_PAGE_NAME, children: activeChildren, ...buildPageSlotCache(DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, activeChildren) }]
    host.activePageId = DEFAULT_MAIN_PAGE_ID
  }
  recomputeInactivePageTotals(host)

  ensureEditorDocRuntime(host)
  const nextDoc = buildDrawingFromSlots(project, host.pages, host.activePageId, activeChildren)
  host.settlePendingInteraction(true)
  host._activeStopDepth = 0
  host._docStore!.resetDoc(nextDoc)
  host._docValidator!.resetFromIndex(host._docStore!.doc, host._docStore!.index)
  host._sceneSync!.mountPage(host.activePageId, activeChildren, prepared)
  syncEditorPageSlotsFromStore(host)
  host.renderTree(false)
  host.documentSession?.markSaved()
  host.history?.reset?.()
  if (host.keyboard) {
    if (prepared.length) host.keyboard.hotkeys.showAll()
    else {
      host.fitToWindow = false
      host.camera.zoom = 1
      host.camera.position.set(0, 0)
      host.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
    }
  }
  host.render()
  host.dispatchEvent(EditorEvent.PAGE_CHANGE, new EditorEvent('page'))
}

export async function openEditorFile(host: EditorRuntimeHost, file: File, signal: AbortSignal): Promise<void> {
  const generation = host.generation
  const stale = () => signal.aborted || generation !== host.generation || host.suspended
  let drawing: Drawing
  try {
    drawing = await readDrawingFile(file, signal)
  } catch (error) {
    if (stale()) return
    throw error
  }
  if (stale()) return
  const prepared = stageEditorDocument(host, drawing)
  host.settlePendingInteraction(false)
  if ((await host.documentSession.confirmDiscard()) && !stale()) {
    applyEditorDocument(host, prepared, drawing.project, drawing)
  } else {
    for (const node of prepared) node.destroy()
  }
}

export function importEditorJson(host: EditorRuntimeHost, data: unknown): void {
  const drawing = normalizeDocument(data)
  applyEditorDocument(host, stageEditorDocument(host, drawing), drawing.project, drawing)
}
