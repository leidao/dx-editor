import type { Scene } from '@/dxCanvas'
import { getWorkbenchTheme, type WorkbenchTheme } from './theme'

export const CANVAS_FOLLOW_THEME_KEY = 'dx-canvas-follow-theme'

export const SONG_LIGHT_CANVAS_BG = '#F3EFE6'
export const SONG_DARK_CANVAS_BG = '#0E1716'
export const SONG_LIGHT_GRID_MINOR = 'rgba(27, 46, 44, 0.16)'
export const SONG_LIGHT_GRID_MAJOR = 'rgba(27, 46, 44, 0.10)'
export const SONG_DARK_GRID_MINOR = 'rgba(142, 184, 174, 0.14)'
export const SONG_DARK_GRID_MAJOR = 'rgba(142, 184, 174, 0.08)'

export type CanvasColorRole =
  | 'text'
  | 'stroke'
  | 'ink'
  | 'svgStroke'
  | 'surface'
  | 'barFill'
  | 'border'
  | 'shadow'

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
type ContextColorMapper = (color: string, role?: CanvasColorRole) => string
type ThemedContextCarrier = CanvasRenderingContext2D & {
  __dxMapColor?: ContextColorMapper
}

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

function decodeSvgDataUri(src: string): string | null {
  if (!src.startsWith('data:image/svg+xml')) return null
  const comma = src.indexOf(',')
  if (comma < 0) return null
  const meta = src.slice(0, comma).toLowerCase()
  const payload = src.slice(comma + 1)
  try {
    if (meta.includes(';base64')) {
      if (typeof atob === 'function') {
        const binary = atob(payload)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return new TextDecoder().decode(bytes)
      }
      return null
    }
    return decodeURIComponent(payload)
  } catch {
    return payload
  }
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

interface SvgCacheEntry {
  uri: string
  image: HTMLImageElement | null
}

const themedSvgCache = new Map<string, SvgCacheEntry>()
const MAX_SVG_CACHE = 512

export const MAX_SVG_RASTER_CACHE = 64
export const RUNTIME_SVG_RASTER_CACHE_LIMIT = 96
export const MAX_SVG_RASTER_PIXELS = 36_000_000
export const MAX_SVG_RASTER_SIDE = 2048
export const SVG_RASTER_IDLE_MS = 120
export const SVG_HIDPI_SCALE_THRESHOLD = 1.25

const svgRasterCache = new Map<string, HTMLCanvasElement>()

/** 计算高清 SVG 光栅化 2 的幂次分档（1 / 2 / 4 / 8） */
export function computeSvgRasterBucket(dpr: number, zoom: number): number {
  const product = Math.max(1, (Number(dpr) || 1) * (Number(zoom) || 1))
  return Math.min(8, Math.pow(2, Math.ceil(Math.log2(product))))
}

/** 计算给定绘制尺寸在当前 DPR × Zoom 下的离屏高清物理像素宽高（单边封顶 2048px） */
export function computeSvgRasterDimensions(
  dw: number,
  dh: number,
  dpr: number,
  zoom: number
): { bucket: number; pw: number; ph: number } | null {
  const aw = Math.abs(Number(dw))
  const ah = Math.abs(Number(dh))
  if (!Number.isFinite(aw) || !Number.isFinite(ah) || aw < 1 || ah < 1) return null
  const bucket = computeSvgRasterBucket(dpr, zoom)
  const scale = Math.min(bucket, MAX_SVG_RASTER_SIDE / Math.max(aw, ah))
  return {
    bucket,
    pw: Math.max(1, Math.round(aw * scale)),
    ph: Math.max(1, Math.round(ah * scale))
  }
}

/** 为 SVG Data URI 注入目标光栅化物理宽高（保留或补齐 viewBox），确保 Chromium / WebKit 原生矢量超清解码 */
export function rewriteSvgUriForRasterSize(svgUri: string, pw: number, ph: number): string {
  if (typeof svgUri !== 'string' || !svgUri.startsWith('data:image/svg+xml')) return svgUri
  const decoded = decodeSvgDataUri(svgUri)
  if (!decoded) return svgUri
  let matched = false
  const updated = decoded.replace(/<svg\b([^>]*)>/i, (full, rawAttrs: string) => {
    matched = true
    let attrs = rawAttrs
    const hasViewBox = /\bviewBox\s*=/i.test(attrs)
    if (!hasViewBox) {
      const wMatch = attrs.match(/\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
      const hMatch = attrs.match(/\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
      const origW = wMatch ? Number(wMatch[1]) : 0
      const origH = hMatch ? Number(hMatch[1]) : 0
      if (!(origW > 0 && origH > 0)) return full
      attrs += ` viewBox="0 0 ${origW} ${origH}"`
    }
    attrs = attrs
      .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    return `<svg${attrs} width="${pw}" height="${ph}">`
  })
  if (!matched || updated === decoded) return svgUri
  return 'data:image/svg+xml,' + encodeURIComponent(updated)
}

function releaseRasterCanvas(canvas: HTMLCanvasElement | undefined): void {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

function canvasPixelArea(canvas: HTMLCanvasElement | undefined): number {
  if (!canvas) return 0
  const w = Number(canvas.width) || 0
  const h = Number(canvas.height) || 0
  return w > 0 && h > 0 ? w * h : 0
}

export function getSvgRasterCachePixels(): number {
  let total = 0
  for (const canvas of svgRasterCache.values()) {
    total += canvasPixelArea(canvas)
  }
  return total
}

export function putSvgRasterCache(
  cacheKey: string,
  canvas: HTMLCanvasElement,
  maxEntries = MAX_SVG_RASTER_CACHE,
  maxPixels = MAX_SVG_RASTER_PIXELS
): void {
  const safeMaxEntries = Math.max(1, Math.trunc(Number(maxEntries) || MAX_SVG_RASTER_CACHE))
  const safeMaxPixels = Math.max(1, Math.trunc(Number(maxPixels) || MAX_SVG_RASTER_PIXELS))
  const existing = svgRasterCache.get(cacheKey)
  if (existing) {
    if (existing !== canvas) releaseRasterCanvas(existing)
    svgRasterCache.delete(cacheKey)
  }
  const incomingPixels = canvasPixelArea(canvas)
  while (
    svgRasterCache.size >= safeMaxEntries ||
    (svgRasterCache.size > 0 && getSvgRasterCachePixels() + incomingPixels > safeMaxPixels)
  ) {
    const oldestKey = svgRasterCache.keys().next().value
    if (oldestKey === undefined) break
    const oldest = svgRasterCache.get(oldestKey)
    svgRasterCache.delete(oldestKey)
    releaseRasterCanvas(oldest)
  }
  svgRasterCache.set(cacheKey, canvas)
}

export function getSvgRasterCacheEntry(cacheKey: string): HTMLCanvasElement | undefined {
  const entry = svgRasterCache.get(cacheKey)
  if (!entry) return undefined
  if (!(entry.width > 0 && entry.height > 0)) {
    svgRasterCache.delete(cacheKey)
    return undefined
  }
  svgRasterCache.delete(cacheKey)
  svgRasterCache.set(cacheKey, entry)
  return entry
}

function findFallbackRasterCanvas(prefix: string, targetPw?: number): HTMLCanvasElement | undefined {
  let best: HTMLCanvasElement | undefined
  let bestDist = Infinity
  for (const [key, canvas] of svgRasterCache) {
    if (!key.startsWith(prefix) || !(canvas.width > 0 && canvas.height > 0)) continue
    if (targetPw === undefined || !(targetPw > 0)) {
      best = canvas
      continue
    }
    const dist = Math.abs(canvas.width - targetPw)
    if (dist <= bestDist) {
      bestDist = dist
      best = canvas
    }
  }
  return best
}

export function clearSvgRasterCache(): void {
  for (const canvas of svgRasterCache.values()) {
    releaseRasterCanvas(canvas)
  }
  svgRasterCache.clear()
}

export function getSvgRasterCacheSize(): number {
  return svgRasterCache.size
}

interface PendingSvgRasterJob {
  cacheKey: string
  svgUri: string
  fallbackSource: CanvasImageSource
  pw: number
  ph: number
}

export interface SvgRasterScheduler {
  notifyFrameStart(dpr: number, zoom: number, camX: number, camY: number): void
  schedule(job: PendingSvgRasterJob): void
  dispose(): void
}

export function createSvgRasterScheduler(
  onAsyncAssetReady?: () => void,
  idleDelayMs = SVG_RASTER_IDLE_MS
): SvgRasterScheduler {
  const pendingJobs = new Map<string, PendingSvgRasterJob>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  let lastDpr = NaN
  let lastZoom = NaN
  let lastCamX = NaN
  let lastCamY = NaN

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const rasterizeOne = (job: PendingSvgRasterJob) => {
    if (disposed || getSvgRasterCacheEntry(job.cacheKey)) return
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
    const canvas = document.createElement('canvas')
    if (!canvas || typeof canvas.getContext !== 'function') return
    const bctx = canvas.getContext('2d')
    if (!bctx || typeof bctx.drawImage !== 'function') return

    const commit = (imgSource: CanvasImageSource) => {
      if (disposed) {
        releaseRasterCanvas(canvas)
        return
      }
      canvas.width = job.pw
      canvas.height = job.ph
      bctx.clearRect?.(0, 0, job.pw, job.ph)
      bctx.drawImage(imgSource, 0, 0, job.pw, job.ph)
      putSvgRasterCache(
        job.cacheKey,
        canvas,
        RUNTIME_SVG_RASTER_CACHE_LIMIT,
        MAX_SVG_RASTER_PIXELS
      )
      onAsyncAssetReady?.()
    }

    if (typeof Image === 'function') {
      const sizedUri = rewriteSvgUriForRasterSize(job.svgUri, job.pw, job.ph)
      const hiImg = new Image()
      let settled = false
      hiImg.onload = () => {
        if (settled) return
        settled = true
        commit(hiImg)
      }
      hiImg.onerror = () => {
        settled = true
      }
      hiImg.src = sizedUri
      if (!settled && hiImg.complete && hiImg.naturalWidth > 0) {
        settled = true
        commit(hiImg)
      }
      return
    }

    commit(job.fallbackSource)
  }

  const flushJobs = () => {
    timer = null
    if (disposed || pendingJobs.size === 0) return
    const jobs = Array.from(pendingJobs.values())
    pendingJobs.clear()
    for (const job of jobs) {
      rasterizeOne(job)
    }
  }

  return {
    notifyFrameStart(dpr: number, zoom: number, camX: number, camY: number) {
      if (disposed) return
      const cameraChanged =
        dpr !== lastDpr || zoom !== lastZoom || camX !== lastCamX || camY !== lastCamY
      lastDpr = dpr
      lastZoom = zoom
      lastCamX = camX
      lastCamY = camY
      if (cameraChanged) {
        pendingJobs.clear()
        clearTimer()
      }
    },
    schedule(job: PendingSvgRasterJob) {
      if (disposed) return
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
      pendingJobs.set(job.cacheKey, job)
      if (timer === null) {
        timer = setTimeout(flushJobs, Math.max(0, idleDelayMs))
      }
    },
    dispose() {
      disposed = true
      clearTimer()
      pendingJobs.clear()
    }
  }
}

export interface ThemedCanvasContextOptions {
  getScale?: () => { dpr: number; zoom: number }
  scheduler?: SvgRasterScheduler
  idleDelayMs?: number
}

function drawSvgAwareImage(
  rawCtx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rest: number[],
  profile: CanvasThemeProfile,
  onAsyncAssetReady: (() => void) | undefined,
  getScale: (() => { dpr: number; zoom: number }) | undefined,
  scheduler: SvgRasterScheduler | undefined
): void {
  if (typeof rawCtx.drawImage !== 'function') return
  const resolvedBase = profile.enabled
    ? resolveThemedImageSource(image, profile, onAsyncAssetReady)
    : image

  // 严格参数边界：仅当 drawImage 为 5 参数无 view 裁剪调用（dx, dy, dw, dh）且源为 data:image/svg+xml 时才走高清离屏缓存
  if (
    rest.length !== 4 ||
    typeof image !== 'object' ||
    image === null ||
    !('src' in image)
  ) {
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
    scheduler.schedule({
      cacheKey,
      svgUri,
      fallbackSource: resolvedBase,
      pw: dims.pw,
      ph: dims.ph
    })
  }

  const fallbackCanvas = findFallbackRasterCanvas(prefix, dims.pw)
  rawCtx.drawImage(fallbackCanvas ?? resolvedBase, dx, dy, dw, dh)
}

function resolveThemedImageSource(
  source: CanvasImageSource,
  profile: CanvasThemeProfile,
  onReady?: () => void
): CanvasImageSource {
  if (!profile.enabled || typeof source !== 'object' || source === null || !('src' in source)) {
    return source
  }
  const rawSrc = (source as { src?: unknown }).src
  if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) {
    return source
  }
  const key = `${profile.cacheKey}|${rawSrc}`
  let entry = themedSvgCache.get(key)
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
    if (themedSvgCache.size >= MAX_SVG_CACHE) themedSvgCache.clear()
    themedSvgCache.set(key, entry)
  }
  if (!entry.image) return source
  if (entry.image.complete && entry.image.naturalWidth > 0) return entry.image
  return source
}

export function getContextColorMapper(ctx: CanvasRenderingContext2D): ContextColorMapper | undefined {
  return (ctx as ThemedContextCarrier).__dxMapColor
}

interface PaintState {
  fill: string | CanvasGradient | CanvasPattern
  stroke: string | CanvasGradient | CanvasPattern
  shadow: string
  lineWidth: number
}

/**
 * 为 CanvasRenderingContext2D 创建零侵入主题渲染代理：
 * 仅在视图实际落笔（fillText/fillRect/fill/strokeRect/stroke/drawImage/渐变色标）时按语义角色做颜色与 SVG 映射，
 * 绝不回写任何 Object2D.style、Project 数据或导出管线。
 */
export function createThemedCanvasContext(
  rawCtx: CanvasRenderingContext2D,
  getProfile: () => CanvasThemeProfile,
  onAsyncAssetReady?: () => void,
  options?: ThemedCanvasContextOptions
): CanvasRenderingContext2D {
  const ownedScheduler =
    !options?.scheduler && options?.getScale
      ? createSvgRasterScheduler(onAsyncAssetReady, options.idleDelayMs ?? SVG_RASTER_IDLE_MS)
      : undefined
  const activeScheduler = options?.scheduler ?? ownedScheduler
  let state: PaintState = {
    fill: rawCtx.fillStyle ?? '#000000',
    stroke: rawCtx.strokeStyle ?? '#000000',
    shadow: rawCtx.shadowColor ?? 'rgba(0, 0, 0, 0)',
    lineWidth: rawCtx.lineWidth ?? 1
  }
  const stack: PaintState[] = []
  let pathKind: 'none' | 'arc' | 'shape' | 'closedBox' = 'none'
  let hasNonArcSegment = false

  const applyFillForRole = (role: CanvasColorRole) => {
    if (typeof state.fill === 'string') {
      const profile = getProfile()
      rawCtx.fillStyle = profile.enabled ? mapCanvasColor(state.fill, profile, role) : state.fill
    }
  }

  const applyStrokeForRole = (role: CanvasColorRole) => {
    if (typeof state.stroke === 'string') {
      const profile = getProfile()
      rawCtx.strokeStyle = profile.enabled ? mapCanvasColor(state.stroke, profile, role) : state.stroke
    }
  }

  const wrapGradient = (grad: CanvasGradient): CanvasGradient => {
    const rawAddStop = grad.addColorStop.bind(grad)
    grad.addColorStop = (offset: number, color: string) => {
      const profile = getProfile()
      rawAddStop(offset, profile.enabled ? mapCanvasColor(color, profile, 'ink') : color)
    }
    return grad
  }

  const mapColorFn: ContextColorMapper = (color, role = 'ink') => mapCanvasColor(color, getProfile(), role)

  const overrides: Record<string, unknown> = {
    __dxMapColor: mapColorFn,
    save() {
      stack.push({ ...state })
      rawCtx.save()
    },
    restore() {
      const prev = stack.pop()
      if (prev) state = prev
      rawCtx.restore()
    },
    beginPath() {
      pathKind = 'none'
      hasNonArcSegment = false
      rawCtx.beginPath()
    },
    moveTo(x: number, y: number) {
      rawCtx.moveTo(x, y)
    },
    lineTo(x: number, y: number) {
      hasNonArcSegment = true
      if (pathKind !== 'closedBox') pathKind = 'shape'
      rawCtx.lineTo(x, y)
    },
    arcTo(x1: number, y1: number, x2: number, y2: number, radius: number) {
      hasNonArcSegment = true
      pathKind = 'closedBox'
      rawCtx.arcTo(x1, y1, x2, y2, radius)
    },
    rect(x: number, y: number, w: number, h: number) {
      hasNonArcSegment = true
      pathKind = 'shape'
      rawCtx.rect(x, y, w, h)
    },
    roundRect(x: number, y: number, w: number, h: number, radii?: number | DOMPointInit | (number | DOMPointInit)[]) {
      hasNonArcSegment = true
      pathKind = 'closedBox'
      rawCtx.roundRect(x, y, w, h, radii)
    },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, start: number, end: number, ccw?: boolean) {
      hasNonArcSegment = true
      pathKind = 'shape'
      rawCtx.ellipse(x, y, rx, ry, rot, start, end, ccw)
    },
    arc(x: number, y: number, r: number, start: number, end: number, ccw?: boolean) {
      if (!hasNonArcSegment) pathKind = 'arc'
      rawCtx.arc(x, y, r, start, end, ccw)
    },
    closePath() {
      rawCtx.closePath()
    },
    fillRect(x: number, y: number, w: number, h: number) {
      const aw = Math.abs(w)
      const ah = Math.abs(h)
      const minSide = Math.min(aw, ah)
      const maxSide = Math.max(aw, ah)
      const role: CanvasColorRole =
        aw <= 4 && ah <= 4
          ? 'ink'
          : minSide <= 22 && maxSide >= 36
            ? 'barFill'
            : aw > 22 && ah > 22
              ? 'surface'
              : 'ink'
      applyFillForRole(role)
      rawCtx.fillRect(x, y, w, h)
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      const role: CanvasColorRole = Math.abs(w) > 22 && Math.abs(h) > 22 && state.lineWidth <= 3 ? 'border' : 'stroke'
      applyStrokeForRole(role)
      rawCtx.strokeRect(x, y, w, h)
    },
    fill(fillRuleOrPath?: CanvasFillRule | Path2D, maybeRule?: CanvasFillRule) {
      const role: CanvasColorRole = pathKind === 'arc' ? 'ink' : 'surface'
      applyFillForRole(role)
      if (typeof Path2D !== 'undefined' && fillRuleOrPath instanceof Path2D) {
        rawCtx.fill(fillRuleOrPath, maybeRule)
      } else {
        rawCtx.fill(fillRuleOrPath as CanvasFillRule | undefined)
      }
    },
    stroke(maybePath?: Path2D) {
      const role: CanvasColorRole = pathKind === 'closedBox' && state.lineWidth <= 2.6 ? 'border' : 'stroke'
      applyStrokeForRole(role)
      if (typeof Path2D !== 'undefined' && maybePath instanceof Path2D) {
        rawCtx.stroke(maybePath)
      } else {
        rawCtx.stroke()
      }
    },
    fillText(text: string, x: number, y: number, maxWidth?: number) {
      applyFillForRole('text')
      if (maxWidth !== undefined) rawCtx.fillText(text, x, y, maxWidth)
      else rawCtx.fillText(text, x, y)
    },
    strokeText(text: string, x: number, y: number, maxWidth?: number) {
      applyStrokeForRole('text')
      if (maxWidth !== undefined) rawCtx.strokeText(text, x, y, maxWidth)
      else rawCtx.strokeText(text, x, y)
    },
    createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
      return wrapGradient(rawCtx.createLinearGradient(x0, y0, x1, y1))
    },
    createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
      return wrapGradient(rawCtx.createRadialGradient(x0, y0, r0, x1, y1, r1))
    },
    drawImage(image: CanvasImageSource, ...rest: number[]) {
      drawSvgAwareImage(
        rawCtx,
        image,
        rest,
        getProfile(),
        onAsyncAssetReady,
        options?.getScale,
        activeScheduler
      )
    }
  }

  const boundMethods = new Map<PropertyKey, unknown>()

  return new Proxy(rawCtx, {
    get(target, prop) {
      if (prop in overrides) return overrides[prop as string]
      if (prop === 'fillStyle') return state.fill
      if (prop === 'strokeStyle') return state.stroke
      if (prop === 'shadowColor') return state.shadow
      if (prop === 'lineWidth') return state.lineWidth
      const val = Reflect.get(target, prop, target)
      if (typeof val === 'function') {
        let bound = boundMethods.get(prop)
        if (!bound) {
          bound = val.bind(target)
          boundMethods.set(prop, bound)
        }
        return bound
      }
      return val
    },
    set(target, prop, value) {
      if (prop === 'fillStyle') {
        state.fill = value
        if (typeof value !== 'string') target.fillStyle = value
        return true
      }
      if (prop === 'strokeStyle') {
        state.stroke = value
        if (typeof value !== 'string') target.strokeStyle = value
        return true
      }
      if (prop === 'shadowColor') {
        state.shadow = value
        if (typeof value === 'string') {
          const profile = getProfile()
          target.shadowColor = profile.enabled ? mapCanvasColor(value, profile, 'shadow') : value
        }
        return true
      }
      if (prop === 'lineWidth') {
        state.lineWidth = Number(value) || 1
        target.lineWidth = value
        return true
      }
      ;(target as unknown as Record<PropertyKey, unknown>)[prop] = value
      return true
    }
  })
}

