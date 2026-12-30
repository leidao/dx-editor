import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, InputNumber, Popconfirm, Segmented, Tooltip, App as AntApp } from 'antd'
import type { InputRef } from 'antd'
import {
  DeleteOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { newId, type Project, type SourceConfig } from '../model'
import { compactSourceLabel } from '../sourceChoices'
import type { CommitResult, ReferenceIndex } from './index'

type SourcesPanelProps = {
  project: Project
  refs: ReferenceIndex
  initialSourceId?: string
  onCommit: (next: Project) => CommitResult
  onViewSourcePoints: (sourceId: string) => void
  onDirtyChange?: (dirty: boolean) => void
  confirmDiscard?: (action: () => void) => void
}

type SourceDraft = {
  name: string
  kind: SourceConfig['kind']
  url: string
  intervalMs: number | null
  staleMs: number | null
}

const KIND_LABELS: Record<SourceConfig['kind'], string> = {
  sim: '本地模拟',
  http: 'HTTP 轮询',
  ws: 'WebSocket 流',
}

const KIND_SHORT: Record<SourceConfig['kind'], string> = {
  sim: '模拟',
  http: 'HTTP',
  ws: 'WS',
}

const MIN_INTERVAL_MS = 500
const MAX_INTERVAL_MS = 60000
const MIN_STALE_MS = 1000
const MAX_STALE_MS = 300000

function toDraft(source?: SourceConfig): SourceDraft {
  return {
    name: source?.name ?? '',
    kind: source?.kind ?? 'http',
    url: source?.kind === 'sim' ? '' : (source?.url ?? ''),
    intervalMs: source?.intervalMs ?? 2000,
    staleMs: source?.staleMs ?? 8000,
  }
}

const EMPTY_SOURCE_DRAFT: SourceDraft = toDraft()

function isSameSourceDraft(a: SourceDraft, b: SourceDraft): boolean {
  return (
    a.name === b.name &&
    a.kind === b.kind &&
    (a.kind === 'sim' ? true : a.url === b.url) &&
    a.intervalMs === b.intervalMs &&
    a.staleMs === b.staleMs
  )
}

function filterSourceList(sources: SourceConfig[], keyword: string): SourceConfig[] {
  const q = keyword.trim().toLowerCase()
  if (!q) return sources
  return sources.filter((s) =>
    [s.id, s.name, s.url, KIND_LABELS[s.kind], s.kind].some((field) =>
      (field || '').toLowerCase().includes(q)
    )
  )
}

function validateSourceUrl(kind: SourceConfig['kind'], rawUrl: string): string | null {
  if (kind === 'sim') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return kind === 'http'
      ? 'HTTP 数据源必须填写只读接口地址（例如 https://gateway.example/api/telemetry）。'
      : 'WebSocket 数据源必须填写只读推送地址（例如 wss://gateway.example/ws/telemetry）。'
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return '数据源 URL 格式无效，请填写包含协议与主机名的完整地址。'
  }
  if (parsed.username || parsed.password) {
    return 'URL 禁止包含用户名或密码凭据，请移除认证信息后保存。'
  }
  if (kind === 'http' && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'HTTP 数据源仅支持 http:// 或 https:// 协议。'
  }
  if (kind === 'ws' && parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    return 'WebSocket 数据源仅支持 ws:// 或 wss:// 协议。'
  }
  return null
}

