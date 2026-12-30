import {
  ImportDiagnosticError,
  type ImportDiagnosticIssue
} from '@/monitor/importDiagnostics'
import {
  CUSTOM_SYMBOL_PACK_FORMAT,
  CUSTOM_SYMBOL_PACK_VERSION,
  MAX_CUSTOM_SYMBOLS,
  MAX_LIBRARY_BYTES,
  MAX_SYMBOL_NAME_LENGTH,
  createCustomSymbolId,
  parseCustomSymbolPack,
  utf8ByteLength,
  validateCustomSymbolDef,
  type CustomSymbolDef,
  type CustomSymbolPack
} from './schema'

export const CUSTOM_SYMBOLS_STORAGE_KEY = 'dx-editor-custom-symbols-v1'
export const CUSTOM_SYMBOLS_CORRUPT_KEY = 'dx-editor-custom-symbols-corrupt-v1'

export type SymbolConflictStrategy = 'skip' | 'keepBoth' | 'overwrite'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

export type LoadSymbolLibraryResult = {
  symbols: CustomSymbolDef[]
  recoveredFromCorrupt: boolean
}

export type StoreWriteErrorCode =
  | 'INVALID_SYMBOL'
  | 'DUPLICATE_NAME'
  | 'TOO_MANY_SYMBOLS'
  | 'LIBRARY_TOO_LARGE'
  | 'QUOTA_EXCEEDED'
  | 'STORAGE_UNAVAILABLE'

export type UpsertCustomSymbolResult =
  | {
      ok: true
      action: 'added' | 'updated' | 'overwritten' | 'skipped'
      symbol: CustomSymbolDef
      symbols: CustomSymbolDef[]
    }
  | {
      ok: false
      code: StoreWriteErrorCode
      message: string
      issues?: ImportDiagnosticIssue[]
    }

export type RemoveCustomSymbolResult =
  | {
      ok: true
      removed: boolean
      symbols: CustomSymbolDef[]
    }
  | {
      ok: false
      code: StoreWriteErrorCode
      message: string
    }

export type ImportSymbolPackResult = {
  ok: boolean
  imported: number
  skipped: number
  overwritten: number
  failed: number
  issues: ImportDiagnosticIssue[]
  message?: string
  symbols: CustomSymbolDef[]
}

type StoreListener = () => void
const listeners = new Set<StoreListener>()
let sessionCorruptRecovered = false

export function hasPendingCorruptRecoveryNotice(): boolean {
  return sessionCorruptRecovered
}

export function dismissCorruptRecoveryNotice(): void {
  if (!sessionCorruptRecovered) return
  sessionCorruptRecovered = false
  notifyListeners()
}

/**
 * 读取本地图元库损坏时自动备份的原始文本（只读导出/诊断，不提供绕过 parseCustomSymbolPack 的回写后门）。
 */
export function readCorruptSymbolBackup(explicitStorage?: StorageLike): string | null {
  const storage = resolveStorage(explicitStorage)
  if (!storage) return null
  try {
    const raw = storage.getItem(CUSTOM_SYMBOLS_CORRUPT_KEY)
    return typeof raw === 'string' && raw.length > 0 ? raw : null
  } catch {
    return null
  }
}

/**
 * 清理本地图元库损坏备份键并同步清除恢复提示态。
 */
export function clearCorruptSymbolBackup(explicitStorage?: StorageLike): void {
  const storage = resolveStorage(explicitStorage)
  if (!storage) return
  try {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(CUSTOM_SYMBOLS_CORRUPT_KEY)
    } else {
      storage.setItem(CUSTOM_SYMBOLS_CORRUPT_KEY, '')
    }
  } catch {
    // 忽略受限存储环境清理异常
  }
  if (!explicitStorage && sessionCorruptRecovered) {
    sessionCorruptRecovered = false
  }
  notifyListeners()
}

export function subscribeCustomSymbols(listener: StoreListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener()
  }
}

