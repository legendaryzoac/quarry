import { useStore } from '../state/store'

const STYLE: Record<string, string> = {
  info: 'border-edge text-ink-dim',
  success: 'border-t-bool/40 text-ink',
  error: 'border-red-800 text-red-200',
}

export default function Toasts() {
  const toasts = useStore((s) => s.toasts)
  const dismiss = useStore((s) => s.dismissToast)
  if (toasts.length === 0) return null
  return (
    <div className="pointer-events-none fixed right-4 bottom-10 z-50 flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => dismiss(t.id)}
          className={`pointer-events-auto rounded-md border bg-panel/95 px-3 py-2 text-left text-[12px] shadow-lg shadow-black/40 backdrop-blur ${STYLE[t.kind]}`}
        >
          {t.message}
        </button>
      ))}
    </div>
  )
}
