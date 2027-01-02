import {
  MAX_FORMULA_LENGTH,
  buildFormulaExecutionPlan,
  evaluateCompiledFormula,
  parseFormula,
  type FormulaTemplate,
} from '#core/formula/formulaEngine'
import {
  createPoint,
  newId,
  type Entity,
  type Point,
  type Project,
  type Sample,
  type Scalar,
  type SourceConfig,
} from '../model'
import type { CommitResult, ReferenceIndex } from './index'

export type QuickCreatePointRequest = {
  entityId: string
  seq: number
}

export type PointsPanelProps = {
  project: Project
  refs: ReferenceIndex
  initialEntityId?: string
  initialPointId?: string
  initialSourceId?: string
  quickCreateRequest: QuickCreatePointRequest | null
  onQuickCreateConsumed: () => void
  onCommit: (next: Project) => CommitResult
  onLocate: (uuid: string, pointId: string) => void
  onInsert: (pointId: string) => void
  onJumpToEntities: () => void
  onJumpToSources: () => void
  onDirtyChange?: (dirty: boolean) => void
  confirmDiscard?: (action: () => void) => void
}

export const PAGE_SIZE = 50

export type PointValueMode = 'source' | 'formula'

export type PointDraft = {
  entityId: string
  sourceId: string
  name: string
  key: string
  type: Point['type']
  unit: string
  precision: number | null
  low: number | null
  high: number | null
  trueText: string
  falseText: string
  simMode: Point['simulation']['mode']
  simValue: Scalar | null
  simAmplitude: number | null
  simPeriodSec: number | null
  valueMode: PointValueMode
  formula: string
  zeroWhenDeenergized: boolean
}

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor'])

export const TYPE_LABELS: Record<Point['type'], string> = {
  number: '数值',
  boolean: '开关',
  string: '文本',
}

export const SIM_MODE_LABELS: Record<Point['simulation']['mode'], string> = {
  sine: '正弦波',
  ramp: '斜坡波',
  toggle: '周期翻转',
  constant: '恒定值',
}

export function getAllowedSimModes(type: Point['type']): Point['simulation']['mode'][] {
  if (type === 'number') return ['sine', 'ramp', 'constant']
  if (type === 'boolean') return ['toggle', 'constant']
  return ['constant']
}

export function pointToDraft(point: Point): PointDraft {
  const hasFormula = typeof point.formula === 'string' && point.formula.trim().length > 0
  return {
    entityId: point.entityId,
    sourceId: point.sourceId,
    name: point.name,
    key: point.key,
    type: point.type,
    unit: point.unit,
    precision: point.precision,
    low: typeof point.low === 'number' && Number.isFinite(point.low) ? point.low : null,
    high: typeof point.high === 'number' && Number.isFinite(point.high) ? point.high : null,
    trueText: point.trueText,
    falseText: point.falseText,
    simMode: point.simulation.mode,
    simValue: point.simulation.value,
    simAmplitude: point.simulation.amplitude,
    simPeriodSec: point.simulation.periodSec,
    valueMode: hasFormula ? 'formula' : 'source',
    formula: hasFormula ? point.formula! : '',
    zeroWhenDeenergized: hasFormula ? Boolean(point.zeroWhenDeenergized) : true,
  }
}

export function makeNewDraft(entityId: string, sourceId: string): PointDraft {
  return pointToDraft(createPoint(entityId, sourceId))
}

export function isSamePointDraft(a: PointDraft, b: PointDraft): boolean {
  const sameMode = a.valueMode === b.valueMode
  const sameFormula =
    a.valueMode === 'formula' && b.valueMode === 'formula'
      ? a.formula === b.formula && a.zeroWhenDeenergized === b.zeroWhenDeenergized
      : sameMode
  return (
    sameFormula &&
    a.entityId === b.entityId &&
    a.sourceId === b.sourceId &&
    a.name === b.name &&
    a.key === b.key &&
    a.type === b.type &&
    a.unit === b.unit &&
    a.precision === b.precision &&
    a.low === b.low &&
    a.high === b.high &&
    a.trueText === b.trueText &&
    a.falseText === b.falseText &&
    a.simMode === b.simMode &&
    a.simValue === b.simValue &&
    a.simAmplitude === b.simAmplitude &&
    a.simPeriodSec === b.simPeriodSec
  )
}

