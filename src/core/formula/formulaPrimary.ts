import type { Token } from '#core/formula/formulaLexer'
import {
  BUILTIN_FUNCTIONS,
  FormulaParseException,
  isValidTargetId,
  type FormulaAstNode,
  type FormulaBuiltinName
} from '#core/formula/formulaTypes'

export type PrimaryParserHooks = {
  peek: () => Token
  consume: () => Token
  allocNode: <T extends FormulaAstNode>(node: T, pos: number) => T
  enterDepth: (nextDepth: number, pos: number) => void
  addDep: (pointId: string) => void
  parseExpression: (depth: number) => FormulaAstNode
}

export function parseFormulaPrimary(depth: number, hooks: PrimaryParserHooks): FormulaAstNode {
  const { peek, consume, allocNode, enterDepth, addDep, parseExpression } = hooks
  const tok = peek()

  if (tok.kind === 'number') {
    consume()
    return allocNode({ kind: 'number', value: tok.value }, tok.pos)
  }

  if (tok.kind === 'pointRef') {
    consume()
    addDep(tok.pointId)
    return allocNode({ kind: 'pointRef', pointId: tok.pointId }, tok.pos)
  }

  if (tok.kind === 'lparen') {
    consume()
    const nextDepth = depth + 1
    enterDepth(nextDepth, tok.pos)
    const inner = parseExpression(nextDepth)
    const close = peek()
    if (close.kind !== 'rparen') {
      throw new FormulaParseException('FORMULA_SYNTAX_ERROR', '缺少闭合右括号 ")"', close.pos)
    }
    consume()
    return inner
  }

  if (tok.kind === 'ident') {
    consume()
    if (tok.name === 'true' || tok.name === 'false') {
      return allocNode({ kind: 'boolean', value: tok.name === 'true' }, tok.pos)
    }

    const open = peek()
    if (open.kind !== 'lparen') {
      throw new FormulaParseException(
        'FORMULA_SYNTAX_ERROR',
        `未知标识符「${tok.name}」，测点引用请使用 \${${tok.name}} 或 P("${tok.name}")`,
        tok.pos
      )
    }

    if (tok.name === 'P') {
      consume()
      const nextDepth = depth + 1
      enterDepth(nextDepth, open.pos)
      const argTok = peek()
      if (argTok.kind !== 'string') {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          'P("pointId") 参数必须为测点 ID 字符串字面量',
          argTok.pos
        )
      }
      consume()
      const pointId = argTok.value.trim()
      if (!isValidTargetId(pointId)) {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          `P() 引用的测点 ID「${pointId || '空'}」无效`,
          argTok.pos
        )
      }
      const close = peek()
      if (close.kind !== 'rparen') {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          'P("pointId") 仅接受 1 个测点 ID 参数且需以 ")" 闭合',
          close.pos
        )
      }
      consume()
      addDep(pointId)
      return allocNode({ kind: 'pointRef', pointId }, tok.pos)
    }

    if (!BUILTIN_FUNCTIONS.has(tok.name as FormulaBuiltinName)) {
      throw new FormulaParseException('FORMULA_SYNTAX_ERROR', `不支持的函数「${tok.name}」`, tok.pos)
    }

    const fnName = tok.name as FormulaBuiltinName
    consume()
    const nextDepth = depth + 1
    enterDepth(nextDepth, open.pos)

    if (fnName === 'energized') {
      const argTok = peek()
      if (argTok.kind !== 'string') {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          'energized("uuidOrEntityId") 参数必须为图元 UUID 或设备 ID 字符串',
          argTok.pos
        )
      }
      consume()
      const targetId = argTok.value.trim()
      if (!isValidTargetId(targetId)) {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          `energized() 目标 ID「${targetId || '空'}」无效`,
          argTok.pos
        )
      }
      const close = peek()
      if (close.kind !== 'rparen') {
        throw new FormulaParseException(
          'FORMULA_SYNTAX_ERROR',
          'energized("uuidOrEntityId") 仅接受 1 个参数且需以 ")" 闭合',
          close.pos
        )
      }
      consume()
      return allocNode({ kind: 'call', name: 'energized', args: [], targetId }, tok.pos)
    }

    const args: FormulaAstNode[] = []
    if (peek().kind !== 'rparen') {
      while (true) {
        args.push(parseExpression(nextDepth))
        if (peek().kind === 'comma') {
          consume()
          continue
        }
        break
      }
    }
    const close = peek()
    if (close.kind !== 'rparen') {
      throw new FormulaParseException(
        'FORMULA_SYNTAX_ERROR',
        `函数 ${fnName}() 调用缺少闭合右括号 ")"`,
        close.pos
      )
    }
    consume()

    validateBuiltinArityInternal(fnName, args.length, tok.pos)
    return allocNode({ kind: 'call', name: fnName, args }, tok.pos)
  }

  if (tok.kind === 'string') {
    throw new FormulaParseException(
      'FORMULA_SYNTAX_ERROR',
      '字符串字面量仅可用于 P("pointId") 或 energized("id") 中',
      tok.pos
    )
  }

  throw new FormulaParseException(
    'FORMULA_SYNTAX_ERROR',
    tok.kind === 'eof' ? '公式意外结束，缺少运算数' : '公式语法错误',
    tok.pos
  )
}

function validateBuiltinArityInternal(name: FormulaBuiltinName, count: number, pos: number) {
  if (name === 'abs' && count !== 1) {
    throw new FormulaParseException('FORMULA_SYNTAX_ERROR', 'abs(x) 需要 1 个参数', pos)
  }
  if ((name === 'min' || name === 'max') && count < 1) {
    throw new FormulaParseException('FORMULA_SYNTAX_ERROR', `${name}(a, b, ...) 至少需要 1 个参数`, pos)
  }
  if (name === 'round' && count !== 1 && count !== 2) {
    throw new FormulaParseException('FORMULA_SYNTAX_ERROR', 'round(x[, n]) 需要 1 或 2 个参数', pos)
  }
  if (name === 'clamp' && count !== 3) {
    throw new FormulaParseException('FORMULA_SYNTAX_ERROR', 'clamp(x, lo, hi) 需要 3 个参数', pos)
  }
  if (name === 'if' && count !== 3) {
    throw new FormulaParseException(
      'FORMULA_SYNTAX_ERROR',
      'if(cond, thenExpr, elseExpr) 需要 3 个参数',
      pos
    )
  }
}