function resolveStorage(explicit?: StorageLike): StorageLike | null {
  if (explicit) return explicit
  try {
    if (typeof globalThis.localStorage !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    // 隐私模式或受限沙箱可能禁止读取 globalThis.localStorage
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // 忽略受限环境异常
  }
  return null
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const err = error as { name?: unknown; code?: unknown; message?: unknown }
  if (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    err.code === 22 ||
    err.code === 1014
  ) {
    return true
  }
  return typeof err.message === 'string' && /quota/i.test(err.message)
}

function normalizeSymbolName(name: string): string {
  return name.trim()
}

/**
 * 为重名图元生成带递增数字后缀的唯一名称（如「阀门」->「阀门 (2)」->「阀门 (3)」）。
 */
export function allocateUniqueSymbolName(
  baseName: string,
  existingNames: ReadonlySet<string> | readonly string[]
): string {
  const nameSet = new Set(Array.from(existingNames, normalizeSymbolName))
  const trimmed = normalizeSymbolName(baseName) || '自定义图元'
  if (!nameSet.has(trimmed) && trimmed.length <= MAX_SYMBOL_NAME_LENGTH) {
    return trimmed
  }
  const stem = trimmed.replace(/\s+\(\d+\)$/, '').trim() || '自定义图元'
  let index = 2
  while (true) {
    const suffix = ` (${index})`
    const maxStemLen = Math.max(1, MAX_SYMBOL_NAME_LENGTH - suffix.length)
    const candidate = `${stem.slice(0, maxStemLen)}${suffix}`
    if (!nameSet.has(candidate)) return candidate
    index += 1
  }
}

/**
 * 将自定义图元列表序列化为标准可分享 JSON 图元包（导出前逐条过沙箱校验）。
 */
export function serializeCustomSymbolPack(symbols: readonly CustomSymbolDef[]): string {
  if (!Array.isArray(symbols) || symbols.length > MAX_CUSTOM_SYMBOLS) {
    throw new ImportDiagnosticError(
      `自定义图元数量不能超过 ${MAX_CUSTOM_SYMBOLS} 个`,
      [{ code: 'TOO_MANY_SYMBOLS', path: 'symbols', message: `自定义图元数量不能超过 ${MAX_CUSTOM_SYMBOLS} 个` }],
      'schema'
    )
  }
  const cleanSymbols = symbols.map((item, idx) => {
    try {
      return validateCustomSymbolDef(item)
    } catch (error) {
      if (error instanceof ImportDiagnosticError) throw error
      const message = `第 ${idx + 1} 个自定义图元校验失败`
      throw new ImportDiagnosticError(message, [{ code: 'INVALID_SYMBOL', path: `symbols[${idx}]`, message }], 'schema')
    }
  })
  const pack: CustomSymbolPack = {
    format: CUSTOM_SYMBOL_PACK_FORMAT,
    version: CUSTOM_SYMBOL_PACK_VERSION,
    symbols: cleanSymbols
  }
  return JSON.stringify(pack, null, 2)
}

function serializeCompactLibrary(symbols: readonly CustomSymbolDef[]): string {
  const pack: CustomSymbolPack = {
    format: CUSTOM_SYMBOL_PACK_FORMAT,
    version: CUSTOM_SYMBOL_PACK_VERSION,
    symbols: [...symbols]
  }
  return JSON.stringify(pack)
}

/**
 * 启动/读取本地自定义图元库：
 * 若遇到截断 JSON、结构损坏或非法图元，尽力备份原始串至 corrupt 键（try/catch 防配额满）并安全回退空数组 + { recoveredFromCorrupt: true }。
 */
export function loadCustomSymbolLibrary(explicitStorage?: StorageLike): LoadSymbolLibraryResult {
  const storage = resolveStorage(explicitStorage)
  if (!storage) {
    return { symbols: [], recoveredFromCorrupt: false }
  }
  let raw: string | null = null
  try {
    raw = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
  } catch {
    return { symbols: [], recoveredFromCorrupt: false }
  }
  if (raw === null || raw.trim() === '') {
    return { symbols: [], recoveredFromCorrupt: false }
  }

  try {
    if (utf8ByteLength(raw) > MAX_LIBRARY_BYTES) {
      throw new Error('Stored custom symbol library exceeds MAX_LIBRARY_BYTES')
    }
    const pack = parseCustomSymbolPack(raw)
    return {
      symbols: pack.symbols,
      recoveredFromCorrupt: false
    }
  } catch {
    try {
      storage.setItem(CUSTOM_SYMBOLS_CORRUPT_KEY, raw)
    } catch {
      // 配额已满或写入受限时静默降级，保证主应用绝不白屏崩溃
    }
    try {
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(CUSTOM_SYMBOLS_STORAGE_KEY)
      } else {
        storage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, serializeCompactLibrary([]))
      }
    } catch {
      // 忽略清理异常
    }
    if (!explicitStorage) {
      sessionCorruptRecovered = true
    }
    return {
      symbols: [],
      recoveredFromCorrupt: true
    }
  }
}

