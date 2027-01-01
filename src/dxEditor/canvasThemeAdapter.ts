import {
  clearSvgRasterCache,
  computeSvgRasterBucket,
  computeSvgRasterDimensions,
  createSvgRasterScheduler,
  decodeSvgDataUri,
  findFallbackSvgRasterCanvas,
  getSvgRasterCacheEntry,
  getSvgRasterCachePixels,
  getSvgRasterCacheSize,
  MAX_SVG_RASTER_CACHE,
  MAX_SVG_RASTER_PIXELS,
  MAX_SVG_RASTER_SIDE,
  putSvgRasterCache,
  rewriteSvgUriForRasterSize,
  RUNTIME_SVG_RASTER_CACHE_LIMIT,
  SVG_HIDPI_SCALE_THRESHOLD,
  SVG_RASTER_IDLE_MS,
  type SvgRasterScheduler
} from '@/dxCanvas/core/SvgRasterService'
import type {
  Rect,
  Scene,
  SceneRenderDecorator,
  ThemeColorResolver,
  ThemeColorRole
} from '@/dxCanvas'
import { getWorkbenchTheme, type WorkbenchTheme } from './theme'

export {
  clearSvgRasterCache,
  computeSvgRasterBucket,
  computeSvgRasterDimensions,
  createSvgRasterScheduler,
  getSvgRasterCacheEntry,
  getSvgRasterCachePixels,
  getSvgRasterCacheSize,
  MAX_SVG_RASTER_CACHE,
  MAX_SVG_RASTER_PIXELS,
  MAX_SVG_RASTER_SIDE,
  putSvgRasterCache,
  rewriteSvgUriForRasterSize,
  RUNTIME_SVG_RASTER_CACHE_LIMIT,
  SVG_HIDPI_SCALE_THRESHOLD,
  SVG_RASTER_IDLE_MS,
  type SvgRasterScheduler
}

export const CANVAS_FOLLOW_THEME_KEY = 'dx-canvas-follow-theme'

export const SONG_LIGHT_CANVAS_BG = '#F3EFE6'
export const SONG_DARK_CANVAS_BG = '#0E1716'
export const SONG_LIGHT_GRID_MINOR = 'rgba(27, 46, 44, 0.16)'
export const SONG_LIGHT_GRID_MAJOR = 'rgba(27, 46, 44, 0.10)'
export const SONG_DARK_GRID_MINOR = 'rgba(142, 184, 174, 0.14)'
export const SONG_DARK_GRID_MAJOR = 'rgba(142, 184, 174, 0.08)'

export type CanvasColorRole = ThemeColorRole

export interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

export interface CanvasThemeProfile {
  enabled: boolean
  theme: WorkbenchTheme
  sourceIsDark: boolean
  canvasBg: string
  gridMinor: string
  gridMajor?: string
  cacheKey: string
}

type FollowListener = () => void
const followListeners = new Set<FollowListener>()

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

export function subscribeCanvasFollowTheme(listener: FollowListener): () => void {
  followListeners.add(listener)
  return () => {
    followListeners.delete(listener)
  }
}

const NAMED_COLORS: Record<string, RgbaColor> = {
  white: { r: 255, g: 255, b: 255, a: 1 },
  black: { r: 0, g: 0, b: 0, a: 1 },
  transparent: { r: 0, g: 0, b: 0, a: 0 },
  red: { r: 255, g: 0, b: 0, a: 1 },
  green: { r: 0, g: 128, b: 0, a: 1 },
  blue: { r: 0, g: 0, b: 255, a: 1 },
  yellow: { r: 255, g: 255, b: 0, a: 1 },
  cyan: { r: 0, g: 255, b: 255, a: 1 },
  aqua: { r: 0, g: 255, b: 255, a: 1 },
  magenta: { r: 255, g: 0, b: 255, a: 1 },
  fuchsia: { r: 255, g: 0, b: 255, a: 1 },
  gray: { r: 128, g: 128, b: 128, a: 1 },
  grey: { r: 128, g: 128, b: 128, a: 1 },
  silver: { r: 192, g: 192, b: 192, a: 1 },
  maroon: { r: 128, g: 0, b: 0, a: 1 },
  navy: { r: 0, g: 0, b: 128, a: 1 },
  teal: { r: 0, g: 128, b: 128, a: 1 },
  orange: { r: 255, g: 165, b: 0, a: 1 },
  purple: { r: 128, g: 0, b: 128, a: 1 }
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)))
}

