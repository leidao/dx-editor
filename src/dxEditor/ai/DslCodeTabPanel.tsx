import { App as AntApp, Button } from 'antd'
import {
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined
} from '@ant-design/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { EditorView } from '@/dxEditor'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import {
  ALL_DSL_PRESETS,
  compileDslToDrawing,
  serializeDrawingToDsl
} from '#core/dsl/index'
import {
  commitCompiledDrawingToEditor,
  type DslTargetMode
} from '@/dxEditor/dsl/commitDrawing'
import { DslLiveSvgPreview } from '@/dxEditor/dsl/DslGeneratorModal'
import { normalizeDocument } from '@/monitor/document'
import { MAX_PAGES } from '@/monitor/model'

const PRESET_CAPSULE_LABELS: Record<string, string> = {
  'dual-bus-10kv': '10kV 双母线配电室',
  'pv-ess-station': '光伏储能并网站',
  'water-dual-pump-hx': '水务双泵换热站',
  'interlock-10kv-bay': '10kV 五防检修间隔'
}

export interface DslCodeTabPanelProps {
  readonly editor: EditorView
  readonly theme: 'light' | 'dark'
  readonly revision: number
  readonly customSymbols: readonly CustomSymbolDef[]
  readonly injectedSource?: { readonly seq: number; readonly text: string } | null
  readonly onClose: () => void
  readonly onSwitchToAi: () => void
  readonly onAppliedSuccess?: (summaryLabel: string) => void
}

