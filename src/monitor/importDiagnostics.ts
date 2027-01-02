export const MAX_IMPORT_ISSUES = 30

export type ImportDiagnosticKind = 'syntax' | 'schema' | 'encoding' | 'size' | 'bitmap'

export type ImportDiagnosticIssue = {
  code: string
  path: string
  message: string
  line?: number
  column?: number
  offset?: number
  snippet?: string
}

export class ImportDiagnosticError extends Error {
  readonly kind: ImportDiagnosticKind
  readonly issues: ImportDiagnosticIssue[]
  readonly truncated: boolean

  constructor(
    message: string,
    issues: ImportDiagnosticIssue[],
    kind: ImportDiagnosticKind = 'schema',
    truncated = false
  ) {
    super(message)
    this.name = 'ImportDiagnosticError'
    this.kind = kind
    this.issues = issues
    this.truncated = truncated
  }
}

export function isImportDiagnosticError(error: unknown): error is ImportDiagnosticError {
  return error instanceof ImportDiagnosticError
}

export function joinPath(base: string, key: string | number): string {
  if (typeof key === 'number') {
    return base && base !== '$' ? `${base}[${key}]` : `[${key}]`
  }
  const simple = /^[A-Za-z_$][\w$]*$/.test(key)
  if (!base || base === '$') {
    return simple ? key : `[${JSON.stringify(key)}]`
  }
  return simple ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`
}

export class DiagnosticCollector {
  readonly issues: ImportDiagnosticIssue[] = []
  truncated = false
  readonly limit: number

  constructor(limit = MAX_IMPORT_ISSUES) {
    this.limit = limit
  }

  get full(): boolean {
    return this.truncated
  }

  get hasErrors(): boolean {
    return this.issues.length > 0
  }

  add(
    path: string,
    code: string,
    message: string,
    extra?: Pick<ImportDiagnosticIssue, 'line' | 'column' | 'offset' | 'snippet'>
  ): boolean {
    if (this.issues.length >= this.limit) {
      this.truncated = true
      return false
    }
    this.issues.push({
      code,
      path: path || '$',
      message,
      ...(extra ?? {})
    })
    return true
  }

  formatSummary(): string {
    const first = this.issues[0]
    if (!first) return '工程文件校验失败'
    const loc = first.line !== undefined && first.column !== undefined
      ? `第 ${first.line} 行，第 ${first.column} 列`
      : first.path && first.path !== '$'
        ? `路径：${first.path}`
        : ''
    const head = loc ? `${first.message}（${loc}）` : first.message
    if (this.issues.length === 1 && !this.truncated) return head
    return `${head}；共发现 ${this.issues.length}${this.truncated ? '+' : ''} 处问题`
  }

  throwIfAny(kind: ImportDiagnosticKind = 'schema'): void {
    if (!this.issues.length) return
    throw new ImportDiagnosticError(this.formatSummary(), this.issues.slice(), kind, this.truncated)
  }
}

function offsetToLineColumn(text: string, offset: number): { line: number; column: number } {
  const limit = Math.max(0, Math.min(offset, text.length))
  let line = 1
  let column = 1
  for (let i = 0; i < limit; i++) {
    const ch = text.charCodeAt(i)
    if (ch === 10) {
      line++
      column = 1
    } else if (ch === 13) {
      line++
      column = 1
      if (i + 1 < limit && text.charCodeAt(i + 1) === 10) i++
    } else {
      column++
    }
  }
  return { line, column }
}

function sanitizeLine(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code === 9) {
      out += ' '
    } else if (code < 0x20 || code === 0x7f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`
    } else {
      out += raw[i]
    }
  }
  return out
}

