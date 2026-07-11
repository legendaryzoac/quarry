import { useEffect } from 'react'
import { useStore } from './state/store'
import { bootWorkspace, watchNotebook } from './engine/runner'
import Sidebar, { openFilePicker } from './components/Sidebar'
import CellView from './components/CellView'
import EmptyState from './components/EmptyState'
import DropZone from './components/DropZone'
import CommandPalette from './components/CommandPalette'
import Profiler from './components/Profiler'
import StatusBar from './components/StatusBar'
import Toasts from './components/Toasts'
import HelpOverlay from './components/HelpOverlay'

let booted = false

export default function App() {
  const cells = useStore((s) => s.cells)
  const tables = useStore((s) => s.tables)
  const engineStatus = useStore((s) => s.engineStatus)
  const engineError = useStore((s) => s.engineError)
  const addCell = useStore((s) => s.addCell)

  useEffect(() => {
    // StrictMode double-mount guard: the engine must boot exactly once.
    if (booted) return
    booted = true
    watchNotebook()
    void bootWorkspace()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const store = useStore.getState()
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        store.setPaletteOpen(!store.paletteOpen)
        return
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        openFilePicker()
        return
      }
      if (e.key === 'Escape') {
        if (store.paletteOpen) store.setPaletteOpen(false)
        else if (store.helpOpen) store.setHelpOpen(false)
        else if (store.profileTable) store.openProfile(null)
        return
      }
      const inEditor =
        (e.target as HTMLElement)?.closest?.('.cm-editor, textarea, input, select') != null
      if (e.key === '?' && !inEditor) {
        e.preventDefault()
        store.setHelpOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const showEmpty = tables.length === 0 && cells.every((c) => !c.sql.trim())

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="min-w-0 flex-1 overflow-y-auto">
          {engineStatus === 'error' ? (
            <div className="mx-auto max-w-lg pt-24 text-center">
              <p className="text-lg font-semibold text-red-300">The engine failed to start</p>
              <p className="mt-2 text-sm leading-relaxed text-ink-dim">{engineError}</p>
            </div>
          ) : showEmpty ? (
            <EmptyState />
          ) : (
            <div className="mx-auto flex max-w-[1080px] flex-col gap-4 px-6 py-6">
              {cells.map((cell) => (
                <CellView
                  key={cell.id}
                  cell={cell}
                  index={cells.filter((c) => c.kind === 'sql').findIndex((c) => c.id === cell.id)}
                />
              ))}
              <div className="flex gap-2 pb-16">
                <button
                  type="button"
                  onClick={() => addCell(cells[cells.length - 1]?.id)}
                  className="rounded-md border border-dashed border-edge px-3 py-1.5 text-[12px] text-ink-faint hover:border-accent/50 hover:text-ink-dim"
                >
                  + SQL cell
                </button>
                <button
                  type="button"
                  onClick={() => addCell(cells[cells.length - 1]?.id, '', 'markdown')}
                  className="rounded-md border border-dashed border-edge px-3 py-1.5 text-[12px] text-ink-faint hover:border-accent/50 hover:text-ink-dim"
                >
                  + markdown
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
      <StatusBar />
      <DropZone />
      <CommandPalette />
      <Profiler />
      <HelpOverlay />
      <Toasts />
    </div>
  )
}
