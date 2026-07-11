/**
 * Workspace persistence in IndexedDB: original file blobs, how each table was
 * made from them, and the notebook text. Everything degrades gracefully when
 * IndexedDB is unavailable (e.g. some private-browsing modes) — the app then
 * simply runs session-only.
 */

export type IngestMethod = 'csv' | 'json' | 'parquet' | 'xlsx' | 'sqlite' | 'arrow'

export interface StoredFile {
  id: string
  name: string
  blob: Blob
}

export interface StoredTable {
  tableName: string
  fileId: string
  method: IngestMethod
  /** Name registered in DuckDB's virtual filesystem. */
  registeredName: string
  /** Worksheet name for xlsx files. */
  sheet?: string
  /** Source table name for sqlite files. */
  sourceTable?: string
  createdAt: number
}

export interface StoredCell {
  id: string
  kind: 'sql' | 'markdown'
  text: string
}

const DB_NAME = 'quarry-workspace'
const DB_VERSION = 1

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null)
        return
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('tables')) {
          db.createObjectStore('tables', { keyPath: 'tableName' })
        }
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB error'))
  })
}

async function withStore<T>(
  store: 'files' | 'tables' | 'kv',
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  try {
    const db = await openDb()
    if (!db) return null
    return await requestToPromise(fn(db.transaction(store, mode).objectStore(store)))
  } catch {
    return null
  }
}

export async function persistenceAvailable(): Promise<boolean> {
  return (await openDb()) !== null
}

export async function putFile(file: StoredFile): Promise<void> {
  await withStore('files', 'readwrite', (s) => s.put(file))
}

export async function getFile(id: string): Promise<StoredFile | null> {
  return (await withStore('files', 'readonly', (s) => s.get(id))) as StoredFile | null
}

export async function listFiles(): Promise<StoredFile[]> {
  return ((await withStore('files', 'readonly', (s) => s.getAll())) ?? []) as StoredFile[]
}

export async function putTable(table: StoredTable): Promise<void> {
  await withStore('tables', 'readwrite', (s) => s.put(table))
}

export async function listTables(): Promise<StoredTable[]> {
  return ((await withStore('tables', 'readonly', (s) => s.getAll())) ?? []) as StoredTable[]
}

export async function deleteTableRecord(tableName: string): Promise<void> {
  try {
    const db = await openDb()
    if (!db) return
    // One transaction over both stores: read the record, delete it, then
    // re-check for siblings post-delete before dropping the file blob.
    const tx = db.transaction(['tables', 'files'], 'readwrite')
    const tables = tx.objectStore('tables')
    const record = (await requestToPromise(tables.get(tableName))) as StoredTable | undefined
    await requestToPromise(tables.delete(tableName))
    if (record) {
      const remaining = (await requestToPromise(tables.getAll())) as StoredTable[]
      if (!remaining.some((t) => t.fileId === record.fileId)) {
        await requestToPromise(tx.objectStore('files').delete(record.fileId))
      }
    }
  } catch {
    // Persistence is best-effort.
  }
}

export async function saveNotebook(cells: StoredCell[]): Promise<void> {
  await withStore('kv', 'readwrite', (s) => s.put(cells, 'notebook'))
}

export async function loadNotebook(): Promise<StoredCell[] | null> {
  return (await withStore('kv', 'readonly', (s) => s.get('notebook'))) as StoredCell[] | null
}

export async function clearWorkspace(): Promise<void> {
  await withStore('files', 'readwrite', (s) => s.clear())
  await withStore('tables', 'readwrite', (s) => s.clear())
  await withStore('kv', 'readwrite', (s) => s.clear())
}
