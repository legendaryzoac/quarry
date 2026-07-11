import { useEffect, useRef, useState } from 'react'
import { useStore } from '../state/store'
import type { Cell } from '../state/types'
import { requestCancel } from '../engine/duckdb'
import { runCell } from '../engine/runner'
import { exportQuery, resultToTsv, type ExportFormat } from '../engine/export'
import { isSingleSelect } from '../engine/sqlsplit'
import SqlEditor from './SqlEditor'
import ResultsGrid from './ResultsGrid'
import ChartView from './ChartView'
import Markdown from './Markdown'

function ElapsedTimer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(t)
  }, [])
  return <span className="tabular-nums">{((now - since) / 1000).toFixed(1)}s</span>
}

function ExportMenu({ cell }: { cell: Cell }) {
  const [open, setOpen] = useState(false)
  const pushToast = useStore((s) => s.pushToast)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  const doExport = async (format: ExportFormat) => {
    setOpen(false)
    try {
      await exportQuery({ sql: cell.sql }, format, 'quarry_result')
    } catch (e) {
      pushToast('error', e instanceof Error ? e.message : String(e))
    }
  }
  const copyTsv = () => {
    setOpen(false)
    if (!cell.result) return
    const { text, truncated } = resultToTsv(cell.result)
    void navigator.clipboard
      .writeText(text)
      .then(() => pushToast('success', truncated ? 'Copied (truncated to 400k cells)' : 'Copied as TSV'))
      .catch(() => pushToast('error', 'Clipboard unavailable'))
  }

  const canCopy = !!cell.result && !cell.result.statement
  const canFile = canCopy && isSingleSelect(cell.sql)
  const item = 'block w-full px-3 py-1.5 text-left text-[12px] hover:bg-raised disabled:opacity-40'
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="rounded px-1.5 py-0.5 text-[11px] text-ink-faint hover:bg-raised hover:text-ink-dim"
      >
        export ▾
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-md border border-edge bg-panel shadow-xl shadow-black/40">
          <button type="button" className={item} disabled={!canFile} onClick={() => void doExport('csv')}>
            Download CSV
          </button>
          <button type="button" className={item} disabled={!canFile} onClick={() => void doExport('json')}>
            Download JSON
          </button>
          <button type="button" className={item} disabled={!canFile} onClick={() => void doExport('parquet')}>
            Download Parquet
          </button>
          <button type="button" className={item} disabled={!canCopy} onClick={copyTsv}>
            Copy as TSV
          </button>
        </div>
      )}
    </div>
  )
}

