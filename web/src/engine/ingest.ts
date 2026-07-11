import * as duckdb from '@duckdb/duckdb-wasm'
import sqlWasmUrl from 'sql.js/dist/sql-wasm.wasm?url'
import { getDB, insertArrowIPC, quoteIdent, quoteString, runSQL } from './duckdb'
import {
  deleteTableRecord,
  putFile,
  putTable,
  type IngestMethod,
  type StoredTable,
} from './persist'
import { uid, useStore } from '../state/store'

export type FileKind = IngestMethod | 'zip'

export function detectKind(fileName: string): FileKind | null {
  const lower = fileName.toLowerCase().replace(/\.gz$/, '')
  const ext = lower.slice(lower.lastIndexOf('.') + 1)
  switch (ext) {
    case 'csv':
    case 'tsv':
    case 'txt':
      return 'csv'
    case 'json':
    case 'ndjson':
    case 'jsonl':
      return 'json'
    case 'parquet':
    case 'pq':
      return 'parquet'
    case 'xlsx':
    case 'xls':
    case 'xlsm':
      return 'xlsx'
    case 'sqlite':
    case 'sqlite3':
    case 'db':
      return 'sqlite'
    case 'arrow':
    case 'feather':
    case 'ipc':
      return 'arrow'
    case 'zip':
      return fileName.toLowerCase().endsWith('.zip') ? 'zip' : null
    default:
      return null
  }
}

export const SUPPORTED_HINT =
  'Quarry reads CSV, TSV, JSON, NDJSON, Parquet, Excel (.xlsx), SQLite, Arrow, and .zip/.gz of those.'

