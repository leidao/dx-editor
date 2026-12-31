import { parseCssColor, type RgbaColor } from '@/dxEditor/canvasThemeAdapter'
import { parseSvgTransform, type Mat2D } from '@/dxEditor/symbol'
import { checkImage } from '@/monitor/document'
import { ImportDiagnosticError, type ImportDiagnosticKind } from '@/monitor/importDiagnostics'
import {
  decodeSvgDataUri,
  encodeSvgDataUri,
  formatSvgNumber,
  sanitizeSvgAttrValue,
  sanitizeSvgText
} from './bakeSvg'
import {
  allocateNextPortName,
  clamp01,
  findNearestEdge,
  findNearestOpenPortSlot,
  hasPortCollision,
  round6
} from './portOps'
import {
  DEFAULT_ENGINEERING_STROKE,
  HEX6_COLOR_RE,
  MAX_SYMBOL_PORTS,
  MAX_SYMBOL_SVG_BYTES,
  utf8ByteLength,
  type CustomSymbolPort
} from './schema'
import {
  DEFAULT_TEMPLATE_SURFACE_COLOR,
  clampTemplateDimension,
  normalizeTemplateLabel
} from './templateSvg'

export { DEFAULT_ENGINEERING_STROKE }
export const MAX_EXTERNAL_SVG_RAW_BYTES = 256 * 1024
export const MAX_EXTERNAL_SVG_ELEMENTS = 500
export const MAX_EXTERNAL_SVG_DEPTH = 16

export type SanitizeExternalSvgOptions = {
  /** 默认 true：将无色/纯黑图标归一为工程深蓝 #254F82 并为大面积浅色壳体自动打标 surface */
  adaptDualTheme?: boolean
}

export type SanitizedExternalSvgResult = {
  svg: string
  svgSrc: string
  baseSize: [number, number]
  viewBox: [number, number, number, number]
  extractedPorts: CustomSymbolPort[]
  warnings: string[]
  byteLength: number
  elementCount: number
}

export type RestylePureVectorSvgOptions = {
  strokeColor?: string
  surfaceFillColor?: string
  badgeLabel?: string
  baseSize?: { width: number; height: number }
}

type RawAstNode = {
  tag: string
  attrs: Map<string, string>
  children: RawAstNode[]
  textParts: string[]
}

const IDENTITY_MAT: Mat2D = [1, 0, 0, 1, 0, 0]

const CANONICAL_TAG_MAP: Record<string, string> = {
  svg: 'svg',
  defs: 'defs',
  clippath: 'clipPath',
  g: 'g',
  path: 'path',
  rect: 'rect',
  circle: 'circle',
  ellipse: 'ellipse',
  line: 'line',
  polyline: 'polyline',
  polygon: 'polygon',
  text: 'text',
  tspan: 'tspan',
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  stop: 'stop'
}

const ALLOWED_RENDER_TAGS = new Set([
  'svg',
  'defs',
  'clipPath',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan'
])

const CLIP_CHILD_TAGS = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text'
])

const SILENT_STRIP_TAGS = new Set(['metadata', 'title', 'desc'])

const EXPLICIT_STRIP_REASONS: Record<string, string> = {
  script: '已剥离不安全的 <script> 脚本标签',
  style: '已剥离内嵌 <style> 样式表（请使用内联属性或标准图形配色）',
  foreignobject: '已剥离不支持的 <foreignObject> 外部 HTML 容器',
  iframe: '已剥离不安全的 <iframe> 嵌套框架',
  object: '已剥离不安全的 <object> 嵌入对象',
  embed: '已剥离不安全的 <embed> 嵌入资源',
  image: '已剥离 <image> 位图节点（自定义图元仅支持纯矢量路径）',
  use: '已剥离 <use> 引用节点（请在矢量软件中展开实例后导入）',
  symbol: '已剥离未展开的 <symbol> 模板定义',
  filter: '已剥离 <filter> 滤镜效果以保障多端高清渲染与安全合规',
  pattern: '已剥离 <pattern> 图案填充',
  marker: '已剥离 <marker> 箭头标记（建议转为轮廓路径）',
  mask: '已剥离 <mask> 遮罩定义以保障双主题自动改色',
  animate: '已剥离 SVG 动画标签（图元库仅支持静态矢量底图）',
  animatetransform: '已剥离 SVG 变换动画标签',
  animatemotion: '已剥离 SVG 路径动画标签',
  set: '已剥离 SVG 动态属性 <set> 标签',
  a: '已剥离 <a> 超链接容器',
  switch: '已剥离 <switch> 条件容器'
}

const INLINE_STYLE_WHITELIST = new Set([
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'font-size',
  'font-weight',
  'text-anchor',
  'stop-color',
  'stop-opacity',
  'clip-path'
])

const ALLOWED_TRANSFORM_FNS = new Set([
  'translate',
  'scale',
  'rotate',
  'matrix',
  'skewX',
  'skewY'
])

const SAFE_BADGE_FONT = 'PingFang SC, Microsoft YaHei, sans-serif'

function throwSvgError(
  code: string,
  message: string,
  kind: ImportDiagnosticKind = 'schema'
): never {
  throw new ImportDiagnosticError(message, [{ code, path: '$', message }], kind)
}

function isXmlSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d
}

function isNameChar(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x5f || // _
    code === 0x2d || // -
    code === 0x3a || // :
    code === 0x2e // .
  )
}

function multiplyMat2D(m1: Mat2D, m2: Mat2D): Mat2D {
  const [a1, b1, c1, d1, e1, f1] = m1
  const [a2, b2, c2, d2, e2, f2] = m2
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
  ]
}

function applyMat2D(m: Mat2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/**
 * 线性无回溯解码常见命名实体与十进制/十六进制字符引用。
 */
export function decodeXmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input
  let out = ''
  const len = input.length
  let i = 0
  while (i < len) {
    const amp = input.indexOf('&', i)
    if (amp < 0) {
      out += input.slice(i)
      break
    }
    if (amp > i) {
      out += input.slice(i, amp)
    }
    const maxSemi = Math.min(len, amp + 14)
    let semi = -1
    for (let k = amp + 1; k < maxSemi; k++) {
      const ch = input.charCodeAt(k)
      if (ch === 0x3b) {
        semi = k
        break
      }
      if (ch === 0x26 || isXmlSpace(ch)) break
    }
    if (semi < 0) {
      out += '&'
      i = amp + 1
      continue
    }
    const entity = input.slice(amp + 1, semi)
    const lower = entity.toLowerCase()
    let decoded: string | null = null
    if (lower === 'quot') decoded = '"'
    else if (lower === 'apos') decoded = "'"
    else if (lower === 'lt') decoded = '<'
    else if (lower === 'gt') decoded = '>'
    else if (lower === 'amp') decoded = '&'
    else if (lower === 'nbsp') decoded = ' '
    else if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const hex = entity.slice(2)
      if (/^[0-9a-fA-F]{1,6}$/.test(hex)) {
        const cp = Number.parseInt(hex, 16)
        if (cp >= 0x20 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && cp !== 0x7f) {
          decoded = String.fromCodePoint(cp)
        } else {
          decoded = ' '
        }
      }
    } else if (entity.startsWith('#')) {
      const dec = entity.slice(1)
      if (/^\d{1,7}$/.test(dec)) {
        const cp = Number.parseInt(dec, 10)
        if (cp >= 0x20 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && cp !== 0x7f) {
          decoded = String.fromCodePoint(cp)
        } else {
          decoded = ' '
        }
      }
    }

    if (decoded !== null) {
      out += decoded
      i = semi + 1
    } else {
      out += '&'
      i = amp + 1
    }
  }
  return out
}

function stripNamespace(name: string): string {
  const colon = name.indexOf(':')
  if (colon < 0) return name
  const prefix = name.slice(0, colon).toLowerCase()
  if (prefix === 'xlink' || prefix === 'xml' || prefix === 'xmlns') {
    return name.toLowerCase()
  }
  return name.slice(colon + 1)
}

/**
 * 确定性单遍字符状态机解析 SVG（零外部依赖、禁 DOMParser、零回溯正则）。
 * 严格限制：元素总数 <= 500，嵌套深度 <= 16。
 */
