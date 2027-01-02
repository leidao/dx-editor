import {
  CANVAS_FOLLOW_THEME_KEY,
  mapCanvasColor,
  resolveCanvasThemeProfilePure,
  THEME_STORAGE_KEY,
  type CanvasColorRole,
  type CanvasThemeProfile,
  type WorkbenchTheme
} from '#core/theme/canvasPalette'
import { rewriteSvgDataUri, rewriteSvgForTheme } from '#core/theme/svgThemeRewrite'
import {
  contrastRatio,
  isDarkCanvasBackground,
  parseCssColor,
  relativeLuminance,
  SONG_DARK_CANVAS_BG,
  SONG_DARK_GRID_MAJOR,
  SONG_DARK_GRID_MINOR,
  SONG_LIGHT_CANVAS_BG,
  SONG_LIGHT_GRID_MAJOR,
  SONG_LIGHT_GRID_MINOR,
  toOpaqueColorHex,
  type RgbaColor
} from '#core/theme/colorMath'
import type { ThemeColorResolver, ThemeColorRole } from '@/dxCanvas'

export {
  CANVAS_FOLLOW_THEME_KEY,
  contrastRatio,
  isDarkCanvasBackground,
  mapCanvasColor,
  parseCssColor,
  relativeLuminance,
  rewriteSvgDataUri,
  rewriteSvgForTheme,
  SONG_DARK_CANVAS_BG,
  SONG_DARK_GRID_MAJOR,
  SONG_DARK_GRID_MINOR,
  SONG_LIGHT_CANVAS_BG,
  SONG_LIGHT_GRID_MAJOR,
  SONG_LIGHT_GRID_MINOR,
  THEME_STORAGE_KEY,
  toOpaqueColorHex,
  type CanvasColorRole,
  type CanvasThemeProfile,
  type RgbaColor,
  type WorkbenchTheme
}

type Listener = () => void

const themeListeners = new Set<Listener>()
const followListeners = new Set<Listener>()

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

function applyDomTheme(theme: WorkbenchTheme) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (root?.dataset) root.dataset.theme = theme
  if (root?.style) root.style.colorScheme = theme
}

let currentTheme: WorkbenchTheme = readInitialTheme()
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
    for (const listener of themeListeners) listener()
  }
}

export function toggleWorkbenchTheme(): WorkbenchTheme {
  const next: WorkbenchTheme = currentTheme === 'light' ? 'dark' : 'light'
  setWorkbenchTheme(next)
  return next
}

export function subscribeWorkbenchTheme(listener: Listener): () => void {
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
  }
}

function readInitialFollowTheme(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const storage = window.localStorage
    if (!storage) return true
    const raw = storage.getItem(CANVAS_FOLLOW_THEME_KEY)
    if (raw === 'false') return false
    if (raw === 'true') return true
  } catch {
    // Web Storage 受限时默认开启非破坏性画布主题适配
  }
  return true
}

let followThemeEnabled: boolean = readInitialFollowTheme()

export function getCanvasFollowTheme(): boolean {
  return followThemeEnabled
}

export function setCanvasFollowTheme(next: boolean): void {
  const normalized = Boolean(next)
  const changed = normalized !== followThemeEnabled
  followThemeEnabled = normalized
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(CANVAS_FOLLOW_THEME_KEY, normalized ? 'true' : 'false')
    } catch {
      // 忽略受限环境写入错误，保留当前会话状态
    }
  }
  if (changed) {
    for (const listener of followListeners) listener()
  }
}

export function subscribeCanvasFollowTheme(listener: Listener): () => void {
  followListeners.add(listener)
  return () => {
    followListeners.delete(listener)
  }
}

export function resolveCanvasThemeProfile(
  rawBackground: string | undefined,
  theme: WorkbenchTheme = getWorkbenchTheme(),
  followTheme: boolean = getCanvasFollowTheme()
): CanvasThemeProfile {
  return resolveCanvasThemeProfilePure(rawBackground, theme, followTheme)
}

export function resolveCanvasBackground(
  rawBackground?: string,
  theme: WorkbenchTheme = getWorkbenchTheme(),
  followTheme: boolean = getCanvasFollowTheme()
): string {
  return resolveCanvasThemeProfile(rawBackground, theme, followTheme).canvasBg
}

/** 将 CanvasThemeProfile 包装为引擎正门 ThemePaletteService 的标准 ThemeColorResolver */
export function createThemeColorResolver(profile: CanvasThemeProfile): ThemeColorResolver {
  return {
    enabled: profile.enabled,
    theme: profile.theme,
    cacheKey: profile.cacheKey,
    mapColor(color: string, role: ThemeColorRole): string {
      return mapCanvasColor(color, profile, role)
    },
    rewriteSvgUri(src: string): string {
      return rewriteSvgDataUri(src, profile)
    }
  }
}
