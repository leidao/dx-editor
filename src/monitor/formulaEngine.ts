import type { Point, Quality, Sample, Scalar } from './model'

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

const BUILTIN_FUNCTIONS = new Set<FormulaBuiltinName>([
  'abs',
  'min',
  'max',
  'round',
  'clamp',
  'if',
  'energized'
])

type Token =
  | { kind: 'number'; value: number; pos: number }
  | { kind: 'string'; value: string; pos: number }
  | { kind: 'pointRef'; pointId: string; pos: number }
  | { kind: 'ident'; name: string; pos: number }
  | { kind: 'op'; op: string; pos: number }
  | { kind: 'lparen'; pos: number }
  | { kind: 'rparen'; pos: number }
  | { kind: 'comma'; pos: number }
  | { kind: 'eof'; pos: number }

class FormulaParseException extends Error {
  constructor(
    readonly code: FormulaErrorCode,
    message: string,
    readonly position: number
  ) {
    super(message)
  }
}

function isValidTargetId(raw: string): boolean {
  return VALID_ID_RE.test(raw) && !FORBIDDEN_IDS.has(raw)
}

function isDigit(ch: number): boolean {
  return ch >= 0x30 && ch <= 0x39
}

function isIdentStart(ch: number): boolean {
  return (ch >= 0x41 && ch <= 0x5a) || (ch >= 0x61 && ch <= 0x7a) || ch === 0x5f
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || isDigit(ch)
}

function tokenize(source: string): Token[] {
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

    // ${pointId} 测点引用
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

    // 字符串字面量（用于 P("pointId") 与 energized("id")）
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
          const next = source[i]
          value += next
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

    // 数字字面量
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
        if (i < len && (source.charCodeAt(i) === 0x2b || source.charCodeAt(i) === 0x2d)) {
          i++
        }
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

    // 标识符 / 函数名
    if (isIdentStart(code)) {
      const start = i
      i++
      while (i < len && isIdentPart(source.charCodeAt(i))) i++
      tokens.push({ kind: 'ident', name: source.slice(start, i), pos: start })
      continue
    }

    // 括号与逗号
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

    // 双字符运算符
    const two = source.slice(i, i + 2)
    if (two === '>=' || two === '<=' || two === '==' || two === '!=' || two === '&&' || two === '||') {
      tokens.push({ kind: 'op', op: two, pos: i })
      i += 2
      continue
    }

    // 单字符运算符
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

/**
 * 纯 TypeScript 手写递归下降安全解析器（零动态代码生成）。
 * 硬上限：长度 <= 512 字符、AST 节点 <= 128、括号/调用/一元嵌套深度 <= 16。
 */
export function parseFormula(raw: string): ParseFormulaResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return {
      ok: false,
      code: 'EMPTY_FORMULA',
      message: '计算公式不能为空',
      position: 0
    }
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
        const right = parseLogicalAnd(depth)
        left = allocNode({ kind: 'binary', op, left, right }, pos)
      }
      return left
    }

    const parseLogicalAnd = (depth: number): FormulaAstNode => {
      let left = parseEquality(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('&&')
        if (!op) break
        const right = parseEquality(depth)
        left = allocNode({ kind: 'binary', op, left, right }, pos)
      }
      return left
    }

    const parseEquality = (depth: number): FormulaAstNode => {
      let left = parseRelational(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('==', '!=')
        if (!op) break
        const right = parseRelational(depth)
        left = allocNode({ kind: 'binary', op, left, right }, pos)
      }
      return left
    }

    const parseRelational = (depth: number): FormulaAstNode => {
      let left = parseAdditive(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('>', '>=', '<', '<=')
        if (!op) break
        const right = parseAdditive(depth)
        left = allocNode({ kind: 'binary', op, left, right }, pos)
      }
      return left
    }

    const parseAdditive = (depth: number): FormulaAstNode => {
      let left = parseMultiplicative(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('+', '-')
        if (!op) break
        const right = parseMultiplicative(depth)
        left = allocNode({ kind: 'binary', op, left, right }, pos)
      }
      return left
    }

    const parseMultiplicative = (depth: number): FormulaAstNode => {
      let left = parseUnary(depth)
      while (true) {
        const pos = peek().pos
        const op = matchOp('*', '/')
        if (!op) break
        const right = parseUnary(depth)
        left = allocNode({ kind: 'binary', op, left, right }, pos)
      }
      return left
    }

    const parseUnary = (depth: number): FormulaAstNode => {
      const tok = peek()
      if (tok.kind === 'op' && (tok.op === '-' || tok.op === '!')) {
        consume()
        const nextDepth = depth + 1
        enterDepth(nextDepth, tok.pos)
        const operand = parseUnary(nextDepth)
        return allocNode({ kind: 'unary', op: tok.op, operand }, tok.pos)
      }
      return parsePrimary(depth)
    }

    const parsePrimary = (depth: number): FormulaAstNode => {
      const tok = peek()

      if (tok.kind === 'number') {
        consume()
        return allocNode({ kind: 'number', value: tok.value }, tok.pos)
      }

      if (tok.kind === 'pointRef') {
        consume()
        depSet.add(tok.pointId)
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

        // P("pointId") 函数式测点引用
        if (tok.name === 'P') {
          consume() // '('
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
          depSet.add(pointId)
          return allocNode({ kind: 'pointRef', pointId }, tok.pos)
        }

        if (!BUILTIN_FUNCTIONS.has(tok.name as FormulaBuiltinName)) {
          throw new FormulaParseException(
            'FORMULA_SYNTAX_ERROR',
            `不支持的函数「${tok.name}」`,
            tok.pos
          )
        }

        const fnName = tok.name as FormulaBuiltinName
        consume() // '('
        const nextDepth = depth + 1
        enterDepth(nextDepth, open.pos)

        // energized("uuidOrEntityId") 专用参数校验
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

        validateBuiltinArity(fnName, args.length, tok.pos)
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
      return {
        ok: false,
        code: err.code,
        message: err.message,
        position: err.position
      }
    }
    return {
      ok: false,
      code: 'FORMULA_SYNTAX_ERROR',
      message: err instanceof Error ? err.message : '公式解析失败',
      position: 0
    }
  }
}

