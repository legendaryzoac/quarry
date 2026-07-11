import { useEffect, useMemo, useRef } from 'react'
import * as Plot from '@observablehq/plot'
import type { Table } from 'apache-arrow'
import { columnInfoFromField, jsValue } from '../engine/values'
import type { ChartConfig, ColumnInfo } from '../state/types'

/** Validated dark categorical order — see index.css / dataviz palette. */
const SERIES = ['#3987e5', '#199e70', '#c98500', '#008300', '#9085e9', '#e66767', '#d55181', '#d95926']
const INK_DIM = '#a8a29e'
const GRID = '#2b2523'
const MAX_POINTS = 20_000

export function inferChart(columns: ColumnInfo[], current: ChartConfig): ChartConfig {
  if (current.x && current.y) return current
  const numeric = columns.filter((c) => c.kind === 'integer' || c.kind === 'number')
  const temporal = columns.filter((c) => c.kind === 'date' || c.kind === 'timestamp')
  const text = columns.filter((c) => c.kind === 'text' || c.kind === 'boolean')
  const x = current.x ?? temporal[0]?.name ?? text[0]?.name ?? columns[0]?.name
  const y = current.y ?? numeric.find((c) => c.name !== x)?.name ?? numeric[0]?.name
  const type = current.x || current.y ? current.type : temporal[0] ? 'line' : 'bar'
  return { ...current, type, x, y }
}

interface ChartViewProps {
  table: Table
  config: ChartConfig
  onConfigChange: (config: ChartConfig) => void
}

export default function ChartView({ table, config, onConfigChange }: ChartViewProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const columns = useMemo(() => table.schema.fields.map((f) => columnInfoFromField(f)), [table])
  const resolved = useMemo(() => inferChart(columns, config), [columns, config])

  const data = useMemo(() => {
    const { x, y, series } = resolved
    if (!x || !y) return []
    // Positional vectors: name-based row proxies break on duplicate names
    // and prototype-shaped column names.
    const indexOf = (name: string) => columns.findIndex((c) => c.name === name)
    const xi = indexOf(x)
    const yi = indexOf(y)
    const si = series ? indexOf(series) : -1
    if (xi < 0 || yi < 0) return []
    const xv = table.getChildAt(xi)
    const yv = table.getChildAt(yi)
    const sv = si >= 0 ? table.getChildAt(si) : null
    if (!xv || !yv) return []
    const rows: Record<string, unknown>[] = []
    const count = Math.min(table.numRows, MAX_POINTS)
    for (let r = 0; r < count; r++) {
      const rawY = jsValue(yv.get(r), columns[yi].kind)
      const yNum = typeof rawY === 'number' ? rawY : rawY === null ? NaN : Number(rawY)
      const xVal = jsValue(xv.get(r), columns[xi].kind)
      // SQL NULLs are gaps, not zeros — drop them rather than plot 0.
      if (xVal === null || Number.isNaN(yNum)) continue
      const item: Record<string, unknown> = { [x]: xVal, [y]: yNum }
      if (series && sv) item[series] = String(jsValue(sv.get(r), columns[si].kind) ?? '∅')
      rows.push(item)
    }
    return rows
  }, [table, columns, resolved])

  useEffect(() => {
    const host = containerRef.current
    if (!host) return
    host.replaceChildren()
    const { x, y, series, type } = resolved
    if (!x || !y || data.length === 0) return

    const width = host.clientWidth || 640
    const seriesCount = series ? new Set(data.map((d) => String(d[series]))).size : 1
    const common = { x, y, tip: true as const }
    const colorOpt = series
      ? { legend: true, range: SERIES.slice(0, Math.max(1, Math.min(8, seriesCount))) }
      : undefined

    let marks: Plot.Markish[]
    switch (type) {
      case 'line':
        marks = [
          Plot.lineY(data, { ...common, stroke: series ?? SERIES[0], strokeWidth: 2 }),
        ]
        break
      case 'area':
        marks = [
          Plot.areaY(data, { ...common, fill: series ?? SERIES[0], fillOpacity: 0.25 }),
          Plot.lineY(data, { x, y, stroke: series ?? SERIES[0], strokeWidth: 2 }),
        ]
        break
      case 'scatter':
        marks = [
          Plot.dot(data, { ...common, stroke: series ?? SERIES[0], r: 3.5 }),
        ]
        break
      default:
        marks = [
          Plot.barY(data, {
            ...common,
            fill: series ?? SERIES[0],
            rx2: 3, // rounded top corners on the data end only
            insetLeft: 1,
            insetRight: 1,
          }),
          Plot.ruleY([0], { stroke: GRID }),
        ]
    }

    const xIsBand = type === 'bar'
    const manyTicks = xIsBand && new Set(data.map((d) => String(d[x]))).size > 12
    const plot = Plot.plot({
      width,
      height: 300,
      marginBottom: manyTicks ? 70 : 32,
      marginLeft: 56,
      style: { background: 'transparent', color: INK_DIM, fontSize: '11px' },
      x: { label: x, tickRotate: manyTicks ? -35 : 0 },
      // SI tick format ("150k") keeps big numbers inside the margin.
      y: { label: y, grid: true, tickFormat: '~s' },
      color: colorOpt,
      marks,
    })
    // Recolor Plot's default chrome to the recessive grid/ink tokens.
    for (const el of plot.querySelectorAll('[aria-label="y-grid"] line')) {
      ;(el as SVGLineElement).setAttribute('stroke', GRID)
      ;(el as SVGLineElement).setAttribute('stroke-opacity', '1')
    }
    host.append(plot)
    return () => plot.remove()
  }, [data, resolved])

  const set = (patch: Partial<ChartConfig>) => onConfigChange({ ...resolved, ...patch })
  const columnOptions = columns.map((c) => (
    <option key={c.name} value={c.name}>
      {c.name}
    </option>
  ))

  const selectCls =
    'rounded border border-edge bg-raised px-1.5 py-0.5 text-[11px] text-ink-dim focus:border-accent focus:outline-none'

  return (
    <div className="rounded-md border border-edge bg-ground/60 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-faint">
        <select className={selectCls} value={resolved.type} onChange={(e) => set({ type: e.target.value as ChartConfig['type'] })}>
          <option value="bar">bar</option>
          <option value="line">line</option>
          <option value="area">area</option>
          <option value="scatter">scatter</option>
        </select>
        <label>
          x{' '}
          <select className={selectCls} value={resolved.x ?? ''} onChange={(e) => set({ x: e.target.value })}>
            {columnOptions}
          </select>
        </label>
        <label>
          y{' '}
          <select className={selectCls} value={resolved.y ?? ''} onChange={(e) => set({ y: e.target.value })}>
            {columnOptions}
          </select>
        </label>
        <label>
          series{' '}
          <select
            className={selectCls}
            value={resolved.series ?? ''}
            onChange={(e) => set({ series: e.target.value || undefined })}
          >
            <option value="">none</option>
            {columnOptions}
          </select>
        </label>
        {table.numRows > MAX_POINTS && (
          <span className="text-t-date">first {MAX_POINTS.toLocaleString()} rows shown</span>
        )}
      </div>
      <div ref={containerRef} className="quarry-plot min-h-[300px]" />
    </div>
  )
}