export function fillTemplateWithProjectPoints(
  tpl: FormulaTemplate,
  points: readonly Point[],
  excludeId: string | null,
  preferredEntityId: string
): string {
  const eligible = points.filter(p => p.id !== excludeId)
  const numericSameEntity = eligible.filter(p => p.type === 'number' && p.entityId === preferredEntityId)
  const numericOther = eligible.filter(p => p.type === 'number' && p.entityId !== preferredEntityId)
  const nonNumeric = eligible.filter(p => p.type !== 'number')
  const ranked = [...numericSameEntity, ...numericOther, ...nonNumeric]
  const first = ranked[0]?.id
  const second = ranked[1]?.id ?? ranked[0]?.id
  if (!first) return tpl.expression
  return tpl.expression
    .replace(/\$\{power\}/g, `\${${first}}`)
    .replace(/\$\{p1\}/g, `\${${first}}`)
    .replace(/\$\{p2\}/g, `\${${second}}`)
}

export type FormulaPreviewDiagnostic =
  | {
      ok: true
      formattedValue: string
      dependencyCount: number
    }
  | {
      ok: false
      code: string
      reason: string
    }

export function evaluateDraftFormulaPreview(
  draft: PointDraft,
  points: readonly Point[],
  editingId: string | null
): FormulaPreviewDiagnostic {
  const raw = draft.formula
  if (!raw.trim()) {
    return {
      ok: false,
      code: 'EMPTY_FORMULA',
      reason: '请输入计算公式，或点击上方模板一键填入',
    }
  }
  if (raw.length > MAX_FORMULA_LENGTH) {
    return {
      ok: false,
      code: 'FORMULA_TOO_LONG',
      reason: `计算公式长度不能超过 ${MAX_FORMULA_LENGTH} 个字符`,
    }
  }

  const parsed = parseFormula(raw)
  if (!parsed.ok) {
    return {
      ok: false,
      code: parsed.code,
      reason: `语法错误：${parsed.message}`,
    }
  }

  const draftId = editingId ?? '__draft_formula_point__'
  const draftPoint: Point = createPoint(
    draft.entityId || points[0]?.entityId || 'draft-entity',
    draft.sourceId || points[0]?.sourceId || 'sim',
    {
      id: draftId,
      name: draft.name.trim() || '当前计算点',
      key: draft.key.trim() || `calc.${draftId}`,
      type: draft.type,
      unit: draft.type === 'number' ? draft.unit.trim() : '',
      precision: draft.type === 'number' ? (draft.precision ?? 1) : 0,
      trueText: draft.trueText.trim() || '合闸',
      falseText: draft.falseText.trim() || '分闸',
      formula: raw.trim(),
      ...(draft.zeroWhenDeenergized ? { zeroWhenDeenergized: true } : {}),
    }
  )

  const candidatePoints: Point[] = editingId
    ? points.map(p => (p.id === editingId ? draftPoint : p))
    : [...points, draftPoint]

  const pointById = new Map<string, Point>()
  for (const pt of candidatePoints) pointById.set(pt.id, pt)

  for (const depId of parsed.dependencies) {
    if (!pointById.has(depId)) {
      return {
        ok: false,
        code: 'MISSING_FORMULA_POINT',
        reason: `引用丢失：测点「${depId}」不存在`,
      }
    }
  }

  const plan = buildFormulaExecutionPlan(candidatePoints)
  if (plan.cyclePointIds.length > 0) {
    const cycleLabels = plan.cyclePointIds.map(id => {
      const pt = pointById.get(id)
      return pt?.name ? `${pt.name}(${id})` : id
    })
    return {
      ok: false,
      code: 'FORMULA_CYCLE',
      reason: `循环依赖（FORMULA_CYCLE）：${cycleLabels.join(' → ')}`,
    }
  }

  if (plan.invalidPointIds.has(draftId)) {
    return {
      ok: false,
      code: 'UPSTREAM_FORMULA_INVALID',
      reason: '上游被引用计算点的公式存在错误或缺失依赖，无法求值',
    }
  }

  const workingSamples = new Map<string, Sample>()
  for (const pt of candidatePoints) {
    if (pt.id === draftId) continue
    workingSamples.set(pt.id, {
      value: pt.simulation.value,
      quality: 'good',
      ts: 0,
    })
  }

  const getSample = (id: string) => workingSamples.get(id)
  const getPoint = (id: string) => pointById.get(id)
  const isEnergized = () => true

  for (const item of plan.ordered) {
    const evaluated = evaluateCompiledFormula(item.compiled, item.point.type, 0, {
      getSample,
      getPoint,
      zeroWhenDeenergized: Boolean(item.point.zeroWhenDeenergized),
      isEnergized,
    })
    workingSamples.set(item.point.id, evaluated)
  }

  const targetSample =
    workingSamples.get(draftId) ??
    evaluateCompiledFormula(parsed, draft.type, 0, {
      getSample,
      getPoint,
      zeroWhenDeenergized: draft.zeroWhenDeenergized,
      isEnergized,
    })

  if (targetSample.quality !== 'good' || targetSample.value === null) {
    return {
      ok: false,
      code: 'FORMULA_EVAL_ERROR',
      reason: '试算异常：当前参数下出现除零或非法数值（结果为 bad），请检查分母与表达式',
    }
  }

  let formattedValue = ''
  if (draft.type === 'number' && typeof targetSample.value === 'number') {
    const prec =
      draft.precision !== null && Number.isInteger(draft.precision) && draft.precision >= 0 && draft.precision <= 6
        ? draft.precision
        : 1
    const unitSuffix = draft.unit.trim() ? ` ${draft.unit.trim()}` : ''
    formattedValue = `${targetSample.value.toFixed(prec)}${unitSuffix}`
  } else if (draft.type === 'boolean' && typeof targetSample.value === 'boolean') {
    const label = targetSample.value ? draft.trueText.trim() || '合闸' : draft.falseText.trim() || '分闸'
    formattedValue = `${label} (${String(targetSample.value)})`
  } else {
    formattedValue = String(targetSample.value)
  }

  return {
    ok: true,
    formattedValue,
    dependencyCount: parsed.dependencies.length,
  }
}

