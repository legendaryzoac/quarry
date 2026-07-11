/**
 * Orchestration between the store and the engine: booting, running cells,
 * refreshing the catalog, restoring the workspace, and notebook autosave.
 */
import { newCell, useStore } from '../state/store'
import type { Cell } from '../state/types'
import {
  engineVersion,
  fetchCatalog,
  getDB,
  QueryCancelledError,
  quoteIdent,
  runSQL,
} from './duckdb'
import { restoreTable } from './ingest'
import { isSingleSelect } from './sqlsplit'
import { profileTable } from './profile'
import {
  getFile,
  listTables,
  loadNotebook,
  saveNotebook,
  deleteTableRecord,
  type StoredCell,
} from './persist'

export async function refreshCatalog(): Promise<void> {
  try {
    const tables = await fetchCatalog()
    useStore.getState().setTables(tables)
    // Reconcile persistence: a table dropped via raw SQL (DROP TABLE in a
    // cell) must not resurrect from IndexedDB on the next reload.
    const live = new Set(tables.map((t) => t.name))
    for (const record of await listTables()) {
      if (!live.has(record.tableName)) {
        await deleteTableRecord(record.tableName)
      }
    }
  } catch {
    // Catalog refresh is cosmetic; never let it break a run.
  }
}

/** DDL sniff — cheap check for statements that change the catalog. */
const CATALOG_CHANGERS = /\b(create|drop|alter|attach|detach|insert|delete|update|copy|import)\b/i

export async function runCell(cellId: string): Promise<void> {
  const { cells, setCellRunning, setCellResult, setCellError } = useStore.getState()
  const cell = cells.find((c) => c.id === cellId)
  if (!cell || cell.kind !== 'sql' || !cell.sql.trim()) return
  // Fix the qN ordinal now — structural edits during the run must not shift it.
  const position = cells.filter((c) => c.kind === 'sql').findIndex((c) => c.id === cellId)
  setCellRunning(cellId)
  try {
    const result = await runSQL(cell.sql, { jobKey: cellId })
    // Expose this cell's result to later cells as a q1/q2/... view — unless
    // the SQL mentions that name itself (a self-referential view would wedge).
    const viewName = `q${position + 1}`
    const selfReferential = new RegExp(`\\b${viewName}\\b`).test(cell.sql)
    // Never shadow a real user table that happens to be named q1/q2/….
    const clashesWithTable = useStore.getState().tables.some((t) => t.name === viewName)
    if (position >= 0 && isSingleSelect(cell.sql) && !result.statement && !selfReferential && !clashesWithTable) {
      const registered = await runSQL(
        `CREATE OR REPLACE TEMP VIEW ${quoteIdent(viewName)} AS ${cell.sql.trim().replace(/;\s*$/, '')}\n`,
      ).then(
        () => true,
        () => false,
      )
      if (registered) result.viewName = viewName
    }
    setCellResult(cellId, result)
    if (CATALOG_CHANGERS.test(cell.sql)) await refreshCatalog()
  } catch (e) {
    if (e instanceof QueryCancelledError) {
      setCellError(cellId, 'Cancelled')
    } else {
      setCellError(cellId, e instanceof Error ? e.message : String(e))
    }
  }
}

export async function runAllCells(): Promise<void> {
  const ids = useStore
    .getState()
    .cells.filter((c) => c.kind === 'sql' && c.sql.trim())
    .map((c) => c.id)
  for (const id of ids) {
    await runCell(id)
    const cell = useStore.getState().cells.find((c) => c.id === id)
    if (cell?.status === 'error') break
  }
}

export async function openProfileFor(tableName: string): Promise<void> {
  const store = useStore.getState()
  store.openProfile(tableName)
  if (store.profiles[tableName]) return
  try {
    const profile = await profileTable(tableName)
    useStore.getState().setProfile(profile)
  } catch (e) {
    useStore.getState().pushToast('error', e instanceof Error ? e.message : String(e))
    useStore.getState().openProfile(null)
  }
}

/** Boot: start the engine, restore persisted tables + notebook. */
export async function bootWorkspace(): Promise<void> {
  const store = useStore.getState()
  try {
    await getDB()
    const version = await engineVersion()
    store.setEngineStatus('ready', undefined, version)
  } catch (e) {
    store.setEngineStatus('error', e instanceof Error ? e.message : String(e))
    return
  }

  // Restore persisted notebook text first so the UI fills in immediately.
  try {
    const savedCells = await loadNotebook()
    if (savedCells && savedCells.length > 0) {
      useStore.getState().setCells(
        savedCells.map((s) => {
          const cell = newCell(s.text, s.kind)
          return { ...cell, id: s.id }
        }),
      )
    }
  } catch {
    // Notebook restore is best-effort.
  }

  // Recreate tables from stored file blobs.
  const records = await listTables()
  let restored = 0
  for (const record of records) {
    try {
      const stored = await getFile(record.fileId)
      if (!stored) throw new Error('file missing')
      useStore.getState().startIngest(stored.name)
      try {
        await restoreTable(record, stored.blob, stored.name)
        restored += 1
      } finally {
        useStore.getState().finishIngest(stored.name)
      }
    } catch {
      // Blob unreadable or ingest changed — drop the stale record.
      await deleteTableRecord(record.tableName)
    }
  }
  await refreshCatalog()
  if (restored > 0) {
    useStore
      .getState()
      .pushToast('info', `Workspace restored — ${restored} table${restored === 1 ? '' : 's'} from your last visit`)
  }
}

/** Debounced notebook autosave, subscribed once at app start. */
let saveTimer: ReturnType<typeof setTimeout> | null = null
export function watchNotebook(): void {
  let lastCells: Cell[] | null = null
  useStore.subscribe((state) => {
    if (state.cells === lastCells) return
    lastCells = state.cells
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      const stored: StoredCell[] = useStore.getState().cells.map((c) => ({
        id: c.id,
        kind: c.kind,
        text: c.sql,
      }))
      void saveNotebook(stored)
    }, 500)
  })
}