const SourcesPanel: React.FC<SourcesPanelProps> = ({
  project,
  refs,
  initialSourceId,
  onCommit,
  onViewSourcePoints,
  onDirtyChange,
  confirmDiscard,
}) => {
  const { message } = AntApp.useApp()
  const [keyword, setKeyword] = useState('')
  const [mode, setMode] = useState<'edit' | 'create'>(() =>
    project.sources.length === 0 ? 'create' : 'edit'
  )
  const initialSource = project.sources.find(source => source.id === initialSourceId) ?? project.sources[0]
  const [selectedId, setSelectedId] = useState<string | null>(() => initialSource?.id ?? null)
  const [draft, setDraft] = useState<SourceDraft>(() => toDraft(initialSource))
  const [error, setError] = useState<string | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const nameInputRef = useRef<InputRef>(null)
  const selectedRow = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (initialSourceId) selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [initialSourceId])
  const lastSyncedRef = useRef<{ id: string; draft: SourceDraft } | null>(
    initialSource ? { id: initialSource.id, draft: toDraft(initialSource) } : null
  )

  const sourceMap = useMemo(() => {
    const map = new Map<string, SourceConfig>()
    for (const s of project.sources) map.set(s.id, s)
    return map
  }, [project.sources])

  const selectedSource = useMemo(
    () => (mode === 'edit' && selectedId ? sourceMap.get(selectedId) ?? null : null),
    [mode, selectedId, sourceMap]
  )

  const savedDraft = useMemo(
    () => (selectedSource ? toDraft(selectedSource) : null),
    [selectedSource]
  )

  const baselineDraft = mode === 'create' ? EMPTY_SOURCE_DRAFT : savedDraft
  const isDirty = Boolean(baselineDraft && !isSameSourceDraft(draft, baselineDraft))

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => () => { onDirtyChange?.(false) }, [onDirtyChange])

  const filteredSources = useMemo(
    () => filterSourceList(project.sources, keyword),
    [project.sources, keyword]
  )

  const isSelectedInFiltered = useMemo(
    () => (mode === 'edit' && selectedId ? filteredSources.some((s) => s.id === selectedId) : false),
    [mode, selectedId, filteredSources]
  )

  const applySelection = (source: SourceConfig | null) => {
    if (source) {
      const nextDraft = toDraft(source)
      lastSyncedRef.current = { id: source.id, draft: nextDraft }
      setMode('edit')
      setSelectedId(source.id)
      setDraft(nextDraft)
    } else {
      lastSyncedRef.current = null
      setMode('edit')
      setSelectedId(null)
    }
    setError(null)
    setListError(null)
  }

  // 当外部 undo/redo 或删除导致当前选中数据源消失时同步状态
  useEffect(() => {
    if (mode !== 'edit') return
    if (selectedId && !sourceMap.has(selectedId)) {
      const fallback = filteredSources[0] ?? null
      if (fallback) {
        applySelection(fallback)
      } else if (project.sources.length === 0) {
        lastSyncedRef.current = null
        setMode('create')
        setSelectedId(null)
        setDraft(toDraft())
        setError(null)
      } else {
        applySelection(null)
      }
    } else if (!selectedId && filteredSources.length > 0) {
      applySelection(filteredSources[0])
    }
  }, [mode, selectedId, sourceMap, filteredSources, project.sources.length])

  // 当编辑对象在外部发生更新（如撤销/重做）时同步表单，但不覆盖未保存草稿
  useEffect(() => {
    if (mode !== 'edit' || !selectedSource || !savedDraft) return
    const last = lastSyncedRef.current
    if (!last || last.id !== selectedSource.id) {
      lastSyncedRef.current = { id: selectedSource.id, draft: savedDraft }
      setDraft(savedDraft)
      return
    }
    if (!isSameSourceDraft(last.draft, savedDraft)) {
      const hadUnsaved = !isSameSourceDraft(draft, last.draft)
      lastSyncedRef.current = { id: selectedSource.id, draft: savedDraft }
      if (!hadUnsaved) {
        setDraft(savedDraft)
      }
    }
  }, [mode, selectedSource, savedDraft, draft])

  const runWithGuard = (action: () => void) => {
    if (isDirty && confirmDiscard) {
      confirmDiscard(action)
    } else {
      action()
    }
  }

  const handleKeywordChange = (nextKeyword: string) => {
    setKeyword(nextKeyword)
    const nextFiltered = filterSourceList(project.sources, nextKeyword)
    if (mode === 'edit' && !isDirty) {
      const exists = selectedId ? nextFiltered.some((s) => s.id === selectedId) : false
      if (!exists) {
        if (nextFiltered.length > 0) {
          applySelection(nextFiltered[0])
        } else {
          applySelection(null)
        }
      }
    }
  }

  const startCreate = () => {
    if (mode === 'create' && !isDirty) {
      setTimeout(() => nameInputRef.current?.focus(), 0)
      return
    }
    runWithGuard(() => {
      lastSyncedRef.current = null
      setMode('create')
      setSelectedId(null)
      setDraft(toDraft())
      setError(null)
      setListError(null)
      setTimeout(() => nameInputRef.current?.focus(), 0)
    })
  }

  const selectSource = (source: SourceConfig) => {
    if (mode === 'edit' && selectedId === source.id) return
    runWithGuard(() => {
      applySelection(source)
    })
  }

  const handleCancelCreate = () => {
    runWithGuard(() => {
      const target = filteredSources[0] ?? null
      applySelection(target)
    })
  }

  const handleResetDraft = () => {
    if (mode === 'edit' && savedDraft && selectedSource) {
      lastSyncedRef.current = { id: selectedSource.id, draft: savedDraft }
      setDraft(savedDraft)
      setError(null)
    }
  }

  const locateSelectedInList = () => {
    if (!selectedSource) return
    setKeyword('')
  }

  const getDependencyReason = (sourceId: string): string | null => {
    const pts = refs.sourcePoints.get(sourceId) ?? []
    if (pts.length === 0) return null
    return `受 ${pts.length} 个测点引用，请先迁移或删除相关测点`
  }

  const handleSave = () => {
    if (mode === 'edit' && !selectedSource) return
    setError(null)
    setListError(null)

    const name = draft.name.trim()
    const url = draft.kind === 'sim' ? '' : draft.url.trim()

    if (!name) {
      setError('请填写数据源名称（例如：本地模拟、站控层只读网关）。')
      return
    }

    const urlErr = validateSourceUrl(draft.kind, url)
    if (urlErr) {
      setError(urlErr)
      return
    }

    if (draft.intervalMs === null || !Number.isFinite(draft.intervalMs)) {
      setError(`请填写采样间隔（${MIN_INTERVAL_MS} ~ ${MAX_INTERVAL_MS} ms）。`)
      return
    }
    if (draft.staleMs === null || !Number.isFinite(draft.staleMs)) {
      setError(`请填写数据过期时间（${MIN_STALE_MS} ~ ${MAX_STALE_MS} ms）。`)
      return
    }

    const intervalMs = Math.round(draft.intervalMs)
    const staleMs = Math.round(draft.staleMs)

    if (intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS) {
      setError(`采样间隔须在 ${MIN_INTERVAL_MS} ~ ${MAX_INTERVAL_MS} ms 之间。`)
      return
    }

    if (staleMs < MIN_STALE_MS || staleMs > MAX_STALE_MS) {
      setError(`数据过期时间须在 ${MIN_STALE_MS} ~ ${MAX_STALE_MS} ms 之间。`)
      return
    }

    if (staleMs <= intervalMs) {
      setError('数据过期时间必须严格大于采样间隔，避免正常采样被误判为过期。')
      return
    }

    const editingId = mode === 'edit' ? selectedId : null
    let nextSource: SourceConfig
    let nextSources: SourceConfig[]

    if (mode === 'edit' && editingId) {
      nextSource = {
        id: editingId,
        name,
        kind: draft.kind,
        url,
        intervalMs,
        staleMs,
      }
      nextSources = project.sources.map((s) => (s.id === editingId ? nextSource : s))
    } else {
      nextSource = {
        id: newId('src'),
        name,
        kind: draft.kind,
        url,
        intervalMs,
        staleMs,
      }
      nextSources = [...project.sources, nextSource]
    }

    const res = onCommit({ ...project, sources: nextSources })
    if (!res.ok) {
      setError(res.error)
      return
    }

    const saved = toDraft(nextSource)
    lastSyncedRef.current = { id: nextSource.id, draft: saved }
    setMode('edit')
    setSelectedId(nextSource.id)
    setDraft(saved)
    message.success(mode === 'create' ? `已新建数据源「${nextSource.name}」` : `已保存数据源「${nextSource.name}」`)
  }

  const handleDelete = (source: SourceConfig) => {
    setListError(null)
    const depReason = getDependencyReason(source.id)
    if (depReason) {
      setListError(`无法删除数据源「${source.name}」：${depReason}`)
      return
    }

    const prevFilteredIdx = filteredSources.findIndex((s) => s.id === source.id)
    const nextSources = project.sources.filter((s) => s.id !== source.id)
    const res = onCommit({ ...project, sources: nextSources })
    if (!res.ok) {
      setListError(res.error)
      return
    }

    message.success(`已删除数据源「${source.name}」`)
    if (selectedId === source.id) {
      const nextFiltered = filterSourceList(nextSources, keyword)
      const nextSel =
        nextFiltered.length > 0
          ? nextFiltered[Math.min(Math.max(prevFilteredIdx, 0), nextFiltered.length - 1)]
          : null
      if (nextSel) {
        applySelection(nextSel)
      } else if (nextSources.length === 0) {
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
      if (mode === 'edit' && !selectedSource) return
      e.preventDefault()
      handleSave()
    }
  }

  const selectedPoints = selectedSource ? refs.sourcePoints.get(selectedSource.id) ?? [] : []
  const selectedDepReason = selectedSource ? getDependencyReason(selectedSource.id) : null

  return (
    <div className="dx-data-manager__sources-wrap">
      {/* 仅预览连接安全提示 */}
      <div className="dx-data-manager__notice">
        <InfoCircleOutlined className="dx-data-manager__notice-icon" />
        <span>
          编辑与配置期间不会发起任何网络请求；外部 HTTP / WebSocket 源仅在进入「运行预览」并手动确认连接后以只读方式接入。URL 禁止嵌入认证凭据。
        </span>
      </div>

      <div className="dx-data-manager__split">
        {/* 左侧数据源列表 */}
        <div className="dx-data-manager__list-pane">
          <div className="dx-data-manager__toolbar">
            <div className="dx-data-manager__toolbar-left">
              <Input
                className="dx-data-manager__search"
                size="small"
                allowClear
                prefix={<SearchOutlined className="dx-data-manager__search-icon" />}
                placeholder="检索名称 / 类型 / 地址"
                value={keyword}
                onChange={(e) => handleKeywordChange(e.target.value)}
              />
              <span className="dx-data-manager__count">
                共 <span className="dx-data-manager__mono">{filteredSources.length}</span> /{' '}
                <span className="dx-data-manager__mono">{project.sources.length}</span> 个数据源
              </span>
            </div>
            <Button
              type="primary"
              size="small"
              aria-label="新建数据源"
              icon={<PlusOutlined />}
              onClick={startCreate}
            >
              新建数据源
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

          <div className="dx-data-manager__table-wrap">
            {filteredSources.length === 0 ? (
              <div className="dx-data-manager__empty">
                <div className="dx-data-manager__empty-title">
                  {project.sources.length === 0 ? '尚无数据源' : '无匹配的数据源'}
                </div>
                <div className="dx-data-manager__empty-desc">
                  {project.sources.length === 0
                    ? '可添加本地模拟源用于离线联调，或配置只读 HTTP / WebSocket 网关地址。'
                    : '请调整检索词，或清空搜索查看全部数据源。'}
                </div>
                {project.sources.length === 0 ? (
                  <Button type="primary" size="small" icon={<PlusOutlined />} onClick={startCreate}>
                    新建数据源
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
                    <th className="dx-data-manager__col-source-name">名称 / 类型</th>
                    <th className="dx-data-manager__col-optional">网关地址</th>
                    <th className="dx-data-manager__col-optional dx-data-manager__col-w-122">间隔 / 过期</th>
                    <th className="dx-data-manager__col-stat">测点</th>
                    <th className="dx-data-manager__col-actions dx-data-manager__col-actions--sources">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSources.map((source) => {
                    const pts = refs.sourcePoints.get(source.id) ?? []
                    const depReason = getDependencyReason(source.id)
                    const isSelected = mode === 'edit' && selectedId === source.id

                    return (
                      <tr
                        key={source.id}
                        ref={isSelected ? selectedRow : undefined}
                        className={isSelected ? 'is-selected' : undefined}
                        onClick={() => selectSource(source)}
                      >
                        <td>
                          <div className="dx-data-manager__cell-primary" title={source.name}>
                            {source.name}
                          </div>
                          <div className="dx-data-manager__cell-sub dx-data-manager__mono dx-data-manager__source-label" title={source.id}>
                            {compactSourceLabel(source.id)}
                          </div>
                          <div className="dx-data-manager__cell-tags">
                            <span
                              className={`dx-data-manager__badge ${
                                source.kind === 'sim'
                                  ? 'dx-data-manager__badge--teal'
                                  : 'dx-data-manager__badge--blue'
                              }`}
                              title={KIND_LABELS[source.kind]}
                            >
                              {KIND_LABELS[source.kind]}
                            </span>
                          </div>
                        </td>
                        <td className="dx-data-manager__col-optional">
                          {source.kind === 'sim' ? (
                            <span className="dx-data-manager__muted-text" title="本机离线模拟（无网络请求）">
                              本机离线模拟（无网络请求）
                            </span>
                          ) : (
                            <div
                              className="dx-data-manager__mono dx-data-manager__url-text"
                              title={source.url}
                            >
                              {source.url}
                            </div>
                          )}
                        </td>
                        <td className="dx-data-manager__col-optional">
                          <div className="dx-data-manager__mono dx-data-manager__text-sm" title={`${source.intervalMs} ms`}>
                            {source.intervalMs} ms
                          </div>
                          <div className="dx-data-manager__cell-sub dx-data-manager__mono" title={`过期 ${source.staleMs} ms`}>
                            过期 {source.staleMs} ms
                          </div>
                        </td>
                        <td className="dx-data-manager__col-stat">
                          <Tooltip title={`点击筛选使用「${source.name}」的测点`}>
                            <span
                              className={`dx-data-manager__badge dx-data-manager__badge--clickable dx-data-manager__mono ${
                                pts.length > 0 ? 'dx-data-manager__badge--teal' : 'dx-data-manager__badge--muted'
                              }`}
                              title={`${pts.length} 个测点`}
                              onClick={(e) => {
                                e.stopPropagation()
                                onViewSourcePoints(source.id)
                              }}
                            >
                              {pts.length}点
                            </span>
                          </Tooltip>
                        </td>
                        <td className="dx-data-manager__col-actions">
                          <div className="dx-data-manager__row-actions">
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
                                title={`确认删除数据源「${source.name}」？`}
                                description="删除后可通过编辑器撤销恢复。"
                                okText="删除"
                                cancelText="取消"
                                okButtonProps={{ danger: true, size: 'small' }}
                                cancelButtonProps={{ size: 'small' }}
                                onConfirm={(e) => {
                                  e?.stopPropagation()
                                  handleDelete(source)
                                }}
                              >
                                <button
                                  type="button"
                                  className="dx-data-manager__icon-btn dx-data-manager__icon-btn--danger"
                                  onClick={(e) => e.stopPropagation()}
                                  title="删除数据源"
                                  aria-label={`删除数据源 ${source.name}`}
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
        </div>

        {/* 右侧紧凑表单 */}
        <div className="dx-data-manager__editor-pane" onKeyDown={handleKeyDown}>
          <div className="dx-data-manager__editor-header">
            <div className="dx-data-manager__editor-title">
              <span>{mode === 'create' ? '新建数据源' : '编辑数据源'}</span>
              {mode === 'edit' && selectedSource && (
                <span className="dx-data-manager__badge dx-data-manager__badge--blue" title={KIND_LABELS[selectedSource.kind]}>
                  {KIND_SHORT[selectedSource.kind]}
                </span>
              )}
              {isDirty && (
                <span className="dx-data-manager__badge dx-data-manager__badge--orange" title="当前存在未保存修改">
                  未保存
                </span>
              )}
            </div>
            {mode === 'edit' && selectedSource && (
              <span className="dx-data-manager__editor-id" title={`稳定主键：${selectedSource.id}`}>
                {selectedSource.id}
              </span>
            )}
          </div>

          <div className="dx-data-manager__editor-body">
            {mode === 'edit' && !selectedSource ? (
              <div className="dx-data-manager__empty">
                <div className="dx-data-manager__empty-title">当前筛选下无可编辑数据源</div>
                <div className="dx-data-manager__empty-desc">
                  请调整左侧检索条件选择数据源，或直接新建一个数据源。
                </div>
                <Button type="primary" size="small" icon={<PlusOutlined />} onClick={startCreate}>
                  新建数据源
                </Button>
              </div>
            ) : (
              <>
                {mode === 'edit' && selectedSource && !isSelectedInFiltered && (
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
                        {isDirty
                          ? '当前编辑数据源已被左侧筛选隐藏（未保存修改已保留）'
                          : '当前编辑数据源已被左侧筛选隐藏'}
                      </span>
                    </div>
                    <Button
                      type="link"
                      size="small"
                      className="dx-data-manager__inline-link"
                      onClick={locateSelectedInList}
                    >
                      显示并定位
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
              <div className="dx-data-manager__section-label">接入配置</div>

              <div className="dx-data-manager__field">
                <label className="dx-data-manager__label">
                  <span className="is-required">数据源名称</span>
                </label>
                <Input
                  ref={nameInputRef}
                  size="small"
                  placeholder="如 本地模拟、10kV 站控网关"
                  value={draft.name}
                  onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                />
                {selectedSource && selectedSource.id.length > 14 && (
                  <div className="dx-data-manager__source-full">来源 ID　{selectedSource.id}</div>
                )}
              </div>

              <div className="dx-data-manager__field">
                <label className="dx-data-manager__label">
                  <span className="is-required">采集方式</span>
                </label>
                <Segmented
                  size="small"
                  block
                  value={draft.kind}
                  onChange={(val) => {
                    const nextKind = val as SourceConfig['kind']
                    setDraft((prev) => ({
                      ...prev,
                      kind: nextKind,
                      url: nextKind === 'sim' ? '' : prev.url,
                    }))
                  }}
                  options={[
                    { label: '本地模拟', value: 'sim' },
                    { label: 'HTTP 轮询', value: 'http' },
                    { label: 'WebSocket', value: 'ws' },
                  ]}
                />
              </div>

              {draft.kind !== 'sim' ? (
                <div className="dx-data-manager__field">
                  <label className="dx-data-manager__label">
                    <span className="is-required">
                      {draft.kind === 'http' ? 'HTTP 只读接口 URL' : 'WebSocket 只读流 URL'}
                    </span>
                  </label>
                  <Input
                    size="small"
                    className="dx-data-manager__mono"
                    placeholder={
                      draft.kind === 'http'
                        ? 'http://127.0.0.1:8080/telemetry'
                        : 'ws://127.0.0.1:8080/ws'
                    }
                    value={draft.url}
                    onChange={(e) => setDraft((prev) => ({ ...prev, url: e.target.value }))}
                  />
                  <div className="dx-data-manager__help">
                    仅允许 {draft.kind === 'http' ? 'http:// 或 https://' : 'ws:// 或 wss://'}，禁止在 URL
                    中携带用户名/密码。保存后不自动联网，需在「运行预览」中手动连接。
                  </div>
                </div>
              ) : (
                <div className="dx-data-manager__help dx-data-manager__help--block">
                  本地模拟源按测点自身的波形与周期在浏览器离线生成数据，无需网络地址。
                </div>
              )}
            </div>

            <div className="dx-data-manager__form-section">
              <div className="dx-data-manager__section-label">采样与超时策略</div>

              <div className="dx-data-manager__field-row">
                <div>
                  <label className="dx-data-manager__label">
                    <span className="is-required">采样间隔 (ms)</span>
                  </label>
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    min={MIN_INTERVAL_MS}
                    max={MAX_INTERVAL_MS}
                    step={500}
                    precision={0}
                    value={draft.intervalMs}
                    onChange={(val) => setDraft((prev) => ({ ...prev, intervalMs: val }))}
                  />
                  <div className="dx-data-manager__help">500 ~ 60000 ms</div>
                </div>

                <div>
                  <label className="dx-data-manager__label">
                    <span className="is-required">过期判定 (ms)</span>
                  </label>
                  <InputNumber
                    size="small"
                    className="dx-data-manager__full-width"
                    min={MIN_STALE_MS}
                    max={MAX_STALE_MS}
                    step={1000}
                    precision={0}
                    value={draft.staleMs}
                    onChange={(val) => setDraft((prev) => ({ ...prev, staleMs: val }))}
                  />
                  <div className="dx-data-manager__help">1000 ~ 300000 ms，须大于间隔</div>
                </div>
              </div>
            </div>

            {mode === 'edit' && selectedSource && (
              <div className="dx-data-manager__ref-box">
                <div className="dx-data-manager__ref-title">
                  <span>测点引用 ({selectedPoints.length})</span>
                  {selectedPoints.length > 0 && (
                    <Button
                      type="link"
                      size="small"
                      className="dx-data-manager__inline-link"
                      onClick={() => onViewSourcePoints(selectedSource.id)}
                    >
                      查看关联测点
                    </Button>
                  )}
                </div>

                {selectedDepReason ? (
                  <div className="dx-data-manager__ref-lock">
                    <LockOutlined className="dx-data-manager__alert-icon" />
                    <span>{selectedDepReason}。修改源名称、地址或周期不会破坏已有测点引用。</span>
                  </div>
                ) : (
                  <div className="dx-data-manager__ref-empty">
                    当前无测点引用此数据源，可直接编辑或删除。
                  </div>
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
              {mode === 'create' && project.sources.length > 0 && (
                <Button size="small" onClick={handleCancelCreate}>
                  取消
                </Button>
              )}
              <Button
                type="primary"
                size="small"
                disabled={mode === 'edit' && !selectedSource}
                onClick={handleSave}
              >
                {mode === 'create' ? '创建数据源' : '保存修改'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default SourcesPanel
