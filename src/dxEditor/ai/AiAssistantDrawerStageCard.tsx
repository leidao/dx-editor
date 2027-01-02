import React, { useMemo } from 'react'
import { Button, Input, Tooltip } from 'antd'
import {
  CheckCircleOutlined,
  CopyOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  PlusOutlined
} from '@ant-design/icons'
import { compileDslToDrawing } from '#core/dsl/index'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import { findDuplicateSymbolByName } from '@/dxEditor/customSymbol/store'
import type { DslTargetMode } from '@/dxEditor/dsl/commitDrawing'
import { DslLiveSvgPreview } from '@/dxEditor/dsl/DslGeneratorModal'
import { normalizeDocument } from '@/monitor/document'
import type { Project } from '@/monitor/model'
import type { WorkbenchTheme } from '@/shared/themeStore'
import type { StageAiArtifactsResult } from './aiProtocol'
import { buildResultQuantifiedSummary } from './AiAssistantDrawerTypes'

export type AiAssistantDrawerStageCardProps = {
  readonly stageResult: StageAiArtifactsResult
  readonly autoRepairedBadge: boolean
  readonly theme: WorkbenchTheme
  readonly project: Project
  readonly personalSymbols: readonly CustomSymbolDef[]
  readonly mergedCustomSymbols: readonly CustomSymbolDef[]
  readonly savedSymbolIdMap: Readonly<Record<string, string>>
  readonly conflictStrategyBySymId: Readonly<Record<string, 'overwrite' | 'keepBoth'>>
  readonly targetMode: DslTargetMode
  readonly isCurrentPageEmpty: boolean
  readonly atPageLimit: boolean
  readonly fallbackRepairText: string | null
  readonly sectionRef: React.MutableRefObject<HTMLElement | null>
  readonly onSetConflictStrategy: (symId: string, strategy: 'overwrite' | 'keepBoth') => void
  readonly onSaveSingleSymbol: (sym: CustomSymbolDef) => void
  readonly onOpenSymbolMaker: (sym: CustomSymbolDef) => void
  readonly onTargetModeChange: (mode: DslTargetMode) => void
  readonly onApplyDrawingOnly: () => void
  readonly onSwitchToDslCodeTab: () => void
  readonly onApplyAll: () => void
  readonly onCopyRepairPrompt: () => void
}

