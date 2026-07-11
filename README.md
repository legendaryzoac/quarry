# quarry

**A SQL workbench for your files, running entirely in your browser.**
Live at [quarry.zackwithers.com](https://quarry.zackwithers.com).

Drop a CSV, Excel, JSON, Parquet, SQLite, or Arrow file and it becomes a real
DuckDB table — in a WebAssembly engine inside the tab. Query it with full SQL in
a notebook, profile every column, chart results, and export. Nothing uploads,
ever: there is no server, no account, and no telemetry.

## Why

"Someone sent me a 200 MB CSV" shouldn't mean importing into a database, waiting
on Excel, or uploading company data to a stranger's website. Quarry gives the
whole workflow — inspect, join, aggregate, export — with the privacy story being
a *fact of the architecture* rather than a promise.

## Features

- **Multi-format ingest** — CSV/TSV (+gzip), JSON/NDJSON, Parquet (queried
  lazily as a view), Excel sheets, SQLite databases, Arrow IPC, and zips of any
  of those. Drag anywhere, pick files, or load from a URL. Graduated CSV
  fallbacks (strict → skip bad rows → all-text) instead of silent failure.
- **SQL notebook** — CodeMirror cells with schema-aware autocomplete,
  Ctrl+Enter to run, markdown cells for prose, and every cell's result exposed
  to later cells as a `q1`/`q2`… view. Cross-file joins are just joins.
- **Column profiler** — one click per table: null bars, approximate distinct
  counts, min/max/avg/std/quantiles, histograms for numeric and date columns,
  top values for categorical ones. All computed by DuckDB in the tab.
- **Workspace persistence** — original file bytes and the notebook are kept in
  IndexedDB and rebuilt on reload. Close the tab, come back tomorrow, your
  tables are still there. (Works in every browser, unlike OPFS.)
- **Fast results grid** — row+column virtualized, typed rendering (BigInt-safe
  integers, ISO dates, `∅` for NULL), client-side sort, double-click to copy.
- **Quick charts** — bar/line/area/scatter from any result via Observable Plot,
  with a colorblind-validated series palette.
- **Exports** — CSV/JSON/Parquet written natively by DuckDB `COPY`, TSV to the
  clipboard, the notebook as a runnable `.sql` file.
- **Command palette** — Ctrl+K for everything.

## Architecture

```
web/    Vite 8 + React 19 + Tailwind 4 + TypeScript
        ├─ engine/   DuckDB-WASM service, ingest, profiler, persistence (IndexedDB)
        ├─ state/    zustand store
        └─ components/  notebook, grid, charts, profiler, palette
infra/  AWS CDK — S3 + CloudFront + ACM + Route53 + GitHub OIDC deploy role
```

Notable decisions:

- **DuckDB-WASM `eh` bundle only**, self-hosted. The engine is ~36 MB raw —
  CloudFront won't auto-compress objects that big, so the deploy uploads it
  pre-gzipped (~8 MB) with `Content-Encoding: gzip` metadata.
- **SQLite via sql.js, Excel via SheetJS** (both lazy-loaded): DuckDB's own
  sqlite/excel extensions are still unreliable under WASM.
- **`apache-arrow` pinned to v17** to match duckdb-wasm's dependency — two arrow
  majors side by side break `instanceof` silently.
- Decimals and timestamps are cast to JS-friendly types at `db.open`; BigInt is
  kept lossless and handled by one shared value-formatting layer.

## Develop

```sh
npm install
npm run dev -w web        # http://localhost:5297
npm run build -w web
node scripts/gen-samples.mjs   # regenerate bundled sample data
```

Deploys run from GitHub Actions on push to `main` (OIDC into AWS, no stored
keys): build → sync to S3 → pre-gzipped wasm upload → CloudFront invalidation.
