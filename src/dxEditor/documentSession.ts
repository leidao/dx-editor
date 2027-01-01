import type { EditorView } from './index'
import { EditorEvent } from './event'
import { assertFileSize, normalizeDocument } from '@/monitor/document'
import { checkDrawingInput } from '@/monitor/openFile'
import { backupMeta, DraftWriter, LOCAL_DRAFT_CHARS } from './storage/draftWriter'
import { getBackupDatabase, type StoredBackup, type BackupDatabase } from './storage/indexedBackups'
import isEqual from 'lodash/isEqual'

const DRAFT_KEY = 'dx-editor-draft-v1'
const RECOVERY_KEY = 'dx-editor-recovery-v1'
const CORRUPT_DRAFT_KEY = 'dx-editor-corrupt-backup-v1'
const MAX_DOWNLOAD_RECOVERIES = 3

type Draft = { version: 1; document: unknown }
type Failure = 'read' | 'write' | 'restore'
type RecoveryKind = 'download' | 'deferred'
type RecoveryCopy = { id: string; savedAt: number; kind: RecoveryKind; document: unknown }
export type RecoverySummary = Pick<RecoveryCopy, 'id' | 'savedAt' | 'kind'>

type LocalEntry = RecoverySummary & { source: 'local', name: string, bytes: number, raw: string }
export type BackupEntry = LocalEntry |
  (StoredBackup & { source: 'indexed' }) |
  { source: 'startup', kind: 'draft', id: string, savedAt: number, name: string, bytes: number, raw: string }
type DraftState = 'idle' | 'writing' | 'saved' | 'failed'
type WriteResult = 'persisted' | 'pending' | 'failed'

function backupName(document: unknown) {
  const name = (document as { project?: { name?: unknown } }).project?.name
  return typeof name === 'string' && name || '旧版接线图'
}

function localDetails(document: unknown) {
  return { name: backupName(document), bytes: new Blob([JSON.stringify(document)]).size }
}

function localEntry(copy: RecoveryCopy): LocalEntry {
  const { id, savedAt, kind, document } = copy
  return { source: 'local', id, savedAt, kind, raw: JSON.stringify(copy), ...localDetails(document) }
}

function parseDraft(raw: string): Draft {
  const draft = JSON.parse(raw)
  if (draft?.version !== 1 || !Array.isArray(draft.document?.children)) throw new SyntaxError()
  return draft
}

function quotaExceeded(error: unknown) {
  return error instanceof Error && error.name === 'QuotaExceededError'
}

function storageIssue(error: unknown) {
  return quotaExceeded(error)
    ? '浏览器本地存储空间不足' : '浏览器本地存储不可用'
}

/** Tracks changes against the last downloaded/opened document and keeps a local recovery copy. */
export default class DocumentSession {
  dirty = false
  private savedSnapshot: string
  private draftTimer: ReturnType<typeof setTimeout> | undefined
  private ownedDraft: string | null = null
  private restoring = false
  private warning?: Failure
  private readonly changeEvents: string[]

  private state: DraftState = 'idle'
  private listeners = new Set<() => void>()
  private writer?: DraftWriter
  private generation = 0
  private destroyed = false
  private saving?: Promise<boolean>

  constructor(
    private editor: EditorView,
    private requestDiscard: (backupName?: string) => Promise<boolean> | boolean,
    private db: BackupDatabase | undefined = getBackupDatabase()
  ) {
    this.savedSnapshot = this.snapshot()
    // HistoryManager already emits HISTORY_CHANGE synchronously for each edit, undo and redo.
    this.changeEvents = editor.history ? [EditorEvent.HISTORY_CHANGE]
      : [EditorEvent.ADD, EditorEvent.REMOVE, EditorEvent.UPDATE, EditorEvent.HISTORY_CHANGE]
    for (const type of this.changeEvents) editor.addEventListener(type, this.onChange)
    window.addEventListener('beforeunload', this.beforeUnload)
  }

  getDraftState = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private setState(state: DraftState) {
    if (this.destroyed || this.state === state) return
    this.state = state
    this.listeners.forEach(listener => listener())
  }

  private snapshot() {
    return JSON.stringify(this.editor.getDocument?.() ?? this.editor.tree.toJSON())
  }

  private warn(message: string, failure: Failure = 'write') {
    if (this.warning || this.destroyed) return
    this.warning = failure
    if (this.editor.reportError) this.editor.reportError(message)
    else window.alert?.(message)
  }

