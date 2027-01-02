export interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

export const SONG_LIGHT_CANVAS_BG = '#F3EFE6'
export const SONG_DARK_CANVAS_BG = '#0E1716'
export const SONG_LIGHT_GRID_MINOR = 'rgba(27, 46, 44, 0.16)'
export const SONG_LIGHT_GRID_MAJOR = 'rgba(27, 46, 44, 0.10)'
export const SONG_DARK_GRID_MINOR = 'rgba(142, 184, 174, 0.14)'
export const SONG_DARK_GRID_MAJOR = 'rgba(142, 184, 174, 0.08)'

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

export function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)))
}

export function clampAlpha(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.max(0, Math.min(1, n))
}

export function hslUnitToRgb(hDeg: number, sUnit: number, lUnit: number): [number, number, number] {
  const s = Math.max(0, Math.min(1, sUnit))
  const l = Math.max(0, Math.min(1, lUnit))
  if (s <= 1e-6) {
    const v = clampByte(l * 255)
    return [v, v, v]
  }
  const h = (((hDeg % 360) + 360) % 360) / 360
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

export function rgbToHslUnit(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0)
  else if (max === gn) h = (bn - rn) / d + 2
  else h = (rn - gn) / d + 4
  return [h * 60, s, l]
}

export function rgbHue(r: number, g: number, b: number): number {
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
    const a =
      parts[3] !== undefined
        ? parts[3].endsWith('%')
          ? parseFloat(parts[3]) / 100
          : parseFloat(parts[3])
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
    const a =
      parts[3] !== undefined
        ? parts[3].endsWith('%')
          ? parseFloat(parts[3]) / 100
          : parseFloat(parts[3])
        : 1
    if ([h, s, l, a].some(v => !Number.isFinite(v))) return null
    const [r, g, b] = hslUnitToRgb(h, s / 100, l / 100)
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

/** 将可能带透明度的 CSS 颜色按指定底色合成为不透明 #RRGGBB */
export function toOpaqueColorHex(color: string, backdrop = SONG_LIGHT_CANVAS_BG): string {
  const fg = parseCssColor(color)
  if (!fg) return '#808080'
  const bg =
    fg.a < 1
      ? parseCssColor(backdrop) ?? { r: 243, g: 239, b: 230, a: 1 }
      : { r: 0, g: 0, b: 0, a: 1 }
  const mix = (fc: number, bc: number) => clampByte(fc * fg.a + bc * (1 - fg.a))
  const hex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  return `#${hex(mix(fg.r, bg.r))}${hex(mix(fg.g, bg.g))}${hex(mix(fg.b, bg.b))}`
}

export function formatAlphaHex(hex: string, alpha: number): string {
  if (alpha >= 0.999) return hex
  const parsed = parseCssColor(hex)
  if (!parsed) return hex
  const rounded = Number(alpha.toFixed(3))
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${rounded})`
}
