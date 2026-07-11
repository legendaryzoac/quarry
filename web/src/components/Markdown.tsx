import { useMemo } from 'react'

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** Inline markdown on already-escaped text: code, bold, italic, links. */
function inline(escaped: string): string {
  return escaped
    .replace(/`([^`]+)`/g, '<code class="rounded bg-raised px-1 py-0.5 font-mono text-[0.85em] text-amber-200/90">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong class="text-ink font-semibold">$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer" class="text-accent underline decoration-accent/40 hover:decoration-accent">$1</a>',
    )
}

/**
 * Tiny, safe markdown subset for notebook prose: headings, paragraphs,
 * lists, fenced code, inline code/bold/italic/links. Input is escaped
 * before any transformation, so no raw HTML ever passes through.
 */
export function renderMarkdown(source: string): string {
  const lines = source.split('\n')
  const out: string[] = []
  let list: string[] | null = null
  let code: string[] | null = null

  const flushList = () => {
    if (list) {
      out.push(`<ul class="my-2 list-disc space-y-1 pl-5">${list.join('')}</ul>`)
      list = null
    }
  }

  for (const raw of lines) {
    if (code !== null) {
      if (raw.trim().startsWith('```')) {
        out.push(
          `<pre class="my-2 overflow-x-auto rounded-md border border-edge bg-ground p-3 font-mono text-[12px] leading-relaxed">${code.join('\n')}</pre>`,
        )
        code = null
      } else {
        code.push(escapeHtml(raw))
      }
      continue
    }
    if (raw.trim().startsWith('```')) {
      flushList()
      code = []
      continue
    }
    const line = raw.trimEnd()
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      flushList()
      const level = heading[1].length
      const cls =
        level === 1
          ? 'mt-1 mb-2 text-xl font-semibold text-ink'
          : level === 2
            ? 'mt-1 mb-1.5 text-lg font-semibold text-ink'
            : 'mt-1 mb-1 text-base font-semibold text-ink'
      out.push(`<h${level} class="${cls}">${inline(escapeHtml(heading[2]))}</h${level}>`)
      continue
    }
    const item = /^[-*]\s+(.*)$/.exec(line)
    if (item) {
      list ??= []
      list.push(`<li>${inline(escapeHtml(item[1]))}</li>`)
      continue
    }
    flushList()
    if (line.trim()) {
      out.push(`<p class="my-1.5 leading-relaxed">${inline(escapeHtml(line))}</p>`)
    }
  }
  flushList()
  if (code !== null) {
    out.push(
      `<pre class="my-2 overflow-x-auto rounded-md border border-edge bg-ground p-3 font-mono text-[12px]">${(code as string[]).join('\n')}</pre>`,
    )
  }
  return out.join('')
}

export default function Markdown({ source }: { source: string }) {
  const html = useMemo(() => renderMarkdown(source), [source])
  return (
    <div
      className="max-w-none text-[14px] text-ink-dim"
      // Safe: renderMarkdown escapes all input before building markup.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
