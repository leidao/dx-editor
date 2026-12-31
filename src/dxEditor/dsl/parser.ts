import {
  getBuiltinSymbolById,
  listBuiltinSymbols
} from '@/dxEditor/customSymbol/builtinSymbols'
import type { CustomSymbolDef, PortDir } from '@/dxEditor/customSymbol/schema'
import {
  MAX_PAGE_NAME_LENGTH,
  type TopologyRoleConfig,
  type TopologyRoleKind
} from '@/monitor/model'

export const MAX_DSL_BYTES = 32 * 1024
export const MAX_DSL_LINES = 300
export const MAX_DSL_NODES = 120
export const MAX_DSL_EDGES = 200
export const MAX_DSL_ISSUES = 50
export const MAX_DSL_ID_LENGTH = 64
export const MAX_DSL_LABEL_LENGTH = 48

export type DslDirection = 'tb' | 'lr'

export type DslIssueCode =
  | 'EMPTY_DSL'
  | 'INPUT_TOO_LARGE'
  | 'TOO_MANY_LINES'
  | 'TOO_MANY_NODES'
  | 'TOO_MANY_EDGES'
  | 'INVALID_PAGE_NAME'
  | 'INVALID_DIRECTION'
  | 'INVALID_NODE_ID'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_SYMBOL'
  | 'UNKNOWN_NODE_REF'
  | 'SELF_LOOP'
  | 'PORT_OUT_OF_RANGE'
  | 'INVALID_PORT_SPEC'
  | 'INVALID_TIE_SYNTAX'
  | 'INVALID_TIE_ENDPOINT'
  | 'INVALID_TIE_SWITCH'
  | 'SYNTAX_ERROR'

export type DslIssue = {
  line: number
  code: DslIssueCode
  message: string
}

export type DslSwitchState = 'open' | 'closed'

export type DslBusDecl = {
  kind: 'bus'
  id: string
  label: string
  voltage?: string
  line: number
}

export type DslDeviceDecl = {
  kind: 'device'
  id: string
  symbolId: string
  label: string
  switchState?: DslSwitchState
  topologyRole?: TopologyRoleConfig
  line: number
}

export type DslDeclaration = DslBusDecl | DslDeviceDecl

export type DslEndpointRef = {
  nodeId: string
  /** 1-based 显式端口序号（例如 T1:1 -> 1） */
  portNumber?: number
  /** 显式方位提示（例如 T1.上 / T1.down） */
  portDir?: PortDir
}

export type DslEdgeDecl = {
  from: DslEndpointRef
  to: DslEndpointRef
  line: number
  isTieWire?: boolean
}

export type DslTieDecl = {
  busAId: string
  couplerId: string
  busBId: string
  line: number
}

export type ParsedDslAst = {
  pageName: string
  hasExplicitPageName: boolean
  direction: DslDirection
  buses: DslBusDecl[]
  devices: DslDeviceDecl[]
  declarations: DslDeclaration[]
  edges: DslEdgeDecl[]
  ties: DslTieDecl[]
}

export type ParseDslOptions = {
  customSymbols?: readonly CustomSymbolDef[]
}

export type ParseDslResult =
  | {
      ok: true
      ast: ParsedDslAst
      issues: []
    }
  | {
      ok: false
      issues: DslIssue[]
    }

const textEncoder = new TextEncoder()

const FORBIDDEN_IDS = new Set<string>([
  '__proto__',
  'prototype',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString'
])

/**
 * 标准中英双语图元别名 -> builtinSymbols.ts 62 个纯矢量图元精确 ID 映射
 */
export const DSL_SYMBOL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  断路器: '断路器2',
  breaker: '断路器2',
  cb: '断路器2',
  qf: '断路器2',
  开关: '断路器2',

  电源: '电源',
  source: '电源',
  src: '电源',
  grid: '电源',
  电网: '电源',

  两卷变: '两卷变',
  tx2: '两卷变',
  变压器: '两卷变',
  主变: '两卷变',
  transformer: '两卷变',
  tr: '两卷变',

  三卷变: '三卷变',
  tx3: '三卷变',

  站用变: '站用变',
  箱变: '升压箱变',
  boxtr: '升压箱变',

  刀闸: '刀闸',
  switch: '刀闸',
  isolator: '刀闸',
  qs: '刀闸',
  隔离开关: '刀闸',

  接地刀闸: '接地刀闸',
  地刀: '接地刀闸',
  es: '接地刀闸',
  qsg: '接地刀闸',

  熔断器: '熔断器',
  fuse: '熔断器',
  避雷器: '避雷器',
  arrester: '避雷器',
  moa: '避雷器',

  负荷: '负荷',
  load: '负荷',
  负载: '负荷',

  光伏: '光伏阵列',
  pv: '光伏阵列',
  光伏板: '光伏阵列',

  储能: '储能电池簇',
  ess: '储能电池簇',
  bess: '储能电池簇',
  电池簇: '储能电池簇',

  逆变器: '并网逆变器',
  inv: '并网逆变器',
  inverter: '并网逆变器',

  pcs: '储能变流器',
  变流器: '储能变流器',

  combiner: '汇流箱',
  gcb: '并网柜',

  风机: '风电机组',
  风电: '风电机组',
  wind: '风电机组',
  wtg: '风电机组',

  充电桩: '充电桩',
  ev: '充电桩',
  charger: '充电桩',

  发电机: '发电机',
  gen: '发电机',
  generator: '发电机',
  柴发: '柴发机组',
  genset: '柴发机组',
  电动机: '电动机',
  电机: '电动机',
  motor: '电动机',

  电容器: '电容器',
  电容: '电容器',
  cap: '电容器',
  capacitor: '电容器',
  电抗器: '电抗器',
  电抗: '电抗器',
  reactor: '电抗器',
  接地: '接地',
  gnd: '接地',
  ground: '接地',

  ct: '电流互感器',
  vt: '电压互感器',
  pt: '电压互感器',

  泵: '离心泵',
  水泵: '离心泵',
  pump: '离心泵',

  阀: '调节阀',
  valve: '调节阀',
  控制阀: '调节阀',

  单向阀: '止回阀',
  checkvalve: '止回阀',

  换热器: '换热器',
  hx: '换热器',
  hex: '换热器',

  水箱: '储罐水箱',
  储罐: '储罐水箱',
  tank: '储罐水箱',

  流量计: '流量计',
  flowmeter: '流量计',
  ft: '流量计',

  变送器: '压力变送器',
  transmitter: '压力变送器',

  离心风机: '离心风机',
  fan: '离心风机',
  压缩机: '压缩机',
  compressor: '压缩机',

  电表: '多功能电表',
  电能表: '多功能电表',
  meter: '多功能电表',

  plc: 'PLC 控制器',
  plc控制器: 'PLC 控制器',
  vfd: '变频器'
})

