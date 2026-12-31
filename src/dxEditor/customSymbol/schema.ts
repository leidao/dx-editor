import { Group, Img, type IObject } from '@/dxCanvas'
import { isPortDir, type PortDir } from '@/dxEditor/wireConnections'
import { checkImage } from '@/monitor/document'
import {
  DiagnosticCollector,
  ImportDiagnosticError,
  joinPath,
  parseJsonWithDiagnostics
} from '@/monitor/importDiagnostics'
import { newId, type Drawing } from '@/monitor/model'

export type { PortDir }
export { isPortDir }

export const CUSTOM_SYMBOL_PACK_FORMAT = 'dx-custom-symbols' as const
export const CUSTOM_SYMBOL_PACK_VERSION = 1 as const

export const MAX_CUSTOM_SYMBOLS = 200
export const MAX_SYMBOL_SVG_BYTES = 64 * 1024
export const MAX_SYMBOL_PORTS = 32
export const MAX_PACK_BYTES = 2 * 1024 * 1024
export const MAX_LIBRARY_BYTES = 1.5 * 1024 * 1024
export const MAX_BASE_SIZE = 4096
export const MIN_PORT_DISTANCE_PX = 6

export const MAX_SYMBOL_NAME_LENGTH = 64
export const MAX_SYMBOL_CATEGORY_LENGTH = 32
export const MAX_SYMBOL_KEYWORDS = 24
export const MAX_SYMBOL_KEYWORD_LENGTH = 32
export const MAX_PORT_NAME_LENGTH = 32
export const MAX_TEMPLATE_LABEL_LENGTH = 16

export const HEX6_COLOR_RE = /^#[0-9a-fA-F]{6}$/
export const DEFAULT_ENGINEERING_STROKE = '#254F82' as const
export const DEFAULT_TEMPLATE_SURFACE_COLOR = '#FBF9F4' as const

export const TEMPLATE_KINDS = [
  'rect',
  'circle',
  'meter',
  'valve',
  'pump',
  'breaker',
  'transformer',
  'busblock'
] as const

export type TemplateKind = (typeof TEMPLATE_KINDS)[number]

export type SymbolTemplateSpec = {
  kind: TemplateKind
  /** 去除换行与控制字符后 <= 16 字 */
  label?: string
  /** 严格匹配 /^#[0-9a-fA-F]{6}$/ */
  strokeColor: string
  /** 'none' 或 /^#[0-9a-fA-F]{6}$/ */
  fillColor: string
}

export type SymbolCategoryPath = {
  group: string
  subgroup?: string
}

export type ExtractedSymbolCategory = {
  category: string
  displayName: string
  group: string
  subgroup?: string
}

export type CustomSymbolPort = {
  /** 相对于 baseSize[0] 的归一化 X 坐标 [0, 1] */
  rx: number
  /** 相对于 baseSize[1] 的归一化 Y 坐标 [0, 1] */
  ry: number
  name?: string
  dir?: PortDir
}

export type CustomSymbolDef = {
  id: string
  name: string
  category: string
  keywords: string[]
  baseSize: [number, number]
  svgSrc: string
  ports: CustomSymbolPort[]
  template?: SymbolTemplateSpec
  updatedAt: number
}

export type CustomSymbolPack = {
  format: typeof CUSTOM_SYMBOL_PACK_FORMAT
  version: typeof CUSTOM_SYMBOL_PACK_VERSION
  symbols: CustomSymbolDef[]
}

const textEncoder = new TextEncoder()

const UNSAFE_KEYS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  ...Object.getOwnPropertyNames(Object.prototype)
])

const ALLOWED_DEF_KEYS = [
  'id',
  'name',
  'category',
  'keywords',
  'baseSize',
  'svgSrc',
  'ports',
  'template',
  'updatedAt'
]

const ALLOWED_PORT_KEYS = ['rx', 'ry', 'name', 'dir']
const ALLOWED_TEMPLATE_KEYS = ['kind', 'label', 'strokeColor', 'fillColor']
const ALLOWED_PACK_KEYS = ['format', 'version', 'symbols']

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength
}

