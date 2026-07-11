import { useEffect, useMemo, useRef } from 'react'
import { EditorState, Compartment, Prec } from '@codemirror/state'
import {
  EditorView,
  keymap,
  drawSelection,
  highlightSpecialChars,
  placeholder as cmPlaceholder,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete'
import { bracketMatching, syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { sql, PostgreSQL, type SQLNamespace } from '@codemirror/lang-sql'
import { tags } from '@lezer/highlight'
import { useStore } from '../state/store'

const quarryHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#f59e0b' },
  { tag: tags.operator, color: '#a8a29e' },
  { tag: tags.number, color: '#38bdf8' },
  { tag: tags.bool, color: '#34d399' },
  { tag: tags.string, color: '#86efac' },
  { tag: tags.comment, color: '#6b6560', fontStyle: 'italic' },
  { tag: tags.function(tags.variableName), color: '#a78bfa' },
  { tag: tags.typeName, color: '#a78bfa' },
  { tag: tags.punctuation, color: '#78716c' },
])

const baseTheme = EditorView.theme({ '&': { color: '#e7e5e4' } }, { dark: true })

interface SqlEditorProps {
  cellId: string
  initialValue: string
  onChange: (value: string) => void
  onRun: () => void
  onRunAndAdvance: () => void
  autoFocus?: boolean
}

/** Build the lang-sql schema map from the current catalog (+ qN views). */
function useSchemaNamespace(): SQLNamespace {
  const tables = useStore((s) => s.tables)
  const cellCount = useStore((s) => s.cells.filter((c) => c.kind === 'sql').length)
  return useMemo(() => {
    const ns: Record<string, string[]> = {}
    for (const t of tables) ns[t.name] = t.columns.map((c) => c.name)
    for (let i = 1; i <= cellCount; i++) ns[`q${i}`] = []
    return ns
  }, [tables, cellCount])
}

export default function SqlEditor({
  cellId,
  initialValue,
  onChange,
  onRun,
  onRunAndAdvance,
  autoFocus,
}: SqlEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const langCompartment = useRef(new Compartment())
  const schema = useSchemaNamespace()

  // Keep latest callbacks without recreating the editor.
  const handlers = useRef({ onChange, onRun, onRunAndAdvance })
  handlers.current = { onChange, onRun, onRunAndAdvance }

  useEffect(() => {
    if (!hostRef.current) return
    const runKeymap = Prec.highest(
      keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            handlers.current.onRun()
            return true
          },
        },
        {
          key: 'Shift-Enter',
          run: () => {
            handlers.current.onRunAndAdvance()
            return true
          },
        },
      ]),
    )
    const state = EditorState.create({
      doc: initialValue,
      extensions: [
        runKeymap,
        history(),
        drawSelection(),
        highlightSpecialChars(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        cmPlaceholder('SELECT …  (Ctrl+Enter to run)'),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
        langCompartment.current.of(sql({ dialect: PostgreSQL, schema: {} })),
        syntaxHighlighting(quarryHighlight),
        baseTheme,
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) handlers.current.onChange(update.state.doc.toString())
        }),
      ],
    })
    const view = new EditorView({ state, parent: hostRef.current })
    viewRef.current = view
    if (autoFocus) view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The editor owns its document after mount; initialValue is only the seed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: langCompartment.current.reconfigure(
        sql({ dialect: PostgreSQL, schema, upperCaseKeywords: true }),
      ),
    })
  }, [schema])

  // Pull keyboard focus when this cell becomes the store's focused cell
  // (Shift+Enter advancing, palette jumps).
  const isFocused = useStore((s) => s.focusedCellId === cellId)
  useEffect(() => {
    if (isFocused && viewRef.current && !viewRef.current.hasFocus) {
      viewRef.current.focus()
    }
  }, [isFocused])

  return <div ref={hostRef} className="min-h-[46px]" />
}