const PORT_DIR_HINTS: Readonly<Record<string, PortDir>> = Object.freeze({
  上: 'up',
  top: 'up',
  up: 'up',
  u: 'up',
  下: 'down',
  bottom: 'down',
  bot: 'down',
  down: 'down',
  d: 'down',
  左: 'left',
  left: 'left',
  l: 'left',
  右: 'right',
  right: 'right',
  r: 'right'
})

let cachedNormalizedSymbolLookup: Map<string, CustomSymbolDef> | null = null

function normalizeSymbolLookupKey(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === ' ' || ch === '\t') continue
    out += ch.toLowerCase()
  }
  return out
}

function getSymbolLookupMap(): Map<string, CustomSymbolDef> {
  if (cachedNormalizedSymbolLookup) return cachedNormalizedSymbolLookup
  const map = new Map<string, CustomSymbolDef>()
  for (const def of listBuiltinSymbols()) {
    map.set(def.id, def)
    map.set(def.id.toLowerCase(), def)
    map.set(normalizeSymbolLookupKey(def.id), def)
    map.set(normalizeSymbolLookupKey(def.name), def)
  }
  for (const [alias, targetId] of Object.entries(DSL_SYMBOL_ALIASES)) {
    const def = getBuiltinSymbolById(targetId)
    if (def) {
      map.set(alias, def)
      map.set(alias.toLowerCase(), def)
      map.set(normalizeSymbolLookupKey(alias), def)
    }
  }
  cachedNormalizedSymbolLookup = map
  return map
}

/**
 * 解析图元类型名称或中英别名到内置纯矢量图元或可选自定义图元定义（0 正则回溯）。
 */
export function resolveDslSymbolDef(
  typeToken: string,
  customSymbols?: readonly CustomSymbolDef[]
): CustomSymbolDef | undefined {
  if (typeof typeToken !== 'string') return undefined
  const trimmed = typeToken.trim()
  if (!trimmed) return undefined
  const direct = getBuiltinSymbolById(trimmed)
  if (direct) return direct
  const lookup = getSymbolLookupMap()
  const builtinHit = lookup.get(trimmed.toLowerCase()) ?? lookup.get(normalizeSymbolLookupKey(trimmed))
  if (builtinHit) return builtinHit
  if (Array.isArray(customSymbols) && customSymbols.length > 0) {
    for (let i = 0; i < customSymbols.length; i++) {
      const sym = customSymbols[i]
      if (!sym || typeof sym !== 'object') continue
      if (sym.id === trimmed || (typeof sym.name === 'string' && sym.name.trim() === trimmed)) {
        return sym
      }
    }
  }
  return undefined
}

function isInlineSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x3000
}

const DANGEROUS_LABEL_PATTERNS = [
  'javascript:',
  'vbscript:',
  'data:',
  'file:',
  'blob:',
  'http:',
  'https:',
  'url(',
  'image(',
  'image-set(',
  'expression(',
  'formaction=',
  'xml:base='
] as const

function scrubDangerousOnce(input: string): string {
  const lower = input.toLowerCase()
  let out = ''
  let idx = 0
  while (idx < input.length) {
    let matchedLen = 0
    for (let p = 0; p < DANGEROUS_LABEL_PATTERNS.length; p++) {
      const pat = DANGEROUS_LABEL_PATTERNS[p]
      if (lower.startsWith(pat, idx)) {
        matchedLen = pat.length
        break
      }
    }
    if (matchedLen > 0) {
      out += ' '
      idx += matchedLen
      continue
    }
    // 检查单词边界上的 on[a-z0-9_-]{1,20}\s*=
    const prevIsBoundary = idx === 0 || !isAsciiAlphaNum(lower.charCodeAt(idx - 1))
    if (prevIsBoundary && lower[idx] === 'o' && lower[idx + 1] === 'n') {
      let scan = idx + 2
      while (scan < lower.length && scan - idx <= 24) {
        const c = lower.charCodeAt(scan)
        if (isAsciiAlphaNum(c) || c === 0x5f || c === 0x2d) {
          scan++
        } else {
          break
        }
      }
      if (scan > idx + 2) {
        let eqPos = scan
        while (eqPos < lower.length && lower.charCodeAt(eqPos) === 0x20) eqPos++
        if (eqPos < lower.length && lower[eqPos] === '=') {
          out += ' '
          idx = eqPos + 1
          continue
        }
      }
    }
    out += input[idx]
    idx++
  }
  return out
}

/**
 * 纯线性扫描清洗危险标签字符与脚本/样式注入片段：
 * - 剥离全部控制字符（< 0x20, 0x7f, 0x80..0x9f）
 * - 移除 < > \ ` /* * / 及 url( / data: / javascript: / on*= 事件属性字样（不动点迭代防嵌套绕过）
 * - 压缩连续空白并按安全上限截断
 */