export function round3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function round6(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function formatSvgNumber(value: number): string {
  if (!Number.isFinite(value)) return '0'
  const rounded = Math.abs(value) < 1e-6 ? 0 : Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

export function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

export function isTemplateKind(value: unknown): value is TemplateKind {
  return typeof value === 'string' && (TEMPLATE_KINDS as readonly string[]).includes(value)
}

function stripCategoryControlChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f)) {
      out += raw[i]
    } else {
      out += ' '
    }
  }
  return out
}

/**
 * 规范化图元分类斜杠路径：
 * - 合并连续 `/`、去除每段首尾空白；
 * - 最多识别两级（`一级分组/二级子组`，超过两级的后续段安全合并入二级）；
 * - 保持总长 <= 32 字符。
 */
export function normalizeSymbolCategory(raw: string): string {
  if (typeof raw !== 'string') return ''
  const parts = stripCategoryControlChars(raw)
    .split(/\/+/)
    .map(seg => seg.trim())
    .filter(Boolean)
  if (parts.length === 0) return ''
  if (parts.length === 1) {
    return parts[0].slice(0, MAX_SYMBOL_CATEGORY_LENGTH)
  }
  const first = parts[0]
  const second = parts.slice(1).join('·')
  if (first.length + 1 + second.length <= MAX_SYMBOL_CATEGORY_LENGTH) {
    return `${first}/${second}`
  }
  const preferredFirstMax = Math.max(16, MAX_SYMBOL_CATEGORY_LENGTH - 1 - second.length)
  const safeFirstLen = Math.min(first.length, preferredFirstMax, MAX_SYMBOL_CATEGORY_LENGTH - 2)
  const safeFirst = first.slice(0, Math.max(1, safeFirstLen))
  const remain = MAX_SYMBOL_CATEGORY_LENGTH - 1 - safeFirst.length
  if (remain <= 0) {
    return first.slice(0, MAX_SYMBOL_CATEGORY_LENGTH)
  }
  const safeSecond = second.slice(0, remain).trim()
  return safeSecond ? `${safeFirst}/${safeSecond}` : safeFirst
}

/**
 * 将分类字符串拆解为最多两级结构 `{ group, subgroup? }`。
 */
export function splitSymbolCategoryPath(category: string): SymbolCategoryPath {
  const normalized = normalizeSymbolCategory(category)
  if (!normalized) {
    return { group: '我的图元' }
  }
  const slashIdx = normalized.indexOf('/')
  if (slashIdx < 0) {
    return { group: normalized }
  }
  const group = normalized.slice(0, slashIdx)
  const subgroup = normalized.slice(slashIdx + 1)
  return subgroup ? { group, subgroup } : { group }
}

/**
 * 当 category 为空或默认 `'自定义'` / `'我的图元'` 且 name 含 `/`（如 `电力/断路器`）时，自动提取斜杠分组与短名称。
 */
export function extractCategoryFromName(name: string, category: string): ExtractedSymbolCategory {
  const normalizedCat = normalizeSymbolCategory(category)
  const isDefaultCategory =
    !normalizedCat || normalizedCat === '我的图元' || normalizedCat === '自定义'
  const cleanedName = typeof name === 'string' ? stripCategoryControlChars(name).trim() : ''

  if (isDefaultCategory && cleanedName.includes('/')) {
    const segments = cleanedName
      .split(/\/+/)
      .map(seg => seg.trim())
      .filter(Boolean)
    if (segments.length >= 2) {
      const leafName = segments[segments.length - 1]
      const extractedCat = normalizeSymbolCategory(segments.slice(0, -1).join('/'))
      if (extractedCat) {
        const split = splitSymbolCategoryPath(extractedCat)
        return {
          category: extractedCat,
          displayName: leafName,
          ...split
        }
      }
    }
  }

  const effectiveCat = normalizedCat || '我的图元'
  const split = splitSymbolCategoryPath(effectiveCat)
  return {
    category: effectiveCat,
    displayName: cleanedName || '自定义图元',
    ...split
  }
}

