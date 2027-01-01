import { isPlainObject, type Drawing, type DrawingPage, type IObject, type Project } from '#core/types'
import { DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME } from '#core/doc/types'

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const STRUCTURAL_NODE_KEYS = new Set(['uuid', 'tag', 'children'])

/** 仅对传入的小块补丁值做深比较，绝不用于整页对比 */
export function deepEqualPlain(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualPlain(a[i], b[i])) return false
    }
    return true
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i]
    if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqualPlain(a[k], b[k])) return false
  }
  return true
}

/** 仅克隆外部写入的新补丁值或新节点，防止外部后续原地修改污染已提交状态 */
export function clonePlainValue<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val
  if (Array.isArray(val)) {
    const out = new Array<unknown>(val.length)
    for (let i = 0; i < val.length; i++) out[i] = clonePlainValue(val[i])
    return out as unknown as T
  }
  if (isPlainObject(val)) {
    const out: Record<string, unknown> = {}
    const keys = Object.keys(val)
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i]
      if (UNSAFE_KEYS.has(k)) continue
      const child = val[k]
      if (child !== undefined) out[k] = clonePlainValue(child)
    }
    return out as T
  }
  return val
}

/** 冻结保护：遇到已冻结子树立即 O(1) 跳过，确保 COW 更新时只冻结新分配的脊柱对象 */
export function deepFreezeDoc<T>(val: T): T {
  if (val === null || typeof val !== 'object' || Object.isFrozen(val)) return val
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) deepFreezeDoc(val[i])
    return Object.freeze(val)
  }
  if (isPlainObject(val)) {
    const keys = Object.keys(val)
    for (let i = 0; i < keys.length; i++) deepFreezeDoc(val[keys[i]])
    return Object.freeze(val)
  }
  return val
}

export function hasExplicitPages(doc: Drawing): boolean {
  return Array.isArray(doc.pages) && doc.pages.length > 0
}

export function shouldUseExplicitPages(
  pages: readonly DrawingPage[],
  preferExplicit: boolean
): boolean {
  if (pages.length > 1) return true
  const only = pages[0]
  if (!only) return false
  if (only.id !== DEFAULT_MAIN_PAGE_ID || only.name !== DEFAULT_MAIN_PAGE_NAME) return true
  return preferExplicit
}

/** 组装满足 Schema v2 单/多页键约束的规范 Drawing（未变时严格保持原引用） */
export function composeDrawingEnvelope(
  prevDoc: Drawing,
  project: Project,
  pages: readonly DrawingPage[],
  activePageId: string,
  preferExplicitPages: boolean,
  freeze = false
): Drawing {
  const activePage = pages.find(p => p.id === activePageId) ?? pages[0]
  const activeChildren = activePage ? activePage.children : []
  const explicit = shouldUseExplicitPages(pages, preferExplicitPages)

  if (!explicit) {
    if (
      !hasExplicitPages(prevDoc) &&
      prevDoc.activePageId === undefined &&
      prevDoc.project === project &&
      prevDoc.children === activeChildren
    ) {
      return freeze ? deepFreezeDoc(prevDoc) : prevDoc
    }
    const next: Drawing = { schemaVersion: 2, project, children: activeChildren }
    return freeze ? deepFreezeDoc(next) : next
  }

  if (
    hasExplicitPages(prevDoc) &&
    prevDoc.project === project &&
    prevDoc.pages === pages &&
    prevDoc.activePageId === activePage.id &&
    prevDoc.children === activeChildren
  ) {
    return freeze ? deepFreezeDoc(prevDoc) : prevDoc
  }

  const next: Drawing = {
    schemaVersion: 2,
    project,
    children: activeChildren,
    pages: pages as DrawingPage[],
    activePageId: activePage.id
  }
  return freeze ? deepFreezeDoc(next) : next
}

export function applyRecordChanges(
  record: IObject,
  changes: Readonly<Record<string, unknown>>
): IObject {
  const next: IObject = { ...record }
  for (const [key, val] of Object.entries(changes)) {
    if (UNSAFE_KEYS.has(key) || STRUCTURAL_NODE_KEYS.has(key)) continue
    if (val === undefined) delete next[key]
    else next[key] = val
  }
  return next
}

export function stripTransientFieldsInPlace<T>(node: T): T {
  if (!isPlainObject(node)) return node
  if (node.tag === 'Line' && isPlainObject(node.userData)) {
    delete (node.userData as Record<string, unknown>)._points
    delete (node.userData as Record<string, unknown>)._movePoints
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) stripTransientFieldsInPlace(node.children[i])
  }
  return node
}

function stripLineTransientUserData(val: unknown): unknown {
  if (!isPlainObject(val) || (!('_points' in val) && !('_movePoints' in val))) return val
  const copy: Record<string, unknown> = {}
  for (const k of Object.keys(val)) {
    if (k !== '_points' && k !== '_movePoints') copy[k] = val[k]
  }
  return copy
}

export function diffRecordChanges(
  prev: Record<string, unknown>,
  rawPatch: Record<string, unknown>,
  forbidStructuralNodeKeys: boolean
): { forward: Record<string, unknown>; inverse: Record<string, unknown> } | null {
  const forward: Record<string, unknown> = {}
  const inverse: Record<string, unknown> = {}
  let count = 0

  for (const [key, rawVal] of Object.entries(rawPatch)) {
    if (UNSAFE_KEYS.has(key)) throw new TypeError(`禁止写入不安全保留属性 "${key}"`)
    if (forbidStructuralNodeKeys && STRUCTURAL_NODE_KEYS.has(key)) {
      throw new Error(`禁止通过 update 直接覆写结构字段 "${key}"，请使用 insert/remove/reorder`)
    }
    const val = prev.tag === 'Line' && key === 'userData' ? stripLineTransientUserData(rawVal) : rawVal
    const hadKey = Object.prototype.hasOwnProperty.call(prev, key) && prev[key] !== undefined
    if (val === undefined) {
      if (!hadKey) continue
      forward[key] = undefined
      inverse[key] = clonePlainValue(prev[key])
      count++
    } else {
      if (hadKey && deepEqualPlain(prev[key], val)) continue
      forward[key] = clonePlainValue(val)
      inverse[key] = hadKey ? clonePlainValue(prev[key]) : undefined
      count++
    }
  }
  return count > 0 ? { forward, inverse } : null
}
