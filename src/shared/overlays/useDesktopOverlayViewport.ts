import { useEffect, useState } from 'react'

export const DESKTOP_OVERLAY_MIN_WIDTH = 768

export function isDesktopOverlayViewport(): boolean {
  if (typeof window === 'undefined') return true
  return window.innerWidth >= DESKTOP_OVERLAY_MIN_WIDTH
}

/** 响应式检测视口是否 >= 768px（< 768px 手机端自动隐藏鹰眼小地图与临时手写批注入口及浮窗） */
export function useDesktopOverlayViewport(): boolean {
  const [desktop, setDesktop] = useState(isDesktopOverlayViewport)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const sync = () => setDesktop(window.innerWidth >= DESKTOP_OVERLAY_MIN_WIDTH)
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

  return desktop
}
