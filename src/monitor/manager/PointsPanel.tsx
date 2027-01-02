import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App as AntApp } from 'antd'
import type { InputRef } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import type { FormulaTemplate } from '#core/formula/formulaEngine'
import type { Entity, Point, Scalar, SourceConfig } from '../model'
import { useSourceChoices } from '../sourceChoices'
import PointsPanelFormPane from './PointsPanelFormPane'
import PointsPanelListPane from './PointsPanelListPane'
import {
  PAGE_SIZE,
  buildValidatedPointFromDraft,
  evaluateDraftFormulaPreview,
  fillTemplateWithProjectPoints,
  filterPointList,
  getAllowedSimModes,
  getPointDependencyReason,
  isSamePointDraft,
  makeNewDraft,
  pointToDraft,
  type PointDraft,
  type PointValueMode,
  type PointsPanelProps,
  type QuickCreatePointRequest,
} from './PointsPanelModel'

export type { QuickCreatePointRequest }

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
    const matches = project.points.filter(
      (point) =>
        (!initialEntityId || point.entityId === initialEntityId) &&
        (!initialSourceId || point.sourceId === initialSourceId)
    )
    const index = initialPointId ? Math.max(0, matches.findIndex((p) => p.id === initialPointId)) : 0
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
    () => project.entities.map((e) => ({ value: e.id, label: `${e.code} · ${e.name}` })),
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

  const prevExternalFilterRef = useRef({ initialEntityId, initialSourceId })
  useEffect(() => {
    const prev = prevExternalFilterRef.current
    if (prev.initialEntityId === initialEntityId && prev.initialSourceId === initialSourceId) return
    prevExternalFilterRef.current = { initialEntityId, initialSourceId }
    const nextEntity = initialEntityId !== undefined ? initialEntityId : entityFilter
    const nextSource = initialSourceId !== undefined ? initialSourceId : sourceFilter
    if (initialEntityId !== undefined) setEntityFilter(initialEntityId)
    if (initialSourceId !== undefined) setSourceFilter(initialSourceId)
    syncAfterFilterChange(nextEntity, nextSource, keyword)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialEntityId, initialSourceId])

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
      if (fallback) applySelection(fallback)
      else if (project.points.length === 0) {
        beginCreate(entityFilter || project.entities[0]?.id || '', project.sources[0]?.id || '')
      } else {
        applySelection(null)
      }
    } else if (!selectedId && filteredPoints.length > 0) {
      applySelection(filteredPoints[0])
    }
  }, [quickCreateRequest, mode, selectedId, pointMap, filteredPoints, project.points.length, project.entities, project.sources, entityFilter, beginCreate])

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
      if (!hadUnsaved) setDraft(savedDraft)
    }
  }, [quickCreateRequest, mode, selectedPoint, savedDraft, draft])

  const runWithGuard = (action: () => void) => {
    if (isDirty && confirmDiscard) confirmDiscard(action)
    else action()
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
    runWithGuard(() => applySelection(point))
  }
  const selectPoint = useCallback((point: Point) => selectPointRef.current(point), [])

  const handleDeleteRef = useRef<(point: Point) => void>(() => {})
  const handleConfirmDeleteStable = useCallback((point: Point) => handleDeleteRef.current(point), [])
  const handleCancelDeleteConfirm = useCallback(() => setConfirmDeleteId(null), [])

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
    const filled = fillTemplateWithProjectPoints(tpl, project.points, editingPointId, draft.entityId)
    formulaCursorRef.current = { start: filled.length, end: filled.length }
    setDraft((prev) => ({ ...prev, valueMode: 'formula', formula: filled }))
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
    setDraft((prev) => ({ ...prev, valueMode: 'formula', formula: nextFormula }))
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
    const built = buildValidatedPointFromDraft({
      draft,
      mode,
      editingId: editingPointId,
      points: project.points,
      entityMap,
      sourceMap,
    })
    if (!built.ok) {
      setError(built.error)
      return
    }
    const basePoint = built.point
    const nextPoints =
      mode === 'edit' && editingPointId
        ? project.points.map((p) => (p.id === editingPointId ? basePoint : p))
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
      const nextFiltered = filterPointList(nextPoints, entityFilter, sourceFilter, keyword, entityMap, sourceMap)
      const idx = nextFiltered.findIndex((p) => p.id === basePoint.id)
      if (idx >= 0) setPage(Math.floor(idx / PAGE_SIZE) + 1)
    }
    message.success(mode === 'create' ? `已新建测点「${basePoint.name}」` : `已保存测点「${basePoint.name}」`)
  }

  const handleDelete = (point: Point) => {
    setListError(null)
    const depReason = getPointDependencyReason(point.id, project.points, refs)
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
      const nextFiltered = filterPointList(nextPoints, entityFilter, sourceFilter, keyword, entityMap, sourceMap)
      const nextSel =
        nextFiltered.length > 0
          ? nextFiltered[Math.min(Math.max(prevFilteredIdx, 0), nextFiltered.length - 1)]
          : null
      if (nextSel) applySelection(nextSel)
      else if (nextPoints.length === 0) {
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

  return (
    <div className="dx-data-manager__split">
      <PointsPanelListPane
        project={project}
        refs={refs}
        entityMap={entityMap}
        sourceMap={sourceMap}
        entityOptions={entityOptions}
        sourceLabels={labels}
        sourceSelectProps={selectProps}
        entityFilter={entityFilter}
        sourceFilter={sourceFilter}
        keyword={keyword}
        listError={listError}
        filteredPoints={filteredPoints}
        pagedPoints={pagedPoints}
        currentPage={currentPage}
        totalPages={totalPages}
        mode={mode}
        selectedId={selectedId}
        confirmDeleteId={confirmDeleteId}
        tableWrapRef={tableWrapRef}
        onEntityFilterChange={(val) => {
          const nextEntity = val || ''
          setEntityFilter(nextEntity)
          syncAfterFilterChange(nextEntity, sourceFilter, keyword)
        }}
        onSourceFilterChange={(val) => {
          const nextSource = val || ''
          setSourceFilter(nextSource)
          syncAfterFilterChange(entityFilter, nextSource, keyword)
        }}
        onKeywordChange={(nextKeyword) => {
          setKeyword(nextKeyword)
          syncAfterFilterChange(entityFilter, sourceFilter, nextKeyword)
        }}
        onClearFilters={() => {
          setKeyword('')
          setEntityFilter('')
          setSourceFilter('')
          syncAfterFilterChange('', '', '')
        }}
        onStartCreate={startCreate}
        onJumpToEntities={onJumpToEntities}
        onSelectPoint={selectPoint}
        onInsert={onInsert}
        onLocate={onLocate}
        onRequestDeleteConfirm={setConfirmDeleteId}
        onCancelDeleteConfirm={handleCancelDeleteConfirm}
        onConfirmDelete={handleConfirmDeleteStable}
        onPageChange={setPage}
      />

      <PointsPanelFormPane
        project={project}
        mode={mode}
        selectedPoint={selectedPoint}
        selectedPageInFiltered={selectedPageInFiltered}
        currentPage={currentPage}
        isDirty={isDirty}
        error={error}
        draft={draft}
        entityOptions={entityOptions}
        insertablePointOptions={insertablePointOptions}
        sourceSelectProps={selectProps}
        selectedSource={sourceMap.get(draft.sourceId)}
        selectedSourceLabel={labels.get(draft.sourceId)}
        selectedBindings={selectedPoint ? refs.pointObjects.get(selectedPoint.id) ?? [] : []}
        selectedDepReason={
          selectedPoint ? getPointDependencyReason(selectedPoint.id, project.points, refs) : null
        }
        formulaPreview={formulaPreview}
        nameInputRef={nameInputRef}
        formulaInputRef={formulaInputRef}
        formulaCursorRef={formulaCursorRef}
        setDraft={setDraft}
        onKeyDown={handleKeyDown}
        onStartCreate={startCreate}
        onLocateSelectedInList={locateSelectedInList}
        onTypeChange={handleTypeChange}
        onValueModeChange={handleValueModeChange}
        onApplyTemplate={handleApplyTemplate}
        onInsertPointRef={handleInsertPointRef}
        onSyncFormulaCursor={syncFormulaCursor}
        onJumpToEntities={onJumpToEntities}
        onJumpToSources={onJumpToSources}
        onInsert={onInsert}
        onLocate={onLocate}
        onResetDraft={handleResetDraft}
        onCancelCreate={() => {
          const first = filteredPoints[0] ?? project.points[0]
          if (first) selectPoint(first)
        }}
        onSave={handleSave}
      />
    </div>
  )
}

export default PointsPanel