function buildSnippet(text: string, offset: number, maxLen = 72): string | undefined {
  if (!text.length) return undefined
  const clamped = Math.max(0, Math.min(offset, text.length))
  let lineStart = clamped
  while (lineStart > 0) {
    const c = text.charCodeAt(lineStart - 1)
    if (c === 10 || c === 13) break
    lineStart--
  }
  let lineEnd = clamped
  while (lineEnd < text.length) {
    const c = text.charCodeAt(lineEnd)
    if (c === 10 || c === 13) break
    lineEnd++
  }
  const colInLine = clamped - lineStart
  const rawLine = text.slice(lineStart, lineEnd)
  if (!rawLine.length) return undefined
  let start = 0
  let end = rawLine.length
  if (rawLine.length > maxLen) {
    const half = Math.floor(maxLen / 2)
    start = Math.max(0, Math.min(colInLine - half, rawLine.length - maxLen))
    end = Math.min(rawLine.length, start + maxLen)
  }
  const prefix = start > 0 ? '…' : ''
  const suffix = end < rawLine.length ? '…' : ''
  return prefix + sanitizeLine(rawLine.slice(start, end)) + suffix
}

type JsonSyntaxLocation = {
  offset: number
  reason: string
}

function isWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39
}

function isHex(code: number): boolean {
  return isDigit(code) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66)
}

/**
 * 显式状态栈 RFC 8259 JSON 语法定位器（零递归栈风险，不依赖宿主引擎 SyntaxError 文本格式）。
 */
