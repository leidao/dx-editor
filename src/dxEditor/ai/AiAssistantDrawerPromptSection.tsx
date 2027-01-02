import { Button, Checkbox, Input } from 'antd'
import {
  CheckCircleOutlined,
  CloseOutlined,
  CopyOutlined,
  DownloadOutlined,
  LoadingOutlined,
  SendOutlined,
  StopOutlined
} from '@ant-design/icons'
import type { DirectAiStatusPhase } from './aiProtocol'
import type { AiAssistantMode, AiEditScopeMode } from './AiAssistantDrawerTypes'
import SetOfMarkAttachmentBar from './SetOfMarkAttachmentBar'
import type { SetOfMarkCaptureSnapshot } from './setOfMarkCapture'

export type AiAssistantDrawerPromptSectionProps = {
  readonly mode: AiAssistantMode
  readonly effectiveScope: AiEditScopeMode
  readonly isCurrentPageEmpty: boolean
  readonly hasFocusedSelection: boolean
  readonly focusChipLabel: string
  readonly demoPrompts: readonly string[]
  readonly userAsk: string
  readonly attachCanvas: boolean
  readonly copiedSuccess: boolean
  readonly fallbackPromptText: string | null
  readonly pastedReply: string
  readonly runningPhase: DirectAiStatusPhase | null
  readonly somEnabled: boolean
  readonly somIncludeAllLabels: boolean
  readonly somLoading: boolean
  readonly somSnapshot: SetOfMarkCaptureSnapshot | null
  readonly canCopyImg: boolean
  readonly onSelectPatchScope: () => void
  readonly onSelectFullScope: () => void
  readonly onClearFocusSelection: () => void
  readonly onUserAskChange: (val: string) => void
  readonly onAttachCanvasChange: (checked: boolean) => void
  readonly onToggleSomEnabled: (next: boolean) => void
  readonly onToggleSomAllLabels: (next: boolean) => void
  readonly onRefreshSom: () => void
  readonly onSaveSomImage: () => void
  readonly onCopySomImage: () => void
  readonly onCopyPrompt: (alsoSaveSomImage: boolean) => void
  readonly onSendDirect: () => void
  readonly onStopDirect: () => void
  readonly onPastedReplyChange: (val: string) => void
  readonly onParsePastedReply: (raw: string) => void
}

