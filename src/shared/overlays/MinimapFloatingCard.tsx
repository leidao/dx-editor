import {
  loadMinimapOverlay,
  type MinimapOverlay,
  type Scene,
  type ViewportController
} from '@dx/canvas'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/shared/themeStore'
import './overlays.scss'

export interface MinimapFloatingCardProps {
  scene: Scene | null | undefined
  viewportController?: ViewportController | null
  contentRevision?: number
  isDarkSurface?: boolean
  onNavigate?: () => void
  onClose: () => void
}

/**
 * 按需懒加载 168 × 116px 紧凑鹰眼小地图浮窗卡片：
 * - 内部在挂载时动态加载 `@dx/canvas` 的 `MinimapOverlay`（200×140 离屏 LOD2 语义色块缩略图）；
 * - 兼容亮/暗双主题，支持拖拽视口框与点击快速跳转。
 */
export default function MinimapFloatingCard({
  scene,
  viewportController,
  contentRevision = 0,
  isDarkSurface,
  onNavigate,
  onClose
}: MinimapFloatingCardProps) {
  const workbenchTheme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const effectiveTheme: 'light' | 'dark' =
    isDarkSurface !== undefined ? (isDarkSurface ? 'dark' : 'light') : workbenchTheme
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const overlayRef = useRef<MinimapOverlay | null>(null)
  const navigateRef = useRef(onNavigate)
  navigateRef.current = onNavigate
  const themeRef = useRef(effectiveTheme)
  themeRef.current = effectiveTheme

  useEffect(() => {
    const hostEl = canvasHostRef.current
    if (!scene || scene.isDisposed || !hostEl) return
    let cancelled = false
    let unuse: (() => void) | null = null
    let instance: MinimapOverlay | null = null

    void loadMinimapOverlay().then(({ MinimapOverlay: Ctor }) => {
      if (cancelled || scene.isDisposed || !canvasHostRef.current) return
      instance = new Ctor({
        hostElement: canvasHostRef.current,
        width: 168,
        height: 116,
        thumbWidth: 200,
        thumbHeight: 140,
        debounceMs: 200,
        theme: themeRef.current,
        viewportController: viewportController ?? null,
        onNavigate: () => {
          navigateRef.current?.()
        }
      })
      overlayRef.current = instance
      unuse = scene.usePlugin(instance)
    })

    return () => {
      cancelled = true
      overlayRef.current = null
      unuse?.()
      instance?.destroy()
    }
  }, [scene, viewportController])

  useEffect(() => {
    overlayRef.current?.setTheme(effectiveTheme)
  }, [effectiveTheme])

  useEffect(() => {
    if (contentRevision > 0) {
      overlayRef.current?.notifyContentChanged()
    }
  }, [contentRevision])

  return (
    <aside
      className={`dx-minimap-card${effectiveTheme === 'dark' ? ' is-dark' : ''}`}
      data-testid="minimap-floating-card"
      aria-label="鹰眼小地图浮窗"
      onPointerDown={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
    >
      <div ref={canvasHostRef} className="dx-minimap-stage" data-testid="minimap-canvas-host" />
      <button
        type="button"
        className="dx-minimap-close"
        data-testid="minimap-close-btn"
        aria-label="收起鹰眼小地图"
        title="收起鹰眼小地图 (M)"
        onClick={onClose}
      >
        ×
      </button>
    </aside>
  )
}