export function listCustomSymbols(explicitStorage?: StorageLike): CustomSymbolDef[] {
  return loadCustomSymbolLibrary(explicitStorage).symbols
}

/**
 * 读取本地库但遇到损坏时不擦除原键（仅在写入事务前读取干净基线，若原库本身已损坏则先触发恢复备份）。
 */
function readCurrentSymbolsForWrite(storage: StorageLike): CustomSymbolDef[] {
  return loadCustomSymbolLibrary(storage).symbols
}

function commitSymbolsToStorage(
  storage: StorageLike,
  nextSymbols: CustomSymbolDef[]
): { ok: true } | { ok: false; code: StoreWriteErrorCode; message: string } {
  if (nextSymbols.length > MAX_CUSTOM_SYMBOLS) {
    return {
      ok: false,
      code: 'TOO_MANY_SYMBOLS',
      message: `自定义图元库最多保存 ${MAX_CUSTOM_SYMBOLS} 个图元，请先导出备份并清理部分旧图元`
    }
  }
  const payload = serializeCompactLibrary(nextSymbols)
  const bytes = utf8ByteLength(payload)
  if (bytes > MAX_LIBRARY_BYTES) {
    return {
      ok: false,
      code: 'LIBRARY_TOO_LARGE',
      message: '自定义图元库存储体积超过 1.5 MB 上限，请精简复杂图元或导出备份后清理'
    }
  }
  let previousRaw: string | null = null
  try {
    previousRaw = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
  } catch {
    // 忽略预读失败
  }
  try {
    storage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, payload)
  } catch (error) {
    // 若自定义存储实现非原子写入污染了原键，尽力回滚至原值
    if (previousRaw !== null) {
      try {
        const afterFail = storage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY)
        if (afterFail !== previousRaw) {
          storage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, previousRaw)
        }
      } catch {
        // 忽略回滚失败
      }
    }
    return {
      ok: false,
      code: isQuotaError(error) ? 'QUOTA_EXCEEDED' : 'STORAGE_UNAVAILABLE',
      message: isQuotaError(error)
        ? '浏览器本地存储空间已满，无法写入新图元，现有图元库保持无损'
        : '本地存储当前不可写，现有图元库保持无损'
    }
  }
  notifyListeners()
  return { ok: true }
}

export function findDuplicateSymbolByName(
  symbols: readonly CustomSymbolDef[],
  name: string,
  excludeId?: string
): CustomSymbolDef | undefined {
  const target = normalizeSymbolName(name)
  return symbols.find(item => item.id !== excludeId && normalizeSymbolName(item.name) === target)
}

export function hasDuplicateSymbolName(
  name: string,
  options: { excludeId?: string; storage?: StorageLike } = {}
): boolean {
  const symbols = listCustomSymbols(options.storage)
  return Boolean(findDuplicateSymbolByName(symbols, name, options.excludeId))
}