export function isValidSymbolId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    Boolean(id.trim()) &&
    id.length <= 128 &&
    !UNSAFE_KEYS.has(id) &&
    !hasControlChars(id)
  )
}

export function createCustomSymbolId(existingIds?: ReadonlySet<string>): string {
  let candidate = newId('sym')
  while (existingIds?.has(candidate)) {
    candidate = newId('sym')
  }
  return candidate
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function checkObjectFields(
  value: unknown,
  allowed: readonly string[],
  label: string,
  path: string,
  collector: DiagnosticCollector
): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    collector.add(path, 'EXPECTED_OBJECT', `${label}应为对象`)
    return false
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) {
    collector.add(path, 'UNSAFE_KEY', `${label}原型链已被篡改，禁止导入`)
    return false
  }
  let ok = true
  for (const key of Object.getOwnPropertyNames(value)) {
    if (collector.full) break
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      collector.add(joinPath(path, key), 'UNSAFE_KEY', `${label}包含不安全的保留字段「${key}」`)
      ok = false
    } else if (!allowed.includes(key)) {
      collector.add(joinPath(path, key), 'UNKNOWN_FIELD', `${label}包含不支持的字段「${key}」`)
      ok = false
    }
  }
  return ok
}

const SVG_DATA_URI_RE = /^data:image\/svg\+xml(?:;charset=utf-8)?(?:;base64)?,/i
const BITMAP_DATA_URI_RE = /^data:image\/(?:png|jpeg|gif|webp)\b/i

function validateSvgSource(svgSrc: unknown, path: string, collector: DiagnosticCollector): svgSrc is string {
  if (typeof svgSrc !== 'string' || !svgSrc) {
    collector.add(path, 'INVALID_SVG_SRC', '自定义图元缺少内嵌 SVG 数据')
    return false
  }
  if (BITMAP_DATA_URI_RE.test(svgSrc)) {
    collector.add(path, 'BITMAP_DISGUISE', '自定义图元仅允许纯矢量 SVG，禁止使用位图伪装')
    return false
  }
  if (!SVG_DATA_URI_RE.test(svgSrc)) {
    collector.add(path, 'UNSUPPORTED_IMAGE_SRC', '自定义图元必须为内嵌 data:image/svg+xml 矢量数据，禁止外部地址')
    return false
  }
  if (svgSrc.length > MAX_SYMBOL_SVG_BYTES || utf8ByteLength(svgSrc) > MAX_SYMBOL_SVG_BYTES) {
    collector.add(path, 'SVG_TOO_LARGE', `单个自定义图元 SVG 超过 ${MAX_SYMBOL_SVG_BYTES / 1024} KB 上限`)
    return false
  }
  try {
    checkImage(svgSrc)
    return true
  } catch (error) {
    if (error instanceof ImportDiagnosticError && error.issues.length > 0) {
      for (const issue of error.issues) {
        collector.add(path, issue.code, issue.message)
      }
    } else {
      collector.add(path, 'UNSAFE_SVG', error instanceof Error ? error.message : 'SVG 安全校验未通过')
    }
    return false
  }
}

/**
 * 沙箱校验单个自定义图元定义。
 * - 传入 collector 时把问题收集到 collector，若有错返回 null；
 * - 未传 collector 时校验失败直接抛结构化 ImportDiagnosticError，成功返回深拷贝净化的定义。
 */
