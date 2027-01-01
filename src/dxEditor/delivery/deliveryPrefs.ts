export const DELIVERY_PREFS_STORAGE_KEY = 'dx-delivery-prefs-v1'
export const MAX_PROJECT_LRU_ENTRIES = 30
export const DEFAULT_STAGE_VERSION = '施工图 · V1.0'

export type PaperSize = 'A3' | 'A4'
export type PaperOrientation = 'landscape' | 'portrait'
export type DeliveryPageScope = 'all' | 'current'

export type TitleBlockFormValues = {
  projectName: string
  drawingNo: string
  stageVersion: string
  drawnBy: string
  checkedBy: string
  date: string
}

export type ProjectTitleLruEntry = {
  projectKey: string
  drawingNo: string
  stageVersion: string
  updatedAt: number
}

export type DeliveryPrefsV1 = {
  version: 1
  drawnBy: string
  checkedBy: string
  paperSize: PaperSize
  orientation: PaperOrientation
  projectLru: ProjectTitleLruEntry[]
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function sanitizeShortText(value: unknown, maxLen = 120): string {
  if (typeof value !== 'string') return ''
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen)
}

export function normalizeProjectLruKey(projectName: string): string {
  const cleaned = sanitizeShortText(projectName, 120)
  if (!cleaned || UNSAFE_KEYS.has(cleaned)) return '未命名工程'
  return cleaned
}

export function formatLocalTodayDate(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function createDefaultDeliveryPrefs(): DeliveryPrefsV1 {
  return {
    version: 1,
    drawnBy: '',
    checkedBy: '',
    paperSize: 'A3',
    orientation: 'landscape',
    projectLru: []
  }
}

export function parseDeliveryPrefs(rawJson: string | null | undefined): DeliveryPrefsV1 {
  const fallback = createDefaultDeliveryPrefs()
  if (!rawJson || typeof rawJson !== 'string') return fallback
  try {
    const parsed = JSON.parse(rawJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
    const obj = parsed as Record<string, unknown>
    const paperSize: PaperSize = obj.paperSize === 'A4' ? 'A4' : 'A3'
    const orientation: PaperOrientation = obj.orientation === 'portrait' ? 'portrait' : 'landscape'
    const drawnBy = sanitizeShortText(obj.drawnBy, 60)
    const checkedBy = sanitizeShortText(obj.checkedBy, 60)

    const projectLru: ProjectTitleLruEntry[] = []
    const seenKeys = new Set<string>()
    if (Array.isArray(obj.projectLru)) {
      for (const item of obj.projectLru) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const rec = item as Record<string, unknown>
        const projectKey = sanitizeShortText(rec.projectKey, 120)
        if (!projectKey || UNSAFE_KEYS.has(projectKey) || seenKeys.has(projectKey)) continue
        seenKeys.add(projectKey)
        projectLru.push({
          projectKey,
          drawingNo: sanitizeShortText(rec.drawingNo, 80),
          stageVersion: sanitizeShortText(rec.stageVersion, 80) || DEFAULT_STAGE_VERSION,
          updatedAt:
            typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt)
              ? rec.updatedAt
              : 0
        })
      }
    }

    return {
      version: 1,
      drawnBy,
      checkedBy,
      paperSize,
      orientation,
      projectLru: projectLru.slice(-MAX_PROJECT_LRU_ENTRIES)
    }
  } catch {
    return fallback
  }
}

export function loadDeliveryPrefs(storage?: Pick<Storage, 'getItem'> | null): DeliveryPrefsV1 {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null
    if (!target) return createDefaultDeliveryPrefs()
    return parseDeliveryPrefs(target.getItem(DELIVERY_PREFS_STORAGE_KEY))
  } catch {
    return createDefaultDeliveryPrefs()
  }
}

export function upsertDeliveryPrefs(
  prev: DeliveryPrefsV1,
  update: {
    projectKeySource: string
    drawingNo: string
    stageVersion: string
    drawnBy: string
    checkedBy: string
    paperSize: PaperSize
    orientation: PaperOrientation
    now?: number
  }
): DeliveryPrefsV1 {
  const projectKey = normalizeProjectLruKey(update.projectKeySource)
  const nextEntry: ProjectTitleLruEntry = {
    projectKey,
    drawingNo: sanitizeShortText(update.drawingNo, 80),
    stageVersion: sanitizeShortText(update.stageVersion, 80) || DEFAULT_STAGE_VERSION,
    updatedAt: update.now ?? Date.now()
  }

  const filtered = prev.projectLru.filter(item => item.projectKey !== projectKey)
  filtered.push(nextEntry)
  const trimmedLru =
    filtered.length > MAX_PROJECT_LRU_ENTRIES
      ? filtered.slice(filtered.length - MAX_PROJECT_LRU_ENTRIES)
      : filtered

  return {
    version: 1,
    drawnBy: sanitizeShortText(update.drawnBy, 60),
    checkedBy: sanitizeShortText(update.checkedBy, 60),
    paperSize: update.paperSize === 'A4' ? 'A4' : 'A3',
    orientation: update.orientation === 'portrait' ? 'portrait' : 'landscape',
    projectLru: trimmedLru
  }
}

export function saveDeliveryPrefs(
  prefs: DeliveryPrefsV1,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null
    if (!target) return
    target.setItem(DELIVERY_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // 浏览器隐私模式或配额满时静默降级为会话内状态
  }
}

export function resolveInitialTitleBlockValues(
  projectName: string,
  prefs: DeliveryPrefsV1,
  today: string = formatLocalTodayDate()
): TitleBlockFormValues {
  const cleanProjectName = sanitizeShortText(projectName, 120) || '未命名工程'
  const key = normalizeProjectLruKey(cleanProjectName)
  const cached = prefs.projectLru.find(item => item.projectKey === key)
  return {
    projectName: cleanProjectName,
    drawingNo: cached?.drawingNo ?? '',
    stageVersion: cached?.stageVersion || DEFAULT_STAGE_VERSION,
    drawnBy: prefs.drawnBy,
    checkedBy: prefs.checkedBy,
    date: today
  }
}
