import React from 'react'
import { Input, Select, Switch } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import {
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  FunctionOutlined,
} from '@ant-design/icons'
import {
  FORMULA_TEMPLATES,
  MAX_FORMULA_LENGTH,
  type FormulaTemplate,
} from '#core/formula/formulaEngine'
import type { FormulaPreviewDiagnostic, PointDraft } from './PointsPanelModel'

export type PointsPanelFormulaSectionProps = {
  readonly draft: PointDraft
  readonly insertablePointOptions: Array<{ value: string; label: string }>
  readonly formulaPreview: FormulaPreviewDiagnostic | null
  readonly formulaInputRef: React.RefObject<TextAreaRef>
  readonly formulaCursorRef: React.MutableRefObject<{ start: number; end: number } | null>
  readonly setDraft: React.Dispatch<React.SetStateAction<PointDraft>>
  readonly onApplyTemplate: (tpl: FormulaTemplate) => void
  readonly onInsertPointRef: (refPointId: string) => void
  readonly onSyncFormulaCursor: () => void
}

export default function PointsPanelFormulaSection({
  draft,
  insertablePointOptions,
  formulaPreview,
  formulaInputRef,
  formulaCursorRef,
  setDraft,
  onApplyTemplate,
  onInsertPointRef,
  onSyncFormulaCursor,
}: PointsPanelFormulaSectionProps) {
  return (
    <div className="dx-data-manager__formula-panel" data-testid="point-formula-editor">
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
              onClick={() => onApplyTemplate(tpl)}
            >
              <FunctionOutlined aria-hidden />
              <span>{tpl.label}</span>
            </button>
          ))}
        </div>
      </div>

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
            if (val) onInsertPointRef(val)
          }}
        />
      </div>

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
          onSelect={onSyncFormulaCursor}
          onKeyUp={onSyncFormulaCursor}
          onClick={onSyncFormulaCursor}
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
  )
}
