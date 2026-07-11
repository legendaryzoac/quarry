import { useEffect, useState } from 'react'
import { ingestFiles } from '../engine/ingest'
import { refreshCatalog } from '../engine/runner'

/** Full-window drag-and-drop overlay. Mounted once in App. */
export default function DropZone() {
  const [active, setActive] = useState(false)

  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files')

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth += 1
      setActive(true)
    }
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setActive(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      // Capture-phase + stopPropagation so CodeMirror never sees the drop —
      // otherwise it pastes the file's raw text into the editor too.
      e.stopPropagation()
      depth = 0
      setActive(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length) {
        void ingestFiles(files).then(() => refreshCatalog())
      }
    }

    window.addEventListener('dragenter', onDragEnter, true)
    window.addEventListener('dragover', onDragOver, true)
    window.addEventListener('dragleave', onDragLeave, true)
    window.addEventListener('drop', onDrop, true)
    return () => {
      window.removeEventListener('dragenter', onDragEnter, true)
      window.removeEventListener('dragover', onDragOver, true)
      window.removeEventListener('dragleave', onDragLeave, true)
      window.removeEventListener('drop', onDrop, true)
    }
  }, [])

  if (!active) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-ground/80 backdrop-blur-sm">
      <div className="rounded-xl border-2 border-dashed border-accent px-12 py-10 text-center">
        <p className="text-xl font-semibold text-ink">Drop to add</p>
        <p className="mt-1 text-sm text-ink-dim">Everything stays on your machine.</p>
      </div>
    </div>
  )
}
