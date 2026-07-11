import { useStore } from '../state/store'
import type { ColumnProfile } from '../state/types'
import { profileTable } from '../engine/profile'

const AMBER = '#c98500'

function Histogram({ bins }: { bins: { label: string; count: number }[] }) {
  const max = Math.max(1, ...bins.map((b) => b.count))
  const w = 8
  const gap = 2
  const width = bins.length * (w + gap)
  const height = 56
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-14 w-full"
      preserveAspectRatio="none"
      role="img"
      aria-label="value distribution"
    >
      {bins.map((b, i) => {
        const h = Math.max(b.count > 0 ? 2 : 0, (b.count / max) * (height - 2))
        return (
          <rect
            key={i}
            x={i * (w + gap)}
            y={height - h}
            width={w}
            height={h}
            rx={1.5}
            fill={AMBER}
          >
            <title>{`${b.label} — ${b.count.toLocaleString()} rows`}</title>
          </rect>
        )
      })}
    </svg>
  )
}

function TopValues({ values, total }: { values: { value: string; count: number }[]; total: number }) {
  const max = Math.max(1, ...values.map((v) => v.count))
  return (
    <div className="space-y-1">
      {values.map((v) => (
        <div key={v.value} className="flex items-center gap-2 text-[11px]">
          <span className="w-28 truncate text-ink-dim" title={v.value}>
            {v.value}
          </span>
          <div className="h-3 flex-1 overflow-hidden rounded-sm bg-raised">
            <div
              className="h-full rounded-sm"
              style={{ width: `${(v.count / max) * 100}%`, background: AMBER }}
            />
          </div>
          <span className="w-20 shrink-0 text-right font-mono text-ink-faint tabular-nums">
            {v.count.toLocaleString()}
            <span className="text-ink-faint/70"> · {total > 0 ? ((v.count / total) * 100).toFixed(1) : '0'}%</span>
          </span>
        </div>
      ))}
    </div>
  )
}

const trim = (s: string | undefined, n = 24) =>
  s === undefined ? '—' : s.length > n ? `${s.slice(0, n)}…` : s

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-ink-faint">{label}</span>
      <span className="truncate font-mono text-ink-dim tabular-nums" title={value}>
        {value}
      </span>
    </div>
  )
}

function ColumnCard({ profile }: { profile: ColumnProfile }) {
  const { column } = profile
  const nullPct = profile.count > 0 ? (profile.nullCount / profile.count) * 100 : 0
  const numeric = column.kind === 'integer' || column.kind === 'number'
  return (
    <div className="rounded-md border border-edge bg-panel p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="truncate font-mono text-[13px] font-semibold text-ink" title={column.name}>
          {column.name}
        </span>
        <span className="shrink-0 rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-faint">
          {column.sqlType}
        </span>
      </div>
      {/* null bar */}
      <div className="mb-2 flex items-center gap-2 text-[10px] text-ink-faint">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
          <div className="h-full rounded-full bg-red-400/70" style={{ width: `${Math.min(100, nullPct)}%` }} />
        </div>
        <span className="tabular-nums">
          {profile.nullCount.toLocaleString()} null{profile.nullCount === 1 ? '' : 's'} ({nullPct.toFixed(1)}%)
        </span>
      </div>
      {profile.histogram && profile.histogram.length > 0 && <Histogram bins={profile.histogram} />}
      {profile.topValues && profile.topValues.length > 0 && (
        <TopValues values={profile.topValues} total={profile.count} />
      )}
      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px]">
        <Stat label="distinct ≈" value={profile.approxUnique.toLocaleString()} />
        <Stat label="min" value={trim(profile.min)} />
        {numeric && <Stat label="avg" value={trim(profile.avg, 12)} />}
        <Stat label="max" value={trim(profile.max)} />
        {numeric && <Stat label="std" value={trim(profile.std, 12)} />}
        {numeric && <Stat label="median" value={trim(profile.q50, 12)} />}
      </div>
    </div>
  )
}

export default function Profiler() {
  const tableName = useStore((s) => s.profileTable)
  const profile = useStore((s) => (tableName ? s.profiles[tableName] : undefined))
  const openProfile = useStore((s) => s.openProfile)
  const setProfile = useStore((s) => s.setProfile)
  const pushToast = useStore((s) => s.pushToast)

  if (!tableName) return null

  const recompute = async () => {
    try {
      setProfile(await profileTable(tableName))
    } catch (e) {
      pushToast('error', e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <>
      {/* click-away backdrop */}
      <button
        type="button"
        aria-label="Close profile"
        className="fixed inset-0 z-30 bg-black/40"
        onClick={() => openProfile(null)}
      />
      <aside className="fixed top-0 right-0 z-40 flex h-full w-full max-w-[560px] flex-col border-l border-edge bg-ground shadow-2xl shadow-black/60">
        <header className="flex items-center gap-3 border-b border-edge px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-[15px] font-semibold text-ink">{tableName}</h2>
            {profile && (
              <p className="text-[11px] text-ink-faint">
                {profile.rowCount.toLocaleString()} rows · {profile.columns.length} columns · profiled{' '}
                {new Date(profile.generatedAt).toLocaleTimeString()}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void recompute()}
            className="ml-auto rounded border border-edge px-2 py-1 text-[11px] text-ink-dim hover:border-accent/60 hover:text-ink"
          >
            recompute
          </button>
          <button
            type="button"
            onClick={() => openProfile(null)}
            className="rounded border border-edge px-2 py-1 text-[11px] text-ink-dim hover:border-accent/60 hover:text-ink"
          >
            esc
          </button>
        </header>
        <div className="grid flex-1 auto-rows-min grid-cols-1 gap-3 overflow-y-auto p-4 xl:grid-cols-2">
          {!profile && (
            <div className="col-span-full flex items-center gap-2 py-10 text-sm text-ink-faint">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border border-accent border-t-transparent" />
              profiling {tableName}…
            </div>
          )}
          {profile?.columns.map((c) => <ColumnCard key={c.column.name} profile={c} />)}
        </div>
      </aside>
    </>
  )
}
