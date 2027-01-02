import { decodeSvgDataUri } from '#core/svg/svgSafe'
import {
  clampByte,
  hslUnitToRgb,
  isDarkCanvasBackground,
  parseCssColor,
  relativeLuminance,
  rgbToHslUnit,
  type RgbaColor
} from '#core/theme/colorMath'

export const PRINT_WHITE_PAPER = '#FFFFFF'
export const PRINT_DEEP_INK = '#1E293B'
export const PRINT_MUTED_INK = '#334155'
export const PRINT_SUBTLE_CARD = '#F8FAFC'
export const PRINT_SUBTLE_BORDER = '#CBD5E1'

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0').toUpperCase()
}

function formatRgbOrHex(r: number, g: number, b: number, a: number): string {
  const hex = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
  if (a >= 0.999) return hex
  return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Number(a.toFixed(3))})`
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
 * - 深底卡片面转为浅灰白卡 #F8FAFC + 细边 #CBD5E1，避免深字叠深底；
 * - 告警红、带电绿、各电压等级等彩色语义色保持原有色相，仅对暗夜极亮粉彩收深亮度以确保白纸清晰可读。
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

  if (chroma <= 0.25) {
    if (lightness >= 0.72) return formatWithAlpha(PRINT_DEEP_INK, parsed.a)
    if (lightness >= 0.45) return formatWithAlpha(PRINT_MUTED_INK, parsed.a)
    return formatWithAlpha(PRINT_DEEP_INK, parsed.a)
  }

  if (lum > 0.52) {
    const [h, s] = rgbToHslUnit(parsed.r, parsed.g, parsed.b)
    const sat = Math.min(1, Math.max(0.58, s))
    let l = 0.38, [nr, ng, nb] = hslUnitToRgb(h, sat, l)
    while (l > 0.2 && relativeLuminance({ r: nr, g: ng, b: nb, a: 1 }) > 0.175) {
      l -= 0.03; [nr, ng, nb] = hslUnitToRgb(h, sat, l)
    }
    return formatRgbOrHex(nr, ng, nb, parsed.a)
  }

  return rawColor
}

function isPhotorealMetallicSvg(svg: string): boolean {
  const t = svg.trim()
  return /<(?:linear|radial)Gradient\b/i.test(t) &&
    /^<svg\b(?![^>]*\bwidth\s*=)[^>]*\bfill\s*=\s*["']none["']/i.test(t)
}

function isPhotorealSymbolIllustration(svg: string): boolean {
  return /<image\b[^>]*\b(?:xlink:)?href\s*=\s*["']data:image\/(?:png|jpe?g|webp|gif)/i.test(svg) ||
    isPhotorealMetallicSvg(svg)
}

function collectSurfaceGradientIds(svg: string, includeRectRefs: boolean): Set<string> {
  const refIds = new Set<string>()
  const tagRe = /<([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(svg)) !== null) {
    const tag = m[0], name = m[1].toLowerCase()
    if (/\bdata-fill-role\s*=\s*["']surface["']/i.test(tag) || (includeRectRefs && name === 'rect')) {
      const ref = /\bfill\s*=\s*["']url\(\s*#([\w:.-]+)\s*\)["']/i.exec(tag)
      if (ref) refIds.add(ref[1])
    }
  }
  const ids = new Set<string>()
  const gradBlockRe = /<(?:linear|radial)Gradient\b[^>]*\bid\s*=\s*["']([\w:.-]+)["'][^>]*>([\s\S]*?)<\/(?:linear|radial)Gradient>/gi
  while ((m = gradBlockRe.exec(svg)) !== null) {
    const gid = m[1], body = m[2]
    const stops: { chroma: number; lightness: number }[] = []
    const stopRe = /\bstop-color\s*=\s*["']([^"']+)["']|\bstop-color\s*:\s*([^;"']+)/gi
    let sm: RegExpExecArray | null
    while ((sm = stopRe.exec(body)) !== null) {
      const parsed = parseCssColor((sm[1] || sm[2] || '').trim())
      if (!parsed) continue
      const hi = Math.max(parsed.r, parsed.g, parsed.b), lo = Math.min(parsed.r, parsed.g, parsed.b)
      stops.push({ chroma: (hi - lo) / 255, lightness: (hi + lo) / 510 })
    }
    if (stops.length === 0) continue
    const allDarkCard = stops.every(s => s.chroma <= 0.36 && s.lightness < 0.48)
    const allLightCard = stops.every(s => s.chroma <= 0.28 && s.lightness >= 0.72)
    if (allDarkCard || (refIds.has(gid) && allLightCard)) ids.add(gid)
  }
  return ids
}

function rewriteStopTagForPrint(tag: string, stopRole: 'ink' | 'surface'): string {
  let nextTag = tag.replace(
    /\bstop-color\s*=\s*(["'])([^"']+)\1/gi,
    (full, quote: string, rawVal: string) => {
      const next = mapDarkProjectColorForWhitePrint(rawVal.trim(), stopRole)
      return next === rawVal.trim() ? full : `stop-color=${quote}${next}${quote}`
    }
  )
  nextTag = nextTag.replace(
    /\bstyle\s*=\s*(["'])([^"']+)\1/gi,
    (full, quote: string, css: string) => {
      const nextCss = css.replace(
        /\bstop-color\s*:\s*([^;]+)/gi,
        (decl, rawVal: string) => {
          const next = mapDarkProjectColorForWhitePrint(rawVal.trim(), stopRole)
          return next === rawVal.trim() ? decl : `stop-color:${next}`
        }
      )
      return nextCss === css ? full : `style=${quote}${nextCss}${quote}`
    }
  )
  return nextTag
}

function rewriteEmbeddedSymbolSvgForPrint(symbolSvg: string): string {
  if (!symbolSvg || isPhotorealSymbolIllustration(symbolSvg)) return symbolSvg
  const maskBlocks: string[] = []
  const protectedSvg = symbolSvg.replace(/<mask\b[\s\S]*?<\/mask>/gi, block => {
    const token = `__DX_PRINT_MASK_${maskBlocks.length}__`
    maskBlocks.push(block)
    return token
  })
  const surfaceGradIds = collectSurfaceGradientIds(protectedSvg, false)
  let currentGradId = ''

  let rewritten = protectedSvg.replace(
    /<(\/?)([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    (tag, slash: string, rawName: string) => {
      const tagName = rawName.toLowerCase()
      if (slash) {
        if (tagName === 'lineargradient' || tagName === 'radialgradient') currentGradId = ''
        return tag
      }
      if (tagName === 'lineargradient' || tagName === 'radialgradient') {
        currentGradId = /\bid\s*=\s*["']([\w:.-]+)["']/i.exec(tag)?.[1] ?? ''
        return tag
      }
      if (tagName === 'stop') {
        return rewriteStopTagForPrint(tag, surfaceGradIds.has(currentGradId) ? 'surface' : 'ink')
      }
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
    rewritten = rewritten.replace(/__DX_PRINT_MASK_(\d+)__/g, (_, idx) => maskBlocks[Number(idx)] ?? '')
  }
  return rewritten
}

/**
 * 将单页导出 SVG 转换为适合白纸打印的高对比矢量稿：
 * - 背景矩形强制设为 #FFFFFF；
 * - 若原工程底色为深色，自动将过浅纯白/浅灰线条、文字、渐变色标及内嵌 SVG 符号转换为深墨，同时保留彩色语义色。
 */
export function adaptSvgForWhitePaperPrint(svg: string, sourceBackground?: string): string {
  if (!svg || isPhotorealMetallicSvg(svg)) return svg
  let output = svg.replace(
    /(<rect\b[^>]*\bdata-role="background"[^>]*\bfill=")([^"]*)(")/gi,
    `$1${PRINT_WHITE_PAPER}$3`
  )
  if (!isDarkCanvasBackground(sourceBackground)) return output

  const surfaceGradIds = collectSurfaceGradientIds(output, true)
  let currentGradId = ''

  output = output.replace(
    /<(\/?)([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    (tag, slash: string, rawTagName: string) => {
      const tagName = rawTagName.toLowerCase()
      if (slash) {
        if (tagName === 'lineargradient' || tagName === 'radialgradient') currentGradId = ''
        return tag
      }
      if (/\bdata-role="background"/i.test(tag)) return tag
      if (tagName === 'lineargradient' || tagName === 'radialgradient') {
        currentGradId = /\bid\s*=\s*["']([\w:.-]+)["']/i.exec(tag)?.[1] ?? ''
        return tag
      }
      if (tagName === 'stop') {
        return rewriteStopTagForPrint(tag, surfaceGradIds.has(currentGradId) ? 'surface' : 'ink')
      }
      if (tagName === 'fedropshadow' || tagName === 'feflood') {
        return tag.replace(
          /\bflood-color\s*=\s*(["'])([^"']+)\1/gi,
          (_, quote: string, val: string) =>
            `flood-color=${quote}${mapDarkProjectColorForWhitePrint(val, 'shadow')}${quote}`
        )
      }
      if (tagName === 'image') {
        return tag.replace(
          /\bhref\s*=\s*(["'])(data:image\/svg\+xml[^"']+)\1/gi,
          (full, quote: string, uri: string) => {
            const normalizedUri = uri
              .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
              .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            const decoded = decodeSvgDataUri(normalizedUri)
            if (!decoded) return full
            const rewritten = rewriteEmbeddedSymbolSvgForPrint(decoded)
            if (rewritten === decoded) return full
            return `href=${quote}data:image/svg+xml,${encodeURIComponent(rewritten)}${quote}`
          }
        )
      }
      const isRectLike = tagName === 'rect'
      return tag.replace(
        /\b(stroke|fill)\s*=\s*(["'])([^"']+)\2/gi,
        (full, attrName: string, quote: string, rawVal: string) => {
          const val = rawVal.trim()
          if (!val || val === 'none' || val === 'transparent' || val.startsWith('url(')) return full
          const lower = attrName.toLowerCase()
          const role: 'ink' | 'surface' | 'border' =
            isRectLike && lower === 'fill' ? 'surface' : isRectLike && lower === 'stroke' ? 'border' : 'ink'
          const next = mapDarkProjectColorForWhitePrint(val, role)
          return next === val ? full : `${attrName}=${quote}${next}${quote}`
        }
      )
    }
  )
  return output
}
