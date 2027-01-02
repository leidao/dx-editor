import {
  contrastRatio,
  formatAlphaHex,
  isDarkCanvasBackground,
  parseCssColor,
  relativeLuminance,
  rgbHue,
  SONG_DARK_CANVAS_BG,
  SONG_DARK_GRID_MAJOR,
  SONG_DARK_GRID_MINOR,
  SONG_LIGHT_CANVAS_BG,
  SONG_LIGHT_GRID_MAJOR,
  SONG_LIGHT_GRID_MINOR
} from '#core/theme/colorMath'

export type WorkbenchTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'dx-editor-theme'
export const CANVAS_FOLLOW_THEME_KEY = 'dx-canvas-follow-theme'

export type CanvasColorRole =
  | 'ink'
  | 'surface'
  | 'border'
  | 'barFill'
  | 'shadow'
  | 'text'
  | 'stroke'
  | 'svgStroke'
  | 'accent'

export interface CanvasThemeProfile {
  enabled: boolean
  theme: WorkbenchTheme
  sourceIsDark: boolean
  canvasBg: string
  gridMinor: string
  gridMajor?: string
  cacheKey: string
}

export function resolveCanvasThemeProfilePure(
  rawBackground: string | undefined,
  theme: WorkbenchTheme,
  followTheme: boolean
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

function mapChromaticToSongPaper(hue: number, alpha: number): string {
  if (hue < 16 || hue >= 332) return formatAlphaHex('#C9362B', alpha)
  if (hue < 33) return formatAlphaHex('#BA4312', alpha)
  if (hue < 72) return formatAlphaHex('#AD4E07', alpha)
  if (hue < 148) return formatAlphaHex('#147A38', alpha)
  if (hue < 186) return formatAlphaHex('#0F766E', alpha)
  if (hue < 218) return formatAlphaHex('#0E6E9E', alpha)
  if (hue < 252) return formatAlphaHex('#1D56B8', alpha)
  return formatAlphaHex('#7C3AED', alpha)
}

function mapChromaticToSongDark(hue: number, alpha: number): string {
  if (hue < 18 || hue >= 335) return formatAlphaHex('#F4776A', alpha)
  if (hue < 36) return formatAlphaHex('#F59E56', alpha)
  if (hue < 70) return formatAlphaHex('#F6BD60', alpha)
  if (hue < 152) return formatAlphaHex('#4ADE80', alpha)
  if (hue < 192) return formatAlphaHex('#5EEAD4', alpha)
  if (hue < 208) return formatAlphaHex('#58CEFA', alpha)
  if (hue < 252) return formatAlphaHex('#68A8F8', alpha)
  return formatAlphaHex('#C4B5FD', alpha)
}

const colorMapCache = new Map<string, string>()
const MAX_COLOR_CACHE = 2048

export function mapCanvasColor(
  input: string,
  profile: CanvasThemeProfile,
  role: CanvasColorRole = 'ink'
): string {
  if (!profile.enabled || typeof input !== 'string') return input
  const trimmed = input.trim()
  if (
    !trimmed ||
    trimmed === 'none' ||
    trimmed === 'transparent' ||
    trimmed === 'currentColor' ||
    trimmed.startsWith('url(')
  ) {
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
        mapped =
          lightness > 0.7
            ? `rgba(255, 255, 255, ${Number(Math.min(1, parsed.a * 1.35).toFixed(3))})`
            : `rgba(27, 46, 44, ${Number((parsed.a * 0.28).toFixed(3))})`
      } else if (role === 'surface' && chroma <= 0.3 && lightness < 0.42) {
        const cardHex = lum < 0.016 ? '#EFEAE0' : lum < 0.09 ? '#FBF9F4' : '#E3DDD0'
        mapped = formatAlphaHex(cardHex, parsed.a)
      } else if (role === 'surface' && chroma <= 0.08 && lightness >= 0.96) {
        mapped = formatAlphaHex('#FBF9F4', parsed.a)
      } else if (role === 'barFill' && chroma <= 0.3 && lightness < 0.62) {
        mapped = formatAlphaHex('#DCD6C8', parsed.a)
      } else if (role === 'barFill' && chroma <= 0.24 && lightness >= 0.8) {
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
      } else if (
        contrastRatio(parsed, '#FBF9F4') < 4.6 ||
        contrastRatio(parsed, SONG_LIGHT_CANVAS_BG) < 4.5
      ) {
        mapped = mapChromaticToSongPaper(hue, parsed.a)
      }
    } else {
      if (role === 'surface' && chroma <= 0.06 && lightness >= 0.96 && parsed.a >= 0.9) {
        mapped = formatAlphaHex('#FBF9F4', parsed.a)
      } else if (role === 'svgStroke' && chroma <= 0.08 && lightness >= 0.94) {
        mapped = formatAlphaHex('#162423', parsed.a)
      }
    }
  } else if (profile.sourceIsDark) {
    if (role === 'surface' && parsed.a >= 0.55 && chroma <= 0.3 && lightness < 0.42) {
      const darkCard = lum < 0.016 ? '#111D1C' : lum < 0.022 ? '#152423' : '#1A2D2B'
      mapped = formatAlphaHex(darkCard, parsed.a)
    } else if (role === 'surface' && chroma <= 0.18 && lightness >= 0.84) {
      mapped = formatAlphaHex('#182927', parsed.a)
    } else if (role === 'barFill' && chroma <= 0.3 && lightness < 0.6) {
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
    if (role === 'surface' && parsed.a < 0.5) {
      mapped = `rgba(107, 168, 154, ${Number(Math.min(0.32, parsed.a * 1.45).toFixed(3))})`
    } else if (role === 'surface' && chroma <= 0.25 && lightness >= 0.76) {
      mapped = formatAlphaHex('#182927', parsed.a)
    } else if (role === 'surface' && chroma <= 0.28 && lightness < 0.35) {
      mapped = formatAlphaHex('#152423', parsed.a)
    } else if (role === 'barFill' && chroma <= 0.25 && lightness >= 0.72) {
      mapped = formatAlphaHex('#263D3A', parsed.a)
    } else if (role === 'border' && chroma <= 0.3) {
      mapped = `rgba(142, 184, 174, ${Number((0.24 * parsed.a).toFixed(3))})`
    } else if (chroma <= 0.24) {
      if (lightness < 0.34) mapped = formatAlphaHex('#EFECE4', parsed.a)
      else if (lightness < 0.6) mapped = formatAlphaHex('#A2BBB6', parsed.a)
      else if (lightness < 0.85) mapped = formatAlphaHex('#8BA8A2', parsed.a)
      else mapped = formatAlphaHex('#EFECE4', parsed.a)
    } else if (contrastRatio(parsed, '#182927') < 5.0) {
      mapped = mapChromaticToSongDark(hue, parsed.a)
    }
  }

  if (colorMapCache.size >= MAX_COLOR_CACHE) colorMapCache.clear()
  colorMapCache.set(cacheKey, mapped)
  return mapped
}