function parseSvgStateMachine(
  rawText: string,
  addWarning: (msg: string) => void
): {
  svgRoot: RawAstNode
  gradientRawNodes: RawAstNode[]
  totalElements: number
} {
  const len = rawText.length
  let i = len > 0 && rawText.charCodeAt(0) === 0xfeff ? 1 : 0

  type StackEntry = {
    rawLowerTag: string
    canonicalTag: string
    node: RawAstNode | null
    stripped: boolean
    inGradient: boolean
  }

  const stack: StackEntry[] = []
  const gradientRawNodes: RawAstNode[] = []
  let svgRoot: RawAstNode | null = null
  let totalElements = 0

  while (i < len) {
    const lt = rawText.indexOf('<', i)
    if (lt < 0) {
      if (stack.length > 0) {
        const top = stack[stack.length - 1]
        if (!top.stripped && top.node && (top.canonicalTag === 'text' || top.canonicalTag === 'tspan')) {
          top.node.textParts.push(rawText.slice(i))
        }
      }
      break
    }

    if (lt > i && stack.length > 0) {
      const top = stack[stack.length - 1]
      if (!top.stripped && top.node && (top.canonicalTag === 'text' || top.canonicalTag === 'tspan')) {
        top.node.textParts.push(rawText.slice(i, lt))
      }
    }

    i = lt
    if (i + 1 >= len) {
      throwSvgError('SVG_MALFORMED_XML', 'SVG 标签未完整闭合')
    }

    // 1) XML 注释 <!-- ... -->
    if (rawText.startsWith('<!--', i)) {
      const endComment = rawText.indexOf('-->', i + 4)
      if (endComment < 0) {
        throwSvgError('SVG_MALFORMED_COMMENT', 'SVG 注释缺少闭合标记 -->')
      }
      i = endComment + 3
      continue
    }

    // 2) CDATA <![CDATA[ ... ]]>
    if (rawText.startsWith('<![CDATA[', i)) {
      const endCdata = rawText.indexOf(']]>', i + 9)
      if (endCdata < 0) {
        throwSvgError('SVG_MALFORMED_CDATA', 'SVG CDATA 节点缺少闭合标记 ]]>')
      }
      if (stack.length > 0) {
        const top = stack[stack.length - 1]
        if (!top.stripped && top.node && (top.canonicalTag === 'text' || top.canonicalTag === 'tspan')) {
          top.node.textParts.push(rawText.slice(i + 9, endCdata))
        }
      }
      i = endCdata + 3
      continue
    }

    // 3) XML 处理指令 <?xml ... ?>
    if (rawText.charCodeAt(i + 1) === 0x3f) {
      const endPi = rawText.indexOf('?>', i + 2)
      if (endPi < 0) {
        throwSvgError('SVG_MALFORMED_PI', 'SVG XML 声明缺少闭合标记 ?>')
      }
      i = endPi + 2
      continue
    }

    // 4) 其他 <! 声明（DOCTYPE 与 ENTITY 已在前置熔断拦截）
    if (rawText.charCodeAt(i + 1) === 0x21) {
      const endDecl = rawText.indexOf('>', i + 2)
      if (endDecl < 0) {
        throwSvgError('SVG_MALFORMED_DECLARATION', 'SVG 声明缺少闭合尖括号')
      }
      i = endDecl + 1
      continue
    }

    // 5) 闭合标签 </tag>
    if (rawText.charCodeAt(i + 1) === 0x2f) {
      i += 2
      while (i < len && isXmlSpace(rawText.charCodeAt(i))) i++
      const nameStart = i
      while (i < len && isNameChar(rawText.charCodeAt(i))) i++
      const rawCloseName = stripNamespace(rawText.slice(nameStart, i)).toLowerCase()
      if (!rawCloseName) {
        throwSvgError('SVG_MALFORMED_CLOSE_TAG', 'SVG 包含空的闭合标签')
      }
      while (i < len && isXmlSpace(rawText.charCodeAt(i))) i++
      if (i >= len || rawText.charCodeAt(i) !== 0x3e) {
        throwSvgError('SVG_MALFORMED_CLOSE_TAG', `闭合标签 </${rawCloseName}> 语法无效`)
      }
      i += 1

      let matchIdx = -1
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].rawLowerTag === rawCloseName) {
          matchIdx = s
          break
        }
      }
      if (matchIdx >= 0) {
        stack.length = matchIdx
      }
      continue
    }

    // 6) 开标签 <tag attr="val" ...> 或 <tag .../>
    i += 1
    const tagStart = i
    while (i < len && isNameChar(rawText.charCodeAt(i))) i++
    if (i === tagStart) {
      throwSvgError('SVG_MALFORMED_OPEN_TAG', 'SVG 包含非法的未转义尖括号 "<"')
    }
    const localTag = stripNamespace(rawText.slice(tagStart, i))
    const lowerTag = localTag.toLowerCase()
    const canonicalTag = CANONICAL_TAG_MAP[lowerTag] ?? lowerTag

    totalElements += 1
    if (totalElements > MAX_EXTERNAL_SVG_ELEMENTS) {
      throwSvgError(
        'SVG_TOO_MANY_ELEMENTS',
        `SVG 元素总数超过 ${MAX_EXTERNAL_SVG_ELEMENTS} 个上限，请在矢量工具中合并或简化路径后重试`,
        'size'
      )
    }
    if (stack.length + 1 > MAX_EXTERNAL_SVG_DEPTH) {
      throwSvgError(
        'SVG_MAX_DEPTH_EXCEEDED',
        `SVG 标签嵌套深度超过 ${MAX_EXTERNAL_SVG_DEPTH} 层上限，请打散深层编组后重试`
      )
    }

    const attrs = new Map<string, string>()
    let selfClosing = false

    while (i < len) {
      while (i < len && isXmlSpace(rawText.charCodeAt(i))) i++
      if (i >= len) {
        throwSvgError('SVG_UNCLOSED_TAG', `标签 <${localTag}> 缺少闭合 ">"` )
      }
      const ch = rawText.charCodeAt(i)
      if (ch === 0x3e) {
        // '>'
        i += 1
        break
      }
      if (ch === 0x2f) {
        // '/>'
        if (i + 1 < len && rawText.charCodeAt(i + 1) === 0x3e) {
          selfClosing = true
          i += 2
          break
        }
        throwSvgError('SVG_MALFORMED_ATTR', `标签 <${localTag}> 中的斜杠语法无效`)
      }

      const attrStart = i
      while (i < len && isNameChar(rawText.charCodeAt(i))) i++
      if (i === attrStart) {
        throwSvgError('SVG_MALFORMED_ATTR', `标签 <${localTag}> 包含无效属性名`)
      }
      const rawAttrName = stripNamespace(rawText.slice(attrStart, i)).toLowerCase()

      while (i < len && isXmlSpace(rawText.charCodeAt(i))) i++
      let attrValue = ''
      if (i < len && rawText.charCodeAt(i) === 0x3d) {
        // '='
        i += 1
        while (i < len && isXmlSpace(rawText.charCodeAt(i))) i++
        if (i >= len) {
          throwSvgError('SVG_MALFORMED_ATTR', `属性 ${rawAttrName} 缺少属性值`)
        }
        const quote = rawText.charCodeAt(i)
        if (quote === 0x22 || quote === 0x27) {
          const valStart = i + 1
          const closeQuote = rawText.indexOf(quote === 0x22 ? '"' : "'", valStart)
          if (closeQuote < 0) {
            throwSvgError('SVG_UNCLOSED_QUOTE', `属性 ${rawAttrName} 的引号未闭合`)
          }
          attrValue = rawText.slice(valStart, closeQuote)
          i = closeQuote + 1
        } else {
          const valStart = i
          while (i < len) {
            const c = rawText.charCodeAt(i)
            if (isXmlSpace(c) || c === 0x3e || (c === 0x2f && i + 1 < len && rawText.charCodeAt(i + 1) === 0x3e)) {
              break
            }
            i++
          }
          attrValue = rawText.slice(valStart, i)
        }
      }

      attrs.set(rawAttrName, decodeXmlEntities(attrValue))
    }

    const parentEntry = stack.length > 0 ? stack[stack.length - 1] : null

    if (parentEntry?.stripped) {
      // 已在被剥离黑名单子树内：仅统计深度与节点数，不构建节点
      if (!selfClosing) {
        stack.push({
          rawLowerTag: lowerTag,
          canonicalTag,
          node: null,
          stripped: true,
          inGradient: false
        })
      }
      continue
    }

    // 处理 <linearGradient> / <radialGradient> 及其子 <stop>
    const isGradientRoot =
      canonicalTag === 'linearGradient' || canonicalTag === 'radialGradient'
    if (isGradientRoot || parentEntry?.inGradient) {
      let gradNode: RawAstNode | null = null
      if (isGradientRoot) {
        gradNode = { tag: canonicalTag, attrs, children: [], textParts: [] }
        gradientRawNodes.push(gradNode)
        addWarning('已将渐变定义降级为首个色标纯色，确保夜间玄墨与白日宣纸双主题不隐身')
      } else if (canonicalTag === 'stop' && parentEntry?.node) {
        gradNode = { tag: 'stop', attrs, children: [], textParts: [] }
        parentEntry.node.children.push(gradNode)
      }
      if (!selfClosing) {
        stack.push({
          rawLowerTag: lowerTag,
          canonicalTag,
          node: gradNode ?? parentEntry?.node ?? null,
          stripped: false,
          inGradient: true
        })
      }
      continue
    }

    // 检查是否在白名单中
    if (!ALLOWED_RENDER_TAGS.has(canonicalTag)) {
      if (!SILENT_STRIP_TAGS.has(lowerTag)) {
        const reason =
          EXPLICIT_STRIP_REASONS[lowerTag] ??
          `已剥离不支持的 <${localTag}> 标签及其内容`
        addWarning(reason)
      }
      if (!selfClosing) {
        stack.push({
          rawLowerTag: lowerTag,
          canonicalTag,
          node: null,
          stripped: true,
          inGradient: false
        })
      }
      continue
    }

    // 仅接收最外层第一个 <svg> 作为根；若嵌套了子 <svg> 则将其视作 <g> 容器放行子图形
    const effectiveTag = canonicalTag === 'svg' && svgRoot !== null ? 'g' : canonicalTag
    const astNode: RawAstNode = {
      tag: effectiveTag,
      attrs,
      children: [],
      textParts: []
    }

    if (effectiveTag === 'svg') {
      svgRoot = astNode
    } else if (parentEntry?.node) {
      parentEntry.node.children.push(astNode)
    } else if (!svgRoot) {
      throwSvgError('SVG_INVALID_ROOT', `导入内容根节点必须为 <svg>，实际为 <${localTag}>`)
    }

    if (!selfClosing) {
      stack.push({
        rawLowerTag: lowerTag,
        canonicalTag: effectiveTag,
        node: astNode,
        stripped: false,
        inGradient: false
      })
    }
  }

  if (!svgRoot) {
    throwSvgError('SVG_MISSING_ROOT', '未找到有效的 <svg> 根节点')
  }

  return { svgRoot, gradientRawNodes, totalElements }
}

