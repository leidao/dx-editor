const textEncoder = new TextEncoder()

export const SVG_DATA_URI_HEADER_RE = /^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,/i

const SAFE_NAMED_SVG_COLORS = new Set<string>([
  'none',
  'transparent',
  'currentcolor',
  'white',
  'black',
  'red',
  'green',
  'blue',
  'yellow',
  'cyan',
  'aqua',
  'magenta',
  'fuchsia',
  'gray',
  'grey',
  'silver',
  'maroon',
  'navy',
  'teal',
  'orange',
  'purple',
  'olive',
  'lime',
  'indigo',
  'violet',
  'pink',
  'brown',
  'gold',
  'coral',
  'crimson',
  'darkblue',
  'darkgreen',
  'darkred',
  'darkgray',
  'darkgrey',
  'lightblue',
  'lightgreen',
  'lightgray',
  'lightgrey',
  'skyblue',
  'steelblue',
  'slategray',
  'slategrey'
])

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const FUNC_COLOR_RE = /^(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.%\s,/]+\s*\)$/i

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength
}

export function roundSvg3(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function roundSvg6(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  return Object.is(rounded, -0) ? 0 : rounded
}

/** 格式化有限数值为紧凑十进制串（至多 3 位小数，消除 -0、极小浮点噪音与非有限数）。 */
export function formatSvgNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.abs(value) < 1e-6 ? 0 : Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

export function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function decodeSvgDataUri(src: string): string | null {
  if (typeof src !== 'string') return null
  const header = SVG_DATA_URI_HEADER_RE.exec(src)
  if (!header) return null
  const payload = src.slice(header[0].length)
  try {
    if (header[1]) {
      const binary = atob(payload)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return new TextDecoder().decode(bytes)
    }
    return decodeURIComponent(payload)
  } catch {
    return null
  }
}

export function parseEmbeddedSvgNaturalSize(
  src: string
): { width: number; height: number } | undefined {
  const text = decodeSvgDataUri(src)
  if (!text) return undefined
  const openTag = text.match(/<svg\b[^>]*>/i)?.[0]
  if (!openTag) return undefined
  const wMatch = openTag.match(/\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
  const hMatch = openTag.match(/\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
  if (wMatch && hMatch) {
    const w = Number(wMatch[1])
    const h = Number(hMatch[1])
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  const vbMatch = openTag.match(
    /\bviewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["']/i
  )
  if (vbMatch) {
    const w = Number(vbMatch[1])
    const h = Number(vbMatch[2])
    if (w > 0 && h > 0) return { width: w, height: h }
  }
  return undefined
}

export function mapSvgTextAnchor(align?: string): 'start' | 'middle' | 'end' {
  switch (align) {
    case 'center':
      return 'middle'
    case 'right':
    case 'end':
      return 'end'
    default:
      return 'start'
  }
}

export function mapSvgDominantBaseline(
  baseline?: string
):
  | 'text-before-edge'
  | 'hanging'
  | 'central'
  | 'text-after-edge'
  | 'ideographic'
  | 'alphabetic' {
  switch (baseline) {
    case 'top':
      return 'text-before-edge'
    case 'hanging':
      return 'hanging'
    case 'middle':
      return 'central'
    case 'bottom':
      return 'text-after-edge'
    case 'ideographic':
      return 'ideographic'
    default:
      return 'alphabetic'
  }
}

/**
 * 严格白名单校验 SVG 填充/描边颜色，拒绝 url(...)、expression(...)、引号、尖括号、&、@ 等一切注入载荷。
 */
export function isSafeSvgPaintColor(
  value: unknown,
  options?: { readonly allowNone?: boolean }
): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 64) return false
  const lower = trimmed.toLowerCase()
  if (lower === 'none') return options?.allowNone !== false
  if (SAFE_NAMED_SVG_COLORS.has(lower)) return true
  if (HEX_COLOR_RE.test(trimmed)) return true
  if (FUNC_COLOR_RE.test(trimmed)) {
    const openIdx = trimmed.indexOf('(')
    const inner = trimmed.slice(openIdx + 1, -1)
    const parts = inner.split(/[\s,/]+/).filter(Boolean)
    return (
      (parts.length === 3 || parts.length === 4) &&
      parts.every(tok => /^[-+]?(?:\d+\.?\d*|\.\d+)%?$/.test(tok))
    )
  }
  return false
}

export function sanitizeSvgPaintColor(
  value: unknown,
  fallback = 'none',
  options?: { readonly allowNone?: boolean }
): string {
  return isSafeSvgPaintColor(value, options) ? value.trim() : fallback
}

/** 剥离 XML 1.0 非法控制字符（保留 \t \n \r）。 */
export function stripXmlIllegalControlChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code !== 0x7f && code !== 0xfffe && code !== 0xffff)
    ) {
      out += raw[i]
    }
  }
  return out
}

/**
 * 【边界 A：独立 SVG 文件导出（exportSvg）】
 * 剥离 XML 1.0 非法控制字符并转义 5 个标准 XML 实体（&amp; / &lt; / &gt; / &quot; / &apos;）。
 */
export function escapeXmlText(value: string): string {
  return stripXmlIllegalControlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function formatXmlAttr(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  return ` ${name}="${escapeXmlText(String(value))}"`
}

/**
 * 【边界 B：内嵌图元 SVG 烘焙（bakeSvg -> checkImage）】
 * 严格满足 checkImage() 零实体/零危险模式铁律：绝不输出 & 实体，将 & < > \ @ 及危险属性/函数/协议全角化替换。
 */
export function sanitizeSymbolSvgText(raw: string): string {
  return stripXmlIllegalControlChars(raw)
    .replace(/&/g, '＆')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/\\/g, '＼')
    .replace(/@/g, '＠')
    .replace(/\/([*/])/g, '／$1')
    .replace(/\b(on[\w-]+|href|src|xml:base|formaction)(\s*)=/gi, '$1$2＝')
    .replace(/\b(url|image|image-set|expression)(\s*)\(/gi, '$1$2（')
    .replace(/\b(javascript|vbscript|data|https?|file|blob)(\s*):/gi, '$1$2：')
}

export function sanitizeSymbolSvgAttrValue(raw: string): string {
  return sanitizeSymbolSvgText(raw)
    .replace(/["']/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

export function formatSymbolSvgAttr(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  const str = typeof value === 'number' ? formatSvgNumber(value) : sanitizeSymbolSvgAttrValue(value)
  if (str === '') return ''
  return ` ${name}="${str}"`
}