export function filterPointList(
  points: Point[],
  entityFilter: string,
  sourceFilter: string,
  keyword: string,
  entityMap: Map<string, Entity>,
  sourceMap: Map<string, SourceConfig>
): Point[] {
  const q = keyword.trim().toLowerCase()
  if (!entityFilter && !sourceFilter && !q) return points
  return points.filter((p) => {
    if (entityFilter && p.entityId !== entityFilter) return false
    if (sourceFilter && p.sourceId !== sourceFilter) return false
    if (!q) return true
    const ent = entityMap.get(p.entityId)
    const src = sourceMap.get(p.sourceId)
    return [p.name, p.id, p.key, p.unit, p.formula, ent?.code, ent?.name, src?.name, p.sourceId].some((field) =>
      (field || '').toLowerCase().includes(q)
    )
  })
}

export function validateFieldPath(path: string): string | null {
  const trimmed = path.trim()
  if (!trimmed) return null
  const segments = trimmed.split('.')
  if (segments.some((s) => !s)) {
    return 'JSON 字段路径不能包含空段（例如首尾多余的点号或连续点号）。'
  }
  const bad = segments.find((s) => FORBIDDEN_PATH_SEGMENTS.has(s))
  if (bad) {
    return `JSON 字段路径禁止包含原型属性名「${bad}」。`
  }
  return null
}

export function fmtPointLimit(val: number): string {
  return String(Number(val.toPrecision(12)))
}

export function getPointDependencyReason(
  pointId: string,
  points: readonly Point[],
  refs: ReferenceIndex
): string | null {
  const bindings = refs.pointObjects.get(pointId) ?? []
  if (bindings.length > 0) {
    return `受 ${bindings.length} 个画布图形绑定引用，请先在画布解除绑定`
  }
  const formulaRefs = points.filter((other) => {
    if (other.id === pointId || !other.formula) return false
    const parsed = parseFormula(other.formula)
    return parsed.ok && parsed.dependencies.includes(pointId)
  })
  if (formulaRefs.length > 0) {
    return `被计算点「${formulaRefs[0].name}」等 ${formulaRefs.length} 条公式引用，请先解除公式引用`
  }
  return null
}

