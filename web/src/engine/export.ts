import { getDB, quoteIdent, runSQL } from './duckdb'
import { isSingleSelect } from './sqlsplit'
import { columnInfoFromField, formatValue } from './values'
import type { Cell, QueryResult } from '../state/types'
import { uid } from '../state/store'

export type ExportFormat = 'csv' | 'json' | 'parquet'

const FORMAT_OPTIONS: Record<ExportFormat, string> = {
  csv: '(FORMAT csv, HEADER)',
  json: '(FORMAT json, ARRAY true)',
  parquet: '(FORMAT parquet)',
}

const MIME: Record<ExportFormat, string> = {
  csv: 'text/csv',
  json: 'application/json',
  parquet: 'application/octet-stream',
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * Export a query (single SELECT) or a whole table via DuckDB's COPY — the
 * engine writes the file natively, so types are exact for every format.
 */
export async function exportQuery(
  source: { sql: string } | { tableName: string },
  format: ExportFormat,
  baseName: string,
): Promise<void> {
  const outName = `${uid('export')}.${format}`
  const selectable =
    'tableName' in source
      ? `SELECT * FROM ${quoteIdent(source.tableName)}`
      : source.sql.trim().replace(/;\s*$/, '')
  if ('sql' in source && !isSingleSelect(source.sql)) {
    throw new Error('Only a single SELECT statement can be exported')
  }
  // Newline before ')' so a trailing line comment can't swallow the COPY tail.
  await runSQL(`COPY (${selectable}\n) TO '${outName}' ${FORMAT_OPTIONS[format]}`)
  const db = await getDB()
  try {
    const bytes = await db.copyFileToBuffer(outName)
    // Uint8Array -> fresh ArrayBuffer copy keeps the Blob detached from wasm memory.
    downloadBlob(new Blob([bytes.slice().buffer as ArrayBuffer], { type: MIME[format] }), `${baseName}.${format}`)
  } finally {
    await db.dropFile(outName).catch(() => undefined)
  }
}

const tsvSafe = (s: string) => s.replaceAll('\t', ' ').replaceAll('\n', ' ').replaceAll('\r', ' ')

/** Result rows as TSV — pastes cleanly into spreadsheets. */
export function resultToTsv(result: QueryResult, maxCells = 400_000): { text: string; truncated: boolean } {
  const fields = result.table.schema.fields
  const columns = fields.map((f) => columnInfoFromField(f))
  // Positional access: name-based row lookup breaks on duplicate column
  // names and columns named like Object.prototype members.
  const vectors = columns.map((_, i) => result.table.getChildAt(i))
  const maxRows = Math.max(1, Math.floor(maxCells / Math.max(1, columns.length)))
  const rows = Math.min(result.table.numRows, maxRows)
  const lines: string[] = [columns.map((c) => tsvSafe(c.name)).join('\t')]
  for (let r = 0; r < rows; r++) {
    const cells = columns.map((c, i) => {
      const v = formatValue(vectors[i]?.get(r), c.kind)
      return v === null ? '' : tsvSafe(v)
    })
    lines.push(cells.join('\t'))
  }
  return { text: lines.join('\n'), truncated: rows < result.table.numRows }
}

/** Serialize the notebook to a runnable .sql script. */
export function notebookToSql(cells: Cell[]): string {
  const parts = cells
    .filter((c) => c.sql.trim())
    .map((c) =>
      c.kind === 'markdown'
        ? c.sql
            .split('\n')
            .map((line) => `-- ${line}`)
            .join('\n')
        : // Semicolon on its own line so a trailing SQL comment can't eat it.
          c.sql.trim().replace(/;\s*$/, '') + '\n;',
    )
  return `-- Exported from quarry (https://quarry.zackwithers.com)\n\n${parts.join('\n\n')}\n`
}