export function sanitizeDslLabel(raw: string, maxLength = MAX_DSL_LABEL_LENGTH): string {
  if (typeof raw !== 'string' || !raw) return ''
  let stage1 = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      stage1 += ' '
      continue
    }
    const ch = raw[i]
    if (ch === '/' && i + 1 < raw.length && (raw[i + 1] === '*' || raw[i + 1] === '/')) {
      stage1 += ' '
      i++
      continue
    }
    if (ch === '*' && i + 1 < raw.length && raw[i + 1] === '/') {
      stage1 += ' '
      i++
      continue
    }
    if (ch === '<' || ch === '>' || ch === '\\' || ch === '`' || ch === '\0') {
      stage1 += ' '
      continue
    }
    stage1 += ch
  }

  let stage2 = stage1
  for (let pass = 0; pass < 3; pass++) {
    const next = scrubDangerousOnce(stage2)
    if (next === stage2) break
    stage2 = next
  }

  // 折叠连续空格并裁剪长度
  let compact = ''
  let lastWasSpace = true
  for (let i = 0; i < stage2.length; i++) {
    const ch = stage2[i]
    if (ch === ' ' || ch === '\t' || ch === '\u3000') {
      if (!lastWasSpace) {
        compact += ' '
        lastWasSpace = true
      }
    } else {
      compact += ch
      lastWasSpace = false
    }
  }
  const trimmed = compact.trim()
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength).trim() : trimmed
}

function isAsciiAlphaNum(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a)
  )
}

function isValidNodeId(id: string): boolean {
  if (!id || id.length > MAX_DSL_ID_LENGTH || FORBIDDEN_IDS.has(id)) return false
  if (id.startsWith('-') || id.startsWith('#') || id.includes('--') || id.includes('->')) {
    return false
  }
  for (let i = 0; i < id.length; i++) {
    const code = id.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return false
    const ch = id[i]
    if (
      isAsciiAlphaNum(code) ||
      ch === '_' ||
      ch === '-' ||
      ch === '#' ||
      (code >= 0x4e00 && code <= 0x9fff)
    ) {
      continue
    }
    return false
  }
  return true
}

type LexToken = {
  kind: 'word' | 'string' | 'bracket'
  value: string
  raw: string
}

/**
 * 剥离行内注释（引号外的 `//...` 或空白后的 `#...`），并检查引号/方括号闭合。
 */
function stripLineComment(rawLine: string): { content: string; unclosedQuote?: boolean } {
  let quote: '"' | "'" | null = null
  let end = rawLine.length
  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i]
    if (quote) {
      if (ch === '\\' && i + 1 < rawLine.length) {
        i++
        continue
      }
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '/' && i + 1 < rawLine.length && rawLine[i + 1] === '/') {
      end = i
      break
    }
    if (ch === '#' && (i === 0 || isInlineSpace(rawLine.charCodeAt(i - 1)))) {
      end = i
      break
    }
  }
  if (quote !== null) {
    return { content: rawLine.slice(0, end).trim(), unclosedQuote: true }
  }
  return { content: rawLine.slice(0, end).trim() }
}

/**
 * 单行纯线性词法扫描，支持双引号/单引号字符串、[...] 属性块与普通词元。
 */
function tokenizeDeclarationLine(
  content: string
): { ok: true; tokens: LexToken[] } | { ok: false; reason: string } {
  const tokens: LexToken[] = []
  let i = 0
  const n = content.length

  while (i < n) {
    while (i < n && isInlineSpace(content.charCodeAt(i))) i++
    if (i >= n) break

    const ch = content[i]
    if (ch === '"' || ch === "'") {
      const quote = ch
      i++
      let val = ''
      let closed = false
      while (i < n) {
        const c = content[i]
        if (c === '\\' && i + 1 < n) {
          const next = content[i + 1]
          if (next === quote || next === '\\') {
            val += next
            i += 2
            continue
          }
        }
        if (c === quote) {
          closed = true
          i++
          break
        }
        val += c
        i++
      }
      if (!closed) {
        return { ok: false, reason: '引号未闭合' }
      }
      tokens.push({ kind: 'string', value: val, raw: quote + val + quote })
      continue
    }

    if (ch === '[') {
      i++
      let val = ''
      let closed = false
      while (i < n) {
        if (content[i] === ']') {
          closed = true
          i++
          break
        }
        val += content[i]
        i++
      }
      if (!closed) {
        return { ok: false, reason: '方括号属性未闭合，缺少 `]`' }
      }
      tokens.push({ kind: 'bracket', value: val.trim(), raw: `[${val}]` })
      continue
    }

    const start = i
    while (i < n) {
      const c = content[i]
      if (isInlineSpace(content.charCodeAt(i)) || c === '"' || c === "'" || c === '[') {
        break
      }
      i++
    }
    const word = content.slice(start, i)
    tokens.push({ kind: 'word', value: word, raw: word })
  }

  return { ok: true, tokens }
}

/**
 * 扫描一行是否包含引号/括号外的连线操作符（`->` / `-->` / `→`）或横向母联操作符（`--`）。
 */
function detectConnectionOperator(content: string): 'arrow' | 'tie' | 'mixed' | 'none' {
  let quote: '"' | "'" | null = null
  let bracketDepth = 0
  let hasArrow = false
  let hasTie = false

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]
    if (quote) {
      if (ch === '\\' && i + 1 < content.length) {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '[') {
      bracketDepth++
      continue
    }
    if (ch === ']' && bracketDepth > 0) {
      bracketDepth--
      continue
    }
    if (bracketDepth > 0) continue

    if (ch === '→') {
      hasArrow = true
      continue
    }
    if (ch === '-' && i + 2 < content.length && content[i + 1] === '-' && content[i + 2] === '>') {
      hasArrow = true
      i += 2
      continue
    }
    if (ch === '-' && i + 1 < content.length && content[i + 1] === '>') {
      hasArrow = true
      i += 1
      continue
    }
    if (ch === '-' && i + 1 < content.length && content[i + 1] === '-') {
      // 仅在两侧有空白或独立分隔时或作为母联连接符识别 `--`
      const prevChar = i > 0 ? content[i - 1] : ' '
      const nextChar = i + 2 < content.length ? content[i + 2] : ' '
      if (nextChar !== '-' && nextChar !== '>' && prevChar !== '-') {
        hasTie = true
        i += 1
      }
    }
  }

  if (hasArrow && hasTie) return 'mixed'
  if (hasArrow) return 'arrow'
  if (hasTie) return 'tie'
  return 'none'
}