export function validateCustomSymbolDef(input: unknown): CustomSymbolDef
export function validateCustomSymbolDef(
  input: unknown,
  collector: DiagnosticCollector,
  basePath?: string
): CustomSymbolDef | null
export function validateCustomSymbolDef(
  input: unknown,
  collector?: DiagnosticCollector,
  basePath = 'symbol'
): CustomSymbolDef | null {
  const localCollector = collector ?? new DiagnosticCollector()
  const startErrorCount = localCollector.issues.length

  if (!checkObjectFields(input, ALLOWED_DEF_KEYS, '自定义图元', basePath, localCollector)) {
    if (!collector) localCollector.throwIfAny('schema')
    if (!isPlainObject(input)) return null
  }

  const raw = input as Record<string, unknown>

  if (!isValidSymbolId(raw.id)) {
    localCollector.add(joinPath(basePath, 'id'), 'INVALID_SYMBOL_ID', '自定义图元 ID 无效')
  }

  if (
    typeof raw.name !== 'string' ||
    !raw.name.trim() ||
    raw.name.length > MAX_SYMBOL_NAME_LENGTH ||
    hasControlChars(raw.name)
  ) {
    localCollector.add(
      joinPath(basePath, 'name'),
      'INVALID_SYMBOL_NAME',
      `自定义图元名称必填且不超过 ${MAX_SYMBOL_NAME_LENGTH} 个字符，不可含控制字符`
    )
  }

  if (
    typeof raw.category !== 'string' ||
    raw.category.length > MAX_SYMBOL_CATEGORY_LENGTH ||
    hasControlChars(raw.category)
  ) {
    localCollector.add(
      joinPath(basePath, 'category'),
      'INVALID_SYMBOL_CATEGORY',
      `自定义图元分类应为不超过 ${MAX_SYMBOL_CATEGORY_LENGTH} 个字符的文本`
    )
  }

  const cleanKeywords: string[] = []
  if (!Array.isArray(raw.keywords) || raw.keywords.length > MAX_SYMBOL_KEYWORDS) {
    localCollector.add(
      joinPath(basePath, 'keywords'),
      'INVALID_SYMBOL_KEYWORDS',
      `自定义图元检索关键词应为不超过 ${MAX_SYMBOL_KEYWORDS} 项的字符串数组`
    )
  } else {
    for (let i = 0; i < raw.keywords.length; i++) {
      if (localCollector.full) break
      const kw = raw.keywords[i]
      if (typeof kw !== 'string' || kw.length > MAX_SYMBOL_KEYWORD_LENGTH || hasControlChars(kw)) {
        localCollector.add(
          joinPath(joinPath(basePath, 'keywords'), i),
          'INVALID_SYMBOL_KEYWORD',
          '自定义图元关键词无效'
        )
      } else if (kw.trim()) {
        cleanKeywords.push(kw.trim())
      }
    }
  }

  let baseW = 0
  let baseH = 0
  const validSize =
    Array.isArray(raw.baseSize) &&
    raw.baseSize.length === 2 &&
    typeof raw.baseSize[0] === 'number' &&
    typeof raw.baseSize[1] === 'number' &&
    Number.isFinite(raw.baseSize[0]) &&
    Number.isFinite(raw.baseSize[1]) &&
    raw.baseSize[0] > 0 &&
    raw.baseSize[0] <= MAX_BASE_SIZE &&
    raw.baseSize[1] > 0 &&
    raw.baseSize[1] <= MAX_BASE_SIZE
  if (!validSize) {
    localCollector.add(
      joinPath(basePath, 'baseSize'),
      'INVALID_BASE_SIZE',
      `自定义图元基准尺寸应为 (0, ${MAX_BASE_SIZE}] 范围内的宽高二元组`
    )
  } else {
    const pair = raw.baseSize as [number, number]
    baseW = round3(pair[0])
    baseH = round3(pair[1])
  }

  validateSvgSource(raw.svgSrc, joinPath(basePath, 'svgSrc'), localCollector)

  const cleanPorts: CustomSymbolPort[] = []
  const portsPath = joinPath(basePath, 'ports')
  if (!Array.isArray(raw.ports) || raw.ports.length > MAX_SYMBOL_PORTS) {
    localCollector.add(
      portsPath,
      'INVALID_PORTS_LIST',
      `自定义图元端口应为不超过 ${MAX_SYMBOL_PORTS} 个的数组`
    )
  } else {
    for (let i = 0; i < raw.ports.length; i++) {
      if (localCollector.full) break
      const portPath = joinPath(portsPath, i)
      const rawPort = raw.ports[i]
      if (!checkObjectFields(rawPort, ALLOWED_PORT_KEYS, '图元端口', portPath, localCollector)) {
        if (!isPlainObject(rawPort)) continue
      }
      const p = rawPort as Record<string, unknown>
      const validRx = typeof p.rx === 'number' && Number.isFinite(p.rx) && p.rx >= 0 && p.rx <= 1
      const validRy = typeof p.ry === 'number' && Number.isFinite(p.ry) && p.ry >= 0 && p.ry <= 1
      if (!validRx) {
        localCollector.add(joinPath(portPath, 'rx'), 'INVALID_PORT_COORD', '端口归一化 rx 坐标应在 [0, 1] 内')
      }
      if (!validRy) {
        localCollector.add(joinPath(portPath, 'ry'), 'INVALID_PORT_COORD', '端口归一化 ry 坐标应在 [0, 1] 内')
      }
      if (
        'name' in p &&
        p.name !== undefined &&
        (typeof p.name !== 'string' || p.name.length > MAX_PORT_NAME_LENGTH || hasControlChars(p.name))
      ) {
        localCollector.add(
          joinPath(portPath, 'name'),
          'INVALID_PORT_NAME',
          `端口名称应为不超过 ${MAX_PORT_NAME_LENGTH} 个字符的文本且不含控制字符`
        )
      }
      if ('dir' in p && p.dir !== undefined && !isPortDir(p.dir)) {
        localCollector.add(
          joinPath(portPath, 'dir'),
          'INVALID_PORT_DIR',
          '端口出线方向只能为 up、right、down 或 left'
        )
      }
      if (validRx && validRy) {
        const cleanPort: CustomSymbolPort = {
          rx: round6(p.rx as number),
          ry: round6(p.ry as number)
        }
        if (typeof p.name === 'string' && p.name.trim() && p.name.length <= MAX_PORT_NAME_LENGTH && !hasControlChars(p.name)) {
          cleanPort.name = p.name.trim()
        }
        if (isPortDir(p.dir)) {
          cleanPort.dir = p.dir
        }
        cleanPorts.push(cleanPort)
      }
    }

    if (validSize && cleanPorts.length >= 2) {
      let tooClose = false
      for (let i = 0; i < cleanPorts.length && !tooClose; i++) {
        for (let j = i + 1; j < cleanPorts.length; j++) {
          const dx = (cleanPorts[i].rx - cleanPorts[j].rx) * baseW
          const dy = (cleanPorts[i].ry - cleanPorts[j].ry) * baseH
          if (Math.hypot(dx, dy) < MIN_PORT_DISTANCE_PX - 1e-6) {
            localCollector.add(
              joinPath(portsPath, j),
              'PORTS_TOO_CLOSE',
              `端口间距不能小于 ${MIN_PORT_DISTANCE_PX} px`
            )
            tooClose = true
            break
          }
        }
      }
    }
  }

  let cleanTemplate: SymbolTemplateSpec | undefined
  if ('template' in raw && raw.template !== undefined) {
    const templatePath = joinPath(basePath, 'template')
    const validObj = checkObjectFields(
      raw.template,
      ALLOWED_TEMPLATE_KEYS,
      '图元模板配置',
      templatePath,
      localCollector
    )
    if (isPlainObject(raw.template)) {
      const tpl = raw.template
      const validKind = isTemplateKind(tpl.kind)
      if (!validKind) {
        localCollector.add(
          joinPath(templatePath, 'kind'),
          'INVALID_TEMPLATE_KIND',
          '图元模板底板类型无效'
        )
      }

      let validLabel = true
      if ('label' in tpl && tpl.label !== undefined) {
        if (
          typeof tpl.label !== 'string' ||
          tpl.label.length > MAX_TEMPLATE_LABEL_LENGTH ||
          hasControlChars(tpl.label) ||
          /[\u0080-\u009f\u2028\u2029]/.test(tpl.label)
        ) {
          localCollector.add(
            joinPath(templatePath, 'label'),
            'INVALID_TEMPLATE_LABEL',
            `图元模板标题不能超过 ${MAX_TEMPLATE_LABEL_LENGTH} 个字符且不可包含换行或控制字符`
          )
          validLabel = false
        }
      }

      const validStroke = typeof tpl.strokeColor === 'string' && HEX6_COLOR_RE.test(tpl.strokeColor)
      if (!validStroke) {
        localCollector.add(
          joinPath(templatePath, 'strokeColor'),
          'INVALID_TEMPLATE_COLOR',
          '图元模板描边主色必须为 6 位十六进制颜色'
        )
      }

      const validFill =
        typeof tpl.fillColor === 'string' &&
        (tpl.fillColor === 'none' || HEX6_COLOR_RE.test(tpl.fillColor))
      if (!validFill) {
        localCollector.add(
          joinPath(templatePath, 'fillColor'),
          'INVALID_TEMPLATE_COLOR',
          '图元模板底面填充色必须为 none 或 6 位十六进制颜色'
        )
      }

      if (validObj && validKind && validLabel && validStroke && validFill) {
        const trimmedLabel = typeof tpl.label === 'string' ? tpl.label.trim() : ''
        cleanTemplate = {
          kind: tpl.kind as TemplateKind,
          ...(trimmedLabel ? { label: trimmedLabel } : {}),
          strokeColor: tpl.strokeColor as string,
          fillColor: tpl.fillColor as string
        }
      }
    }
  }

  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt) || raw.updatedAt < 0) {
    localCollector.add(joinPath(basePath, 'updatedAt'), 'INVALID_UPDATED_AT', '自定义图元更新时间无效')
  }

  if (localCollector.issues.length > startErrorCount) {
    if (!collector) localCollector.throwIfAny('schema')
    return null
  }

  return {
    id: (raw.id as string).trim(),
    name: (raw.name as string).trim(),
    category: normalizeSymbolCategory(raw.category as string),
    keywords: cleanKeywords,
    baseSize: [baseW, baseH],
    svgSrc: raw.svgSrc as string,
    ports: cleanPorts,
    ...(cleanTemplate ? { template: cleanTemplate } : {}),
    updatedAt: raw.updatedAt as number
  }
}

