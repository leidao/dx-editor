import type { SymbolPortDir } from '#core/types'

export const CORE_ENGINEERING_STROKE = '#254F82'
export const CORE_TEMPLATE_SURFACE = '#FBF9F4'
const SAFE_SYMBOL_FONT = 'PingFang SC, Microsoft YaHei, sans-serif'

export interface CoreSymbolPort {
  readonly rx: number
  readonly ry: number
  readonly name?: string
  readonly dir?: SymbolPortDir
}

export interface CoreSymbolDef {
  readonly id: string
  readonly name: string
  readonly category: string
  readonly keywords: readonly string[]
  readonly baseSize: readonly [number, number]
  readonly svgSrc: string
  readonly ports: readonly CoreSymbolPort[]
  readonly legacyCore?: boolean
}

export interface RawCoreSymbolSpec {
  readonly id: string
  readonly name: string
  readonly keywords: readonly string[]
  readonly baseSize: readonly [number, number]
  readonly ports: readonly CoreSymbolPort[]
  readonly bodySvg: string
}

export interface RawCoreGroupSpec {
  readonly key: string
  readonly name: string
  readonly defaultCollapsed: boolean
  readonly items: readonly RawCoreSymbolSpec[]
}

export function round3(v: number): number {
  const r = Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? 0 : r
}

export function round6(v: number): number {
  if (!Number.isFinite(v)) return 0
  const r = Math.round(v * 1_000_000) / 1_000_000
  return Object.is(r, -0) ? 0 : r
}

function fmtSvgNum(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const r = Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1000) / 1000
  return Object.is(r, -0) ? '0' : String(r)
}

export function pxPorts(
  baseSize: readonly [number, number],
  list: ReadonlyArray<{ readonly x: number; readonly y: number; readonly name: string; readonly dir: SymbolPortDir }>
): CoreSymbolPort[] {
  const [w, h] = baseSize
  return list.map(item => ({
    rx: round6(Math.max(0, Math.min(1, item.x / w))),
    ry: round6(Math.max(0, Math.min(1, item.y / h))),
    name: item.name,
    dir: item.dir
  }))
}

export function kw(spaceSeparated: string): string[] {
  return spaceSeparated.split(/\s+/).map(s => s.trim()).filter(Boolean)
}

export function surfAttr(fill: string = CORE_TEMPLATE_SURFACE): string {
  return `data-fill-role="surface" fill="${fill}"`
}

export function symText(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  color: string = CORE_ENGINEERING_STROKE
): string {
  return (
    `<text x="${fmtSvgNum(x)}" y="${fmtSvgNum(y)}" fill="${color}" stroke="none"` +
    ` font-size="${fmtSvgNum(fontSize)}" font-weight="700" font-family="${SAFE_SYMBOL_FONT}"` +
    ` text-anchor="middle" dominant-baseline="central">${text}</text>`
  )
}

/**
 * 纯数据内嵌图片与 SVG 安全校验（与 src/monitor/document.ts checkImage() 规则 100% 严格对齐，绝不放宽白名单）
 */
export function isSafeEmbeddedImageSrc(src: unknown): src is string {
  if (typeof src !== 'string') return false
  const header = /^data:image\/(svg\+xml|png|jpeg|gif|webp)(?:;charset=utf-8)?(;base64)?,/i.exec(src)
  if (!header) return false
  const body = src.slice(header[0].length)
  let content: string
  try {
    content = header[2] ? atob(body) : decodeURIComponent(body)
  } catch {
    return false
  }
  const type = header[1].toLowerCase()
  if (type === 'svg+xml') {
    const svg = content
      .trim()
      .replace(/url\(\s*#[\w:.-]+\s*\)/gi, '')
      .replace(/\sxmlns(?::xlink)?\s*=\s*["']http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)["']/g, '')
    return (
      /^<svg[\s/>]/.test(svg) &&
      !/<(?!\/?(?:svg|defs|g|path|rect|circle|ellipse|line|polyline|polygon|clipPath|mask|linearGradient|radialGradient|stop|title|desc|text|tspan)[\s/>])/.test(svg) &&
      !/(?:[&\\\0@]|\/[*/]|\b(?:on[\w-]+|href|src|xml:base|formaction)\s*=|(?:url|image|image-set|expression)\s*\(|(?:javascript|vbscript|data|https?|file|blob)\s*:)/i.test(svg)
    )
  }
  const signatures: Record<string, string> = {
    png: '\x89PNG\r\n\x1a\n',
    jpeg: '\xff\xd8\xff',
    gif: 'GIF8',
    webp: 'RIFF'
  }
  return Boolean(
    header[2] &&
      content.startsWith(signatures[type]) &&
      (type !== 'webp' || content.slice(8, 12) === 'WEBP')
  )
}

export function wrapPureCoreSvg(
  width: number,
  height: number,
  inner: string,
  stroke: string = CORE_ENGINEERING_STROKE,
  strokeWidth = 2.4
): string {
  const w = fmtSvgNum(round3(width))
  const h = fmtSvgNum(round3(height))
  const sw = fmtSvgNum(strokeWidth)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<g fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
    `${inner}</g></svg>`
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  if (!isSafeEmbeddedImageSrc(src)) {
    throw new Error('生成的内置图元 SVG 未通过安全校验')
  }
  return src
}