  private draftFailed = (error: unknown) => {
    const reason = error instanceof SyntaxError ? '本地草稿或备份格式损坏' : storageIssue(error)
    this.setState('failed')
    this.warn(`${reason}，无法自动保存草稿。请下载工程文件。`)
  }

  private enqueueDraft(snapshot: string, db: BackupDatabase): WriteResult {
    this.writer ??= new DraftWriter(db, () => {
      this.warning = undefined
      this.clearLocalDraft()
      this.setState('saved')
    }, this.draftFailed, () => this.warn('旧草稿未能清除。下次恢复时请核对工程内容。'))
    if (this.writer.enqueue(this.editor.project?.name ?? '未命名工程', snapshot)) this.setState('writing')
    return 'pending'
  }

  private writeDraft(snapshot: string): WriteResult {
    try {
      // A security denial must not be treated as a quota issue.
      const previous = localStorage.getItem(DRAFT_KEY)
      if (this.db && (this.writer || snapshot.length > LOCAL_DRAFT_CHARS)) return this.enqueueDraft(snapshot, this.db)
      const raw = `{"version":1,"document":${snapshot}}`
      if (previous !== raw) {
        // Never overwrite another session's draft or one that failed to move to the archive.
        if (previous !== null && previous !== this.ownedDraft) {
          let parsed: Draft | undefined
          try {
            parsed = parseDraft(previous)
          } catch (error) {
            if (error instanceof SyntaxError) {
              // 损坏的旧草稿无法归档，尽力转存到隔离键；若配额不足或受限绝不阻断新草稿覆盖 DRAFT_KEY 解除死锁
              try {
                if (localStorage.getItem(CORRUPT_DRAFT_KEY) !== previous) {
                  localStorage.setItem(CORRUPT_DRAFT_KEY, previous)
                }
              } catch {
                // 隔离备份失败时忽略，继续用合法新草稿覆盖 DRAFT_KEY
              }
            } else {
              throw error
            }
          }
          if (parsed) this.archive(parsed.document, 'deferred')
        }
        localStorage.setItem(DRAFT_KEY, raw)
      }
      this.ownedDraft = raw
      this.warning = undefined
      this.setState('saved')
      return 'persisted'
    } catch (error) {
      if (this.db && quotaExceeded(error)) return this.enqueueDraft(snapshot, this.db)
      this.draftFailed(error)
      return 'failed'
    }
  }

  private cancelDraftTimer() {
    if (this.draftTimer !== undefined) clearTimeout(this.draftTimer)
    this.draftTimer = undefined
  }

  private clearDraft() {
    this.cancelDraftTimer()
    this.writer?.retire()
    this.writer = undefined
    this.clearLocalDraft()
    this.setState('idle')
  }

  private clearLocalDraft() {
    if (this.ownedDraft === null) return
    try {
      if (localStorage.getItem(DRAFT_KEY) === this.ownedDraft) localStorage.removeItem(DRAFT_KEY)
      this.ownedDraft = null
      this.warning = undefined
    } catch (error) {
      this.warn(`${storageIssue(error)}，旧草稿未能清除。下次打开时请核对工程内容。`)
    }
  }

  private readRecoveryCopies(notify = false): RecoveryCopy[] {
    const raw = localStorage.getItem(RECOVERY_KEY)
    const copies = raw === null ? [] : JSON.parse(raw)
    if (!Array.isArray(copies)) throw new SyntaxError()
    const valid = copies.filter((copy): copy is RecoveryCopy =>
      typeof copy?.id === 'string' && Number.isFinite(copy.savedAt) &&
      (copy.kind === 'download' || copy.kind === 'deferred') && Array.isArray(copy.document?.children))
    if (copies.length && !valid.length) throw new SyntaxError()
    if (notify) {
      if (valid.length !== copies.length) this.warn('部分本地备份已损坏，仅显示可读取的备份。', 'read')
      else if (this.warning === 'read') this.warning = undefined
    }
    return valid
  }

  private availableCopies() {
    try { return this.readRecoveryCopies(true) }
    catch (error) {
      this.warn(error instanceof SyntaxError ? '本地备份格式损坏，无法读取。'
        : `${storageIssue(error)}，无法读取本地备份。请下载工程文件。`, 'read')
      return []
    }
  }

  getRecoveryCopies(): RecoverySummary[] {
    return this.availableCopies().map(({ id, savedAt, kind }) => ({ id, savedAt, kind }))
  }