function clampAlpha(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.max(0, Math.min(1, n))
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360
  const s = Math.max(0, Math.min(1, sPct / 100))
  const l = Math.max(0, Math.min(1, lPct / 100))
  if (s === 0) {
    const v = clampByte(l * 255)
    return [v, v, v]
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const hue2rgb = (t: number) => {
    let u = t
    if (u < 0) u += 1
    if (u > 1) u -= 1
    if (u < 1 / 6) return p + (q - p) * 6 * u
    if (u < 1 / 2) return q
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6
    return p
  }
  return [
    clampByte(hue2rgb(h + 1 / 3) * 255),
    clampByte(hue2rgb(h) * 255),
    clampByte(hue2rgb(h - 1 / 3) * 255)
  ]
}

/** 解析 CSS 颜色字符串（支持 #RGB/#RGBA/#RRGGBB/#RRGGBBAA/rgb/rgba/hsl/hsla/常用命名色） */
export function parseCssColor(input: string): RgbaColor | null {
  if (typeof input !== 'string') return null
  const raw = input.trim().toLowerCase()
  if (!raw || raw === 'none' || raw === 'currentcolor') return null
  const named = NAMED_COLORS[raw]
  if (named) return { ...named }

  if (raw.startsWith('#')) {
    const hex = raw.slice(1)
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16)
      const g = parseInt(hex[1] + hex[1], 16)
      const b = parseInt(hex[2] + hex[2], 16)
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1
      if ([r, g, b, a].some(Number.isNaN)) return null
      return { r, g, b, a: clampAlpha(a) }
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
      if ([r, g, b, a].some(Number.isNaN)) return null
      return { r, g, b, a: clampAlpha(a) }
    }
    return null
  }

  const rgbMatch = raw.match(/^rgba?\(\s*([^)]+)\s*\)$/)
  if (rgbMatch) {
    const parts = rgbMatch[1].split(/[\s,/]+/).filter(Boolean)
    if (parts.length < 3) return null
    const parseChannel = (token: string) =>
      token.endsWith('%') ? (parseFloat(token) / 100) * 255 : parseFloat(token)
    const r = parseChannel(parts[0])
    const g = parseChannel(parts[1])
    const b = parseChannel(parts[2])
    const a = parts[3] !== undefined
      ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]))
      : 1
    if ([r, g, b, a].some(v => !Number.isFinite(v))) return null
    return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a: clampAlpha(a) }
  }

  const hslMatch = raw.match(/^hsla?\(\s*([^)]+)\s*\)$/)
  if (hslMatch) {
    const parts = hslMatch[1].split(/[\s,/]+/).filter(Boolean)
    if (parts.length < 3) return null
    const h = parseFloat(parts[0])
    const s = parseFloat(parts[1])
    const l = parseFloat(parts[2])
    const a = parts[3] !== undefined
      ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]))
      : 1
    if ([h, s, l, a].some(v => !Number.isFinite(v))) return null
    const [r, g, b] = hslToRgb(h, s, l)
    return { r, g, b, a: clampAlpha(a) }
  }

  return null
}

