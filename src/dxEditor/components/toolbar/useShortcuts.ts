import { useEffect, useState, useSyncExternalStore } from 'react'
import type { EditorView } from '@/dxEditor'

const emptyVersion = () => 0
const noSubscription = () => () => {}

export function useShortcutHint(editor: EditorView | null) {
  const keyboard = editor?.keyboard
  const getSnap = keyboard?.getVersion ?? emptyVersion
  useSyncExternalStore(keyboard?.subscribe ?? noSubscription, getSnap, getSnap)
  return (name: string) => keyboard?.hint(name) ?? ''
}

// Unlike dropdowns, the custom command popovers do not dismiss on Escape.
export function useCommandMenu() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.stopPropagation()
      event.preventDefault()
      setOpen(false)
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [open])
  return [open, setOpen] as const
}