function rgbaToCleanCss(c: RgbaColor): string {
  const hex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase()
  const hex6 = `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`
  if (c.a >= 0.999) return hex6
  const alpha = Number(c.a.toFixed(3))
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${alpha})`
}

function isNearBlackColor(c: RgbaColor): boolean {
  return c.r <= 20 && c.g <= 20 && c.b <= 20
}

function extractUrlFragmentId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed.toLowerCase().startsWith('url(') || !trimmed.endsWith(')')) return null
  let inner = trimmed.slice(4, -1).trim()
  if (
    (inner.startsWith('"') && inner.endsWith('"')) ||
    (inner.startsWith("'") && inner.endsWith("'"))
  ) {
    inner = inner.slice(1, -1).trim()
  }
  if (!inner.startsWith('#')) return null
  const id = inner.slice(1).trim()
  return /^[\w:.-]+$/.test(id) ? id : null
}

/**
 * 线性拍平内联 style="..." 到节点属性表，并剥离危险属性（on*, href, xlink:href, src, class, style 等）。
 */
function flattenAndFilterNodeAttrs(
  attrs: Map<string, string>,
  addWarning: (msg: string) => void
): Map<string, string> {
  const out = new Map<string, string>()

  for (const [rawKey, rawVal] of attrs.entries()) {
    const key = rawKey.toLowerCase()
    if (key === 'style' || key === 'class') continue
    if (key.startsWith('on')) {
      addWarning(`已剥离不安全的事件属性 ${key}`)
      continue
    }
    if (
      key === 'href' ||
      key === 'xlink:href' ||
      key === 'src' ||
      key === 'xml:base' ||
      key === 'formaction'
    ) {
      addWarning(`已剥离外部引用属性 ${key}`)
      continue
    }
    out.set(key, rawVal)
  }

  const rawStyle = attrs.get('style')
  if (rawStyle) {
    const declarations = rawStyle.split(';')
    for (const decl of declarations) {
      const colonIdx = decl.indexOf(':')
      if (colonIdx <= 0) continue
      const prop = decl.slice(0, colonIdx).trim().toLowerCase()
      const val = decl.slice(colonIdx + 1).trim()
      if (!prop || !val) continue

      const lowerVal = val.toLowerCase()
      if (
        lowerVal.includes('javascript:') ||
        lowerVal.includes('vbscript:') ||
        lowerVal.includes('data:') ||
        lowerVal.includes('expression(')
      ) {
        addWarning(`已拦截内联 style 中的不安全样式值 (${prop})`)
        continue
      }

      if (!INLINE_STYLE_WHITELIST.has(prop)) {
        if (lowerVal.includes('url(')) {
          addWarning(`已剥离不支持的 CSS url() 样式属性 (${prop})`)
        }
        continue
      }

      // 去掉末尾可能带的 !important
      const cleanVal = lowerVal.endsWith('!important')
        ? val.slice(0, val.length - 10).trim()
        : val
      if (cleanVal) {
        out.set(prop, cleanVal)
      }
    }
  }

  return out
}

function normalizeSinglePaintColor(
  rawColor: string,
  adaptDualTheme: boolean,
  gradientMap: ReadonlyMap<string, string>,
  fallbackOnInvalid: string,
  addWarning: (msg: string) => void
): string {
  const trimmed = rawColor.trim()
  const lower = trimmed.toLowerCase()
  if (!trimmed || lower === 'none' || lower === 'transparent') return 'none'
  if (lower === 'currentcolor') return DEFAULT_ENGINEERING_STROKE

  if (lower.startsWith('url(')) {
    const gradId = extractUrlFragmentId(trimmed)
    if (gradId && gradientMap.has(gradId)) {
      return gradientMap.get(gradId)!
    }
    addWarning('已将未解析或外部 url() 颜色引用降级为安全纯色')
    return fallbackOnInvalid
  }

  const parsed = parseCssColor(trimmed)
  if (!parsed) {
    addWarning('已将无法识别的非标颜色值降级为工程深蓝纯色')
    return fallbackOnInvalid
  }
  if (parsed.a <= 1e-4) return 'none'
  if (adaptDualTheme && isNearBlackColor(parsed)) {
    return DEFAULT_ENGINEERING_STROKE
  }
  return rgbaToCleanCss(parsed)
}

function collectGradientFallbackColors(
  gradientNodes: readonly RawAstNode[],
  adaptDualTheme: boolean,
  addWarning: (msg: string) => void
): Map<string, string> {
  const map = new Map<string, string>()
  const hrefLinks = new Map<string, string>()

  for (const grad of gradientNodes) {
    const id = grad.attrs.get('id')?.trim()
    if (!id) continue
    const rawHref = (grad.attrs.get('href') ?? grad.attrs.get('xlink:href') ?? '').trim()
    if (rawHref.startsWith('#') && rawHref.length > 1) {
      hrefLinks.set(id, rawHref.slice(1))
    }

    let resolvedStopColor: string | null = null
    let fallbackTransparentStop: string | null = null
    for (const stop of grad.children) {
      if (stop.tag !== 'stop') continue
      const flat = flattenAndFilterNodeAttrs(stop.attrs, () => {})
      const rawStopColor = flat.get('stop-color')
      if (!rawStopColor) continue
      const cleaned = normalizeSinglePaintColor(
        rawStopColor,
        adaptDualTheme,
        new Map(),
        DEFAULT_ENGINEERING_STROKE,
        addWarning
      )
      if (cleaned !== 'none') {
        const stopOpacity = parseOpacityValue(flat.get('stop-opacity'))
        if (stopOpacity !== null && stopOpacity <= 1e-4) {
          if (!fallbackTransparentStop) fallbackTransparentStop = cleaned
          continue
        }
        resolvedStopColor = cleaned
        break
      }
    }
    if (resolvedStopColor || fallbackTransparentStop) {
      map.set(id, (resolvedStopColor ?? fallbackTransparentStop)!)
    }
  }

  // 解析单跳渐变模板引用（如 <linearGradient id="g2" xlink:href="#g1"/>）
  for (const [id, targetId] of hrefLinks.entries()) {
    if (!map.has(id) && map.has(targetId)) {
      map.set(id, map.get(targetId)!)
    }
  }
  for (const grad of gradientNodes) {
    const id = grad.attrs.get('id')?.trim()
    if (id && !map.has(id)) {
      map.set(id, DEFAULT_ENGINEERING_STROKE)
    }
  }

  return map
}

function parseFiniteLength(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith('%')) return null
  const cleaned = trimmed.replace(/(?:px|pt)$/i, '').trim()
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return null
  const num = Number(cleaned)
  if (!Number.isFinite(num) || Math.abs(num) > 1e7) return null
  return num
}

function parseOpacityValue(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.endsWith('%')) {
    const pct = Number(trimmed.slice(0, -1).trim())
    if (!Number.isFinite(pct)) return null
    return Math.max(0, Math.min(1, pct / 100))
  }
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return null
  return Math.max(0, Math.min(1, num))
}

function resolveViewBoxAndBaseSize(svgAttrs: Map<string, string>): {
  minX: number
  minY: number
  vbW: number
  vbH: number
  baseSize: [number, number]
} {
  let minX = 0
  let minY = 0
  let vbW = 0
  let vbH = 0

  const rawVb = svgAttrs.get('viewbox')
  if (rawVb) {
    const parts = rawVb
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
    if (
      parts.length === 4 &&
      parts.every(n => Number.isFinite(n) && Math.abs(n) <= 1e7) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      ;[minX, minY, vbW, vbH] = parts
    }
  }

  const attrW = parseFiniteLength(svgAttrs.get('width'))
  const attrH = parseFiniteLength(svgAttrs.get('height'))

  if (vbW <= 0 || vbH <= 0) {
    if (attrW && attrW > 0 && attrH && attrH > 0) {
      vbW = attrW
      vbH = attrH
    } else if (attrW && attrW > 0) {
      vbW = attrW
      vbH = attrW
    } else if (attrH && attrH > 0) {
      vbW = attrH
      vbH = attrH
    } else {
      vbW = 80
      vbH = 80
    }
  }

  // 将 baseSize 等比归一到长边 [48, 160] 的偶数尺寸
  const maxSide = Math.max(vbW, vbH)
  let scale = 1
  if (maxSide < 48) {
    scale = 48 / maxSide
  } else if (maxSide > 160) {
    scale = 160 / maxSide
  }

  const toClampedEven = (val: number, minEven: number, maxEven: number): number => {
    const even = Math.round(val / 2) * 2
    return Math.max(minEven, Math.min(maxEven, even))
  }

  let baseW: number
  let baseH: number
  if (vbW >= vbH) {
    baseW = toClampedEven(vbW * scale, 48, 160)
    const ratioH = (vbH / vbW) * baseW
    baseH = toClampedEven(ratioH, 16, 160)
  } else {
    baseH = toClampedEven(vbH * scale, 48, 160)
    const ratioW = (vbW / vbH) * baseH
    baseW = toClampedEven(ratioW, 16, 160)
  }

  return {
    minX,
    minY,
    vbW,
    vbH,
    baseSize: [baseW, baseH]
  }
}

/**
 * 严格白名单校验 transform 属性（仅允许 translate|scale|rotate|matrix|skewX|skewY + 有限数字）。
 */
export function sanitizeSvgTransform(
  raw: string | undefined,
  addWarning?: (msg: string) => void
): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined

  const outCalls: string[] = []
  let i = 0
  const len = trimmed.length
  while (i < len) {
    while (i < len && (isXmlSpace(trimmed.charCodeAt(i)) || trimmed.charCodeAt(i) === 0x2c)) i++
    if (i >= len) break

    const fnStart = i
    while (i < len) {
      const c = trimmed.charCodeAt(i)
      if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)) i++
      else break
    }
    const fnName = trimmed.slice(fnStart, i)
    while (i < len && isXmlSpace(trimmed.charCodeAt(i))) i++
    if (!fnName || i >= len || trimmed.charCodeAt(i) !== 0x28) {
      addWarning?.('已忽略非法的 transform 变换表达式')
      return outCalls.length > 0 ? outCalls.join(' ') : undefined
    }
    const closeParen = trimmed.indexOf(')', i + 1)
    if (closeParen < 0) {
      addWarning?.('已忽略括号未闭合的 transform 属性')
      return outCalls.length > 0 ? outCalls.join(' ') : undefined
    }

    const argsRaw = trimmed.slice(i + 1, closeParen).trim()
    i = closeParen + 1

    const canonicalFn =
      fnName.toLowerCase() === 'skewx'
        ? 'skewX'
        : fnName.toLowerCase() === 'skewy'
          ? 'skewY'
          : fnName.toLowerCase()

    if (!ALLOWED_TRANSFORM_FNS.has(canonicalFn)) {
      addWarning?.(`已忽略不支持的 transform 函数 ${fnName}()`)
      continue
    }

    const tokens = argsRaw.split(/[\s,]+/).filter(Boolean)
    const nums = tokens.map(Number)
    if (
      nums.length === 0 ||
      nums.some(n => !Number.isFinite(n) || Math.abs(n) > 1e7)
    ) {
      addWarning?.(`已忽略参数非有限数值的 ${canonicalFn}() 变换`)
      continue
    }

    const validArity =
      (canonicalFn === 'matrix' && nums.length === 6) ||
      ((canonicalFn === 'translate' || canonicalFn === 'scale') &&
        (nums.length === 1 || nums.length === 2)) ||
      (canonicalFn === 'rotate' && (nums.length === 1 || nums.length === 3)) ||
      ((canonicalFn === 'skewX' || canonicalFn === 'skewY') && nums.length === 1)

    if (!validArity) {
      addWarning?.(`已忽略参数个数无效的 ${canonicalFn}() 变换`)
      continue
    }

    outCalls.push(`${canonicalFn}(${nums.map(formatSvgNumber).join(' ')})`)
  }

  return outCalls.length > 0 ? outCalls.join(' ') : undefined
}

/**
 * 清洗 <path d="...">：仅放行标准 SVG 路径指令字符与数字。
 */
function sanitizePathData(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  let out = ''
  let hasCmd = false
  let hasDigit = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    const code = raw.charCodeAt(i)
    const isDigit = code >= 0x30 && code <= 0x39
    const isCmd = 'MmLlHhVvCcSsQqTtAaZz'.includes(ch)
    const isSciExp =
      (ch === 'e' || ch === 'E') &&
      i > 0 &&
      i + 1 < raw.length &&
      /[0-9.]/.test(raw[i - 1]) &&
      /[0-9+-]/.test(raw[i + 1])
    const isAllowedPunc =
      ch === '.' || ch === '-' || ch === '+' || ch === ',' || isXmlSpace(code)
    if (isDigit) {
      hasDigit = true
      out += ch
    } else if (isCmd) {
      hasCmd = true
      out += ch
    } else if (isSciExp) {
      out += ch
    } else if (isAllowedPunc) {
      out += isXmlSpace(code) ? ' ' : ch
    }
  }
  const cleaned = out.replace(/\s+/g, ' ').trim()
  return hasCmd && hasDigit && cleaned ? cleaned : undefined
}

function parsePointsList(raw: string | undefined): Array<[number, number]> | null {
  if (!raw) return null
  const tokens = raw.trim().split(/[\s,]+/).filter(Boolean)
  if (tokens.length < 4 || tokens.length % 2 !== 0) return null
  const nums = tokens.map(Number)
  if (nums.some(n => !Number.isFinite(n) || Math.abs(n) > 1e7)) return null
  const pairs: Array<[number, number]> = []
  for (let i = 0; i < nums.length; i += 2) {
    pairs.push([nums[i], nums[i + 1]])
  }
  return pairs
}

function estimateClosedPathArea(d: string): number {
  if (!/[Zz]/.test(d)) return 0
  const tokens = d.match(/[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/g)
  if (!tokens) return 0

  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let cmd = ''
  let idx = 0

  const record = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }

  const readNum = (): number => {
    const val = Number(tokens[idx++])
    return Number.isFinite(val) ? val : 0
  }

  const isCommandToken = (t: string) => /^[a-zA-Z]$/.test(t)

  while (idx < tokens.length) {
    if (isCommandToken(tokens[idx])) {
      cmd = tokens[idx++]
      if (cmd === 'Z' || cmd === 'z') {
        cx = sx
        cy = sy
        continue
      }
    }
    if (!cmd || idx >= tokens.length) break

    const rel = cmd >= 'a' && cmd <= 'z'
    const upper = cmd.toUpperCase()

    if (upper === 'M') {
      if (idx + 1 >= tokens.length) break
      const nx = readNum()
      const ny = readNum()
      cx = rel ? cx + nx : nx
      cy = rel ? cy + ny : ny
      sx = cx
      sy = cy
      record(cx, cy)
      cmd = rel ? 'l' : 'L'
    } else if (upper === 'L' || upper === 'T') {
      if (idx + 1 >= tokens.length) break
      const nx = readNum()
      const ny = readNum()
      cx = rel ? cx + nx : nx
      cy = rel ? cy + ny : ny
      record(cx, cy)
    } else if (upper === 'H') {
      const nx = readNum()
      cx = rel ? cx + nx : nx
      record(cx, cy)
    } else if (upper === 'V') {
      const ny = readNum()
      cy = rel ? cy + ny : ny
      record(cx, cy)
    } else if (upper === 'C') {
      if (idx + 5 >= tokens.length) break
      const x1 = readNum()
      const y1 = readNum()
      const x2 = readNum()
      const y2 = readNum()
      const nx = readNum()
      const ny = readNum()
      record(rel ? cx + x1 : x1, rel ? cy + y1 : y1)
      record(rel ? cx + x2 : x2, rel ? cy + y2 : y2)
      cx = rel ? cx + nx : nx
      cy = rel ? cy + ny : ny
      record(cx, cy)
    } else if (upper === 'S' || upper === 'Q') {
      if (idx + 3 >= tokens.length) break
      const x1 = readNum()
      const y1 = readNum()
      const nx = readNum()
      const ny = readNum()
      record(rel ? cx + x1 : x1, rel ? cy + y1 : y1)
      cx = rel ? cx + nx : nx
      cy = rel ? cy + ny : ny
      record(cx, cy)
    } else if (upper === 'A') {
      if (idx + 6 >= tokens.length) break
      const rx = Math.abs(readNum())
      const ry = Math.abs(readNum())
      idx += 3 // x-axis-rotation, large-arc-flag, sweep-flag
      const nx = readNum()
      const ny = readNum()
      const nextX = rel ? cx + nx : nx
      const nextY = rel ? cy + ny : ny
      record(Math.min(cx, nextX) - rx * 0.5, Math.min(cy, nextY) - ry * 0.5)
      record(Math.max(cx, nextX) + rx * 0.5, Math.max(cy, nextY) + ry * 0.5)
      cx = nextX
      cy = nextY
      record(cx, cy)
    } else {
      idx++
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || maxX <= minX || maxY <= minY) {
    return 0
  }
  return (maxX - minX) * (maxY - minY) * 0.85
}

function polygonShoelaceArea(points: ReadonlyArray<readonly [number, number]>): number {
  if (points.length < 3) return 0
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]
    const [x2, y2] = points[(i + 1) % points.length]
    sum += x1 * y2 - x2 * y1
  }
  return Math.abs(sum) * 0.5
}

function isLightLowSaturationFill(fillColor: string): boolean {
  if (!fillColor || fillColor === 'none') return false
  const parsed = parseCssColor(fillColor)
  if (!parsed || parsed.a < 0.5) return false
  const max = Math.max(parsed.r, parsed.g, parsed.b)
  const min = Math.min(parsed.r, parsed.g, parsed.b)
  const chroma = (max - min) / 255
  const lightness = (max + min) / 510
  return chroma <= 0.25 && lightness >= 0.76
}

function isLegacyPortMarkerNode(
  node: RawAstNode,
  flatAttrs: ReadonlyMap<string, string>,
  vbW: number,
  vbH: number
): { cx: number; cy: number } | null {
  if (node.tag !== 'ellipse' && node.tag !== 'circle') return null
  const rawFill = (flatAttrs.get('fill') ?? '').trim()
  if (!/^#4f4f4f$/i.test(rawFill)) return null
  const fillOpacity = parseOpacityValue(flatAttrs.get('fill-opacity'))
  const opacity = parseOpacityValue(flatAttrs.get('opacity'))
  if ((fillOpacity !== null && fillOpacity <= 1e-4) || (opacity !== null && opacity <= 1e-4)) {
    return null
  }
  const maxMarkerR = Math.max(6, Math.min(14, Math.max(vbW, vbH) * 0.14))
  if (node.tag === 'circle') {
    const r = parseFiniteLength(flatAttrs.get('r'))
    if (r === null || r <= 0 || r > maxMarkerR) return null
  } else {
    const rx = parseFiniteLength(flatAttrs.get('rx'))
    const ry = parseFiniteLength(flatAttrs.get('ry'))
    if (rx === null || ry === null || rx <= 0 || ry <= 0 || Math.max(rx, ry) > maxMarkerR) {
      return null
    }
  }
  const cx = parseFiniteLength(flatAttrs.get('cx')) ?? 0
  const cy = parseFiniteLength(flatAttrs.get('cy')) ?? 0
  return { cx, cy }
}

function fmtAttr(name: string, value: string | number | undefined): string {
  if (value === undefined || value === '') return ''
  if (typeof value === 'number') {
    return ` ${name}="${formatSvgNumber(value)}"`
  }
  const cleaned = sanitizeSvgAttrValue(value)
  return cleaned ? ` ${name}="${cleaned}"` : ''
}

type InheritedPaint = {
  fill?: string
  stroke?: string
  opacity: number
}

/**
 * 净化外部导入的 SVG 文本：
 * - 256 KB 体积上限、DOCTYPE/ENTITY 拦截、500 节点 / 16 层深度熔断；
 * - 剥离危险与非静态标签，渐变自动降级为首个合法色标纯色；
 * - XML 实体解码 + style 拍平 + currentColor / 纯黑归一 #254F82 + 旧 #4F4F4F 端口圆提取；
 * - 非零 viewBox 原点归零、baseSize 等比归一到 [48, 160] 偶数尺寸、大面积浅色封闭底面自动补 data-fill-role="surface"；
 * - 出口强制过 64 KB 上限检查与 checkImage(svgSrc) 自检。
 */
export function sanitizeExternalSvg(
  rawText: string,
  options: SanitizeExternalSvgOptions = {}
): SanitizedExternalSvgResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throwSvgError('SVG_EMPTY_INPUT', '导入的 SVG 内容为空', 'syntax')
  }
  if (
    rawText.length > MAX_EXTERNAL_SVG_RAW_BYTES ||
    utf8ByteLength(rawText) > MAX_EXTERNAL_SVG_RAW_BYTES
  ) {
    throwSvgError(
      'SVG_RAW_TOO_LARGE',
      `导入的 SVG 文件超过 ${MAX_EXTERNAL_SVG_RAW_BYTES / 1024} KB 上限，请在矢量工具中精简路径后重试`,
      'size'
    )
  }

  const lowerScan = rawText.toLowerCase()
  if (lowerScan.includes('<!doctype') || lowerScan.includes('<!entity')) {
    throwSvgError(
      'SVG_UNSAFE_DECLARATION',
      'SVG 包含不安全的 DOCTYPE 或 ENTITY 实体声明，已拒绝导入'
    )
  }

  const adaptDualTheme = options.adaptDualTheme !== false
  const warningSet = new Set<string>()
  const addWarning = (msg: string) => {
    if (warningSet.size < 24) warningSet.add(msg)
  }

  const { svgRoot, gradientRawNodes } = parseSvgStateMachine(rawText, addWarning)
  const rootFlatAttrs = flattenAndFilterNodeAttrs(svgRoot.attrs, addWarning)
  const { minX, minY, vbW, vbH, baseSize } = resolveViewBoxAndBaseSize(rootFlatAttrs)
  const vbArea = Math.max(1e-6, vbW * vbH)

  const gradientColors = collectGradientFallbackColors(
    gradientRawNodes,
    adaptDualTheme,
    addWarning
  )

  // 预扫并净化所有 <clipPath> 定义（重写本地安全 ID 为 dx_c1, dx_c2...）
  const clipIdMap = new Map<string, string>()
  const cleanClipDefs: string[] = []
  let clipSeq = 0

  const serializeGeometryAttrs = (
    tag: string,
    flat: ReadonlyMap<string, string>
  ): { geomAttrs: string; localArea: number; validGeometry: boolean } => {
    switch (tag) {
      case 'path': {
        const d = sanitizePathData(flat.get('d'))
        if (!d) return { geomAttrs: '', localArea: 0, validGeometry: false }
        return {
          geomAttrs: ` d="${d}"`,
          localArea: estimateClosedPathArea(d),
          validGeometry: true
        }
      }
      case 'rect': {
        const w = parseFiniteLength(flat.get('width'))
        const h = parseFiniteLength(flat.get('height'))
        if (w === null || h === null || w <= 0 || h <= 0) {
          return { geomAttrs: '', localArea: 0, validGeometry: false }
        }
        const x = parseFiniteLength(flat.get('x')) ?? 0
        const y = parseFiniteLength(flat.get('y')) ?? 0
        const rx = parseFiniteLength(flat.get('rx'))
        const ry = parseFiniteLength(flat.get('ry'))
        let attrsStr = ''
        if (x !== 0) attrsStr += fmtAttr('x', x)
        if (y !== 0) attrsStr += fmtAttr('y', y)
        attrsStr += fmtAttr('width', w) + fmtAttr('height', h)
        if (rx !== null && rx > 0) attrsStr += fmtAttr('rx', rx)
        if (ry !== null && ry > 0) attrsStr += fmtAttr('ry', ry)
        return { geomAttrs: attrsStr, localArea: w * h, validGeometry: true }
      }
      case 'circle': {
        const r = parseFiniteLength(flat.get('r'))
        if (r === null || r <= 0) return { geomAttrs: '', localArea: 0, validGeometry: false }
        const cx = parseFiniteLength(flat.get('cx')) ?? 0
        const cy = parseFiniteLength(flat.get('cy')) ?? 0
        return {
          geomAttrs: fmtAttr('cx', cx) + fmtAttr('cy', cy) + fmtAttr('r', r),
          localArea: Math.PI * r * r,
          validGeometry: true
        }
      }
      case 'ellipse': {
        const rx = parseFiniteLength(flat.get('rx'))
        const ry = parseFiniteLength(flat.get('ry'))
        if (rx === null || ry === null || rx <= 0 || ry <= 0) {
          return { geomAttrs: '', localArea: 0, validGeometry: false }
        }
        const cx = parseFiniteLength(flat.get('cx')) ?? 0
        const cy = parseFiniteLength(flat.get('cy')) ?? 0
        return {
          geomAttrs:
            fmtAttr('cx', cx) + fmtAttr('cy', cy) + fmtAttr('rx', rx) + fmtAttr('ry', ry),
          localArea: Math.PI * rx * ry,
          validGeometry: true
        }
      }
      case 'line': {
        const x1 = parseFiniteLength(flat.get('x1')) ?? 0
        const y1 = parseFiniteLength(flat.get('y1')) ?? 0
        const x2 = parseFiniteLength(flat.get('x2')) ?? 0
        const y2 = parseFiniteLength(flat.get('y2')) ?? 0
        if (Math.hypot(x2 - x1, y2 - y1) <= 1e-6) {
          return { geomAttrs: '', localArea: 0, validGeometry: false }
        }
        return {
          geomAttrs:
            fmtAttr('x1', x1) + fmtAttr('y1', y1) + fmtAttr('x2', x2) + fmtAttr('y2', y2),
          localArea: 0,
          validGeometry: true
        }
      }
      case 'polyline':
      case 'polygon': {
        const pts = parsePointsList(flat.get('points'))
        if (!pts) return { geomAttrs: '', localArea: 0, validGeometry: false }
        const ptsText = pts.map(([px, py]) => `${formatSvgNumber(px)},${formatSvgNumber(py)}`).join(' ')
        const area = tag === 'polygon' ? polygonShoelaceArea(pts) : 0
        return {
          geomAttrs: ` points="${ptsText}"`,
          localArea: area,
          validGeometry: true
        }
      }
      case 'text':
      case 'tspan': {
        let attrsStr = ''
        const x = parseFiniteLength(flat.get('x'))
        const y = parseFiniteLength(flat.get('y'))
        const dx = parseFiniteLength(flat.get('dx'))
        const dy = parseFiniteLength(flat.get('dy'))
        const fontSize = parseFiniteLength(flat.get('font-size'))
        if (x !== null) attrsStr += fmtAttr('x', x)
        if (y !== null) attrsStr += fmtAttr('y', y)
        if (dx !== null) attrsStr += fmtAttr('dx', dx)
        if (dy !== null) attrsStr += fmtAttr('dy', dy)
        if (fontSize !== null && fontSize > 0) attrsStr += fmtAttr('font-size', fontSize)
        const fw = flat.get('font-weight')?.trim().toLowerCase()
        if (
          fw &&
          (['normal', 'bold', 'bolder', 'lighter'].includes(fw) || /^[1-9]00$/.test(fw))
        ) {
          attrsStr += ` font-weight="${fw}"`
        }
        const anchor = flat.get('text-anchor')?.trim().toLowerCase()
        if (anchor && ['start', 'middle', 'end'].includes(anchor)) {
          attrsStr += ` text-anchor="${anchor}"`
        }
        const baseline = flat.get('dominant-baseline')?.trim().toLowerCase()
        if (
          baseline &&
          [
            'auto',
            'central',
            'middle',
            'hanging',
            'alphabetic',
            'ideographic',
            'text-before-edge',
            'text-after-edge'
          ].includes(baseline)
        ) {
          attrsStr += ` dominant-baseline="${baseline}"`
        }
        return { geomAttrs: attrsStr, localArea: 0, validGeometry: true }
      }
      default:
        return { geomAttrs: '', localArea: 0, validGeometry: false }
    }
  }

  const collectClipPaths = (node: RawAstNode) => {
    if (node.tag === 'clipPath') {
      const origId = node.attrs.get('id')?.trim()
      if (origId && !clipIdMap.has(origId)) {
        const childTags: string[] = []
        for (const ch of node.children) {
          if (!CLIP_CHILD_TAGS.has(ch.tag)) continue
          const chFlat = flattenAndFilterNodeAttrs(ch.attrs, addWarning)
          const { geomAttrs, validGeometry } = serializeGeometryAttrs(ch.tag, chFlat)
          if (!validGeometry) continue
          const tf = sanitizeSvgTransform(chFlat.get('transform'), addWarning)
          const tfAttr = tf ? ` transform="${tf}"` : ''
          if (ch.tag === 'text') {
            const safeTxt = sanitizeSvgText(decodeXmlEntities(ch.textParts.join(''))).trim()
            if (safeTxt) childTags.push(`<text${geomAttrs}${tfAttr}>${safeTxt}</text>`)
          } else {
            childTags.push(`<${ch.tag}${geomAttrs}${tfAttr}/>`)
          }
        }
        if (childTags.length > 0) {
          const safeId = `dx_c${++clipSeq}`
          clipIdMap.set(origId, safeId)
          cleanClipDefs.push(`<clipPath id="${safeId}">${childTags.join('')}</clipPath>`)
        }
      }
      return
    }
    for (const ch of node.children) {
      collectClipPaths(ch)
    }
  }
  collectClipPaths(svgRoot)

  const extractedPorts: CustomSymbolPort[] = []
  let visiblePrimitiveCount = 0
  let keptElementCount = 1 // 含根 <svg>

  const resolvePresentationAttrs = (
    tag: string,
    flat: ReadonlyMap<string, string>,
    inherited: InheritedPaint,
    localArea: number,
    worldMat: Mat2D
  ): {
    attrsText: string
    nextInherited: InheritedPaint
    hasVisiblePaint: boolean
  } => {
    const rawOpacity = parseOpacityValue(flat.get('opacity'))
    const localOpacity = rawOpacity ?? 1
    const effectiveOpacity = inherited.opacity * localOpacity

    let fillVal: string | undefined
    let strokeVal: string | undefined

    if (flat.has('stroke')) {
      strokeVal = normalizeSinglePaintColor(
        flat.get('stroke')!,
        adaptDualTheme,
        gradientColors,
        DEFAULT_ENGINEERING_STROKE,
        addWarning
      )
    }
    const effectiveStroke = strokeVal ?? inherited.stroke

    if (flat.has('fill')) {
      const fillFallback =
        effectiveStroke && effectiveStroke !== 'none' ? 'none' : DEFAULT_ENGINEERING_STROKE
      fillVal = normalizeSinglePaintColor(
        flat.get('fill')!,
        adaptDualTheme,
        gradientColors,
        fillFallback,
        addWarning
      )
    }

    let effectiveFill = fillVal ?? inherited.fill

    const isGeometryLeaf =
      tag === 'path' ||
      tag === 'rect' ||
      tag === 'circle' ||
      tag === 'ellipse' ||
      tag === 'line' ||
      tag === 'polyline' ||
      tag === 'polygon' ||
      tag === 'text' ||
      tag === 'tspan'

    if (isGeometryLeaf) {
      if (tag === 'line') {
        if (!effectiveStroke) {
          strokeVal = adaptDualTheme ? DEFAULT_ENGINEERING_STROKE : '#000000'
        }
      } else if (!effectiveFill) {
        if (!effectiveStroke || effectiveStroke === 'none') {
          // 无色默认纯黑图标：按 adaptDualTheme 显式赋 #254F82 或 #000000
          fillVal = adaptDualTheme ? DEFAULT_ENGINEERING_STROKE : '#000000'
          effectiveFill = fillVal
        } else if (tag !== 'text' && tag !== 'tspan') {
          // 显式指定了 stroke 但省略了 fill 的几何线框：显式补 fill="none"，杜绝浏览器默认黑底无法随夜间主题改色
          fillVal = 'none'
          effectiveFill = 'none'
        }
      }
    }

    const finalFill = tag === 'line' ? 'none' : (effectiveFill ?? (adaptDualTheme ? DEFAULT_ENGINEERING_STROKE : '#000000'))
    const finalStroke = strokeVal ?? inherited.stroke ?? 'none'

    const isClosedShape =
      tag === 'rect' ||
      tag === 'circle' ||
      tag === 'ellipse' ||
      tag === 'polygon' ||
      (tag === 'path' && localArea > 0)

    const detScale = Math.abs(worldMat[0] * worldMat[3] - worldMat[1] * worldMat[2]) || 1
    const worldAreaRatio = (localArea * detScale) / vbArea
    const explicitSurface = flat.get('data-fill-role')?.trim().toLowerCase() === 'surface'
    const autoSurface =
      isClosedShape &&
      finalFill !== 'none' &&
      (explicitSurface ||
        (adaptDualTheme && worldAreaRatio >= 0.2 && isLightLowSaturationFill(finalFill)))

    let attrsText = ''
    if (autoSurface) {
      attrsText += ' data-fill-role="surface"'
    }
    if (fillVal !== undefined) {
      attrsText += fmtAttr('fill', fillVal)
    } else if (autoSurface) {
      attrsText += fmtAttr('fill', finalFill)
    }
    if (strokeVal !== undefined) {
      attrsText += fmtAttr('stroke', strokeVal)
    }

    const sw = parseFiniteLength(flat.get('stroke-width'))
    if (sw !== null && sw >= 0) attrsText += fmtAttr('stroke-width', sw)

    const linecap = flat.get('stroke-linecap')?.trim().toLowerCase()
    if (linecap && ['butt', 'round', 'square'].includes(linecap)) {
      attrsText += ` stroke-linecap="${linecap}"`
    }
    const linejoin = flat.get('stroke-linejoin')?.trim().toLowerCase()
    if (linejoin && ['miter', 'round', 'bevel'].includes(linejoin)) {
      attrsText += ` stroke-linejoin="${linejoin}"`
    }
    const miter = parseFiniteLength(flat.get('stroke-miterlimit'))
    if (miter !== null && miter > 0) attrsText += fmtAttr('stroke-miterlimit', miter)

    const dashRaw = flat.get('stroke-dasharray')?.trim()
    if (dashRaw) {
      if (dashRaw.toLowerCase() === 'none') {
        attrsText += ' stroke-dasharray="none"'
      } else {
        const dashNums = dashRaw
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number)
        if (dashNums.length > 0 && dashNums.every(n => Number.isFinite(n) && n >= 0 && n <= 1e5)) {
          attrsText += ` stroke-dasharray="${dashNums.map(formatSvgNumber).join(' ')}"`
        }
      }
    }
    const dashOffset = parseFiniteLength(flat.get('stroke-dashoffset'))
    if (dashOffset !== null) attrsText += fmtAttr('stroke-dashoffset', dashOffset)

    const fillRule = flat.get('fill-rule')?.trim().toLowerCase()
    if (fillRule && (fillRule === 'evenodd' || fillRule === 'nonzero')) {
      attrsText += ` fill-rule="${fillRule}"`
    }

    if (rawOpacity !== null && rawOpacity < 1) {
      attrsText += fmtAttr('opacity', rawOpacity)
    }
    const fillOpacity = parseOpacityValue(flat.get('fill-opacity'))
    if (fillOpacity !== null && fillOpacity < 1) {
      attrsText += fmtAttr('fill-opacity', fillOpacity)
    }
    const strokeOpacity = parseOpacityValue(flat.get('stroke-opacity'))
    if (strokeOpacity !== null && strokeOpacity < 1) {
      attrsText += fmtAttr('stroke-opacity', strokeOpacity)
    }

    const rawClip = flat.get('clip-path')
    if (rawClip) {
      const origClipId = extractUrlFragmentId(rawClip)
      const mappedClipId = origClipId ? clipIdMap.get(origClipId) : undefined
      if (mappedClipId) {
        attrsText += ` clip-path="url(#${mappedClipId})"`
      } else {
        addWarning('已忽略未匹配到本地安全裁剪路径的 clip-path 属性')
      }
    }

    const tf = sanitizeSvgTransform(flat.get('transform'), addWarning)
    if (tf) {
      attrsText += ` transform="${tf}"`
    }

    const fillVisible =
      tag !== 'line' &&
      finalFill !== 'none' &&
      (fillOpacity === null || fillOpacity > 1e-4)
    const strokeVisible =
      finalStroke !== 'none' &&
      (sw === null || sw > 1e-4) &&
      (strokeOpacity === null || strokeOpacity > 1e-4)

    return {
      attrsText,
      nextInherited: {
        fill: fillVal ?? inherited.fill,
        stroke: strokeVal ?? inherited.stroke,
        opacity: effectiveOpacity
      },
      hasVisiblePaint: effectiveOpacity > 1e-4 && (fillVisible || strokeVisible)
    }
  }

  const walkRenderNode = (
    node: RawAstNode,
    parentMat: Mat2D,
    inherited: InheritedPaint
  ): string => {
    if (node.tag === 'defs' || node.tag === 'clipPath') return ''

    const flat = flattenAndFilterNodeAttrs(node.attrs, addWarning)
    const cleanTf = sanitizeSvgTransform(flat.get('transform'))
    const currentMat = cleanTf ? multiplyMat2D(parentMat, parseSvgTransform(cleanTf)) : parentMat

    // 兼容旧版图元：自动提取 fill="#4F4F4F" 的小标记圆作为候选端口并隐藏该圆
    const marker = isLegacyPortMarkerNode(node, flat, vbW, vbH)
    if (marker) {
      if (extractedPorts.length < MAX_SYMBOL_PORTS) {
        const [ux, uy] = applyMat2D(currentMat, marker.cx, marker.cy)
        const rx = round6(clamp01((ux - minX) / vbW))
        const ry = round6(clamp01((uy - minY) / vbH))
        const dir = findNearestEdge(rx, ry, baseSize)
        const slot = findNearestOpenPortSlot(extractedPorts, { rx, ry, dir }, baseSize, 16)
        if (slot && !hasPortCollision(extractedPorts, slot, baseSize)) {
          extractedPorts.push({
            rx: slot.rx,
            ry: slot.ry,
            name: allocateNextPortName(extractedPorts),
            dir
          })
        }
      }
      return ''
    }

    if (node.tag === 'g') {
      const { attrsText, nextInherited } = resolvePresentationAttrs(
        'g',
        flat,
        inherited,
        0,
        currentMat
      )
      const childStrings: string[] = []
      for (const ch of node.children) {
        const rendered = walkRenderNode(ch, currentMat, nextInherited)
        if (rendered) childStrings.push(rendered)
      }
      if (childStrings.length === 0) return ''
      keptElementCount += 1
      return `<g${attrsText}>${childStrings.join('')}</g>`
    }

    const { geomAttrs, localArea, validGeometry } = serializeGeometryAttrs(node.tag, flat)
    if (!validGeometry) return ''

    const { attrsText, nextInherited, hasVisiblePaint } = resolvePresentationAttrs(
      node.tag,
      flat,
      inherited,
      localArea,
      currentMat
    )

    if (node.tag === 'text' || node.tag === 'tspan') {
      const innerParts: string[] = []
      const directText = sanitizeSvgText(decodeXmlEntities(node.textParts.join('')))
        .replace(/\s+/g, ' ')
        .trim()
      if (directText) innerParts.push(directText)
      for (const ch of node.children) {
        if (ch.tag === 'tspan') {
          const renderedTspan = walkRenderNode(ch, currentMat, nextInherited)
          if (renderedTspan) innerParts.push(renderedTspan)
        }
      }
      if (innerParts.length === 0) return ''
      if (hasVisiblePaint) visiblePrimitiveCount += 1
      keptElementCount += 1
      return `<${node.tag}${geomAttrs}${attrsText}>${innerParts.join('')}</${node.tag}>`
    }

    if (hasVisiblePaint) {
      visiblePrimitiveCount += 1
    }
    keptElementCount += 1
    return `<${node.tag}${geomAttrs}${attrsText}/>`
  }

  // 处理根 <svg> 上可能挂的全局默认 fill/stroke/stroke-width/stroke-linecap/stroke-linejoin
  const rootCopyForGroup = new Map<string, string>()
  for (const key of [
    'fill',
    'stroke',
    'stroke-width',
    'stroke-linecap',
    'stroke-linejoin',
    'stroke-dasharray',
    'opacity',
    'fill-opacity',
    'stroke-opacity',
    'fill-rule',
    'font-size',
    'font-weight',
    'text-anchor'
  ]) {
    if (rootFlatAttrs.has(key)) {
      rootCopyForGroup.set(key, rootFlatAttrs.get(key)!)
    }
  }
  const hasOriginOffset = Math.abs(minX) > 1e-6 || Math.abs(minY) > 1e-6
  if (hasOriginOffset) {
    rootCopyForGroup.set(
      'transform',
      `translate(${formatSvgNumber(-minX)} ${formatSvgNumber(-minY)})`
    )
  }

  const rootPaint = resolvePresentationAttrs('g', rootCopyForGroup, { opacity: 1 }, 0, IDENTITY_MAT)

  const bodyParts: string[] = []
  for (const ch of svgRoot.children) {
    const rendered = walkRenderNode(ch, IDENTITY_MAT, rootPaint.nextInherited)
    if (rendered) bodyParts.push(rendered)
  }

  if (visiblePrimitiveCount === 0 || bodyParts.length === 0) {
    throwSvgError(
      'SVG_EMPTY_GEOMETRY',
      '净化后未包含任何可见的矢量几何图形，请检查 SVG 是否仅含空节点或不支持的元素'
    )
  }

  const defsBlock = cleanClipDefs.length > 0 ? `<defs>${cleanClipDefs.join('')}</defs>` : ''
  let innerContent = bodyParts.join('')
  if (rootPaint.attrsText) {
    keptElementCount += 1
    innerContent = `<g${rootPaint.attrsText}>${innerContent}</g>`
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${formatSvgNumber(baseSize[0])}" height="${formatSvgNumber(baseSize[1])}"` +
    ` viewBox="0 0 ${formatSvgNumber(vbW)} ${formatSvgNumber(vbH)}">` +
    `${defsBlock}${innerContent}</svg>`

  const svgSrc = encodeSvgDataUri(svg)
  const byteLength = utf8ByteLength(svgSrc)
  if (svgSrc.length > MAX_SYMBOL_SVG_BYTES || byteLength > MAX_SYMBOL_SVG_BYTES) {
    throwSvgError(
      'SVG_TOO_LARGE',
      `净化后的图元 SVG 体积（${(byteLength / 1024).toFixed(1)} KB）超过 64 KB 上限，请在矢量工具中简化锚点路径后重试`,
      'size'
    )
  }

  // 出口强制自检：确保 100% 满足 document.ts 未修改的 validateImage() 沙箱规则
  checkImage(svgSrc)

  return {
    svg,
    svgSrc,
    baseSize,
    viewBox: [0, 0, Number(formatSvgNumber(vbW)), Number(formatSvgNumber(vbH))],
    extractedPorts,
    warnings: Array.from(warningSet),
    byteLength,
    elementCount: keptElementCount
  }
}

