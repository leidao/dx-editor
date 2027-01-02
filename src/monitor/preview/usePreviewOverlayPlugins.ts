import type { InkMarkupHandle } from '@/shared/overlays/InkMarkupSession'
import {
  isDesktopOverlayViewport,
  useDesktopOverlayViewport
} from '@/shared/overlays/useDesktopOverlayViewport'
import type { MessageInstance } from 'antd/es/message/interface'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface UsePreviewOverlayPluginsParams {
  currentPageId: string
  is25DPreview: boolean
  message: MessageInstance
  onExit?: () => void
  onOpenRecordExport: () => void
}

export function usePreviewOverlayPlugins({
  currentPageId,
  is25DPreview,
  message,
  onExit,
  onOpenRecordExport
}: UsePreviewOverlayPluginsParams) {
  const isDesktopOverlay = useDesktopOverlayViewport()
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [inkMounted, setInkMounted] = useState(false)
  const [inkActive, setInkActive] = useState(false)
  const inkActiveRef = useRef(false)
  inkActiveRef.current = inkActive
  const inkStrokeCountRef = useRef(0)
  const inkHandleRef = useRef<InkMarkupHandle | null>(null)
  const prevPageKeyRef = useRef(`${currentPageId}|${is25DPreview ? '25d' : '2d'}`)

  const clearInkSilently = useCallback(
    (notify = true) => {
      const hadStrokes = inkStrokeCountRef.current > 0 || (inkHandleRef.current?.strokeCount ?? 0) > 0
      const wasOpen = inkActiveRef.current || inkMounted
      inkHandleRef.current?.clear()
      inkStrokeCountRef.current = 0
      inkActiveRef.current = false
      setInkActive(false)
      setInkMounted(false)
      if (notify && (hadStrokes || wasOpen)) {
        message.info({ key: 'dx-ink-cleared', content: '已自动清空临时批注' })
      }
    },
    [inkMounted, message]
  )

  useEffect(() => {
    if (!isDesktopOverlay) {
      setMinimapOpen(false)
      if (inkActiveRef.current || inkMounted) clearInkSilently(false)
    }
  }, [isDesktopOverlay, inkMounted, clearInkSilently])

  useEffect(() => {
    const nextKey = `${currentPageId}|${is25DPreview ? '25d' : '2d'}`
    if (prevPageKeyRef.current !== nextKey) {
      prevPageKeyRef.current = nextKey
      if (inkStrokeCountRef.current > 0 || inkActiveRef.current) {
        clearInkSilently(true)
      }
    }
  }, [currentPageId, is25DPreview, clearInkSilently])

  const handleToggleMinimap = useCallback(() => {
    if (!isDesktopOverlayViewport()) return
    setMinimapOpen(prev => !prev)
  }, [])

  const handleToggleInkMarkup = useCallback(() => {
    if (!isDesktopOverlayViewport()) return
    if (inkActiveRef.current) {
      inkHandleRef.current?.clear()
      inkStrokeCountRef.current = 0
      inkActiveRef.current = false
      setInkActive(false)
      setInkMounted(false)
    } else {
      setInkMounted(true)
      inkActiveRef.current = true
      setInkActive(true)
    }
  }, [])

  const handleExitInkActive = useCallback(() => {
    inkHandleRef.current?.clear()
    inkStrokeCountRef.current = 0
    inkActiveRef.current = false
    setInkActive(false)
    setInkMounted(false)
  }, [])

  const handleExitPreview = useCallback(() => {
    if (inkStrokeCountRef.current > 0 || inkActiveRef.current) {
      clearInkSilently(true)
    }
    onExit?.()
  }, [clearInkSilently, onExit])

  const handleOpenRecordExportWithCleanInk = useCallback(() => {
    if (inkStrokeCountRef.current > 0 || inkActiveRef.current) {
      clearInkSilently(true)
    }
    onOpenRecordExport()
  }, [clearInkSilently, onOpenRecordExport])

  return {
    isDesktopOverlay,
    minimapOpen,
    setMinimapOpen,
    inkMounted,
    inkActive,
    inkActiveRef,
    inkStrokeCountRef,
    inkHandleRef,
    clearInkSilently,
    handleToggleMinimap,
    handleToggleInkMarkup,
    handleExitInkActive,
    handleExitPreview: onExit ? handleExitPreview : undefined,
    handleOpenRecordExportWithCleanInk
  }
}