function locateJsonSyntaxError(text: string): JsonSyntaxLocation {
  const len = text.length
  let i = 0
  // 兼容 UTF-8 BOM
  if (len > 0 && text.charCodeAt(0) === 0xfeff) i = 1

  const skipWs = () => {
    while (i < len && isWhitespace(text.charCodeAt(i))) i++
  }

  const scanString = (): JsonSyntaxLocation | null => {
    // 当前指向开引号 '"'
    i++
    while (i < len) {
      const code = text.charCodeAt(i)
      if (code === 0x22) {
        i++
        return null
      }
      if (code === 0x5c) {
        i++
        if (i >= len) return { offset: i - 1, reason: '字符串转义未完成，文件内容被截断' }
        const esc = text.charCodeAt(i)
        if (esc === 0x75) {
          for (let k = 1; k <= 4; k++) {
            if (i + k >= len) return { offset: i, reason: 'Unicode 转义序列不完整，文件内容被截断' }
            if (!isHex(text.charCodeAt(i + k))) {
              return { offset: i + k, reason: '字符串包含非法的 Unicode 转义字符' }
            }
          }
          i += 5
          continue
        }
        if (
          esc === 0x22 || esc === 0x5c || esc === 0x2f ||
          esc === 0x62 || esc === 0x66 || esc === 0x6e ||
          esc === 0x72 || esc === 0x74
        ) {
          i++
          continue
        }
        return { offset: i, reason: `字符串包含不支持的转义字符 "\\${text[i]}"` }
      }
      if (code < 0x20) {
        if (code === 0x0a || code === 0x0d) {
          return { offset: i, reason: '字符串缺少结束双引号或包含未转义换行' }
        }
        return { offset: i, reason: '字符串包含未转义的控制字符' }
      }
      i++
    }
    return { offset: len, reason: '字符串缺少结束双引号，文件内容被截断' }
  }

  const scanNumber = (): JsonSyntaxLocation | null => {
    if (text.charCodeAt(i) === 0x2d) {
      i++
      if (i >= len || !isDigit(text.charCodeAt(i))) {
        return { offset: i, reason: '负号后缺少数字' }
      }
    }
    if (text.charCodeAt(i) === 0x30) {
      i++
      if (i < len && isDigit(text.charCodeAt(i))) {
        return { offset: i, reason: '数字不允许出现多余前导零' }
      }
    } else if (isDigit(text.charCodeAt(i))) {
      while (i < len && isDigit(text.charCodeAt(i))) i++
    } else {
      return { offset: i, reason: '数字格式无效' }
    }
    if (i < len && text.charCodeAt(i) === 0x2e) {
      i++
      if (i >= len || !isDigit(text.charCodeAt(i))) {
        return { offset: i, reason: '小数点后缺少数字' }
      }
      while (i < len && isDigit(text.charCodeAt(i))) i++
    }
    if (i < len && (text.charCodeAt(i) === 0x65 || text.charCodeAt(i) === 0x45)) {
      i++
      if (i < len && (text.charCodeAt(i) === 0x2b || text.charCodeAt(i) === 0x2d)) i++
      if (i >= len || !isDigit(text.charCodeAt(i))) {
        return { offset: i, reason: '科学计数法指数后缺少数字' }
      }
      while (i < len && isDigit(text.charCodeAt(i))) i++
    }
    return null
  }

  const scanKeyword = (word: string): JsonSyntaxLocation | null => {
    for (let k = 0; k < word.length; k++) {
      if (i + k >= len) return { offset: len, reason: '文件内容意外截断' }
      if (text.charCodeAt(i + k) !== word.charCodeAt(k)) {
        return { offset: i + k, reason: `存在无法识别的关键字或字符 "${text[i + k]}"` }
      }
    }
    i += word.length
    return null
  }

  type Frame = { type: 'object' | 'array'; expect: 'first' | 'next' | 'colon' | 'value' }
  const stack: Frame[] = []

  skipWs()
  if (i >= len) return { offset: i, reason: '文件内容为空' }

  let expectingValue = true

  while (true) {
    skipWs()
    if (expectingValue) {
      if (i >= len) {
        return { offset: len, reason: '文件内容被截断，缺少值或闭合括号' }
      }
      const code = text.charCodeAt(i)
      if (code === 0x7b) {
        i++
        stack.push({ type: 'object', expect: 'first' })
        expectingValue = false
        continue
      }
      if (code === 0x5b) {
        i++
        stack.push({ type: 'array', expect: 'first' })
        expectingValue = false
        continue
      }
      if (code === 0x22) {
        const err = scanString()
        if (err) return err
        expectingValue = false
        continue
      }
      if (code === 0x27) {
        return { offset: i, reason: 'JSON 字符串必须使用双引号而非单引号' }
      }
      if (code === 0x2d || isDigit(code)) {
        const err = scanNumber()
        if (err) return err
        expectingValue = false
        continue
      }
      if (code === 0x74) {
        const err = scanKeyword('true')
        if (err) return err
        expectingValue = false
        continue
      }
      if (code === 0x66) {
        const err = scanKeyword('false')
        if (err) return err
        expectingValue = false
        continue
      }
      if (code === 0x6e) {
        const err = scanKeyword('null')
        if (err) return err
        expectingValue = false
        continue
      }
      if (code === 0x5d || code === 0x7d) {
        return { offset: i, reason: '存在多余的尾逗号或缺失值' }
      }
      if (code === 0x2f && i + 1 < len && (text.charCodeAt(i + 1) === 0x2f || text.charCodeAt(i + 1) === 0x2a)) {
        return { offset: i, reason: '标准 JSON 不支持注释语法' }
      }
      return { offset: i, reason: `存在意外字符 "${text[i]}"` }
    }

    if (stack.length === 0) {
      skipWs()
      if (i < len) {
        return { offset: i, reason: `JSON 结束后存在多余内容 "${text[i]}"` }
      }
      return { offset: i, reason: 'JSON 语法无效' }
    }

    const top = stack[stack.length - 1]
    if (top.type === 'object') {
      if (top.expect === 'first') {
        if (i >= len) return { offset: len, reason: '对象缺少闭合大括号 "}"，文件内容被截断' }
        const code = text.charCodeAt(i)
        if (code === 0x7d) {
          i++
          stack.pop()
          continue
        }
        if (code === 0x22) {
          const err = scanString()
          if (err) return err
          top.expect = 'colon'
          continue
        }
        if (code === 0x27) {
          return { offset: i, reason: '对象属性名必须使用双引号而非单引号' }
        }
        return { offset: i, reason: '对象属性名缺少双引号' }
      }
      if (top.expect === 'colon') {
        if (i >= len) return { offset: len, reason: '属性名后缺少冒号 ":"，文件内容被截断' }
        if (text.charCodeAt(i) !== 0x3a) {
          return { offset: i, reason: '属性名后缺少冒号 ":"' }
        }
        i++
        top.expect = 'next'
        expectingValue = true
        continue
      }
      if (top.expect === 'next') {
        if (i >= len) return { offset: len, reason: '对象缺少闭合大括号 "}"，文件内容被截断' }
        const code = text.charCodeAt(i)
        if (code === 0x7d) {
          i++
          stack.pop()
          continue
        }
        if (code === 0x2c) {
          i++
          skipWs()
          if (i >= len) return { offset: len, reason: '逗号后缺少属性名，文件内容被截断' }
          if (text.charCodeAt(i) === 0x7d) {
            return { offset: i, reason: '对象末尾存在多余的尾逗号' }
          }
          if (text.charCodeAt(i) === 0x22) {
            const err = scanString()
            if (err) return err
            top.expect = 'colon'
            continue
          }
          if (text.charCodeAt(i) === 0x27) {
            return { offset: i, reason: '对象属性名必须使用双引号而非单引号' }
          }
          return { offset: i, reason: '对象属性名缺少双引号' }
        }
        return { offset: i, reason: '对象属性之间缺少逗号 "," 或闭合大括号 "}"' }
      }
    } else {
      if (top.expect === 'first') {
        if (i >= len) return { offset: len, reason: '数组缺少闭合中括号 "]"，文件内容被截断' }
        if (text.charCodeAt(i) === 0x5d) {
          i++
          stack.pop()
          continue
        }
        top.expect = 'next'
        expectingValue = true
        continue
      }
      if (top.expect === 'next') {
        if (i >= len) return { offset: len, reason: '数组缺少闭合中括号 "]"，文件内容被截断' }
        const code = text.charCodeAt(i)
        if (code === 0x5d) {
          i++
          stack.pop()
          continue
        }
        if (code === 0x2c) {
          i++
          skipWs()
          if (i >= len) return { offset: len, reason: '逗号后缺少数组元素，文件内容被截断' }
          if (text.charCodeAt(i) === 0x5d) {
            return { offset: i, reason: '数组末尾存在多余的尾逗号' }
          }
          expectingValue = true
          continue
        }
        return { offset: i, reason: '数组元素之间缺少逗号 "," 或闭合中括号 "]"' }
      }
    }
  }
}

