import { SUPPORTED_HINT } from '../engine/ingest'
import { loadSampleData } from '../engine/samples'
import { openFilePicker } from './Sidebar'

export default function EmptyState() {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center pt-16 pb-10 text-center">
      <img src="/favicon.svg" alt="" className="h-14 w-14" />
      <h2 className="mt-5 text-2xl font-semibold tracking-tight text-ink">
        Drop a file. Query it. Nothing leaves your machine.
      </h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-dim">
        Quarry runs DuckDB inside your browser — files become real SQL tables locally, with a
        column profiler, charts, and exports. No upload, no signup.
      </p>
      <button
        type="button"
        onClick={openFilePicker}
        className="mt-7 w-full max-w-md cursor-pointer rounded-xl border-2 border-dashed border-edge px-8 py-10 text-ink-dim transition-colors hover:border-accent/60 hover:text-ink"
      >
        <span className="text-[15px] font-medium">Drop files anywhere — or click to browse</span>
        <br />
        <span className="mt-1 inline-block text-[11px] text-ink-faint">{SUPPORTED_HINT}</span>
      </button>
      <div className="mt-5 flex items-center gap-2 text-[12px] text-ink-faint">
        <span>New here?</span>
        <button
          type="button"
          onClick={() => void loadSampleData()}
          className="rounded-full border border-accent/40 px-3 py-1 text-accent hover:bg-accent hover:text-ground"
        >
          Load sample data + tutorial
        </button>
      </div>
      <p className="mt-8 text-[11px] text-ink-faint">
        <kbd className="rounded border border-edge bg-panel px-1.5 py-0.5 font-mono text-[10px]">Ctrl</kbd>
        {' + '}
        <kbd className="rounded border border-edge bg-panel px-1.5 py-0.5 font-mono text-[10px]">K</kbd>
        {' for everything else'}
      </p>
    </div>
  )
}
