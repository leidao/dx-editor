import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AutoComplete, Button, Input, Pagination, Popconfirm, Tooltip, App as AntApp } from 'antd'
import type { InputRef } from 'antd'
import {
  AimOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PlusCircleOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { newId, type Entity, type Project } from '../model'
import ReferencePicker from '../ReferencePicker'
import ReferenceSummary from './ReferenceSummary'
import type { CommitResult, ReferenceIndex } from './index'

type EntitiesPanelProps = {
  project: Project
  refs: ReferenceIndex
  initialEntityId?: string
  onCommit: (next: Project) => CommitResult
  onLocate: (uuid: string) => void
  onQuickCreatePoint: (entityId: string) => void
  onViewEntityPoints: (entityId: string) => void
  onDirtyChange?: (dirty: boolean) => void
  confirmDiscard?: (action: () => void) => void
}

const PAGE_SIZE = 50

type EntityDraft = {
  code: string
  name: string
  kind: string
  voltage: string
  location: string
}

const KIND_OPTIONS = [
  '断路器',
  '隔离开关',
  '变压器',
  '母线',
  '馈线',
  '保护装置',
  '测量仪表',
  '电容器',
  '接地刀闸',
].map((value) => ({ value }))

const VOLTAGE_OPTIONS = ['0.4kV', '6kV', '10kV', '35kV', '110kV', '220kV'].map((value) => ({ value }))

function toDraft(entity?: Entity): EntityDraft {
  return {
    code: entity?.code ?? '',
    name: entity?.name ?? '',
    kind: entity?.kind ?? '',
    voltage: entity?.voltage ?? '',
    location: entity?.location ?? '',
  }
}

const EMPTY_ENTITY_DRAFT = toDraft()

function isSameEntityDraft(a: EntityDraft, b: EntityDraft): boolean {
  return (
    a.code === b.code &&
    a.name === b.name &&
    a.kind === b.kind &&
    a.voltage === b.voltage &&
    a.location === b.location
  )
}

function filterEntityList(entities: Entity[], keyword: string): Entity[] {
  const q = keyword.trim().toLowerCase()
  if (!q) return entities
  return entities.filter((e) =>
    [e.code, e.name, e.kind, e.voltage, e.location].some((field) =>
      (field || '').toLowerCase().includes(q)
    )
  )
}

const EntitiesPanel: React.FC<EntitiesPanelProps> = ({
  project,
  refs,
  initialEntityId,
  onCommit,
  onLocate,
  onQuickCreatePoint,
  onViewEntityPoints,
  onDirtyChange,
  confirmDiscard,
}) => {
  const { message } = AntApp.useApp()
  const [keyword, setKeyword] = useState('')
  const [mode, setMode] = useState<'edit' | 'create'>(() =>
    project.entities.length === 0 ? 'create' : 'edit'
  )
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (initialEntityId && project.entities.some((e) => e.id === initialEntityId)) {
      return initialEntityId
    }
    return project.entities[0]?.id ?? null
  })
  const [page, setPage] = useState<number>(() => {
    if (!initialEntityId) return 1
    const idx = project.entities.findIndex((e) => e.id === initialEntityId)
    return idx >= 0 ? Math.floor(idx / PAGE_SIZE) + 1 : 1
  })
  const initialEntity = project.entities.find((e) => e.id === (initialEntityId || project.entities[0]?.id))
  const [draft, setDraft] = useState<EntityDraft>(() => toDraft(initialEntity))
  const [error, setError] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const codeInputRef = useRef<InputRef>(null)
  const tableWrapRef = useRef<HTMLDivElement>(null)
  const lastSyncedRef = useRef<{ id: string; draft: EntityDraft } | null>(
    initialEntity ? { id: initialEntity.id, draft: toDraft(initialEntity) } : null
  )

  const entityMap = useMemo(() => {
    const map = new Map<string, Entity>()
    for (const e of project.entities) map.set(e.id, e)
    return map
  }, [project.entities])

  const selectedEntity = useMemo(
    () => (mode === 'edit' && selectedId ? entityMap.get(selectedId) ?? null : null),
    [mode, selectedId, entityMap]
  )

  const savedDraft = useMemo(
    () => (selectedEntity ? toDraft(selectedEntity) : null),
    [selectedEntity]
  )

  const baselineDraft = mode === 'create' ? EMPTY_ENTITY_DRAFT : savedDraft
  const isDirty = Boolean(baselineDraft && !isSameEntityDraft(draft, baselineDraft))

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => () => { onDirtyChange?.(false) }, [onDirtyChange])

  const filteredEntities = useMemo(
    () => filterEntityList(project.entities, keyword),
    [project.entities, keyword]
  )

  const totalPages = Math.max(1, Math.ceil(filteredEntities.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)

  useEffect(() => {
    if (page !== currentPage) setPage(currentPage)
  }, [page, currentPage])

  useEffect(() => {
    tableWrapRef.current?.scrollTo({ top: 0 })
  }, [currentPage])

  const pagedEntities = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE
    return filteredEntities.slice(start, start + PAGE_SIZE)
  }, [filteredEntities, currentPage])

  const selectedIndexInFiltered = useMemo(
    () => (mode === 'edit' && selectedId ? filteredEntities.findIndex((e) => e.id === selectedId) : -1),
    [mode, selectedId, filteredEntities]
  )
  const selectedPageInFiltered =
    selectedIndexInFiltered >= 0 ? Math.floor(selectedIndexInFiltered / PAGE_SIZE) + 1 : null

  const applySelection = (entity: Entity | null) => {
    if (entity) {
      const nextDraft = toDraft(entity)
      lastSyncedRef.current = { id: entity.id, draft: nextDraft }
      setMode('edit')
      setSelectedId(entity.id)
      setDraft(nextDraft)
    } else {
      lastSyncedRef.current = null
      setSelectedId(null)
    }
    setError(null)
    setListError(null)
  }

  // 当外部 undo/redo 或删除导致当前选中实体消失时同步状态
  useEffect(() => {
    if (mode !== 'edit') return
    if (selectedId && !entityMap.has(selectedId)) {
      const fallback = filteredEntities[0] ?? null
      if (fallback) {
        applySelection(fallback)
      } else if (project.entities.length === 0) {
        lastSyncedRef.current = null
        setMode('create')
        setSelectedId(null)
        setDraft(toDraft())
        setError(null)
      } else {
        applySelection(null)
      }
    } else if (!selectedId && filteredEntities.length > 0) {
      applySelection(filteredEntities[0])
    }
  }, [mode, selectedId, entityMap, filteredEntities, project.entities.length])

  // 当编辑对象在外部发生更新（如撤销/重做）时同步表单，但不覆盖未保存草稿
  useEffect(() => {
    if (mode !== 'edit' || !selectedEntity || !savedDraft) return
    const last = lastSyncedRef.current
    if (!last || last.id !== selectedEntity.id) {
      lastSyncedRef.current = { id: selectedEntity.id, draft: savedDraft }
      setDraft(savedDraft)
      return
    }
    if (!isSameEntityDraft(last.draft, savedDraft)) {
      const hadUnsaved = !isSameEntityDraft(draft, last.draft)
      lastSyncedRef.current = { id: selectedEntity.id, draft: savedDraft }
      if (!hadUnsaved) {
        setDraft(savedDraft)
      }
    }
  }, [mode, selectedEntity, savedDraft, draft])

  const runWithGuard = (action: () => void) => {
    if (isDirty && confirmDiscard) {
      confirmDiscard(action)
    } else {
      action()
    }
  }

  const handleKeywordChange = (nextKeyword: string) => {
    setKeyword(nextKeyword)
    const nextFiltered = filterEntityList(project.entities, nextKeyword)
    if (mode === 'edit' && !isDirty) {
      const existingIdx = selectedId ? nextFiltered.findIndex((e) => e.id === selectedId) : -1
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

  const startCreate = () => {
    runWithGuard(() => {
      lastSyncedRef.current = null
      setMode('create')
      setSelectedId(null)
      setDraft(toDraft())
      setError(null)
      setListError(null)
      setTimeout(() => codeInputRef.current?.focus(), 0)
    })
  }

  const selectEntity = (entity: Entity) => {
    if (mode === 'edit' && selectedId === entity.id) return
    runWithGuard(() => {
      applySelection(entity)
    })
  }

  const handleResetDraft = () => {
    if (mode === 'edit' && savedDraft && selectedEntity) {
      lastSyncedRef.current = { id: selectedEntity.id, draft: savedDraft }
      setDraft(savedDraft)
      setError(null)
    }
  }

  const locateSelectedInList = () => {
    if (!selectedEntity) return
    if (selectedPageInFiltered !== null) {
      setPage(selectedPageInFiltered)
      return
    }
    setKeyword('')
    const idx = project.entities.findIndex((e) => e.id === selectedEntity.id)
    setPage(idx >= 0 ? Math.floor(idx / PAGE_SIZE) + 1 : 1)
  }

  const getDependencyReason = (entityId: string): string | null => {
    const pts = refs.entityPoints.get(entityId) ?? []
    const objs = refs.entityObjects.get(entityId) ?? []
    if (pts.length === 0 && objs.length === 0) return null
    const parts: string[] = []
    if (pts.length > 0) parts.push(`${pts.length} 个测点`)
    if (objs.length > 0) parts.push(`${objs.length} 个画布图形`)
    return `受引用无法删除：已关联 ${parts.join('、')}`
  }

  const handleSave = () => {
    setError(null)
    setListError(null)

    const code = draft.code.trim()
    const name = draft.name.trim()
    const kind = draft.kind.trim()
    const voltage = draft.voltage.trim()
    const location = draft.location.trim()

    if (!code) {
      setError('请填写设备编码（工程内唯一，例如 QF-101）。')
      return
    }
    if (!name) {
      setError('请填写设备名称。')
      return
    }
    if (!kind) {
      setError('请填写设备类型（例如 断路器、变压器、母线）。')
      return
    }

    const editingId = mode === 'edit' ? selectedId : null
    const upperCode = code.toUpperCase()
    const duplicate = project.entities.find(
      (e) => e.code.trim().toUpperCase() === upperCode && e.id !== editingId
    )
    if (duplicate) {
      setError(`设备编码「${code}」已存在（对应设备：${duplicate.name}），请使用唯一编码。`)
      return
    }

    let nextEntity: Entity
    let nextEntities: Entity[]

    if (mode === 'edit' && editingId) {
      nextEntity = { id: editingId, code, name, kind, voltage, location }
      nextEntities = project.entities.map((e) => (e.id === editingId ? nextEntity : e))
    } else {
      nextEntity = { id: newId('ent'), code, name, kind, voltage, location }
      nextEntities = [...project.entities, nextEntity]
    }

    const res = onCommit({ ...project, entities: nextEntities })
    if (!res.ok) {
      setError(res.error)
      return
    }

    const saved = toDraft(nextEntity)
    lastSyncedRef.current = { id: nextEntity.id, draft: saved }
    setMode('edit')
    setSelectedId(nextEntity.id)
    setDraft(saved)
    if (mode === 'create') {
      const nextFiltered = filterEntityList(nextEntities, keyword)
      const idx = nextFiltered.findIndex((e) => e.id === nextEntity.id)
      if (idx >= 0) setPage(Math.floor(idx / PAGE_SIZE) + 1)
    }
    message.success(mode === 'create' ? `已新建设备 ${nextEntity.code}` : `已保存设备 ${nextEntity.code}`)
  }

  const handleDelete = (entity: Entity) => {
    setListError(null)
    const depReason = getDependencyReason(entity.id)
    if (depReason) {
      setListError(`无法删除设备「${entity.code}」：${depReason}`)
      return
    }

    const prevFilteredIdx = filteredEntities.findIndex((e) => e.id === entity.id)
    const nextEntities = project.entities.filter((e) => e.id !== entity.id)
    const res = onCommit({ ...project, entities: nextEntities })
    if (!res.ok) {
      setListError(res.error)
      return
    }

    message.success(`已删除设备 ${entity.code}`)
    if (selectedId === entity.id) {
      const nextFiltered = filterEntityList(nextEntities, keyword)
      const nextSel =
        nextFiltered.length > 0
          ? nextFiltered[Math.min(Math.max(prevFilteredIdx, 0), nextFiltered.length - 1)]
          : null
      if (nextSel) {
        applySelection(nextSel)
      } else if (nextEntities.length === 0) {
        lastSyncedRef.current = null
        setMode('create')
        setSelectedId(null)
        setDraft(toDraft())
        setError(null)
      } else {
        applySelection(null)
      }
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      if (mode === 'edit' && !selectedEntity) return
      e.preventDefault()
      handleSave()
    }
  }

  const selectedPoints = selectedEntity ? refs.entityPoints.get(selectedEntity.id) ?? [] : []
  const selectedObjects = selectedEntity ? refs.entityObjects.get(selectedEntity.id) ?? [] : []
  const selectedDepReason = selectedEntity ? getDependencyReason(selectedEntity.id) : null

  return (
    <div className="dx-data-manager__split">
      {/* 左侧设备台账表格 */}
      <div className="dx-data-manager__list-pane">
        <div className="dx-data-manager__toolbar">
          <div className="dx-data-manager__toolbar-left">
            <Input
              className="dx-data-manager__search"
              size="small"
              allowClear
              prefix={<SearchOutlined className="dx-data-manager__search-icon" />}
              placeholder="检索编码 / 名称 / 类型 / 位置"
              value={keyword}
              onChange={(e) => handleKeywordChange(e.target.value)}
            />
            <span className="dx-data-manager__count">
              共 <span className="dx-data-manager__mono">{filteredEntities.length}</span> /{' '}
              <span className="dx-data-manager__mono">{project.entities.length}</span> 台设备
            </span>
          </div>
          <Button
            type="primary"
            size="small"
            aria-label="新建设备"
            icon={<PlusOutlined />}
            onClick={startCreate}
          >
            新建设备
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
          {filteredEntities.length === 0 ? (
            <div className="dx-data-manager__empty">
              <div className="dx-data-manager__empty-title">
                {project.entities.length === 0 ? '尚无设备台账' : '无匹配的设备'}
              </div>
              <div className="dx-data-manager__empty-desc">
                {project.entities.length === 0
                  ? '先建立配电设备（如断路器 QF-101、变压器 T1），再为其配置遥测/遥信测点并关联单线图图形。'
                  : '请调整检索关键词，或清空筛选条件查看全部设备。'}
              </div>
              {project.entities.length === 0 ? (
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={startCreate}>
                  新建第一台设备
                </Button>
              ) : (
                <Button size="small" onClick={() => handleKeywordChange('')}>
                  清空检索
                </Button>
              )}
            </div>
          ) : (
            <table className="dx-data-manager__table">
              <thead>
                <tr>
                  <th className="dx-data-manager__col-code">设备编码</th>
                  <th>设备名称 / 位置</th>
                  <th className="dx-data-manager__col-optional dx-data-manager__col-w-168">类型 / 电压</th>
                  <th className="dx-data-manager__col-optional dx-data-manager__col-w-104">关联统计</th>
                  <th className="dx-data-manager__col-actions dx-data-manager__col-actions--entities">操作</th>
                </tr>
              </thead>
              <tbody>
                {pagedEntities.map((entity) => {
                  const pts = refs.entityPoints.get(entity.id) ?? []
                  const objs = refs.entityObjects.get(entity.id) ?? []
                  const depReason = getDependencyReason(entity.id)
                  const isSelected = mode === 'edit' && selectedId === entity.id

                  return (
                    <tr
                      key={entity.id}
                      className={isSelected ? 'is-selected' : undefined}
                      onClick={() => selectEntity(entity)}
                    >
                      <td>
                        <span className="dx-data-manager__cell-primary dx-data-manager__mono" title={entity.code}>
                          {entity.code}
                        </span>
                      </td>
                      <td>
                        <div className="dx-data-manager__cell-primary" title={entity.name}>
                          {entity.name}
                        </div>
                        {entity.location && (
                          <div className="dx-data-manager__cell-sub" title={entity.location}>
                            {entity.location}
                          </div>
                        )}
                      </td>
                      <td className="dx-data-manager__col-optional">
                        <div className="dx-data-manager__badge-group dx-data-manager__badge-group--wrap">
                          {entity.kind ? (
                            <span className="dx-data-manager__badge" title={entity.kind}>{entity.kind}</span>
                          ) : (
                            <span className="dx-data-manager__badge dx-data-manager__badge--muted" title="未分类">
                              未分类
                            </span>
                          )}
                          {entity.voltage && (
                            <span
                              className="dx-data-manager__badge dx-data-manager__badge--blue dx-data-manager__mono"
                              title={entity.voltage}
                            >
                              {entity.voltage}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="dx-data-manager__col-optional">
                        <div className="dx-data-manager__badge-group">
                          <Tooltip title={`点击查看 ${entity.code} 的测点`}>
                            <span
                              className={`dx-data-manager__badge dx-data-manager__badge--clickable dx-data-manager__mono ${
                                pts.length > 0 ? 'dx-data-manager__badge--teal' : 'dx-data-manager__badge--muted'
                              }`}
                              title={`${pts.length} 个测点`}
                              onClick={(e) => {
                                e.stopPropagation()
                                onViewEntityPoints(entity.id)
                              }}
                            >
                              {pts.length}点
                            </span>
                          </Tooltip>
                          <span
                            className={`dx-data-manager__badge dx-data-manager__mono ${
                              objs.length > 0 ? 'dx-data-manager__badge--blue' : 'dx-data-manager__badge--muted'
                            }`}
                            title={`已关联 ${objs.length} 个画布图形`}
                          >
                            {objs.length}图
                          </span>
                        </div>
                      </td>
                      <td className="dx-data-manager__col-actions">
                        <div className="dx-data-manager__row-actions">
                          <ReferencePicker targets={objs} entityId={entity.id} onLocate={onLocate}
                            className="dx-data-manager__icon-btn"
                            label={objs.length ? `定位设备 ${entity.code} 的关联图形` : '未关联画布图形'}>
                            <AimOutlined />
                            {objs.length > 1 && <span className="dx-data-manager__mono">{objs.length}</span>}
                          </ReferencePicker>
                          <Tooltip title={`为 ${entity.code} 快速新建测点`}>
                            <button
                              type="button"
                              className="dx-data-manager__icon-btn"
                              onClick={(e) => {
                                e.stopPropagation()
                                onQuickCreatePoint(entity.id)
                              }}
                              aria-label={`为 ${entity.code} 新建测点`}
                            >
                              <PlusCircleOutlined />
                            </button>
                          </Tooltip>
                          {depReason ? (
                            <Tooltip title={depReason}>
                              <button
                                type="button"
                                className="dx-data-manager__icon-btn dx-data-manager__icon-btn--danger"
                                disabled
                                onClick={(e) => e.stopPropagation()}
                                aria-label={depReason}
                              >
                                <LockOutlined />
                              </button>
                            </Tooltip>
                          ) : (
                            <Popconfirm
                              title={`确认删除设备「${entity.code}」？`}
                              description="删除后可通过编辑器撤销恢复。"
                              okText="删除"
                              cancelText="取消"
                              okButtonProps={{ danger: true, size: 'small' }}
                              cancelButtonProps={{ size: 'small' }}
                              onConfirm={(e) => {
                                e?.stopPropagation()
                                handleDelete(entity)
                              }}
                            >
                              <button
                                type="button"
                                className="dx-data-manager__icon-btn dx-data-manager__icon-btn--danger"
                                onClick={(e) => e.stopPropagation()}
                                title="删除设备"
                                aria-label={`删除设备 ${entity.code}`}
                              >
                                <DeleteOutlined />
                              </button>
                            </Popconfirm>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>

        {filteredEntities.length > PAGE_SIZE && (
          <div className="dx-data-manager__pagination" aria-label="设备列表分页">
            <span className="dx-data-manager__pagination-info">
              第 <span className="dx-data-manager__mono">{(currentPage - 1) * PAGE_SIZE + 1}</span>–
              <span className="dx-data-manager__mono">
                {Math.min(currentPage * PAGE_SIZE, filteredEntities.length)}
              </span>{' '}
              / 共 <span className="dx-data-manager__mono">{filteredEntities.length}</span> 台
            </span>
            <Pagination
              size="small"
              current={currentPage}
              pageSize={PAGE_SIZE}
              total={filteredEntities.length}
              showSizeChanger={false}
              showLessItems
              showQuickJumper={totalPages > 5}
              onChange={(nextPage) => setPage(nextPage)}
            />
          </div>
        )}
      </div>

      {/* 右侧紧凑表单 */}
      <div className="dx-data-manager__editor-pane" onKeyDown={handleKeyDown}>
        <div className="dx-data-manager__editor-header">
          <div className="dx-data-manager__editor-title">
            <span>{mode === 'create' ? '新建设备' : '编辑设备'}</span>
            {mode === 'edit' && selectedEntity && (
              <span
                className="dx-data-manager__badge dx-data-manager__badge--blue dx-data-manager__mono"
                title={selectedEntity.code}
              >
                {selectedEntity.code}
              </span>
            )}
            {isDirty && (
              <span className="dx-data-manager__badge dx-data-manager__badge--orange" title="当前存在未保存修改">
                未保存
              </span>
            )}
          </div>
          {mode === 'edit' && selectedEntity && (
            <span className="dx-data-manager__editor-id" title={`稳定主键：${selectedEntity.id}`}>
              {selectedEntity.id}
            </span>
          )}
        </div>

        <div className="dx-data-manager__editor-body">
          {mode === 'edit' && !selectedEntity ? (
            <div className="dx-data-manager__empty">
              <div className="dx-data-manager__empty-title">当前筛选下无可编辑设备</div>
              <div className="dx-data-manager__empty-desc">
                请调整左侧检索条件选择设备，或直接新建一台设备。
              </div>
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={startCreate}>
                新建设备
              </Button>
            </div>
          ) : (
            <>
              {mode === 'edit' && selectedEntity && (selectedPageInFiltered === null || selectedPageInFiltered !== currentPage) && (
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
                        ? '当前编辑设备已被左侧筛选隐藏（未保存修改已保留）'
                        : `当前编辑设备位于第 ${selectedPageInFiltered} 页`}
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

          <div className="dx-data-manager__form-section">
            <div className="dx-data-manager__section-label">基本台账</div>

            <div className="dx-data-manager__field">
              <label className="dx-data-manager__label">
                <span className="is-required">设备编码</span>
                <span className="dx-data-manager__label-hint">工程内唯一</span>
              </label>
              <Input
                ref={codeInputRef}
                size="small"
                className="dx-data-manager__mono"
                placeholder="如 QF-101、T1、BUS-10kV"
                value={draft.code}
                onChange={(e) => setDraft((prev) => ({ ...prev, code: e.target.value }))}
              />
            </div>

            <div className="dx-data-manager__field">
              <label className="dx-data-manager__label">
                <span className="is-required">设备名称</span>
              </label>
              <Input
                size="small"
                placeholder="如 1# 进线断路器"
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              />
            </div>

            <div className="dx-data-manager__field-row">
              <div>
                <label className="dx-data-manager__label">
                  <span className="is-required">设备类型</span>
                </label>
                <AutoComplete
                  size="small"
                  className="dx-data-manager__full-width"
                  aria-label="设备类型"
                  options={KIND_OPTIONS}
                  placeholder="如 断路器"
                  value={draft.kind}
                  onChange={(value) => setDraft((prev) => ({ ...prev, kind: value }))}
                  filterOption={(input, option) =>
                    (option?.value ?? '').toLowerCase().includes(input.toLowerCase())
                  }
                />
              </div>

              <div>
                <label className="dx-data-manager__label">
                  <span>电压等级</span>
                </label>
                <AutoComplete
                  size="small"
                  className="dx-data-manager__full-width"
                  aria-label="电压等级"
                  options={VOLTAGE_OPTIONS}
                  placeholder="如 10kV"
                  value={draft.voltage}
                  onChange={(value) => setDraft((prev) => ({ ...prev, voltage: value }))}
                  filterOption={(input, option) =>
                    (option?.value ?? '').toLowerCase().includes(input.toLowerCase())
                  }
                />
              </div>
            </div>

            <div className="dx-data-manager__field">
              <label className="dx-data-manager__label">
                <span>安装位置</span>
              </label>
              <Input
                size="small"
                placeholder="如 10kV 配电室 1# 开关柜"
                value={draft.location}
                onChange={(e) => setDraft((prev) => ({ ...prev, location: e.target.value }))}
              />
            </div>
          </div>

          {mode === 'edit' && selectedEntity && (
            <div className="dx-data-manager__ref-box">
              <div className="dx-data-manager__ref-title">
                <span>设备关联与依赖</span>
                <div className="dx-data-manager__ref-actions">
                  <Button
                    size="small"
                    type="link"
                    className="dx-data-manager__inline-link"
                    onClick={() => onViewEntityPoints(selectedEntity.id)}
                  >
                    测点({selectedPoints.length})
                  </Button>
                  <Button
                    size="small"
                    type="link"
                    className="dx-data-manager__inline-link"
                    onClick={() => onQuickCreatePoint(selectedEntity.id)}
                  >
                    + 建点
                  </Button>
                </div>
              </div>

              {selectedDepReason && (
                <div className="dx-data-manager__ref-lock">
                  <LockOutlined className="dx-data-manager__alert-icon" />
                  <span>{selectedDepReason}。修改编码与名称不会破坏已有引用。</span>
                </div>
              )}

              {selectedObjects.length === 0 ? (
                <div className="dx-data-manager__ref-empty">
                  暂未在画布上关联图形，可在画布选中图元后于右侧属性面板绑定此设备。
                </div>
              ) : (
                <ReferenceSummary entries={selectedObjects} entityId={selectedEntity.id} onLocate={onLocate} />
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
            {mode === 'create' && project.entities.length > 0 && (
              <Button
                size="small"
                onClick={() => {
                  const first = filteredEntities[0] ?? project.entities[0]
                  if (first) selectEntity(first)
                }}
              >
                取消
              </Button>
            )}
            <Button
              type="primary"
              size="small"
              disabled={mode === 'edit' && !selectedEntity}
              onClick={handleSave}
            >
              {mode === 'create' ? '创建设备' : '保存修改'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

export default EntitiesPanel