export default function CellView({ cell, index }: { cell: Cell; index: number }) {
  const { updateCellSql, removeCell, moveCell, addCell, setCellView, setCellChart, setCells } =
    useStore.getState()
  const focused = useStore((s) => s.focusedCellId === cell.id)
  const [runStartedAt, setRunStartedAt] = useState(0)
  const mdRef = useRef<HTMLTextAreaElement>(null)

  // Reset the elapsed timer on every idle→running transition, whatever
  // triggered the run (gutter button, palette, run-all, sidebar preview).
  const running = cell.status === 'running'
  useEffect(() => {
    if (running) setRunStartedAt(Date.now())
  }, [running])

  const run = () => {
    void runCell(cell.id)
  }
  const runAndAdvance = () => {
    run()
    const { cells } = useStore.getState()
    const i = cells.findIndex((c) => c.id === cell.id)
    if (i === cells.length - 1) addCell(cell.id)
    else useStore.getState().setFocusedCell(cells[i + 1].id)
  }

  // ---- markdown cells --------------------------------------------------
  if (cell.kind === 'markdown') {
    const commit = () => {
      const cells = useStore
        .getState()
        .cells.map((c) => (c.id === cell.id ? { ...c, rendered: c.sql.trim().length > 0 } : c))
      setCells(cells)
    }
    const edit = () => {
      const cells = useStore.getState().cells.map((c) => (c.id === cell.id ? { ...c, rendered: false } : c))
      setCells(cells)
      setTimeout(() => mdRef.current?.focus(), 0)
    }
    return (
      <div className="group relative rounded-lg px-4 py-2 hover:bg-panel/40">
        <CellActions cell={cell} onRemove={() => removeCell(cell.id)} onMove={(d) => moveCell(cell.id, d)} />
        {cell.rendered ? (
          <button type="button" onClick={edit} className="block w-full cursor-text text-left">
            <Markdown source={cell.sql} />
          </button>
        ) : (
          <textarea
            ref={mdRef}
            defaultValue={cell.sql}
            placeholder="Write markdown…  (Ctrl+Enter to render)"
            onChange={(e) => updateCellSql(cell.id, e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                commit()
              }
            }}
            rows={Math.max(2, cell.sql.split('\n').length)}
            className="w-full resize-y rounded-md border border-edge bg-panel p-3 font-mono text-[13px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        )}
      </div>
    )
  }

  // ---- SQL cells -------------------------------------------------------
  return (
    <div
      className={`group relative rounded-lg border bg-panel transition-colors ${
        cell.status === 'error' ? 'border-red-900/60' : focused ? 'border-accent/40' : 'border-edge'
      }`}
      onFocusCapture={() => useStore.getState().setFocusedCell(cell.id)}
    >
      <CellActions cell={cell} onRemove={() => removeCell(cell.id)} onMove={(d) => moveCell(cell.id, d)} />
      <div className="flex">
        {/* Run gutter */}
        <div className="flex w-11 shrink-0 flex-col items-center pt-3">
          {running ? (
            <button
              type="button"
              onClick={() => requestCancel(cell.id)}
              title="Cancel query"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-edge text-ink-dim hover:border-red-500 hover:text-red-400"
            >
              ◼
            </button>
          ) : (
            <button
              type="button"
              onClick={run}
              title="Run (Ctrl+Enter)"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/15 text-accent hover:bg-accent hover:text-ground"
            >
              ▶
            </button>
          )}
          <span className="mt-2 font-mono text-[10px] text-ink-faint">{index + 1}</span>
        </div>
        <div className="min-w-0 flex-1 pr-3">
          <SqlEditor
            cellId={cell.id}
            initialValue={cell.sql}
            onChange={(v) => updateCellSql(cell.id, v)}
            onRun={run}
            onRunAndAdvance={runAndAdvance}
          />
        </div>
      </div>

      {/* Result strip */}
      {(cell.result || cell.error || running) && (
        <div className="border-t border-edge/70 px-3 pt-1.5 pb-3">
          <div className="mb-1.5 flex items-center gap-3 text-[11px] text-ink-faint">
            {running && (
              <span className="text-accent">
                running… <ElapsedTimer since={runStartedAt || Date.now()} />
              </span>
            )}
            {cell.result && !running && (
              <>
                <span>
                  {cell.result.statement
                    ? 'ok'
                    : `${cell.result.rowCount.toLocaleString()} row${cell.result.rowCount === 1 ? '' : 's'}`}
                  {' · '}
                  <span className="tabular-nums">{(cell.result.elapsedMs / 1000).toFixed(2)}s</span>
                </span>
                {!cell.result.statement && (
                  <>
                    <div className="flex overflow-hidden rounded border border-edge">
                      {(['table', 'chart'] as const).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => setCellView(cell.id, v)}
                          className={`px-2 py-0.5 ${
                            cell.view === v ? 'bg-raised text-ink' : 'text-ink-faint hover:text-ink-dim'
                          }`}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                    <ExportMenu cell={cell} />
                    {cell.result.viewName && (
                      <span className="ml-auto hidden font-mono text-[10px] sm:block">
                        result available as <span className="text-accent">{cell.result.viewName}</span>
                      </span>
                    )}
                  </>
                )}
              </>
            )}
            {cell.error && !running && <span className="text-red-400">error</span>}
          </div>
          {cell.error && !running && (
            <pre className="overflow-x-auto rounded-md border border-red-900/40 bg-red-950/20 p-3 font-mono text-[12px] whitespace-pre-wrap text-red-300">
              {cell.error}
            </pre>
          )}
          {cell.result && !running && !cell.result.statement && (
            <>
              {cell.view === 'table' ? (
                <ResultsGrid table={cell.result.table} />
              ) : (
                <ChartView
                  table={cell.result.table}
                  config={cell.chart}
                  onConfigChange={(chart) => setCellChart(cell.id, chart)}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

function CellActions({
  cell,
  onRemove,
  onMove,
}: {
  cell: Cell
  onRemove: () => void
  onMove: (dir: -1 | 1) => void
}) {
  const addCell = useStore((s) => s.addCell)
  const btn =
    'rounded border border-edge bg-panel px-1.5 py-0.5 text-[10px] text-ink-faint hover:text-ink hover:border-accent/50'
  return (
    <div className="absolute -top-3 right-3 z-20 hidden items-center gap-1 group-hover:flex">
      <button type="button" className={btn} title="Move up" onClick={() => onMove(-1)}>
        ↑
      </button>
      <button type="button" className={btn} title="Move down" onClick={() => onMove(1)}>
        ↓
      </button>
      <button type="button" className={btn} title="Add SQL cell below" onClick={() => addCell(cell.id)}>
        + sql
      </button>
      <button
        type="button"
        className={btn}
        title="Add markdown cell below"
        onClick={() => addCell(cell.id, '', 'markdown')}
      >
        + md
      </button>
      <button type="button" className={btn} title="Delete cell" onClick={onRemove}>
        ✕
      </button>
    </div>
  )
}