export function buildValidatedPointFromDraft(params: {
  readonly draft: PointDraft
  readonly mode: 'create' | 'edit'
  readonly editingId: string | null
  readonly points: readonly Point[]
  readonly entityMap: Map<string, Entity>
  readonly sourceMap: Map<string, SourceConfig>
}): { ok: true; point: Point } | { ok: false; error: string } {
  const { draft, mode, editingId, points, entityMap, sourceMap } = params
  const name = draft.name.trim()
  const rawKey = draft.key.trim()
  const unit = draft.unit.trim()
  const trueText = draft.trueText.trim() || '合闸'
  const falseText = draft.falseText.trim() || '分闸'
  const trimmedFormula = draft.valueMode === 'formula' ? draft.formula.trim() : ''

  if (!draft.entityId || !entityMap.has(draft.entityId)) {
    return { ok: false, error: '请选择所属设备。若尚无设备，请先在「设备台账」中创建。' }
  }
  if (!draft.sourceId || !sourceMap.has(draft.sourceId)) {
    return { ok: false, error: '请选择数据源。' }
  }
  if (!name) {
    return { ok: false, error: '请填写测点名称（例如：A相电流、合闸状态）。' }
  }

  const allocatedId = editingId ?? newId('pt')
  if (mode === 'create' && draft.valueMode === 'formula' && !trimmedFormula && !rawKey) {
    return { ok: false, error: '请输入计算公式，或切换回「数据源 / 模拟」模式。' }
  }

  const effectiveKey =
    trimmedFormula.length > 0 && !rawKey
      ? `calc.${allocatedId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
      : rawKey

  if (!effectiveKey) {
    return { ok: false, error: '请填写 JSON 字段路径（例如 bay1.amps 或 qf101.closed）。' }
  }
  const pathErr = validateFieldPath(effectiveKey)
  if (pathErr) {
    return { ok: false, error: pathErr }
  }

  if (draft.valueMode === 'formula' && trimmedFormula.length > 0) {
    const diag = evaluateDraftFormulaPreview(draft, points, editingId)
    if (!diag.ok) {
      return { ok: false, error: diag.reason }
    }
  }

  if (draft.type === 'number') {
    if (draft.precision === null || !Number.isInteger(draft.precision) || draft.precision < 0 || draft.precision > 6) {
      return { ok: false, error: '小数精度须为 0 ~ 6 之间的整数。' }
    }
    if (draft.low !== null && draft.high !== null && draft.low >= draft.high) {
      return { ok: false, error: '下限告警阈值必须小于上限告警阈值。' }
    }
    if (typeof draft.simValue !== 'number' || !Number.isFinite(draft.simValue)) {
      return { ok: false, error: '数值测点的模拟基值必须为有效数字。' }
    }
    if (draft.simMode !== 'constant' && (draft.simAmplitude === null || !Number.isFinite(draft.simAmplitude) || draft.simAmplitude < 0)) {
      return { ok: false, error: '模拟幅度必须为大于等于 0 的数字。' }
    }
  }

  if (
    draft.simMode !== 'constant' &&
    (draft.simPeriodSec === null || !Number.isFinite(draft.simPeriodSec) || draft.simPeriodSec <= 0)
  ) {
    return { ok: false, error: '模拟周期必须大于 0 秒。' }
  }

  const patch: Partial<Point> = {
    id: allocatedId,
    name,
    key: effectiveKey,
    type: draft.type,
    unit: draft.type === 'number' ? unit : '',
    precision: draft.type === 'number' ? (draft.precision ?? 1) : 0,
    trueText,
    falseText,
    simulation: {
      mode: draft.simMode,
      value:
        draft.type === 'number'
          ? (typeof draft.simValue === 'number' ? draft.simValue : 0)
          : draft.type === 'boolean'
            ? Boolean(draft.simValue)
            : String(draft.simValue ?? ''),
      amplitude: draft.type === 'number' ? (draft.simAmplitude ?? 0) : 0,
      periodSec: draft.simPeriodSec ?? 20,
    },
  }
  if (draft.type === 'number' && draft.low !== null) patch.low = draft.low
  if (draft.type === 'number' && draft.high !== null) patch.high = draft.high
  if (trimmedFormula.length > 0) {
    patch.formula = trimmedFormula
    if (draft.zeroWhenDeenergized) patch.zeroWhenDeenergized = true
  }

  const basePoint = createPoint(draft.entityId, draft.sourceId, patch)
  if (trimmedFormula.length === 0) {
    delete basePoint.formula
    delete basePoint.zeroWhenDeenergized
  } else if (!draft.zeroWhenDeenergized) {
    delete basePoint.zeroWhenDeenergized
  }
  return { ok: true, point: basePoint }
}
