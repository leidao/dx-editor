import { useDesktopOverlayViewport } from './useDesktopOverlayViewport'

export interface MinimapToggleButtonProps {
  open: boolean
  shortcutHint?: string
  className?: string
  onToggle: () => void
}

/** 右下角缩放条旁克制鹰眼小地图切换小图标（< 768px 手机端直接不渲染） */
export function MinimapToggleButton({
  open,
  shortcutHint = 'M',
  className = '',
  onToggle
}: MinimapToggleButtonProps) {
  const isDesktop = useDesktopOverlayViewport()
  if (!isDesktop) return null

  const title = shortcutHint ? `鹰眼小地图 (${shortcutHint})` : '鹰眼小地图'
  return (
    <button
      type="button"
      className={`dx-minimap-toggle-btn${open ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      data-testid="minimap-toggle-btn"
      aria-label="鹰眼小地图"
      aria-pressed={open}
      title={title}
      onClick={onToggle}
    >
      <svg className="dx-minimap-ico" viewBox="0 0 18 18" width="14" height="14" aria-hidden="true">
        <rect x="1.75" y="2.75" width="14.5" height="12.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.45" />
        <rect x="8.5" y="8.25" width="5.75" height="4.75" rx="1" fill="currentColor" fillOpacity="0.24" stroke="currentColor" strokeWidth="1.25" />
      </svg>
    </button>
  )
}