  async otherDraftCount() {
    if (!this.db) return 0
    try {
      localStorage.getItem(DRAFT_KEY)
      const items = await this.db.list()
      return items.filter(item => item.kind === 'draft' && item.id !== this.writer?.id).length
    } catch { return 0 } // Opening the recovery menu will report inaccessible storage.
  }

  async listBackups(): Promise<BackupEntry[]> {
    const results: BackupEntry[] = this.availableCopies().map(localEntry)
    let raw: string | null
    try { raw = localStorage.getItem(DRAFT_KEY) }
    catch { return results }
    if (raw && raw !== this.ownedDraft) {
      // An earlier draft might not have fit in the archive when startup recovery was deferred.
      try {
        const details = localDetails(parseDraft(raw).document)
        results.push({ source: 'startup', id: DRAFT_KEY, raw, kind: 'draft', savedAt: 0, ...details })
      } catch { this.warn('本地草稿格式损坏，已保留原数据。', 'read') }
    }
    if (this.db) {
      try {
        for (const item of await this.db.list()) {
          if (item.id !== this.writer?.id) results.push({ ...item, source: 'indexed' })
        }
      } catch { this.warn('无法读取大工程备份，请检查站点存储权限后重试。', 'read') }
    }
    return results.sort((a, b) => b.savedAt - a.savedAt)
  }

  private assertCurrent(generation: number, previous: string) {
    if (this.destroyed || this.generation !== generation || this.editor.suspended ||
      this.editor.downing || this.editor.selector?.editing || previous !== this.snapshot()) {
      throw new Error('当前工程已发生变化，请重新选择备份')
    }
  }

  private localCopy(entry: LocalEntry) {
    const copy = this.readRecoveryCopies().find(item => item.id === entry.id && item.savedAt === entry.savedAt &&
      JSON.stringify(item) === entry.raw)
    if (!copy) throw new Error('本地备份已更改或不存在，请刷新列表后重试')
    return copy
  }

  private async readBackup(entry: BackupEntry) {
    if (entry.source === 'local') return this.localCopy(entry).document
    if (entry.source === 'startup') {
      if (entry.raw !== localStorage.getItem(DRAFT_KEY)) throw new Error('草稿已更新，请刷新列表后重试')
      return parseDraft(entry.raw).document
    }
    if (!this.db) throw new Error('浏览器本地存储不可用')
    const snapshot = await this.db.read(entry)
    assertFileSize(snapshot)
    if (new Blob([snapshot]).size !== entry.bytes) throw new Error('备份内容不完整，已保留当前工程')
    try { return JSON.parse(snapshot) }
    catch { throw new Error('备份格式损坏，已保留当前工程') }
  }

  async restoreBackup(entry: BackupEntry): Promise<boolean> {
    const generation = this.generation
    const previous = this.snapshot()
    const drawing = await checkDrawingInput(await this.readBackup(entry))
    this.assertCurrent(generation, previous)
    this.updateDirty(previous)
    if (this.dirty && !await this.requestDiscard(entry.name)) return false

    // Image decoding and confirmation may outlive a draft, including a change
    // under the same project name, ID and timestamp.
    if (entry.source === 'indexed') {
      const records = await this.db?.list()
      if (!records?.some(item => item.id === entry.id && item.revision === entry.revision)) {
        throw new Error('本地备份已更新，请刷新列表后重试')
      }
    } else if (entry.source === 'local') {
      this.localCopy(entry)
    } else if (entry.raw !== localStorage.getItem(DRAFT_KEY)) {
      throw new Error('草稿已更新，请刷新列表后重试')
    }
    this.assertCurrent(generation, previous)
    return this.restoreDocument(drawing, previous, entry.source === 'startup' ? { draft: entry.raw } :
      entry.source === 'local' ? entry : undefined)
  }

  async removeBackup(entry: BackupEntry): Promise<boolean> {
    if (this.destroyed) return false
    if (entry.source === 'local') return this.discardRecoveryCopy(entry.id, entry.savedAt, entry.raw)
    if (entry.source === 'startup') {
      if (entry.raw !== localStorage.getItem(DRAFT_KEY) || entry.raw === this.ownedDraft) return false
      localStorage.removeItem(DRAFT_KEY)
      return true
    }
    if (!this.db || entry.id === this.writer?.id) return false
    return this.db.remove(entry)
  }

