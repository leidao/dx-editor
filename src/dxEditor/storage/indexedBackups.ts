export type StoredBackup = {
  id: string
  revision: string
  name: string
  savedAt: number
  bytes: number
  kind: 'draft' | 'download'
}

export interface BackupDatabase {
  list(): Promise<StoredBackup[]>
  put(meta: StoredBackup, snapshot: string): Promise<void>
  read(meta: StoredBackup): Promise<string>
  remove(meta: StoredBackup): Promise<boolean>
}

const STORES = ['summaries', 'snapshots']
const DOWNLOAD_LIMIT = 3

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open('dx-editor-recovery', 1)
    const timeout = setTimeout(() => cancel('打开本地备份数据库超时'), 10_000)
    let cancelled = false

    // An open request can still finish after a blocked event or a timeout.
    function cancel(message: string) {
      cancelled = true
      clearTimeout(timeout)
      reject(new Error(message))
    }

    request.onblocked = () => cancel('本地备份数据库被占用，请关闭其他编辑器页面后重试')
    request.onupgradeneeded = () => {
      if (cancelled) return request.transaction?.abort()
      for (const name of STORES) request.result.createObjectStore(name)
    }
    request.onerror = () => {
      clearTimeout(timeout)
      reject(request.error)
    }
    request.onsuccess = () => {
      clearTimeout(timeout)
      if (cancelled) request.result.close()
      else resolve(request.result)
    }
  })
}

async function transact<T>(
  factory: IDBFactory,
  stores: string[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction) => Promise<T>
): Promise<T> {
  const db = await openDatabase(factory)
  let tx: IDBTransaction
  try {
    tx = db.transaction(stores, mode)
  } finally {
    // close() lets this transaction finish and releases the connection immediately afterwards.
    db.close()
  }

  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const committed = new Promise<void>((resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('本地备份操作超时')), 30_000)
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('本地备份操作已中止'))
      tx.onerror = event => reject((event.target as IDBRequest).error)
    })
    const [result] = await Promise.all([run(tx), committed])
    return result
  } catch (error) {
    // A synchronous failure while scheduling the second write must roll back the first.
    try { tx.abort() } catch { /* The transaction already ended. */ }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

function resultOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function isSummary(value: Partial<StoredBackup> | undefined, key: IDBValidKey): value is StoredBackup {
  return typeof value?.id === 'string' && value.id === key && typeof value.revision === 'string' &&
    typeof value.name === 'string' && Number.isFinite(value.savedAt) &&
    typeof value.bytes === 'number' && Number.isFinite(value.bytes) && value.bytes >= 0 &&
    (value.kind === 'draft' || value.kind === 'download')
}

async function summaries(store: IDBObjectStore): Promise<StoredBackup[]> {
  // Both requests use primary-key order. A damaged value must never point pruning at another key.
  const [keys, values] = await Promise.all([resultOf(store.getAllKeys()), resultOf(store.getAll())])
  return values.filter((value, index) => isSummary(value, keys[index]))
}

async function matches(tx: IDBTransaction, id: string, revision: string) {
  const meta = await resultOf(tx.objectStore('summaries').get(id))
  return isSummary(meta, id) && meta.revision === revision
}

function deletePair(tx: IDBTransaction, id: string) {
  for (const name of STORES) tx.objectStore(name).delete(id)
}

export function getBackupDatabase(): BackupDatabase | undefined {
  let factory: IDBFactory
  try {
    factory = globalThis.indexedDB
    if (!factory?.open) return undefined
  } catch {
    return undefined
  }

  return {
    list: () => transact(factory, ['summaries'], 'readonly', async tx => {
      const records = await summaries(tx.objectStore('summaries'))
      return records.sort((a, b) => b.savedAt - a.savedAt)
    }),
    put: (meta, snapshot) => transact(factory, STORES, 'readwrite', async tx => {
      const { id, kind } = meta
      const store = tx.objectStore('summaries')
      store.put(meta, id)
      tx.objectStore('snapshots').put(snapshot, id)
      if (kind !== 'download') return

      const downloads = (await summaries(store))
        .filter(record => record.kind === 'download')
        .sort((a, b) => b.savedAt - a.savedAt || Number(b.id === id) - Number(a.id === id))
      for (const record of downloads.slice(DOWNLOAD_LIMIT)) deletePair(tx, record.id)
    }),
    read: ({ id, revision }) => transact(factory, STORES, 'readonly', async tx => {
      if (!await matches(tx, id, revision)) throw new Error('本地备份已更改或不存在，请刷新列表后重试')
      const snapshot = await resultOf(tx.objectStore('snapshots').get(id))
      if (typeof snapshot !== 'string' || !snapshot) throw new Error('本地备份内容缺失或损坏')
      return snapshot
    }),
    remove: ({ id, revision }) => transact(factory, STORES, 'readwrite', async tx => {
      if (!await matches(tx, id, revision)) return false
      deletePair(tx, id)
      return true
    })
  }
}
