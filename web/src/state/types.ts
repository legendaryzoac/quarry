import type { Table } from 'apache-arrow'

/** Broad rendering category derived from the DuckDB column type. */
export type ColumnKind =
  | 'integer'
  | 'number'
  | 'text'
  | 'boolean'
  | 'date'
  | 'timestamp'
  | 'time'
  | 'other'

export interface ColumnInfo {
  name: string
  /** Raw DuckDB type, e.g. "VARCHAR", "DECIMAL(10,2)" */
  sqlType: string
  kind: ColumnKind
}

/** How a table came to exist — enough to recreate it on reload. */
export interface SourceInfo {
  /** IndexedDB key of the original file blob, when ingested from a file. */
  fileId?: string
  fileName?: string
  url?: string
  bytes?: number
  /** Name the file is registered under in DuckDB's virtual FS. */
  registeredName?: string
  /** SQL that recreates the table given the registered file. */
  ingestSql: string
}

export interface TableInfo {
  name: string
  kind: 'table' | 'view'
  rowCount: number
  columns: ColumnInfo[]
  source?: SourceInfo
}

export type CellStatus = 'idle' | 'running' | 'ok' | 'error'

export interface QueryResult {
  table: Table
  rowCount: number
  elapsedMs: number
  /** Set when this was a statement without a result set (e.g. CREATE TABLE). */
  statement?: boolean
  /** Temp view registered for this result (q1/q2/…), when applicable. */
  viewName?: string
}

export type ChartType = 'bar' | 'line' | 'area' | 'scatter'

export interface ChartConfig {
  type: ChartType
  x?: string
  y?: string
  /** Optional column to group into multiple series. */
  series?: string
}

export type ResultView = 'table' | 'chart'

export interface Cell {
  id: string
  kind: 'sql' | 'markdown'
  /** SQL text, or markdown source for markdown cells. */
  sql: string
  status: CellStatus
  error?: string
  result?: QueryResult
  view: ResultView
  chart: ChartConfig
  /** Markdown cells: false while being edited. */
  rendered?: boolean
}

export interface ColumnProfile {
  column: ColumnInfo
  count: number
  nullCount: number
  approxUnique: number
  min?: string
  max?: string
  avg?: string
  std?: string
  q25?: string
  q50?: string
  q75?: string
  /** Numeric/date columns: equal-width bin counts for a sparkline histogram. */
  histogram?: { label: string; count: number }[]
  /** Text/bool/low-cardinality columns: most frequent values. */
  topValues?: { value: string; count: number }[]
}

export interface TableProfile {
  tableName: string
  rowCount: number
  columns: ColumnProfile[]
  generatedAt: number
}

export type EngineStatus = 'booting' | 'ready' | 'error'

export interface Toast {
  id: string
  kind: 'info' | 'error' | 'success'
  message: string
}
