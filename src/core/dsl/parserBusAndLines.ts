import { parseVoltageKeyValue } from '#core/dsl/attrParser'
import type { LexToken } from '#core/dsl/lexer'
import { isValidDslNodeId, sanitizeDslLabel } from '#core/dsl/textSanitizer'
import {
  MAX_DSL_BYTES,
  MAX_DSL_LINES,
  MAX_DSL_NODES,
  type DslBusDecl,
  type DslDeclaration,
  type DslIssue,
  type DslIssueCode
} from '#core/dsl/types'

const textEncoder = new TextEncoder()

export type IssuePusher = (line: number, code: DslIssueCode, message: string) => void

/**
 * 校验 32 KB UTF-8 字节硬上限与 300 行上限，单遍切分原始文本行。
 */
export function splitDslSourceLines(
  source: unknown
): { ok: true; lines: string[] } | { ok: false; issue: DslIssue } {
  if (typeof source !== 'string') {
    return {
      ok: false,
      issue: { line: 1, code: 'EMPTY_DSL', message: 'DSL 输入内容必须为文本字符串' }
    }
  }

  if (source.length > MAX_DSL_BYTES || textEncoder.encode(source).byteLength > MAX_DSL_BYTES) {
    return {
      ok: false,
      issue: {
        line: 1,
        code: 'INPUT_TOO_LARGE',
        message: `DSL 文本体积超过 ${MAX_DSL_BYTES} 字节（32 KB）安全上限`
      }
    }
  }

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
          issue: {
            line: MAX_DSL_LINES + 1,
            code: 'TOO_MANY_LINES',
            message: `DSL 行数超过 ${MAX_DSL_LINES} 行硬上限`
          }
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
        issue: {
          line: MAX_DSL_LINES + 1,
          code: 'TOO_MANY_LINES',
          message: `DSL 行数超过 ${MAX_DSL_LINES} 行硬上限`
        }
      }
    }
  }

  return { ok: true, lines: rawLines }
}

/**
 * 解析母线声明语句：`bus <ID> ["显示名"] [电压=...]` 或 `母线 <ID> ["显示名"] [电压=...]`
 */
export function parseBusDeclarationTokens(
  tokens: readonly LexToken[],
  lineNo: number,
  declById: ReadonlyMap<string, DslDeclaration>,
  currentDeclCount: number,
  pushIssue: IssuePusher
): DslBusDecl | null {
  if (tokens.length < 2 || tokens[1].kind === 'bracket') {
    pushIssue(
      lineNo,
      'SYNTAX_ERROR',
      `第 ${lineNo} 行：母线声明缺少节点 ID，示例 \`母线 B1 "10kV I段母线"\``
    )
    return null
  }
  const id = tokens[1].value.trim()
  if (!isValidDslNodeId(id)) {
    pushIssue(lineNo, 'INVALID_NODE_ID', `第 ${lineNo} 行：母线 ID「${id}」包含非法字符或为保留字`)
    return null
  }
  if (declById.has(id)) {
    pushIssue(lineNo, 'DUPLICATE_ID', `第 ${lineNo} 行：节点 ID「${id}」重复声明`)
    return null
  }
  if (currentDeclCount >= MAX_DSL_NODES) {
    pushIssue(
      lineNo,
      'TOO_MANY_NODES',
      `第 ${lineNo} 行：声明节点总数超过 ${MAX_DSL_NODES} 个硬上限`
    )
    return null
  }

  let label: string | undefined
  let voltage: string | undefined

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
        return null
      }
      continue
    }
    const v = parseVoltageKeyValue(tok.value)
    if (v) {
      voltage = v
    } else if (label === undefined) {
      label = sanitizeDslLabel(tok.value) || id
    } else {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：无法识别的母线属性「${tok.raw}」`)
      return null
    }
  }

  const finalLabel = label ?? (sanitizeDslLabel(id) || id)
  return {
    kind: 'bus',
    id,
    label: finalLabel,
    ...(voltage ? { voltage } : {}),
    line: lineNo
  }
}
