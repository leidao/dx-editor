import { Button, Input } from 'antd'
import {
  CheckCircleOutlined,
  CopyOutlined,
  ExclamationCircleOutlined,
  ReloadOutlined
} from '@ant-design/icons'
import type { AiAssistantMode } from './AiAssistantDrawerTypes'
import type { StagedLocalEditState } from './localEditProtocol'

export interface LocalEditConfirmCardProps {
  readonly staged: StagedLocalEditState
  readonly mode: AiAssistantMode
  readonly busy: boolean
  readonly fallbackRepairText: string | null
  readonly onConfirmApply: () => void
  readonly onCancel: () => void
  readonly onAutoFix: () => void
  readonly onApplyPartial: () => void
}

export default function LocalEditConfirmCard({
  staged,
  mode,
  busy,
  fallbackRepairText,
  onConfirmApply,
  onCancel,
  onAutoFix,
  onApplyPartial
}: LocalEditConfirmCardProps) {
  const { preview } = staged

  if (staged.ok) {
    const totalItems =
      preview.added.length + preview.modified.length + preview.removed.length
    const hasDeletions = preview.removed.length > 0

    return (
      <section
        className="dx-ai-confirm-card dx-ai-patch-card"
        aria-label="局部改图变更确认"
        data-testid="ai-patch-confirm-card"
      >
        <div className="dx-ai-confirm-summary" data-testid="ai-patch-summary">
          <CheckCircleOutlined className="dx-ai-ok-ico" aria-hidden />
          <div className="dx-ai-summary-text">
            <strong>
              预演通过 · 待应用 {totalItems} 项变更（其余原有图元与台账保持不变）
            </strong>
          </div>
        </div>

        {preview.added.length > 0 && (
          <div className="dx-ai-patch-group is-added" data-testid="ai-patch-group-added">
            <div className="dx-ai-patch-group-title">+ 新增（{preview.added.length}）</div>
            <ul className="dx-ai-patch-list">
              {preview.added.map(item => (
                <li key={item.id}>{item.summary}</li>
              ))}
            </ul>
          </div>
        )}

        {preview.modified.length > 0 && (
          <div className="dx-ai-patch-group is-modified" data-testid="ai-patch-group-modified">
            <div className="dx-ai-patch-group-title">~ 修改（{preview.modified.length}）</div>
            <ul className="dx-ai-patch-list">
              {preview.modified.map(item => (
                <li key={item.id}>{item.summary}</li>
              ))}
            </ul>
          </div>
        )}

        {hasDeletions && (
          <div className="dx-ai-patch-group is-removed" data-testid="ai-patch-group-removed">
            <div className="dx-ai-patch-group-title">
              - 删除（{preview.removed.length} · 请核对即将移除的图形）
            </div>
            <ul className="dx-ai-patch-list">
              {preview.removed.map(item => (
                <li key={item.id}>{item.summary}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="dx-ai-drawing-actions">
          <Button
            type="primary"
            disabled={busy}
            data-testid="ai-patch-apply-btn"
            className="dx-ai-primary-btn"
            onClick={onConfirmApply}
          >
            确认应用
          </Button>
          <Button
            disabled={busy}
            data-testid="ai-patch-cancel-btn"
            onClick={onCancel}
          >
            取消
          </Button>
        </div>
      </section>
    )
  }

  return (
    <section
      className="dx-ai-error-card"
      role="alert"
      data-testid="ai-patch-error-card"
    >
      <div className="dx-ai-error-head">
        <ExclamationCircleOutlined aria-hidden />
        <strong>局部改图预检未通过（整批已拦截，原画布 0 改动）</strong>
      </div>

      <ul className="dx-ai-error-list" data-testid="ai-patch-error-list">
        {preview.issues.slice(0, 8).map((iss, idx) => (
          <li key={`${iss.code}-${iss.opIndex}-${idx}`}>
            {iss.opIndex > 0 ? `第 ${iss.opIndex} 条操作 ` : ''}
            <code>[{iss.code}]</code> {iss.message}
          </li>
        ))}
      </ul>

      <div className="dx-ai-patch-err-actions">
        <Button
          block
          loading={busy}
          icon={mode === 'direct' ? <ReloadOutlined /> : <CopyOutlined />}
          data-testid="ai-patch-auto-fix-btn"
          className="dx-ai-rescue-btn"
          onClick={onAutoFix}
        >
          {mode === 'direct' ? '让 AI 自动修正' : '让 AI 自动修正（复制纠错提示词）'}
        </Button>

        {staged.partialValidOps && staged.partialValidOps.length > 0 && (
          <Button
            block
            disabled={busy}
            data-testid="ai-patch-apply-partial-btn"
            onClick={onApplyPartial}
          >
            跳过错误项，应用其余修改（{staged.partialValidOps.length} 步）
          </Button>
        )}

        <Button
          block
          disabled={busy}
          data-testid="ai-patch-error-cancel-btn"
          onClick={onCancel}
        >
          取消
        </Button>
      </div>

      {fallbackRepairText && (
        <div className="dx-ai-fallback-copy" data-testid="ai-patch-repair-fallback-box">
          <Input.TextArea
            readOnly
            rows={3}
            aria-label="局部改图纠错提示词兜底复制框"
            value={fallbackRepairText}
            onFocus={e => e.currentTarget.select()}
          />
        </div>
      )}
    </section>
  )
}