/**
 * 新增或更新单个自定义图元，支持冲突策略 'skip' | 'keepBoth' | 'overwrite' 与编辑态原地更新（editingId）。
 */
export function upsertCustomSymbol(
  def: CustomSymbolDef,
  options: {
    strategy?: SymbolConflictStrategy
    editingId?: string
    storage?: StorageLike
  } = {}
): UpsertCustomSymbolResult {
  const storage = resolveStorage(options.storage)
  if (!storage) {
    return {
      ok: false,
      code: 'STORAGE_UNAVAILABLE',
      message: '当前环境不支持 localStorage 本地存储'
    }
  }

  let valid: CustomSymbolDef
  try {
    valid = validateCustomSymbolDef(def)
  } catch (error) {
    if (error instanceof ImportDiagnosticError) {
      return {
        ok: false,
        code: 'INVALID_SYMBOL',
        message: error.message,
        issues: error.issues
      }
    }
    return {
      ok: false,
      code: 'INVALID_SYMBOL',
      message: error instanceof Error ? error.message : '自定义图元校验失败'
    }
  }

  const current = readCurrentSymbolsForWrite(storage)
  const next = current.slice()
  const usedIds = new Set(current.map(s => s.id))
  const usedNames = new Set(current.map(s => normalizeSymbolName(s.name)))

  // 编辑既有图元（按 editingId 原地更新）
  if (options.editingId) {
    const editIdx = next.findIndex(s => s.id === options.editingId)
    if (editIdx >= 0) {
      const otherDup = findDuplicateSymbolByName(next, valid.name, options.editingId)
      if (!otherDup) {
        const updated: CustomSymbolDef = { ...valid, id: options.editingId }
        next[editIdx] = updated
        const committed = commitSymbolsToStorage(storage, next)
        if (!committed.ok) return committed
        return { ok: true, action: 'updated', symbol: updated, symbols: next }
      }
      const strategy = options.strategy
      if (!strategy) {
        return {
          ok: false,
          code: 'DUPLICATE_NAME',
          message: `已存在同名自定义图元「${valid.name}」`
        }
      }
      if (strategy === 'skip') {
        return { ok: true, action: 'skipped', symbol: next[editIdx], symbols: next }
      }
      if (strategy === 'keepBoth') {
        usedNames.delete(normalizeSymbolName(next[editIdx].name))
        const uniqueName = allocateUniqueSymbolName(valid.name, usedNames)
        const updated: CustomSymbolDef = { ...valid, id: options.editingId, name: uniqueName }
        next[editIdx] = updated
        const committed = commitSymbolsToStorage(storage, next)
        if (!committed.ok) return committed
        return { ok: true, action: 'updated', symbol: updated, symbols: next }
      }
      // strategy === 'overwrite'：更新自身并移除另一个同名旧项
      const updated: CustomSymbolDef = { ...valid, id: options.editingId }
      next[editIdx] = updated
      const filtered = next.filter((s, idx) => idx === editIdx || s.id !== otherDup.id)
      const committed = commitSymbolsToStorage(storage, filtered)
      if (!committed.ok) return committed
      return { ok: true, action: 'overwritten', symbol: updated, symbols: filtered }
    }
  }

  const dupByName = findDuplicateSymbolByName(next, valid.name)
  if (dupByName) {
    const strategy = options.strategy
    if (!strategy) {
      return {
        ok: false,
        code: 'DUPLICATE_NAME',
        message: `已存在同名自定义图元「${valid.name}」，请选择跳过、覆盖或保留两者`
      }
    }
    if (strategy === 'skip') {
      return { ok: true, action: 'skipped', symbol: dupByName, symbols: next }
    }
    if (strategy === 'overwrite') {
      const dupIdx = next.findIndex(s => s.id === dupByName.id)
      const idTakenByOther = next.some((s, idx) => idx !== dupIdx && s.id === valid.id)
      const finalId = idTakenByOther ? dupByName.id : valid.id
      const replaced: CustomSymbolDef = { ...valid, id: finalId }
      next[dupIdx] = replaced
      const committed = commitSymbolsToStorage(storage, next)
      if (!committed.ok) return committed
      return { ok: true, action: 'overwritten', symbol: replaced, symbols: next }
    }
    // strategy === 'keepBoth'
    const uniqueName = allocateUniqueSymbolName(valid.name, usedNames)
    const freshId = createCustomSymbolId(usedIds)
    const added: CustomSymbolDef = { ...valid, id: freshId, name: uniqueName }
    next.push(added)
    const committed = commitSymbolsToStorage(storage, next)
    if (!committed.ok) return committed
    return { ok: true, action: 'added', symbol: added, symbols: next }
  }

  // 名称不冲突，但若 ID 已存在则根据策略处理或原地按 ID 更新
  const existingIdIdx = next.findIndex(s => s.id === valid.id)
  if (existingIdIdx >= 0) {
    if (options.strategy === 'skip') {
      return { ok: true, action: 'skipped', symbol: next[existingIdIdx], symbols: next }
    }
    if (options.strategy === 'keepBoth') {
      const freshId = createCustomSymbolId(usedIds)
      const added: CustomSymbolDef = { ...valid, id: freshId }
      next.push(added)
      const committed = commitSymbolsToStorage(storage, next)
      if (!committed.ok) return committed
      return { ok: true, action: 'added', symbol: added, symbols: next }
    }
    next[existingIdIdx] = valid
    const committed = commitSymbolsToStorage(storage, next)
    if (!committed.ok) return committed
    return { ok: true, action: 'updated', symbol: valid, symbols: next }
  }

  next.push(valid)
  const committed = commitSymbolsToStorage(storage, next)
  if (!committed.ok) return committed
  return { ok: true, action: 'added', symbol: valid, symbols: next }
}