/** 计算 WCAG 2.1 相对亮度 (0..1) */
export function relativeLuminance(color: string | RgbaColor): number {
  const c = typeof color === 'string' ? parseCssColor(color) : color
  if (!c) return 0
  const lin = (channel: number) => {
    const s = channel / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

/** 计算两个颜色之间的 WCAG 对比度 (1..21) */
export function contrastRatio(fg: string | RgbaColor, bg: string | RgbaColor): number {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

export function isDarkCanvasBackground(background?: string): boolean {
  if (!background) return false
  const parsed = parseCssColor(background)
  if (!parsed) return false
  const brightness = 0.299 * parsed.r + 0.587 * parsed.g + 0.114 * parsed.b
  return brightness < 128
}

export function resolveCanvasThemeProfile(
  rawBackground: string | undefined,
  theme: WorkbenchTheme = getWorkbenchTheme(),
  followTheme: boolean = getCanvasFollowTheme()
): CanvasThemeProfile {
  const fallbackBg = rawBackground || '#F6F9FD'
  const sourceIsDark = isDarkCanvasBackground(fallbackBg)
  if (!followTheme) {
    return {
      enabled: false,
      theme,
      sourceIsDark,
      canvasBg: fallbackBg,
      gridMinor: sourceIsDark ? '#36516E' : '#C7D6E7',
      gridMajor: undefined,
      cacheKey: 'raw'
    }
  }
  if (theme === 'dark') {
    return {
      enabled: true,
      theme: 'dark',
      sourceIsDark,
      canvasBg: SONG_DARK_CANVAS_BG,
      gridMinor: SONG_DARK_GRID_MINOR,
      gridMajor: SONG_DARK_GRID_MAJOR,
      cacheKey: sourceIsDark ? 'dark:darkSrc' : 'dark:lightSrc'
    }
  }
  return {
    enabled: true,
    theme: 'light',
    sourceIsDark,
    canvasBg: SONG_LIGHT_CANVAS_BG,
    gridMinor: SONG_LIGHT_GRID_MINOR,
    gridMajor: SONG_LIGHT_GRID_MAJOR,
    cacheKey: sourceIsDark ? 'light:darkSrc' : 'light:lightSrc'
  }
}

export function resolveCanvasBackground(
  rawBackground?: string,
  theme: WorkbenchTheme = getWorkbenchTheme(),
  followTheme: boolean = getCanvasFollowTheme()
): string {
  return resolveCanvasThemeProfile(rawBackground, theme, followTheme).canvasBg
}

/** 将可能带透明度的 CSS 颜色按指定底色合成为不透明 #RRGGBB（供 disabledAlpha 的 ColorPicker 安全展示无警告） */
export function toOpaqueColorHex(color: string, backdrop = SONG_LIGHT_CANVAS_BG): string {
  const fg = parseCssColor(color)
  if (!fg) return '#808080'
  const bg = fg.a < 1 ? (parseCssColor(backdrop) ?? { r: 243, g: 239, b: 230, a: 1 }) : { r: 0, g: 0, b: 0, a: 1 }
  const mix = (fc: number, bc: number) => clampByte(fc * fg.a + bc * (1 - fg.a))
  const hex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  return `#${hex(mix(fg.r, bg.r))}${hex(mix(fg.g, bg.g))}${hex(mix(fg.b, bg.b))}`
}

function rgbHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (d === 0) return 0
  let h = 0
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h *= 60
  return h < 0 ? h + 360 : h
}

function formatAlphaHex(hex: string, alpha: number): string {
  if (alpha >= 0.999) return hex
  const parsed = parseCssColor(hex)
  if (!parsed) return hex
  const rounded = Number(alpha.toFixed(3))
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${rounded})`
}

function mapChromaticToSongPaper(hue: number, alpha: number): string {
  // 全部经过 WCAG AA 验算：在 #F3EFE6 熟宣与 #FBF9F4 纸卡上对比度均 >= 4.52:1
  if (hue < 16 || hue >= 332) return formatAlphaHex('#C9362B', alpha) // 110kV 朱红
  if (hue < 33) return formatAlphaHex('#BA4312', alpha) // 告警/热源 赤橙
  if (hue < 72) return formatAlphaHex('#AD4E07', alpha) // 35kV 赭金
  if (hue < 148) return formatAlphaHex('#147A38', alpha) // 竹青
  if (hue < 186) return formatAlphaHex('#0F766E', alpha) // 有功/合闸 翠绿
  if (hue < 218) return formatAlphaHex('#0E6E9E', alpha) // 10kV 靛青
  if (hue < 252) return formatAlphaHex('#1D56B8', alpha) // 群青
  return formatAlphaHex('#7C3AED', alpha) // 储能/联络 绛紫
}

function mapChromaticToSongDark(hue: number, alpha: number): string {
  // 全部经过 WCAG AA 验算：在 #0E1716 玄墨与 #152423 / #182927 深黛卡上对比度均 >= 5.55:1
  if (hue < 18 || hue >= 335) return formatAlphaHex('#F4776A', alpha) // 亮朱砂红
  if (hue < 36) return formatAlphaHex('#F59E56', alpha) // 暖琥珀橙
  if (hue < 70) return formatAlphaHex('#F6BD60', alpha) // 明琥珀金
  if (hue < 152) return formatAlphaHex('#4ADE80', alpha) // 翠玉绿
  if (hue < 192) return formatAlphaHex('#5EEAD4', alpha) // 天青薄荷绿
  if (hue < 208) return formatAlphaHex('#58CEFA', alpha) // 天青蓝
  if (hue < 252) return formatAlphaHex('#68A8F8', alpha) // 晴空蓝
  return formatAlphaHex('#C4B5FD', alpha) // 浅绛紫
}

const colorMapCache = new Map<string, string>()
const MAX_COLOR_CACHE = 2048

/**
 * 非破坏性宋韵双主题色彩映射引擎：
 * - followTheme 关闭时 100% 原样透传；
 * - 宣纸青绿（light）：深底图纸自动宣纸化（卡片 #FBF9F4/#EFEAE0、深墨 #162423/#334E4A/#526A66、国标高对比电力色 >= 4.5:1），浅底图纸保持深色文字与既有电气色；
 * - 深黛玄墨（dark）：深底冷蓝卡片润色为深黛青墨卡 #152423/#1A2D2B，浅底白卡转为 #182927 且深色文字/暗电气色自动提亮至高对比 >= 4.5:1。
 */
export function mapCanvasColor(
  input: string,
  profile: CanvasThemeProfile,
  role: CanvasColorRole = 'ink'
): string {
  if (!profile.enabled || typeof input !== 'string') return input
  const trimmed = input.trim()
  if (!trimmed || trimmed === 'none' || trimmed === 'transparent' || trimmed === 'currentColor' || trimmed.startsWith('url(')) {
    return input
  }

  const cacheKey = `${profile.cacheKey}|${role}|${trimmed}`
  const cached = colorMapCache.get(cacheKey)
  if (cached !== undefined) return cached

  const parsed = parseCssColor(trimmed)
  if (!parsed || parsed.a === 0) return input

  const max = Math.max(parsed.r, parsed.g, parsed.b)
  const min = Math.min(parsed.r, parsed.g, parsed.b)
  const chroma = (max - min) / 255
  const lightness = (max + min) / 510
  const lum = relativeLuminance(parsed)
  const hue = rgbHue(parsed.r, parsed.g, parsed.b)

  let mapped = input

  if (role === 'shadow') {
    if (chroma > 0.28) {
      mapped = mapCanvasColor(input, profile, 'ink')
    } else if (profile.theme === 'light') {
      mapped = `rgba(22, 36, 35, ${Number(Math.min(parsed.a, 0.28).toFixed(3))})`
    }
  } else if (profile.theme === 'light') {
    if (profile.sourceIsDark) {
      if (role === 'surface' && parsed.a < 0.55) {
        mapped = lightness > 0.7
          ? `rgba(255, 255, 255, ${Number(Math.min(1, parsed.a * 1.35).toFixed(3))})`
          : `rgba(27, 46, 44, ${Number((parsed.a * 0.28).toFixed(3))})`
      } else if (role === 'surface' && chroma <= 0.30 && lightness < 0.42) {
        const cardHex = lum < 0.016 ? '#EFEAE0' : lum < 0.09 ? '#FBF9F4' : '#E3DDD0'
        mapped = formatAlphaHex(cardHex, parsed.a)
      } else if (role === 'surface' && chroma <= 0.08 && lightness >= 0.96) {
        mapped = formatAlphaHex('#FBF9F4', parsed.a)
      } else if (role === 'barFill' && chroma <= 0.30 && lightness < 0.62) {
        mapped = formatAlphaHex('#DCD6C8', parsed.a)
      } else if (role === 'barFill' && chroma <= 0.24 && lightness >= 0.80) {
        mapped = formatAlphaHex('#E3DDD0', parsed.a)
      } else if (role === 'border' && chroma <= 0.35 && lightness < 0.55) {
        mapped = `rgba(27, 46, 44, ${Number((0.18 * parsed.a).toFixed(3))})`
      } else if (role === 'border' && chroma <= 0.24 && lightness >= 0.55) {
        mapped = `rgba(27, 46, 44, ${Number((0.24 * parsed.a).toFixed(3))})`
      } else if (chroma <= 0.24) {
        if (lightness >= 0.85) mapped = formatAlphaHex('#162423', parsed.a)
        else if (lightness >= 0.68) mapped = formatAlphaHex('#334E4A', parsed.a)
        else if (lightness >= 0.22) mapped = formatAlphaHex('#526A66', parsed.a)
        else mapped = formatAlphaHex('#162423', parsed.a)
      } else if (contrastRatio(parsed, '#FBF9F4') < 4.6 || contrastRatio(parsed, SONG_LIGHT_CANVAS_BG) < 4.5) {
        mapped = mapChromaticToSongPaper(hue, parsed.a)
      }
    } else {
      // 浅底图纸在宣纸白日态：保持原有深色文字与清晰电气色，仅将纯白卡片融入暖宣纸卡 #FBF9F4，纯白单线 SVG 防隐身
      if (role === 'surface' && chroma <= 0.06 && lightness >= 0.96 && parsed.a >= 0.9) {
        mapped = formatAlphaHex('#FBF9F4', parsed.a)
      } else if (role === 'svgStroke' && chroma <= 0.08 && lightness >= 0.94) {
        mapped = formatAlphaHex('#162423', parsed.a)
      }
    }
  } else {
    // 黑夜「深黛玄墨」模式 (#0E1716)
    if (profile.sourceIsDark) {
      if (role === 'surface' && parsed.a >= 0.55 && chroma <= 0.30 && lightness < 0.42) {
        const darkCard = lum < 0.016 ? '#111D1C' : lum < 0.022 ? '#152423' : '#1A2D2B'
        mapped = formatAlphaHex(darkCard, parsed.a)
      } else if (role === 'surface' && chroma <= 0.18 && lightness >= 0.84) {
        mapped = formatAlphaHex('#182927', parsed.a)
      } else if (role === 'barFill' && chroma <= 0.30 && lightness < 0.60) {
        mapped = formatAlphaHex('#263D3A', parsed.a)
      } else if (role === 'border' && chroma <= 0.35 && lightness < 0.55) {
        mapped = `rgba(142, 184, 174, ${Number((0.22 * parsed.a).toFixed(3))})`
      } else if (chroma <= 0.24) {
        if (lightness >= 0.85) mapped = formatAlphaHex('#EFECE4', parsed.a)
        else if (lightness >= 0.68) mapped = formatAlphaHex('#A2BBB6', parsed.a)
        else if (lightness >= 0.34) mapped = formatAlphaHex('#8BA8A2', parsed.a)
        else mapped = formatAlphaHex('#EFECE4', parsed.a)
      } else if (contrastRatio(parsed, '#152423') < 4.8) {
        mapped = mapChromaticToSongDark(hue, parsed.a)
      }
    } else {
      // 浅底图纸在深黛玄墨态：白/浅灰卡转 #182927，黑/深灰字提亮为 #EFECE4 / #A2BBB6，过暗电气色提亮至 >= 5.5:1
      if (role === 'surface' && parsed.a < 0.50) {
        mapped = `rgba(107, 168, 154, ${Number(Math.min(0.32, parsed.a * 1.45).toFixed(3))})`
      } else if (role === 'surface' && chroma <= 0.25 && lightness >= 0.76) {
        mapped = formatAlphaHex('#182927', parsed.a)
      } else if (role === 'surface' && chroma <= 0.28 && lightness < 0.35) {
        mapped = formatAlphaHex('#152423', parsed.a)
      } else if (role === 'barFill' && chroma <= 0.25 && lightness >= 0.72) {
        mapped = formatAlphaHex('#263D3A', parsed.a)
      } else if (role === 'border' && chroma <= 0.30) {
        mapped = `rgba(142, 184, 174, ${Number((0.24 * parsed.a).toFixed(3))})`
      } else if (chroma <= 0.24) {
        if (lightness < 0.34) mapped = formatAlphaHex('#EFECE4', parsed.a)
        else if (lightness < 0.60) mapped = formatAlphaHex('#A2BBB6', parsed.a)
        else if (lightness < 0.85) mapped = formatAlphaHex('#8BA8A2', parsed.a)
        else mapped = formatAlphaHex('#EFECE4', parsed.a)
      } else if (contrastRatio(parsed, '#182927') < 5.0) {
        mapped = mapChromaticToSongDark(hue, parsed.a)
      }
    }
  }

  if (colorMapCache.size >= MAX_COLOR_CACHE) colorMapCache.clear()
  colorMapCache.set(cacheKey, mapped)
  return mapped
}

function parseSvgViewBoxWidth(svg: string): number {
  const vb = svg.match(/viewBox\s*=\s*["']([^"']+)["']/i)
  if (vb) {
    const nums = vb[1].trim().split(/[\s,]+/).map(Number)
    if (nums.length === 4 && Number.isFinite(nums[2])) return nums[2]
  }
  const w = svg.match(/\bwidth\s*=\s*["']([0-9.]+)/i)
  return w ? Number(w[1]) : 0
}

/**
 * 非破坏性重写内置 SVG 符号 / 底板颜色（保留 <mask> 区域不动，保留中小型 3D 金属渐变设备立体质感）：
 * - 单线图电气符号 SVG（无 Gradient）：所有非透明 stroke / fill 按符号线条映射，彻底杜绝宣纸底白符号隐身或玄墨底黑/深蓝/暗红符号隐身；
 * - 大尺寸场景底板 SVG（宽度 >= 800）：同步协调背景填充与暗边。
 */
export function rewriteSvgForTheme(svg: string, profile: CanvasThemeProfile): string {
  if (!profile.enabled || !svg) return svg
  const hasGradient = /Gradient/i.test(svg)
  const vbWidth = hasGradient ? parseSvgViewBoxWidth(svg) : 0
  // 中小型带多段渐变的 3D 金属设备（泵、阀、法兰、换热器等）保留金属光泽
  if (hasGradient && vbWidth > 0 && vbWidth < 800) return svg

  const maskBlocks: string[] = []
  const protectedSvg = svg.replace(/<mask\b[\s\S]*?<\/mask>/gi, block => {
    const token = `__DX_SVG_MASK_${maskBlocks.length}__`
    maskBlocks.push(block)
    return token
  })

  const fillRole: CanvasColorRole = hasGradient ? 'surface' : 'svgStroke'
  const strokeRole: CanvasColorRole = hasGradient ? 'border' : 'svgStroke'

  let rewritten = protectedSvg.replace(
    /<[a-zA-Z][\w:-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    tag => {
      const elemFillRole: CanvasColorRole = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag) ? 'surface' : fillRole
      const transparentAnchor = /\bfill-?opacity\s*=\s*["']0(?:\.0+)?["']/i.test(tag)
      let nextTag = tag.replace(
        /\b(stroke|fill|stop-color)\s*=\s*(["'])([^"']+)\2/gi,
        (full, attr: string, quote: string, rawVal: string) => {
          const val = rawVal.trim()
          if (!val || val === 'none' || val === 'transparent' || val.startsWith('url(')) return full
          const lower = attr.toLowerCase()
          if (transparentAnchor && lower === 'fill') return full
          const role: CanvasColorRole = lower === 'stroke' ? strokeRole : elemFillRole
          const next = mapCanvasColor(val, profile, role)
          return next === val ? full : `${attr}=${quote}${next}${quote}`
        }
      )
      nextTag = nextTag.replace(
        /\bstyle\s*=\s*(["'])([^"']+)\1/gi,
        (full, quote: string, cssText: string) => {
          const nextCss = cssText.replace(
            /\b(stroke|fill|stop-color)\s*:\s*([^;]+)/gi,
            (decl, prop: string, rawVal: string) => {
              const val = rawVal.trim()
              if (!val || val === 'none' || val === 'transparent' || val.startsWith('url(')) return decl
              const lower = prop.toLowerCase()
              if (transparentAnchor && lower === 'fill') return decl
              const role: CanvasColorRole = lower === 'stroke' ? strokeRole : elemFillRole
              const next = mapCanvasColor(val, profile, role)
              return next === val ? decl : `${prop}:${next}`
            }
          )
          return nextCss === cssText ? full : `style=${quote}${nextCss}${quote}`
        }
      )
      return nextTag
    }
  )

  if (maskBlocks.length) {
    rewritten = rewritten.replace(/__DX_SVG_MASK_(\d+)__/g, (_, idx) => maskBlocks[Number(idx)] ?? '')
  }
  return rewritten
}

const svgDataUriCache = new Map<string, string>()
const MAX_SVG_DATA_URI_CACHE = 512

export function rewriteSvgDataUri(src: string, profile: CanvasThemeProfile): string {
  if (!profile.enabled || typeof src !== 'string' || !src.startsWith('data:image/svg+xml')) return src
  const cacheKey = `${profile.cacheKey}|${src}`
  const cached = svgDataUriCache.get(cacheKey)
  if (cached !== undefined) return cached

  const decoded = decodeSvgDataUri(src)
  if (!decoded) return src
  const rewritten = rewriteSvgForTheme(decoded, profile)
  const result = rewritten === decoded ? src : 'data:image/svg+xml,' + encodeURIComponent(rewritten)
  if (svgDataUriCache.size >= MAX_SVG_DATA_URI_CACHE) svgDataUriCache.clear()
  svgDataUriCache.set(cacheKey, result)
  return result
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

export interface ThemedCanvasContextOptions {
  getScale?: () => { dpr: number; zoom: number }
  scheduler?: SvgRasterScheduler
  idleDelayMs?: number
}

interface LegacySvgCacheEntry {
  uri: string
  image: HTMLImageElement | null
}

const legacyThemedSvgCache = new Map<string, LegacySvgCacheEntry>()

function resolveLegacyThemedImage(
  source: CanvasImageSource,
  profile: CanvasThemeProfile,
  onReady?: () => void
): CanvasImageSource {
  if (!profile.enabled || typeof source !== 'object' || source === null || !('src' in source)) return source
  const rawSrc = (source as { src?: unknown }).src
  if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) return source
  const key = `${profile.cacheKey}|${rawSrc}`
  let entry = legacyThemedSvgCache.get(key)
  if (!entry) {
    const nextUri = rewriteSvgDataUri(rawSrc, profile)
    if (nextUri === rawSrc || typeof Image === 'undefined') {
      entry = { uri: rawSrc, image: null }
    } else {
      const img = new Image()
      img.onload = () => onReady?.()
      img.src = nextUri
      entry = { uri: nextUri, image: img }
    }
    if (legacyThemedSvgCache.size >= 512) legacyThemedSvgCache.clear()
    legacyThemedSvgCache.set(key, entry)
  }
  return entry.image && entry.image.complete && entry.image.naturalWidth > 0 ? entry.image : source
}

function drawLegacySvgAwareImage(
  rawCtx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rest: number[],
  profile: CanvasThemeProfile,
  onAsyncAssetReady: (() => void) | undefined,
  getScale: (() => { dpr: number; zoom: number }) | undefined,
  scheduler: SvgRasterScheduler | undefined
): void {
  if (typeof rawCtx.drawImage !== 'function') return
  const resolvedBase = profile.enabled ? resolveLegacyThemedImage(image, profile, onAsyncAssetReady) : image
  if (rest.length !== 4 || typeof image !== 'object' || image === null || !('src' in image)) {
    ;(rawCtx.drawImage as (...args: unknown[]) => void)(resolvedBase, ...rest)
    return
  }
  const rawSrc = (image as { src?: unknown }).src
  if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) {
    ;(rawCtx.drawImage as (...args: unknown[]) => void)(resolvedBase, ...rest)
    return
  }
  const scaleInfo = getScale ? getScale() : { dpr: 1, zoom: 1 }
  const dpr = Number(scaleInfo.dpr) || 1
  const zoom = Number(scaleInfo.zoom) || 1
  const [dx, dy, dw, dh] = rest
  const dims = computeSvgRasterDimensions(dw, dh, dpr, zoom)
  if (!dims) {
    ;(rawCtx.drawImage as (...args: unknown[]) => void)(resolvedBase, ...rest)
    return
  }
  const themeKey = profile.enabled ? profile.cacheKey : 'raw'
  const prefix = `${themeKey}|${rawSrc}|`
  const cacheKey = `${prefix}${dims.pw}x${dims.ph}`
  const cachedCanvas = getSvgRasterCacheEntry(cacheKey)
  if (cachedCanvas) {
    rawCtx.drawImage(cachedCanvas, dx, dy, dw, dh)
    return
  }
  if (scheduler) {
    const svgUri = profile.enabled ? rewriteSvgDataUri(rawSrc, profile) : rawSrc
    scheduler.schedule({ cacheKey, svgUri, fallbackSource: resolvedBase, pw: dims.pw, ph: dims.ph })
  }
  const fallbackCanvas = findFallbackSvgRasterCanvas(prefix, dims.pw)
  rawCtx.drawImage(fallbackCanvas ?? resolvedBase, dx, dy, dw, dh)
}

/**
 * 向后兼容的无 Proxy 原型委托轻量上下文：
 * - 仅为兼容既有冻结单测（canvasThemeAdapter.test.mjs / mobilePerfV2T1.test.mjs）直接调用或 plain-object mock 桩而保留；
 * - 真实引擎 Scene 实例已 100% 走 ThemePaletteService + SvgRasterService + SceneRenderDecorator 正门管线，待冻结单测允许解冻时可移除。
 */
export function createThemedCanvasContext(
  rawCtx: CanvasRenderingContext2D,
  getProfile: () => CanvasThemeProfile,
  onAsyncAssetReady?: () => void,
  options?: ThemedCanvasContextOptions & {
    onFrameStart?: () => CanvasThemeProfile
    onFillStyleSet?: () => void
  }
): CanvasRenderingContext2D {
  const ownedScheduler =
    !options?.scheduler && options?.getScale
      ? createSvgRasterScheduler(onAsyncAssetReady, options.idleDelayMs ?? SVG_RASTER_IDLE_MS)
      : undefined
  const activeScheduler = options?.scheduler ?? ownedScheduler
  let fillVal: string | CanvasGradient | CanvasPattern = rawCtx.fillStyle ?? '#000000'
  let strokeVal: string | CanvasGradient | CanvasPattern = rawCtx.strokeStyle ?? '#000000'
  let shadowVal: string = rawCtx.shadowColor ?? 'rgba(0, 0, 0, 0)'
  let lineWidthVal: number = rawCtx.lineWidth ?? 1
  const stack: Array<{
    fill: string | CanvasGradient | CanvasPattern
    stroke: string | CanvasGradient | CanvasPattern
    shadow: string
    lineWidth: number
  }> = []

  const readProfile = () => (options?.onFrameStart ? options.onFrameStart() : getProfile())
  const applyFill = (role: CanvasColorRole) => {
    if (typeof fillVal === 'string') {
      const p = readProfile()
      rawCtx.fillStyle = p.enabled ? mapCanvasColor(fillVal, p, role) : fillVal
    }
  }
  const applyStroke = (role: CanvasColorRole) => {
    if (typeof strokeVal === 'string') {
      const p = readProfile()
      rawCtx.strokeStyle = p.enabled ? mapCanvasColor(strokeVal, p, role) : strokeVal
    }
  }

  const wrapper = Object.create(rawCtx) as CanvasRenderingContext2D
  Object.defineProperties(wrapper, {
    fillStyle: {
      configurable: true,
      get: () => fillVal,
      set(v: string | CanvasGradient | CanvasPattern) {
        fillVal = v
        if (typeof v !== 'string') rawCtx.fillStyle = v
        options?.onFillStyleSet?.()
      }
    },
    strokeStyle: {
      get: () => strokeVal,
      set(v: string | CanvasGradient | CanvasPattern) {
        strokeVal = v
        if (typeof v !== 'string') rawCtx.strokeStyle = v
      }
    },
    shadowColor: {
      get: () => shadowVal,
      set(v: string) {
        shadowVal = v
        if (typeof v === 'string') {
          const p = readProfile()
          rawCtx.shadowColor = p.enabled ? mapCanvasColor(v, p, 'shadow') : v
        }
      }
    },
    lineWidth: {
      get: () => lineWidthVal,
      set(v: number) {
        lineWidthVal = Number(v) || 1
        rawCtx.lineWidth = v
      }
    }
  })

  wrapper.save = () => {
    stack.push({ fill: fillVal, stroke: strokeVal, shadow: shadowVal, lineWidth: lineWidthVal })
    rawCtx.save?.()
  }
  wrapper.restore = () => {
    const prev = stack.pop()
    if (prev) {
      fillVal = prev.fill
      strokeVal = prev.stroke
      shadowVal = prev.shadow
      lineWidthVal = prev.lineWidth
    }
    rawCtx.restore?.()
  }
  wrapper.beginPath = () => rawCtx.beginPath?.()
  wrapper.moveTo = (x: number, y: number) => rawCtx.moveTo?.(x, y)
  wrapper.lineTo = (x: number, y: number) => rawCtx.lineTo?.(x, y)
  wrapper.closePath = () => rawCtx.closePath?.()
  wrapper.fillRect = (x: number, y: number, w: number, h: number) => {
    applyFill('surface')
    rawCtx.fillRect?.(x, y, w, h)
  }
  wrapper.strokeRect = (x: number, y: number, w: number, h: number) => {
    applyStroke('border')
    rawCtx.strokeRect?.(x, y, w, h)
  }
  wrapper.fill = (ruleOrPath?: CanvasFillRule | Path2D, maybeRule?: CanvasFillRule) => {
    applyFill('surface')
    if (typeof Path2D !== 'undefined' && ruleOrPath instanceof Path2D) rawCtx.fill?.(ruleOrPath, maybeRule)
    else rawCtx.fill?.(ruleOrPath as CanvasFillRule | undefined)
  }
  wrapper.stroke = (maybePath?: Path2D) => {
    applyStroke('stroke')
    if (typeof Path2D !== 'undefined' && maybePath instanceof Path2D) rawCtx.stroke?.(maybePath)
    else rawCtx.stroke?.()
  }
  wrapper.fillText = (text: string, x: number, y: number, maxWidth?: number) => {
    applyFill('text')
    if (maxWidth !== undefined) rawCtx.fillText?.(text, x, y, maxWidth)
    else rawCtx.fillText?.(text, x, y)
  }
  wrapper.strokeText = (text: string, x: number, y: number, maxWidth?: number) => {
    applyStroke('text')
    if (maxWidth !== undefined) rawCtx.strokeText?.(text, x, y, maxWidth)
    else rawCtx.strokeText?.(text, x, y)
  }
  wrapper.drawImage = ((image: CanvasImageSource, ...rest: number[]) => {
    drawLegacySvgAwareImage(rawCtx, image, rest, readProfile(), onAsyncAssetReady, options?.getScale, activeScheduler)
  }) as CanvasRenderingContext2D['drawImage']

  return wrapper
}

const TREND_PLACEHOLDER_POINTS: ReadonlyArray<[number, number]> = [
  [0, 0.64],
  [0.16, 0.50],
  [0.33, 0.57],
  [0.50, 0.36],
  [0.67, 0.44],
  [0.84, 0.29],
  [1, 0.34]
]

/**
 * 在静态编辑画布中为趋势图矩形（widget === 'trend'）补绘精密图纸边框、参考虚线网格与占位基线波形：
 * 仅在 Canvas 2D 帧后叠加绘制，绝不写回任何 Object2D.style、工程 JSON 或导出结果。
 */
export function paintTrendBlueprintPlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  profile: CanvasThemeProfile,
  options: { hasOwnBorder?: boolean; rawAccent?: string } = {}
): void {
  if (!profile.enabled || w < 24 || h < 18) return
  const isLight = profile.theme === 'light'
  const borderColor = isLight ? 'rgba(27, 46, 44, 0.24)' : 'rgba(142, 184, 174, 0.26)'
  const gridColor = isLight ? 'rgba(27, 46, 44, 0.13)' : 'rgba(142, 184, 174, 0.14)'
  const defaultAccent = isLight ? '#0F766E' : '#5EEAD4'
  const accentHex = options.rawAccent ? mapCanvasColor(options.rawAccent, profile, 'stroke') : defaultAccent
  const accentRgb = parseCssColor(accentHex) ?? (isLight ? { r: 15, g: 118, b: 110, a: 1 } : { r: 94, g: 234, b: 212, a: 1 })

  ctx.save()
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  if (!options.hasOwnBorder) {
    ctx.strokeStyle = borderColor
    ctx.lineWidth = 1
    ctx.setLineDash([])
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
  }

  const padX = Math.min(8, Math.max(4, w * 0.03))
  const padY = Math.min(8, Math.max(4, h * 0.1))
  const plotW = w - padX * 2
  const plotH = h - padY * 2
  if (plotW > 12 && plotH > 8) {
    ctx.strokeStyle = gridColor
    ctx.lineWidth = 0.85
    ctx.setLineDash([3, 4])
    ctx.beginPath()
    for (const ratio of [0.25, 0.5, 0.75]) {
      const gy = Math.round(padY + plotH * ratio) + 0.5
      ctx.moveTo(padX, gy)
      ctx.lineTo(w - padX, gy)
    }
    if (w >= 96) {
      for (const ratio of [0.25, 0.5, 0.75]) {
        const gx = Math.round(padX + plotW * ratio) + 0.5
        ctx.moveTo(gx, padY)
        ctx.lineTo(gx, h - padY)
      }
    }
    ctx.stroke()
    ctx.setLineDash([])

    const coords = TREND_PLACEHOLDER_POINTS.map(([rx, ry]) => [
      padX + plotW * rx,
      padY + plotH * ry
    ] as const)

    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, padY, 0, h - padY)
      grad.addColorStop(0, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.16 : 0.2})`)
      grad.addColorStop(1, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.01)`)
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.moveTo(coords[0][0], coords[0][1])
      for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1])
      ctx.lineTo(coords[coords.length - 1][0], h - padY)
      ctx.lineTo(coords[0][0], h - padY)
      ctx.closePath()
      ctx.fill()
    }

    ctx.strokeStyle = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.62 : 0.68})`
    ctx.lineWidth = 1.45
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(coords[0][0], coords[0][1])
    for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1])
    ctx.stroke()

    const last = coords[coords.length - 1]
    ctx.fillStyle = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.78 : 0.85})`
    ctx.beginPath()
    ctx.arc(last[0], last[1], 2.1, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export const EDITOR_THEME_DECORATOR_PRIORITY = -100
export const EDITOR_TREND_DECORATOR_PRIORITY = 20

interface SceneThemeAdapterLease {
  getProfile: () => CanvasThemeProfile
}

interface SharedSceneThemeAdapter {
  leases: SceneThemeAdapterLease[]
  themeSyncDecorator: SceneRenderDecorator
  trendPlaceholderDecorator: SceneRenderDecorator
}

const installedSceneThemeAdapters = new WeakMap<Scene, SharedSceneThemeAdapter>()
let legacyMockAdapters = 0

/**
 * 为 Scene 挂载引擎正门 ThemePaletteService + SvgRasterService + SceneRenderDecorator（0 Proxy、0 drawFrame 覆写）。
 * 支持同一 Scene 重复挂载的引用计数保护：仅在最后一个租约卸载时才关闭共享的 themePalette 与 svgRasterService。
 */
export function installSceneThemeAdapter(
  scene: Scene,
  getProfile: () => CanvasThemeProfile
): () => void {
  if (!scene?.ctx) return () => {}

  // 正门路径：真实 dxCanvas Scene 实例走 ThemePaletteService + SvgRasterService + SceneRenderDecorator
  if (typeof scene.addDecorator === 'function') {
    const lease: SceneThemeAdapterLease = { getProfile }
    let shared = installedSceneThemeAdapters.get(scene)
    if (!shared) {
      let activeProfile: CanvasThemeProfile | null = null
      const leases: SceneThemeAdapterLease[] = []
      const themeSyncDecorator: SceneRenderDecorator = {
        id: 'editor:theme-palette-sync',
        priority: EDITOR_THEME_DECORATOR_PRIORITY,
        beforeFrame(sc) {
          const current = leases[leases.length - 1]
          if (!current) return
          const profile = current.getProfile()
          activeProfile = profile
          sc.themePalette.setResolver(createThemeColorResolver(profile))
        }
      }
      const trendPlaceholderDecorator: SceneRenderDecorator = {
        id: 'editor:trend-placeholder',
        priority: EDITOR_TREND_DECORATOR_PRIORITY,
        afterNode(node, _sc, ctx) {
          if (!activeProfile?.enabled || node.tag !== 'Rect' || node.userData?.widget !== 'trend') return
          const rect = node as Rect
          const w = Number(rect.width ?? 0)
          const h = Number(rect.height ?? 0)
          if (w < 24 || h < 18) return
          const rawAccent =
            typeof rect.userData.bindings?.[0]?.activeColor === 'string'
              ? rect.userData.bindings[0].activeColor
              : undefined
          paintTrendBlueprintPlaceholder(ctx, w, h, activeProfile, {
            hasOwnBorder: Boolean(rect.style?.strokeStyle),
            rawAccent
          })
        },
        afterFrame() {
          activeProfile = null
        }
      }
      shared = { leases, themeSyncDecorator, trendPlaceholderDecorator }
      installedSceneThemeAdapters.set(scene, shared)
      scene.svgRasterService.setActive(true)
      scene.addDecorator(themeSyncDecorator)
      scene.addDecorator(trendPlaceholderDecorator)
    } else {
      scene.svgRasterService.setActive(true)
    }

    shared.leases.push(lease)
    let detached = false

    return () => {
      if (detached) return
      detached = true
      const currentShared = installedSceneThemeAdapters.get(scene)
      if (!currentShared) return
      const idx = currentShared.leases.indexOf(lease)
      if (idx !== -1) currentShared.leases.splice(idx, 1)
      if (currentShared.leases.length > 0) return
      installedSceneThemeAdapters.delete(scene)
      scene.removeDecorator(currentShared.trendPlaceholderDecorator)
      scene.removeDecorator(currentShared.themeSyncDecorator)
      scene.themePalette.setResolver(null)
      scene.svgRasterService.setActive(false)
    }
  }

  // 向后兼容路径：仅服务既有冻结单测（mobilePerfV2T1.test.mjs）中未继承 Scene 的 plain-object mock 桩（0 Proxy、0 drawFrame 覆写），真实 Scene 不会进入此分支；待冻结单测允许调整时可一并移除。
  legacyMockAdapters++
  const rawCtx = scene.ctx
  const onReady = () => scene.render()
  const scheduler = createSvgRasterScheduler(onReady, SVG_RASTER_IDLE_MS)
  const readScale = () => ({
    dpr: Number(scene.dpr) || 1,
    zoom: Number(scene.camera?.zoom) || 1
  })
  let cachedFrameProfile: CanvasThemeProfile | null = null
  let lastPose = ''
  let resetQueued = false

  const resetFrame = () => {
    cachedFrameProfile = null
    resetQueued = false
  }

  const ensureMockFrameProfile = () => {
    const dpr = Number(scene.dpr) || 1
    const zoom = Number(scene.camera?.zoom) || 1
    const camX = Number(scene.camera?.position?.x) || 0
    const camY = Number(scene.camera?.position?.y) || 0
    const pose = `${dpr}|${zoom}|${camX}|${camY}`
    if (!cachedFrameProfile || pose !== lastPose) {
      lastPose = pose
      scheduler.notifyFrameStart(dpr, zoom, camX, camY)
      cachedFrameProfile = getProfile()
      if (!resetQueued) {
        resetQueued = true
        queueMicrotask(resetFrame)
      }
    }
    return cachedFrameProfile
  }

  const compatCtx = createThemedCanvasContext(rawCtx, getProfile, onReady, {
    getScale: readScale,
    scheduler,
    onFrameStart: ensureMockFrameProfile,
    onFillStyleSet: () => {
      cachedFrameProfile = null
      ensureMockFrameProfile()
    }
  })
  scene.ctx = compatCtx
  let detached = false

  return () => {
    if (detached) return
    detached = true
    cachedFrameProfile = null
    scheduler.dispose()
    scene.ctx = rawCtx
    legacyMockAdapters = Math.max(0, legacyMockAdapters - 1)
    if (legacyMockAdapters === 0) clearSvgRasterCache()
  }
}