function validateBuiltinArity(name: FormulaBuiltinName, count: number, pos: number) {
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

export type FormulaTopologyPlan = {
  /** 按依赖拓扑序排列的合法计算点列表（上游在前，下游在后） */
  readonly ordered: readonly {
    readonly point: Point
    readonly compiled: CompiledFormula
  }[]
  /** 存在语法错误、缺失引用或处于循环依赖/环下游的无效计算点 ID 集合 */
  readonly invalidPointIds: ReadonlySet<string>
  /** 纯粹处于依赖环上的计算点 ID 列表（若无环则为空数组） */
  readonly cyclePointIds: readonly string[]
}

/**
 * 基于 Kahn 拓扑排序构建工程计算点求值顺序并精准剥离循环依赖环节点。
 */
export function buildFormulaExecutionPlan(points: readonly Point[]): FormulaTopologyPlan {
  const pointById = new Map<string, Point>()
  for (const pt of points) {
    if (pt && typeof pt.id === 'string') {
      pointById.set(pt.id, pt)
    }
  }

  const parsedMap = new Map<string, { point: Point; compiled: CompiledFormula }>()
  const invalidIds = new Set<string>()

  for (const pt of points) {
    if (!pt || typeof pt.formula !== 'string' || pt.formula.trim().length === 0) continue
    const res = parseFormula(pt.formula)
    if (!res.ok) {
      invalidIds.add(pt.id)
      continue
    }
    let missingRef = false
    for (const depId of res.dependencies) {
      if (!pointById.has(depId)) {
        missingRef = true
        break
      }
    }
    if (missingRef) {
      invalidIds.add(pt.id)
      continue
    }
    parsedMap.set(pt.id, { point: pt, compiled: res })
  }

  // 若引用了一个语法无效或缺失引用的公式点，自身也无法参与正常拓扑但并非环
  // 先对所有语法合法且引用存在的公式点跑 Kahn 拓扑排序查环
  const inDegree = new Map<string, number>()
  const downstream = new Map<string, string[]>()
  const upstreamFormulaDeps = new Map<string, string[]>()

  for (const id of parsedMap.keys()) {
    inDegree.set(id, 0)
    downstream.set(id, [])
    upstreamFormulaDeps.set(id, [])
  }

  for (const [id, entry] of parsedMap.entries()) {
    for (const depId of entry.compiled.dependencies) {
      if (parsedMap.has(depId)) {
        inDegree.set(id, (inDegree.get(id) ?? 0) + 1)
        downstream.get(depId)!.push(id)
        upstreamFormulaDeps.get(id)!.push(depId)
      }
    }
  }

  const queue: string[] = []
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id)
  }

  const ordered: { point: Point; compiled: CompiledFormula }[] = []
  let qHead = 0
  while (qHead < queue.length) {
    const u = queue[qHead++]
    const item = parsedMap.get(u)!
    // 若其上游依赖包含已知语法无效公式点，标为 invalid，否则按拓扑序加入执行队列
    const hasInvalidDep = item.compiled.dependencies.some(depId => invalidIds.has(depId))
    if (hasInvalidDep) {
      invalidIds.add(u)
    } else {
      ordered.push(item)
    }
    for (const v of downstream.get(u)!) {
      const nextDeg = (inDegree.get(v) ?? 0) - 1
      inDegree.set(v, nextDeg)
      if (nextDeg === 0) queue.push(v)
    }
  }

  // 未能入队的节点包含：环上节点 + 被环阻塞的下游节点
  const remaining = new Set<string>()
  for (const [id, deg] of inDegree.entries()) {
    if (deg > 0) {
      remaining.add(id)
      invalidIds.add(id)
    }
  }

  // 反向剥离在 remaining 子图中出度为 0 的纯下游节点，保留纯粹环上测点
  const cycleSet = new Set<string>(remaining)
  let stripped = true
  while (stripped && cycleSet.size > 0) {
    stripped = false
    for (const id of Array.from(cycleSet)) {
      const hasDownstreamInCycle = (downstream.get(id) ?? []).some(nextId => cycleSet.has(nextId))
      if (!hasDownstreamInCycle) {
        cycleSet.delete(id)
        stripped = true
      }
    }
  }

  const cyclePointIds = points
    .map(p => p.id)
    .filter(id => cycleSet.has(id))

  return {
    ordered,
    invalidPointIds: invalidIds,
    cyclePointIds
  }
}