  private archive(document: unknown, kind: RecoveryKind) {
    const copies = this.readRecoveryCopies()
    const duplicate = copies.find(copy => copy.kind === kind && isEqual(copy.document, document))
    const entry: RecoveryCopy = {
      id: duplicate?.id || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      savedAt: Date.now(), kind, document
    }
    let downloads = 0
    const retained = [entry, ...copies.filter(copy => copy !== duplicate)].filter(copy =>
      copy.kind === 'deferred' || ++downloads <= MAX_DOWNLOAD_RECOVERIES)
    localStorage.setItem(RECOVERY_KEY, JSON.stringify(retained))
  }

  discardRecoveryCopy(id: string, savedAt?: number, raw?: string): boolean {
    try {
      const copies = this.readRecoveryCopies()
      const index = copies.findIndex(copy => copy.id === id && (savedAt === undefined || copy.savedAt === savedAt) &&
        (raw === undefined || JSON.stringify(copy) === raw))
      if (index < 0) return false
      copies.splice(index, 1)
      if (copies.length) localStorage.setItem(RECOVERY_KEY, JSON.stringify(copies))
      else localStorage.removeItem(RECOVERY_KEY)
      return true
    } catch { return false }
  }

  private restoreDocument(document: unknown, previous: string, source?: { draft: string } | LocalEntry): boolean {
    this.editor.settlePendingInteraction?.(false)
    const history = this.editor.history
    const savedRev = this.editor.projectRevision ?? 0
    const savedSlot = history?.exportSlot?.(savedRev)
    // importJson marks a normal file saved and resets history. Neither may clear the recovery source.
    this.restoring = true
    try {
      this.editor.importJson(document)
    } catch (error) {
      // Validation fails before mutation. A later render failure may already have replaced the scene.
      try {
        if (this.snapshot() !== previous) this.editor.importJson(JSON.parse(previous))
      } catch {
        this.warn('恢复工程失败，原图未能完整还原。请保留本地草稿和备份。', 'restore')
      } finally {
        if (history && savedSlot) {
          this.editor.projectRevision = savedRev
          history.restoreSlot(savedSlot, savedRev)
        }
      }
      this.warn(`恢复工程失败，${error instanceof Error ? error.message : '请检查本地备份'}`, 'restore')
      return false
    } finally {
      this.restoring = false
    }

    if (this.warning === 'restore') this.warning = undefined
    this.generation++
    const result = this.flush(source && 'draft' in source ? source.draft : undefined)
    if (source && 'id' in source && result === 'persisted' && !this.discardRecoveryCopy(source.id, source.savedAt, source.raw)) {
      this.warn('工程已恢复，未能清除原备份。请下载工程文件。')
    }
    return true
  }

  async restoreRecoveryCopy(id: string, savedAt?: number): Promise<boolean> {
    const copy = this.availableCopies().find(item => item.id === id && (savedAt === undefined || item.savedAt === savedAt))
    if (!copy) {
      this.warn('恢复工程失败，所选备份已不存在。请重新打开本地草稿列表。', 'restore')
      return false
    }
    try { return await this.restoreBackup(localEntry(copy)) }
    catch (error) {
      this.warn(`恢复工程失败，${error instanceof Error ? error.message : '请检查本地备份'}`, 'restore')
      return false
    }
  }

  private updateDirty(snapshot: string) {
    // Undo can reinsert a deleted property at the end of an otherwise identical object.
    this.dirty = snapshot.length !== this.savedSnapshot.length ||
      (snapshot !== this.savedSnapshot && !isEqual(JSON.parse(snapshot), JSON.parse(this.savedSnapshot)))
  }

  private onChange = (event?: EditorEvent) => {
    // Normal imports already called markSaved immediately before history.reset().
    if (this.restoring || event?.type === 'reset') return
    this.generation++
    const snapshot = event?.snapshot ?? this.snapshot()
    this.updateDirty(snapshot)
    if (!this.dirty) { this.clearDraft(); return }
    this.cancelDraftTimer()
    if (this.db && (this.writer || snapshot.length > LOCAL_DRAFT_CHARS)) {
      this.writeDraft(snapshot)
      return
    }
    this.setState('writing')
    this.draftTimer = setTimeout(() => {
      this.draftTimer = undefined
      this.writeDraft(snapshot)
    }, 500)
  }

  private flush(restoredDraft?: string): 'skipped' | WriteResult {
    const snapshot = this.snapshot()
    this.updateDirty(snapshot)
    if (restoredDraft !== undefined) {
      // A clean startup draft may be the only copy. Leave it unowned so later edits archive it.
      this.ownedDraft = this.dirty ? restoredDraft : null
    }
    if (!this.dirty) {
      this.clearDraft()
      return 'skipped'
    }
    this.cancelDraftTimer()
    return this.writeDraft(snapshot)
  }

