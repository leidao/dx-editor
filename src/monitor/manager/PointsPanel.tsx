import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, InputNumber, Pagination, Popconfirm, Segmented, Select, Switch, App as AntApp } from 'antd'
import type { InputRef } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import {
  AimOutlined,
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  FunctionOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PlusCircleOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import {
  FORMULA_TEMPLATES,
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
import { compactSourceLabel, useSourceChoices } from '../sourceChoices'
import ReferencePicker from '../ReferencePicker'
import ReferenceSummary from './ReferenceSummary'
import type { CommitResult, ReferenceIndex } from './index'

export type QuickCreatePointRequest = {
  entityId: string
  seq: number
}

type PointsPanelProps = {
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

const PAGE_SIZE = 50

type PointValueMode = 'source' | 'formula'

type PointDraft = {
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

const TYPE_LABELS: Record<Point['type'], string> = {
  number: '数值',
  boolean: '开关',
  string: '文本',
}

const SIM_MODE_LABELS: Record<Point['simulation']['mode'], string> = {
  sine: '正弦波',
  ramp: '斜坡波',
  toggle: '周期翻转',
  constant: '恒定值',
}

function getAllowedSimModes(type: Point['type']): Point['simulation']['mode'][] {
  if (type === 'number') return ['sine', 'ramp', 'constant']
  if (type === 'boolean') return ['toggle', 'constant']
  return ['constant']
}

function pointToDraft(point: Point): PointDraft {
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

function makeNewDraft(entityId: string, sourceId: string): PointDraft {
  return pointToDraft(createPoint(entityId, sourceId))
}

function isSamePointDraft(a: PointDraft, b: PointDraft): boolean {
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

function fillTemplateWithProjectPoints(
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

type FormulaPreviewDiagnostic =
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

function evaluateDraftFormulaPreview(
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
  for (const pt of candidatePoints) {
    pointById.set(pt.id, pt)
  }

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

  // 构建静态基值样本快照，并按拓扑序先行推演所有上游计算点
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

function filterPointList(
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

function validateFieldPath(path: string): string | null {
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

function fmtPointLimit(val: number): string {
  return String(Number(val.toPrecision(12)))
}

type PointTableRowProps = {
  point: Point
  entityCode?: string
  entityName?: string
  sourceKind?: SourceConfig['kind']
  sourceLabel: string
  sourceSummary: string
  showCompactSource: boolean
  boundRefs: ReferenceIndex['pointObjects'] extends Map<string, infer V> ? V : never
  depReason: string | null
  isSelected: boolean
  isConfirmingDelete: boolean
  onSelect: (point: Point) => void
  onInsert: (pointId: string) => void
  onLocate: (uuid: string, pointId: string) => void
  onRequestDeleteConfirm: (pointId: string) => void
  onCancelDeleteConfirm: () => void
  onConfirmDelete: (point: Point) => void
}

const PointTableRow = React.memo<PointTableRowProps>(function PointTableRow({
  point,
  entityCode,
  entityName,
  sourceKind,
  sourceLabel,
  sourceSummary,
  showCompactSource,
  boundRefs,
  depReason,
  isSelected,
  isConfirmingDelete,
  onSelect,
  onInsert,
  onLocate,
  onRequestDeleteConfirm,
  onCancelDeleteConfirm,
  onConfirmDelete,
}) {
  const rangeText =
    point.type === 'number'
      ? `${point.low !== undefined ? fmtPointLimit(point.low) : '−∞'} ~ ${
          point.high !== undefined ? fmtPointLimit(point.high) : '+∞'
        }${point.unit ? ` ${point.unit}` : ''}`
      : point.type === 'boolean'
        ? `${point.trueText} / ${point.falseText}`
        : '文本信号'

  const entityTitle = entityCode ? `${entityCode} · ${entityName ?? ''}` : '未知设备'

  return (
    <tr
      className={isSelected ? 'is-selected' : undefined}
      onClick={() => onSelect(point)}
    >
      <td>
        <div className="dx-data-manager__point-name">
          <span className="dx-data-manager__cell-primary" title={point.name}>
            {point.name}
          </span>
          {boundRefs && boundRefs.length > 0 && (
            <ReferencePicker
              targets={boundRefs.map(obj => obj.ref)}
              entityId={point.entityId}
              label={`定位测点 ${point.name} 的关联图形`}
              onLocate={uuid => onLocate(uuid, point.id)}
              className="dx-data-manager__badge dx-data-manager__badge--blue dx-data-manager__mono"
            >
              <AimOutlined />
              {boundRefs.length}图
            </ReferencePicker>
          )}
        </div>
        <div
          className="dx-data-manager__cell-sub dx-data-manager__mono"
          title={point.formula ? `计算公式：${point.formula}` : point.key || '本地模拟'}
        >
          {point.formula
            ? `公式 · ${point.formula}`
            : point.key || `模拟 · ${SIM_MODE_LABELS[point.simulation.mode]}`}
        </div>
        {showCompactSource && (
          <div className="dx-data-manager__compact-source" title={sourceLabel}>
            {sourceSummary}
          </div>
        )}
      </td>
      <td className="dx-data-manager__col-optional">
        <div
          className="dx-data-manager__cell-primary dx-data-manager__mono"
          title={entityTitle}
        >
          {entityCode ?? '未知设备'}
        </div>
        {entityName && (
          <div className="dx-data-manager__cell-sub" title={entityName}>
            {entityName}
          </div>
        )}
      </td>
      <td className="dx-data-manager__col-optional">
        <span
          className={`dx-data-manager__badge dx-data-manager__source-label ${
            sourceKind === 'sim'
              ? 'dx-data-manager__badge--teal'
              : 'dx-data-manager__badge--blue'
          }`}
          title={sourceLabel}
        >
          {sourceSummary}
        </span>
      </td>
      <td className="dx-data-manager__col-optional">
        <div className="dx-data-manager__badge-group">
          <span className="dx-data-manager__badge" title={TYPE_LABELS[point.type]}>
            {TYPE_LABELS[point.type]}
          </span>
          {point.type === 'number' && point.unit && (
            <span className="dx-data-manager__mono dx-data-manager__unit-text" title={point.unit}>
              {point.unit}
            </span>
          )}
        </div>
        <div className="dx-data-manager__cell-sub dx-data-manager__mono" title={rangeText}>
          {rangeText}
        </div>
      </td>
      <td className="dx-data-manager__col-actions">
        <div className="dx-data-manager__row-actions">
          <button
            type="button"
            className="dx-data-manager__icon-btn dx-data-manager__icon-btn--primary"
            title="插入此测点到画布"
            onClick={e => {
              e.stopPropagation()
              onInsert(point.id)
            }}
            aria-label={`将测点 ${point.name} 插入画布`}
          >
            <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <circle cx="8" cy="8" r="6.25" />
              <path d="M8 5.2v5.6M5.2 8h5.6" strokeLinecap="round" />
            </svg>
            <span>插入</span>
          </button>
          {depReason ? (
            <button
              type="button"
              className="dx-data-manager__icon-btn dx-data-manager__icon-btn--danger"
              disabled
              title={depReason}
              onClick={e => e.stopPropagation()}
              aria-label={depReason}
            >
              <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="3.5" y="7" width="9" height="6.5" rx="1.2" />
                <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" strokeLinecap="round" />
              </svg>
            </button>
          ) : isConfirmingDelete ? (
            <Popconfirm
              open
              title={`确认删除测点「${point.name}」？`}
              description="删除后可通过编辑器撤销恢复。"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true, size: 'small' }}
              cancelButtonProps={{ size: 'small' }}
              onOpenChange={open => {
                if (!open) onCancelDeleteConfirm()
              }}
              onConfirm={e => {
                e?.stopPropagation()
                onCancelDeleteConfirm()
                onConfirmDelete(point)
              }}
              onCancel={e => {
                e?.stopPropagation()
                onCancelDeleteConfirm()
              }}
            >
              <button
                type="button"
                className="dx-data-manager__icon-btn dx-data-manager__icon-btn--danger"
                onClick={e => e.stopPropagation()}
                title="删除测点"
                aria-label={`删除测点 ${point.name}`}
              >
                <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
                  <path d="M2.8 4.2h10.4M6.2 4.2V2.9c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.3 4.2l.6 8.8c0 .6.5 1 1.1 1h4c.6 0 1.1-.4 1.1-1l.6-8.8M6.7 7v4.2M9.3 7v4.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </Popconfirm>
          ) : (
            <button
              type="button"
              className="dx-data-manager__icon-btn dx-data-manager__icon-btn--danger"
              onClick={e => {
                e.stopPropagation()
                onRequestDeleteConfirm(point.id)
              }}
              title="删除测点"
              aria-label={`删除测点 ${point.name}`}
            >
              <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
                <path d="M2.8 4.2h10.4M6.2 4.2V2.9c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.3M4.3 4.2l.6 8.8c0 .6.5 1 1.1 1h4c.6 0 1.1-.4 1.1-1l.6-8.8M6.7 7v4.2M9.3 7v4.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          )}
        </div>
      </td>
    </tr>
  )
})

const PointsPanel: React.FC<PointsPanelProps> = ({
  project,
  refs,
  initialEntityId,
  initialPointId,
  initialSourceId,
  quickCreateRequest,
  onQuickCreateConsumed,
  onCommit,
  onLocate,
  onInsert,
  onJumpToEntities,
  onJumpToSources,
  onDirtyChange,
  confirmDiscard,
}) => {
  const { message } = AntApp.useApp()
  const [keyword, setKeyword] = useState('')
  const [entityFilter, setEntityFilter] = useState<string>(initialEntityId || '')
  const [sourceFilter, setSourceFilter] = useState<string>(initialSourceId || '')
  const [{ initialMatch, initialPage }] = useState(() => {
    const matches = project.points.filter(point =>
      (!initialEntityId || point.entityId === initialEntityId) &&
      (!initialSourceId || point.sourceId === initialSourceId)
    )
    const index = initialPointId ? Math.max(0, matches.findIndex(p => p.id === initialPointId)) : 0
    return { initialMatch: matches[index] ?? null, initialPage: Math.floor(index / PAGE_SIZE) + 1 }
  })
  const [page, setPage] = useState(initialPage)

  const [selectedId, setSelectedId] = useState<string | null>(() => initialMatch?.id ?? null)
  const [draft, setDraft] = useState<PointDraft>(() => {
    if (initialMatch) return pointToDraft(initialMatch)
    return makeNewDraft(
      initialEntityId || project.entities[0]?.id || '',
      initialSourceId || project.sources[0]?.id || ''
    )
  })
  // 新建时固定本次预填值，之后改变左侧筛选不应改变比较基准。
  const [createBaseline, setCreateBaseline] = useState<PointDraft | null>(() =>
    project.points.length === 0 ? draft : null
  )
  const mode = createBaseline ? 'create' : 'edit'
  const [error, setError] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const nameInputRef = useRef<InputRef>(null)
  const formulaInputRef = useRef<TextAreaRef>(null)
  const formulaCursorRef = useRef<{ start: number; end: number } | null>(null)
  const tableWrapRef = useRef<HTMLDivElement>(null)
  const lastSyncedRef = useRef<{ id: string; draft: PointDraft } | null>(
    initialMatch ? { id: initialMatch.id, draft: pointToDraft(initialMatch) } : null
  )

  const entityMap = useMemo(() => {
    const map = new Map<string, Entity>()
    for (const e of project.entities) map.set(e.id, e)
    return map
  }, [project.entities])

  const sourceMap = useMemo(() => {
    const map = new Map<string, SourceConfig>()
    for (const s of project.sources) map.set(s.id, s)
    return map
  }, [project.sources])

  const pointMap = useMemo(() => {
    const map = new Map<string, Point>()
    for (const p of project.points) map.set(p.id, p)
    return map
  }, [project.points])

  const entityOptions = useMemo(
    () =>
      project.entities.map((e) => ({
        value: e.id,
        label: `${e.code} · ${e.name}`,
      })),
    [project.entities]
  )

  const editingPointId = mode === 'edit' ? selectedId : null

  const insertablePointOptions = useMemo(
    () =>
      project.points.map((pt) => {
        const ent = entityMap.get(pt.entityId)
        const prefix = ent?.code ? `${ent.code} · ` : ''
        const unitHint = pt.type === 'number' && pt.unit ? ` (${pt.unit})` : ''
        const selfHint = editingPointId === pt.id ? ' [当前测点]' : ''
        return {
          value: pt.id,
          label: `${prefix}${pt.name}${unitHint} · ${pt.id}${selfHint}`,
        }
      }),
    [project.points, entityMap, editingPointId]
  )

  const formulaPreview = useMemo(
    () =>
      draft.valueMode === 'formula'
        ? evaluateDraftFormulaPreview(draft, project.points, editingPointId)
        : null,
    [draft, project.points, editingPointId]
  )

  const { labels, selectProps } = useSourceChoices(project.sources)

  const selectedPoint = useMemo(
    () => (mode === 'edit' && selectedId ? pointMap.get(selectedId) ?? null : null),
    [mode, selectedId, pointMap]
  )

  const savedDraft = useMemo(
    () => (selectedPoint ? pointToDraft(selectedPoint) : null),
    [selectedPoint]
  )

  const baselineDraft = createBaseline ?? savedDraft
  const isDirty = Boolean(baselineDraft && !isSamePointDraft(draft, baselineDraft))

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => () => { onDirtyChange?.(false) }, [onDirtyChange])

  const filteredPoints = useMemo(
    () => filterPointList(project.points, entityFilter, sourceFilter, keyword, entityMap, sourceMap),
    [project.points, entityFilter, sourceFilter, keyword, entityMap, sourceMap]
  )

  const totalPages = Math.max(1, Math.ceil(filteredPoints.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage)
  }, [page, currentPage])

  useEffect(() => {
    tableWrapRef.current?.scrollTo({ top: 0 })
  }, [currentPage])

  const pagedPoints = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE
    return filteredPoints.slice(start, start + PAGE_SIZE)
  }, [filteredPoints, currentPage])

  const selectedIndexInFiltered = useMemo(
    () => (mode === 'edit' && selectedId ? filteredPoints.findIndex((p) => p.id === selectedId) : -1),
    [mode, selectedId, filteredPoints]
  )
  const selectedPageInFiltered =
    selectedIndexInFiltered >= 0 ? Math.floor(selectedIndexInFiltered / PAGE_SIZE) + 1 : null

  const beginCreate = useCallback((entityId: string, sourceId: string) => {
    const nextDraft = makeNewDraft(entityId, sourceId)
    lastSyncedRef.current = null
    setCreateBaseline(nextDraft)
    setSelectedId(null)
    setDraft(nextDraft)
    setError(null)
    setListError(null)
  }, [])

  const applySelection = (point: Point | null) => {
    if (point) {
      const nextDraft = pointToDraft(point)
      lastSyncedRef.current = { id: point.id, draft: nextDraft }
      setCreateBaseline(null)
      setSelectedId(point.id)
      setDraft(nextDraft)
    } else {
      lastSyncedRef.current = null
      setSelectedId(null)
    }
    setError(null)
    setListError(null)
  }

  const syncAfterFilterChange = (nextEntity: string, nextSource: string, nextKeyword: string) => {
    const nextFiltered = filterPointList(
      project.points,
      nextEntity,
      nextSource,
      nextKeyword,
      entityMap,
      sourceMap
    )
    if (mode === 'edit' && !isDirty) {
      const existingIdx = selectedId ? nextFiltered.findIndex((p) => p.id === selectedId) : -1
      if (existingIdx >= 0) {
        setPage(Math.floor(existingIdx / PAGE_SIZE) + 1)
      } else if (nextFiltered.length > 0) {
        applySelection(nextFiltered[0])
        setPage(1)
      } else {
        applySelection(null)
        setPage(1)
      }
    } else {
      setPage(1)
    }
  }

  // 响应外部筛选同步（例如从设备台账或数据源跳转过来）
  const prevExternalFilterRef = useRef({ initialEntityId, initialSourceId })
  useEffect(() => {
    const prev = prevExternalFilterRef.current
    if (prev.initialEntityId === initialEntityId && prev.initialSourceId === initialSourceId) {
      return
    }
    prevExternalFilterRef.current = { initialEntityId, initialSourceId }
    const nextEntity = initialEntityId !== undefined ? initialEntityId : entityFilter
    const nextSource = initialSourceId !== undefined ? initialSourceId : sourceFilter
    if (initialEntityId !== undefined) setEntityFilter(initialEntityId)
    if (initialSourceId !== undefined) setSourceFilter(initialSourceId)
    syncAfterFilterChange(nextEntity, nextSource, keyword)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEntityId, initialSourceId])

  // 响应从设备台账发起的「快速新建测点」
  useEffect(() => {
    if (!quickCreateRequest) return
    setEntityFilter(quickCreateRequest.entityId)
    setSourceFilter('')
    setKeyword('')
    setPage(1)
    beginCreate(quickCreateRequest.entityId, project.sources[0]?.id || '')
    onQuickCreateConsumed()
    setTimeout(() => nameInputRef.current?.focus(), 0)
  }, [quickCreateRequest, project.sources, onQuickCreateConsumed, beginCreate])

  useEffect(() => {
    if (quickCreateRequest || mode !== 'edit') return
    if (selectedId && !pointMap.has(selectedId)) {
      const fallback = filteredPoints[0] ?? null
      if (fallback) {
        applySelection(fallback)
      } else if (project.points.length === 0) {
        beginCreate(entityFilter || project.entities[0]?.id || '', project.sources[0]?.id || '')
      } else {
        applySelection(null)
      }
    } else if (!selectedId && filteredPoints.length > 0) {
      applySelection(filteredPoints[0])
    }
  }, [quickCreateRequest, mode, selectedId, pointMap, filteredPoints, project.points.length, project.entities, project.sources, entityFilter, beginCreate])

  // 当编辑对象在外部发生更新（如 CSV 导入、撤销/重做）时同步表单，但不覆盖未保存草稿
  useEffect(() => {
    if (quickCreateRequest || mode !== 'edit' || !selectedPoint || !savedDraft) return
    const last = lastSyncedRef.current
    if (!last || last.id !== selectedPoint.id) {
      lastSyncedRef.current = { id: selectedPoint.id, draft: savedDraft }
      setDraft(savedDraft)
      return
    }
    if (!isSamePointDraft(last.draft, savedDraft)) {
      const hadUnsaved = !isSamePointDraft(draft, last.draft)
      lastSyncedRef.current = { id: selectedPoint.id, draft: savedDraft }
      if (!hadUnsaved) {
        setDraft(savedDraft)
      }
    }
  }, [quickCreateRequest, mode, selectedPoint, savedDraft, draft])

  const runWithGuard = (action: () => void) => {
    if (isDirty && confirmDiscard) {
      confirmDiscard(action)
    } else {
      action()
    }
  }

  const handleEntityFilterChange = (val?: string) => {
    const nextEntity = val || ''
    setEntityFilter(nextEntity)
    syncAfterFilterChange(nextEntity, sourceFilter, keyword)
  }

  const handleSourceFilterChange = (val?: string) => {
    const nextSource = val || ''
    setSourceFilter(nextSource)
    syncAfterFilterChange(entityFilter, nextSource, keyword)
  }

  const handleKeywordChange = (nextKeyword: string) => {
    setKeyword(nextKeyword)
    syncAfterFilterChange(entityFilter, sourceFilter, nextKeyword)
  }

  const handleClearFilters = () => {
    setKeyword('')
    setEntityFilter('')
    setSourceFilter('')
    syncAfterFilterChange('', '', '')
  }

  const startCreate = () => {
    runWithGuard(() => {
      beginCreate(
        entityFilter || project.entities[0]?.id || '',
        sourceFilter || project.sources[0]?.id || ''
      )
      setTimeout(() => nameInputRef.current?.focus(), 0)
    })
  }

  const selectPointRef = useRef<(point: Point) => void>(() => {})
  selectPointRef.current = (point: Point) => {
    if (mode === 'edit' && selectedId === point.id) return
    runWithGuard(() => {
      applySelection(point)
    })
  }
  const selectPoint = useCallback((point: Point) => {
    selectPointRef.current(point)
  }, [])
  const handleDeleteRef = useRef<(point: Point) => void>(() => {})
  const handleConfirmDeleteStable = useCallback((point: Point) => {
    handleDeleteRef.current(point)
  }, [])
  const handleCancelDeleteConfirm = useCallback(() => {
    setConfirmDeleteId(null)
  }, [])

  const handleResetDraft = () => {
    if (mode === 'edit' && savedDraft && selectedPoint) {
      lastSyncedRef.current = { id: selectedPoint.id, draft: savedDraft }
      setDraft(savedDraft)
      setError(null)
    }
  }

  const locateSelectedInList = () => {
    if (!selectedPoint) return
    if (selectedPageInFiltered !== null) {
      setPage(selectedPageInFiltered)
      return
    }
    setKeyword('')
    setEntityFilter('')
    setSourceFilter('')
    const idx = project.points.findIndex((p) => p.id === selectedPoint.id)
    setPage(idx >= 0 ? Math.floor(idx / PAGE_SIZE) + 1 : 1)
  }

  const handleTypeChange = (nextType: Point['type']) => {
    setDraft((prev) => {
      if (prev.type === nextType) return prev
      const allowedModes = getAllowedSimModes(nextType)
      const nextMode = allowedModes.includes(prev.simMode) ? prev.simMode : allowedModes[0]
      let nextVal: Scalar
      if (nextType === 'number') {
        nextVal = typeof prev.simValue === 'number' && Number.isFinite(prev.simValue) ? prev.simValue : 50
      } else if (nextType === 'boolean') {
        nextVal = typeof prev.simValue === 'boolean' ? prev.simValue : true
      } else {
        nextVal = typeof prev.simValue === 'string' ? prev.simValue : '正常'
      }
      return {
        ...prev,
        type: nextType,
        simMode: nextMode,
        simValue: nextVal,
        precision: nextType === 'number' ? prev.precision : 0,
      }
    })
  }

  const getDependencyReason = (pointId: string): string | null => {
    const bindings = refs.pointObjects.get(pointId) ?? []
    if (bindings.length > 0) {
      return `受 ${bindings.length} 个画布图形绑定引用，请先在画布解除绑定`
    }
    const formulaRefs = project.points.filter((other) => {
      if (other.id === pointId || !other.formula) return false
      const parsed = parseFormula(other.formula)
      return parsed.ok && parsed.dependencies.includes(pointId)
    })
    if (formulaRefs.length > 0) {
      return `被计算点「${formulaRefs[0].name}」等 ${formulaRefs.length} 条公式引用，请先解除公式引用`
    }
    return null
  }

  const syncFormulaCursor = () => {
    const el = formulaInputRef.current?.resizableTextArea?.textArea
    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      formulaCursorRef.current = { start: el.selectionStart, end: el.selectionEnd }
    }
  }

  const handleValueModeChange = (nextMode: PointValueMode) => {
    setError(null)
    formulaCursorRef.current = null
    setDraft((prev) => {
      if (prev.valueMode === nextMode) return prev
      return {
        ...prev,
        valueMode: nextMode,
        zeroWhenDeenergized:
          nextMode === 'formula' && !prev.formula.trim() ? true : prev.zeroWhenDeenergized,
      }
    })
  }

  const handleApplyTemplate = (tpl: FormulaTemplate) => {
    setError(null)
    const filled = fillTemplateWithProjectPoints(
      tpl,
      project.points,
      editingPointId,
      draft.entityId
    )
    formulaCursorRef.current = { start: filled.length, end: filled.length }
    setDraft((prev) => ({
      ...prev,
      valueMode: 'formula',
      formula: filled,
    }))
    setTimeout(() => {
      const el = formulaInputRef.current?.resizableTextArea?.textArea
      if (el) {
        el.focus()
        el.setSelectionRange(filled.length, filled.length)
      }
    }, 0)
  }

  const handleInsertPointRef = (refPointId: string) => {
    if (!refPointId) return
    setError(null)
    const token = `\${${refPointId}}`
    const el = formulaInputRef.current?.resizableTextArea?.textArea
    const currentText = draft.formula
    const start =
      formulaCursorRef.current !== null
        ? Math.min(Math.max(0, formulaCursorRef.current.start), currentText.length)
        : el && typeof el.selectionStart === 'number'
          ? Math.min(Math.max(0, el.selectionStart), currentText.length)
          : currentText.length
    const end =
      formulaCursorRef.current !== null
        ? Math.min(Math.max(start, formulaCursorRef.current.end), currentText.length)
        : el && typeof el.selectionEnd === 'number'
          ? Math.min(Math.max(start, el.selectionEnd), currentText.length)
          : currentText.length

    const nextFormula = currentText.slice(0, start) + token + currentText.slice(end)
    const nextPos = start + token.length
    formulaCursorRef.current = { start: nextPos, end: nextPos }
    setDraft((prev) => ({
      ...prev,
      valueMode: 'formula',
      formula: nextFormula,
    }))
    setTimeout(() => {
      const inputEl = formulaInputRef.current?.resizableTextArea?.textArea
      if (inputEl) {
        inputEl.focus()
        inputEl.setSelectionRange(nextPos, nextPos)
      }
    }, 0)
  }

  const handleSave = () => {
    setError(null)
    setListError(null)

    const name = draft.name.trim()
    const rawKey = draft.key.trim()
    const unit = draft.unit.trim()
    const trueText = draft.trueText.trim() || '合闸'
    const falseText = draft.falseText.trim() || '分闸'
    const trimmedFormula = draft.valueMode === 'formula' ? draft.formula.trim() : ''

    if (!draft.entityId || !entityMap.has(draft.entityId)) {
      setError('请选择所属设备。若尚无设备，请先在「设备台账」中创建。')
      return
    }
    if (!draft.sourceId || !sourceMap.has(draft.sourceId)) {
      setError('请选择数据源。')
      return
    }
    if (!name) {
      setError('请填写测点名称（例如：A相电流、合闸状态）。')
      return
    }

    const editingId = mode === 'edit' ? selectedId : null
    const allocatedId = editingId ?? newId('pt')

    // 新建测点且处于计算公式模式但未输入公式、也未填写字段路径时，给出直白提示
    if (mode === 'create' && draft.valueMode === 'formula' && !trimmedFormula && !rawKey) {
      setError('请输入计算公式，或切换回「数据源 / 模拟」模式。')
      return
    }

    // 计算公式模式支持零门槛自动补齐合法字段路径；若切回数据源/模拟或清空公式，则按原规则校验字段路径并彻底清理公式键
    const effectiveKey =
      trimmedFormula.length > 0 && !rawKey
        ? `calc.${allocatedId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        : rawKey

    if (!effectiveKey) {
      setError('请填写 JSON 字段路径（例如 bay1.amps 或 qf101.closed）。')
      return
    }
    const pathErr = validateFieldPath(effectiveKey)
    if (pathErr) {
      setError(pathErr)
      return
    }

    if (draft.valueMode === 'formula' && trimmedFormula.length > 0) {
      const diag = evaluateDraftFormulaPreview(draft, project.points, editingId)
      if (!diag.ok) {
        setError(diag.reason)
        return
      }
    }

    if (draft.type === 'number') {
      if (draft.precision === null || !Number.isInteger(draft.precision) || draft.precision < 0 || draft.precision > 6) {
        setError('小数精度须为 0 ~ 6 之间的整数。')
        return
      }
      if (draft.low !== null && draft.high !== null && draft.low >= draft.high) {
        setError('下限告警阈值必须小于上限告警阈值。')
        return
      }
      if (typeof draft.simValue !== 'number' || !Number.isFinite(draft.simValue)) {
        setError('数值测点的模拟基值必须为有效数字。')
        return
      }
      if (draft.simMode !== 'constant' && (draft.simAmplitude === null || !Number.isFinite(draft.simAmplitude) || draft.simAmplitude < 0)) {
        setError('模拟幅度必须为大于等于 0 的数字。')
        return
      }
    }

    if (
      draft.simMode !== 'constant' &&
      (draft.simPeriodSec === null || !Number.isFinite(draft.simPeriodSec) || draft.simPeriodSec <= 0)
    ) {
      setError('模拟周期必须大于 0 秒。')
      return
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
      if (draft.zeroWhenDeenergized) {
        patch.zeroWhenDeenergized = true
      }
    }

    const basePoint = createPoint(draft.entityId, draft.sourceId, patch)
    if (trimmedFormula.length === 0) {
      delete basePoint.formula
      delete basePoint.zeroWhenDeenergized
    } else if (!draft.zeroWhenDeenergized) {
      delete basePoint.zeroWhenDeenergized
    }

    const nextPoints =
      mode === 'edit' && editingId
        ? project.points.map((p) => (p.id === editingId ? basePoint : p))
        : [...project.points, basePoint]

    const res = onCommit({ ...project, points: nextPoints })
    if (!res.ok) {
      setError(res.error)
      return
    }

    const saved = pointToDraft(basePoint)
    lastSyncedRef.current = { id: basePoint.id, draft: saved }
    setCreateBaseline(null)
    setSelectedId(basePoint.id)
    setDraft(saved)
    if (mode === 'create') {
      const nextFiltered = filterPointList(
        nextPoints,
        entityFilter,
        sourceFilter,
        keyword,
        entityMap,
        sourceMap
      )
      const idx = nextFiltered.findIndex((p) => p.id === basePoint.id)
      if (idx >= 0) setPage(Math.floor(idx / PAGE_SIZE) + 1)
    }
    message.success(mode === 'create' ? `已新建测点「${basePoint.name}」` : `已保存测点「${basePoint.name}」`)
  }

  const handleDelete = (point: Point) => {
    setListError(null)
    const depReason = getDependencyReason(point.id)
    if (depReason) {
      setListError(`无法删除测点「${point.name}」：${depReason}`)
      return
    }

    const prevFilteredIdx = filteredPoints.findIndex((p) => p.id === point.id)
    const nextPoints = project.points.filter((p) => p.id !== point.id)
    const res = onCommit({ ...project, points: nextPoints })
    if (!res.ok) {
      setListError(res.error)
      return
    }

    message.success(`已删除测点「${point.name}」`)
    if (selectedId === point.id) {
      const nextFiltered = filterPointList(
        nextPoints,
        entityFilter,
        sourceFilter,
        keyword,
        entityMap,
        sourceMap
      )
      const nextSel =
        nextFiltered.length > 0
          ? nextFiltered[Math.min(Math.max(prevFilteredIdx, 0), nextFiltered.length - 1)]
          : null
      if (nextSel) {
        applySelection(nextSel)
      } else if (nextPoints.length === 0) {
        beginCreate(entityFilter || project.entities[0]?.id || '', project.sources[0]?.id || '')
      } else {
        applySelection(null)
      }
    }
  }

  handleDeleteRef.current = handleDelete

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      if (mode === 'edit' && !selectedPoint) return
      if (project.entities.length === 0 || project.sources.length === 0) return
      e.preventDefault()
      handleSave()
    }
  }

  const selectedSource = sourceMap.get(draft.sourceId)
  const selectedLabel = labels.get(draft.sourceId)
  const selectedBindings = selectedPoint ? refs.pointObjects.get(selectedPoint.id) ?? [] : []
  const selectedDepReason = selectedPoint ? getDependencyReason(selectedPoint.id) : null
  const allowedSimModes = getAllowedSimModes(draft.type)

  return (
    <div className="dx-data-manager__split">
      {/* 左侧测点点表 */}
      <div className="dx-data-manager__list-pane">
        <div className="dx-data-manager__toolbar">
          <div className="dx-data-manager__toolbar-left">
            <Select
              className="dx-data-manager__filter-select"
              size="small"
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="全部设备"
              value={entityFilter || undefined}
              onChange={(val) => handleEntityFilterChange(val)}
              options={entityOptions}
            />
            <Select
              className="dx-data-manager__filter-select dx-data-manager__filter-select--source"
              size="small"
              allowClear
              placeholder="全部数据源"
              {...selectProps}
              value={sourceFilter || undefined}
              onChange={(val) => handleSourceFilterChange(val)}
            />
            <Input
              className="dx-data-manager__search dx-data-manager__search--points"
              size="small"
              allowClear
              prefix={<SearchOutlined className="dx-data-manager__search-icon" />}
              placeholder="检索点名 / 路径 / 单位"
              value={keyword}
              onChange={(e) => handleKeywordChange(e.target.value)}
            />
          </div>
          <Button
            type="primary"
            size="small"
            aria-label="新建测点"
            icon={<PlusOutlined />}
            disabled={project.entities.length === 0 || project.sources.length === 0}
            onClick={startCreate}
          >
            新建测点
          </Button>
        </div>

        {listError && (
          <div className="dx-data-manager__list-alert">
            <div className="dx-data-manager__error-box dx-data-manager__error-box--compact">
              <ExclamationCircleOutlined className="dx-data-manager__alert-icon" />
              <span>{listError}</span>
            </div>
          </div>
        )}

        <div className="dx-data-manager__table-wrap" ref={tableWrapRef}>
          {project.entities.length === 0 ? (
            <div className="dx-data-manager__empty">
              <div className="dx-data-manager__empty-title">请先建立设备台账</div>
              <div className="dx-data-manager__empty-desc">
                每个测点必须归属到一台设备。先创建设备后，即可在此为其配置遥测数值、开关状态和模拟参数。
              </div>
              <Button type="primary" size="small" onClick={onJumpToEntities}>
                前往设备台账
              </Button>
            </div>
          ) : filteredPoints.length === 0 ? (
            <div className="dx-data-manager__empty">
              <div className="dx-data-manager__empty-title">
                {project.points.length === 0 ? '尚无测点配置' : '当前筛选下无测点'}
              </div>
              <div className="dx-data-manager__empty-desc">
                {project.points.length === 0
                  ? '为设备创建电流、电压、功率或开关分合测点，随后可直接插入单线图展示实时读数。'
                  : '可为当前设备直接新建测点，或清空筛选条件查看全部测点。'}
              </div>
              <div className="dx-data-manager__empty-actions">
                {(keyword || entityFilter || sourceFilter) && (
                  <Button size="small" onClick={handleClearFilters}>
                    清空筛选
                  </Button>
                )}
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={startCreate}>
                  新建测点
                </Button>
              </div>
            </div>
          ) : (
            <table className="dx-data-manager__table">
              <thead>
                <tr>
                  <th>测点名称 / 字段路径</th>
                  <th className="dx-data-manager__col-optional dx-data-manager__col-w-120">所属设备</th>
                  <th className="dx-data-manager__col-optional dx-data-manager__col-w-124">数据源</th>
                  <th className="dx-data-manager__col-optional dx-data-manager__col-w-132">类型 / 范围</th>
                  <th className="dx-data-manager__col-actions dx-data-manager__col-actions--points">操作</th>
                </tr>
              </thead>
              <tbody>
                {pagedPoints.map((point) => {
                  const ent = entityMap.get(point.entityId)
                  const src = sourceMap.get(point.sourceId)
                  const sourceLabel = labels.get(point.sourceId) ?? '未指定'
                  const summary = compactSourceLabel(sourceLabel)
                  const boundObjs = refs.pointObjects.get(point.id)
                  const depReason = getDependencyReason(point.id)
                  const isSelected = mode === 'edit' && selectedId === point.id

                  return (
                    <PointTableRow
                      key={point.id}
                      point={point}
                      entityCode={ent?.code}
                      entityName={ent?.name}
                      sourceKind={src?.kind}
                      sourceLabel={sourceLabel}
                      sourceSummary={summary}
                      showCompactSource={labels.size > 1}
                      boundRefs={boundObjs ?? []}
                      depReason={depReason}
                      isSelected={isSelected}
                      isConfirmingDelete={confirmDeleteId === point.id}
                      onSelect={selectPoint}
                      onInsert={onInsert}
                      onLocate={onLocate}
                      onRequestDeleteConfirm={setConfirmDeleteId}
                      onCancelDeleteConfirm={handleCancelDeleteConfirm}
                      onConfirmDelete={handleConfirmDeleteStable}
                    />
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {filteredPoints.length > PAGE_SIZE && (
          <div className="dx-data-manager__pagination" aria-label="测点列表分页">
            <span className="dx-data-manager__pagination-info">
              第 <span className="dx-data-manager__mono">{(currentPage - 1) * PAGE_SIZE + 1}</span>–
              <span className="dx-data-manager__mono">
                {Math.min(currentPage * PAGE_SIZE, filteredPoints.length)}
              </span>{' '}
              / 共 <span className="dx-data-manager__mono">{filteredPoints.length}</span> 条
            </span>
            <Pagination
              size="small"
              current={currentPage}
              pageSize={PAGE_SIZE}
              total={filteredPoints.length}
              showSizeChanger={false}
              showLessItems
              showQuickJumper={totalPages > 5}
              onChange={(nextPage) => setPage(nextPage)}
            />
          </div>
        )}
      </div>

      {/* 右侧紧凑测点表单 */}
      <div className="dx-data-manager__editor-pane" onKeyDown={handleKeyDown}>
        <div className="dx-data-manager__editor-header">
          <div className="dx-data-manager__editor-title">
            <span>{mode === 'create' ? '新建测点' : '编辑测点'}</span>
            {mode === 'edit' && selectedPoint && (
              <button
                type="button"
                className="dx-data-manager__icon-btn dx-data-manager__icon-btn--primary"
                onClick={() => onInsert(selectedPoint.id)}
                title="将此测点读数插入画布"
              >
                <PlusCircleOutlined />
                <span>插入画布</span>
              </button>
            )}
            {isDirty && (
              <span className="dx-data-manager__badge dx-data-manager__badge--orange" title="当前存在未保存修改">
                未保存
              </span>
            )}
          </div>
          {mode === 'edit' && selectedPoint && (
            <span className="dx-data-manager__editor-id" title={`稳定主键：${selectedPoint.id}`}>
              {selectedPoint.id}
            </span>
          )}
        </div>

        <div className="dx-data-manager__editor-body">
          {mode === 'edit' && !selectedPoint ? (
            <div className="dx-data-manager__empty">
              <div className="dx-data-manager__empty-title">当前筛选下无可编辑测点</div>
              <div className="dx-data-manager__empty-desc">
                请调整左侧筛选条件选择测点，或直接新建一条测点。
              </div>
              <Button
                type="primary"
                size="small"
                icon={<PlusOutlined />}
                disabled={project.entities.length === 0 || project.sources.length === 0}
                onClick={startCreate}
              >
                新建测点
              </Button>
            </div>
          ) : (
            <>
              {mode === 'edit' && selectedPoint && (selectedPageInFiltered === null || selectedPageInFiltered !== currentPage) && (
                <div
                  className={`dx-data-manager__dirty-bar ${
                    isDirty ? '' : 'dx-data-manager__dirty-bar--info'
                  }`}
                >
                  <div className="dx-data-manager__dirty-bar-main">
                    {isDirty ? (
                      <ExclamationCircleOutlined className="dx-data-manager__alert-icon" />
                    ) : (
                      <InfoCircleOutlined className="dx-data-manager__alert-icon" />
                    )}
                    <span>
                      {selectedPageInFiltered === null
                        ? '当前编辑测点已被左侧筛选隐藏（未保存修改已保留）'
                        : `当前编辑测点位于第 ${selectedPageInFiltered} 页`}
                    </span>
                  </div>
                  <Button
                    type="link"
                    size="small"
                    className="dx-data-manager__inline-link"
                    onClick={locateSelectedInList}
                  >
                    {selectedPageInFiltered === null ? '显示并定位' : '定位到列表'}
                  </Button>
                </div>
              )}

              {error && (
                <div className="dx-data-manager__error-box">
                  <ExclamationCircleOutlined className="dx-data-manager__alert-icon" />
                  <span>{error}</span>
                </div>
              )}

          {/* 基本属性 */}
          <div className="dx-data-manager__form-section">
            <div className="dx-data-manager__section-label">测点定义</div>

            <div className="dx-data-manager__field">
              <label className="dx-data-manager__label">
                <span className="is-required">所属设备</span>
                {project.entities.length === 0 && (
                  <Button
                    type="link"
                    size="small"
                    className="dx-data-manager__inline-link"
                    onClick={onJumpToEntities}
                  >
                    去新建设备
                  </Button>
                )}
              </label>
              <Select
                size="small"
                className="dx-data-manager__full-width"
                showSearch
                optionFilterProp="label"
                placeholder="选择所属设备"
                value={draft.entityId || undefined}
                onChange={(val) => setDraft((prev) => ({ ...prev, entityId: val }))}
                options={entityOptions}
              />
            </div>

            <div className="dx-data-manager__field">
              <label className="dx-data-manager__label">
                <span className="is-required">测点名称</span>
              </label>
              <Input
                ref={nameInputRef}
                size="small"
                placeholder="如 A相电流、有功功率、合闸状态"
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              />
            </div>

            <div className="dx-data-manager__field">
              <label className="dx-data-manager__label">
                <span className="is-required">数据类型</span>
              </label>
              <Segmented
                size="small"
                block
                value={draft.type}
                onChange={(val) => handleTypeChange(val as Point['type'])}
                options={[
                  { label: '数值（遥测）', value: 'number' },
                  { label: '开关（遥信）', value: 'boolean' },
                  { label: '文本', value: 'string' },
                ]}
              />
            </div>
          </div>

          {/* 取值来源模式切换：数据源 / 模拟 | 计算公式 */}
          <div className="dx-data-manager__form-section">
            <div className="dx-data-manager__section-label">
              <span>取值方式</span>
              {draft.valueMode === 'formula' ? (
                <span className="dx-data-manager__label-hint">实时联动重算</span>
              ) : (
                project.sources.length === 0 && (
                  <Button
                    type="link"
                    size="small"
                    className="dx-data-manager__inline-link"
                    onClick={onJumpToSources}
                  >
                    去配置源
                  </Button>
                )
              )}
            </div>

            <div className="dx-data-manager__field">
              <Segmented
                size="small"
                block
                data-testid="point-value-mode-switch"
                aria-label="测点取值方式"
                value={draft.valueMode}
                onChange={(val) => handleValueModeChange(val as PointValueMode)}
                options={[
                  { label: '数据源 / 模拟', value: 'source' },
                  { label: '计算公式', value: 'formula' },
                ]}
              />
            </div>

            {draft.valueMode === 'source' ? (
              <>
                <div className="dx-data-manager__field">
                  <label className="dx-data-manager__label">
                    <span className="is-required">数据源</span>
                  </label>
                  <Select
                    size="small"
                    className="dx-data-manager__full-width"
                    placeholder="选择数据源"
                    {...selectProps}
                    value={draft.sourceId || undefined}
                    onChange={(val) => setDraft((prev) => ({ ...prev, sourceId: val }))}
                  />
                  {selectedLabel && selectedLabel !== compactSourceLabel(selectedLabel) && (
                    <div className="dx-data-manager__source-full">{selectedLabel}</div>
                  )}
                </div>

                <div className="dx-data-manager__field">
                  <label className="dx-data-manager__label">
                    <span className="is-required">JSON 字段路径</span>
                    <span className="dx-data-manager__label-hint">点分路径</span>
                  </label>
                  <Input
                    size="small"
                    className="dx-data-manager__mono"
                    placeholder="如 bay1.amps 或 qf101.closed"
                    value={draft.key}
                    onChange={(e) => setDraft((prev) => ({ ...prev, key: e.target.value }))}
                  />
                  <div className="dx-data-manager__help">
                    必填，仅读取对象自身属性，禁止原型路径（如 __proto__ / constructor）。
                  </div>
                </div>
              </>
            ) : (
              <div className="dx-data-manager__formula-panel" data-testid="point-formula-editor">
                {/* 1. 3 个一键公式模板胶囊 */}
                <div className="dx-data-manager__field">
                  <label className="dx-data-manager__label">
                    <span>快捷公式模板</span>
                    <span className="dx-data-manager__label-hint">一键填入</span>
                  </label>
                  <div className="dx-data-manager__formula-templates" role="group" aria-label="快捷公式模板">
                    {FORMULA_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`formula-template-${tpl.id}`}
                        className="dx-data-manager__formula-pill"
                        title={tpl.description}
                        onClick={() => handleApplyTemplate(tpl)}
                      >
                        <FunctionOutlined aria-hidden />
                        <span>{tpl.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 2. + 插入测点 下拉搜索 */}
                <div className="dx-data-manager__field">
                  <label className="dx-data-manager__label">
                    <span>插入引用测点</span>
                    <span className="dx-data-manager__label-hint">自动包裹 {'${id}'}</span>
                  </label>
                  <Select<string | null>
                    size="small"
                    className="dx-data-manager__full-width"
                    data-testid="formula-insert-point-select"
                    aria-label="插入测点"
                    showSearch
                    optionFilterProp="label"
                    placeholder="+ 插入测点（搜索名称、设备编码或 ID）"
                    value={null}
                    options={insertablePointOptions}
                    onChange={(val) => {
                      if (val) handleInsertPointRef(val)
                    }}
                  />
                </div>

                {/* 公式表达式输入框 */}
                <div className="dx-data-manager__field">
                  <label className="dx-data-manager__label" htmlFor="dx-point-formula-input">
                    <span className="is-required">公式表达式</span>
                    <span className="dx-data-manager__label-hint">
                      {draft.formula.length}/{MAX_FORMULA_LENGTH}
                    </span>
                  </label>
                  <Input.TextArea
                    id="dx-point-formula-input"
                    ref={formulaInputRef}
                    data-testid="point-formula-input"
                    aria-label="计算公式表达式"
                    className="dx-data-manager__mono dx-data-manager__formula-textarea"
                    autoSize={{ minRows: 2, maxRows: 4 }}
                    spellCheck={false}
                    placeholder="如 round(${t1-power} + ${t2-power}, 1) · 清空保存将自动退回普通测点"
                    value={draft.formula}
                    status={
                      draft.formula.trim().length > 0 && formulaPreview && !formulaPreview.ok
                        ? 'error'
                        : undefined
                    }
                    onSelect={syncFormulaCursor}
                    onKeyUp={syncFormulaCursor}
                    onClick={syncFormulaCursor}
                    onChange={(e) => {
                      const nextText = e.target.value
                      const pos = e.target.selectionStart
                      if (typeof pos === 'number') {
                        formulaCursorRef.current = { start: pos, end: pos }
                      }
                      setDraft((prev) => ({ ...prev, formula: nextText }))
                    }}
                  />
                  <div className="dx-data-manager__help">
                    支持 + - * / ( )、abs / min / max / round / clamp / if / energized(&quot;id&quot;)。
                  </div>
                </div>

                {/* 4. 实时试算预览条（紧贴公式输入框下方，1440/1280 首屏免滚动直出） */}
                {formulaPreview && (
                  <div
                    className={`dx-data-manager__field dx-data-manager__formula-preview ${
                      formulaPreview.ok ? 'is-ok' : 'is-error'
                    }`}
                    role={formulaPreview.ok ? 'status' : 'alert'}
                    data-testid="point-formula-preview"
                  >
                    {formulaPreview.ok ? (
                      <>
                        <div className="dx-data-manager__formula-preview-head">
                          <span className="dx-data-manager__formula-preview-tag">
                            <CheckCircleOutlined aria-hidden />
                            <span>实时试算</span>
                          </span>
                          <strong
                            className="dx-data-manager__mono dx-data-manager__formula-preview-val"
                            data-testid="point-formula-preview-value"
                          >
                            {formulaPreview.formattedValue}
                          </strong>
                        </div>
                        <div className="dx-data-manager__formula-preview-meta">
                          按拓扑序校验通过 · 引用 {formulaPreview.dependencyCount} 个上游测点
                        </div>
                      </>
                    ) : (
                      <div className="dx-data-manager__formula-preview-err">
                        <ExclamationCircleOutlined className="dx-data-manager__alert-icon" />
                        <span data-testid="point-formula-preview-error">{formulaPreview.reason}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* 3. 失电自动归零开关 */}
                <div className="dx-data-manager__field">
                  <div className="dx-data-manager__formula-zero-row">
                    <Switch
                      size="small"
                      data-testid="point-zero-deenergized-switch"
                      aria-label="引用测点所属设备失电时按 0 参与计算"
                      checked={draft.zeroWhenDeenergized}
                      onChange={(checked) =>
                        setDraft((prev) => ({ ...prev, zeroWhenDeenergized: checked }))
                      }
                    />
                    <span
                      className="dx-data-manager__formula-zero-label"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          zeroWhenDeenergized: !prev.zeroWhenDeenergized,
                        }))
                      }
                    >
                      引用测点所属设备失电时按 0 参与计算
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 类型专属参数：数值 / 开关 */}
          {draft.type === 'number' && (
            <div className="dx-data-manager__form-section">
              <div className="dx-data-manager__section-label">显示与越限阈值</div>
              <div className="dx-data-manager__field-row">
                <div>
                  <label className="dx-data-manager__label">
                    <span>工程单位</span>
                  </label>
                  <Input
                    size="small"
                    className="dx-data-manager__mono"
                    placeholder="如 A、kV、kW、℃"
                    value={draft.unit}
                    onChange={(e) => setDraft((prev) => ({ ...prev, unit: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="dx-data-manager__label">
                    <span>小数精度</span>
                  </label>
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    min={0}
                    max={6}
                    step={1}
                    precision={0}
                    value={draft.precision}
                    onChange={(val) => setDraft((prev) => ({ ...prev, precision: val }))}
                  />
                </div>
              </div>

              <div className="dx-data-manager__field-row">
                <div>
                  <label className="dx-data-manager__label">
                    <span>下限告警</span>
                  </label>
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    placeholder="不限"
                    value={draft.low}
                    onChange={(val) => setDraft((prev) => ({ ...prev, low: val ?? null }))}
                  />
                </div>
                <div>
                  <label className="dx-data-manager__label">
                    <span>上限告警</span>
                  </label>
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    placeholder="不限"
                    value={draft.high}
                    onChange={(val) => setDraft((prev) => ({ ...prev, high: val ?? null }))}
                  />
                </div>
              </div>
              <div className="dx-data-manager__help">低于下限或高于上限触发越限告警，等于限值视为正常。</div>
            </div>
          )}

          {draft.type === 'boolean' && (
            <div className="dx-data-manager__form-section">
              <div className="dx-data-manager__section-label">布尔状态标签</div>
              <div className="dx-data-manager__field-row">
                <div>
                  <label className="dx-data-manager__label">
                    <span>真值 / 合位文字</span>
                  </label>
                  <Input
                    size="small"
                    placeholder="合闸"
                    value={draft.trueText}
                    onChange={(e) => setDraft((prev) => ({ ...prev, trueText: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="dx-data-manager__label">
                    <span>假值 / 分位文字</span>
                  </label>
                  <Input
                    size="small"
                    placeholder="分闸"
                    value={draft.falseText}
                    onChange={(e) => setDraft((prev) => ({ ...prev, falseText: e.target.value }))}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 模拟波形参数（仅数据源/模拟模式展示，计算公式模式自动按上游实时重算） */}
          {draft.valueMode === 'source' && (
          <div className="dx-data-manager__form-section">
            <div className="dx-data-manager__section-label">
              <span>本地模拟参数</span>
              {selectedSource && selectedSource.kind !== 'sim' && (
                <span className="dx-data-manager__label-hint">
                  切换为模拟源时生效
                </span>
              )}
            </div>

            <div className="dx-data-manager__field-row">
              <div>
                <label className="dx-data-manager__label">
                  <span>波形模式</span>
                </label>
                <Select
                  size="small"
                  className="dx-data-manager__full-width"
                  value={draft.simMode}
                  onChange={(val) => setDraft((prev) => ({ ...prev, simMode: val }))}
                  options={allowedSimModes.map((m) => ({
                    value: m,
                    label: SIM_MODE_LABELS[m],
                  }))}
                />
              </div>

              <div>
                <label className="dx-data-manager__label">
                  <span>{draft.type === 'boolean' ? '初始状态' : '基值'}</span>
                </label>
                {draft.type === 'number' ? (
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    value={typeof draft.simValue === 'number' ? draft.simValue : null}
                    onChange={(val) => setDraft((prev) => ({ ...prev, simValue: val }))}
                  />
                ) : draft.type === 'boolean' ? (
                  <div className="dx-data-manager__switch-row">
                    <Switch
                      size="small"
                      checked={Boolean(draft.simValue)}
                      onChange={(checked) => setDraft((prev) => ({ ...prev, simValue: checked }))}
                    />
                    <span className="dx-data-manager__switch-label">
                      {draft.simValue ? draft.trueText || '合闸' : draft.falseText || '分闸'}
                    </span>
                  </div>
                ) : (
                  <Input
                    size="small"
                    value={String(draft.simValue ?? '')}
                    onChange={(e) => setDraft((prev) => ({ ...prev, simValue: e.target.value }))}
                  />
                )}
              </div>
            </div>

            {draft.simMode !== 'constant' && (
              <div className="dx-data-manager__field-row">
                {draft.type === 'number' && (
                  <div>
                    <label className="dx-data-manager__label">
                      <span>波动幅度</span>
                    </label>
                    <InputNumber
                      size="small"
                      className="dx-data-manager__full-width"
                      min={0}
                      value={draft.simAmplitude}
                      onChange={(val) => setDraft((prev) => ({ ...prev, simAmplitude: val }))}
                    />
                  </div>
                )}

                <div>
                  <label className="dx-data-manager__label">
                    <span>变化周期 (秒)</span>
                  </label>
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    min={1}
                    max={86400}
                    value={draft.simPeriodSec}
                    onChange={(val) => setDraft((prev) => ({ ...prev, simPeriodSec: val }))}
                  />
                </div>
              </div>
            )}
          </div>
          )}

          {/* 绑定引用信息 */}
          {mode === 'edit' && selectedPoint && (
            <div className="dx-data-manager__ref-box">
              <div className="dx-data-manager__ref-title">
                <span>画布绑定引用 ({selectedBindings.length})</span>
              </div>

              {selectedDepReason && (
                <div className="dx-data-manager__ref-lock">
                  <LockOutlined className="dx-data-manager__alert-icon" />
                  <span>{selectedDepReason}。修改名称与参数会保留已有绑定。</span>
                </div>
              )}

              {selectedBindings.length === 0 ? (
                <div className="dx-data-manager__ref-empty">
                  尚无图形绑定此测点，点击上方「插入画布」可快速放置实时读数标签。
                </div>
              ) : (
                <ReferenceSummary entries={selectedBindings} entityId={selectedPoint.entityId} onLocate={uuid => onLocate(uuid, selectedPoint.id)} />
              )}
            </div>
          )}
            </>
          )}
        </div>

        <div className="dx-data-manager__editor-footer">
          <span className="dx-data-manager__shortcut-hint">Ctrl / ⌘ + Enter 保存</span>
          <div className="dx-data-manager__footer-actions">
            {mode === 'edit' && isDirty && (
              <Button size="small" onClick={handleResetDraft}>
                还原
              </Button>
            )}
            {mode === 'create' && project.points.length > 0 && (
              <Button
                size="small"
                onClick={() => {
                  const first = filteredPoints[0] ?? project.points[0]
                  if (first) selectPoint(first)
                }}
              >
                取消
              </Button>
            )}
            <Button
              type="primary"
              size="small"
              data-testid="point-save-btn"
              disabled={
                project.entities.length === 0 ||
                project.sources.length === 0 ||
                (mode === 'edit' && !selectedPoint) ||
                Boolean(
                  draft.valueMode === 'formula' &&
                    draft.formula.trim().length > 0 &&
                    formulaPreview &&
                    !formulaPreview.ok
                )
              }
              onClick={handleSave}
            >
              {mode === 'create' ? '创建测点' : '保存修改'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default PointsPanel
