import { useContext, useEffect, useState } from 'react'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import type { Locate } from '@/dxEditor/layerAccess'
import TagSearchDialog from '@/monitor/TagSearchDialog'
import { buildDrawingDeviceTagIndex, type DeviceTagEntry } from '@/monitor/tagSearch'

const SearchDialog = ({ onLocate }: { onLocate?: Locate }) => {
  const editor = useContext(EditorContext)
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<DeviceTagEntry[]>([])
  const [docKey, setDocKey] = useState(0)

  useEffect(() => {
    if (!editor) return
    const syncDocKey = () => setDocKey(editor.documentGeneration)
    const rebuild = () => {
      syncDocKey()
      const doc = editor.getDocument()
      setEntries(buildDrawingDeviceTagIndex(doc))
    }
    const show = () => {
      rebuild()
      setOpen(true)
    }
    const update = () => {
      syncDocKey()
      if (open) rebuild()
    }
    editor.addEventListener(EditorEvent.FIND, show)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, update)
    editor.addEventListener(EditorEvent.PAGE_CHANGE, update)
    editor.addEventListener(EditorEvent.UPDATE, update)
    editor.addEventListener(EditorEvent.ADD, update)
    editor.addEventListener(EditorEvent.REMOVE, update)
    return () => {
      editor.removeEventListener(EditorEvent.FIND, show)
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, update)
      editor.removeEventListener(EditorEvent.PAGE_CHANGE, update)
      editor.removeEventListener(EditorEvent.UPDATE, update)
      editor.removeEventListener(EditorEvent.ADD, update)
      editor.removeEventListener(EditorEvent.REMOVE, update)
    }
  }, [editor, open])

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

  return (
    <TagSearchDialog
      open={open}
      onClose={() => setOpen(false)}
      entries={entries}
      mode="editor"
      resetKey={docKey}
      onLocate={handleLocate}
    />
  )
}

export default SearchDialog
