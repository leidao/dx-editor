import { App as AntApp } from 'antd'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import type { Commit } from '#core/doc/types'
import { serializeDrawingToDsl } from '#core/dsl/index'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import {
  findDuplicateSymbolByName,
  listCustomSymbols,
  subscribeCustomSymbols
} from '@/dxEditor/customSymbol/store'
import {
  collectMergedCustomSymbols,
  type DslTargetMode
} from '@/dxEditor/dsl/commitDrawing'
import { EditorEvent } from '@/dxEditor/event'
import { MAX_PAGES } from '@/monitor/model'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/shared/themeStore'
import {
  loadAiSettings,
  setActiveAiProvider,
  subscribeAiSettings,
  validateAiBaseUrl,
  type AiChatResult,
  type AiProviderId
} from './aiClient'
import {
  buildCopyablePrompt,
  extractAiBlocks,
  stageAiArtifacts,
  type DirectAiStatusPhase,
  type StageAiArtifactsResult
} from './aiProtocol'
import {
  applyStagedDrawingToCanvas,
  executeDirectAiGeneration,
  persistStagedCustomSymbol
} from './AiAssistantDrawerActions'
import {
  EDIT_OP_KEYWORDS_RE,
  hasAnyConfiguredDirectProvider,
  isProviderReady,
  type AiAssistantDrawerProps,
  type AiAssistantMode,
  type AiEditScopeMode,
  type SmartDrawerTab
} from './AiAssistantDrawerTypes'
import {
  buildLocalEditCopyablePrompt,
  commitLocalEditOpsToEditor,
  stageLocalEditOps,
  type StagedLocalEditState
} from './localEditProtocol'
import {
  canCopyImageToClipboard,
  captureEditorViewportSetOfMark,
  copySetOfMarkImageToClipboard,
  downloadSetOfMarkImage,
  type SetOfMarkCaptureSnapshot
} from './setOfMarkCapture'

export type UndoToastSnapshot = {
  count: number
  token: number
  expectedPageId: string
  expectedHistoryCurrent: number
  expectedTopCommit: Commit | null
}

