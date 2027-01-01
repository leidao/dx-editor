import type { Point, Quality, Sample, Scalar } from '#core/types'
import { buildFormulaExecutionPlan, type FormulaTopologyPlan } from '#core/formula/formulaDag'
import { parseFormula } from '#core/formula/formulaParser'
import {
  FORMULA_TEMPLATES,
  MAX_FORMULA_AST_NODES,
  MAX_FORMULA_DEPTH,
  MAX_FORMULA_LENGTH,
  type CompiledFormula,
  type FormulaAstNode,
  type FormulaBinaryOp,
  type FormulaBuiltinName,
  type FormulaErrorCode,
  type FormulaTemplate,
  type FormulaUnaryOp,
  type ParseFormulaResult
} from '#core/formula/formulaTypes'

export {
  buildFormulaExecutionPlan,
  FORMULA_TEMPLATES,
  MAX_FORMULA_AST_NODES,
  MAX_FORMULA_DEPTH,
  MAX_FORMULA_LENGTH,
  parseFormula,
  type CompiledFormula,
  type FormulaAstNode,
  type FormulaBinaryOp,
  type FormulaBuiltinName,
  type FormulaErrorCode,
  type FormulaTemplate,
  type FormulaTopologyPlan,
  type FormulaUnaryOp,
  type ParseFormulaResult
}

export type FormulaEvalContext = {
  readonly getSample: (pointId: string) => Sample | undefined
  readonly getPoint?: (pointId: string) => Point | undefined
  readonly zeroWhenDeenergized?: boolean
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
        return { ok: false, quality: reading.quality === 'good' ? 'bad' : reading.quality }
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
      if (node.op === '!') return { ok: true, value: !toBoolean(inner.value) }
      const num = -toNumber(inner.value)
      return Number.isFinite(num)
        ? { ok: true, value: normalizeZero(num) }
        : { ok: false, quality: 'bad' }
    }

    case 'binary': {
      if (node.op === '&&') {
        const left = evalAst(node.left, ctx)
        if (!left.ok) return left
        if (!toBoolean(left.value)) return { ok: true, value: false }
        const right = evalAst(node.right, ctx)
        return !right.ok ? right : { ok: true, value: toBoolean(right.value) }
      }
      if (node.op === '||') {
        const left = evalAst(node.left, ctx)
        if (!left.ok) return left
        if (toBoolean(left.value)) return { ok: true, value: true }
        const right = evalAst(node.right, ctx)
        return !right.ok ? right : { ok: true, value: toBoolean(right.value) }
      }

      const left = evalAst(node.left, ctx)
      if (!left.ok) return left
      const right = evalAst(node.right, ctx)
      if (!right.ok) return right

      const a = toNumber(left.value)
      const b = toNumber(right.value)
      if (!Number.isFinite(a) || !Number.isFinite(b)) return { ok: false, quality: 'bad' }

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

      if (node.name === 'if') {
        const cond = evalAst(node.args[0], ctx)
        if (!cond.ok) return cond
        return toBoolean(cond.value) ? evalAst(node.args[1], ctx) : evalAst(node.args[2], ctx)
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