/**
 * 沙箱解析并校验外部导入的自定义图元包文本。
 * 严格遵循：先判字节数 <= 2MB -> JSON 语法解析 -> 禁原型污染键 -> 验 format/version -> 每条 svgSrc 必过 checkImage()。
 */
export function parseCustomSymbolPack(rawText: string): CustomSymbolPack {
  if (typeof rawText !== 'string') {
    const message = '图元包内容应为 JSON 文本'
    throw new ImportDiagnosticError(message, [{ code: 'INVALID_PACK_TEXT', path: '$', message }], 'syntax')
  }
  if (
    rawText.length > MAX_PACK_BYTES ||
    (rawText.length * 3 > MAX_PACK_BYTES && utf8ByteLength(rawText) > MAX_PACK_BYTES)
  ) {
    const message = '自定义图元包超过 2 MB 上限，请拆分后导入'
    throw new ImportDiagnosticError(message, [{ code: 'PACK_TOO_LARGE', path: '$', message }], 'size')
  }

  const parsed = parseJsonWithDiagnostics(rawText)
  const collector = new DiagnosticCollector()

  if (!checkObjectFields(parsed, ALLOWED_PACK_KEYS, '自定义图元包', '$', collector)) {
    if (!isPlainObject(parsed)) {
      collector.throwIfAny('schema')
    }
  }

  const root = parsed as Record<string, unknown>
  if (root.format !== CUSTOM_SYMBOL_PACK_FORMAT) {
    collector.add('format', 'INVALID_PACK_FORMAT', `图元包格式标识应为「${CUSTOM_SYMBOL_PACK_FORMAT}」`)
  }
  if (root.version !== CUSTOM_SYMBOL_PACK_VERSION) {
    collector.add('version', 'UNSUPPORTED_PACK_VERSION', `不支持的图元包版本，当前仅支持版本 ${CUSTOM_SYMBOL_PACK_VERSION}`)
  }

  const symbols: CustomSymbolDef[] = []
  const seenIds = new Set<string>()
  if (!Array.isArray(root.symbols)) {
    collector.add('symbols', 'INVALID_SYMBOLS_ARRAY', '图元包缺少 symbols 数组')
  } else if (root.symbols.length > MAX_CUSTOM_SYMBOLS) {
    collector.add(
      'symbols',
      'TOO_MANY_SYMBOLS',
      `单包最多包含 ${MAX_CUSTOM_SYMBOLS} 个自定义图元`
    )
  } else {
    for (let i = 0; i < root.symbols.length; i++) {
      if (collector.full) break
      const itemPath = joinPath('symbols', i)
      const valid = validateCustomSymbolDef(root.symbols[i], collector, itemPath)
      if (!valid) continue
      if (seenIds.has(valid.id)) {
        collector.add(joinPath(itemPath, 'id'), 'DUPLICATE_SYMBOL_ID', `图元包内存在重复的图元 ID「${valid.id}」`)
        continue
      }
      seenIds.add(valid.id)
      symbols.push(valid)
    }
  }

  collector.throwIfAny('schema')
  return {
    format: CUSTOM_SYMBOL_PACK_FORMAT,
    version: CUSTOM_SYMBOL_PACK_VERSION,
    symbols
  }
}