function splitByOperator(content: string, mode: 'arrow' | 'tie'): string[] {
  const parts: string[] = []
  let start = 0
  let i = 0
  while (i < content.length) {
    const ch = content[i]
    if (mode === 'arrow') {
      if (ch === '→') {
        parts.push(content.slice(start, i).trim())
        i += 1
        start = i
        continue
      }
      if (ch === '-' && i + 2 < content.length && content[i + 1] === '-' && content[i + 2] === '>') {
        parts.push(content.slice(start, i).trim())
        i += 3
        start = i
        continue
      }
      if (ch === '-' && i + 1 < content.length && content[i + 1] === '>') {
        parts.push(content.slice(start, i).trim())
        i += 2
        start = i
        continue
      }
    } else if (ch === '-' && i + 1 < content.length && content[i + 1] === '-') {
      parts.push(content.slice(start, i).trim())
      i += 2
      start = i
      continue
    }
    i++
  }
  parts.push(content.slice(start).trim())
  return parts
}

function parseSwitchStateWord(raw: string): DslSwitchState | undefined {
  const lower = raw.trim().toLowerCase()
  if (lower === 'open' || lower === '分闸' || lower === '断开' || lower === '分位') {
    return 'open'
  }
  if (lower === 'closed' || lower === 'close' || lower === '合闸' || lower === '闭合' || lower === '合位') {
    return 'closed'
  }
  return undefined
}

function parseRoleAttributeValue(raw: string): TopologyRoleKind | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const eqIdx =
    trimmed.indexOf('=') >= 0
      ? trimmed.indexOf('=')
      : trimmed.indexOf('：') >= 0
        ? trimmed.indexOf('：')
        : trimmed.indexOf(':')
  if (eqIdx <= 0) return null
  const key = trimmed.slice(0, eqIdx).trim().toLowerCase()
  if (key !== '角色' && key !== 'role') return null
  const val = trimmed.slice(eqIdx + 1).trim().toLowerCase()
  if (val === '电源' || val === 'source') return 'source'
  if (val === '开关' || val === 'switch') return 'switch'
  if (val === '隔离' || val === '接地' || val === 'isolate' || val === 'ground') return 'isolate'
  if (val === '负荷' || val === '直通' || val === '导通' || val === 'passthrough' || val === 'load') {
    return 'passthrough'
  }
  return null
}

function parseDeviceBracketAttr(
  rawBracket: string
): { ok: true; switchState?: DslSwitchState; explicitRole?: TopologyRoleKind } | { ok: false } {
  const parts = rawBracket
    .split(/[,，;；]+/)
    .map(s => s.trim())
    .filter(Boolean)
  if (parts.length === 0) return { ok: false }
  let switchState: DslSwitchState | undefined
  let explicitRole: TopologyRoleKind | undefined
  for (const part of parts) {
    const st = parseSwitchStateWord(part)
    if (st) {
      switchState = st
      continue
    }
    const role = parseRoleAttributeValue(part)
    if (role) {
      explicitRole = role
      continue
    }
    return { ok: false }
  }
  return { ok: true, switchState, explicitRole }
}

function isTieKeywordInLabel(text: string): boolean {
  return text.includes('分段') || text.includes('母联') || text.includes('联络')
}

function parseEndpointSpec(
  rawSegment: string
): { ok: true; endpoint: DslEndpointRef } | { ok: false; code: DslIssueCode; message: string } {
  if (!rawSegment) {
    return { ok: false, code: 'SYNTAX_ERROR', message: '连线语句存在空端点，请检查 `->` 两侧节点 ID' }
  }

  let sepIndex = -1
  let sepChar: ':' | '.' | null = null
  for (let i = 0; i < rawSegment.length; i++) {
    const ch = rawSegment[i]
    if (isInlineSpace(rawSegment.charCodeAt(i))) {
      return {
        ok: false,
        code: 'SYNTAX_ERROR',
        message: `连线端点「${rawSegment}」格式无效，节点 ID 中不能包含空格`
      }
    }
    if (ch === ':' || ch === '.') {
      sepIndex = i
      sepChar = ch
      break
    }
  }

  if (sepIndex === -1) {
    if (!isValidNodeId(rawSegment)) {
      return {
        ok: false,
        code: 'INVALID_NODE_ID',
        message: `节点 ID「${rawSegment}」格式无效`
      }
    }
    return { ok: true, endpoint: { nodeId: rawSegment } }
  }

  const nodeId = rawSegment.slice(0, sepIndex).trim()
  const suffix = rawSegment.slice(sepIndex + 1).trim()
  if (!isValidNodeId(nodeId)) {
    return {
      ok: false,
      code: 'INVALID_NODE_ID',
      message: `节点 ID「${nodeId || rawSegment}」格式无效`
    }
  }
  if (!suffix) {
    return {
      ok: false,
      code: 'INVALID_PORT_SPEC',
      message: `端点「${rawSegment}」缺少端口号或方位（如 ${nodeId}:1 或 ${nodeId}.上）`
    }
  }

  // 先尝试方位提示（同时兼容 .上 / .down 与 :上 / :down）
  const dirMatch = PORT_DIR_HINTS[suffix.toLowerCase()] ?? PORT_DIR_HINTS[suffix]
  if (dirMatch) {
    return { ok: true, endpoint: { nodeId, portDir: dirMatch } }
  }

  // 若使用 `:`（或 `.` 后跟纯数字），解析 1-based 端口整数
  let allDigits = suffix.length > 0
  let signedInvalid = false
  if (suffix.startsWith('-') || suffix.startsWith('+')) {
    let restDigits = suffix.length > 1
    for (let k = 1; k < suffix.length; k++) {
      const c = suffix.charCodeAt(k)
      if (c < 0x30 || c > 0x39) {
        restDigits = false
        break
      }
    }
    if (restDigits) signedInvalid = true
    allDigits = false
  } else {
    for (let k = 0; k < suffix.length; k++) {
      const c = suffix.charCodeAt(k)
      if (c < 0x30 || c > 0x39) {
        allDigits = false
        break
      }
    }
  }

  if (signedInvalid) {
    return {
      ok: false,
      code: 'PORT_OUT_OF_RANGE',
      message: `端点「${rawSegment}」端口序号必须为从 1 开始的正整数`
    }
  }

  if (allDigits) {
    const portNumber = Number.parseInt(suffix, 10)
    if (!Number.isSafeInteger(portNumber) || portNumber < 1) {
      return {
        ok: false,
        code: 'PORT_OUT_OF_RANGE',
        message: `端点「${rawSegment}」端口序号超出范围（端口从 1 开始编号）`
      }
    }
    return { ok: true, endpoint: { nodeId, portNumber } }
  }

  return {
    ok: false,
    code: sepChar === ':' ? 'INVALID_PORT_SPEC' : 'INVALID_PORT_SPEC',
    message: `端点「${rawSegment}」端口标识「${suffix}」无效，请使用正整数端口号（如 :1）或方位（.上/.下/.左/.右）`
  }
}

