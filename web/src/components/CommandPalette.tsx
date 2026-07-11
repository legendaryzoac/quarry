import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../state/store'
import { openProfileFor, runAllCells, runCell } from '../engine/runner'
import { loadSampleData } from '../engine/samples'
import { clearWorkspace } from '../engine/persist'
import { notebookToSql, downloadBlob } from '../engine/export'
import { quoteIdent } from '../engine/duckdb'
import { openFilePicker } from './Sidebar'

interface Action {
  id: string
  label: string
  hint?: string
  keywords?: string
  run: () => void
}

/** Simple subsequence fuzzy match; returns a score (higher = better) or -1. */
function fuzzy(query: string, target: string): number {
  const q = query.toLowerCase()
  const t = target.toLowerCase()
  if (!q) return 0
  let score = 0
  let ti = 0
  let streak = 0
  for (const ch of q) {
    const found = t.indexOf(ch, ti)
    if (found === -1) return -1
    streak = found === ti ? streak + 1 : 1
    score += streak * 2 + (found === 0 ? 4 : 0)
    ti = found + 1
  }
  return score - t.length * 0.01
}

export default function CommandPalette() {
  const open = useStore((s) => s.paletteOpen)
  const setOpen = useStore((s) => s.setPaletteOpen)
  const tables = useStore((s) => s.tables)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setSelected(0)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

  // Every run() reads useStore.getState() at invocation time — capturing a
  // snapshot at memo time acts on stale cells (and can destroy the notebook).
  const actions = useMemo<Action[]>(() => {
    const focusedSql = () => {
      const s = useStore.getState()
      return (
        s.cells.find((c) => c.id === s.focusedCellId && c.kind === 'sql') ??
        s.cells.find((c) => c.kind === 'sql')
      )
    }
    const base: Action[] = [
      { id: 'add-data', label: 'Add data files…', hint: 'Ctrl+O', run: openFilePicker },
      { id: 'sample', label: 'Load sample data + tutorial', run: () => void loadSampleData() },
      {
        id: 'run-cell',
        label: 'Run current cell',
        hint: 'Ctrl+Enter',
        run: () => {
          const cell = focusedSql()
          if (cell) void runCell(cell.id)
        },
      },
      { id: 'run-all', label: 'Run all cells', run: () => void runAllCells() },
      { id: 'new-sql', label: 'New SQL cell', run: () => useStore.getState().addCell() },
      {
        id: 'new-md',
        label: 'New markdown cell',
        run: () => useStore.getState().addCell(undefined, '', 'markdown'),
      },
      {
        id: 'export-notebook',
        label: 'Download notebook as .sql',
        run: () =>
          downloadBlob(new Blob([notebookToSql(useStore.getState().cells)], { type: 'text/plain' }), 'quarry-notebook.sql'),
      },
      {
        id: 'clear-results',
        label: 'Clear all results',
        run: () => {
          const s = useStore.getState()
          s.setCells(s.cells.map((c) => ({ ...c, result: undefined, status: 'idle' as const, error: undefined })))
        },
      },
      {
        id: 'reset',
        label: 'Reset workspace (drop all tables + notebook)',
        keywords: 'delete clear everything',
        run: () => {
          void clearWorkspace().then(() => location.reload())
        },
      },
      { id: 'help', label: 'Keyboard shortcuts', hint: '?', run: () => useStore.getState().setHelpOpen(true) },
    ]
    for (const t of tables) {
      base.push({
        id: `profile-${t.name}`,
        label: `Profile table: ${t.name}`,
        keywords: 'stats columns',
        run: () => void openProfileFor(t.name),
      })
      base.push({
        id: `preview-${t.name}`,
        label: `Preview table: ${t.name}`,
        keywords: 'select head',
        run: () => {
          const id = useStore.getState().addCell(undefined, `SELECT * FROM ${quoteIdent(t.name)} LIMIT 100`)
          void runCell(id)
        },
      })
    }
    return base
  }, [tables])

  const matches = useMemo(() => {
    return actions
      .map((a) => ({ a, score: fuzzy(query, `${a.label} ${a.keywords ?? ''}`) }))
      .filter((m) => m.score >= 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, 12)
      .map((m) => m.a)
  }, [actions, query])

  if (!open) return null

  const pick = (action: Action) => {
    setOpen(false)
    action.run()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[18vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-edge bg-panel shadow-2xl shadow-black/60">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setSelected(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSelected((s) => Math.min(s + 1, matches.length - 1))
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSelected((s) => Math.max(s - 1, 0))
            }
            if (e.key === 'Enter' && matches[selected]) pick(matches[selected])
          }}
          placeholder="Type a command or table name…"
          className="w-full border-b border-edge bg-transparent px-4 py-3 text-[14px] text-ink placeholder:text-ink-faint focus:outline-none"
        />
        <div className="max-h-80 overflow-y-auto py-1">
          {matches.length === 0 && <p className="px-4 py-3 text-sm text-ink-faint">No matches</p>}
          {matches.map((a, i) => (
            <button
              key={a.id}
              type="button"
              onMouseEnter={() => setSelected(i)}
              onClick={() => pick(a)}
              className={`flex w-full items-center justify-between px-4 py-2 text-left text-[13px] ${
                i === selected ? 'bg-accent/15 text-ink' : 'text-ink-dim'
              }`}
            >
              <span>{a.label}</span>
              {a.hint && <span className="font-mono text-[10px] text-ink-faint">{a.hint}</span>}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
