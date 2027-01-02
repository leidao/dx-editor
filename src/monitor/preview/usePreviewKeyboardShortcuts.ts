import { occupiedKey } from '@/shared/focus'
import { isDesktopOverlayViewport } from '@/shared/overlays/useDesktopOverlayViewport'
import type { MessageInstance } from 'antd/es/message/interface'
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useState
} from 'react'
import type { Recording } from '../recordCsv'
import type { MonitorRuntime } from '../runtime'
import type { SwitchPopoverData } from './previewHelpers'

export interface UsePreviewKeyboardShortcutsParams {
  onExit?: () => void
  runtime: MonitorRuntime
  message: MessageInstance
  searchOpen: boolean
  setSearchOpen: Dispatch<SetStateAction<boolean>>
  pageMenuOpen: boolean
  setPageMenuOpen: Dispatch<SetStateAction<boolean>>
  switchPopover: SwitchPopoverData | null
  setSwitchPopover: Dispatch<SetStateAction<SwitchPopoverData | null>>
  recordSnapshotRef: MutableRefObject<Recording | undefined>
  displaySettingsOpenRef: MutableRefObject<boolean>
  closeRecordExportModal: () => void
  closeDisplaySettingsModal: () => void
  multiPage: boolean
  navStackLength: number
  onNavigateBack: () => void
  gridMap: boolean
  hasGridFocus: boolean
  onClearFocus: () => void
  inkActiveRef?: MutableRefObject<boolean>
  onExitInkActive?: () => void
  onToggleMinimap?: () => void
}

export function usePreviewKeyboardShortcuts({
  onExit,
  runtime,
  message,
  searchOpen,
  setSearchOpen,
  pageMenuOpen,
  setPageMenuOpen,
  switchPopover,
  setSwitchPopover,
  recordSnapshotRef,
  displaySettingsOpenRef,
  closeRecordExportModal,
  closeDisplaySettingsModal,
  multiPage,
  navStackLength,
  onNavigateBack,
  gridMap,
  hasGridFocus,
  onClearFocus,
  inkActiveRef,
  onExitInkActive,
  onToggleMinimap
}: UsePreviewKeyboardShortcutsParams) {
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  )

  useEffect(() => {
    if (typeof document === 'undefined') return
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', syncFs)
    return () => document.removeEventListener('fullscreenchange', syncFs)
  }, [])

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return
    const action = document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.()
    if (action && typeof action.catch === 'function') {
      action.catch(() => {
        message.info({ key: 'dx-fullscreen', content: '当前浏览器环境不支持全屏切换' })
      })
    }
  }, [message])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const lower = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (lower === 'k' || lower === 'f')) {
        if (occupiedKey(event) && !searchOpen) return
        event.preventDefault()
        setSearchOpen(true)
        return
      }
      if (
        multiPage &&
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.key === 'ArrowLeft'
      ) {
        if (occupiedKey(event) || searchOpen) return
        if (navStackLength > 1) {
          event.preventDefault()
          onNavigateBack()
        }
        return
      }
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        lower === 'm' &&
        onToggleMinimap &&
        isDesktopOverlayViewport()
      ) {
        if (
          occupiedKey(event) ||
          searchOpen ||
          Boolean(recordSnapshotRef.current) ||
          displaySettingsOpenRef.current
        ) {
          return
        }
        event.preventDefault()
        onToggleMinimap()
        return
      }
      if (event.key === 'Escape') {
        if (recordSnapshotRef.current) {
          event.preventDefault(); event.stopPropagation(); closeRecordExportModal(); return
        }
        if (displaySettingsOpenRef.current) {
          event.preventDefault(); event.stopPropagation(); closeDisplaySettingsModal(); return
        }
        if (switchPopover) {
          event.preventDefault(); event.stopPropagation(); setSwitchPopover(null); return
        }
        if (pageMenuOpen) {
          event.preventDefault(); event.stopPropagation(); setPageMenuOpen(false); return
        }
        if (searchOpen) {
          event.preventDefault(); event.stopPropagation(); setSearchOpen(false); return
        }
        if (occupiedKey(event)) return
        if (inkActiveRef?.current && onExitInkActive) {
          event.preventDefault(); event.stopPropagation(); onExitInkActive(); return
        }
        if (gridMap && hasGridFocus) {
          event.preventDefault(); onClearFocus(); return
        }
        onExit?.()
      }
    }
    const leave = () => {
      runtime.stop()
      onExit?.()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pagehide', leave)
    }
  }, [
    onExit,
    runtime,
    searchOpen,
    setSearchOpen,
    pageMenuOpen,
    setPageMenuOpen,
    switchPopover,
    setSwitchPopover,
    recordSnapshotRef,
    displaySettingsOpenRef,
    closeRecordExportModal,
    closeDisplaySettingsModal,
    multiPage,
    navStackLength,
    onNavigateBack,
    gridMap,
    hasGridFocus,
    onClearFocus,
    inkActiveRef,
    onExitInkActive,
    onToggleMinimap
  ])

  return { isFullscreen, handleToggleFullscreen }
}
