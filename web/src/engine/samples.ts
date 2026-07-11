import { ingestFiles } from './ingest'
import { refreshCatalog, runAllCells } from './runner'
import { newCell, useStore } from '../state/store'

const SAMPLE_FILES = ['orders.csv', 'customers.csv', 'products.csv']

const TUTORIAL: { kind: 'sql' | 'markdown'; text: string }[] = [
  {
    kind: 'markdown',
    text: `# Outfitter sample data

Three tables from a fictional outdoor-gear shop just landed on the left: **orders**, **customers**, and **products**. They're real DuckDB tables running in your browser — nothing was uploaded anywhere.

Run a cell with **Ctrl+Enter** (⌘+Enter on Mac). Edit anything — this is your notebook now.`,
  },
  { kind: 'sql', text: 'SELECT * FROM orders LIMIT 100' },
  {
    kind: 'markdown',
    text: `Aggregations are instant. This one joins all three tables — try the **Chart** toggle on its result.`,
  },
  {
    kind: 'sql',
    text: `SELECT p.category,
       round(sum(o.quantity * o.unit_price * (1 - o.discount)), 2) AS revenue
FROM orders o
JOIN products p USING (product_id)
WHERE NOT o.refunded
GROUP BY p.category
ORDER BY revenue DESC`,
  },
  {
    kind: 'markdown',
    text: `Every result can be exported (CSV / JSON / Parquet) from the header above it, and clicking a table name in the sidebar profiles every column — distributions, nulls, top values. There's a wrinkle hidden in the refunded orders; go find it.`,
  },
  {
    kind: 'sql',
    text: `SELECT c.country,
       count(*)                            AS orders,
       round(avg(o.quantity * o.unit_price), 2) AS avg_order_value,
       round(100.0 * sum(o.refunded::INT) / count(*), 1) AS refund_pct
FROM orders o
JOIN customers c USING (customer_id)
GROUP BY c.country
HAVING count(*) > 50
ORDER BY refund_pct DESC`,
  },
]

/** Load the bundled sample workspace and its tutorial notebook. */
export async function loadSampleData(): Promise<void> {
  const store = useStore.getState()
  try {
    const files = await Promise.all(
      SAMPLE_FILES.map(async (name) => {
        const response = await fetch(`/samples/${name}`)
        if (!response.ok) throw new Error(`sample ${name} failed to load`)
        return new File([await response.blob()], name)
      }),
    )
    await ingestFiles(files)
    await refreshCatalog()

    // Only replace the notebook when it's effectively empty.
    const { cells } = useStore.getState()
    const isEmpty = cells.every((c) => !c.sql.trim())
    if (isEmpty) {
      useStore.getState().setCells(TUTORIAL.map((t) => newCell(t.text, t.kind)))
      await runAllCells()
    }
  } catch (e) {
    store.pushToast('error', e instanceof Error ? e.message : String(e))
  }
}