export default function AiAssistantDrawerStageCard({
  stageResult,
  autoRepairedBadge,
  theme,
  project,
  personalSymbols,
  mergedCustomSymbols,
  savedSymbolIdMap,
  conflictStrategyBySymId,
  targetMode,
  isCurrentPageEmpty,
  atPageLimit,
  fallbackRepairText,
  sectionRef,
  onSetConflictStrategy,
  onSaveSingleSymbol,
  onOpenSymbolMaker,
  onTargetModeChange,
  onApplyDrawingOnly,
  onSwitchToDslCodeTab,
  onApplyAll,
  onCopyRepairPrompt
}: AiAssistantDrawerStageCardProps) {
  const previewCompiled = useMemo(() => {
    if (!stageResult.ok || !stageResult.dslSource) return null
    const combined = [...stageResult.stagedSymbols, ...mergedCustomSymbols]
    const res = compileDslToDrawing(stageResult.dslSource, project, {
      customSymbols: combined,
      validateDrawing: normalizeDocument
    })
    return res.ok ? res : null
  }, [stageResult, mergedCustomSymbols, project])

  if (!stageResult.ok) {
    return (
      <section
        ref={sectionRef}
        className="dx-ai-error-card"
        role="alert"
        data-testid="ai-stage-error-card"
      >
        <div className="dx-ai-error-head">
          <ExclamationCircleOutlined aria-hidden />
          <strong>未通过安全沙箱校验（原画布 0 改动）</strong>
        </div>
        <ul className="dx-ai-error-list">
          {stageResult.errors.slice(0, 8).map((err, idx) => (
            <li key={`${err.code}-${idx}`}>
              {err.line !== undefined ? `第 ${err.line} 行：` : ''}
              {err.field ? `[${err.field}] ` : ''}
              {err.message}
            </li>
          ))}
        </ul>
        <Button
          block
          icon={<CopyOutlined />}
          data-testid="ai-copy-repair-btn"
          className="dx-ai-rescue-btn"
          onClick={onCopyRepairPrompt}
        >
          复制纠错提示词重试
        </Button>
        {fallbackRepairText && (
          <div
            className="dx-ai-fallback-copy"
            data-testid="ai-repair-fallback-box"
          >
            <Input.TextArea
              readOnly
              rows={3}
              aria-label="纠错提示词兜底复制框"
              value={fallbackRepairText}
              onFocus={e => e.currentTarget.select()}
            />
          </div>
        )}
      </section>
    )
  }

  const hasBothArtifacts =
    stageResult.stagedSymbols.length > 0 && stageResult.stagedDrawing !== null

  return (
    <section
      ref={sectionRef}
      className="dx-ai-confirm-card"
      aria-label="生成结果确认"
      data-testid="ai-result-confirm-card"
    >
      <div className="dx-ai-confirm-summary" data-testid="ai-result-summary">
        <CheckCircleOutlined className="dx-ai-ok-ico" aria-hidden />
        <div className="dx-ai-summary-text">
          <strong>{buildResultQuantifiedSummary(stageResult)}</strong>
          {autoRepairedBadge && (
            <span
              className="dx-ai-repaired-pill"
              data-testid="ai-auto-repaired-pill"
            >
              已自动纠错通过
            </span>
          )}
        </div>
      </div>

      {stageResult.stagedSymbols.length > 0 && (
        <div className="dx-ai-staged-symbols">
          {stageResult.stagedSymbols.map((sym, idx) => {
            const isSaved = Boolean(savedSymbolIdMap[sym.id])
            const hasDuplicate =
              !isSaved &&
              Boolean(findDuplicateSymbolByName(personalSymbols, sym.name))
            const chosenStrategy = conflictStrategyBySymId[sym.id] ?? 'keepBoth'

            return (
              <div
                key={sym.id}
                className="dx-ai-symbol-item"
                data-testid={`ai-staged-symbol-${idx}`}
              >
                <div className="dx-ai-symbol-main">
                  <div className={`dx-ai-sym-thumb${theme === 'dark' ? ' is-dark' : ''}`}>
                    <img src={sym.svgSrc} alt={sym.name} />
                    {sym.ports.map((port, pIdx) => (
                      <span
                        key={`${port.name ?? pIdx}-${pIdx}`}
                        className="dx-ai-port-dot"
                        style={{
                          left: `${port.rx * 100}%`,
                          top: `${port.ry * 100}%`
                        }}
                        title={`端口 ${pIdx + 1}: ${port.name ?? `P${pIdx + 1}`} (${port.dir ?? ''})`}
                      />
                    ))}
                  </div>

                  <div className="dx-ai-sym-meta">
                    <div className="dx-ai-sym-name" title={sym.name}>
                      <strong>{sym.name}</strong>
                      {isSaved && <span className="dx-ai-saved-tag">已入库</span>}
                    </div>
                    <span
                      className="dx-ai-sym-sub"
                      title={`${sym.category} · ${sym.ports.length} 个接线端口`}
                    >
                      {sym.category} · {sym.ports.length} 个接线端口
                    </span>
                  </div>
                </div>

                {hasDuplicate && (
                  <div
                    className="dx-ai-conflict-row"
                    role="radiogroup"
                    aria-label={`同名图元 ${sym.name} 处理方式`}
                  >
                    <span>库内已存在同名：</span>
                    <div className="dx-ai-conflict-pills">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={chosenStrategy === 'keepBoth'}
                        data-testid={`ai-conflict-keepboth-${idx}`}
                        className={chosenStrategy === 'keepBoth' ? 'is-selected' : ''}
                        onClick={() => onSetConflictStrategy(sym.id, 'keepBoth')}
                      >
                        另存副本
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={chosenStrategy === 'overwrite'}
                        data-testid={`ai-conflict-overwrite-${idx}`}
                        className={chosenStrategy === 'overwrite' ? 'is-selected' : ''}
                        onClick={() => onSetConflictStrategy(sym.id, 'overwrite')}
                      >
                        覆盖同名
                      </button>
                    </div>
                  </div>
                )}

                <div className="dx-ai-sym-actions">
                  <Button
                    size="small"
                    icon={isSaved ? <CheckCircleOutlined /> : <PlusOutlined />}
                    disabled={isSaved}
                    data-testid={`ai-save-symbol-btn-${idx}`}
                    onClick={() => onSaveSingleSymbol(sym)}
                  >
                    {isSaved ? '已存入「我的图元」' : '存入「我的图元」'}
                  </Button>
                  <Button
                    size="small"
                    icon={<EditOutlined />}
                    data-testid={`ai-edit-symbol-btn-${idx}`}
                    onClick={() => onOpenSymbolMaker(sym)}
                  >
                    去制作器微调
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {stageResult.stagedDrawing && (
        <div className="dx-ai-staged-drawing" data-testid="ai-staged-drawing-card">
          <div className="dx-ai-drawing-head">
            <strong title={stageResult.summary.pageName}>
              {stageResult.summary.pageName}
            </strong>
            <span>
              母线 {stageResult.summary.busCount} · 设备 {stageResult.summary.deviceCount} · 连线{' '}
              {stageResult.summary.edgeCount}
            </span>
          </div>

          {previewCompiled && (
            <div className="dx-ai-mini-preview">
              <DslLiveSvgPreview compiled={previewCompiled} theme={theme} />
            </div>
          )}

          <div className="dx-ai-target-block">
            <span className="dx-ai-target-label">写入目标</span>
            <div
              className="dx-ai-target-radios"
              role="radiogroup"
              aria-label="电路图应用位置"
              data-testid="ai-target-group"
            >
              {isCurrentPageEmpty ? (
                <>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'current'}
                    data-testid="ai-target-current"
                    className={`dx-ai-target-opt${targetMode === 'current' ? ' is-selected' : ''}`}
                    onClick={() => onTargetModeChange('current')}
                  >
                    写入当前页
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'newPage'}
                    disabled={atPageLimit}
                    data-testid="ai-target-newpage"
                    className={`dx-ai-target-opt${targetMode === 'newPage' ? ' is-selected' : ''}`}
                    onClick={() => onTargetModeChange('newPage')}
                  >
                    新建子页
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'newPage'}
                    disabled={atPageLimit}
                    data-testid="ai-target-newpage"
                    className={`dx-ai-target-opt${targetMode === 'newPage' ? ' is-selected' : ''}`}
                    onClick={() => onTargetModeChange('newPage')}
                  >
                    新建子页（推荐）
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={targetMode === 'replace'}
                    data-testid="ai-target-replace"
                    className={`dx-ai-target-opt${targetMode === 'replace' ? ' is-selected' : ''}`}
                    onClick={() => onTargetModeChange('replace')}
                  >
                    覆盖当前页
                  </button>
                </>
              )}
            </div>
            {atPageLimit && (
              <span className="dx-ai-page-limit-hint" data-testid="ai-page-limit-hint">
                工程已达 20 页上限，无法新建子页，请选择覆盖当前页或先删除旧页
              </span>
            )}
          </div>

          <div className="dx-ai-drawing-actions">
            {!hasBothArtifacts && (
              <Button
                type="primary"
                data-testid="ai-apply-drawing-btn"
                className="dx-ai-primary-btn"
                onClick={onApplyDrawingOnly}
              >
                应用到画布
              </Button>
            )}
            {hasBothArtifacts && (
              <Tooltip title="仅将电路图应用到目标页（推荐使用下方「全部应用」同步把新图元入库）">
                <Button
                  data-testid="ai-apply-drawing-btn"
                  onClick={onApplyDrawingOnly}
                >
                  仅应用到画布
                </Button>
              </Tooltip>
            )}
            <Button
              data-testid="ai-open-in-dsl-btn"
              onClick={onSwitchToDslCodeTab}
            >
              改代码
            </Button>
          </div>
        </div>
      )}

      {hasBothArtifacts && (
        <Button
          type="primary"
          block
          data-testid="ai-apply-all-btn"
          className="dx-ai-primary-btn dx-ai-apply-all"
          onClick={onApplyAll}
        >
          全部应用（存入图元库并生成电路图）
        </Button>
      )}
    </section>
  )
}
