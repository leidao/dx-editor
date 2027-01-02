import { Button, Checkbox, Input } from 'antd'
import {
  CopyOutlined,
  ExclamationCircleOutlined,
  SettingOutlined
} from '@ant-design/icons'
import {
  AI_PROVIDER_PRESETS,
  clearAllAiApiKeys,
  setAiSessionOnly,
  updateAiProviderSlot,
  type AiChatResult,
  type AiProviderId,
  type AiProviderSlotConfig,
  type ValidateAiBaseUrlResult
} from './aiClient'
import { PROVIDER_PILL_LABELS } from './AiAssistantDrawerTypes'

export type AiDirectConfigCardProps = {
  readonly activeProviderId: AiProviderId
  readonly activeSlot: AiProviderSlotConfig
  readonly sessionOnly: boolean
  readonly configExpanded: boolean
  readonly baseUrlValidation: ValidateAiBaseUrlResult
  readonly onToggleExpanded: () => void
  readonly onSelectProvider: (providerId: AiProviderId) => void
  readonly onClearError: () => void
  readonly onKeysCleared: () => void
}

export function AiDirectConfigCard({
  activeProviderId,
  activeSlot,
  sessionOnly,
  configExpanded,
  baseUrlValidation,
  onToggleExpanded,
  onSelectProvider,
  onClearError,
  onKeysCleared
}: AiDirectConfigCardProps) {
  return (
    <section
      className="dx-ai-config-card"
      aria-label="直连 AI 接口配置"
      data-testid="ai-config-card"
    >
      <div className="dx-ai-config-summary">
        <div
          className="dx-ai-config-summary-text"
          title={`${PROVIDER_PILL_LABELS[activeProviderId]} · ${activeSlot.model || '未填模型'}`}
        >
          <SettingOutlined aria-hidden />
          <span>
            {PROVIDER_PILL_LABELS[activeProviderId]}
            {activeSlot.model ? ` · ${activeSlot.model}` : ''}
          </span>
        </div>
        <button
          type="button"
          className="dx-ai-config-toggle"
          data-testid="ai-toggle-config-btn"
          aria-expanded={configExpanded}
          onClick={onToggleExpanded}
        >
          {configExpanded ? '收起配置' : '修改配置'}
        </button>
      </div>

      {configExpanded && (
        <div className="dx-ai-config-body">
          <div
            className="dx-ai-provider-pills"
            role="radiogroup"
            aria-label="免费与本地 AI 预设"
          >
            {AI_PROVIDER_PRESETS.map(preset => {
              const active = activeProviderId === preset.id
              const label = PROVIDER_PILL_LABELS[preset.id]
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`ai-provider-${preset.id}`}
                  className={`dx-ai-provider-pill${active ? ' is-active' : ''}`}
                  title={preset.description}
                  onClick={() => onSelectProvider(preset.id)}
                >
                  {label}
                </button>
              )
            })}
          </div>

          <div className="dx-ai-field-row">
            <label className="dx-ai-field-label" htmlFor="dx-ai-baseurl">
              接口 BaseURL
            </label>
            <Input
              id="dx-ai-baseurl"
              size="small"
              aria-label="接口 BaseURL"
              data-testid="ai-baseurl-input"
              placeholder="https://... 或 http://localhost:11434/v1"
              value={activeSlot.baseUrl}
              status={activeSlot.baseUrl.trim() && !baseUrlValidation.ok ? 'error' : undefined}
              onChange={e => {
                updateAiProviderSlot(activeProviderId, { baseUrl: e.target.value })
                onClearError()
              }}
            />
            {activeSlot.baseUrl.trim() && !baseUrlValidation.ok && (
              <span className="dx-ai-field-err" role="alert">
                {baseUrlValidation.message}
              </span>
            )}
          </div>

          <div className="dx-ai-field-row">
            <label className="dx-ai-field-label" htmlFor="dx-ai-model">
              模型名称
            </label>
            <Input
              id="dx-ai-model"
              size="small"
              aria-label="模型名称"
              data-testid="ai-model-input"
              placeholder="如 glm-4-flash / qwen2.5:7b"
              value={activeSlot.model}
              onChange={e => {
                updateAiProviderSlot(activeProviderId, { model: e.target.value })
                onClearError()
              }}
            />
          </div>

          {activeProviderId === 'ollama' ? (
            <div className="dx-ai-ollama-hint" data-testid="ai-ollama-hint">
              本地离线推理免填 Key（启动 Ollama 前请设置环境变量{' '}
              <code>OLLAMA_ORIGINS=&quot;*&quot;</code>）
            </div>
          ) : (
            <div className="dx-ai-field-row">
              <label className="dx-ai-field-label" htmlFor="dx-ai-apikey">
                API Key
                {activeProviderId === 'custom' ? '（可选）' : '（免费申请）'}
              </label>
              <Input.Password
                id="dx-ai-apikey"
                size="small"
                aria-label="API Key"
                data-testid="ai-apikey-input"
                placeholder={`仅保存在「${PROVIDER_PILL_LABELS[activeProviderId]}」独立槽位`}
                value={activeSlot.apiKey}
                onChange={e => {
                  updateAiProviderSlot(activeProviderId, { apiKey: e.target.value })
                  onClearError()
                }}
              />
            </div>
          )}

          <div className="dx-ai-key-controls">
            <Checkbox
              checked={sessionOnly}
              data-testid="ai-session-only-checkbox"
              onChange={e => setAiSessionOnly(e.target.checked)}
            >
              仅当前会话存在内存（关闭即焚）
            </Checkbox>

            <Button
              size="small"
              data-testid="ai-clear-keys-btn"
              onClick={() => {
                clearAllAiApiKeys()
                onKeysCleared()
              }}
            >
              清空 Key
            </Button>
          </div>

          <div className="dx-ai-privacy-note" data-testid="ai-privacy-note">
            Key 仅存本机浏览器，绝不上传服务器，也不会写入导出的工程 JSON。
          </div>
        </div>
      )}
    </section>
  )
}

export type AiDirectErrorCardProps = {
  readonly error: Extract<AiChatResult, { ok: false }>
  readonly somEnabled: boolean
  readonly onRescueToNoKey: () => void
}

export function AiDirectErrorCard({
  error,
  somEnabled,
  onRescueToNoKey
}: AiDirectErrorCardProps) {
  return (
    <section
      className="dx-ai-error-card"
      role="alert"
      data-testid="ai-direct-error-card"
    >
      <div className="dx-ai-error-head">
        <ExclamationCircleOutlined aria-hidden />
        <strong>直连请求未完成</strong>
      </div>
      <p className="dx-ai-error-msg">{error.message}</p>
      {error.canFallbackToCopyPrompt && (
        <Button
          block
          icon={<CopyOutlined />}
          data-testid="ai-rescue-to-nokey-btn"
          className="dx-ai-rescue-btn"
          onClick={onRescueToNoKey}
        >
          {error.code === 'VISION_NOT_SUPPORTED' || somEnabled
            ? '一键切回免 Key 模式（复制提示词）'
            : '改用免 Key 复制本次提示词'}
        </Button>
      )}
    </section>
  )
}
