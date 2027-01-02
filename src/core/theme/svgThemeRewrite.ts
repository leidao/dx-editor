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

export function rewriteSvgForTheme(svg: string, profile: CanvasThemeProfile): string {
  if (!profile.enabled || !svg) return svg
  const hasGradient = /Gradient/i.test(svg)
  const vbWidth = hasGradient ? parseSvgViewBoxWidth(svg) : 0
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
      const elemFillRole: CanvasColorRole = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag)
        ? 'surface'
        : fillRole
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
