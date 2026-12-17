import { newId } from '@/monitor/model'
import type { BackupDatabase, StoredBackup } from './indexedBackups'

export const LOCAL_DRAFT_CHARS = 4 * 1024 * 1024

export function backupMeta(kind: StoredBackup['kind'], name: string, snapshot: string, id = newId(kind)): StoredBackup {
  return { id, kind, name, bytes: new Blob([snapshot]).size, savedAt: Date.now(), revision: newId('rev') }
}

type Draft = { name: string, snapshot: string }

/** One per dirty document. Only the newest edit waits behind an in-flight transaction. */
export class DraftWriter {
  readonly id = newId('draft')
  private pending?: Draft
  private latest?: string
  private committed?: StoredBackup
  private writing = false
  private retired = false

  constructor(
    private db: BackupDatabase,
    private onCommit: () => void,
    private onFailure: (error: unknown) => void,
    private onCleanupFailure: () => void
  ) {}

  enqueue(name: string, snapshot: string) {
    if (this.retired || this.latest === snapshot) return false
    this.latest = snapshot
    this.pending = { name, snapshot }
    if (!this.writing) void this.drain()
    return true
  }

  retire() {
    this.retired = true
    this.pending = undefined
    this.latest = undefined
    if (!this.writing) void this.cleanup()
  }

  private async drain() {
    this.writing = true
    while (this.pending) {
      const { name, snapshot } = this.pending
      this.pending = undefined
      try {
        const meta = backupMeta('draft', name, snapshot, this.id)
        await this.db.put(meta, snapshot)
        this.committed = meta
      } catch (error) {
        if (!this.retired && !this.pending) {
          this.latest = undefined
          this.onFailure(error)
        }
        continue
      }
      if (!this.retired && !this.pending) this.onCommit()
    }
    this.writing = false
    if (this.retired) await this.cleanup()
  }

  private async cleanup() {
    if (!this.committed) return
    try { await this.db.remove(this.committed) }
    catch { this.onCleanupFailure() }
  }
}
