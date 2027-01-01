import { FormulaParseException, isValidTargetId } from '#core/formula/formulaTypes'

export type Token =
  | { kind: 'number'; value: number; pos: number }
  | { kind: 'string'; value: string; pos: number }
  | { kind: 'pointRef'; pointId: string; pos: number }
  | { kind: 'ident'; name: string; pos: number }
  | { kind: 'op'; op: string; pos: number }
  | { kind: 'lparen'; pos: number }
  | { kind: 'rparen'; pos: number }
  | { kind: 'comma'; pos: number }
  | { kind: 'eof'; pos: number }

function isDigit(ch: number): boolean {
  return ch >= 0x30 && ch <= 0x39
}

function isIdentStart(ch: number): boolean {
  return (ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a) || ch === 0x5f
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || isDigit(ch)
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = []
  const len = source.length
  let i = 0

  while (i < len) {
    const code = source.charCodeAt(i)
    if (code === 0x20 || code === 0x09 || code === 0x0d || code === 0x0a) {
      i++
      continue
    }
    if (code < 0x20 || code === 0x7f) {
      throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '公式包含非法控制字符', i)
    }

    if (code === 0x24) {
      if (source.charCodeAt(i + 1) !== 0x7b) {
        throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '测点引用应使用 ${pointId} 格式', i)
      }
      const start = i
      i += 2
      const closeIdx = source.indexOf('}', i)
      if (closeIdx < 0) {
        throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '测点引用缺少闭合右花括号 "}"', start)
      }
      const pointId = source.slice(i, closeIdx).trim()
      if (!isValidTargetId(pointId)) {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          `测点引用 ID「${pointId || '空'}」无效`,
          start
        )
      }
      tokens.push({ kind: 'pointRef', pointId, pos: start })
      i = closeIdx + 1
      continue
    }

    if (code === 0x22 || code === 0x27) {
      const quote = code
      const start = i
      i++
      let value = ''
      let closed = false
      while (i < len) {
        const ch = source.charCodeAt(i)
        if (ch < 0x20 || ch === 0x7f) {
          throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '字符串包含非法控制字符', i)
        }
        if (ch === quote) {
          i++
          closed = true
          break
        }
        if (ch === 0x5c) {
          i++
          if (i >= len) {
            throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '字符串转义未闭合', start)
          }
          value += source[i]
          i++
          continue
        }
        value += source[i]
        i++
      }
      if (!closed) {
        throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '字符串引号未闭合', start)
      }
      tokens.push({ kind: 'string', value, pos: start })
      continue
    }

    if (isDigit(code) || (code === 0x2e && isDigit(source.charCodeAt(i + 1)))) {
      const start = i
      let hasDot = false
      while (i < len && isDigit(source.charCodeAt(i))) i++
      if (i < len && source.charCodeAt(i) === 0x2e) {
        hasDot = true
        i++
        while (i < len && isDigit(source.charCodeAt(i))) i++
      }
      if (i < len && (source.charCodeAt(i) === 0x65 || source.charCodeAt(i) === 0x45)) {
        i++
        if (i < len && (source.charCodeAt(i) === 0x2b || source.charCodeAt(i) === 0x2d)) i++
        const expStart = i
        while (i < len && isDigit(source.charCodeAt(i))) i++
        if (i === expStart) {
          throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '科学计数法指数格式无效', start)
        }
      }
      if (i < len && (isIdentStart(source.charCodeAt(i)) || (hasDot && source.charCodeAt(i) === 0x2e))) {
        throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '数字字面量格式无效', start)
      }
      const rawNum = source.slice(start, i)
      const num = Number(rawNum)
      if (!Number.isFinite(num)) {
        throw new FormulaParseException('FORMULA_SYNTAX_ERROR', `数值「${rawNum}」超出有限范围`, start)
      }
      tokens.push({ kind: 'number', value: num, pos: start })
      continue
    }

    if (isIdentStart(code)) {
      const start = i
      i++
      while (i < len && isIdentPart(source.charCodeAt(i))) i++
      tokens.push({ kind: 'ident', name: source.slice(start, i), pos: start })
      continue
    }

    if (code === 0x28) {
      tokens.push({ kind: 'lparen', pos: i })
      i++
      continue
    }
    if (code === 0x29) {
      tokens.push({ kind: 'rparen', pos: i })
      i++
      continue
    }
    if (code === 0x2c) {
      tokens.push({ kind: 'comma', pos: i })
      i++
      continue
    }

    const two = source.slice(i, i + 2)
    if (two === '>=' || two === '<=' || two === '==' || two === '!=' || two === '&&' || two === '||') {
      tokens.push({ kind: 'op', op: two, pos: i })
      i += 2
      continue
    }

    const one = source[i]
    if (one === '+' || one === '-' || one === '*' || one === '/' || one === '>' || one === '<' || one === '!') {
      tokens.push({ kind: 'op', op: one, pos: i })
      i++
      continue
    }

    throw new FormulaParseException('FORMULA_SYNTAX_ERROR', `无法识别的字符「${one}」`, i)
  }

  tokens.push({ kind: 'eof', pos: len })
  return tokens
}
