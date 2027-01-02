import { getActivePageIdOf } from '#core/doc/indexBuilder'
import type { Commit, DocStore } from '#core/doc/store'
import { Group, type IObject, type Object2D } from '@/dxCanvas'
import { Creator } from '@/dxCanvas/utils'
import {
  emptyProject,
  MAX_PAGE_NAME_LENGTH,
  newId,
  type DrawingPage,
  type Project
} from '@/monitor/model'
import { DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME } from '@/monitor/pages'
import { assertBindings, visitObjects } from '@/monitor/validation'
import { syncWireConnections } from '@/shared/wireConnections'
import { resolveDrawingPages } from './commands/docController'
import { designChildren, snapshotChildren } from './design'
import type { EditorPageSlot, EditorRuntimeHost, EditorView } from './editorTypes'

export function utf8ByteLength(text: string): number {
  return new Blob([text]).size
}

export function countTreeObjects(children: IObject[]): number {
  let count = 0
  visitObjects(children, () => { count++ })
  return count
}

export function buildPageSlotCache(id: string, name: string, children: IObject[]) {
  const cachedPageJson = JSON.stringify({ id, name, children })
  return {
    cachedPageJson,
    cachedBytes: utf8ByteLength(cachedPageJson),
    cachedObjectCount: countTreeObjects(children)
  }
}

export function captureActiveTreeChildren(host: EditorRuntimeHost): IObject[] {
  const active = host.selector?.editing ? host.selector.element : null
  const editing =
    active && 'uuid' in active
      ? active instanceof Group
        ? active.children[0] ?? active
        : active
      : null
  return snapshotChildren(designChildren(host as unknown as EditorView), editing?.uuid)
}

export function prepareEditorChildren(children: IObject[]): Object2D[] {
  const prepared: Object2D[] = []
  try {
    for (const item of children) prepared.push(Creator.get(item.tag).one(item))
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

export function recomputeInactivePageTotals(host: EditorRuntimeHost): void {
  const slots = Array.isArray(host.pages) ? host.pages : []
  let bytes = 0
  let count = 0
  for (const slot of slots) {
    if (slot.id === host.activePageId) continue
    bytes += slot.cachedBytes
    count += slot.cachedObjectCount
  }
  host.inactivePagesBytes = bytes
  host.inactiveObjectCount = count
}

export function countPageObjectsFromIndex(store: DocStore, pageId: string): number {
  let count = 0
  for (const entry of store.index.byUuid.values()) {
    if (entry.pageId === pageId) count++
  }
  return count
}

export function syncEditorPageSlotsFromStore(host: EditorRuntimeHost, commit?: Commit): void {
  const store = host._docStore
  if (!store) return
  const docPages = resolveDrawingPages(store.doc)
  const activeId = getActivePageIdOf(store.doc)
  host.activePageId = activeId
  const prevById = new Map((Array.isArray(host.pages) ? host.pages : []).map(s => [s.id, s]))
  const nextSlots: EditorPageSlot[] = []
  for (const p of docPages) {
    const prev = prevById.get(p.id)
    if (prev && prev.name === p.name && prev.children === p.children) {
      nextSlots.push(prev)
      continue
    }
    if (prev && p.id === activeId && !commit?.pagesChanged && prev.name === p.name) {
      nextSlots.push({
        ...prev,
        children: p.children,
        cachedObjectCount: countPageObjectsFromIndex(store, p.id)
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
  host.pages = nextSlots
  recomputeInactivePageTotals(host)
}

export function ensureEditorPageSlots(host: EditorRuntimeHost): EditorPageSlot[] {
  if (host.projectRevision === undefined) host.projectRevision = 0
  if (host.inactivePagesBytes === undefined) host.inactivePagesBytes = 0
  if (host.inactiveObjectCount === undefined) host.inactiveObjectCount = 0
  if (!Array.isArray(host.pages) || host.pages.length === 0) {
    const children = captureActiveTreeChildren(host)
    host.pages = [{
      id: DEFAULT_MAIN_PAGE_ID,
      name: DEFAULT_MAIN_PAGE_NAME,
      children,
      ...buildPageSlotCache(DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, children)
    }]
    host.activePageId = DEFAULT_MAIN_PAGE_ID
    host.inactivePagesBytes = 0
    host.inactiveObjectCount = 0
  } else if (!host.activePageId || !host.pages.some(slot => slot.id === host.activePageId)) {
    host.activePageId = host.pages[0].id
    recomputeInactivePageTotals(host)
  }
  return host.pages
}

export function shouldSerializeMultiPage(host: EditorRuntimeHost): boolean {
  const slots = ensureEditorPageSlots(host)
  if (slots.length > 1) return true
  const only = slots[0]
  return Boolean(only && (only.id !== DEFAULT_MAIN_PAGE_ID || only.name !== DEFAULT_MAIN_PAGE_NAME))
}

export function assertInactivePagesBindings(host: EditorRuntimeHost, nextProject: Project): void {
  for (const slot of ensureEditorPageSlots(host)) {
    if (slot.id !== host.activePageId) assertBindings(slot.children, nextProject, slot.name)
  }
}

export function allocateEditorPageId(host: EditorRuntimeHost): string {
  const existing = new Set(ensureEditorPageSlots(host).map(slot => slot.id))
  let candidate = newId('page')
  while (existing.has(candidate)) candidate = newId('page')
  return candidate
}

export function makeDefaultEditorPageName(host: EditorRuntimeHost): string {
  const slots = ensureEditorPageSlots(host)
  const usedNames = new Set(slots.map(slot => slot.name))
  let n = slots.length + 1
  while (usedNames.has(`页面 ${n}`)) n++
  return `页面 ${n}`
}

export function makeDuplicateEditorPageName(host: EditorRuntimeHost, sourceName: string): string {
  const usedNames = new Set(ensureEditorPageSlots(host).map(slot => slot.name))
  const trimBase = (base: string, suffix: string) =>
    base.slice(0, Math.max(1, MAX_PAGE_NAME_LENGTH - suffix.length)).trimEnd() + suffix
  const first = trimBase(sourceName, ' 副本')
  if (!usedNames.has(first)) return first
  let index = 2
  while (usedNames.has(trimBase(sourceName, ` 副本 ${index}`))) index++
  return trimBase(sourceName, ` 副本 ${index}`)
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

export function extractLightweightRefFromRaw(items: IObject[]): IObject[] {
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

export function buildLightweightReferenceSnapshotFromDoc(doc: {
  project?: Project
  children: IObject[]
  pages?: DrawingPage[]
  activePageId?: string
}): { project: Project; children: IObject[]; pages: DrawingPage[]; multiPage: boolean } {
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
  const activeId = getActivePageIdOf(doc as Parameters<typeof getActivePageIdOf>[0])
  const pages: DrawingPage[] = doc.pages.map(p => ({
    id: p.id,
    name: p.name,
    children: p.id === activeId ? activeLite : extractLightweightRefFromRaw(p.children)
  }))
  return { project, children: activeLite, pages, multiPage: true }
}