export function removeCustomSymbol(id: string, explicitStorage?: StorageLike): RemoveCustomSymbolResult {
  const storage = resolveStorage(explicitStorage)
  if (!storage) {
    return {
      ok: false,
      code: 'STORAGE_UNAVAILABLE',
      message: '当前环境不支持 localStorage 本地存储'
    }
  }
  const current = readCurrentSymbolsForWrite(storage)
  const next = current.filter(item => item.id !== id)
  if (next.length === current.length) {
    return { ok: true, removed: false, symbols: current }
  }
  const committed = commitSymbolsToStorage(storage, next)
  if (!committed.ok) return committed
  return { ok: true, removed: true, symbols: next }
}

export function clearCustomSymbols(explicitStorage?: StorageLike): RemoveCustomSymbolResult {
  const storage = resolveStorage(explicitStorage)
  if (!storage) {
    return {
      ok: false,
      code: 'STORAGE_UNAVAILABLE',
      message: '当前环境不支持 localStorage 本地存储'
    }
  }
  const committed = commitSymbolsToStorage(storage, [])
  if (!committed.ok) return committed
  return { ok: true, removed: true, symbols: [] }
}

/**
 * 沙箱导入自定义图元包：
 * - 整包先过 parseCustomSymbolPack 全量沙箱校验（任何一条不合法直接失败，0 污染原库）；
 * - 按冲突策略（'skip' | 'keepBoth' | 'overwrite'）在内存合并后一次性原子落盘；
 * - 超出 200 条、超出 1.5MB 或触发 QuotaExceededError 时完整保持原库无损。
 */