function stripLeadingColonValue(rawLine: string, keywordLen: number): string {
  let rest = rawLine.slice(keywordLen).trim()
  if (rest.startsWith(':') || rest.startsWith('：')) {
    rest = rest.slice(1).trim()
  }
  if (
    rest.length >= 2 &&
    ((rest.startsWith('"') && rest.endsWith('"')) || (rest.startsWith("'") && rest.endsWith("'")))
  ) {
    return rest.slice(1, -1)
  }
  return rest
}

function matchDirectivePrefix(content: string, prefixes: readonly string[]): number {
  const lower = content.toLowerCase()
  for (const prefix of prefixes) {
    if (!lower.startsWith(prefix)) continue
    if (content.length === prefix.length) return prefix.length
    const nextChar = content[prefix.length]
    const nextCode = content.charCodeAt(prefix.length)
    if (isInlineSpace(nextCode) || nextChar === ':' || nextChar === '：' || nextChar === '"' || nextChar === "'") {
      return prefix.length
    }
  }
  return -1
}

function parseVoltageKeyValue(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const eqIdx = trimmed.indexOf('=') >= 0 ? trimmed.indexOf('=') : trimmed.indexOf('：') >= 0 ? trimmed.indexOf('：') : trimmed.indexOf(':')
  if (eqIdx > 0) {
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase()
    const val = trimmed.slice(eqIdx + 1).trim()
    if ((key === '电压' || key === 'voltage' || key === 'kv' || key === 'u') && val) {
      return sanitizeDslLabel(val, 24) || undefined
    }
  }
  return undefined
}

/**
 * 声明式文本 DSL 编译器前端（零外部依赖、0 回溯正则、永不抛未捕获异常）。
 */