export function parseJsonWithDiagnostics(text: string): unknown {
  // 快速识别含 NUL 字节的二进制/截断压缩包等明显非 JSON 文件
  const nulIndex = text.indexOf('\u0000')
  if (nulIndex >= 0) {
    const { line, column } = offsetToLineColumn(text, nulIndex)
    const reason = '文件包含二进制空字节，疑似非 JSON 文本或已损坏'
    throw new ImportDiagnosticError(
      `文件不是有效的 JSON（第 ${line} 行，第 ${column} 列）：${reason}`,
      [{
        code: 'JSON_BINARY',
        path: '$',
        line,
        column,
        offset: nulIndex,
        message: reason,
        snippet: buildSnippet(text, nulIndex)
      }],
      'syntax'
    )
  }

  try {
    return JSON.parse(text)
  } catch {
    const { offset, reason } = locateJsonSyntaxError(text)
    const { line, column } = offsetToLineColumn(text, offset)
    const snippet = buildSnippet(text, offset)
    throw new ImportDiagnosticError(
      `文件不是有效的 JSON（第 ${line} 行，第 ${column} 列）：${reason}`,
      [{
        code: 'JSON_SYNTAX',
        path: '$',
        line,
        column,
        offset,
        message: reason,
        snippet
      }],
      'syntax'
    )
  }
}
