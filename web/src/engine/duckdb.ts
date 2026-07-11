import * as duckdb from '@duckdb/duckdb-wasm'
import ehWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'
import { Table, tableFromArrays } from 'apache-arrow'
import type { ColumnInfo, QueryResult, TableInfo } from '../state/types'
import { columnInfoFor } from './values'
import { splitStatements } from './sqlsplit'

// Only the eh (wasm exception handling) bundle ships: every 2024+ browser
// supports it, and the mvp fallback is a *larger* 41 MB download. The mvp
// slot points at the same eh assets purely to satisfy the type — selectBundle
// prefers eh whenever the browser supports it, which all current ones do.
const BUNDLES: duckdb.DuckDBBundles = {
  mvp: { mainModule: ehWasm, mainWorker: ehWorker },
  eh: { mainModule: ehWasm, mainWorker: ehWorker },
}

let dbPromise: Promise<duckdb.AsyncDuckDB> | null = null

export function getDB(): Promise<duckdb.AsyncDuckDB> {
  if (!dbPromise) {
    dbPromise = boot()
  }
  return dbPromise
}

async function boot(): Promise<duckdb.AsyncDuckDB> {
  const bundle = await duckdb.selectBundle(BUNDLES)
  if (!bundle.mainModule || !bundle.mainWorker) {
    throw new Error(
      'This browser is missing WebAssembly features DuckDB needs. Please use a current Chrome, Edge, Firefox, or Safari.',
    )
  }
  const worker = new Worker(bundle.mainWorker)
  const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING)
  const db = new duckdb.AsyncDuckDB(logger, worker)
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker)
  await db.open({
    path: ':memory:',
    query: {
      // Decimals as raw int128 and µs-timestamps as lossy floats are unusable
      // downstream; BigInt stays lossless and is handled by the value layer.
      castDecimalToDouble: true,
      castTimestampToDate: true,
    },
  })
  return db
}

export async function engineVersion(): Promise<string> {
  const db = await getDB()
  return db.getVersion()
}

/**
 * All SQL funnels through one connection and a promise queue: DuckDB-WASM is
 * single-threaded anyway, and serializing here gives deterministic ordering
 * between ingests, cell runs, and catalog refreshes.
 */
let connPromise: Promise<duckdb.AsyncDuckDBConnection> | null = null
let queue: Promise<unknown> = Promise.resolve()

async function getConn(): Promise<duckdb.AsyncDuckDBConnection> {
  if (!connPromise) {
    connPromise = getDB().then((db) => db.connect())
  }
  return connPromise
}

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  // Keep the chain alive whether or not the job fails.
  queue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * Cancellation is per-job: each runSQL call gets a job key (the cell id for
 * cell runs). Cancelling a queued job marks it so it aborts when it dequeues;
 * cancelling the executing job also interrupts the engine.
 */
const cancelledJobs = new Set<string>()
let executingJob: string | null = null
let activeConn: duckdb.AsyncDuckDBConnection | null = null
let anonJobCounter = 0

export function requestCancel(jobKey: string): void {
  cancelledJobs.add(jobKey)
  if (executingJob === jobKey) {
    void activeConn?.cancelSent()
  }
}

export class QueryCancelledError extends Error {
  constructor() {
    super('Query cancelled')
    this.name = 'QueryCancelledError'
  }
}

/**
 * Run one or more SQL statements. Statements execute in order; the last one
 * that produces rows becomes the returned result. Pass a jobKey to make the
 * run cancellable via requestCancel(jobKey).
 */
export function runSQL(sqlText: string, opts?: { jobKey?: string }): Promise<QueryResult> {
  const jobKey = opts?.jobKey ?? `anon_${anonJobCounter++}`
  return enqueue(async () => {
    const conn = await getConn()
    const started = performance.now()
    const statements = splitStatements(sqlText)
    if (statements.length === 0) {
      throw new Error('Nothing to run')
    }
    executingJob = jobKey
    activeConn = conn
    try {
      if (cancelledJobs.has(jobKey)) throw new QueryCancelledError()
      let lastTable: Table | null = null
      for (const statement of statements) {
        if (cancelledJobs.has(jobKey)) throw new QueryCancelledError()
        try {
          // send() streams record batches, which is what makes cancel possible
          // between batches of a long result.
          const reader = await conn.send(statement, true)
          const batches = []
          for await (const batch of reader) {
            if (cancelledJobs.has(jobKey)) {
              await conn.cancelSent()
              throw new QueryCancelledError()
            }
            batches.push(batch)
          }
          if (batches.length > 0) {
            const table = new Table(batches)
            // DDL/utility statements produce an empty zero-column table —
            // don't let those shadow a real result.
            if (table.numCols > 0) lastTable = table
          }
        } catch (e) {
          // An engine error caused by our own interrupt is still a cancel.
          if (cancelledJobs.has(jobKey)) throw new QueryCancelledError()
          throw e
        }
      }
      const elapsedMs = performance.now() - started
      if (lastTable && lastTable.numCols > 0) {
        return { table: lastTable, rowCount: lastTable.numRows, elapsedMs }
      }
      return {
        table: tableFromArrays({}),
        rowCount: 0,
        elapsedMs,
        statement: true,
      }
    } finally {
      executingJob = null
      activeConn = null
      cancelledJobs.delete(jobKey)
    }
  })
}

/** Create a table from Arrow IPC bytes (.arrow / .feather files). */
export function insertArrowIPC(name: string, bytes: Uint8Array): Promise<void> {
  return enqueue(async () => {
    const conn = await getConn()
    await conn.insertArrowFromIPCStream(bytes, { name, create: true })
  })
}

/** Quote an identifier for safe embedding in SQL. */
export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

/** Quote a string literal for safe embedding in SQL. */
export function quoteString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

interface CatalogRow {
  table_name: string
  table_type: string
  column_name: string
  data_type: string
}

/** Read the current catalog: user tables/views with their columns and row counts. */
export async function fetchCatalog(): Promise<TableInfo[]> {
  // Scoping to the current (non-temp) catalog keeps the internal qN TEMP
  // views out, and the three-way join key prevents same-named tables in
  // other catalogs from cross-joining into one corrupted entry.
  const result = await runSQL(`
    SELECT t.table_name, t.table_type, c.column_name, c.data_type
    FROM information_schema.tables t
    JOIN information_schema.columns c
      ON t.table_name = c.table_name
     AND t.table_schema = c.table_schema
     AND t.table_catalog = c.table_catalog
    WHERE t.table_schema = 'main' AND t.table_catalog = current_database()
    ORDER BY t.table_name, c.ordinal_position
  `)
  const byTable = new Map<string, { kind: 'table' | 'view'; columns: ColumnInfo[] }>()
  for (const row of result.table.toArray() as unknown as CatalogRow[]) {
    let entry = byTable.get(row.table_name)
    if (!entry) {
      entry = { kind: row.table_type === 'VIEW' ? 'view' : 'table', columns: [] }
      byTable.set(row.table_name, entry)
    }
    entry.columns.push(columnInfoFor(row.column_name, row.data_type))
  }
  const names = [...byTable.keys()]
  const counts = await Promise.all(
    names.map(async (name) => {
      try {
        const r = await runSQL(`SELECT count(*)::DOUBLE AS n FROM ${quoteIdent(name)}`)
        return Number((r.table.toArray()[0] as { n: number }).n)
      } catch {
        return -1
      }
    }),
  )
  return names.map((name, i) => {
    const entry = byTable.get(name)!
    return { name, kind: entry.kind, rowCount: counts[i], columns: entry.columns }
  })
}
