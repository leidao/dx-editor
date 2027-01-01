import { decodeSvgDataUri } from '@/dxCanvas/core/SvgRasterService'
import {
  isDarkCanvasBackground,
  parseCssColor,
  relativeLuminance,
  type RgbaColor
} from '@/dxEditor/canvasThemeAdapter'

export const PRINT_WHITE_PAPER = '#FFFFFF'
export const PRINT_DEEP_INK = '#1E293B'
export const PRINT_MUTED_INK = '#334155'
export const PRINT_SUBTLE_CARD = '#F8FAFC'
export const PRINT_SUBTLE_BORDER = '#CBD5E1'

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)))
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0').toUpperCase()
}

function formatRgbOrHex(r: number, g: number, b: number, a: number): string {
  const hex = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
  if (a >= 0.999) return hex
  return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Number(a.toFixed(3))})`
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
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

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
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

function formatWithAlpha(baseHex: string, alpha: number): string {
  if (alpha >= 0.999) return baseHex
  const parsed = parseCssColor(baseHex)
  if (!parsed) return baseHex
  return formatRgbOrHex(parsed.r, parsed.g, parsed.b, alpha)
}

/**
 * 深色工程转白纸工程深墨（#FFFFFF 底 + #1E293B 工程深墨）：
 * - 过浅纯白 / 浅灰无彩色线条与文字（chroma <= 0.25）统一转为高对比工程深墨 #1E293B / #334155；
 * - 深底卡片面（如 #102740 仪表底板）转为浅灰白卡 #F8FAFC + 细边 #CBD5E1，避免深字叠深底；
 * - 告警红、带电绿、各电压等级等彩色语义色保持原有色相，仅对暗夜浅粉霓虹高亮色收深亮度以确保白纸清晰可读。
 */
export function mapDarkProjectColorForWhitePrint(
  rawColor: string,
  role: 'ink' | 'surface' | 'border' | 'shadow'
): string {
  if (typeof rawColor !== 'string') return rawColor
  const trimmed = rawColor.trim()
  if (
    !trimmed ||
    trimmed === 'none' ||
    trimmed === 'transparent' ||
    trimmed === 'currentColor' ||
    trimmed.startsWith('url(')
  ) {
    return rawColor
  }
  const parsed: RgbaColor | null = parseCssColor(trimmed)
  if (!parsed || parsed.a <= 0) return rawColor

  const max = Math.max(parsed.r, parsed.g, parsed.b)
  const min = Math.min(parsed.r, parsed.g, parsed.b)
  const chroma = (max - min) / 255
  const lightness = (max + min) / 510
  const lum = relativeLuminance(parsed)

  if (role === 'shadow') {
    if (chroma <= 0.28) {
      return `rgba(30, 41, 59, ${Number(Math.min(parsed.a, 0.22).toFixed(3))})`
    }
    return mapDarkProjectColorForWhitePrint(rawColor, 'ink')
  }

  if (role === 'surface') {
    if (chroma <= 0.34 && lightness < 0.45) {
      if (parsed.a < 0.5) {
        return `rgba(30, 41, 59, ${Number((parsed.a * 0.18).toFixed(3))})`
      }
      return formatWithAlpha(PRINT_SUBTLE_CARD, parsed.a)
    }
    if (chroma <= 0.12 && lightness >= 0.94) {
      return formatWithAlpha(PRINT_WHITE_PAPER, parsed.a)
    }
    return mapDarkProjectColorForWhitePrint(rawColor, 'ink')
  }

  if (role === 'border') {
    if (chroma <= 0.36 && lightness < 0.52) {
      return formatWithAlpha(PRINT_SUBTLE_BORDER, parsed.a)
    }
    return mapDarkProjectColorForWhitePrint(rawColor, 'ink')
  }

  // role === 'ink'（线条 stroke 与文字 fill）
  if (chroma <= 0.25) {
    if (lightness >= 0.72) {
      return formatWithAlpha(PRINT_DEEP_INK, parsed.a)
    }
    if (lightness >= 0.45) {
      return formatWithAlpha(PRINT_MUTED_INK, parsed.a)
    }
    return formatWithAlpha(PRINT_DEEP_INK, parsed.a)
  }

  // 彩色语义色：高对比色（如 #DC2626 / #EF4444 / #16A34A / #2563EB / #D97706）100% 原样保留；
  // 仅针对暗底特调的极高亮度荧光粉彩（lum > 0.52）沿同色相压实亮度至白纸可读
  if (lum > 0.52) {
    const [h, s] = rgbToHsl(parsed.r, parsed.g, parsed.b)
    const [nr, ng, nb] = hslToRgb(h, Math.min(1, Math.max(0.58, s)), 0.38)
    return formatRgbOrHex(nr, ng, nb, parsed.a)
  }

  return rawColor
}

function rewriteEmbeddedSymbolSvgForPrint(symbolSvg: string): string {
  if (!symbolSvg || /Gradient/i.test(symbolSvg)) return symbolSvg
  const maskBlocks: string[] = []
  const protectedSvg = symbolSvg.replace(/<mask\b[\s\S]*?<\/mask>/gi, block => {
    const token = `__DX_PRINT_MASK_${maskBlocks.length}__`
    maskBlocks.push(block)
    return token
  })

  let rewritten = protectedSvg.replace(
    /<[a-zA-Z][\w:-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    tag => {
      const isSurface = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag)
      const transparentAnchor = /\bfill-?opacity\s*=\s*["']0(?:\.0+)?["']/i.test(tag)
      return tag.replace(
        /\b(stroke|fill)\s*=\s*(["'])([^"']+)\2/gi,
        (full, attrName: string, quote: string, rawVal: string) => {
          const val = rawVal.trim()
          if (!val || val === 'none' || val === 'transparent' || val.startsWith('url(')) return full
          const lower = attrName.toLowerCase()
          if (transparentAnchor && lower === 'fill') return full
          if (isSurface && lower === 'fill') {
            return `${attrName}=${quote}${PRINT_WHITE_PAPER}${quote}`
          }
          const next = mapDarkProjectColorForWhitePrint(val, 'ink')
          return next === val ? full : `${attrName}=${quote}${next}${quote}`
        }
      )
    }
  )

  if (maskBlocks.length > 0) {
    rewritten = rewritten.replace(
      /__DX_PRINT_MASK_(\d+)__/g,
      (_, idx) => maskBlocks[Number(idx)] ?? ''
    )
  }
  return rewritten
}

/**
 * 将单页导出 SVG 转换为适合白纸打印的高对比矢量稿：
 * - 背景矩形强制设为 #FFFFFF；
 * - 若原工程底色为深色，自动将过浅纯白/浅灰线条、文字及内嵌 SVG 符号转换为 #1E293B 深墨，同时保留彩色语义色。
 */
export function adaptSvgForWhitePaperPrint(svg: string, sourceBackground?: string): string {
  if (!svg) return svg
  // 始终确保背景矩形为纯白 #FFFFFF
  let output = svg.replace(
    /(<rect\b[^>]*\bdata-role="background"[^>]*\bfill=")([^"]*)(")/gi,
    `$1${PRINT_WHITE_PAPER}$3`
  )

  if (!isDarkCanvasBackground(sourceBackground)) {
    return output
  }

  output = output.replace(
    /<([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    (tag, rawTagName: string) => {
      const tagName = rawTagName.toLowerCase()
      if (/\bdata-role="background"/i.test(tag)) {
        return tag
      }

      if (tagName === 'feDropShadow'.toLowerCase()) {
        return tag.replace(
          /\bflood-color\s*=\s*(["'])([^"']+)\1/gi,
          (full, quote: string, val: string) => {
            const mapped = mapDarkProjectColorForWhitePrint(val, 'shadow')
            return `flood-color=${quote}${mapped}${quote}`
          }
        )
      }

      if (tagName === 'image') {
        return tag.replace(
          /\bhref\s*=\s*(["'])(data:image\/svg\+xml[^"']+)\1/gi,
          (full, quote: string, uri: string) => {
            const normalizedUri = uri
              .replace(/&amp;/g, '&')
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
            const decoded = decodeSvgDataUri(normalizedUri)
            if (!decoded) return full
            const rewritten = rewriteEmbeddedSymbolSvgForPrint(decoded)
            if (rewritten === decoded) return full
            const nextUri = 'data:image/svg+xml,' + encodeURIComponent(rewritten)
            return `href=${quote}${nextUri}${quote}`
          }
        )
      }

      const isRectLike = tagName === 'rect'
      return tag.replace(
        /\b(stroke|fill)\s*=\s*(["'])([^"']+)\2/gi,
        (full, attrName: string, quote: string, rawVal: string) => {
          const val = rawVal.trim()
          if (!val || val === 'none' || val === 'transparent' || val.startsWith('url(')) {
            return full
          }
          const lower = attrName.toLowerCase()
          const role: 'ink' | 'surface' | 'border' =
            isRectLike && lower === 'fill'
              ? 'surface'
              : isRectLike && lower === 'stroke'
                ? 'border'
                : 'ink'
          const next = mapDarkProjectColorForWhitePrint(val, role)
          return next === val ? full : `${attrName}=${quote}${next}${quote}`
        }
      )
    }
  )

  return output
}