export type FormulaEvalContext = {
  /** 读取测点当前实时样本 */
  readonly getSample: (pointId: string) => Sample | undefined
  /** 读取测点元数据（用于查被引用测点的 entityId） */
  readonly getPoint?: (pointId: string) => Point | undefined
  /** 当前计算点是否开启了「引用设备失电按 0 参与计算」 */
  readonly zeroWhenDeenergized?: boolean
  /** 拓扑带电判定回调（同时支持图元 uuid 与设备 entityId；未开启拓扑仿真时默认返回 true） */
  readonly isEnergized?: (uuidOrEntityId: string) => boolean
}

type EvalInternalResult =
  | { readonly ok: true; readonly value: number | boolean }
  | { readonly ok: false; readonly quality: Exclude<Quality, 'good'> }

function toNumber(val: number | boolean): number {
  return typeof val === 'boolean' ? (val ? 1 : 0) : val
}

function toBoolean(val: number | boolean): boolean {
  return typeof val === 'boolean' ? val : val !== 0
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n
}

function evalAst(node: FormulaAstNode, ctx: FormulaEvalContext): EvalInternalResult {
  switch (node.kind) {
    case 'number':
      return Number.isFinite(node.value)
        ? { ok: true, value: normalizeZero(node.value) }
        : { ok: false, quality: 'bad' }

    case 'boolean':
      return { ok: true, value: node.value }

    case 'pointRef': {
      const checkEnergized = ctx.isEnergized
      if (ctx.zeroWhenDeenergized && checkEnergized && ctx.getPoint) {
        const refPoint = ctx.getPoint(node.pointId)
        if (refPoint?.entityId && !checkEnergized(refPoint.entityId)) {
          return { ok: true, value: refPoint.type === 'boolean' ? false : 0 }
        }
      }
      const reading = ctx.getSample(node.pointId)
      if (!reading) return { ok: false, quality: 'offline' }
      if (reading.quality !== 'good' || reading.value === null) {
        return {
          ok: false,
          quality: reading.quality === 'good' ? 'bad' : reading.quality
        }
      }
      if (typeof reading.value === 'number') {
        return Number.isFinite(reading.value)
          ? { ok: true, value: normalizeZero(reading.value) }
          : { ok: false, quality: 'bad' }
      }
      if (typeof reading.value === 'boolean') {
        return { ok: true, value: reading.value }
      }
      const parsed = reading.value.trim() ? Number(reading.value) : NaN
      return Number.isFinite(parsed)
        ? { ok: true, value: normalizeZero(parsed) }
        : { ok: false, quality: 'bad' }
    }

    case 'unary': {
      const inner = evalAst(node.operand, ctx)
      if (!inner.ok) return inner
      if (node.op === '!') {
        return { ok: true, value: !toBoolean(inner.value) }
      }
      const num = -toNumber(inner.value)
      return Number.isFinite(num)
        ? { ok: true, value: normalizeZero(num) }
        : { ok: false, quality: 'bad' }
    }

    case 'binary': {
      // 逻辑与 / 逻辑或 严格惰性短路求值
      if (node.op === '&&') {
        const left = evalAst(node.left, ctx)
        if (!left.ok) return left
        if (!toBoolean(left.value)) return { ok: true, value: false }
        const right = evalAst(node.right, ctx)
        if (!right.ok) return right
        return { ok: true, value: toBoolean(right.value) }
      }
      if (node.op === '||') {
        const left = evalAst(node.left, ctx)
        if (!left.ok) return left
        if (toBoolean(left.value)) return { ok: true, value: true }
        const right = evalAst(node.right, ctx)
        if (!right.ok) return right
        return { ok: true, value: toBoolean(right.value) }
      }

      const left = evalAst(node.left, ctx)
      if (!left.ok) return left
      const right = evalAst(node.right, ctx)
      if (!right.ok) return right

      const a = toNumber(left.value)
      const b = toNumber(right.value)
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        return { ok: false, quality: 'bad' }
      }

      switch (node.op) {
        case '+': {
          const r = a + b
          return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
        }
        case '-': {
          const r = a - b
          return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
        }
        case '*': {
          const r = a * b
          return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
        }
        case '/': {
          if (b === 0) return { ok: false, quality: 'bad' }
          const r = a / b
          return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
        }
        case '>':
          return { ok: true, value: a > b }
        case '>=':
          return { ok: true, value: a >= b }
        case '<':
          return { ok: true, value: a < b }
        case '<=':
          return { ok: true, value: a <= b }
        case '==':
          return { ok: true, value: a === b }
        case '!=':
          return { ok: true, value: a !== b }
      }
      break
    }

    case 'call': {
      if (node.name === 'energized') {
        const targetId = node.targetId ?? ''
        const energized = ctx.isEnergized ? Boolean(ctx.isEnergized(targetId)) : true
        return { ok: true, value: energized }
      }

      // if(cond, thenExpr, elseExpr) 严格惰性短路求值，未执行分支中的离线或除零绝不污染结果
      if (node.name === 'if') {
        const cond = evalAst(node.args[0], ctx)
        if (!cond.ok) return cond
        return toBoolean(cond.value)
          ? evalAst(node.args[1], ctx)
          : evalAst(node.args[2], ctx)
      }

      const nums: number[] = []
      for (let i = 0; i < node.args.length; i++) {
        const res = evalAst(node.args[i], ctx)
        if (!res.ok) return res
        const n = toNumber(res.value)
        if (!Number.isFinite(n)) return { ok: false, quality: 'bad' }
        nums.push(n)
      }

      switch (node.name) {
        case 'abs':
          return { ok: true, value: normalizeZero(Math.abs(nums[0])) }

        case 'min':
          return { ok: true, value: normalizeZero(Math.min(...nums)) }

        case 'max':
          return { ok: true, value: normalizeZero(Math.max(...nums)) }

        case 'round': {
          const x = nums[0]
          const digitsRaw = nums.length >= 2 ? Math.trunc(nums[1]) : 0
          if (digitsRaw < -12 || digitsRaw > 12) return { ok: false, quality: 'bad' }
          if (digitsRaw === 0) {
            const r = Math.round(x)
            return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
          }
          if (digitsRaw > 0) {
            const factor = 10 ** digitsRaw
            const r = Math.round(x * factor) / factor
            return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
          }
          const invFactor = 10 ** (-digitsRaw)
          const r = Math.round(x / invFactor) * invFactor
          return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
        }

        case 'clamp': {
          const [x, lo, hi] = nums
          if (lo > hi) return { ok: false, quality: 'bad' }
          const r = Math.min(Math.max(x, lo), hi)
          return Number.isFinite(r) ? { ok: true, value: normalizeZero(r) } : { ok: false, quality: 'bad' }
        }
      }
      break
    }
  }

  return { ok: false, quality: 'bad' }
}

/**
 * 执行预编译公式 AST 并转换为目标测点类型 Sample。
 */
export function evaluateCompiledFormula(
  compiled: CompiledFormula,
  targetType: Point['type'],
  ts: number,
  ctx: FormulaEvalContext
): Sample {
  const result = evalAst(compiled.ast, ctx)
  if (!result.ok) {
    return { value: null, quality: result.quality, ts }
  }

  let value: Scalar | null = null
  if (targetType === 'number') {
    const n = toNumber(result.value)
    if (Number.isFinite(n)) value = normalizeZero(n)
  } else if (targetType === 'boolean') {
    value = toBoolean(result.value)
  } else if (targetType === 'string') {
    value = String(result.value)
  }

  if (value === null) {
    return { value: null, quality: 'bad', ts }
  }
  return { value, quality: 'good', ts }
}