/** Sanitize a filename into a SQL-friendly table name, unique among `taken`. */
export function tableNameFor(rawBase: string, taken: Set<string>): string {
  let base = rawBase
    .replace(/\.[A-Za-z0-9]+(\.gz)?$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  if (!base) base = 'data'
  if (/^\d/.test(base)) base = `t_${base}`
  let name = base
  let suffix = 2
  while (taken.has(name)) {
    name = `${base}_${suffix}`
    suffix += 1
  }
  taken.add(name)
  return name
}

function takenNames(): Set<string> {
  return new Set(useStore.getState().tables.map((t) => t.name))
}

async function registerFile(registeredName: string, file: File): Promise<void> {
  const db = await getDB()
  await db.registerFileHandle(
    registeredName,
    file,
    duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
    true,
  )
}

/**
 * CSV ingest with graduated fallbacks: strict sniff → skip bad rows →
 * everything-as-text. Returns a note when a fallback was needed.
 */
async function createTableFromCsv(tableName: string, registeredName: string): Promise<string | null> {
  const target = quoteIdent(tableName)
  const src = quoteString(registeredName)
  try {
    await runSQL(`CREATE OR REPLACE TABLE ${target} AS FROM read_csv(${src})`)
    return null
  } catch (first) {
    try {
      await runSQL(
        `CREATE OR REPLACE TABLE ${target} AS FROM read_csv(${src}, ignore_errors=true)`,
      )
      return 'some malformed rows were skipped'
    } catch {
      try {
        await runSQL(
          `CREATE OR REPLACE TABLE ${target} AS FROM read_csv(${src}, all_varchar=true, ignore_errors=true)`,
        )
        return 'columns loaded as text (types could not be inferred)'
      } catch {
        throw first
      }
    }
  }
}

async function createTableFromJson(tableName: string, registeredName: string): Promise<void> {
  await runSQL(
    `CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS FROM read_json_auto(${quoteString(registeredName)})`,
  )
}

async function createViewFromParquet(tableName: string, registeredName: string): Promise<void> {
  // A view keeps the (compressed, columnar) file as the storage — queries
  // scan lazily with row-group pruning instead of copying into wasm memory.
  await runSQL(
    `CREATE OR REPLACE VIEW ${quoteIdent(tableName)} AS SELECT * FROM parquet_scan(${quoteString(registeredName)})`,
  )
}

interface SheetJsModule {
  read: (data: ArrayBuffer, opts: object) => {
    SheetNames: string[]
    Sheets: Record<string, unknown>
  }
  utils: { sheet_to_csv: (sheet: unknown, opts?: object) => string }
}

interface PinnedTable {
  tableName: string
  sheet?: string
  sourceTable?: string
}

/** One xlsx sheet or sqlite table restored/ingested under a known name. */
interface CreatedTable {
  tableName: string
  method: IngestMethod
  registeredName: string
  sheet?: string
  sourceTable?: string
  note?: string
}

/** Drop tables created so far when a multi-table ingest fails partway. */
async function rollbackCreated(created: CreatedTable[]): Promise<void> {
  for (const t of created) {
    await runSQL(`DROP TABLE IF EXISTS ${quoteIdent(t.tableName)}`).catch(() => undefined)
  }
}

async function ingestXlsx(
  file: File,
  fileId: string,
  baseName: string,
  taken: Set<string>,
  pinned?: PinnedTable[],
): Promise<CreatedTable[]> {
  const XLSX = (await import('xlsx')) as unknown as SheetJsModule
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
  const db = await getDB()
  const created: CreatedTable[] = []
  const sheetsWanted = pinned
    ? pinned.map((p) => p.sheet!).filter(Boolean)
    : workbook.SheetNames
  const nonEmpty = sheetsWanted.filter((s) => {
    const csv = workbook.Sheets[s] ? XLSX.utils.sheet_to_csv(workbook.Sheets[s], { blankrows: false }) : ''
    return csv.trim().length > 0
  })
  try {
    for (const sheet of nonEmpty) {
      const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[sheet], { blankrows: false })
      const registeredName = `${fileId}_${sheet.replace(/[^A-Za-z0-9_-]+/g, '_')}.csv`
      await db.registerFileText(registeredName, csv)
      const pinnedName = pinned?.find((p) => p.sheet === sheet)?.tableName
      const tableName =
        pinnedName ??
        (nonEmpty.length === 1 ? tableNameFor(baseName, taken) : tableNameFor(`${baseName}_${sheet}`, taken))
      const note = await createTableFromCsv(tableName, registeredName)
      created.push({
        tableName,
        method: 'xlsx',
        registeredName,
        sheet,
        note: note ?? undefined,
      })
    }
  } catch (e) {
    await rollbackCreated(created)
    throw e
  }
  if (created.length === 0) throw new Error('No non-empty sheets found in workbook')
  return created
}

interface SqlJsStatic {
  Database: new (data: Uint8Array) => SqlJsDatabase
}
interface SqlJsDatabase {
  exec: (
    sql: string,
    params?: undefined,
    config?: { useBigInt?: boolean },
  ) => { columns: string[]; values: unknown[][] }[]
  close: () => void
}

/**
 * Encode one sql.js value as a JSON token. BigInt is emitted as a bare
 * numeric literal (valid JSON) so 64-bit integers survive losslessly into
 * DuckDB; JSON.stringify would have thrown on it.
 */
function jsonToken(v: unknown): string {
  if (v === null || v === undefined) return 'null'
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'number') return Number.isFinite(v) ? JSON.stringify(v) : 'null'
  if (v instanceof Uint8Array) return 'null' // BLOBs aren't representable
  return JSON.stringify(v)
}

