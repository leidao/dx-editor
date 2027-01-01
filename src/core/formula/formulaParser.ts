import { tokenize, type Token } from '#core/formula/formulaLexer'
import { parseFormulaPrimary } from '#core/formula/formulaPrimary'
import {
  FormulaParseException,
  MAX_FORMULA_AST_NODES,
  MAX_FORMULA_DEPTH,
  MAX_FORMULA_LENGTH,
  type FormulaAstNode,
  type FormulaBinaryOp,
  type ParseFormulaResult
} from '#core/formula/formulaTypes'

/**
 * 纯 TypeScript 手写递归下降安全解析器（零动态代码生成）。
 * 硬上限：长度 <= 512 字符、AST 节点 <= 128、括号/调用/一元嵌套深度 <= 16。
 */
export function parseFormula(raw: string): ParseFormulaResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, code: 'EMPTY_FORMULA', message: '计算公式不能为空', position: 0 }
  }
  if (raw.length > MAX_FORMULA_LENGTH) {
    return {
      ok: false,
      code: 'FORMULA_TOO_LONG',
      message: `计算公式长度不能超过 ${MAX_FORMULA_LENGTH} 个字符`,
      position: MAX_FORMULA_LENGTH
    }
  }

  try {
    const tokens = tokenize(raw)
    let cursor = 0
    let nodeCount = 0
    let maxDepthSeen = 0
    const depSet = new Set<string>()

    const peek = (): Token => tokens[cursor]
    const consume = (): Token => tokens[cursor++]

    const allocNode = <T extends FormulaAstNode>(node: T, pos: number): T => {
      nodeCount++
      if (nodeCount > MAX_FORMULA_AST_NODES) {
        throw new FormulaParseException(
          'TOO_MANY_AST_NODES',
          `计算公式复杂度超出上限（AST 节点不能超过 ${MAX_FORMULA_AST_NODES} 个）`,
          pos
        )
      }
      return node
    }

    const enterDepth = (nextDepth: number, pos: number) => {
      if (nextDepth > MAX_FORMULA_DEPTH) {
        throw new FormulaParseException(
          'MAX_DEPTH_EXCEEDED',
          `计算公式嵌套深度不能超过 ${MAX_FORMULA_DEPTH} 层`,
          pos
        )
      }
      if (nextDepth > maxDepthSeen) maxDepthSeen = nextDepth
    }

    const matchOp = (...ops: string[]): FormulaBinaryOp | null => {
      const tok = peek()
      if (tok.kind === 'op' && ops.includes(tok.op)) {
        consume()
        return tok.op as FormulaBinaryOp
      }
      return null
    }

    const parseExpression = (depth: number): FormulaAstNode => parseLogicalOr(depth)

    const parseLogicalOr = (depth: number): FormulaAstNode => {
      let left = parseLogicalAnd(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('||')
        if (!op) break
        left = allocNode({ kind: 'binary', op, left, right: parseLogicalAnd(depth) }, pos)
      }
      return left
    }

    const parseLogicalAnd = (depth: number): FormulaAstNode => {
      let left = parseEquality(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('&&')
        if (!op) break
        left = allocNode({ kind: 'binary', op, left, right: parseEquality(depth) }, pos)
      }
      return left
    }

    const parseEquality = (depth: number): FormulaAstNode => {
      let left = parseRelational(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('==', '!=')
        if (!op) break
        left = allocNode({ kind: 'binary', op, left, right: parseRelational(depth) }, pos)
      }
      return left
    }

    const parseRelational = (depth: number): FormulaAstNode => {
      let left = parseAdditive(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('>', '>=', '<', '<=')
        if (!op) break
        left = allocNode({ kind: 'binary', op, left, right: parseAdditive(depth) }, pos)
      }
      return left
    }

    const parseAdditive = (depth: number): FormulaAstNode => {
      let left = parseMultiplicative(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('+', '-')
        if (!op) break
        left = allocNode({ kind: 'binary', op, left, right: parseMultiplicative(depth) }, pos)
      }
      return left
    }

    const parseMultiplicative = (depth: number): FormulaAstNode => {
      let left = parseUnary(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('*', '/')
        if (!op) break
        left = allocNode({ kind: 'binary', op, left, right: parseUnary(depth) }, pos)
      }
      return left
    }

    const parseUnary = (depth: number): FormulaAstNode => {
      const tok = peek()
      if (tok.kind === 'op' && (tok.op === '-' || tok.op === '!')) {
        consume()
        const nextDepth = depth + 1
        enterDepth(nextDepth, tok.pos)
        return allocNode({ kind: 'unary', op: tok.op, operand: parseUnary(nextDepth) }, tok.pos)
      }
      return parseFormulaPrimary(depth, {
        peek,
        consume,
        allocNode,
        enterDepth,
        addDep: id => depSet.add(id),
        parseExpression
      })
    }

    enterDepth(1, 0)
    const ast = parseExpression(1)
    const trailing = peek()
    if (trailing.kind !== 'eof') {
      throw new FormulaParseException(
        'FORMULA_SYNTAX_ERROR',
        '公式尾部存在多余的未配对表达式或括号',
        trailing.pos
      )
    }

    return {
      ok: true,
      source: raw,
      ast,
      dependencies: Array.from(depSet),
      nodeCount,
      maxDepth: maxDepthSeen
    }
  } catch (err) {
    if (err instanceof FormulaParseException) {
      return { ok: false, code: err.code, message: err.message, position: err.position }
    }
    return {
      ok: false,
      code: 'FORMULA_SYNTAX_ERROR',
      message: err instanceof Error ? err.message : '公式解析失败',
      position: 0
    }
  }
}
