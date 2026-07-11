import { quoteIdent, runSQL } from './duckdb'
import { columnInfoFor, formatValue } from './values'
import type { ColumnProfile, TableProfile } from '../state/types'

const HISTOGRAM_BINS = 24
const TOP_VALUES = 8
/** Columns beyond this only get the base stats — keeps wide tables snappy. */
const DETAIL_COLUMN_CAP = 30

interface SummarizeRow {
  column_name: string
  column_type: string
  min: unknown
  max: unknown
  approx_unique: unknown
  avg: unknown
  std: unknown
  q25: unknown
  q50: unknown
  q75: unknown
  count: unknown
  null_percentage: unknown
}

const str = (v: unknown): string | undefined =>
  v === null || v === undefined ? undefined : String(v)

const num = (v: unknown): number => {
  if (v === null || v === undefined) return NaN
  return typeof v === 'bigint' ? Number(v) : Number(v)
}

async function numericHistogram(
  table: string,
  column: string,
  lo: number,
  hi: number,
  isTemporal: boolean,
): Promise<{ label: string; count: number }[] | undefined> {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return undefined
  const col = quoteIdent(column)
  const expr = isTemporal ? `epoch(${col})` : col
  if (hi <= lo) {
    // Single-valued column: one full bar.
    const r = await runSQL(
      `SELECT count(*)::DOUBLE AS n FROM ${quoteIdent(table)} WHERE ${col} IS NOT NULL`,
    )
    const only = r.table.toArray()[0] as { n: number }
    const label = isTemporal ? new Date(lo * 1000).toISOString().slice(0, 10) : String(lo)
    return [{ label, count: Number(only.n) }]
  }
  const span = hi - lo
  const result = await runSQL(`
    SELECT LEAST(FLOOR((${expr} - ${lo}) / ${span} * ${HISTOGRAM_BINS})::INT, ${HISTOGRAM_BINS - 1}) AS bin,
           count(*)::DOUBLE AS n
    FROM ${quoteIdent(table)}
    WHERE ${col} IS NOT NULL
    GROUP BY 1 ORDER BY 1
  `)
  const byBin = new Map<number, number>()
  for (const row of result.table.toArray() as { bin: number; n: number }[]) {
    byBin.set(Number(row.bin), Number(row.n))
  }
  const bins: { label: string; count: number }[] = []
  for (let b = 0; b < HISTOGRAM_BINS; b++) {
    const start = lo + (span * b) / HISTOGRAM_BINS
    const label = isTemporal
      ? new Date(start * 1000).toISOString().slice(0, 10)
      : Math.abs(start) >= 1000
        ? start.toExponential(2)
        : String(Math.round(start * 100) / 100)
    bins.push({ label, count: byBin.get(b) ?? 0 })
  }
  return bins
}

async function topValues(
  table: string,
  column: string,
): Promise<{ value: string; count: number }[]> {
  const col = quoteIdent(column)
  const result = await runSQL(`
    SELECT ${col}::VARCHAR AS v, count(*)::DOUBLE AS n
    FROM ${quoteIdent(table)}
    WHERE ${col} IS NOT NULL
    GROUP BY 1 ORDER BY n DESC, v ASC
    LIMIT ${TOP_VALUES}
  `)
  return (result.table.toArray() as { v: string; n: number }[]).map((r) => ({
    value: String(r.v),
    count: Number(r.n),
  }))
}

/** Build the full column-by-column profile for a table. */
export async function profileTable(tableName: string): Promise<TableProfile> {
  const summarize = await runSQL(`SUMMARIZE ${quoteIdent(tableName)}`)
  const rows = summarize.table.toArray() as unknown as SummarizeRow[]
  const totalRows = rows.length > 0 ? num(rows[0].count) : 0

  const columns: ColumnProfile[] = []
  for (const [index, row] of rows.entries()) {
    const info = columnInfoFor(row.column_name, row.column_type)
    const nullPct = num(row.null_percentage)
    const profile: ColumnProfile = {
      column: info,
      count: totalRows,
      nullCount: Number.isFinite(nullPct) ? Math.round((totalRows * nullPct) / 100) : 0,
      approxUnique: Number.isFinite(num(row.approx_unique)) ? num(row.approx_unique) : 0,
      min: str(row.min),
      max: str(row.max),
      avg: str(row.avg),
      std: str(row.std),
      q25: str(row.q25),
      q50: str(row.q50),
      q75: str(row.q75),
    }

    if (index < DETAIL_COLUMN_CAP && totalRows > 0) {
      try {
        const isTemporal = info.kind === 'date' || info.kind === 'timestamp'
        const isNumeric = info.kind === 'integer' || info.kind === 'number'
        if (isTemporal) {
          const range = await runSQL(
            `SELECT epoch(min(${quoteIdent(info.name)}))::DOUBLE AS lo, epoch(max(${quoteIdent(info.name)}))::DOUBLE AS hi FROM ${quoteIdent(tableName)}`,
          )
          const { lo, hi } = range.table.toArray()[0] as { lo: number; hi: number }
          profile.histogram = await numericHistogram(tableName, info.name, Number(lo), Number(hi), true)
          if (profile.min) profile.min = formatValue(new Date(Number(lo) * 1000), info.kind) ?? profile.min
          if (profile.max) profile.max = formatValue(new Date(Number(hi) * 1000), info.kind) ?? profile.max
        } else if (isNumeric && profile.approxUnique > 12) {
          profile.histogram = await numericHistogram(
            tableName,
            info.name,
            num(row.min),
            num(row.max),
            false,
          )
        } else if (info.kind === 'text' || info.kind === 'boolean' || (isNumeric && profile.approxUnique <= 12)) {
          profile.topValues = await topValues(tableName, info.name)
        }
      } catch {
        // Detail stats are best-effort; the base SUMMARIZE row still shows.
      }
    }
    columns.push(profile)
  }

  return { tableName, rowCount: totalRows, columns, generatedAt: Date.now() }
}