export default function AiAssistantDrawerPromptSection({
  mode,
  effectiveScope,
  isCurrentPageEmpty,
  hasFocusedSelection,
  focusChipLabel,
  demoPrompts,
  userAsk,
  attachCanvas,
  copiedSuccess,
  fallbackPromptText,
  pastedReply,
  runningPhase,
  somEnabled,
  somIncludeAllLabels,
  somLoading,
  somSnapshot,
  canCopyImg,
  onSelectPatchScope,
  onSelectFullScope,
  onClearFocusSelection,
  onUserAskChange,
  onAttachCanvasChange,
  onToggleSomEnabled,
  onToggleSomAllLabels,
  onRefreshSom,
  onSaveSomImage,
  onCopySomImage,
  onCopyPrompt,
  onSendDirect,
  onStopDirect,
  onPastedReplyChange,
  onParsePastedReply
}: AiAssistantDrawerPromptSectionProps) {
  return (
    <>
      <section className="dx-ai-section" aria-label="组态需求描述">
        <div
          className="dx-ai-scope-bar"
          role="radiogroup"
          aria-label="改图范围"
          data-testid="ai-scope-group"
        >
          <button
            type="button"
            role="radio"
            disabled={isCurrentPageEmpty}
            aria-checked={effectiveScope === 'patch'}
            data-testid="ai-scope-patch"
            className={`dx-ai-scope-opt${effectiveScope === 'patch' ? ' is-selected' : ''}`}
            title={
              isCurrentPageEmpty
                ? '当前页为空，请先新建整页'
                : '仅对目标做增删改，保留现有排版与台账不变'
            }
            onClick={onSelectPatchScope}
          >
            局部改图（保留现有排版）
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={effectiveScope === 'full'}
            data-testid="ai-scope-full"
            className={`dx-ai-scope-opt${effectiveScope === 'full' ? ' is-selected' : ''}`}
            onClick={onSelectFullScope}
          >
            {isCurrentPageEmpty ? '新建整页' : '重画整页'}
          </button>
        </div>

        {hasFocusedSelection && (
          <div className="dx-ai-focus-chip" data-testid="ai-selection-chip">
            <span className="dx-ai-focus-chip-text" title={`聚焦选区：${focusChipLabel}`}>
              聚焦选区：{focusChipLabel}
            </span>
            <button
              type="button"
              className="dx-ai-focus-chip-close"
              aria-label="取消聚焦选区"
              data-testid="ai-selection-chip-clear"
              onClick={onClearFocusSelection}
            >
              <CloseOutlined />
            </button>
          </div>
        )}

        <div className="dx-ai-section-head">
          <span className="dx-ai-section-title">示范指令（点击填入）</span>
        </div>
        <div className="dx-ai-demo-list" data-testid="ai-demo-prompts">
          {demoPrompts.map((promptText, idx) => (
            <button
              key={promptText}
              type="button"
              data-testid={`ai-demo-pill-${idx}`}
              className="dx-ai-demo-pill"
              title={promptText}
              onClick={() => onUserAskChange(promptText)}
            >
              {promptText}
            </button>
          ))}
        </div>

        <SetOfMarkAttachmentBar
          enabled={somEnabled}
          disabled={isCurrentPageEmpty}
          includeAllLabels={somIncludeAllLabels}
          loading={somLoading}
          snapshot={somSnapshot}
          canCopyImage={canCopyImg}
          onToggleEnabled={onToggleSomEnabled}
          onToggleIncludeAllLabels={onToggleSomAllLabels}
          onRefresh={onRefreshSom}
          onSaveImage={onSaveSomImage}
          onCopyImage={onCopySomImage}
        />

        <Input.TextArea
          aria-label="AI 设计需求"
          data-testid="ai-ask-input"
          className="dx-ai-textarea"
          autoSize={{ minRows: 2, maxRows: 5 }}
          value={userAsk}
          placeholder={
            effectiveScope === 'patch'
              ? '描述局部修改需求（如：在 10kV Ⅰ段母线旁新增一路馈线开关与负荷并连线）'
              : '描述你想绘制的变电站/工艺流程，或需要新建的自定义图元'
          }
          onChange={e => onUserAskChange(e.target.value)}
        />

        {effectiveScope === 'full' && (
          <div className="dx-ai-context-row">
            <Checkbox
              checked={attachCanvas && !isCurrentPageEmpty}
              disabled={isCurrentPageEmpty}
              data-testid="ai-attach-canvas-checkbox"
              onChange={e => onAttachCanvasChange(e.target.checked)}
            >
              附带当前画布拓扑
              {isCurrentPageEmpty ? '（当前画布为空）' : ''}
            </Checkbox>
          </div>
        )}

        {mode === 'nokey' ? (
          somEnabled && !isCurrentPageEmpty ? (
            <div className="dx-ai-nokey-btn-stack">
              <Button
                type="primary"
                block
                icon={copiedSuccess ? <CheckCircleOutlined /> : <DownloadOutlined />}
                data-testid="ai-som-copy-and-save-btn"
                className={`dx-ai-primary-btn${copiedSuccess ? ' is-copied' : ''}`}
                onClick={() => onCopyPrompt(true)}
              >
                {copiedSuccess
                  ? '已复制提示词并保存编号图，去粘贴发图即可'
                  : '复制提示词 + 保存编号图'}
              </Button>
              <Button
                block
                size="small"
                icon={<CopyOutlined />}
                data-testid="ai-copy-prompt-btn"
                onClick={() => onCopyPrompt(false)}
              >
                仅复制含编号映射的提示词
              </Button>
            </div>
          ) : (
            <Button
              type="primary"
              block
              icon={copiedSuccess ? <CheckCircleOutlined /> : <CopyOutlined />}
              data-testid="ai-copy-prompt-btn"
              className={`dx-ai-primary-btn${copiedSuccess ? ' is-copied' : ''}`}
              onClick={() => onCopyPrompt(false)}
            >
              {copiedSuccess
                ? '已复制提示词，去豆包 / DeepSeek 粘贴即可'
                : '复制提示词给豆包 / DeepSeek / Kimi'}
            </Button>
          )
        ) : (
          <div className="dx-ai-direct-actions">
            {runningPhase ? (
              <div className="dx-ai-running-bar" role="status">
                <div
                  className="dx-ai-running-text"
                  data-testid={
                    runningPhase === 'repairing'
                      ? 'ai-repairing-banner'
                      : 'ai-generating-banner'
                  }
                >
                  <LoadingOutlined spin />
                  <span>
                    {runningPhase === 'repairing'
                      ? '正在携带报错信息请求 AI 自动修正...'
                      : '正在请求模型生成组态方案...'}
                  </span>
                </div>
                <Button
                  danger
                  size="small"
                  icon={<StopOutlined />}
                  data-testid="ai-direct-stop-btn"
                  onClick={onStopDirect}
                >
                  停止
                </Button>
              </div>
            ) : (
              <Button
                type="primary"
                block
                icon={<SendOutlined />}
                data-testid="ai-direct-send-btn"
                className="dx-ai-primary-btn"
                onClick={onSendDirect}
              >
                立即生成
              </Button>
            )}
          </div>
        )}

        {mode === 'nokey' && fallbackPromptText && (
          <div className="dx-ai-fallback-copy" data-testid="ai-prompt-fallback-box">
            <span>请全选复制以下提示词：</span>
            <Input.TextArea
              readOnly
              rows={3}
              aria-label="免 Key 提示词兜底复制框"
              value={fallbackPromptText}
              onFocus={e => e.currentTarget.select()}
            />
          </div>
        )}
      </section>

      {mode === 'nokey' && (
        <section className="dx-ai-section" aria-label="粘贴 AI 回复">
          <div className="dx-ai-section-head">
            <span className="dx-ai-section-title">粘贴 AI 回复并预演</span>
          </div>
          <Input.TextArea
            aria-label="粘贴 AI 回复内容"
            data-testid="ai-paste-reply-input"
            className="dx-ai-textarea is-mono"
            autoSize={{ minRows: 3, maxRows: 7 }}
            value={pastedReply}
            placeholder={
              effectiveScope === 'patch'
                ? '粘贴 AI 回复的 EditOp JSON 或全文（先在沙箱预演展示变更清单，确认前绝不改动原画布）'
                : '将豆包 / DeepSeek / Kimi 回复的全文直接粘贴到这里'
            }
            onChange={e => onPastedReplyChange(e.target.value)}
            onPaste={e => {
              const clipText = e.clipboardData?.getData('text/plain') ?? ''
              if (!clipText.trim()) return
              const target = e.currentTarget
              const start = target.selectionStart ?? pastedReply.length
              const end = target.selectionEnd ?? pastedReply.length
              const mergedText =
                pastedReply.slice(0, start) + clipText + pastedReply.slice(end)
              e.preventDefault()
              onPastedReplyChange(mergedText)
              onParsePastedReply(mergedText)
            }}
          />
          <Button
            block
            data-testid="ai-parse-reply-btn"
            className="dx-ai-secondary-btn"
            onClick={() => onParsePastedReply(pastedReply)}
          >
            解析回复
          </Button>
        </section>
      )}
    </>
  )
}