export const LEGACY_CORE_BUILTIN_SYMBOL_IDS: ReadonlySet<string> = new Set([
  '断路器1', '断路器2', '断路器3', '刀闸', '接地刀闸', '熔断器', '避雷器',
  '两卷变', '三卷变', '双绕组变压器', '三绕组变压器', '站用变',
  '电流互感器', '电压互感器', '电缆终端', '电缆分支箱', '出线箭头',
  '光伏电源', '光伏阵列', '并网逆变器', '风电机组', '储能变流器', '储能电池簇', '充电桩',
  '发电机', '电动机', '负荷',
  '电源', '电池', '电容器', '电抗器', '消弧线圈', '接地'
])

export const EXTENDED_BUILTIN_SYMBOL_IDS: ReadonlySet<string> = new Set([
  '负荷开关', '双电源切换开关', '手车开关', '接触器', '接地变', '隔离变压器', '并网柜',
  '配电箱', '零序电流互感器', '继电器', '多功能电表', '汇流箱', '升压箱变', '柴发机组',
  '调节阀', '止回阀', '离心泵', '换热器', '储罐水箱', '离心风机', '压缩机', '流量计', '压力变送器',
  'PLC 控制器', '变频器', '温度传感器', '液位传感器', '阀门执行器', '声光报警器'
])

