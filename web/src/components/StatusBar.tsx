import { useStore } from '../state/store'

export default function StatusBar() {
  const engineStatus = useStore((s) => s.engineStatus)
  const engineVersion = useStore((s) => s.engineVersion)
  const tables = useStore((s) => s.tables)
  const ingesting = useStore((s) => s.ingesting)

  const totalRows = tables.reduce((acc, t) => acc + Math.max(0, t.rowCount), 0)
  const dot =
    engineStatus === 'ready' ? 'bg-t-bool' : engineStatus === 'booting' ? 'bg-t-date animate-pulse' : 'bg-red-500'

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-edge bg-panel/80 px-4 font-mono text-[10.5px] text-ink-faint">
      <span className="flex items-center gap-1.5">
        <span className={`inline-block h-1.5 w-1.5 rounded-full ${dot}`} />
        {engineStatus === 'ready'
          ? `DuckDB ${engineVersion ?? ''}`
          : engineStatus === 'booting'
            ? 'starting engine…'
            : 'engine failed'}
      </span>
      {tables.length > 0 && (
        <span className="tabular-nums">
          {tables.length} table{tables.length === 1 ? '' : 's'} · {totalRows.toLocaleString()} rows
        </span>
      )}
      {ingesting.length > 0 && <span className="text-accent">importing {ingesting.length} file…</span>}
      <span className="ml-auto hidden sm:block">wasm-powered · no server · no telemetry</span>
      <a
        href="https://github.com/legendaryzoac/quarry"
        target="_blank"
        rel="noreferrer"
        className="hover:text-ink-dim"
      >
        github
      </a>
    </footer>
  )
}