export function importCustomSymbolPack(
  rawText: string,
  strategy: SymbolConflictStrategy = 'keepBoth',
  explicitStorage?: StorageLike
): ImportSymbolPackResult {
  const storage = resolveStorage(explicitStorage)
  const currentSymbols = storage ? listCustomSymbols(storage) : []

  if (!storage) {
    const message = '当前环境不支持 localStorage 本地存储'
    return {
      ok: false,
      imported: 0,
      skipped: 0,
      overwritten: 0,
      failed: 1,
      issues: [{ code: 'STORAGE_UNAVAILABLE', path: '$', message }],
      message,
      symbols: currentSymbols
    }
  }

  let pack: CustomSymbolPack
  try {
    pack = parseCustomSymbolPack(rawText)
  } catch (error) {
    if (error instanceof ImportDiagnosticError) {
      return {
        ok: false,
        imported: 0,
        skipped: 0,
        overwritten: 0,
        failed: Math.max(1, error.issues.length),
        issues: error.issues,
        message: error.message,
        symbols: currentSymbols
      }
    }
    const message = error instanceof Error ? error.message : '自定义图元包解析失败'
    return {
      ok: false,
      imported: 0,
      skipped: 0,
      overwritten: 0,
      failed: 1,
      issues: [{ code: 'IMPORT_FAILED', path: '$', message }],
      message,
      symbols: currentSymbols
    }
  }

  const next = currentSymbols.slice()
  const usedIds = new Set(next.map(s => s.id))
  const usedNames = new Set(next.map(s => normalizeSymbolName(s.name)))

  let imported = 0
  let skipped = 0
  let overwritten = 0

  for (const incoming of pack.symbols) {
    const normalizedIncomingName = normalizeSymbolName(incoming.name)
    const dupByNameIdx = next.findIndex(s => normalizeSymbolName(s.name) === normalizedIncomingName)

    if (dupByNameIdx >= 0) {
      if (strategy === 'skip') {
        skipped += 1
        continue
      }
      if (strategy === 'overwrite') {
        const oldItem = next[dupByNameIdx]
        const idTakenByOther = next.some((s, idx) => idx !== dupByNameIdx && s.id === incoming.id)
        const finalId = idTakenByOther ? oldItem.id : incoming.id
        usedIds.delete(oldItem.id)
        usedIds.add(finalId)
        next[dupByNameIdx] = { ...incoming, id: finalId }
        overwritten += 1
        continue
      }
      // strategy === 'keepBoth'
      const uniqueName = allocateUniqueSymbolName(incoming.name, usedNames)
      const freshId = createCustomSymbolId(usedIds)
      usedNames.add(normalizeSymbolName(uniqueName))
      usedIds.add(freshId)
      next.push({ ...incoming, id: freshId, name: uniqueName })
      imported += 1
      continue
    }

    // 名称不重，但检查 ID 是否与现有不同名图元冲突
    const dupByIdIdx = next.findIndex(s => s.id === incoming.id)
    if (dupByIdIdx >= 0) {
      if (strategy === 'skip') {
        skipped += 1
        continue
      }
      if (strategy === 'overwrite') {
        usedNames.delete(normalizeSymbolName(next[dupByIdIdx].name))
        usedNames.add(normalizedIncomingName)
        next[dupByIdIdx] = incoming
        overwritten += 1
        continue
      }
      const freshId = createCustomSymbolId(usedIds)
      usedIds.add(freshId)
      usedNames.add(normalizedIncomingName)
      next.push({ ...incoming, id: freshId })
      imported += 1
      continue
    }

    usedIds.add(incoming.id)
    usedNames.add(normalizedIncomingName)
    next.push(incoming)
    imported += 1
  }

  const committed = commitSymbolsToStorage(storage, next)
  if (!committed.ok) {
    return {
      ok: false,
      imported: 0,
      skipped: 0,
      overwritten: 0,
      failed: pack.symbols.length || 1,
      issues: [{ code: committed.code, path: '$', message: committed.message }],
      message: committed.message,
      symbols: currentSymbols
    }
  }

  return {
    ok: true,
    imported,
    skipped,
    overwritten,
    failed: 0,
    issues: [],
    symbols: next
  }
}
