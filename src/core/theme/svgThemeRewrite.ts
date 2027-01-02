import { decodeSvgDataUri } from '#core/svg/svgSafe'
import {
  mapCanvasColor,
  type CanvasColorRole,
  type CanvasThemeProfile
} from '#core/theme/canvasPalette'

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
 * 识别真实照片封装或 2.5D 多光影金属插画（无根 width、根 fill="none" 且含多层阴影/高光透明度），
 * 保留其原始体积光影，而对纯矢量符号、烘焙图元与导出工程图纸的渐变色标及线条做受控双主题映射。
 */
function shouldBypassPhotorealIllustration(svg: string, hasGradient: boolean, vbWidth: number): boolean {
  if (/<image\b[^>]*\b(?:xlink:)?href\s*=\s*["']data:image\/(?:png|jpe?g|webp|gif)/i.test(svg)) {
    return true
  }
  if (!hasGradient || vbWidth <= 0 || vbWidth >= 800) return false
  const trimmed = svg.trim()
  return (
    /^<svg\b(?![^>]*\bwidth\s*=)[^>]*\bfill\s*=\s*["']none["']/i.test(trimmed) &&
    /\b(?:fill|stop)-opacity\s*=/i.test(trimmed)
  )
}

function unescapeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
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

  const baseFillRole: CanvasColorRole = isLargeStageIllustration ? 'surface' : 'svgStroke'
  const baseStrokeRole: CanvasColorRole = isLargeStageIllustration ? 'border' : 'svgStroke'
  let inPattern = false

  let rewritten = protectedSvg.replace(
    /<(\/?)([a-zA-Z][\w:-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g,
    (tag, slash: string, rawTagName: string) => {
      const tagName = rawTagName.toLowerCase()
      if (slash) {
        if (tagName === 'pattern') inPattern = false
        return tag
      }
      if (tagName === 'pattern' && !tag.endsWith('/>')) {
        inPattern = true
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
      const isText = tagName === 'text' || tagName === 'tspan'
      const hasSurfaceAttr = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag)
      const isCardRect = isExportedDrawing && !inPattern && tagName === 'rect'
      const elemFillRole: CanvasColorRole = isStop || hasSurfaceAttr || isCardRect
        ? 'surface'
        : isText
          ? 'text'
          : baseFillRole
      const elemStrokeRole: CanvasColorRole = isText ? 'text' : baseStrokeRole
      const transparentAnchor = /\bfill-?opacity\s*=\s*["']0(?:\.0+)?["']/i.test(tag)

      const resolveAttrRole = (propLower: string): CanvasColorRole => {
        if (propLower === 'stop-color') return 'surface'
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
