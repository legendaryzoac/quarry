import { useStore } from '../state/store'

const SHORTCUTS: [string, string][] = [
  ['Ctrl+Enter', 'Run cell'],
  ['Shift+Enter', 'Run cell, focus next'],
  ['Ctrl+K', 'Command palette'],
  ['Ctrl+O', 'Add data files'],
  ['Esc', 'Close panels'],
  ['?', 'This help (outside an editor)'],
]

export default function HelpOverlay() {
  const open = useStore((s) => s.helpOpen)
  const setOpen = useStore((s) => s.setHelpOpen)
  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div className="w-full max-w-sm rounded-xl border border-edge bg-panel p-5 shadow-2xl shadow-black/60">
        <h2 className="mb-3 text-sm font-semibold text-ink">Keyboard shortcuts</h2>
        <dl className="space-y-1.5">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="flex items-center justify-between text-[12px]">
              <dt className="text-ink-dim">{what}</dt>
              <dd>
                <kbd className="rounded border border-edge bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-dim">
                  {keys}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-[11px] leading-relaxed text-ink-faint">
          On macOS use ⌘ instead of Ctrl. Everything else lives in the palette.
        </p>
      </div>
    </div>
  )
}