  private beforeUnload = (event: BeforeUnloadEvent) => {
    // The browser can ask to leave before pointerup or blur. Roll back the
    // gesture and finish inline text before inspecting or persisting the scene.
    this.editor.finishTool?.()
    this.flush()
    if (!this.dirty) return
    event.preventDefault()
    event.returnValue = ''
  }

  async confirmDiscard() {
    const snapshot = this.snapshot()
    this.updateDirty(snapshot)
    if (!this.dirty) return true
    const generation = this.generation
    if (!await this.requestDiscard() || this.destroyed) return false
    if (this.generation !== generation || this.editor.suspended || snapshot !== this.snapshot()) {
      this.editor.reportError('当前工程已发生变化，请重新操作')
      return false
    }
    return true
  }

  markSaved(snapshot?: string) {
    if (this.restoring) return
    this.generation++
    this.savedSnapshot = snapshot ?? this.snapshot()
    this.dirty = false
    this.clearDraft()
  }

  /** Start the browser download in the click handler. Only a committed copy advances the baseline. */
  startDownload(start: (snapshot: string) => void): boolean | Promise<boolean> {
    const snapshot = this.snapshot()
    assertFileSize(snapshot)
    const document = JSON.parse(snapshot)
    if (this.editor.project) normalizeDocument(document)
    const generation = ++this.generation
    let indexed = false
    let backedUp = false
    try {
      if (this.db && snapshot.length > LOCAL_DRAFT_CHARS) {
        localStorage.getItem(RECOVERY_KEY)
        indexed = true
      } else {
        this.archive(document, 'download')
        this.warning = undefined
        backedUp = true
      }
    } catch (error) { indexed = quotaExceeded(error) }
    start(snapshot)
    if (indexed && this.db) {
      const db = this.db
      const meta = backupMeta('download', document.project?.name ?? '未命名工程', snapshot)
      const result = (this.saving ?? Promise.resolve()).then(async () => {
        try { await db.put(meta, snapshot) }
        catch { return false }
        if (generation === this.generation && !this.destroyed && snapshot === this.snapshot()) this.markSaved(snapshot)
        return true
      })
      this.saving = result
      void result.then(() => { if (this.saving === result) this.saving = undefined })
      return result
    }
    if (backedUp && generation === this.generation) this.markSaved(snapshot)
    return backedUp
  }

  async restoreDraft(choose: (projectName: string) => boolean | Promise<boolean>) {
    let raw: string | null
    let draft: Draft | null
    try {
      raw = localStorage.getItem(DRAFT_KEY)
      draft = raw === null ? null : parseDraft(raw)
      if (this.warning === 'read') this.warning = undefined
    } catch (error) {
      this.warn(error instanceof SyntaxError ? '本地草稿格式损坏或版本不支持，已保留原数据。请下载工程文件。'
        : `${storageIssue(error)}，无法读取草稿。请下载工程文件。`, 'read')
      return
    }
    if (raw === null || !draft) return
    const generation = this.generation
    const previous = this.snapshot()
    try {
      // Keep the page processing cross-tab storage updates while the user decides.
      const restore = await choose(backupName(draft.document))
      const drawing = restore ? await checkDrawingInput(draft.document) : undefined
      this.assertCurrent(generation, previous)
      if (raw !== localStorage.getItem(DRAFT_KEY)) {
        this.warn('草稿已在其他页面更新，请从“文件 → 恢复本地草稿”重新选择。', 'restore')
        return
      }
      if (drawing) {
        this.restoreDocument(drawing, previous, { draft: raw })
        return
      }
      try {
        this.archive(draft.document, 'deferred')
        this.ownedDraft = raw
        this.clearDraft()
      } catch (error) {
        const reason = error instanceof SyntaxError ? '本地备份格式损坏' : storageIssue(error)
        this.warn(`${reason}，旧草稿已保留，无法转存。请下载当前工程文件。`)
      }
      return
    } catch (error) {
      this.warn(`恢复草稿失败，${error instanceof Error ? error.message : '请检查本地草稿'}`, 'restore')
    }
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.generation++
    this.listeners.clear()
    this.cancelDraftTimer()
    if (this.dirty) this.writeDraft(this.snapshot())
    for (const type of this.changeEvents) this.editor.removeEventListener(type, this.onChange)
    window.removeEventListener('beforeunload', this.beforeUnload)
  }
}
