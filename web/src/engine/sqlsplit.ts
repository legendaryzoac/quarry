/**
 * Split a SQL script into individual statements on top-level semicolons,
 * respecting single/double quotes, dollar-quoted strings, and (nested)
 * comments. DuckDB's connection API runs one statement at a time.
 */
export function splitStatements(sqlText: string): string[] {
  const statements: string[] = []
  let current = ''
  /** True once the fragment contains something besides comments/whitespace. */
  let hasCode = false
  let i = 0
  const n = sqlText.length

  const push = () => {
    if (hasCode && current.trim()) statements.push(current.trim())
    current = ''
    hasCode = false
  }

  while (i < n) {
    const ch = sqlText[i]
    const next = sqlText[i + 1]

    // Line comment
    if (ch === '-' && next === '-') {
      const end = sqlText.indexOf('\n', i)
      const stop = end === -1 ? n : end + 1
      current += sqlText.slice(i, stop)
      i = stop
      continue
    }
    // Block comment — DuckDB's lexer (PostgreSQL-derived) allows nesting.
    if (ch === '/' && next === '*') {
      let depth = 1
      let j = i + 2
      while (j < n && depth > 0) {
        if (sqlText[j] === '/' && sqlText[j + 1] === '*') {
          depth += 1
          j += 2
        } else if (sqlText[j] === '*' && sqlText[j + 1] === '/') {
          depth -= 1
          j += 2
        } else {
          j += 1
        }
      }
      current += sqlText.slice(i, j)
      i = j
      continue
    }
    // Quoted regions: '...', "...", $$...$$ / $tag$...$tag$
    if (ch === "'" || ch === '"') {
      const quote = ch
      let j = i + 1
      while (j < n) {
        if (sqlText[j] === quote) {
          // Doubled quote is an escape
          if (sqlText[j + 1] === quote) {
            j += 2
            continue
          }
          j += 1
          break
        }
        j += 1
      }
      current += sqlText.slice(i, j)
      hasCode = true
      i = j
      continue
    }
    if (ch === '$') {
      // Tag may not start with a digit but may contain them: $tag1$ … $tag1$
      const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sqlText.slice(i))
      if (match) {
        const closer = match[0]
        const end = sqlText.indexOf(closer, i + closer.length)
        const stop = end === -1 ? n : end + closer.length
        current += sqlText.slice(i, stop)
        hasCode = true
        i = stop
        continue
      }
    }
    if (ch === ';') {
      push()
      i += 1
      continue
    }
    if (!/\s/.test(ch)) hasCode = true
    current += ch
    i += 1
  }
  push()
  return statements
}

/** Strip leading comments/whitespace from a statement. */
function stripLeadingTrivia(statement: string): string {
  let s = statement
  for (;;) {
    const trimmed = s.replace(/^\s+/, '')
    if (trimmed.startsWith('--')) {
      const end = trimmed.indexOf('\n')
      if (end === -1) return ''
      s = trimmed.slice(end + 1)
      continue
    }
    if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/')
      if (end === -1) return ''
      s = trimmed.slice(end + 2)
      continue
    }
    return trimmed
  }
}

/** True when the script is a single SELECT-ish statement (safe to wrap in COPY/CREATE VIEW AS). */
export function isSingleSelect(sqlText: string): boolean {
  const statements = splitStatements(sqlText)
  if (statements.length !== 1) return false
  const head = stripLeadingTrivia(statements[0]).toLowerCase()
  return (
    head.startsWith('select') ||
    head.startsWith('with') ||
    head.startsWith('from') ||
    head.startsWith('pivot') ||
    head.startsWith('unpivot') ||
    head.startsWith('describe') ||
    head.startsWith('summarize') ||
    head.startsWith('values')
  )
}
