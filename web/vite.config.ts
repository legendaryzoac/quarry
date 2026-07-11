import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5297, strictPort: true },
  // Pre-bundling chokes on duckdb-wasm's ?url worker imports; sql.js is
  // loaded lazily with its own wasm asset and must stay unmangled too.
  optimizeDeps: { exclude: ['@duckdb/duckdb-wasm', 'sql.js'] },
  // Exactly one apache-arrow copy may exist: duckdb-wasm's RecordBatches
  // must be instanceof OUR Table/RecordBatch classes, or Table's unwrap
  // recurses into rows and overflows the stack.
  resolve: { dedupe: ['apache-arrow'] },
})