export const BUILTIN_SYMBOL_IDS_SET: ReadonlySet<string> = new Set([
  ...LEGACY_CORE_BUILTIN_SYMBOL_IDS,
  ...EXTENDED_BUILTIN_SYMBOL_IDS
])

/**
 * 方案 A：将自定义图元定义实例化为自包含标准 Img 对象。
 * hoverStyle / selectStyle 留空防 3 倍体积与解码闪烁，userData 完整携带 symbolId / portSize / ellipseData。
 * 对既有 33 个核心内置图元保持纯 { x, y } 端口结构以 100% 兼容历史图纸与精确深等测试。
 */
export function instantiateCustomSymbol(
  def: CustomSymbolDef,
  position: [number, number] = [0, 0]
): Img {
  const valid = validateCustomSymbolDef(def)
  const [w, h] = valid.baseSize
  const isLegacyCore = LEGACY_CORE_BUILTIN_SYMBOL_IDS.has(valid.id)
  const ellipseData = valid.ports.map(p => ({
    x: round3(p.rx * w),
    y: round3(p.ry * h),
    ...(!isLegacyCore && p.name ? { name: p.name } : {}),
    ...(!isLegacyCore && p.dir ? { dir: p.dir } : {})
  }))

  const img = new Img({
    name: valid.name,
    src: valid.svgSrc,
    position: [position[0], position[1]],
    offset: [0, 0],
    size: [w, h],
    hoverStyle: {},
    selectStyle: {},
    userData: {
      symbolId: valid.id,
      portSize: [w, h],
      ellipseData
    }
  })
  img.computeBoundsBox(false)
  return img
}

