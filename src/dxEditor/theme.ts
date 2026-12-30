export type WorkbenchTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'dx-editor-theme'

type ThemeListener = () => void

const listeners = new Set<ThemeListener>()

function readInitialTheme(): WorkbenchTheme {
  if (typeof window === 'undefined') return 'light'
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (raw === 'dark' || raw === 'light') return raw
  } catch {
    // 浏览器禁用 Web Storage 时平滑回退内存默认亮色主题
  }
  return 'light'
}

let currentTheme: WorkbenchTheme = readInitialTheme()

function applyDomTheme(theme: WorkbenchTheme) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (root?.dataset) root.dataset.theme = theme
  if (root?.style) root.style.colorScheme = theme
}

applyDomTheme(currentTheme)

export function getWorkbenchTheme(): WorkbenchTheme {
  return currentTheme
}

export function setWorkbenchTheme(next: WorkbenchTheme) {
  if (next !== 'light' && next !== 'dark') return
  const changed = next !== currentTheme
  currentTheme = next
  applyDomTheme(next)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Storage 满或受限时保持当前会话内切换可用
    }
  }
  if (changed) {
    for (const listener of listeners) listener()
  }
}

export function toggleWorkbenchTheme(): WorkbenchTheme {
  const next: WorkbenchTheme = currentTheme === 'light' ? 'dark' : 'light'
  setWorkbenchTheme(next)
  return next
}

export function subscribeWorkbenchTheme(listener: ThemeListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