export const sanitizeImportedSvg = sanitizeExternalSvg

function computeBadgeFontSize(safeLabel: string, availableWidth: number, maxFont: number): number {
  const glyphs = Array.from(safeLabel)
  if (glyphs.length === 0) return maxFont
  const emUnits = glyphs.reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 1.04 : 0.65), 0)
  return Math.max(7.5, Math.min(maxFont, availableWidth / Math.max(1, emUnits)))
}

function parseRootViewBoxDims(svg: string): [number, number] {
  const vbMatch = /\bviewBox="([^"]+)"/i.exec(svg)
  if (vbMatch) {
    const nums = vbMatch[1].trim().split(/[\s,]+/).map(Number)
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      return [nums[2], nums[3]]
    }
  }
  const wMatch = /\bwidth="([0-9.]+)"/i.exec(svg)
  const hMatch = /\bheight="([0-9.]+)"/i.exec(svg)
  const w = wMatch ? Number(wMatch[1]) : 80
  const h = hMatch ? Number(hMatch[1]) : 80
  return [w > 0 ? w : 80, h > 0 ? h : 80]
}

/**
 * 供内置图元「以此定制」与外部导入纯矢量 SVG 轻量改主色、改底面色、调基准尺寸及叠加短位号标签（<=16 字）。
 * 出口强制过 checkImage() 自检。
 */
