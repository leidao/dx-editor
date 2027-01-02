import { MAX_DSL_ID_LENGTH, MAX_DSL_LABEL_LENGTH } from '#core/dsl/types'
import {
  CORE_SYMBOL_ALIASES,
  getBuiltinSymbolById,
  listBuiltinSymbols,
  type CoreSymbolDef
} from '#core/symbol/catalog'

export { CORE_SYMBOL_ALIASES as DSL_SYMBOL_ALIASES }

export const FORBIDDEN_DSL_IDS: ReadonlySet<string> = new Set<string>([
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

export function isInlineSpace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x3000
}

export function isAsciiAlphaNum(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a)
  )
}

export function isValidDslNodeId(id: string): boolean {
  if (!id || id.length > MAX_DSL_ID_LENGTH || FORBIDDEN_DSL_IDS.has(id)) return false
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

let cachedNormalizedSymbolLookup: Map<string, CoreSymbolDef> | null = null

function normalizeSymbolLookupKey(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === ' ' || ch === '\t') continue
    out += ch.toLowerCase()
  }
  return out
}

function getSymbolLookupMap(): Map<string, CoreSymbolDef> {
  if (cachedNormalizedSymbolLookup) return cachedNormalizedSymbolLookup
  const map = new Map<string, CoreSymbolDef>()
  for (const def of listBuiltinSymbols()) {
    map.set(def.id, def)
    map.set(def.id.toLowerCase(), def)
    map.set(normalizeSymbolLookupKey(def.id), def)
    map.set(normalizeSymbolLookupKey(def.name), def)
  }
  for (const [alias, targetId] of Object.entries(CORE_SYMBOL_ALIASES)) {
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
  customSymbols?: readonly CoreSymbolDef[]
): CoreSymbolDef | undefined {
  if (typeof typeToken !== 'string') return undefined
  const trimmed = typeToken.trim()
  if (!trimmed) return undefined
  const direct = getBuiltinSymbolById(trimmed)
  if (direct) return direct
  const lookup = getSymbolLookupMap()
  const builtinHit =
    lookup.get(trimmed.toLowerCase()) ?? lookup.get(normalizeSymbolLookupKey(trimmed))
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
 * 纯线性扫描清洗危险标签字符与脚本/样式注入片段（不动点迭代防嵌套绕过）。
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