async function ingestSqlite(
  file: File,
  fileId: string,
  baseName: string,
  taken: Set<string>,
  pinned?: PinnedTable[],
): Promise<CreatedTable[]> {
  const initSqlJs = (await import('sql.js')).default as unknown as (
    opts: object,
  ) => Promise<SqlJsStatic>
  const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl })
  const sqliteDb = new SQL.Database(new Uint8Array(await file.arrayBuffer()))
  const created: CreatedTable[] = []
  try {
    const listed = sqliteDb.exec(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    const allTables = listed.length ? (listed[0].values.map((v) => String(v[0])) as string[]) : []
    const wanted = pinned ? pinned.map((p) => p.sourceTable!).filter((t) => allTables.includes(t)) : allTables
    if (wanted.length === 0) throw new Error('No tables found in SQLite file')
    const db = await getDB()
    try {
      for (const sourceTable of wanted) {
        // useBigInt keeps 64-bit integers lossless; jsonToken() emits them
        // as bare JSON number literals DuckDB parses back to BIGINT.
        const rows = sqliteDb.exec(
          `SELECT * FROM "${sourceTable.replaceAll('"', '""')}"`,
          undefined,
          { useBigInt: true },
        )
        const registeredName = `${fileId}_${sourceTable.replace(/[^A-Za-z0-9_-]+/g, '_')}.ndjson`
        let ndjson = ''
        if (rows.length) {
          const { columns, values } = rows[0]
          const keys = columns.map((c) => JSON.stringify(c))
          const lines: string[] = []
          for (const row of values) {
            const parts: string[] = []
            for (let i = 0; i < keys.length; i++) {
              parts.push(`${keys[i]}:${jsonToken(row[i])}`)
            }
            lines.push(`{${parts.join(',')}}`)
          }
          ndjson = lines.join('\n')
        }
        await db.registerFileText(registeredName, ndjson)
        const pinnedName = pinned?.find((p) => p.sourceTable === sourceTable)?.tableName
        const tableName =
          pinnedName ??
          (wanted.length === 1 ? tableNameFor(baseName, taken) : tableNameFor(`${baseName}_${sourceTable}`, taken))
        if (ndjson.length === 0) {
          // Empty source table: create an empty single-column placeholder.
          await runSQL(`CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS SELECT NULL AS empty WHERE false`)
        } else {
          // sample_size=-1 scans everything: SQLite columns are dynamically
          // typed, so a sampled schema can fail on late mixed-type rows.
          await runSQL(
            `CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS FROM read_json_auto(${quoteString(registeredName)}, format='newline_delimited', sample_size=-1)`,
          )
        }
        created.push({ tableName, method: 'sqlite', registeredName, sourceTable })
      }
    } catch (e) {
      await rollbackCreated(created)
      throw e
    }
  } finally {
    sqliteDb.close()
  }
  return created
}

/**
 * Ingest a single (non-zip) file, creating one or more DuckDB tables.
 * `taken` is shared across a batch so same-named files dedupe against each
 * other, not just against the (possibly stale) store catalog.
 */
async function ingestOne(
  file: File,
  kind: IngestMethod,
  fileId: string,
  taken: Set<string>,
  pinned?: PinnedTable[],
): Promise<CreatedTable[]> {
  const baseName = file.name

  if (kind === 'xlsx') return ingestXlsx(file, fileId, baseName, taken, pinned)
  if (kind === 'sqlite') return ingestSqlite(file, fileId, baseName, taken, pinned)

  const tableName = pinned?.[0]?.tableName ?? tableNameFor(baseName, taken)

  if (kind === 'arrow') {
    const bytes = new Uint8Array(await file.arrayBuffer())
    await insertArrowIPC(tableName, bytes)
    return [{ tableName, method: 'arrow', registeredName: '' }]
  }

  // Keep the original extension so DuckDB can infer format + compression.
  const registeredName = `${fileId}_${file.name.replace(/[^A-Za-z0-9_.-]+/g, '_')}`
  await registerFile(registeredName, file)

  if (kind === 'csv') {
    const note = await createTableFromCsv(tableName, registeredName)
    return [{ tableName, method: 'csv', registeredName, note: note ?? undefined }]
  }
  if (kind === 'json') {
    await createTableFromJson(tableName, registeredName)
    return [{ tableName, method: 'json', registeredName }]
  }
  await createViewFromParquet(tableName, registeredName)
  return [{ tableName, method: 'parquet', registeredName }]
}

