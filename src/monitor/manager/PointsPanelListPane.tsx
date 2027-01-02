import React from 'react'
import { Button, Input, Pagination, Popconfirm, Select } from 'antd'
import type { SelectProps } from 'antd'
import {
  AimOutlined,
  ExclamationCircleOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import type { Entity, Point, Project, SourceConfig } from '../model'
import ReferencePicker from '../ReferencePicker'
import { compactSourceLabel } from '../sourceChoices'
import type { ReferenceIndex } from './index'
import {
  PAGE_SIZE,
  SIM_MODE_LABELS,
  TYPE_LABELS,
  fmtPointLimit,
  getPointDependencyReason,
} from './PointsPanelModel'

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

export type PointsPanelListPaneProps = {
  readonly project: Project
  readonly refs: ReferenceIndex
  readonly entityMap: Map<string, Entity>
  readonly sourceMap: Map<string, SourceConfig>
  readonly entityOptions: Array<{ value: string; label: string }>
  readonly sourceLabels: ReadonlyMap<string, string>
  readonly sourceSelectProps: SelectProps<string>
  readonly entityFilter: string
  readonly sourceFilter: string
  readonly keyword: string
  readonly listError: string | null
  readonly filteredPoints: Point[]
  readonly pagedPoints: Point[]
  readonly currentPage: number
  readonly totalPages: number
  readonly mode: 'create' | 'edit'
  readonly selectedId: string | null
  readonly confirmDeleteId: string | null
  readonly tableWrapRef: React.RefObject<HTMLDivElement>
  readonly onEntityFilterChange: (val?: string) => void
  readonly onSourceFilterChange: (val?: string) => void
  readonly onKeywordChange: (val: string) => void
  readonly onClearFilters: () => void
  readonly onStartCreate: () => void
  readonly onJumpToEntities: () => void
  readonly onSelectPoint: (point: Point) => void
  readonly onInsert: (pointId: string) => void
  readonly onLocate: (uuid: string, pointId: string) => void
  readonly onRequestDeleteConfirm: (pointId: string | null) => void
  readonly onCancelDeleteConfirm: () => void
  readonly onConfirmDelete: (point: Point) => void
  readonly onPageChange: (nextPage: number) => void
}

export default function PointsPanelListPane({
  project,
  refs,
  entityMap,
  sourceMap,
  entityOptions,
  sourceLabels,
  sourceSelectProps,
  entityFilter,
  sourceFilter,
  keyword,
  listError,
  filteredPoints,
  pagedPoints,
  currentPage,
  totalPages,
  mode,
  selectedId,
  confirmDeleteId,
  tableWrapRef,
  onEntityFilterChange,
  onSourceFilterChange,
  onKeywordChange,
  onClearFilters,
  onStartCreate,
  onJumpToEntities,
  onSelectPoint,
  onInsert,
  onLocate,
  onRequestDeleteConfirm,
  onCancelDeleteConfirm,
  onConfirmDelete,
  onPageChange,
}: PointsPanelListPaneProps) {
  return (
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
            onChange={(val) => onEntityFilterChange(val)}
            options={entityOptions}
          />
          <Select
            className="dx-data-manager__filter-select dx-data-manager__filter-select--source"
            size="small"
            allowClear
            placeholder="全部数据源"
            {...sourceSelectProps}
            value={sourceFilter || undefined}
            onChange={(val) => onSourceFilterChange(val)}
          />
          <Input
            className="dx-data-manager__search dx-data-manager__search--points"
            size="small"
            allowClear
            prefix={<SearchOutlined className="dx-data-manager__search-icon" />}
            placeholder="检索点名 / 路径 / 单位"
            value={keyword}
            onChange={(e) => onKeywordChange(e.target.value)}
          />
        </div>
        <Button
          type="primary"
          size="small"
          aria-label="新建测点"
          icon={<PlusOutlined />}
          disabled={project.entities.length === 0 || project.sources.length === 0}
          onClick={onStartCreate}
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
                <Button size="small" onClick={onClearFilters}>
                  清空筛选
                </Button>
              )}
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={onStartCreate}>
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
                const sourceLabel = sourceLabels.get(point.sourceId) ?? '未指定'
                const summary = compactSourceLabel(sourceLabel)
                const boundObjs = refs.pointObjects.get(point.id)
                const depReason = getPointDependencyReason(point.id, project.points, refs)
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
                    showCompactSource={sourceLabels.size > 1}
                    boundRefs={boundObjs ?? []}
                    depReason={depReason}
                    isSelected={isSelected}
                    isConfirmingDelete={confirmDeleteId === point.id}
                    onSelect={onSelectPoint}
                    onInsert={onInsert}
                    onLocate={onLocate}
                    onRequestDeleteConfirm={onRequestDeleteConfirm}
                    onCancelDeleteConfirm={onCancelDeleteConfirm}
                    onConfirmDelete={onConfirmDelete}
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
            onChange={(nextPage) => onPageChange(nextPage)}
          />
        </div>
      )}
    </div>
  )
}
