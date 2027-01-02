import { Button, Checkbox } from 'antd'
import {
  CameraOutlined,
  CopyOutlined,
  DownloadOutlined,
  LoadingOutlined,
  ReloadOutlined
} from '@ant-design/icons'
import type { SetOfMarkCaptureSnapshot } from './setOfMarkCapture'

export interface SetOfMarkAttachmentBarProps {
  readonly enabled: boolean
  readonly disabled: boolean
  readonly includeAllLabels: boolean
  readonly loading: boolean
  readonly snapshot: SetOfMarkCaptureSnapshot | null
  readonly canCopyImage: boolean
  readonly onToggleEnabled: (next: boolean) => void
  readonly onToggleIncludeAllLabels: (next: boolean) => void
  readonly onRefresh: () => void
  readonly onSaveImage: () => void
  readonly onCopyImage: () => void
}

export default function SetOfMarkAttachmentBar({
  enabled,
  disabled,
  includeAllLabels,
  loading,
  snapshot,
  canCopyImage,
  onToggleEnabled,
  onToggleIncludeAllLabels,
  onRefresh,
  onSaveImage,
  onCopyImage
}: SetOfMarkAttachmentBarProps) {
  const plan = snapshot?.plan

  return (
    <div className="dx-ai-som-block" data-testid="ai-som-block">
      <div className="dx-ai-som-toggle-row">
        <button
          type="button"
          role="switch"
          aria-checked={enabled && !disabled}
          disabled={disabled}
          data-testid="ai-som-toggle"
          className={`dx-ai-som-chip${enabled && !disabled ? ' is-active' : ''}`}
          title={
            disabled
              ? '当前页为空，暂无需截取视口编号图'
              : '截取当前视口并为设备与重叠文字自动打上编号徽章'
          }
          onClick={() => onToggleEnabled(!enabled)}
        >
          <CameraOutlined aria-hidden />
          <span>附带视口编号截图</span>
        </button>

        {enabled && !disabled && (
          <Checkbox
            checked={includeAllLabels}
            data-testid="ai-som-include-all-labels"
            className="dx-ai-som-all-checkbox"
            onChange={e => onToggleIncludeAllLabels(e.target.checked)}
          >
            同时标注全部文字
          </Checkbox>
        )}
      </div>

      {enabled && !disabled && (
        <div
          className="dx-ai-som-preview-bar"
          aria-label="视口编号截图预览"
          data-testid="ai-som-preview-bar"
        >
          <div className="dx-ai-som-thumb">
            {snapshot ? (
              <>
                <img
                  src={snapshot.dataUrl}
                  alt="当前视口编号截图缩略预览"
                  data-testid="ai-som-preview-img"
                />
                <span className="dx-ai-som-dim" data-testid="ai-som-dimensions">
                  {snapshot.width}×{snapshot.height}
                </span>
              </>
            ) : (
              <div className="dx-ai-som-thumb-loading">
                <LoadingOutlined spin />
              </div>
            )}
          </div>

          <div className="dx-ai-som-meta">
            <div className="dx-ai-som-stats" data-testid="ai-som-stats">
              {plan ? (
                <>
                  <span>主对象 {plan.primaryCount}</span>
                  <span className="dx-ai-som-dot">·</span>
                  <span className={plan.collidingLabelCount > 0 ? 'is-warn' : undefined}>
                    重叠文字 {plan.collidingLabelCount}
                  </span>
                  {plan.extraLabelCount > 0 && (
                    <>
                      <span className="dx-ai-som-dot">·</span>
                      <span>其他文字 {plan.extraLabelCount}</span>
                    </>
                  )}
                </>
              ) : (
                <span>正在生成编号截图...</span>
              )}
            </div>

            {plan && plan.truncatedCount > 0 && (
              <div className="dx-ai-som-trunc-hint" data-testid="ai-som-truncated-hint">
                已省略 {plan.truncatedCount} 项密集对象，放大局部视口后点刷新可看全细节
              </div>
            )}

            <div className="dx-ai-som-actions">
              <Button
                size="small"
                icon={<ReloadOutlined spin={loading} />}
                disabled={loading}
                data-testid="ai-som-refresh-btn"
                onClick={onRefresh}
              >
                刷新
              </Button>
              <Button
                size="small"
                icon={<DownloadOutlined />}
                disabled={!snapshot || loading}
                data-testid="ai-som-download-btn"
                onClick={onSaveImage}
              >
                保存编号图
              </Button>
              {canCopyImage && (
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  disabled={!snapshot || loading}
                  data-testid="ai-som-copy-img-btn"
                  onClick={onCopyImage}
                >
                  复制图片
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