async function expandZip(file: File): Promise<File[]> {
  const { unzipSync } = await import('fflate')
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const files: File[] = []
  for (const [path, bytes] of Object.entries(entries)) {
    const name = path.split('/').pop() ?? path
    if (!name || name.startsWith('.') || path.endsWith('/')) continue
    const kind = detectKind(name)
    if (!kind || kind === 'zip') continue
    // Uint8Array -> fresh ArrayBuffer keeps TS + structured-clone happy.
    files.push(new File([bytes.slice().buffer as ArrayBuffer], name))
  }
  if (files.length === 0) {
    throw new Error(`No supported files inside ${file.name}. ${SUPPORTED_HINT}`)
  }
  return files
}

export interface IngestOutcome {
  createdTables: string[]
}

/**
 * Main entry: ingest user-provided files (from drop, picker, URL, or sample
 * loader), persist them for reload, and refresh the catalog.
 */
export async function ingestFiles(inputFiles: File[]): Promise<IngestOutcome> {
  const { pushToast, startIngest, finishIngest } = useStore.getState()
  const createdTables: string[] = []

  // Expand zips first so each member is handled (and persisted) on its own.
  const files: File[] = []
  for (const f of inputFiles) {
    if (detectKind(f.name) === 'zip') {
      try {
        files.push(...(await expandZip(f)))
      } catch (e) {
        pushToast('error', e instanceof Error ? e.message : String(e))
      }
    } else {
      files.push(f)
    }
  }

  const taken = takenNames()
  for (const file of files) {
    const kind = detectKind(file.name)
    if (!kind || kind === 'zip') {
      pushToast('error', `Can't read ${file.name}. ${SUPPORTED_HINT}`)
      continue
    }
    const fileId = uid('f')
    startIngest(file.name)
    try {
      const created = await ingestOne(file, kind, fileId, taken)
      await putFile({ id: fileId, name: file.name, blob: file })
      for (const t of created) {
        await putTable({
          tableName: t.tableName,
          fileId,
          method: t.method,
          registeredName: t.registeredName,
          sheet: t.sheet,
          sourceTable: t.sourceTable,
          createdAt: Date.now(),
        })
        createdTables.push(t.tableName)
        pushToast(
          'success',
          `${t.tableName} ready${t.note ? ` — ${t.note}` : ''}`,
        )
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      pushToast('error', `${file.name}: ${message.slice(0, 300)}`)
    } finally {
      finishIngest(file.name)
    }
  }
  return { createdTables }
}

/** Fetch a remote file and ingest it. Subject to the host's CORS policy. */
export async function ingestFromUrl(url: string): Promise<IngestOutcome> {
  const { pushToast } = useStore.getState()
  let response: Response
  try {
    response = await fetch(url)
  } catch {
    pushToast(
      'error',
      'Could not fetch that URL — the host must allow cross-origin requests (CORS). Download the file and drop it in instead.',
    )
    return { createdTables: [] }
  }
  if (!response.ok) {
    pushToast('error', `Fetch failed: HTTP ${response.status}`)
    return { createdTables: [] }
  }
  try {
    const blob = await response.blob()
    const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() || 'remote.csv')
    return await ingestFiles([new File([blob], name)])
  } catch (e) {
    pushToast('error', `Download failed: ${e instanceof Error ? e.message : String(e)}`)
    return { createdTables: [] }
  }
}

/**
 * Recreate a persisted table from its stored file. Used at boot.
 * Throws when the blob is gone or the ingest no longer succeeds.
 */
export async function restoreTable(record: StoredTable, blob: Blob, fileName: string): Promise<void> {
  const file = new File([blob], fileName)
  const kind = record.method
  await ingestOne(file, kind, record.fileId, new Set(), [
    { tableName: record.tableName, sheet: record.sheet, sourceTable: record.sourceTable },
  ])
}

/** Drop a table/view from DuckDB and forget its persistence record. */
export async function dropTable(tableName: string, kind: 'table' | 'view'): Promise<void> {
  await runSQL(`DROP ${kind === 'view' ? 'VIEW' : 'TABLE'} IF EXISTS ${quoteIdent(tableName)}`)
  await deleteTableRecord(tableName)
}
