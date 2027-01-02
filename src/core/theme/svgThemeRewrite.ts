import { decodeSvgDataUri } from '#core/svg/svgSafe'
import {
  mapCanvasColor,
  type CanvasColorRole,
  type CanvasThemeProfile
} from '#core/theme/canvasPalette'
import { parseCssColor } from '#core/theme/colorMath'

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
 * 识别真实位图封装或 2D/2.5D 写实金属光影插画（无根 width、根 fill="none" 且含渐变），
 * 保留其原始体积高光与材质层次，而对纯矢量符号、烘焙图元与导出图纸执行双主题色板映射。
 */
function shouldBypassPhotorealIllustration(svg: string, hasGradient: boolean, vbWidth: number): boolean {
  if (/<image\b[^>]*\b(?:xlink:)?href\s*=\s*["']data:image\/(?:png|jpe?g|webp|gif)/i.test(svg)) {
    return true
  }
  if (!hasGradient || vbWidth <= 0 || vbWidth >= 800) return false
  return /^<svg\b(?![^>]*\bwidth\s*=)[^>]*\bfill\s*=\s*["']none["']/i.test(svg.trim())
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

/** 区分卡片底面 surface 渐变与前景线条/图标 svgStroke 渐变，杜绝浅底深墨渐变切暗色隐身 */
function collectThemeSurfaceGradientIds(
  svg: string,
  sourceIsDark: boolean,
  includeRectRefs: boolean
): Set<string> {
  const candidateRefs = new Set<string>()
  const tagRe = /<([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(svg)) !== null) {
    const tag = m[0]
    const name = m[1].toLowerCase()
    if (/\bdata-fill-role\s*=\s*["']surface["']/i.test(tag) || (includeRectRefs && name === 'rect')) {
      const ref = /\bfill\s*=\s*["']url\(\s*#([\w:.-]+)\s*\)["']/i.exec(tag)
      if (ref) candidateRefs.add(ref[1])
    }
  }

  const surfaceIds = new Set<string>()
  const gradRe =
    /<(?:linear|radial)Gradient\b[^>]*\bid\s*=\s*["']([\w:.-]+)["'][^>]*>([\s\S]*?)<\/(?:linear|radial)Gradient>/gi
  while ((m = gradRe.exec(svg)) !== null) {
    const gid = m[1]
    const body = m[2]
    const stops: { chroma: number; lightness: number }[] = []
    const stopRe = /\bstop-color\s*=\s*["']([^"']+)["']|\bstop-color\s*:\s*([^;"']+)/gi
    let sm: RegExpExecArray | null
    while ((sm = stopRe.exec(body)) !== null) {
      const parsed = parseCssColor((sm[1] || sm[2] || '').trim())
      if (!parsed) continue
      const hi = Math.max(parsed.r, parsed.g, parsed.b)
      const lo = Math.min(parsed.r, parsed.g, parsed.b)
      stops.push({ chroma: (hi - lo) / 255, lightness: (hi + lo) / 510 })
    }
    if (stops.length === 0) continue
    const allLightSurface = stops.every(s => s.chroma <= 0.28 && s.lightness >= 0.72)
    const allDarkSurface = stops.every(s => s.chroma <= 0.36 && s.lightness < 0.48)
    if (sourceIsDark) {
      if (allDarkSurface || (candidateRefs.has(gid) && allLightSurface)) {
        surfaceIds.add(gid)
      }
    } else if (allLightSurface) {
      surfaceIds.add(gid)
    }
  }
  return surfaceIds
}

export function rewriteSvgForTheme(svg: string, profile: CanvasThemeProfile): string {
  if (!profile.enabled || !svg) return svg
  const hasGradient = /<(?:linear|radial)Gradient\b/i.test(svg)
  const vbWidth = hasGradient ? parseSvgViewBoxWidth(svg) : 0
  if (shouldBypassPhotorealIllustration(svg, hasGradient, vbWidth)) return svg

  const isExportedDrawing = /\bdata-uuid\s*=|<metadata>|\bdata-role\s*=\s*["']background["']/i.test(svg)
  const isLargeStageIllustration = hasGradient && vbWidth >= 800 && !isExportedDrawing

  const maskBlocks: string[] = []
  const protectedSvg = svg.replace(/<mask\b[\s\S]*?<\/mask>/gi, block => {
    const token = `__DX_SVG_MASK_${maskBlocks.length}__`
    maskBlocks.push(block)
    return token
  })

  const surfaceGradIds =
    hasGradient && !isLargeStageIllustration
      ? collectThemeSurfaceGradientIds(protectedSvg, profile.sourceIsDark, isExportedDrawing)
      : null
  const baseFillRole: CanvasColorRole = isLargeStageIllustration ? 'surface' : 'svgStroke'
  const baseStrokeRole: CanvasColorRole = isLargeStageIllustration ? 'border' : 'svgStroke'
  let inPattern = false
  let patternRectCount = 0
  let currentGradId = ''

  let rewritten = protectedSvg.replace(
    /<(\/?)([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    (tag, slash: string, rawTagName: string) => {
      const tagName = rawTagName.toLowerCase()
      if (slash) {
        if (tagName === 'pattern') {
          inPattern = false
          patternRectCount = 0
        } else if (tagName === 'lineargradient' || tagName === 'radialgradient') {
          currentGradId = ''
        }
        return tag
      }
      if (tagName === 'pattern' && !tag.endsWith('/>')) {
        inPattern = true
        patternRectCount = 0
      } else if (
        (tagName === 'lineargradient' || tagName === 'radialgradient') &&
        !tag.endsWith('/>')
      ) {
        currentGradId = /\bid\s*=\s*["']([\w:.-]+)["']/i.exec(tag)?.[1] ?? ''
      }
      if (/\bdata-role\s*=\s*["']background["']/i.test(tag)) {
        return tag.replace(
          /\bfill\s*=\s*(["'])([^"']+)\1/i,
          (_, quote: string) => `fill=${quote}${profile.canvasBg}${quote}`
        )
      }
      if (tagName === 'fedropshadow' || tagName === 'feflood') {
        return tag.replace(
          /\bflood-color\s*=\s*(["'])([^"']+)\1/gi,
          (full, quote: string, val: string) => {
            const next = mapCanvasColor(val.trim(), profile, 'shadow')
            return next === val.trim() ? full : `flood-color=${quote}${next}${quote}`
          }
        )
      }
      if (tagName === 'image') {
        return tag.replace(
          /\bhref\s*=\s*(["'])(data:image\/svg\+xml[^"']+)\1/gi,
          (full, quote: string, uri: string) => {
            const decoded = decodeSvgDataUri(unescapeXmlEntities(uri))
            if (!decoded) return full
            const inner = rewriteSvgForTheme(decoded, profile)
            if (inner === decoded) return full
            return `href=${quote}data:image/svg+xml,${encodeURIComponent(inner)}${quote}`
          }
        )
      }

      const isStop = tagName === 'stop'
      const stopRole: CanvasColorRole =
        isLargeStageIllustration || Boolean(surfaceGradIds?.has(currentGradId))
          ? 'surface'
          : 'svgStroke'
      const isText = tagName === 'text' || tagName === 'tspan'
      const hasSurfaceAttr = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag)
      const isPatternBgRect = inPattern && tagName === 'rect' && ++patternRectCount === 1
      const isCardRect = isExportedDrawing && !inPattern && tagName === 'rect'
      const elemFillRole: CanvasColorRole = isStop
        ? stopRole
        : hasSurfaceAttr || isCardRect || isPatternBgRect
          ? 'surface'
          : isText
            ? 'text'
            : baseFillRole
      const elemStrokeRole: CanvasColorRole = isText ? 'text' : baseStrokeRole
      const transparentAnchor = /\bfill-?opacity\s*=\s*["']0(?:\.0+)?["']/i.test(tag)

      const resolveAttrRole = (propLower: string): CanvasColorRole => {
        if (propLower === 'stop-color') return stopRole
        if (propLower === 'stroke') return elemStrokeRole
        return elemFillRole
      }

      let nextTag = tag.replace(
        /\b(stroke|fill|stop-color)\s*=\s*(["'])([^"']+)\2/gi,
        (full, attrName: string, quote: string, rawVal: string) => {
          const val = rawVal.trim()
          if (!val || val === 'none' || val === 'transparent' || val.startsWith('url(')) return full
          const lower = attrName.toLowerCase()
          if (transparentAnchor && lower === 'fill') return full
          const next = mapCanvasColor(val, profile, resolveAttrRole(lower))
          return next === val ? full : `${attrName}=${quote}${next}${quote}`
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
              const next = mapCanvasColor(val, profile, resolveAttrRole(lower))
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
