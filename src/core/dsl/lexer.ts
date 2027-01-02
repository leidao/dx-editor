import { isInlineSpace } from '#core/dsl/textSanitizer'

export type LexToken = {
  kind: 'word' | 'string' | 'bracket'
  value: string
  raw: string
}

/**
 * 剥离行内注释（引号外的 `//...` 或空白后的 `#...`），并检查引号闭合。
 */
export function stripLineComment(rawLine: string): { content: string; unclosedQuote?: boolean } {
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
export function tokenizeDeclarationLine(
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
export function detectConnectionOperator(content: string): 'arrow' | 'tie' | 'mixed' | 'none' {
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

export function splitByOperator(content: string, mode: 'arrow' | 'tie'): string[] {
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

export function stripLeadingColonValue(rawLine: string, keywordLen: number): string {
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

export function matchDirectivePrefix(content: string, prefixes: readonly string[]): number {
  const lower = content.toLowerCase()
  for (const prefix of prefixes) {
    if (!lower.startsWith(prefix)) continue
    if (content.length === prefix.length) return prefix.length
    const nextChar = content[prefix.length]
    const nextCode = content.charCodeAt(prefix.length)
    if (
      isInlineSpace(nextCode) ||
      nextChar === ':' ||
      nextChar === '：' ||
      nextChar === '"' ||
      nextChar === "'"
    ) {
      return prefix.length
    }
  }
  return -1
}
