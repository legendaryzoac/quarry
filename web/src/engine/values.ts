import { DataType, DateUnit, type Field } from 'apache-arrow'
import type { ColumnInfo, ColumnKind } from '../state/types'

/** Map a DuckDB type name (from information_schema) to a rendering kind. */
export function kindFromSqlType(sqlType: string): ColumnKind {
  const t = sqlType.toUpperCase()
  if (/^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT)/.test(t)) {
    return 'integer'
  }
  if (/^(DOUBLE|FLOAT|REAL|DECIMAL|NUMERIC)/.test(t)) return 'number'
  if (t === 'BOOLEAN') return 'boolean'
  if (t === 'DATE') return 'date'
  if (t.startsWith('TIMESTAMP')) return 'timestamp'
  if (t.startsWith('TIME')) return 'time'
  if (/^(VARCHAR|CHAR|TEXT|STRING|UUID|ENUM)/.test(t)) return 'text'
  return 'other'
}

export function columnInfoFor(name: string, sqlType: string): ColumnInfo {
  return { name, sqlType, kind: kindFromSqlType(sqlType) }
}

/** Map an Arrow field (query result schema) to a rendering kind + readable type. */
export function columnInfoFromField(field: Field): ColumnInfo {
  const t = field.type
  let kind: ColumnKind = 'other'
  let sqlType = String(t)
  if (DataType.isInt(t)) {
    kind = 'integer'
    sqlType = `INT${t.bitWidth}`
  } else if (DataType.isFloat(t) || DataType.isDecimal(t)) {
    kind = 'number'
    sqlType = 'DOUBLE'
  } else if (DataType.isBool(t)) {
    kind = 'boolean'
    sqlType = 'BOOLEAN'
  } else if (DataType.isDate(t)) {
    // castTimestampToDate delivers TIMESTAMP columns as Date64 (millisecond
    // unit); genuine DATE columns arrive as Date32 (day unit).
    if (t.unit === DateUnit.MILLISECOND) {
      kind = 'timestamp'
      sqlType = 'TIMESTAMP'
    } else {
      kind = 'date'
      sqlType = 'DATE'
    }
  } else if (DataType.isTimestamp(t)) {
    kind = 'timestamp'
    sqlType = 'TIMESTAMP'
  } else if (DataType.isTime(t)) {
    kind = 'time'
    sqlType = 'TIME'
  } else if (DataType.isUtf8(t) || DataType.isLargeUtf8(t)) {
    kind = 'text'
    sqlType = 'VARCHAR'
  } else if (DataType.isList(t) || DataType.isStruct(t) || DataType.isMap(t)) {
    kind = 'other'
    sqlType = DataType.isList(t) ? 'LIST' : DataType.isStruct(t) ? 'STRUCT' : 'MAP'
  } else if (DataType.isBinary(t)) {
    kind = 'other'
    sqlType = 'BLOB'
  }
  return { name: field.name, sqlType, kind }
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

function formatDate(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

function formatTimestamp(d: Date): string {
  const ms = d.getUTCMilliseconds()
  return (
    `${formatDate(d)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
    (ms ? `.${pad(ms, 3)}` : '')
  )
}

/** JSON.stringify that survives BigInt and typed arrays. */
export function safeStringify(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (typeof v === 'bigint') {
      return v >= BigInt(Number.MIN_SAFE_INTEGER) && v <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(v)
        : v.toString()
    }
    if (v instanceof Uint8Array) return `<${v.length} bytes>`
    return v
  })
}

/**
 * Format an Arrow cell value for the grid. Returns null only for SQL NULL —
 * the grid renders that distinctly from empty string.
 */
export function formatValue(value: unknown, kind: ColumnKind): string | null {
  if (value === null || value === undefined) return null
  switch (kind) {
    case 'integer':
      return typeof value === 'bigint' ? value.toString() : String(value)
    case 'number': {
      const n = Number(value)
      return Number.isFinite(n) ? String(n) : String(value)
    }
    case 'boolean':
      return value ? 'true' : 'false'
    case 'date': {
      const d = value instanceof Date ? value : new Date(Number(value))
      return Number.isNaN(d.getTime()) ? String(value) : formatDate(d)
    }
    case 'timestamp': {
      const d = value instanceof Date ? value : new Date(Number(value))
      return Number.isNaN(d.getTime()) ? String(value) : formatTimestamp(d)
    }
    case 'time': {
      // Arrow Time64 comes back as BigInt/number of microseconds.
      const micros = typeof value === 'bigint' ? Number(value) : Number(value)
      if (!Number.isFinite(micros)) return String(value)
      const totalSeconds = Math.floor(micros / 1_000_000)
      const h = Math.floor(totalSeconds / 3600)
      const m = Math.floor((totalSeconds % 3600) / 60)
      const s = totalSeconds % 60
      return `${pad(h)}:${pad(m)}:${pad(s)}`
    }
    case 'text':
      return String(value)
    default: {
      if (value instanceof Uint8Array) return `<${value.length} bytes>`
      if (typeof value === 'bigint') return value.toString()
      // List/Struct rows expose toJSON; fall back to String otherwise.
      const asJson = (value as { toJSON?: () => unknown }).toJSON?.()
      if (asJson !== undefined) return safeStringify(asJson)
      if (typeof value === 'object') return safeStringify(value)
      return String(value)
    }
  }
}

/**
 * Convert an Arrow cell value to a plain JS value for charts and clipboard:
 * BigInt→number (or string when unsafe), dates→Date, nested→plain JSON.
 */
export function jsValue(value: unknown, kind: ColumnKind): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') {
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value.toString()
  }
  if (kind === 'date' || kind === 'timestamp') {
    return value instanceof Date ? value : new Date(Number(value))
  }
  if (kind === 'time' || kind === 'other') {
    const formatted = formatValue(value, kind)
    return formatted
  }
  return value
}
