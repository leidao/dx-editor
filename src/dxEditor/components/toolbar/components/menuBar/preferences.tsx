import { useCallback, useContext, useState } from 'react'
import LazyChunkBoundary, { lazyRecoverable } from '@/shared/components/LazyChunkBoundary'
import EditorContext from '@/dxEditor/context'
import type { ShortcutEntry } from '@/dxEditor/keyboard/KeyboardManager'
import 快捷键 from '@/dxEditor/components/toolbar/icons/快捷键.svg?react'

const ShortcutsModal = lazyRecoverable(() => import('./ShortcutsModal'))

export function useShortcutsController() {
  const editor = useContext(EditorContext)
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<ShortcutEntry[]>([])
  const [sessionId, setSessionId] = useState(0)

  const openShortcuts = useCallback(() => {
    const snapshot = editor?.keyboard.getShortcuts() ?? []
    setEntries(snapshot)
    setSessionId(prev => prev + 1)
    setOpen(true)
  }, [editor])

  const closeShortcuts = () => setOpen(false)

  const modalElement = open ? (
    <LazyChunkBoundary onError={closeShortcuts}>
      <ShortcutsModal key={sessionId} open={open} entries={entries} onClose={closeShortcuts} />
    </LazyChunkBoundary>
  ) : null

  return { openShortcuts, modalElement }
}

export function PreferencesMenuPanel({
  onOpenShortcuts,
  onCanvas
}: {
  onOpenShortcuts: () => void
  onCanvas: () => void
}) {
  return (
    <div className="dx-menu-list">
      <button type="button" role="menuitem" className="dx-menu-item" onClick={onOpenShortcuts}>
        <span className="dx-menu-icon" aria-hidden="true"><快捷键 /></span>
        <span className="dx-menu-label">快捷键设置</span>
      </button>
      <button type="button" role="menuitem" className="dx-menu-item" onClick={onCanvas}>
        <span className="dx-menu-icon-spacer" aria-hidden="true" />
        <span className="dx-menu-label">画布设置</span>
      </button>
    </div>
  )
}
