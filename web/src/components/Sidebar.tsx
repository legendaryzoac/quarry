import { useRef, useState } from 'react'
import { useStore } from '../state/store'
import type { TableInfo } from '../state/types'
import { dropTable, ingestFiles, ingestFromUrl } from '../engine/ingest'
import { openProfileFor, refreshCatalog, runCell } from '../engine/runner'
import { exportQuery } from '../engine/export'
import { loadSampleData } from '../engine/samples'
import { quoteIdent } from '../engine/duckdb'

const GLYPH: Record<string, { label: string; cls: string }> = {
  integer: { label: '#', cls: 'text-t-num' },
  number: { label: '#', cls: 'text-t-num' },
  text: { label: 'A', cls: 'text-t-text' },
  boolean: { label: '✓', cls: 'text-t-bool' },
  date: { label: '◷', cls: 'text-t-date' },
  timestamp: { label: '◷', cls: 'text-t-date' },
  time: { label: '◷', cls: 'text-t-date' },
  other: { label: '{}', cls: 'text-ink-faint' },
}

export function openFilePicker(): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = '.csv,.tsv,.txt,.json,.ndjson,.jsonl,.parquet,.pq,.xlsx,.xls,.xlsm,.sqlite,.sqlite3,.db,.arrow,.feather,.zip,.gz'
  input.onchange = () => {
    if (input.files?.length) {
      void ingestFiles([...input.files]).then(() => refreshCatalog())
    }
  }
  input.click()
}

function TableItem({ table }: { table: TableInfo }) {
  const [open, setOpen] = useState(false)
  const [confirmDrop, setConfirmDrop] = useState(false)
  const addCell = useStore((s) => s.addCell)
  const pushToast = useStore((s) => s.pushToast)

  const preview = () => {
    const id = addCell(undefined, `SELECT * FROM ${quoteIdent(table.name)} LIMIT 100`)
    void runCell(id)
  }
  const exportCsv = () => {
    exportQuery({ tableName: table.name }, 'csv', table.name).catch((e) =>
      pushToast('error', e instanceof Error ? e.message : String(e)),
    )
  }
  const drop = () => {
    setConfirmDrop(false)
    void dropTable(table.name, table.kind)
      .then(() => refreshCatalog())
      .catch((e) => pushToast('error', e instanceof Error ? e.message : String(e)))
  }

  const action = 'rounded px-1 py-0.5 text-[10px] text-ink-faint hover:bg-raised hover:text-ink'
  return (
    <div className="group/table">
      <div className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-panel">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          title={`${table.name} (${table.kind})`}
        >
          <span className={`text-[10px] text-ink-faint transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          <span className="truncate font-mono text-[12.5px] text-ink">{table.name}</span>
          {table.kind === 'view' && <span className="text-[9px] text-t-text">view</span>}
          <span className="ml-auto shrink-0 pl-1 font-mono text-[10px] text-ink-faint tabular-nums">
            {table.rowCount >= 0 ? table.rowCount.toLocaleString() : '?'}
          </span>
        </button>
      </div>
      <div className="hidden items-center gap-0.5 pb-1 pl-6 group-hover/table:flex">
        <button type="button" className={action} onClick={preview}>
          preview
        </button>
        <button type="button" className={action} onClick={() => void openProfileFor(table.name)}>
          profile
        </button>
        <button type="button" className={action} onClick={exportCsv}>
          csv
        </button>
        {confirmDrop ? (
          <button
            type="button"
            className="rounded bg-red-950 px-1 py-0.5 text-[10px] text-red-300"
            onClick={drop}
          >
            confirm drop
          </button>
        ) : (
          <button type="button" className={action} onClick={() => setConfirmDrop(true)}>
            drop
          </button>
        )}
      </div>
      {open && (
        <div className="mb-1 ml-5 space-y-0.5 border-l border-edge pl-2">
          {table.columns.map((c) => (
            <div key={c.name} className="flex items-center gap-1.5 text-[11px]">
              <span className={`w-3 text-[9px] ${GLYPH[c.kind].cls}`}>{GLYPH[c.kind].label}</span>
              <span className="truncate font-mono text-ink-dim">{c.name}</span>
              <span className="ml-auto truncate pl-2 font-mono text-[9px] text-ink-faint">{c.sqlType.toLowerCase()}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Sidebar() {
  const tables = useStore((s) => s.tables)
  const ingesting = useStore((s) => s.ingesting)
  const [urlOpen, setUrlOpen] = useState(false)
  const urlRef = useRef<HTMLInputElement>(null)

  const submitUrl = () => {
    const url = urlRef.current?.value.trim()
    if (!url) return
    setUrlOpen(false)
    void ingestFromUrl(url).then(() => refreshCatalog())
  }

  return (
    <aside className="flex w-[264px] shrink-0 flex-col border-r border-edge bg-panel/60">
      <header className="flex items-center gap-2 px-4 pt-4 pb-3">
        <img src="/favicon.svg" alt="" className="h-6 w-6" />
        <h1 className="text-[17px] font-semibold tracking-tight text-ink">quarry</h1>
        <span className="mt-0.5 text-[9px] tracking-widest text-ink-faint uppercase">beta</span>
      </header>

      <div className="flex gap-1.5 px-3 pb-3">
        <button
          type="button"
          onClick={openFilePicker}
          className="flex-1 rounded-md bg-accent/15 px-2 py-1.5 text-[12px] font-medium text-accent hover:bg-accent hover:text-ground"
        >
          + Add data
        </button>
        <button
          type="button"
          onClick={() => setUrlOpen((o) => !o)}
          title="Load from URL"
          className="rounded-md border border-edge px-2 py-1.5 text-[12px] text-ink-dim hover:border-accent/60 hover:text-ink"
        >
          url
        </button>
      </div>
      {urlOpen && (
        <div className="flex gap-1 px-3 pb-3">
          <input
            ref={urlRef}
            placeholder="https://…/data.parquet"
            onKeyDown={(e) => e.key === 'Enter' && submitUrl()}
            className="min-w-0 flex-1 rounded border border-edge bg-raised px-2 py-1 font-mono text-[11px] text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={submitUrl}
            className="rounded border border-edge px-2 text-[11px] text-ink-dim hover:text-ink"
          >
            load
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        <p className="px-2 pb-1 text-[10px] font-semibold tracking-widest text-ink-faint uppercase">
          Tables
        </p>
        {tables.length === 0 && ingesting.length === 0 && (
          <p className="px-2 text-[11px] leading-relaxed text-ink-faint">
            Nothing loaded yet. Drop files anywhere, or{' '}
            <button type="button" className="text-accent hover:underline" onClick={() => void loadSampleData()}>
              load the sample data
            </button>
            .
          </p>
        )}
        {tables.map((t) => (
          <TableItem key={t.name} table={t} />
        ))}
        {ingesting.map((name) => (
          <div key={name} className="flex items-center gap-2 px-2 py-1 text-[11px] text-ink-faint">
            <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border border-accent border-t-transparent" />
            <span className="truncate">{name}</span>
          </div>
        ))}
      </div>

      <footer className="border-t border-edge px-4 py-3">
        <p className="text-[10px] leading-relaxed text-ink-faint">
          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-t-bool align-middle" />
          Local-only — your data never leaves this tab.
        </p>
      </footer>
    </aside>
  )
}
