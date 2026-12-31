import { useContext, useEffect, useRef, useState } from 'react'
import LazyChunkBoundary, { lazyRecoverable } from '@/dxEditor/components/LazyChunkBoundary'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import type { Locate } from '@/dxEditor/layerAccess'
import type { DeviceTagEntry } from '@/monitor/tagSearch'

const TagSearchDialog = lazyRecoverable(() => import('@/monitor/TagSearchDialog'))

const SearchDialog = ({ onLocate }: { onLocate?: Locate }) => {
  const editor = useContext(EditorContext)
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<DeviceTagEntry[]>([])
  const [docKey, setDocKey] = useState(0)
  const buildSeqRef = useRef(0)
  const openRef = useRef(open)
  openRef.current = open

  useEffect(() => {
    if (!editor) return
    let active = true
    const syncDocKey = () => setDocKey(editor.documentGeneration)
    const rebuild = () => {
      syncDocKey()
      const seq = ++buildSeqRef.current
      const doc = editor.getDocument()
      void import('@/monitor/tagSearch')
        .then(({ buildDrawingDeviceTagIndex }) => {
          if (!active || seq !== buildSeqRef.current) return
          setEntries(buildDrawingDeviceTagIndex(doc))
        })
        .catch(() => {})
    }
    const show = () => {
      setOpen(true)
      rebuild()
    }
    const update = () => {
      syncDocKey()
      if (openRef.current) rebuild()
    }
    editor.addEventListener(EditorEvent.FIND, show)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, update)
    editor.addEventListener(EditorEvent.PAGE_CHANGE, update)
    editor.addEventListener(EditorEvent.UPDATE, update)
    editor.addEventListener(EditorEvent.ADD, update)
    editor.addEventListener(EditorEvent.REMOVE, update)
    return () => {
      active = false
      editor.removeEventListener(EditorEvent.FIND, show)
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, update)
      editor.removeEventListener(EditorEvent.PAGE_CHANGE, update)
      editor.removeEventListener(EditorEvent.UPDATE, update)
      editor.removeEventListener(EditorEvent.ADD, update)
      editor.removeEventListener(EditorEvent.REMOVE, update)
    }
  }, [editor])

  const handleLocate = (entry: DeviceTagEntry) => {
    if (!editor) return
    if (onLocate) {
      const pointId = entry.bindings[0]?.pointId
      const shouldSyncBinding = entry.bindings.length > 0 || entry.health === 'issue'
      onLocate(entry.uuid, shouldSyncBinding ? { pointId } : undefined)
      return
    }
    const target = editor.tree.getObjectById(entry.uuid)
    if (target) editor.focusObject(target)
  }

  if (!open) return null

  return (
    <LazyChunkBoundary onError={() => setOpen(false)}>
      <TagSearchDialog
        open={open}
        onClose={() => setOpen(false)}
        entries={entries}
        mode="editor"
        resetKey={docKey}
        onLocate={handleLocate}
      />
    </LazyChunkBoundary>
  )
}

export default SearchDialog
