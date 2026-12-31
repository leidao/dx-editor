import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, InputNumber, Pagination, Popconfirm, Segmented, Select, Switch, App as AntApp } from 'antd'
import type { InputRef } from 'antd'
import {
  AimOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PlusCircleOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import {
  createPoint,
  type Entity,
  type Point,
  type Project,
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
  }
}

function makeNewDraft(entityId: string, sourceId: string): PointDraft {
  return pointToDraft(createPoint(entityId, sourceId))
}

function isSamePointDraft(a: PointDraft, b: PointDraft): boolean {
  return (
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
    return [p.name, p.id, p.key, p.unit, ent?.code, ent?.name, src?.name, p.sourceId].some((field) =>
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
          title={point.key || '本地模拟'}
        >
          {point.key || `模拟 · ${SIM_MODE_LABELS[point.simulation.mode]}`}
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
    if (bindings.length === 0) return null
    return `受 ${bindings.length} 个画布图形绑定引用，请先在画布解除绑定`
  }

  const handleSave = () => {
    setError(null)
    setListError(null)

    const name = draft.name.trim()
    const key = draft.key.trim()
    const unit = draft.unit.trim()
    const trueText = draft.trueText.trim() || '合闸'
    const falseText = draft.falseText.trim() || '分闸'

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

    if (!key) {
      setError('请填写 JSON 字段路径（例如 bay1.amps 或 qf101.closed）。')
      return
    }
    const pathErr = validateFieldPath(key)
    if (pathErr) {
      setError(pathErr)
      return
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

    const editingId = mode === 'edit' ? selectedId : null
    const patch: Partial<Point> = {
      ...(editingId ? { id: editingId } : {}),
      name,
      key,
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

    const basePoint = createPoint(draft.entityId, draft.sourceId, patch)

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

          {/* 采集与字段路径 */}
          <div className="dx-data-manager__form-section">
            <div className="dx-data-manager__section-label">
              <span>采集映射</span>
              {project.sources.length === 0 && (
                <Button
                  type="link"
                  size="small"
                  className="dx-data-manager__inline-link"
                  onClick={onJumpToSources}
                >
                  去配置源
                </Button>
              )}
            </div>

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

          {/* 模拟波形参数 */}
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
              disabled={
                project.entities.length === 0 ||
                project.sources.length === 0 ||
                (mode === 'edit' && !selectedPoint)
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