export function parseDsl(source: string, options?: ParseDslOptions): ParseDslResult {
  const customSymbols = options?.customSymbols
  const customById = new Map<string, CustomSymbolDef>()
  if (Array.isArray(customSymbols)) {
    for (const sym of customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customById.set(sym.id, sym)
      }
    }
  }
  if (typeof source !== 'string') {
    return {
      ok: false,
      issues: [{ line: 1, code: 'EMPTY_DSL', message: 'DSL 输入内容必须为文本字符串' }]
    }
  }

  // O(1) 字符长度快筛 + 精确 UTF-8 字节硬上限检查（<= 32 KB）
  if (source.length > MAX_DSL_BYTES || textEncoder.encode(source).byteLength > MAX_DSL_BYTES) {
    return {
      ok: false,
      issues: [
        {
          line: 1,
          code: 'INPUT_TOO_LARGE',
          message: `DSL 文本体积超过 ${MAX_DSL_BYTES} 字节（32 KB）安全上限`
        }
      ]
    }
  }

  // 单遍线性统计行数并切分行，防止超大行数分配失控
  const rawLines: string[] = []
  let lineStart = 0
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 0x0a) {
      let lineEnd = i
      if (lineEnd > lineStart && source.charCodeAt(lineEnd - 1) === 0x0d) {
        lineEnd--
      }
      rawLines.push(source.slice(lineStart, lineEnd))
      lineStart = i + 1
      if (rawLines.length > MAX_DSL_LINES) {
        return {
          ok: false,
          issues: [
            {
              line: MAX_DSL_LINES + 1,
              code: 'TOO_MANY_LINES',
              message: `DSL 行数超过 ${MAX_DSL_LINES} 行硬上限`
            }
          ]
        }
      }
    }
  }
  if (lineStart <= source.length) {
    let lineEnd = source.length
    if (lineEnd > lineStart && source.charCodeAt(lineEnd - 1) === 0x0d) {
      lineEnd--
    }
    rawLines.push(source.slice(lineStart, lineEnd))
    if (rawLines.length > MAX_DSL_LINES) {
      return {
        ok: false,
        issues: [
          {
            line: MAX_DSL_LINES + 1,
            code: 'TOO_MANY_LINES',
            message: `DSL 行数超过 ${MAX_DSL_LINES} 行硬上限`
          }
        ]
      }
    }
  }

  const issues: DslIssue[] = []
  const pushIssue = (line: number, code: DslIssueCode, message: string) => {
    if (issues.length < MAX_DSL_ISSUES) {
      issues.push({ line, code, message })
    }
  }

  let pageName = 'DSL 生成图纸'
  let hasExplicitPageName = false
  let direction: DslDirection = 'tb'

  const buses: DslBusDecl[] = []
  const devices: DslDeviceDecl[] = []
  const declarations: DslDeclaration[] = []
  const declById = new Map<string, DslDeclaration>()

  type PendingChain = {
    line: number
    endpoints: DslEndpointRef[]
  }
  type PendingTie = {
    line: number
    parts: string[]
  }
  const pendingChains: PendingChain[] = []
  const pendingTies: PendingTie[] = []
  let statementCount = 0

  for (let idx = 0; idx < rawLines.length; idx++) {
    if (issues.length >= MAX_DSL_ISSUES) break
    const lineNo = idx + 1
    const trimmedRaw = rawLines[idx].trim()
    if (!trimmedRaw || trimmedRaw.startsWith('#') || trimmedRaw.startsWith('//')) {
      continue
    }

    const stripped = stripLineComment(trimmedRaw)
    if (stripped.unclosedQuote) {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：引号未闭合`)
      continue
    }
    const content = stripped.content
    if (!content) continue
    statementCount++

    // 1) 连线或母联语句优先识别
    const connOp = detectConnectionOperator(content)
    if (connOp === 'mixed') {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：同一语句不能混用 \`->\` 与 \`--\``)
      continue
    }
    if (connOp === 'arrow') {
      const rawSegs = splitByOperator(content, 'arrow')
      if (rawSegs.length < 2 || rawSegs.some(s => !s)) {
        pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：连线语句格式不完整，应如 \`S1 -> QF1 -> B1\``)
        continue
      }
      const endpoints: DslEndpointRef[] = []
      let segOk = true
      for (const seg of rawSegs) {
        const parsedEp = parseEndpointSpec(seg)
        if (!parsedEp.ok) {
          pushIssue(lineNo, parsedEp.code, `第 ${lineNo} 行：${parsedEp.message}`)
          segOk = false
          break
        }
        endpoints.push(parsedEp.endpoint)
      }
      if (segOk) {
        pendingChains.push({ line: lineNo, endpoints })
      }
      continue
    }
    if (connOp === 'tie') {
      const parts = splitByOperator(content, 'tie')
      if (parts.length !== 3 || parts.some(p => !p)) {
        pushIssue(
          lineNo,
          'INVALID_TIE_SYNTAX',
          `第 ${lineNo} 行：横向母联语句格式应为 \`母线1 -- 联络开关 -- 母线2\``
        )
        continue
      }
      pendingTies.push({ line: lineNo, parts })
      continue
    }

    // 2) 页面名称指令：page "页名" / 页面 "页名" / 名称: 页名
    const pagePrefixLen = matchDirectivePrefix(content, ['page', '页面', '名称', 'title'])
    if (pagePrefixLen > 0) {
      const rawName = stripLeadingColonValue(content, pagePrefixLen)
      const cleaned = sanitizeDslLabel(rawName, MAX_PAGE_NAME_LENGTH)
      if (!cleaned) {
        pushIssue(lineNo, 'INVALID_PAGE_NAME', `第 ${lineNo} 行：页面名称不能为空`)
      } else {
        pageName = cleaned
        hasExplicitPageName = true
      }
      continue
    }

    // 3) 排版方向指令：dir tb|lr / 方向: 上下|左右
    const dirPrefixLen = matchDirectivePrefix(content, ['direction', 'dir', '方向'])
    if (dirPrefixLen > 0) {
      const rawDir = stripLeadingColonValue(content, dirPrefixLen).toLowerCase()
      if (rawDir === 'tb' || rawDir === '上下' || rawDir === '纵向' || rawDir === '竖向' || rawDir === 'vertical') {
        direction = 'tb'
      } else if (rawDir === 'lr' || rawDir === '左右' || rawDir === '横向' || rawDir === 'horizontal') {
        direction = 'lr'
      } else {
        pushIssue(
          lineNo,
          'INVALID_DIRECTION',
          `第 ${lineNo} 行：不支持的排版方向「${rawDir || content}」，请使用 tb/lr 或 上下/左右`
        )
      }
      continue
    }

    // 4) 词法切分母线声明与设备节点声明
    const lexed = tokenizeDeclarationLine(content)
    if (!lexed.ok) {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：${lexed.reason}`)
      continue
    }
    const tokens = lexed.tokens
    if (tokens.length === 0) continue

    const headWord = tokens[0].kind === 'word' ? tokens[0].value : ''
    const headLower = headWord.toLowerCase()

    // 4a) 母线声明：bus <ID> ["显示名"] [电压=...] / 母线 <ID> ["显示名"] [电压=...]
    if (headLower === 'bus' || headWord === '母线') {
      if (tokens.length < 2 || tokens[1].kind === 'bracket') {
        pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：母线声明缺少节点 ID，示例 \`母线 B1 "10kV I段母线"\``)
        continue
      }
      const id = tokens[1].value.trim()
      if (!isValidNodeId(id)) {
        pushIssue(lineNo, 'INVALID_NODE_ID', `第 ${lineNo} 行：母线 ID「${id}」包含非法字符或为保留字`)
        continue
      }
      if (declById.has(id)) {
        pushIssue(lineNo, 'DUPLICATE_ID', `第 ${lineNo} 行：节点 ID「${id}」重复声明`)
        continue
      }
      if (declarations.length >= MAX_DSL_NODES) {
        pushIssue(
          lineNo,
          'TOO_MANY_NODES',
          `第 ${lineNo} 行：声明节点总数超过 ${MAX_DSL_NODES} 个硬上限`
        )
        continue
      }

      let label: string | undefined
      let voltage: string | undefined
      let attrOk = true

      for (let t = 2; t < tokens.length; t++) {
        const tok = tokens[t]
        if (tok.kind === 'bracket') {
          const v = parseVoltageKeyValue(tok.value)
          if (v) {
            voltage = v
          } else if (tok.value) {
            voltage = sanitizeDslLabel(tok.value, 24) || voltage
          }
          continue
        }
        if (tok.kind === 'string') {
          if (label === undefined) {
            label = sanitizeDslLabel(tok.value) || id
          } else {
            pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：母线「${id}」包含多余的字符串参数`)
            attrOk = false
            break
          }
          continue
        }
        // word token: 电压=10kV 或未加引号显示名
        const v = parseVoltageKeyValue(tok.value)
        if (v) {
          voltage = v
        } else if (label === undefined) {
          label = sanitizeDslLabel(tok.value) || id
        } else {
          pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：无法识别的母线属性「${tok.raw}」`)
          attrOk = false
          break
        }
      }
      if (!attrOk) continue

      const finalLabel = label ?? (sanitizeDslLabel(id) || id)
      const busDecl: DslBusDecl = {
        kind: 'bus',
        id,
        label: finalLabel,
        ...(voltage ? { voltage } : {}),
        line: lineNo
      }
      buses.push(busDecl)
      declarations.push(busDecl)
      declById.set(id, busDecl)
      continue
    }

    // 4b) 设备节点声明
    // 形式 A：node <ID> <图元类型> ["显示名"] [open|closed|合闸|分闸]（支持 node / 节点 / 设备 / device）
    // 形式 B：<图元类型> <ID> ["显示名"] [合闸|分闸|open|closed]
    const isExplicitNodeKw =
      headLower === 'node' || headLower === 'device' || headWord === '节点' || headWord === '设备'

    let nodeId = ''
    let rawSymbolType = ''
    let symbolDef: CustomSymbolDef | undefined
    let restStartIdx = 0

    if (isExplicitNodeKw) {
      if (tokens.length < 3) {
        pushIssue(
          lineNo,
          'SYNTAX_ERROR',
          `第 ${lineNo} 行：设备声明格式不完整，应为 \`node <ID> <图元类型> ["显示名"]\``
        )
        continue
      }
      nodeId = tokens[1].value.trim()
      // 兼容双词图元（如 `PLC 控制器`）或带引号自定义图元名
      if (
        tokens.length >= 4 &&
        tokens[2].kind === 'word' &&
        tokens[3].kind === 'word' &&
        resolveDslSymbolDef(`${tokens[2].value} ${tokens[3].value}`, customSymbols)
      ) {
        rawSymbolType = `${tokens[2].value} ${tokens[3].value}`
        symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
        restStartIdx = 4
      } else {
        rawSymbolType = tokens[2].value.trim()
        symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
        restStartIdx = 3
      }
    } else {
      // 极简省略关键字形式（支持双引号包裹含空格的自定义图元名，如 `"双电源ATS" ATS1 "备用切换"`）
      if (
        tokens.length >= 3 &&
        tokens[0].kind === 'word' &&
        tokens[1].kind === 'word' &&
        resolveDslSymbolDef(`${tokens[0].value} ${tokens[1].value}`, customSymbols)
      ) {
        rawSymbolType = `${tokens[0].value} ${tokens[1].value}`
        symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
        nodeId = tokens[2].value.trim()
        restStartIdx = 3
      } else {
        rawSymbolType = tokens[0].value.trim()
        symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
        if (!symbolDef) {
          if (tokens.length === 1 && tokens[0].kind === 'word') {
            pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：无法解析的语句「${content}」`)
          } else {
            pushIssue(
              lineNo,
              'UNKNOWN_SYMBOL',
              `第 ${lineNo} 行：未知图元类型「${rawSymbolType}」，请使用内置 62 种图元名称、标准别名或已注册的自定义图元`
            )
          }
          continue
        }
        if (tokens.length < 2 || tokens[1].kind === 'bracket') {
          pushIssue(
            lineNo,
            'SYNTAX_ERROR',
            `第 ${lineNo} 行：图元「${rawSymbolType}」后缺少设备 ID`
          )
          continue
        }
        nodeId = tokens[1].value.trim()
        restStartIdx = 2
      }
    }

    if (!symbolDef) {
      pushIssue(
        lineNo,
        'UNKNOWN_SYMBOL',
        `第 ${lineNo} 行：未知图元类型「${rawSymbolType}」，请使用内置 62 种图元名称、标准别名或已注册的自定义图元`
      )
      continue
    }

    if (!isValidNodeId(nodeId)) {
      pushIssue(lineNo, 'INVALID_NODE_ID', `第 ${lineNo} 行：设备 ID「${nodeId}」包含非法字符或为保留字`)
      continue
    }
    if (declById.has(nodeId)) {
      pushIssue(lineNo, 'DUPLICATE_ID', `第 ${lineNo} 行：节点 ID「${nodeId}」重复声明`)
      continue
    }
    if (declarations.length >= MAX_DSL_NODES) {
      pushIssue(
        lineNo,
        'TOO_MANY_NODES',
        `第 ${lineNo} 行：声明节点总数超过 ${MAX_DSL_NODES} 个硬上限`
      )
      continue
    }

    let label: string | undefined
    let switchState: DslSwitchState | undefined
    let explicitRole: TopologyRoleKind | undefined
    let tailOk = true

    for (let t = restStartIdx; t < tokens.length; t++) {
      const tok = tokens[t]
      if (tok.kind === 'bracket') {
        const parsedAttr = parseDeviceBracketAttr(tok.value)
        if (parsedAttr.ok) {
          if (parsedAttr.switchState) switchState = parsedAttr.switchState
          if (parsedAttr.explicitRole) explicitRole = parsedAttr.explicitRole
        } else {
          pushIssue(
            lineNo,
            'SYNTAX_ERROR',
            `第 ${lineNo} 行：不支持的属性标记「[${tok.value}]」，支持 [合闸]/[分闸] 或 [角色=电源|开关|隔离|负荷|接地]`
          )
          tailOk = false
          break
        }
        continue
      }
      if (tok.kind === 'string') {
        if (label === undefined) {
          label = sanitizeDslLabel(tok.value) || nodeId
        } else {
          pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：设备「${nodeId}」包含多余的名称字符串`)
          tailOk = false
          break
        }
        continue
      }
      // word token
      const parsedState = parseSwitchStateWord(tok.value)
      const parsedRole = parseRoleAttributeValue(tok.value)
      if (parsedState) {
        switchState = parsedState
      } else if (parsedRole) {
        explicitRole = parsedRole
      } else if (label === undefined) {
        label = sanitizeDslLabel(tok.value) || nodeId
      } else {
        pushIssue(
          lineNo,
          'SYNTAX_ERROR',
          `第 ${lineNo} 行：无法识别的设备参数「${tok.raw}」`
        )
        tailOk = false
        break
      }
    }
    if (!tailOk) continue

    const finalLabel = label ?? (sanitizeDslLabel(nodeId) || nodeId)
    let topologyRole: TopologyRoleConfig | undefined
    if (explicitRole) {
      if (explicitRole === 'switch') {
        const defaultClosed =
          switchState === 'open'
            ? false
            : switchState === 'closed'
              ? true
              : isTieKeywordInLabel(finalLabel) || isTieKeywordInLabel(nodeId)
                ? false
                : undefined
        topologyRole =
          defaultClosed !== undefined
            ? { role: 'switch', defaultClosed }
            : { role: 'switch' }
      } else {
        topologyRole = { role: explicitRole }
      }
    } else if (switchState === 'open') {
      topologyRole = { role: 'switch', defaultClosed: false }
    } else if (switchState === 'closed') {
      topologyRole = { role: 'switch', defaultClosed: true }
    } else if (isTieKeywordInLabel(finalLabel) || isTieKeywordInLabel(nodeId)) {
      topologyRole = { role: 'switch', defaultClosed: false }
    }

    const deviceDecl: DslDeviceDecl = {
      kind: 'device',
      id: nodeId,
      symbolId: symbolDef.id,
      label: finalLabel,
      ...(switchState ? { switchState } : {}),
      ...(topologyRole ? { topologyRole } : {}),
      line: lineNo
    }
    devices.push(deviceDecl)
    declarations.push(deviceDecl)
    declById.set(nodeId, deviceDecl)
  }

  if (statementCount === 0 || (declarations.length === 0 && issues.length === 0)) {
    pushIssue(1, 'EMPTY_DSL', 'DSL 内容为空或未声明任何设备/母线节点')
  }

  // 第二遍：校验连线与横向母联引用完整性、自环、端口越界及边数硬上限
  const edges: DslEdgeDecl[] = []
  const ties: DslTieDecl[] = []

  const validateEndpointAgainstDecl = (ep: DslEndpointRef, lineNo: number): boolean => {
    const decl = declById.get(ep.nodeId)
    if (!decl) {
      pushIssue(lineNo, 'UNKNOWN_NODE_REF', `第 ${lineNo} 行：引用了未声明的节点 ID「${ep.nodeId}」`)
      return false
    }
    if (ep.portNumber !== undefined) {
      if (decl.kind === 'bus') {
        pushIssue(
          lineNo,
          'PORT_OUT_OF_RANGE',
          `第 ${lineNo} 行：母线「${ep.nodeId}」按比例自动挂接，不支持指定固定端口号 :${ep.portNumber}`
        )
        return false
      }
      const def = getBuiltinSymbolById(decl.symbolId) ?? customById.get(decl.symbolId)
      const portCount = def ? def.ports.length : 0
      if (ep.portNumber < 1 || ep.portNumber > portCount) {
        pushIssue(
          lineNo,
          'PORT_OUT_OF_RANGE',
          `第 ${lineNo} 行：设备「${ep.nodeId}」（${decl.symbolId}）仅有 ${portCount} 个端口，端口 :${ep.portNumber} 越界`
        )
        return false
      }
    }
    return true
  }

  for (const chain of pendingChains) {
    if (issues.length >= MAX_DSL_ISSUES) break
    const { line, endpoints } = chain
    let allValid = true
    for (const ep of endpoints) {
      if (!validateEndpointAgainstDecl(ep, line)) {
        allValid = false
      }
    }
    if (!allValid) continue

    for (let i = 0; i < endpoints.length - 1; i++) {
      const from = endpoints[i]
      const to = endpoints[i + 1]
      if (from.nodeId === to.nodeId) {
        pushIssue(line, 'SELF_LOOP', `第 ${line} 行：禁止节点自环连线 \`${from.nodeId} -> ${to.nodeId}\``)
        continue
      }
      if (edges.length >= MAX_DSL_EDGES) {
        pushIssue(line, 'TOO_MANY_EDGES', `第 ${line} 行：连线总数超过 ${MAX_DSL_EDGES} 条硬上限`)
        break
      }
      edges.push({ from, to, line })
    }
  }

  for (const tie of pendingTies) {
    if (issues.length >= MAX_DSL_ISSUES) break
    const { line, parts } = tie
    const epA = parseEndpointSpec(parts[0])
    const epMid = parseEndpointSpec(parts[1])
    const epB = parseEndpointSpec(parts[2])
    if (!epA.ok) {
      pushIssue(line, epA.code, `第 ${line} 行：${epA.message}`)
      continue
    }
    if (!epMid.ok) {
      pushIssue(line, epMid.code, `第 ${line} 行：${epMid.message}`)
      continue
    }
    if (!epB.ok) {
      pushIssue(line, epB.code, `第 ${line} 行：${epB.message}`)
      continue
    }

    const okA = validateEndpointAgainstDecl(epA.endpoint, line)
    const okMid = validateEndpointAgainstDecl(epMid.endpoint, line)
    const okB = validateEndpointAgainstDecl(epB.endpoint, line)
    if (!okA || !okMid || !okB) continue

    const busA = declById.get(epA.endpoint.nodeId)!
    const mid = declById.get(epMid.endpoint.nodeId)!
    const busB = declById.get(epB.endpoint.nodeId)!

    if (busA.id === busB.id || busA.id === mid.id || busB.id === mid.id) {
      pushIssue(line, 'SELF_LOOP', `第 ${line} 行：横向母联两端母线及联络开关不能指向同一节点`)
      continue
    }
    if (busA.kind !== 'bus' || busB.kind !== 'bus') {
      pushIssue(
        line,
        'INVALID_TIE_ENDPOINT',
        `第 ${line} 行：横向母联 \`--\` 两端必须为已声明的母线节点（${busA.id}、${busB.id}）`
      )
      continue
    }
    if (mid.kind !== 'device') {
      pushIssue(
        line,
        'INVALID_TIE_SWITCH',
        `第 ${line} 行：横向母联中间节点「${mid.id}」必须为设备/开关图元`
      )
      continue
    }
    if (edges.length + 2 > MAX_DSL_EDGES) {
      pushIssue(line, 'TOO_MANY_EDGES', `第 ${line} 行：连线总数超过 ${MAX_DSL_EDGES} 条硬上限`)
      break
    }

    // 母联开关若未显式标 `[合闸]`，默认置于分闸态以对齐正常分列运行习惯
    if (!mid.switchState && !mid.topologyRole) {
      mid.topologyRole = { role: 'switch', defaultClosed: false }
    }

    ties.push({
      busAId: busA.id,
      couplerId: mid.id,
      busBId: busB.id,
      line
    })
    edges.push(
      { from: { nodeId: busA.id }, to: { nodeId: mid.id }, line, isTieWire: true },
      { from: { nodeId: mid.id }, to: { nodeId: busB.id }, line, isTieWire: true }
    )
  }

  if (issues.length > 0) {
    return { ok: false, issues }
  }

  return {
    ok: true,
    ast: {
      pageName,
      hasExplicitPageName,
      direction,
      buses,
      devices,
      declarations,
      edges,
      ties
    },
    issues: []
  }
}