function readNodePair(value: unknown): [number, number] | null {
  if (Array.isArray(value) && value.length === 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])) {
    return [value[0], value[1]]
  }
  if (value && typeof value === 'object' && 'x' in value && 'y' in value) {
    const v = value as { x: unknown; y: unknown }
    if (typeof v.x === 'number' && typeof v.y === 'number' && Number.isFinite(v.x) && Number.isFinite(v.y)) {
      return [v.x, v.y]
    }
  }
  return null
}

/**
 * 扫描当前画布树或图纸对象列表，提取「当前工程图元」去重列表（按 symbolId 去重，不合法项安全跳过）。
 */
export function extractProjectCustomSymbols(
  source: Group | readonly IObject[] | Drawing
): CustomSymbolDef[] {
  const results: CustomSymbolDef[] = []
  const seenIds = new Set<string>()
  const collector = new DiagnosticCollector()

  const inspectItem = (item: IObject) => {
    const isImg = item instanceof Img || item.tag === 'Img'
    if (!isImg) return
    const data = item.userData
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    const symbolId = data.symbolId
    if (!isValidSymbolId(symbolId) || BUILTIN_SYMBOL_IDS_SET.has(symbolId) || seenIds.has(symbolId)) return

    const portSize = readNodePair(data.portSize)
    const imgSize = readNodePair(item.size)
    const rawBase =
      portSize && portSize[0] > 0 && portSize[1] > 0
        ? portSize
        : imgSize && Math.abs(imgSize[0]) > 0 && Math.abs(imgSize[1]) > 0
          ? ([Math.abs(imgSize[0]), Math.abs(imgSize[1])] as [number, number])
          : null
    if (!rawBase || rawBase[0] > MAX_BASE_SIZE || rawBase[1] > MAX_BASE_SIZE) return

    const [baseW, baseH] = [round3(rawBase[0]), round3(rawBase[1])]
    const svgSrc =
      typeof item.style?.src === 'string' && item.style.src
        ? item.style.src
        : typeof item.src === 'string'
          ? item.src
          : ''

    const rawPorts = Array.isArray(data.ellipseData) ? data.ellipseData : []
    if (rawPorts.length > MAX_SYMBOL_PORTS) return
    const ports: CustomSymbolPort[] = []
    for (const pt of rawPorts) {
      if (!pt || typeof pt !== 'object') return
      const x = (pt as Record<string, unknown>).x
      const y = (pt as Record<string, unknown>).y
      if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return
      const rx = Math.max(0, Math.min(1, round6(x / baseW)))
      const ry = Math.max(0, Math.min(1, round6(y / baseH)))
      const port: CustomSymbolPort = { rx, ry }
      const rawName = (pt as Record<string, unknown>).name
      if (typeof rawName === 'string' && rawName.trim() && rawName.length <= MAX_PORT_NAME_LENGTH && !hasControlChars(rawName)) {
        port.name = rawName.trim()
      }
      const rawDir = (pt as Record<string, unknown>).dir
      if (isPortDir(rawDir)) {
        port.dir = rawDir
      }
      ports.push(port)
    }

    const rawName = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '自定义图元'
    const candidate: CustomSymbolDef = {
      id: symbolId.trim(),
      name: rawName.slice(0, MAX_SYMBOL_NAME_LENGTH),
      category: '当前工程',
      keywords: [],
      baseSize: [baseW, baseH],
      svgSrc,
      ports,
      updatedAt: 0
    }

    collector.issues.length = 0
    collector.truncated = false
    const validated = validateCustomSymbolDef(candidate, collector, 'projectSymbol')
    if (!validated) return
    seenIds.add(validated.id)
    results.push(validated)
  }

  const walkArray = (items: readonly IObject[]) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      inspectItem(item)
      if (Array.isArray(item.children)) {
        walkArray(item.children)
      }
    }
  }

  if (source instanceof Group) {
    source.traverse(node => inspectItem(node))
  } else if (Array.isArray(source)) {
    walkArray(source)
  } else if (source && typeof source === 'object' && 'children' in source && Array.isArray(source.children)) {
    walkArray(source.children)
  }

  return results
}
