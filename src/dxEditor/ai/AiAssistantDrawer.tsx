import {
  CloseOutlined,
  CodeOutlined,
  RollbackOutlined
} from '@ant-design/icons'
import {
  AiDirectConfigCard,
  AiDirectErrorCard
} from './AiAssistantDrawerConfigCard'
import { useAiAssistantDrawerController } from './AiAssistantDrawerController'
import AiAssistantDrawerPromptSection from './AiAssistantDrawerPromptSection'
import AiAssistantDrawerStageCard from './AiAssistantDrawerStageCard'
import type {
  AiAssistantDrawerProps,
  AiAssistantMode,
  AiEditScopeMode,
  SmartDrawerTab
} from './AiAssistantDrawerTypes'
import DslCodeTabPanel from './DslCodeTabPanel'
import LocalEditConfirmCard from './LocalEditConfirmCard'
import './aiAssistant.scss'

export type {
  AiAssistantDrawerProps,
  AiAssistantMode,
  AiEditScopeMode,
  SmartDrawerTab
}

export default function AiAssistantDrawer({
  editor,
  open,
  revision,
  openRequest,
  onClose,
  onOpenSymbolMaker
}: AiAssistantDrawerProps) {
  const c = useAiAssistantDrawerController({ editor, open, revision, openRequest })

  const toastElement = c.undoToast ? (
    <div className="dx-ai-undo-toast" role="status" aria-live="polite" data-testid="ai-undo-toast">
      <span>已应用 {c.undoToast.count} 项修改</span>
      <button
        type="button"
        className="dx-ai-undo-toast-btn"
        data-testid="ai-undo-toast-btn"
        onClick={() => {
          if (!c.isUndoToastStillTop(c.undoToast)) {
            c.setUndoToast(null)
            c.message.info('画布已有后续修改，请使用 Ctrl/⌘+Z 按步撤销')
            return
          }
          editor.history.undo()
          c.setUndoToast(null)
        }}
      >
        <RollbackOutlined aria-hidden />
        <span>撤销</span>
      </button>
    </div>
  ) : null

  if (!open) return toastElement

  return (
    <>
      {toastElement}
      {c.isMobileViewport && (
        <div
          className="dx-ai-mobile-backdrop"
          aria-hidden="true"
          data-testid="ai-mobile-backdrop"
          onClick={onClose}
        />
      )}
      <aside
        className={`dx-ai-drawer${c.isMobileViewport ? ' is-mobile-sheet' : ''}`}
        role="region"
        aria-label="智能出图"
        data-testid="ai-assistant-drawer"
      >
        <header className="dx-ai-header">
          <div className="dx-ai-title-wrap">
            <span className="dx-ai-title-dot" aria-hidden="true" />
            <h2 className="dx-ai-title">智能出图</h2>
            <span className="dx-ai-kbd" aria-hidden="true">Ctrl/⌘+J</span>
          </div>
          <button
            type="button"
            className="dx-ai-close-btn"
            aria-label="关闭智能出图"
            data-testid="ai-drawer-close-btn"
            onClick={onClose}
          >
            <CloseOutlined />
          </button>
        </header>

        <div className="dx-smart-top-tabs" role="tablist" aria-label="智能出图分页">
          <button
            type="button"
            role="tab"
            aria-selected={c.activeTab === 'ai'}
            data-testid="smart-tab-ai"
            className={`dx-smart-top-tab${c.activeTab === 'ai' ? ' is-active' : ''}`}
            onClick={() => c.setActiveTab('ai')}
          >
            <span>AI 对话</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={c.activeTab === 'dsl'}
            data-testid="smart-tab-dsl"
            className={`dx-smart-top-tab${c.activeTab === 'dsl' ? ' is-active' : ''}`}
            onClick={() => c.setActiveTab('dsl')}
          >
            <CodeOutlined aria-hidden />
            <span>文本代码</span>
          </button>
        </div>

        {c.activeTab === 'dsl' ? (
          <DslCodeTabPanel
            editor={editor}
            theme={c.theme}
            revision={revision}
            customSymbols={c.mergedCustomSymbols}
            injectedSource={c.injectedDsl}
            onClose={onClose}
            onAppliedSuccess={onClose}
            onSwitchToAi={() => c.setActiveTab('ai')}
          />
        ) : (
          <>
            <div className="dx-ai-mode-bar">
              <div
                className="dx-ai-mode-switch"
                role="tablist"
                aria-label="AI 连接模式"
                data-testid="ai-mode-switch"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={c.mode === 'nokey'}
                  data-testid="ai-mode-nokey"
                  className={`dx-ai-mode-tab${c.mode === 'nokey' ? ' is-active' : ''}`}
                  onClick={() => c.setMode('nokey')}
                >
                  免 Key 粘贴
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={c.mode === 'direct'}
                  data-testid="ai-mode-direct"
                  className={`dx-ai-mode-tab${c.mode === 'direct' ? ' is-active' : ''}`}
                  onClick={() => c.setMode('direct')}
                >
                  直连 AI
                </button>
              </div>
            </div>

            <div className="dx-ai-body">
              {c.mode === 'direct' && (
                <AiDirectConfigCard
                  activeProviderId={c.activeProviderId}
                  activeSlot={c.activeSlot}
                  sessionOnly={c.aiSettings.sessionOnly}
                  configExpanded={c.configExpanded}
                  baseUrlValidation={c.baseUrlValidation}
                  onToggleExpanded={() => c.setConfigExpanded(v => !v)}
                  onSelectProvider={c.selectProvider}
                  onClearError={() => c.setDirectClientError(null)}
                  onKeysCleared={() => c.message.success('已清空所有预设槽位保存的 API Key')}
                />
              )}

              <AiAssistantDrawerPromptSection
                mode={c.mode}
                effectiveScope={c.effectiveScope}
                isCurrentPageEmpty={c.isCurrentPageEmpty}
                hasFocusedSelection={c.activeFocusedNodes.length > 0}
                focusChipLabel={c.focusChipLabel}
                demoPrompts={c.demoPrompts}
                userAsk={c.userAsk}
                attachCanvas={c.attachCanvas}
                copiedSuccess={c.copiedSuccess}
                fallbackPromptText={c.fallbackPromptText}
                pastedReply={c.pastedReply}
                runningPhase={c.runningPhase}
                somEnabled={c.somEnabled}
                somIncludeAllLabels={c.somIncludeAllLabels}
                somLoading={c.somLoading}
                somSnapshot={c.somSnapshot}
                canCopyImg={c.canCopyImg}
                onSelectPatchScope={() => {
                  c.setScopeMode('patch')
                  c.setStageResult(null)
                }}
                onSelectFullScope={() => {
                  c.setScopeMode('full')
                  c.handleCancelLocalEdit()
                }}
                onClearFocusSelection={() => c.setDismissedSelectionKey(c.rawSelectionKey)}
                onUserAskChange={c.setUserAsk}
                onAttachCanvasChange={c.setAttachCanvas}
                onToggleSomEnabled={next => {
                  c.setSomEnabled(next)
                  if (!next) c.setSomSnapshot(null)
                }}
                onToggleSomAllLabels={c.setSomIncludeAllLabels}
                onRefreshSom={() => void c.refreshSetOfMarkSnapshot(c.somIncludeAllLabels)}
                onSaveSomImage={() => void c.handleSaveSomImage()}
                onCopySomImage={() => void c.handleCopySomImage()}
                onCopyPrompt={alsoSave => void c.handleCopyPromptForExternalAi(alsoSave)}
                onSendDirect={() => void c.handleRunDirectGeneration()}
                onStopDirect={() => {
                  c.abortControllerRef.current?.abort()
                  c.abortControllerRef.current = null
                  c.setRunningPhase(null)
                }}
                onPastedReplyChange={c.setPastedReply}
                onParsePastedReply={c.runStagingOnPastedText}
              />

              {c.mode === 'direct' && c.directClientError && (
                <AiDirectErrorCard
                  error={c.directClientError}
                  somEnabled={c.somEnabled}
                  onRescueToNoKey={() => {
                    c.setMode('nokey')
                    c.setDirectClientError(null)
                    void c.handleCopyPromptForExternalAi(false)
                  }}
                />
              )}

              {c.stagedLocalEdit && (
                <div ref={el => { c.resultSectionRef.current = el }}>
                  <LocalEditConfirmCard
                    staged={c.stagedLocalEdit}
                    mode={c.mode}
                    busy={Boolean(c.runningPhase)}
                    fallbackRepairText={c.fallbackRepairText}
                    onConfirmApply={() => {
                      if (c.stagedLocalEdit?.ok) c.commitStagedOps(c.stagedLocalEdit.ops)
                    }}
                    onCancel={c.handleCancelLocalEdit}
                    onAutoFix={() => {
                      if (!c.stagedLocalEdit) return
                      if (c.mode === 'direct') {
                        void c.handleRunDirectGeneration(c.stagedLocalEdit)
                      } else {
                        void c.copyTextWithFallback(
                          c.stagedLocalEdit.repairPrompt,
                          val => c.setFallbackRepairText(val || null),
                          '已复制局部改图纠错提示词，可发回 AI 对话框修正'
                        )
                      }
                    }}
                    onApplyPartial={() => {
                      if (c.stagedLocalEdit?.partialValidOps?.length) {
                        c.commitStagedOps(c.stagedLocalEdit.partialValidOps)
                      }
                    }}
                  />
                </div>
              )}

              {c.stageResult && (
                <AiAssistantDrawerStageCard
                  stageResult={c.stageResult}
                  autoRepairedBadge={c.autoRepairedBadge}
                  theme={c.theme}
                  project={editor.project}
                  personalSymbols={c.personalSymbols}
                  mergedCustomSymbols={c.mergedCustomSymbols}
                  savedSymbolIdMap={c.savedSymbolIdMap}
                  conflictStrategyBySymId={c.conflictStrategyBySymId}
                  targetMode={c.targetMode}
                  isCurrentPageEmpty={c.isCurrentPageEmpty}
                  atPageLimit={c.atPageLimit}
                  fallbackRepairText={c.fallbackRepairText}
                  sectionRef={c.resultSectionRef}
                  onSetConflictStrategy={(symId, strategy) =>
                    c.setConflictStrategyBySymId(prev => ({ ...prev, [symId]: strategy }))
                  }
                  onSaveSingleSymbol={sym => c.saveSingleStagedSymbol(sym, false)}
                  onOpenSymbolMaker={onOpenSymbolMaker}
                  onTargetModeChange={c.setTargetMode}
                  onApplyDrawingOnly={() => {
                    if (c.stageResult?.stagedDrawing) {
                      c.confirmIfReplacingPage(() => c.executeApplyDrawing())
                    }
                  }}
                  onSwitchToDslCodeTab={() => {
                    const sr = c.stageResult
                    if (!sr?.dslSource) return
                    for (const sym of sr.stagedSymbols) {
                      if (!c.savedSymbolIdMap[sym.id]) c.saveSingleStagedSymbol(sym, true)
                    }
                    c.setInjectedDsl({ seq: ++c.injectedDslSeqRef.current, text: sr.dslSource })
                    c.setActiveTab('dsl')
                  }}
                  onApplyAll={() => {
                    const sr = c.stageResult
                    if (!sr) return
                    c.confirmIfReplacingPage(() => {
                      const idMap = new Map<string, string>()
                      for (const sym of sr.stagedSymbols) {
                        const saved = c.saveSingleStagedSymbol(sym, true)
                        if (!saved.ok) {
                          c.message.error(`保存自定义图元「${sym.name}」失败：${saved.message}`)
                          return
                        }
                        idMap.set(sym.id, saved.savedId)
                      }
                      if (sr.stagedDrawing) c.executeApplyDrawing(idMap)
                      else if (sr.stagedSymbols.length > 0) {
                        c.message.success(`已将 ${sr.stagedSymbols.length} 个自定义图元存入「我的图元」`)
                      }
                    })
                  }}
                  onCopyRepairPrompt={() => {
                    const text =
                      c.stageResult?.repairPrompt ||
                      '请严格按照 ```dx-symbol（可选）与 ```dx-dsl 代码块格式重新输出组态拓扑，不要只输出解释文字。'
                    void c.copyTextWithFallback(
                      text,
                      val => c.setFallbackRepairText(val || null),
                      '已复制纠错提示词，可发回 AI 对话框重试'
                    )
                  }}
                />
              )}
            </div>

            {c.mode === 'nokey' && (
              <footer className="dx-ai-footer">
                <button
                  type="button"
                  className="dx-ai-switch-guide"
                  data-testid="ai-guide-to-direct"
                  onClick={() => c.setMode('direct')}
                >
                  已有免费 Key 或本地 Ollama？切到「直连 AI」直聊 →
                </button>
              </footer>
            )}
          </>
        )}
      </aside>
    </>
  )
}
