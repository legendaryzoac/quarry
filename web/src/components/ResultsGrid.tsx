import { useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Table } from 'apache-arrow'
import { columnInfoFromField, formatValue } from '../engine/values'
import type { ColumnInfo } from '../state/types'
import { useStore } from '../state/store'

const ROW_HEIGHT = 28
const HEADER_HEIGHT = 30
const MAX_CLIENT_SORT_ROWS = 500_000

function columnWidth(col: ColumnInfo): number {
  const base =
    col.kind === 'integer' || col.kind === 'number'
      ? 110
      : col.kind === 'boolean'
        ? 90
        : col.kind === 'date'
          ? 118
          : col.kind === 'timestamp'
            ? 196
            : 200
  return Math.min(340, Math.max(base, col.name.length * 8.2 + 28))
}

const GLYPH: Record<ColumnInfo['kind'], { label: string; cls: string }> = {
  integer: { label: '#', cls: 'text-t-num' },
  number: { label: '#', cls: 'text-t-num' },
  text: { label: 'A', cls: 'text-t-text' },
  boolean: { label: '✓', cls: 'text-t-bool' },
  date: { label: '◷', cls: 'text-t-date' },
  timestamp: { label: '◷', cls: 'text-t-date' },
  time: { label: '◷', cls: 'text-t-date' },
  other: { label: '{}', cls: 'text-ink-faint' },
}

type SortState = { col: number; dir: 'asc' | 'desc' } | null

function compareValues(a: unknown, b: unknown): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1
  if (b === null || b === undefined) return 1
  if (typeof a === 'bigint' && typeof b === 'bigint') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime()
  const an = typeof a === 'bigint' ? Number(a) : a
  const bn = typeof b === 'bigint' ? Number(b) : b
  if (typeof an === 'number' && typeof bn === 'number') return an - bn
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}

export default function ResultsGrid({ table, maxHeight = 420 }: { table: Table; maxHeight?: number }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [sort, setSort] = useState<SortState>(null)
  const pushToast = useStore((s) => s.pushToast)

  const columns = useMemo(() => table.schema.fields.map((f) => columnInfoFromField(f)), [table])
  const widths = useMemo(() => columns.map(columnWidth), [columns])
  // Positional access: name-based StructRow lookup breaks on duplicate
  // column names and columns named like Object.prototype members.
  const vectors = useMemo(() => columns.map((_, i) => table.getChildAt(i)), [table, columns])

  // Sorting is an index permutation — the Arrow table itself never moves.
  const order = useMemo(() => {
    if (!sort) return null
    if (table.numRows > MAX_CLIENT_SORT_ROWS) return null
    const vector = table.getChildAt(sort.col)
    if (!vector) return null
    const idx = new Uint32Array(table.numRows)
    for (let i = 0; i < idx.length; i++) idx[i] = i
    const sign = sort.dir === 'asc' ? 1 : -1
    const values: unknown[] = new Array(table.numRows)
    for (let i = 0; i < table.numRows; i++) values[i] = vector.get(i)
    return idx.sort((a, b) => sign * compareValues(values[a], values[b]))
  }, [table, sort])

  const rowVirtualizer = useVirtualizer({
    count: table.numRows,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  })
  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => widths[i],
    overscan: 3,
  })

  const onHeaderClick = (col: number) => {
    if (table.numRows > MAX_CLIENT_SORT_ROWS) {
      pushToast('info', `Client sort is capped at ${MAX_CLIENT_SORT_ROWS.toLocaleString()} rows — add ORDER BY to the query instead`)
      return
    }
    setSort((prev) =>
      prev?.col === col ? (prev.dir === 'asc' ? { col, dir: 'desc' } : null) : { col, dir: 'asc' },
    )
  }

  const copyCell = (value: string | null) => {
    void navigator.clipboard
      .writeText(value ?? '')
      .then(() => pushToast('info', 'Cell copied'))
      .catch(() => pushToast('error', 'Clipboard unavailable'))
  }

  const totalWidth = columnVirtualizer.getTotalSize()
  const bodyHeight = Math.min(maxHeight, table.numRows * ROW_HEIGHT + HEADER_HEIGHT + 12)

  return (
    <div
      ref={scrollRef}
      className="overflow-auto rounded-md border border-edge bg-ground/60 font-mono text-[12px]"
      style={{ height: bodyHeight, contain: 'strict' }}
    >
      <div style={{ width: totalWidth, height: table.numRows * ROW_HEIGHT + HEADER_HEIGHT, position: 'relative' }}>
        {/* Sticky header */}
        <div
          className="sticky top-0 z-10 border-b border-edge bg-panel"
          style={{ height: HEADER_HEIGHT, width: totalWidth }}
        >
          {columnVirtualizer.getVirtualItems().map((vc) => {
            const col = columns[vc.index]
            const glyph = GLYPH[col.kind]
            const active = sort?.col === vc.index
            return (
              <button
                key={vc.key}
                type="button"
                onClick={() => onHeaderClick(vc.index)}
                title={`${col.name} · ${col.sqlType} — click to sort`}
                className="absolute top-0 flex h-full cursor-pointer items-center gap-1.5 truncate px-2 text-left font-semibold text-ink-dim hover:bg-raised"
                style={{ left: vc.start, width: vc.size }}
              >
                <span className={`${glyph.cls} shrink-0 text-[10px]`}>{glyph.label}</span>
                <span className="truncate">{col.name}</span>
                {active && <span className="text-accent">{sort!.dir === 'asc' ? '↑' : '↓'}</span>}
              </button>
            )
          })}
        </div>
        {/* Body */}
        {rowVirtualizer.getVirtualItems().map((vr) => {
          const rowIndex = order ? order[vr.index] : vr.index
          return (
            <div
              key={vr.key}
              className="absolute left-0 border-b border-edge/40 hover:bg-raised/60"
              style={{ top: vr.start + HEADER_HEIGHT, height: vr.size, width: totalWidth }}
            >
              {columnVirtualizer.getVirtualItems().map((vc) => {
                const col = columns[vc.index]
                const value = formatValue(vectors[vc.index]?.get(rowIndex), col.kind)
                const numeric = col.kind === 'integer' || col.kind === 'number'
                return (
                  <div
                    key={vc.key}
                    onDoubleClick={() => copyCell(value)}
                    title={value !== null && value.length > 40 ? value : undefined}
                    className={`absolute top-0 flex h-full items-center truncate px-2 tabular-nums ${
                      numeric ? 'justify-end' : ''
                    } ${value === null ? 'text-ink-faint italic' : 'text-ink'}`}
                    style={{ left: vc.start, width: vc.size }}
                  >
                    <span className="truncate">{value === null ? '∅' : value}</span>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
