import { create } from 'zustand'
import type {
  Cell,
  ChartConfig,
  EngineStatus,
  QueryResult,
  ResultView,
  TableInfo,
  TableProfile,
  Toast,
} from './types'

let nextId = 0
export const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${nextId++}`

export function newCell(sql = '', kind: 'sql' | 'markdown' = 'sql'): Cell {
  return {
    id: uid('cell'),
    kind,
    sql,
    status: 'idle',
    view: 'table',
    chart: { type: 'bar' },
    rendered: kind === 'markdown' && sql.length > 0,
  }
}

interface QuarryState {
  engineStatus: EngineStatus
  engineError?: string
  /** DuckDB version string once booted. */
  engineVersion?: string

  tables: TableInfo[]
  cells: Cell[]
  /** Cell id that currently has keyboard focus. */
  focusedCellId: string | null

  /** Table name → cached profile. */
  profiles: Record<string, TableProfile>
  /** Table whose profile drawer is open. */
  profileTable: string | null

  paletteOpen: boolean
  helpOpen: boolean
  toasts: Toast[]
  /** Files currently being ingested, by display name. */
  ingesting: string[]

  setEngineStatus: (status: EngineStatus, error?: string, version?: string) => void
  setTables: (tables: TableInfo[]) => void
  setProfile: (profile: TableProfile) => void
  openProfile: (tableName: string | null) => void

  addCell: (afterId?: string, sql?: string, kind?: 'sql' | 'markdown') => string
  removeCell: (id: string) => void
  moveCell: (id: string, dir: -1 | 1) => void
  updateCellSql: (id: string, sql: string) => void
  setCellRunning: (id: string) => void
  setCellResult: (id: string, result: QueryResult) => void
  setCellError: (id: string, error: string) => void
  setCellView: (id: string, view: ResultView) => void
  setCellChart: (id: string, chart: ChartConfig) => void
  setCells: (cells: Cell[]) => void
  setFocusedCell: (id: string | null) => void

  setPaletteOpen: (open: boolean) => void
  setHelpOpen: (open: boolean) => void
  pushToast: (kind: Toast['kind'], message: string) => void
  dismissToast: (id: string) => void
  startIngest: (name: string) => void
  finishIngest: (name: string) => void
}

export const useStore = create<QuarryState>((set) => ({
  engineStatus: 'booting',
  tables: [],
  cells: [newCell()],
  focusedCellId: null,
  profiles: {},
  profileTable: null,
  paletteOpen: false,
  helpOpen: false,
  toasts: [],
  ingesting: [],

  setEngineStatus: (engineStatus, engineError, engineVersion) =>
    set((s) => ({
      engineStatus,
      engineError,
      engineVersion: engineVersion ?? s.engineVersion,
    })),

  setTables: (tables) =>
    set((s) => ({
      tables,
      // Drop cached profiles for tables that no longer exist.
      profiles: Object.fromEntries(
        Object.entries(s.profiles).filter(([name]) => tables.some((t) => t.name === name)),
      ),
      profileTable:
        s.profileTable && tables.some((t) => t.name === s.profileTable) ? s.profileTable : null,
    })),

  setProfile: (profile) =>
    set((s) => ({ profiles: { ...s.profiles, [profile.tableName]: profile } })),

  openProfile: (profileTable) => set({ profileTable }),

  addCell: (afterId, sql, kind) => {
    const cell = newCell(sql ?? '', kind ?? 'sql')
    set((s) => {
      const idx = afterId ? s.cells.findIndex((c) => c.id === afterId) : s.cells.length - 1
      const cells = [...s.cells]
      cells.splice(idx + 1, 0, cell)
      return { cells, focusedCellId: cell.id }
    })
    return cell.id
  },

  removeCell: (id) =>
    set((s) => {
      const cells = s.cells.filter((c) => c.id !== id)
      return { cells: cells.length ? cells : [newCell()] }
    }),

  moveCell: (id, dir) =>
    set((s) => {
      const idx = s.cells.findIndex((c) => c.id === id)
      const target = idx + dir
      if (idx < 0 || target < 0 || target >= s.cells.length) return s
      const cells = [...s.cells]
      const [cell] = cells.splice(idx, 1)
      cells.splice(target, 0, cell)
      return { cells }
    }),

  updateCellSql: (id, sql) =>
    set((s) => ({ cells: s.cells.map((c) => (c.id === id ? { ...c, sql } : c)) })),

  setCellRunning: (id) =>
    set((s) => ({
      cells: s.cells.map((c) =>
        c.id === id ? { ...c, status: 'running' as const, error: undefined } : c,
      ),
    })),

  setCellResult: (id, result) =>
    set((s) => ({
      cells: s.cells.map((c) =>
        c.id === id ? { ...c, status: 'ok' as const, result, error: undefined } : c,
      ),
    })),

  setCellError: (id, error) =>
    set((s) => ({
      cells: s.cells.map((c) =>
        c.id === id ? { ...c, status: 'error' as const, error, result: undefined } : c,
      ),
    })),

  setCellView: (id, view) =>
    set((s) => ({ cells: s.cells.map((c) => (c.id === id ? { ...c, view } : c)) })),

  setCellChart: (id, chart) =>
    set((s) => ({ cells: s.cells.map((c) => (c.id === id ? { ...c, chart } : c)) })),

  setCells: (cells) => set({ cells: cells.length ? cells : [newCell()] }),

  setFocusedCell: (focusedCellId) => set({ focusedCellId }),

  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  setHelpOpen: (helpOpen) => set({ helpOpen }),

  pushToast: (kind, message) => {
    const id = uid('toast')
    set((s) => ({ toasts: [...s.toasts, { id, kind, message }] }))
    // Errors stick around longer so they can actually be read.
    const ttl = kind === 'error' ? 8000 : 3500
    setTimeout(() => {
      useStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
    }, ttl)
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  startIngest: (name) => set((s) => ({ ingesting: [...s.ingesting, name] })),
  finishIngest: (name) =>
    set((s) => {
      const idx = s.ingesting.indexOf(name)
      if (idx < 0) return s
      const ingesting = [...s.ingesting]
      ingesting.splice(idx, 1)
      return { ingesting }
    }),
}))
