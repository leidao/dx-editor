export const MAX_FORMULA_LENGTH = 512
export const MAX_FORMULA_AST_NODES = 128
export const MAX_FORMULA_DEPTH = 16

export type FormulaErrorCode =
  | 'EMPTY_FORMULA'
  | 'FORMULA_TOO_LONG'
  | 'TOO_MANY_AST_NODES'
  | 'MAX_DEPTH_EXCEEDED'
  | 'FORMULA_SYNTAX_ERROR'

export type FormulaBinaryOp =
  | '+'
  | '-'
  | '*'
  | '/'
  | '>'
  | '>='
  | '<'
  | '<='
  | '=='
  | '!='
  | '&&'
  | '||'

export type FormulaUnaryOp = '-' | '!'

export type FormulaBuiltinName =
  | 'abs'
  | 'min'
  | 'max'
  | 'round'
  | 'clamp'
  | 'if'
  | 'energized'

export type FormulaAstNode =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'pointRef'; readonly pointId: string }
  | { readonly kind: 'unary'; readonly op: FormulaUnaryOp; readonly operand: FormulaAstNode }
  | {
      readonly kind: 'binary'
      readonly op: FormulaBinaryOp
      readonly left: FormulaAstNode
      readonly right: FormulaAstNode
    }
  | {
      readonly kind: 'call'
      readonly name: FormulaBuiltinName
      readonly args: readonly FormulaAstNode[]
      readonly targetId?: string
    }

export type CompiledFormula = {
  readonly source: string
  readonly ast: FormulaAstNode
  readonly dependencies: readonly string[]
  readonly nodeCount: number
  readonly maxDepth: number
}

export type ParseFormulaResult =
  | ({ readonly ok: true } & CompiledFormula)
  | {
      readonly ok: false
      readonly code: FormulaErrorCode
      readonly message: string
      readonly position: number
    }

export type FormulaTemplate = {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly expression: string
}

export const FORMULA_TEMPLATES: readonly FormulaTemplate[] = Object.freeze([
  Object.freeze({
    id: 'multi-sum',
    label: '多路求和',
    description: '汇总多路进线或馈线有功功率',
    expression: 'round(${p1} + ${p2}, 1)'
  }),
  Object.freeze({
    id: 'load-rate',
    label: '负载率 %',
    description: '按额定容量计算实时负载率百分比并限制在合理区间',
    expression: 'clamp(round((abs(${power}) / 48) * 100, 1), 0, 200)'
  }),
  Object.freeze({
    id: 'two-way-diff',
    label: '两路差值',
    description: '计算两路母线电压、温度或有功功率的实时差值',
    expression: 'round(${p1} - ${p2}, 2)'
  })
])

const FORBIDDEN_IDS = new Set([
  '__proto__',
  'prototype',
  'constructor',
  ...Object.getOwnPropertyNames(Object.prototype)
])

const VALID_ID_RE = /^[\w:.-]{1,128}$/

export const BUILTIN_FUNCTIONS = new Set<FormulaBuiltinName>([
  'abs',
  'min',
  'max',
  'round',
  'clamp',
  'if',
  'energized'
])

export class FormulaParseException extends Error {
  readonly code: FormulaErrorCode
  readonly position: number

  constructor(code: FormulaErrorCode, message: string, position: number) {
    super(message)
    this.code = code
    this.position = position
  }
}

export function isValidTargetId(raw: string): boolean {
  return VALID_ID_RE.test(raw) && !FORBIDDEN_IDS.has(raw)
}