type TrendNodeLike = {
  tag?: string
  visible?: boolean
  enableCamera?: boolean
  parent?: TrendNodeLike
  children?: TrendNodeLike[]
  width?: number
  height?: number
  style?: { strokeStyle?: unknown }
  userData?: {
    widget?: unknown
    bindings?: Array<{ activeColor?: unknown }>
  }
  transform?: (ctx: CanvasRenderingContext2D) => void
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

function hasVisibleTrendNode(root: TrendNodeLike): boolean {
  const children = root.children
  if (!Array.isArray(children) || children.length === 0) return false
  for (const child of children) {
    if (child.visible === false) continue
    if (child.tag === 'Rect' && child.userData?.widget === 'trend') return true
    if (hasVisibleTrendNode(child)) return true
  }
  return false
}

function paintSceneTrendPlaceholders(
  scene: Scene,
  rawCtx: CanvasRenderingContext2D,
  profile: CanvasThemeProfile
): void {
  if (!profile.enabled) return
  const rootNode = scene as unknown as TrendNodeLike
  if (!hasVisibleTrendNode(rootNode)) return
  const chainStack: TrendNodeLike[] = []
  const visit = (node: TrendNodeLike) => {
    if (node.visible === false) return
    chainStack.push(node)
    if (node.tag === 'Rect' && node.userData?.widget === 'trend') {
      const w = Number(node.width ?? 0)
      const h = Number(node.height ?? 0)
      if (w >= 24 && h >= 18) {
        rawCtx.save()
        rawCtx.scale(scene.dpr, scene.dpr)
        if (chainStack[0]?.enableCamera !== false) {
          scene.camera.transformInvert(rawCtx)
        }
        for (const ancestor of chainStack) {
          ancestor.transform?.(rawCtx)
        }
        const rawAccent = typeof node.userData.bindings?.[0]?.activeColor === 'string'
          ? node.userData.bindings[0].activeColor
          : undefined
        paintTrendBlueprintPlaceholder(rawCtx, w, h, profile, {
          hasOwnBorder: Boolean(node.style?.strokeStyle),
          rawAccent
        })
        rawCtx.restore()
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child)
    }
    chainStack.pop()
  }
  if (Array.isArray(rootNode.children)) {
    for (const child of rootNode.children) visit(child)
  }
}

export function createHiDpiPassthroughContext(
  rawCtx: CanvasRenderingContext2D,
  getProfile: () => CanvasThemeProfile,
  onAsyncAssetReady: () => void,
  getScale: () => { dpr: number; zoom: number },
  scheduler: SvgRasterScheduler
): CanvasRenderingContext2D {
  const boundMethods = new Map<PropertyKey, unknown>()
  const drawImageOverride = (image: CanvasImageSource, ...rest: number[]) => {
    drawSvgAwareImage(rawCtx, image, rest, getProfile(), onAsyncAssetReady, getScale, scheduler)
  }
  return new Proxy(rawCtx, {
    get(target, prop) {
      if (prop === 'drawImage') return drawImageOverride
      const val = Reflect.get(target, prop, target)
      if (typeof val === 'function') {
        let bound = boundMethods.get(prop)
        if (!bound) {
          bound = val.bind(target)
          boundMethods.set(prop, bound)
        }
        return bound
      }
      return val
    },
    set(target, prop, value) {
      ;(target as unknown as Record<PropertyKey, unknown>)[prop] = value
      return true
    }
  })
}

let activeThemeAdapters = 0

/**
 * 在不改动 dxCanvas/Scene 源码的前提下，为指定 Scene 挂载非破坏性主题绘制代理与高清 SVG 分档缓存。
 */
export function installSceneThemeAdapter(
  scene: Scene,
  getProfile: () => CanvasThemeProfile
): () => void {
  if (!scene?.ctx) return () => {}
  activeThemeAdapters++
  const rawCtx = scene.ctx
  let frameProfile: CanvasThemeProfile | null = null
  const readFrameProfile = () => frameProfile ?? getProfile()
  const readScale = () => ({
    dpr: Number(scene.dpr) || 1,
    zoom: Number(scene.camera?.zoom) || 1
  })
  const onReady = () => scene.render()
  const scheduler = createSvgRasterScheduler(onReady, SVG_RASTER_IDLE_MS)
  const themedCtx = createThemedCanvasContext(rawCtx, readFrameProfile, onReady, {
    getScale: readScale,
    scheduler
  })
  const passthroughHiDpiCtx = createHiDpiPassthroughContext(
    rawCtx,
    readFrameProfile,
    onReady,
    readScale,
    scheduler
  )
  const rawDrawFrame = scene.drawFrame.bind(scene)
  let detached = false

  scene.drawFrame = () => {
    const profile = getProfile()
    frameProfile = profile
    const dpr = Number(scene.dpr) || 1
    const zoom = Number(scene.camera?.zoom) || 1
    const camX = Number(scene.camera?.position?.x) || 0
    const camY = Number(scene.camera?.position?.y) || 0
    scheduler.notifyFrameStart(dpr, zoom, camX, camY)

    try {
      if (!profile.enabled) {
        scene.ctx = passthroughHiDpiCtx
        try {
          rawDrawFrame()
        } finally {
          scene.ctx = rawCtx
        }
        return
      }
      scene.ctx = themedCtx
      try {
        rawDrawFrame()
      } finally {
        scene.ctx = rawCtx
      }
      paintSceneTrendPlaceholders(scene, rawCtx, profile)
    } finally {
      frameProfile = null
    }
  }

  return () => {
    if (detached) return
    detached = true
    scheduler.dispose()
    scene.ctx = rawCtx
    scene.drawFrame = rawDrawFrame
    activeThemeAdapters = Math.max(0, activeThemeAdapters - 1)
    if (activeThemeAdapters === 0) {
      clearSvgRasterCache()
    }
  }
}