export default function DslCodeTabPanel({
  editor,
  theme,
  revision,
  customSymbols,
  injectedSource,
  onClose,
  onSwitchToAi,
  onAppliedSuccess
}: DslCodeTabPanelProps) {
  const { message, modal } = AntApp.useApp()
  const gutterRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const pageSummaries = useMemo(
    () => editor.getPageSummaries(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, revision]
  )
  const activePageId = editor.getActivePageId()
  const activeSummary = pageSummaries.find(p => p.id === activePageId) ?? pageSummaries[0]
  const activeObjectCount = activeSummary?.objectCount ?? 0
  const isCurrentPageEmpty = activeObjectCount === 0
  const atPageLimit = pageSummaries.length >= MAX_PAGES

  const hasInitText = Boolean(injectedSource?.text.trim())
  const [activePresetId, setActivePresetId] = useState<string>(
    hasInitText ? '' : ALL_DSL_PRESETS[0].id
  )
  const [source, setSource] = useState<string>(
    hasInitText ? injectedSource!.text : ALL_DSL_PRESETS[0].source
  )
  const [targetMode, setTargetMode] = useState<DslTargetMode>(() =>
    isCurrentPageEmpty ? 'current' : atPageLimit ? 'replace' : 'newPage'
  )
  const [commitError, setCommitError] = useState<string | null>(null)
  const [extractNotice, setExtractNotice] = useState<string | null>(null)

  const lastInjectedSeqRef = useRef<number>(injectedSource?.seq ?? 0)
  useEffect(() => {
    if (injectedSource && injectedSource.seq !== lastInjectedSeqRef.current) {
      lastInjectedSeqRef.current = injectedSource.seq
      if (injectedSource.text.trim()) {
        setActivePresetId('')
        setSource(injectedSource.text)
        setCommitError(null)
        setExtractNotice(null)
      }
    }
  }, [injectedSource])

  useEffect(() => {
    setTargetMode(prev => {
      if (isCurrentPageEmpty) {
        return prev === 'newPage' && !atPageLimit ? 'newPage' : 'current'
      }
      if (atPageLimit) return 'replace'
      return prev === 'replace' ? 'replace' : 'newPage'
    })
  }, [isCurrentPageEmpty, atPageLimit])

  const compiled = useMemo(
    () =>
      compileDslToDrawing(source, editor.project, {
        customSymbols,
        validateDrawing: normalizeDocument
      }),
    [source, editor.project, customSymbols]
  )

  const lineCount = useMemo(() => {
    let count = 1
    for (let i = 0; i < source.length; i++) {
      if (source.charCodeAt(i) === 0x0a) count++
    }
    return count
  }, [source])

  const errorLineSet = useMemo(() => {
    if (compiled.ok) return new Set<number>()
    return new Set(compiled.issues.map(iss => iss.line))
  }, [compiled])

  const syncGutterScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop
    }
  }

  const handleSelectPreset = (presetId: string) => {
    const preset = ALL_DSL_PRESETS.find(p => p.id === presetId)
    if (!preset) return
    setActivePresetId(preset.id)
    setSource(preset.source)
    setCommitError(null)
    setExtractNotice(null)
  }

  const handleExtractFromCanvas = () => {
    const activeSnap = editor.getActivePageSnapshot()
    if (!activeSnap.children || activeSnap.children.length === 0) {
      message.info('当前画布为空，暂无可提取的设备与连线')
      return
    }
    const extracted = serializeDrawingToDsl(activeSnap.children, editor.project, {
      pageName: activeSummary?.name || editor.project.name || '组态接线图',
      customSymbols
    })
    if (extracted.nodeCount === 0 && extracted.edgeCount === 0) {
      message.info('当前画布为空，暂无可提取的设备与连线')
      return
    }
    setActivePresetId('')
    setSource(extracted.dsl)
    setCommitError(null)
    if (extracted.skippedDecorativeCount > 0) {
      setExtractNotice(
        `已提取 ${extracted.nodeCount} 个设备与 ${extracted.edgeCount} 条连接；已自动跳过 ${extracted.skippedDecorativeCount} 个纯标注/装饰元素，不会修改原画布。`
      )
    } else {
      setExtractNotice(null)
      message.success(`已从当前画布提取 ${extracted.nodeCount} 个设备与 ${extracted.edgeCount} 条连接`)
    }
  }

  const executeCommit = () => {
    setCommitError(null)
    const latest = compileDslToDrawing(source, editor.project, {
      customSymbols,
      validateDrawing: normalizeDocument
    })
    if (!latest.ok) {
      setCommitError(latest.issues[0]?.message ?? 'DSL 校验未通过')
      return
    }
    const result = commitCompiledDrawingToEditor(editor, {
      children: latest.children,
      pageName: latest.pageName,
      targetMode,
      sourceTag: 'DSL'
    })
    if (!result.ok) {
      setCommitError(result.message)
      return
    }
    if (result.targetMode === 'newPage') {
      message.success(`已新建子页「${result.appliedPageName}」并生成接线图`)
    } else if (result.targetMode === 'replace') {
      message.success(`已替换当前页并生成「${result.appliedPageName}」（可按 Ctrl/⌘+Z 一步撤回）`)
    } else {
      message.success(`已在当前页生成「${result.appliedPageName}」`)
    }
    onAppliedSuccess?.(result.appliedPageName)
  }

  const handleGenerateClick = () => {
    if (!compiled.ok) return
    if (!isCurrentPageEmpty && targetMode === 'replace') {
      modal.confirm({
        title: '确认替换当前页图形？',
        content: `当前页已有 ${activeObjectCount} 个图形，生成后将替换为新拓扑图（支持按一次 Ctrl/⌘+Z 完整恢复原页面）。`,
        okText: '确认替换',
        cancelText: '取消',
        centered: true,
        onOk: executeCommit
      })
      return
    }
    executeCommit()
  }

  const firstIssue = !compiled.ok ? compiled.issues[0] : null
  const extraIssueCount = !compiled.ok ? Math.max(0, compiled.issues.length - 1) : 0
  const effectiveErrorText =
    commitError ??
    (firstIssue
      ? `${firstIssue.message}${extraIssueCount > 0 ? `（另有 ${extraIssueCount} 处问题）` : ''}`
      : null)

  return (
    <div className="dx-smart-dsl-pane" data-testid="dsl-generator-modal">
      <div className="dx-ai-body dx-smart-dsl-scroll">
        <section className="dx-ai-section dx-smart-dsl-tools">
        <div className="dx-smart-dsl-actions-top">
          <button
            type="button"
            data-testid="dsl-extract-from-canvas"
            className="dx-smart-dsl-extract-btn"
            onClick={handleExtractFromCanvas}
          >
            从当前画布提取 DSL
          </button>
          <button
            type="button"
            data-testid="dsl-switch-to-ai"
            className="dx-smart-dsl-to-ai"
            onClick={onSwitchToAi}
          >
            用 AI 帮我写 →
          </button>
        </div>

        <div className="dx-ai-provider-pills" role="group" aria-label="示例模板">
          {ALL_DSL_PRESETS.map(preset => {
            const active = activePresetId === preset.id && source === preset.source
            const shortLabel = PRESET_CAPSULE_LABELS[preset.id] ?? preset.name
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`dsl-preset-${preset.id}`}
                className={`dx-ai-provider-pill${active ? ' is-active' : ''}`}
                aria-pressed={active}
                title={preset.description}
                onClick={() => handleSelectPreset(preset.id)}
              >
                {shortLabel}
              </button>
            )
          })}
        </div>

        {extractNotice && (
          <div
            className="dx-smart-dsl-notice"
            role="status"
            data-testid="dsl-extract-notice"
          >
            <InfoCircleOutlined aria-hidden />
            <span>{extractNotice}</span>
          </div>
        )}

        <div className={`dx-smart-code-box${effectiveErrorText ? ' has-error' : ''}`}>
          <div className="dx-smart-gutter" ref={gutterRef} aria-hidden="true">
            {Array.from({ length: lineCount }, (_, idx) => {
              const ln = idx + 1
              return (
                <div
                  key={ln}
                  className={`dx-smart-gutter-ln${errorLineSet.has(ln) ? ' is-error' : ''}`}
                >
                  {ln}
                </div>
              )
            })}
          </div>
          <textarea
            ref={textareaRef}
            className="dx-smart-code-textarea"
            aria-label="DSL 文本输入"
            data-testid="dsl-source-input"
            spellCheck={false}
            value={source}
            onScroll={syncGutterScroll}
            onChange={e => {
              setSource(e.target.value)
              setCommitError(null)
            }}
          />
        </div>

        {effectiveErrorText ? (
          <div
            className="dx-smart-dsl-status is-error"
            role="alert"
            data-testid="dsl-validation-bar"
          >
            <ExclamationCircleOutlined aria-hidden />
            <span>{effectiveErrorText}</span>
          </div>
        ) : (
          compiled.ok && (
            <div
              className="dx-smart-dsl-status is-ok"
              role="status"
              data-testid="dsl-validation-bar"
            >
              <div className="dx-smart-dsl-ok-left">
                <CheckCircleOutlined aria-hidden />
                <strong>校验通过</strong>
              </div>
              <span data-testid="dsl-stats-summary">
                节点 {compiled.ast.devices.length} · 母线 {compiled.ast.buses.length} · 连线 {compiled.ast.edges.length}
              </span>
            </div>
          )
        )}
      </section>

      <section className="dx-ai-section dx-smart-dsl-preview-card">
        <div className="dx-ai-drawing-head">
          <strong title={compiled.ok ? compiled.pageName : '实时拓扑结构预览'}>
            {compiled.ok ? compiled.pageName : '实时拓扑结构预览'}
          </strong>
          <span className="dx-dsl-dir-tag">
            {compiled.ok && compiled.direction === 'lr' ? '左右工艺流' : '上下主接线'}
          </span>
        </div>

        <div className="dx-ai-mini-preview dx-smart-dsl-stage">
          {compiled.ok ? (
            <DslLiveSvgPreview compiled={compiled} theme={theme} />
          ) : (
            <div
              className="dx-smart-dsl-err-stage"
              data-testid="dsl-preview-error-placeholder"
            >
              <strong>等待修正 DSL 语法问题</strong>
              <span>{firstIssue?.message ?? '请按行号提示修正声明或连线语句，原画布不受影响。'}</span>
            </div>
          )}
        </div>
      </section>
      </div>

      <footer className="dx-smart-dsl-footer" data-testid="dsl-modal-footer">
        <div className="dx-ai-target-block">
          <span className="dx-ai-target-label">生成位置</span>
          <div
            className="dx-ai-target-radios"
            role="radiogroup"
            aria-label="生成位置"
            data-testid="dsl-target-group"
          >
            {isCurrentPageEmpty ? (
              <>
                <button
                  type="button"
                  role="radio"
                  aria-checked={targetMode === 'current'}
                  data-testid="dsl-target-current"
                  className={`dx-ai-target-opt${targetMode === 'current' ? ' is-selected' : ''}`}
                  onClick={() => setTargetMode('current')}
                >
                  生成到当前页
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={targetMode === 'newPage'}
                  disabled={atPageLimit}
                  data-testid="dsl-target-newpage"
                  className={`dx-ai-target-opt${targetMode === 'newPage' ? ' is-selected' : ''}`}
                  onClick={() => setTargetMode('newPage')}
                >
                  生成到新建子页
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="radio"
                  aria-checked={targetMode === 'newPage'}
                  disabled={atPageLimit}
                  data-testid="dsl-target-newpage"
                  className={`dx-ai-target-opt${targetMode === 'newPage' ? ' is-selected' : ''}`}
                  onClick={() => setTargetMode('newPage')}
                >
                  生成到新建子页（推荐）
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={targetMode === 'replace'}
                  data-testid="dsl-target-replace"
                  className={`dx-ai-target-opt${targetMode === 'replace' ? ' is-selected' : ''}`}
                  onClick={() => setTargetMode('replace')}
                >
                  替换当前页
                </button>
              </>
            )}
          </div>
        </div>

        <div className="dx-smart-dsl-footer-btns">
          <Button
            className="dx-ai-secondary-btn"
            data-testid="dsl-cancel-btn"
            onClick={onClose}
          >
            取消
          </Button>
          <Button
            type="primary"
            disabled={!compiled.ok}
            data-testid="dsl-generate-submit"
            className="dx-ai-primary-btn"
            onClick={handleGenerateClick}
          >
            立即生成
          </Button>
        </div>
      </footer>
    </div>
  )
}
