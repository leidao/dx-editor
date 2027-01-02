import { parseEndpointSpec } from '#core/dsl/attrParser'
import {
  detectConnectionOperator,
  matchDirectivePrefix,
  splitByOperator,
  stripLeadingColonValue,
  stripLineComment,
  tokenizeDeclarationLine
} from '#core/dsl/lexer'
import { parseBusDeclarationTokens, splitDslSourceLines } from '#core/dsl/parserBusAndLines'
import { parseDeviceDeclarationTokens } from '#core/dsl/parserDevice'
import {
  validateConnectionsAndTies,
  type PendingChain,
  type PendingTie
} from '#core/dsl/parserValidate'
import {
  DSL_SYMBOL_ALIASES,
  resolveDslSymbolDef,
  sanitizeDslLabel
} from '#core/dsl/textSanitizer'
import {
  MAX_DSL_BYTES,
  MAX_DSL_EDGES,
  MAX_DSL_ID_LENGTH,
  MAX_DSL_ISSUES,
  MAX_DSL_LABEL_LENGTH,
  MAX_DSL_LINES,
  MAX_DSL_NODES,
  type DslBusDecl,
  type DslDeclaration,
  type DslDeviceDecl,
  type DslDirection,
  type DslEdgeDecl,
  type DslEndpointRef,
  type DslIssue,
  type DslIssueCode,
  type DslSwitchState,
  type DslTieDecl,
  type ParsedDslAst,
  type ParseDslOptions,
  type ParseDslResult
} from '#core/dsl/types'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import { MAX_PAGE_NAME_LENGTH } from '#core/types'

export {
  DSL_SYMBOL_ALIASES,
  MAX_DSL_BYTES,
  MAX_DSL_EDGES,
  MAX_DSL_ID_LENGTH,
  MAX_DSL_ISSUES,
  MAX_DSL_LABEL_LENGTH,
  MAX_DSL_LINES,
  MAX_DSL_NODES,
  resolveDslSymbolDef,
  sanitizeDslLabel
}
export type {
  DslBusDecl,
  DslDeclaration,
  DslDeviceDecl,
  DslDirection,
  DslEdgeDecl,
  DslEndpointRef,
  DslIssue,
  DslIssueCode,
  DslSwitchState,
  DslTieDecl,
  ParsedDslAst,
  ParseDslOptions,
  ParseDslResult
}

/**
 * 声明式文本 DSL 编译器前端（零外部依赖、0 回溯正则、永不抛未捕获异常）。
 */
export function parseDsl(source: string, options?: ParseDslOptions): ParseDslResult {
  const customSymbols = options?.customSymbols
  const customById = new Map<string, CoreSymbolDef>()
  if (Array.isArray(customSymbols)) {
    for (const sym of customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customById.set(sym.id, sym)
      }
    }
  }

  const splitRes = splitDslSourceLines(source)
  if (!splitRes.ok) {
    return { ok: false, issues: [splitRes.issue] }
  }
  const rawLines = splitRes.lines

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

  const pendingChains: PendingChain[] = []
  const pendingTies: PendingTie[] = []
  let statementCount = 0

  for (let idx = 0; idx < rawLines.length; idx++) {
    if (issues.length >= MAX_DSL_ISSUES) break
    const lineNo = idx + 1
    const trimmedRaw = rawLines[idx].trim()
    if (!trimmedRaw || trimmedRaw.startsWith('#') || trimmedRaw.startsWith('//')) continue

    const stripped = stripLineComment(trimmedRaw)
    if (stripped.unclosedQuote) {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：引号未闭合`)
      continue
    }
    const content = stripped.content
    if (!content) continue
    statementCount++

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
      if (segOk) pendingChains.push({ line: lineNo, endpoints })
      continue
    }
    if (connOp === 'tie') {
      const parts = splitByOperator(content, 'tie')
      if (parts.length !== 3 || parts.some(p => !p)) {
        pushIssue(lineNo, 'INVALID_TIE_SYNTAX', `第 ${lineNo} 行：横向母联语句格式应为 \`母线1 -- 联络开关 -- 母线2\``)
        continue
      }
      pendingTies.push({ line: lineNo, parts })
      continue
    }

    const pagePrefixLen = matchDirectivePrefix(content, ['page', '页面', '名称', 'title'])
    if (pagePrefixLen > 0) {
      const cleaned = sanitizeDslLabel(stripLeadingColonValue(content, pagePrefixLen), MAX_PAGE_NAME_LENGTH)
      if (!cleaned) {
        pushIssue(lineNo, 'INVALID_PAGE_NAME', `第 ${lineNo} 行：页面名称不能为空`)
      } else {
        pageName = cleaned
        hasExplicitPageName = true
      }
      continue
    }

    const dirPrefixLen = matchDirectivePrefix(content, ['direction', 'dir', '方向'])
    if (dirPrefixLen > 0) {
      const rawDir = stripLeadingColonValue(content, dirPrefixLen).toLowerCase()
      if (rawDir === 'tb' || rawDir === '上下' || rawDir === '纵向' || rawDir === '竖向' || rawDir === 'vertical') {
        direction = 'tb'
      } else if (rawDir === 'lr' || rawDir === '左右' || rawDir === '横向' || rawDir === 'horizontal') {
        direction = 'lr'
      } else {
        pushIssue(lineNo, 'INVALID_DIRECTION', `第 ${lineNo} 行：不支持的排版方向「${rawDir || content}」，请使用 tb/lr 或 上下/左右`)
      }
      continue
    }

    const lexed = tokenizeDeclarationLine(content)
    if (!lexed.ok) {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：${lexed.reason}`)
      continue
    }
    const tokens = lexed.tokens
    if (tokens.length === 0) continue

    const headWord = tokens[0].kind === 'word' ? tokens[0].value : ''
    if (headWord.toLowerCase() === 'bus' || headWord === '母线') {
      const busDecl = parseBusDeclarationTokens(tokens, lineNo, declById, declarations.length, pushIssue)
      if (busDecl) {
        buses.push(busDecl)
        declarations.push(busDecl)
        declById.set(busDecl.id, busDecl)
      }
      continue
    }

    const devDecl = parseDeviceDeclarationTokens(tokens, content, lineNo, customSymbols, declById, declarations.length, pushIssue)
    if (devDecl) {
      devices.push(devDecl)
      declarations.push(devDecl)
      declById.set(devDecl.id, devDecl)
    }
  }

  if (statementCount === 0 || (declarations.length === 0 && issues.length === 0)) {
    pushIssue(1, 'EMPTY_DSL', 'DSL 内容为空或未声明任何设备/母线节点')
  }

  const { edges, ties } = validateConnectionsAndTies(
    pendingChains,
    pendingTies,
    declById,
    customById,
    issues,
    pushIssue
  )

  if (issues.length > 0) return { ok: false, issues }
  return {
    ok: true,
    ast: { pageName, hasExplicitPageName, direction, buses, devices, declarations, edges, ties },
    issues: []
  }
}
