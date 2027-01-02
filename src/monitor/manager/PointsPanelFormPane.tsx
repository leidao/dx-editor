import React from 'react'
import { Button, Input, InputNumber, Segmented, Select, Switch } from 'antd'
import type { InputRef, SelectProps } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import {
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  LockOutlined,
  PlusCircleOutlined,
  PlusOutlined,
} from '@ant-design/icons'
import type { FormulaTemplate } from '#core/formula/formulaEngine'
import type { Point, Project, SourceConfig } from '../model'
import { compactSourceLabel } from '../sourceChoices'
import type { ReferenceIndex } from './index'
import PointsPanelFormulaSection from './PointsPanelFormulaSection'
import ReferenceSummary from './ReferenceSummary'
import {
  SIM_MODE_LABELS,
  getAllowedSimModes,
  type FormulaPreviewDiagnostic,
  type PointDraft,
  type PointValueMode,
} from './PointsPanelModel'

export type PointsPanelFormPaneProps = {
  readonly project: Project
  readonly mode: 'create' | 'edit'
  readonly selectedPoint: Point | null
  readonly selectedPageInFiltered: number | null
  readonly currentPage: number
  readonly isDirty: boolean
  readonly error: string | null
  readonly draft: PointDraft
  readonly entityOptions: Array<{ value: string; label: string }>
  readonly insertablePointOptions: Array<{ value: string; label: string }>
  readonly sourceSelectProps: SelectProps<string>
  readonly selectedSource?: SourceConfig
  readonly selectedSourceLabel?: string
  readonly selectedBindings: ReferenceIndex['pointObjects'] extends Map<string, infer V> ? V : never
  readonly selectedDepReason: string | null
  readonly formulaPreview: FormulaPreviewDiagnostic | null
  readonly nameInputRef: React.RefObject<InputRef>
  readonly formulaInputRef: React.RefObject<TextAreaRef>
  readonly formulaCursorRef: React.MutableRefObject<{ start: number; end: number } | null>
  readonly setDraft: React.Dispatch<React.SetStateAction<PointDraft>>
  readonly onKeyDown: (e: React.KeyboardEvent) => void
  readonly onStartCreate: () => void
  readonly onLocateSelectedInList: () => void
  readonly onTypeChange: (nextType: Point['type']) => void
  readonly onValueModeChange: (nextMode: PointValueMode) => void
  readonly onApplyTemplate: (tpl: FormulaTemplate) => void
  readonly onInsertPointRef: (refPointId: string) => void
  readonly onSyncFormulaCursor: () => void
  readonly onJumpToEntities: () => void
  readonly onJumpToSources: () => void
  readonly onInsert: (pointId: string) => void
  readonly onLocate: (uuid: string, pointId: string) => void
  readonly onResetDraft: () => void
  readonly onCancelCreate: () => void
  readonly onSave: () => void
}

export default function PointsPanelFormPane({
  project,
  mode,
  selectedPoint,
  selectedPageInFiltered,
  currentPage,
  isDirty,
  error,
  draft,
  entityOptions,
  insertablePointOptions,
  sourceSelectProps,
  selectedSource,
  selectedSourceLabel,
  selectedBindings,
  selectedDepReason,
  formulaPreview,
  nameInputRef,
  formulaInputRef,
  formulaCursorRef,
  setDraft,
  onKeyDown,
  onStartCreate,
  onLocateSelectedInList,
  onTypeChange,
  onValueModeChange,
  onApplyTemplate,
  onInsertPointRef,
  onSyncFormulaCursor,
  onJumpToEntities,
  onJumpToSources,
  onInsert,
  onLocate,
  onResetDraft,
  onCancelCreate,
  onSave,
}: PointsPanelFormPaneProps) {
  const allowedSimModes = getAllowedSimModes(draft.type)

  return (
    <div className="dx-data-manager__editor-pane" onKeyDown={onKeyDown}>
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
              onClick={onStartCreate}
            >
              新建测点
            </Button>
          </div>
        ) : (
          <>
            {mode === 'edit' &&
              selectedPoint &&
              (selectedPageInFiltered === null || selectedPageInFiltered !== currentPage) && (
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
                    onClick={onLocateSelectedInList}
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
                  onChange={(val) => onTypeChange(val as Point['type'])}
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
                  onChange={(val) => onValueModeChange(val as PointValueMode)}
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
                      {...sourceSelectProps}
                      value={draft.sourceId || undefined}
                      onChange={(val) => setDraft((prev) => ({ ...prev, sourceId: val }))}
                    />
                    {selectedSourceLabel && selectedSourceLabel !== compactSourceLabel(selectedSourceLabel) && (
                      <div className="dx-data-manager__source-full">{selectedSourceLabel}</div>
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
                <PointsPanelFormulaSection
                  draft={draft}
                  insertablePointOptions={insertablePointOptions}
                  formulaPreview={formulaPreview}
                  formulaInputRef={formulaInputRef}
                  formulaCursorRef={formulaCursorRef}
                  setDraft={setDraft}
                  onApplyTemplate={onApplyTemplate}
                  onInsertPointRef={onInsertPointRef}
                  onSyncFormulaCursor={onSyncFormulaCursor}
                />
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

            {draft.valueMode === 'source' && (
              <div className="dx-data-manager__form-section">
                <div className="dx-data-manager__section-label">
                  <span>本地模拟参数</span>
                  {selectedSource && selectedSource.kind !== 'sim' && (
                    <span className="dx-data-manager__label-hint">切换为模拟源时生效</span>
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
                  <ReferenceSummary
                    entries={selectedBindings}
                    entityId={selectedPoint.entityId}
                    onLocate={(uuid) => onLocate(uuid, selectedPoint.id)}
                  />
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
            <Button size="small" onClick={onResetDraft}>
              还原
            </Button>
          )}
          {mode === 'create' && project.points.length > 0 && (
            <Button size="small" onClick={onCancelCreate}>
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
            onClick={onSave}
          >
            {mode === 'create' ? '创建测点' : '保存修改'}
          </Button>
        </div>
      </div>
    </div>
  )
}
