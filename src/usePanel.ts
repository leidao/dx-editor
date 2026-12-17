import { useCallback, useEffect, useState } from 'react'

function layout(breakpoint: number, overlayWidth: number) {
  if (window.innerWidth >= breakpoint) return 'wide'
  return window.innerWidth > overlayWidth ? 'compact' : 'overlay'
}

/** Keep the desktop preference. A panel opened temporarily must not cover the
 * drawing when a resize turns a docked column into an overlay. */
export function usePanel(breakpoint: number, overlayWidth = breakpoint - 1) {
  const [state, setState] = useState(() => ({
    mode: layout(breakpoint, overlayWidth), regular: true, temporary: false
  }))
  useEffect(() => {
    const resize = () => {
      const mode = layout(breakpoint, overlayWidth)
      setState(current => current.mode === mode ? current : { ...current, mode, temporary: false })
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [breakpoint, overlayWidth])
  const setVisible = useCallback((visible: boolean) => {
    setState(current => current.mode === 'wide'
      ? { ...current, regular: visible }
      : { ...current, temporary: visible })
  }, [])
  return [state.mode === 'wide' ? state.regular : state.temporary, setVisible] as const
}