export function restylePureVectorSvg(
  baseSvgSrc: string,
  opts: RestylePureVectorSvgOptions = {}
): string {
  if (typeof baseSvgSrc !== 'string' || !baseSvgSrc.trim()) {
    throwSvgError('INVALID_SVG_SRC', '待定制的图元 SVG 数据不能为空')
  }

  if (opts.strokeColor !== undefined && !HEX6_COLOR_RE.test(opts.strokeColor)) {
    throwSvgError('INVALID_STROKE_COLOR', '定制描边主色必须为 6 位十六进制颜色（如 #254F82）')
  }
  if (
    opts.surfaceFillColor !== undefined &&
    opts.surfaceFillColor !== 'none' &&
    !HEX6_COLOR_RE.test(opts.surfaceFillColor)
  ) {
    throwSvgError('INVALID_SURFACE_COLOR', '定制底面填充色必须为 none 或 6 位十六进制颜色')
  }

  let svg: string
  const trimmedInput = baseSvgSrc.trim()
  if (trimmedInput.startsWith('data:image/svg+xml')) {
    checkImage(trimmedInput)
    const decoded = decodeSvgDataUri(trimmedInput)
    if (!decoded) {
      throwSvgError('INVALID_SVG_ENCODING', '无法解码待定制的 SVG Data URI', 'encoding')
    }
    svg = decoded.trim()
  } else {
    svg = sanitizeExternalSvg(trimmedInput).svg
  }

  // 先移除前次定制叠加的位号组，支持幂等反复修改位号与颜色
  svg = svg.replace(/<g\s+data-dx-badge="1">[\s\S]*?<\/g>/g, '')

  let detectedStroke: string = opts.strokeColor ?? DEFAULT_ENGINEERING_STROKE
  let detectedSurface: string = opts.surfaceFillColor ?? DEFAULT_TEMPLATE_SURFACE_COLOR

  // 标签级重写主色、surface 底面色与根宽高
  svg = svg.replace(/<[a-zA-Z][\w:-]*\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, tag => {
    if (/^<svg\b/i.test(tag)) {
      let rootTag = tag
      if (opts.baseSize) {
        const nextW = formatSvgNumber(clampTemplateDimension(opts.baseSize.width))
        const nextH = formatSvgNumber(clampTemplateDimension(opts.baseSize.height))
        rootTag = /\bwidth="/i.test(rootTag)
          ? rootTag.replace(/\bwidth="[^"]*"/i, `width="${nextW}"`)
          : rootTag.replace(/^<svg\b/i, `<svg width="${nextW}"`)
        rootTag = /\bheight="/i.test(rootTag)
          ? rootTag.replace(/\bheight="[^"]*"/i, `height="${nextH}"`)
          : rootTag.replace(/^<svg\b/i, `<svg height="${nextH}"`)
      }
      if (opts.strokeColor) {
        rootTag = rootTag.replace(
          /\bstroke=(["'])([^"']+)\1/gi,
          (full, q: string, val: string) =>
            val.trim().toLowerCase() === 'none' ? full : `stroke=${q}${opts.strokeColor}${q}`
        )
      }
      return rootTag
    }

    const isSurface = /\bdata-fill-role\s*=\s*["']surface["']/i.test(tag)
    let nextTag = tag

    if (!opts.strokeColor) {
      const existingStroke = /\bstroke=["'](#[0-9a-fA-F]{6})["']/i.exec(nextTag)
      if (existingStroke) detectedStroke = existingStroke[1]
    }
    if (!opts.surfaceFillColor && isSurface) {
      const existingSurf = /\bfill=["'](#[0-9a-fA-F]{6})["']/i.exec(nextTag)
      if (existingSurf) detectedSurface = existingSurf[1]
    }

    if (opts.strokeColor) {
      nextTag = nextTag.replace(
        /\bstroke=(["'])([^"']+)\1/gi,
        (full, q: string, val: string) => {
          const v = val.trim().toLowerCase()
          if (!v || v === 'none' || v === 'transparent') return full
          return `stroke=${q}${opts.strokeColor}${q}`
        }
      )
      if (!isSurface) {
        nextTag = nextTag.replace(
          /\bfill=(["'])([^"']+)\1/gi,
          (full, q: string, val: string) => {
            const v = val.trim().toLowerCase()
            if (!v || v === 'none' || v === 'transparent') return full
            return `fill=${q}${opts.strokeColor}${q}`
          }
        )
      }
    }

    if (opts.surfaceFillColor !== undefined && isSurface) {
      nextTag = nextTag.replace(
        /\bfill=(["'])([^"']+)\1/gi,
        (_, q: string) => `fill=${q}${opts.surfaceFillColor}${q}`
      )
    }

    return nextTag
  })

  const safeBadge = normalizeTemplateLabel(opts.badgeLabel)
  if (safeBadge) {
    const [vbW, vbH] = parseRootViewBoxDims(svg)
    const badgeStroke = opts.strokeColor ?? detectedStroke
    const pillFill =
      opts.surfaceFillColor && opts.surfaceFillColor !== 'none'
        ? opts.surfaceFillColor
        : detectedSurface !== 'none'
          ? detectedSurface
          : DEFAULT_TEMPLATE_SURFACE_COLOR

    const maxFont = Math.max(8, Math.min(12.5, Math.min(vbW, vbH) * 0.16))
    const maxPillW = Math.max(16, vbW - 8)
    const fontSize = computeBadgeFontSize(safeBadge, maxPillW - 6, maxFont)
    const estTextW = Array.from(safeBadge).reduce(
      (sum, ch) => sum + (ch.charCodeAt(0) > 255 ? fontSize * 1.04 : fontSize * 0.65),
      0
    )
    const pillW = Math.min(maxPillW, Math.max(fontSize * 1.6, estTextW + 7))
    const pillH = Math.max(11, fontSize + 4)
    const cx = vbW / 2
    // 放置在底部偏内侧安全区，避开上下边端口（y=0 / y=vbH）
    const cy = Math.min(vbH - pillH / 2 - 5, Math.max(pillH / 2 + 5, vbH * 0.74))
    const px = cx - pillW / 2
    const py = cy - pillH / 2
    const f = formatSvgNumber

    const badgeGroup =
      `<g data-dx-badge="1">` +
      `<rect x="${f(px)}" y="${f(py)}" width="${f(pillW)}" height="${f(pillH)}" rx="2.5" ry="2.5"` +
      ` data-fill-role="surface" fill="${pillFill}" stroke="${badgeStroke}" stroke-width="1"/>` +
      `<text x="${f(cx)}" y="${f(cy)}" fill="${badgeStroke}" stroke="none"` +
      ` font-size="${f(fontSize)}" font-weight="600" font-family="${SAFE_BADGE_FONT}"` +
      ` text-anchor="middle" dominant-baseline="central">${safeBadge}</text>` +
      `</g>`

    const closeIdx = svg.toLowerCase().lastIndexOf('</svg>')
    if (closeIdx < 0) {
      throwSvgError('SVG_MISSING_CLOSE', '待定制 SVG 缺少闭合 </svg> 标签')
    }
    svg = svg.slice(0, closeIdx) + badgeGroup + svg.slice(closeIdx)
  }

  const outSrc = encodeSvgDataUri(svg)
  if (outSrc.length > MAX_SYMBOL_SVG_BYTES || utf8ByteLength(outSrc) > MAX_SYMBOL_SVG_BYTES) {
    throwSvgError('SVG_TOO_LARGE', '定制后的图元 SVG 超过 64 KB 上限', 'size')
  }
  checkImage(outSrc)
  return outSrc
}