export function useAiAssistantDrawerController({
  editor,
  open,
  revision,
  openRequest
}: Pick<AiAssistantDrawerProps, 'editor' | 'open' | 'revision' | 'openRequest'>) {
  const { message, modal } = AntApp.useApp()
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)

  const [activeTab, setActiveTab] = useState<SmartDrawerTab>(() => openRequest?.tab ?? 'ai')
  const [injectedDsl, setInjectedDsl] = useState<{ seq: number; text: string } | null>(() =>
    openRequest?.dslSource ? { seq: openRequest.seq, text: openRequest.dslSource } : null
  )
  const lastOpenSeqRef = useRef<number>(openRequest?.seq ?? 0)

  useEffect(() => {
    if (openRequest && openRequest.seq !== lastOpenSeqRef.current) {
      lastOpenSeqRef.current = openRequest.seq
      setActiveTab(openRequest.tab)
      if (openRequest.dslSource !== undefined) {
        setInjectedDsl({ seq: openRequest.seq, text: openRequest.dslSource })
      }
    }
  }, [openRequest])

  const [settingsTick, setSettingsTick] = useState(0)
  const [libraryTick, setLibraryTick] = useState(0)
  const [selectionTick, setSelectionTick] = useState(0)
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 768
  )

  useEffect(() => {
    const unsubAi = subscribeAiSettings(() => setSettingsTick(t => t + 1))
    const unsubSym = subscribeCustomSymbols(() => setLibraryTick(t => t + 1))
    const onResize = () => setIsMobileViewport(window.innerWidth < 768)
    const onSelChange = () => setSelectionTick(t => t + 1)
    window.addEventListener('resize', onResize)
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, onSelChange)
    return () => {
      unsubAi()
      unsubSym()
      window.removeEventListener('resize', onResize)
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, onSelChange)
    }
  }, [editor])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const aiSettings = useMemo(() => loadAiSettings(), [settingsTick])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const personalSymbols = useMemo(() => listCustomSymbols(), [libraryTick])
  const mergedCustomSymbols = useMemo(
    () => collectMergedCustomSymbols(editor, personalSymbols),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, personalSymbols, revision]
  )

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

  const [scopeMode, setScopeMode] = useState<AiEditScopeMode>(() =>
    isCurrentPageEmpty ? 'full' : 'patch'
  )
  const prevPageStateRef = useRef<{ pageId: string; empty: boolean }>({
    pageId: activePageId,
    empty: isCurrentPageEmpty
  })

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rawSelectedNodes = useMemo(() => [...editor.selector.list], [editor, selectionTick, revision])
  const rawSelectionKey = rawSelectedNodes.map(n => n.uuid).join(',')
  const [dismissedSelectionKey, setDismissedSelectionKey] = useState<string | null>(null)
  const activeFocusedNodes = useMemo(
    () =>
      rawSelectedNodes.length > 0 && dismissedSelectionKey !== rawSelectionKey
        ? rawSelectedNodes
        : [],
    [rawSelectedNodes, dismissedSelectionKey, rawSelectionKey]
  )
  const focusedUuids = useMemo(() => activeFocusedNodes.map(n => n.uuid), [activeFocusedNodes])
  const focusChipLabel = useMemo(() => {
    if (activeFocusedNodes.length === 0) return ''
    if (activeFocusedNodes.length === 1) {
      const first = activeFocusedNodes[0]
      return first.name?.trim() || first.tag || first.uuid
    }
    return `${activeFocusedNodes.length} 个图元`
  }, [activeFocusedNodes])

  const [mode, setMode] = useState<AiAssistantMode>(() =>
    hasAnyConfiguredDirectProvider() ? 'direct' : 'nokey'
  )
  const [configExpanded, setConfigExpanded] = useState<boolean>(
    () => !isProviderReady(loadAiSettings().activeProviderId)
  )

  const [userAsk, setUserAsk] = useState('')
  const [attachCanvas, setAttachCanvas] = useState<boolean>(() => !isCurrentPageEmpty)
  const [somEnabled, setSomEnabled] = useState(false)
  const [somIncludeAllLabels, setSomIncludeAllLabels] = useState(false)
  const [somSnapshot, setSomSnapshot] = useState<SetOfMarkCaptureSnapshot | null>(null)
  const [somLoading, setSomLoading] = useState(false)
  const somCaptureSeqRef = useRef(0)
  const canCopyImg = useMemo(() => canCopyImageToClipboard(), [])
  const [copiedSuccess, setCopiedSuccess] = useState(false)
  const [fallbackPromptText, setFallbackPromptText] = useState<string | null>(null)
  const [pastedReply, setPastedReply] = useState('')

  const [runningPhase, setRunningPhase] = useState<DirectAiStatusPhase | null>(null)
  const [directClientError, setDirectClientError] = useState<
    Extract<AiChatResult, { ok: false }> | null
  >(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const [stageResult, setStageResult] = useState<StageAiArtifactsResult | null>(null)
  const [stagedLocalEdit, setStagedLocalEdit] = useState<StagedLocalEditState | null>(null)
  const [autoRepairedBadge, setAutoRepairedBadge] = useState(false)
  const resultSectionRef = useRef<HTMLElement | null>(null)
  const [savedSymbolIdMap, setSavedSymbolIdMap] = useState<Record<string, string>>({})
  const [conflictStrategyBySymId, setConflictStrategyBySymId] = useState<
    Record<string, 'overwrite' | 'keepBoth'>
  >({})
  const [targetMode, setTargetMode] = useState<DslTargetMode>(() =>
    isCurrentPageEmpty ? 'current' : atPageLimit ? 'replace' : 'newPage'
  )
  const [fallbackRepairText, setFallbackRepairText] = useState<string | null>(null)

  const [undoToast, setUndoToast] = useState<UndoToastSnapshot | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const undoTokenSeqRef = useRef(0)
  const injectedDslSeqRef = useRef(0)
  const lastRevisionRef = useRef(revision)

  const isUndoToastStillTop = useCallback(
    (toast: Pick<UndoToastSnapshot, 'expectedPageId' | 'expectedHistoryCurrent' | 'expectedTopCommit'> | null): boolean => {
      if (!toast || !toast.expectedTopCommit) return false
      const curPageId = editor.getActivePageId()
      const curHistory = editor.history.current
      const curTopCommit = editor.getDocStoreIfInitialized?.()?.getHistory().undoStack.at(-1) ?? null
      return (
        curPageId === toast.expectedPageId &&
        curHistory === toast.expectedHistoryCurrent &&
        curTopCommit === toast.expectedTopCommit
      )
    },
    [editor]
  )

  const showUndoToast = useCallback(
    (count: number) => {
      if (count <= 0) return
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      const token = ++undoTokenSeqRef.current
      setUndoToast({
        count,
        token,
        expectedPageId: editor.getActivePageId(),
        expectedHistoryCurrent: editor.history.current,
        expectedTopCommit: editor.getDocStoreIfInitialized?.()?.getHistory().undoStack.at(-1) ?? null
      })
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast(prev => (prev?.token === token ? null : prev))
        undoTimerRef.current = null
      }, 3400)
    },
    [editor]
  )

  useEffect(() => {
    const checkToastOnMutation = () => setUndoToast(prev => (prev && isUndoToastStillTop(prev) ? prev : null))
    const onAiPreviewClear = () => {
      setStagedLocalEdit(null)
      setFallbackRepairText(null)
    }
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, checkToastOnMutation)
    editor.addEventListener(EditorEvent.PAGE_CHANGE, checkToastOnMutation)
    editor.addEventListener(EditorEvent.AI_PREVIEW_CLEAR, onAiPreviewClear)
    return () => {
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, checkToastOnMutation)
      editor.removeEventListener(EditorEvent.PAGE_CHANGE, checkToastOnMutation)
      editor.removeEventListener(EditorEvent.AI_PREVIEW_CLEAR, onAiPreviewClear)
    }
  }, [editor, isUndoToastStillTop])

  useEffect(() => {
    if (!stagedLocalEdit) return
    const onEscWhenStaged = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || editor.selector.editing) return
      const blockingOverlay = document.querySelector(
        '.ant-modal-wrap [role="dialog"], .ant-dropdown:not(.ant-dropdown-hidden), .ant-popover:not(.ant-popover-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)'
      )
      if (blockingOverlay && blockingOverlay.getClientRects().length > 0) return
      editor.clearAiPreviewOverlay(true)
    }
    window.addEventListener('keydown', onEscWhenStaged)
    return () => window.removeEventListener('keydown', onEscWhenStaged)
  }, [stagedLocalEdit, editor])

  useEffect(() => {
    if (lastRevisionRef.current !== revision) {
      lastRevisionRef.current = revision
      setStagedLocalEdit(null)
      setFallbackRepairText(null)
      editor.setAiPreviewOverlay(null)
      setUndoToast(prev => (prev && isUndoToastStillTop(prev) ? prev : null))
    }
  }, [revision, editor, isUndoToastStillTop])

  useEffect(() => {
    const prev = prevPageStateRef.current
    if (prev.pageId !== activePageId || prev.empty !== isCurrentPageEmpty) {
      prevPageStateRef.current = { pageId: activePageId, empty: isCurrentPageEmpty }
      setScopeMode(isCurrentPageEmpty ? 'full' : 'patch')
      setAttachCanvas(!isCurrentPageEmpty)
      if (isCurrentPageEmpty) {
        setSomEnabled(false)
        setSomSnapshot(null)
      }
      if (prev.pageId !== activePageId || isCurrentPageEmpty) {
        setStagedLocalEdit(null)
        editor.setAiPreviewOverlay(null)
      }
    }
  }, [activePageId, isCurrentPageEmpty, editor])

  const refreshSetOfMarkSnapshot = useCallback(
    async (allLabels = somIncludeAllLabels): Promise<SetOfMarkCaptureSnapshot | null> => {
      if (isCurrentPageEmpty) return null
      const seq = ++somCaptureSeqRef.current
      setSomLoading(true)
      try {
        const snap = await captureEditorViewportSetOfMark(editor, {
          includeAllLabels: allLabels,
          darkTheme: theme === 'dark'
        })
        if (somCaptureSeqRef.current === seq) {
          setSomSnapshot(snap)
          setSomLoading(false)
        }
        return snap
      } catch {
        if (somCaptureSeqRef.current === seq) setSomLoading(false)
        return null
      }
    },
    [somIncludeAllLabels, isCurrentPageEmpty, editor, theme]
  )

  useEffect(() => {
    if (!open || activeTab !== 'ai' || !somEnabled || isCurrentPageEmpty) return
    void refreshSetOfMarkSnapshot(somIncludeAllLabels)
  }, [open, activeTab, somEnabled, somIncludeAllLabels, isCurrentPageEmpty, revision, activePageId, theme, refreshSetOfMarkSnapshot])

  useEffect(() => {
    const activeTool = editor.tool?.getActiveToolName?.()
    const inSelectTool = !activeTool || activeTool === 'operationGraph'
    if (open && activeTab === 'ai' && scopeMode === 'patch' && stagedLocalEdit?.ok && inSelectTool) {
      editor.setAiPreviewOverlay(stagedLocalEdit.overlayBoxes)
    } else {
      editor.setAiPreviewOverlay(null)
    }
  }, [open, activeTab, scopeMode, stagedLocalEdit, editor])

  useEffect(() => {
    setTargetMode(prev => {
      if (isCurrentPageEmpty) return prev === 'newPage' && !atPageLimit ? 'newPage' : 'current'
      if (atPageLimit) return 'replace'
      return prev === 'replace' ? 'replace' : 'newPage'
    })
  }, [isCurrentPageEmpty, atPageLimit])

  useEffect(() => {
    const abortRef = abortControllerRef
    const timerRef = undoTimerRef
    return () => {
      abortRef.current?.abort()
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      editor.setAiPreviewOverlay(null)
    }
  }, [editor])

  const effectiveScope: AiEditScopeMode = isCurrentPageEmpty ? 'full' : scopeMode

  const demoPrompts = useMemo(
    () =>
      effectiveScope === 'patch'
        ? somEnabled
          ? [
              '结合编号截图，把存在遮挡重叠的文字标签用 moveLabel 移到清晰位置',
              '在 10kV Ⅰ段母线旁新增一路馈线开关与负荷并连线',
              '把江北线进线断路器切换为分闸状态'
            ]
          : [
              '在 10kV Ⅰ段母线旁新增一路馈线开关与负荷并连线',
              '把江北线进线断路器切换为分闸状态',
              '给当前画布追加两路 10kV 充电桩馈线'
            ]
        : [
            '画 10kV 双母线配电室，含母联开关和两路馈线',
            '造一个双电源切换开关图元（上2下1口）',
            isCurrentPageEmpty ? '画光伏储能并网站' : '给当前画布追加两路 10kV 充电桩馈线'
          ],
    [effectiveScope, somEnabled, isCurrentPageEmpty]
  )

  const activePageName = activeSummary?.name || editor.project.name || '组态接线图'

  const extractCurrentCanvasContextDsl = useCallback((): string | undefined => {
    if (!attachCanvas || isCurrentPageEmpty) return undefined
    const snap = editor.getActivePageSnapshot()
    if (!snap.children || snap.children.length === 0) return undefined
    const res = serializeDrawingToDsl(snap.children, editor.project, {
      pageName: activePageName,
      customSymbols: mergedCustomSymbols
    })
    return res.nodeCount > 0 || res.edgeCount > 0 ? res.dsl : undefined
  }, [attachCanvas, isCurrentPageEmpty, editor, activePageName, mergedCustomSymbols])

  const copyTextWithFallback = useCallback(
    async (text: string, onFallback: (val: string) => void, successToast: string): Promise<boolean> => {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          onFallback('')
          message.success(successToast)
          return true
        }
      } catch {
        // 无剪贴板权限自动展开兜底框
      }
      onFallback(text)
      message.info('当前环境限制自动写入剪贴板，已在下方展开提示词供全选复制')
      return false
    },
    [message]
  )

  const ensureActiveSomSnapshot = useCallback(async (): Promise<SetOfMarkCaptureSnapshot | null> => {
    if (!somEnabled || isCurrentPageEmpty) return null
    if (somSnapshot && somSnapshot.includeAllLabels === somIncludeAllLabels) return somSnapshot
    return await refreshSetOfMarkSnapshot(somIncludeAllLabels)
  }, [somEnabled, isCurrentPageEmpty, somSnapshot, somIncludeAllLabels, refreshSetOfMarkSnapshot])

  const handleSaveSomImage = useCallback(async () => {
    const snap = await ensureActiveSomSnapshot()
    if (!snap) return
    message.success(`已保存编号截图「${downloadSetOfMarkImage(snap.blob, activePageName)}」`)
  }, [ensureActiveSomSnapshot, activePageName, message])

  const handleCopySomImage = useCallback(async () => {
    const snap = await ensureActiveSomSnapshot()
    if (!snap) return
    if (await copySetOfMarkImageToClipboard(snap.blob)) {
      message.success('已复制编号截图到剪贴板，可直接粘贴给多模态 AI')
    } else {
      downloadSetOfMarkImage(snap.blob, activePageName)
      message.info('当前浏览器限制图片直接写入剪贴板，已自动为你下载编号截图 PNG')
    }
  }, [ensureActiveSomSnapshot, activePageName, message])

  const handleCopyPromptForExternalAi = useCallback(
    async (alsoSaveSomImage = false) => {
      const activeSom = await ensureActiveSomSnapshot()
      const prompt =
        effectiveScope === 'patch'
          ? buildLocalEditCopyablePrompt(userAsk, {
              editor,
              customSymbols: mergedCustomSymbols,
              selectedUuids: focusedUuids.length > 0 ? focusedUuids : undefined,
              setOfMarkPlan: activeSom?.plan ?? null
            })
          : buildCopyablePrompt(userAsk, {
              customSymbols: mergedCustomSymbols,
              currentCanvasDsl: extractCurrentCanvasContextDsl(),
              pageName: activePageName,
              setOfMarkMappingText: activeSom?.plan.promptMappingText
            })
      if (alsoSaveSomImage && activeSom) downloadSetOfMarkImage(activeSom.blob, activePageName)
      const toastText =
        alsoSaveSomImage && activeSom
          ? '已复制含编号映射的提示词并保存编号截图 PNG'
          : '已复制完整提示词，可直接粘贴给豆包 / DeepSeek / Kimi'
      if (await copyTextWithFallback(prompt, val => setFallbackPromptText(val || null), toastText)) {
        setCopiedSuccess(true)
        window.setTimeout(() => setCopiedSuccess(false), 2400)
      }
    },
    [ensureActiveSomSnapshot, effectiveScope, userAsk, editor, mergedCustomSymbols, focusedUuids, extractCurrentCanvasContextDsl, activePageName, copyTextWithFallback]
  )

  const applyNewStageResult = useCallback(
    (res: StageAiArtifactsResult, autoRepaired = false) => {
      setStagedLocalEdit(null)
      setStageResult(res)
      setAutoRepairedBadge(autoRepaired)
      setSavedSymbolIdMap({})
      setFallbackRepairText(null)
      const nextStrategies: Record<string, 'overwrite' | 'keepBoth'> = {}
      const currentLib = listCustomSymbols()
      for (const sym of res.stagedSymbols) {
        if (findDuplicateSymbolByName(currentLib, sym.name)) nextStrategies[sym.id] = 'keepBoth'
      }
      setConflictStrategyBySymId(nextStrategies)
      setTargetMode(isCurrentPageEmpty ? 'current' : atPageLimit ? 'replace' : 'newPage')
      window.requestAnimationFrame(() => resultSectionRef.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' }))
    },
    [isCurrentPageEmpty, atPageLimit]
  )

  const applyNewLocalEditStage = useCallback((staged: StagedLocalEditState) => {
    setStageResult(null)
    setStagedLocalEdit(staged)
    setFallbackRepairText(null)
    window.requestAnimationFrame(() => resultSectionRef.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' }))
  }, [])

  const runStagingOnPastedText = useCallback(
    (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed) {
        message.warning('请先粘贴 AI 回复内容')
        return
      }
      setDirectClientError(null)
      const hasOpsSignal = EDIT_OP_KEYWORDS_RE.test(trimmed) || /"ops"\s*:\s*\[/.test(trimmed)
      const extracted = extractAiBlocks(trimmed)
      const hasDslOrSymSignal = Boolean(extracted.dslBlock || extracted.symbolBlocks.length > 0)

      if (!isCurrentPageEmpty && (hasOpsSignal || (effectiveScope === 'patch' && !hasDslOrSymSignal))) {
        if (effectiveScope !== 'patch') setScopeMode('patch')
        applyNewLocalEditStage(stageLocalEditOps(editor, trimmed, mergedCustomSymbols))
        return
      }
      if (hasDslOrSymSignal && effectiveScope === 'patch') setScopeMode('full')
      applyNewStageResult(stageAiArtifacts(trimmed, editor.project, mergedCustomSymbols, { requireDsl: false }), false)
    },
    [isCurrentPageEmpty, effectiveScope, editor, mergedCustomSymbols, applyNewLocalEditStage, applyNewStageResult, message]
  )

  const activeProviderId = aiSettings.activeProviderId
  const activeSlot = aiSettings.slots[activeProviderId]
  const baseUrlValidation = useMemo(
    () =>
      activeSlot.baseUrl.trim()
        ? validateAiBaseUrl(activeSlot.baseUrl)
        : { ok: false as const, code: 'EMPTY_URL' as const, message: '请填写接口 BaseURL' },
    [activeSlot.baseUrl]
  )

  const handleRunDirectGeneration = (repairFrom?: StagedLocalEditState) =>
    executeDirectAiGeneration({
      editor, userAsk, effectiveScope, somEnabled, mergedCustomSymbols, focusedUuids,
      activePageName, activeProviderId, activeSlot, repairFrom, abortControllerRef,
      ensureActiveSomSnapshot, extractCurrentCanvasContextDsl,
      onWarn: msg => message.warning(msg),
      setDirectClientError, setStageResult, setStagedLocalEdit, setAutoRepairedBadge,
      setRunningPhase, setConfigExpanded, applyNewLocalEditStage, applyNewStageResult
    })

  const handleCancelLocalEdit = useCallback(() => {
    setStagedLocalEdit(null)
    setFallbackRepairText(null)
    editor.setAiPreviewOverlay(null)
  }, [editor])

  const commitStagedOps = (ops: StagedLocalEditState['ops']) => {
    const res = commitLocalEditOpsToEditor(editor, ops, mergedCustomSymbols)
    if (!res.ok) {
      message.error(res.message)
      return
    }
    setStagedLocalEdit(null)
    if (!res.committed || res.appliedCount <= 0) {
      message.info('未产生实际改动')
      return
    }
    showUndoToast(res.appliedCount)
  }

  const saveSingleStagedSymbol = (sym: CustomSymbolDef, silentToast = false) =>
    persistStagedCustomSymbol({
      sym, savedSymbolIdMap, conflictStrategyBySymId, setSavedSymbolIdMap, silentToast,
      onSuccess: msg => message.success(msg),
      onError: msg => message.error(msg)
    })

  const executeApplyDrawing = (extraIdMap?: ReadonlyMap<string, string>) =>
    applyStagedDrawingToCanvas({
      editor, stageResult, savedSymbolIdMap, extraIdMap, targetMode,
      onSuccess: msg => message.success(msg),
      onError: msg => message.error(msg)
    })

  const confirmIfReplacingPage = (onProceed: () => void) => {
    if (!isCurrentPageEmpty && targetMode === 'replace') {
      modal.confirm({
        title: '确认覆盖当前页？',
        content: `当前页已有 ${activeObjectCount} 个图形，覆盖后将替换为 AI 生成的新拓扑图（支持按 1 次 Ctrl/⌘+Z 完整恢复原页面）。`,
        okText: '确认覆盖',
        cancelText: '取消',
        centered: true,
        onOk: onProceed
      })
      return
    }
    onProceed()
  }

  const selectProvider = (providerId: AiProviderId) => {
    setActiveAiProvider(providerId)
    setDirectClientError(null)
    if (!isProviderReady(providerId)) setConfigExpanded(true)
  }

  return {
    message, theme, activeTab, setActiveTab, injectedDsl, setInjectedDsl, injectedDslSeqRef,
    isMobileViewport, aiSettings, activeProviderId, activeSlot, baseUrlValidation,
    personalSymbols, mergedCustomSymbols, isCurrentPageEmpty, atPageLimit,
    effectiveScope, setScopeMode, activeFocusedNodes, focusChipLabel, rawSelectionKey, setDismissedSelectionKey,
    mode, setMode, configExpanded, setConfigExpanded, selectProvider,
    userAsk, setUserAsk, attachCanvas, setAttachCanvas, demoPrompts,
    somEnabled, setSomEnabled, somIncludeAllLabels, setSomIncludeAllLabels,
    somSnapshot, setSomSnapshot, somLoading, canCopyImg,
    refreshSetOfMarkSnapshot, handleSaveSomImage, handleCopySomImage,
    copiedSuccess, fallbackPromptText, pastedReply, setPastedReply,
    runningPhase, setRunningPhase, abortControllerRef, directClientError, setDirectClientError,
    stageResult, setStageResult, stagedLocalEdit, autoRepairedBadge, resultSectionRef,
    savedSymbolIdMap, conflictStrategyBySymId, setConflictStrategyBySymId,
    targetMode, setTargetMode, fallbackRepairText, setFallbackRepairText,
    undoToast, setUndoToast, isUndoToastStillTop,
    copyTextWithFallback, handleCopyPromptForExternalAi, runStagingOnPastedText,
    handleRunDirectGeneration, handleCancelLocalEdit, commitStagedOps,
    saveSingleStagedSymbol, executeApplyDrawing, confirmIfReplacingPage
  }
}
