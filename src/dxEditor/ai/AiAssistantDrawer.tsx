import {
  App as AntApp,
  Button,
  Checkbox,
  Input,
  Tooltip
} from 'antd'
import {
  CheckCircleOutlined,
  CloseOutlined,
  CodeOutlined,
  CopyOutlined,
  DownloadOutlined,
  EditOutlined,
  ExclamationCircleOutlined,
  LoadingOutlined,
  PlusOutlined,
  RollbackOutlined,
  SendOutlined,
  SettingOutlined,
  StopOutlined
} from '@ant-design/icons'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import type { Commit } from '#core/doc/types'
import type { IObject } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import {
  findDuplicateSymbolByName,
  listCustomSymbols,
  subscribeCustomSymbols,
  upsertCustomSymbol,
  type SymbolConflictStrategy
} from '@/dxEditor/customSymbol/store'
import {
  compileDslToDrawing,
  serializeDrawingToDsl
} from '#core/dsl/index'
import {
  collectMergedCustomSymbols,
  commitCompiledDrawingToEditor,
  type DslTargetMode
} from '@/dxEditor/dsl/commitDrawing'
import { DslLiveSvgPreview } from '@/dxEditor/dsl/DslGeneratorModal'
import { EditorEvent } from '@/dxEditor/event'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/shared/themeStore'
import { normalizeDocument } from '@/monitor/document'
import { MAX_PAGES } from '@/monitor/model'
import {
  AI_PROVIDER_PRESETS,
  clearAllAiApiKeys,
  loadAiSettings,
  setActiveAiProvider,
  setAiSessionOnly,
  subscribeAiSettings,
  updateAiProviderSlot,
  validateAiBaseUrl,
  type AiChatResult,
  type AiProviderId
} from './aiClient'
import {
  buildCopyablePrompt,
  extractAiBlocks,
  runDirectAiGeneration,
  stageAiArtifacts,
  type DirectAiStatusPhase,
  type StageAiArtifactsResult
} from './aiProtocol'
import DslCodeTabPanel from './DslCodeTabPanel'
import LocalEditConfirmCard from './LocalEditConfirmCard'
import {
  buildLocalEditCopyablePrompt,
  commitLocalEditOpsToEditor,
  requestDirectLocalEditChat,
  stageLocalEditOps,
  type StagedLocalEditState
} from './localEditProtocol'
import SetOfMarkAttachmentBar from './SetOfMarkAttachmentBar'
import {
  canCopyImageToClipboard,
  captureEditorViewportSetOfMark,
  copySetOfMarkImageToClipboard,
  downloadSetOfMarkImage,
  type SetOfMarkCaptureSnapshot
} from './setOfMarkCapture'
import './aiAssistant.scss'

export type AiAssistantMode = 'nokey' | 'direct'
export type SmartDrawerTab = 'ai' | 'dsl'
export type AiEditScopeMode = 'patch' | 'full'

const PROVIDER_PILL_LABELS: Record<AiProviderId, string> = {
  zhipu: '智谱 GLM-4-Flash',
  siliconflow: '硅基流动 Free',
  gemini: 'Gemini Free',
  ollama: '本地 Ollama',
  custom: '自定义'
}

const EDIT_OP_KEYWORDS_RE =
  /"op"\s*:\s*"(?:addDevice|connect|disconnect|delete|rename|setState|move|moveLabel|bindPoint)"/

function hasAnyConfiguredDirectProvider(): boolean {
  const settings = loadAiSettings()
  const active = settings.activeProviderId
  if (active === 'ollama') return true
  const activeSlot = settings.slots[active]
  if (active === 'custom') {
    return Boolean(activeSlot.baseUrl.trim() && activeSlot.model.trim())
  }
  if (activeSlot.apiKey.trim()) return true
  return (
    Boolean(settings.slots.zhipu.apiKey.trim()) ||
    Boolean(settings.slots.siliconflow.apiKey.trim()) ||
    Boolean(settings.slots.gemini.apiKey.trim())
  )
}

function isProviderReady(providerId: AiProviderId): boolean {
  const settings = loadAiSettings()
  const slot = settings.slots[providerId]
  const urlValid = validateAiBaseUrl(slot.baseUrl).ok
  const hasModel = Boolean(slot.model.trim())
  if (!urlValid || !hasModel) return false
  if (providerId === 'ollama' || providerId === 'custom') return true
  return Boolean(slot.apiKey.trim())
}

function remapSymbolIdsInChildren(
  items: readonly IObject[],
  idMap: ReadonlyMap<string, string>
): IObject[] {
  if (idMap.size === 0) return [...items]
  return items.map(item => {
    const cloned: IObject = {
      ...item,
      ...(item.userData ? { userData: { ...item.userData } } : {}),
      ...(Array.isArray(item.children)
        ? { children: remapSymbolIdsInChildren(item.children, idMap) }
        : {})
    }
    const rawSymId = cloned.userData?.symbolId
    if (typeof rawSymId === 'string' && idMap.has(rawSymId)) {
      cloned.userData = {
        ...cloned.userData,
        symbolId: idMap.get(rawSymId)
      }
    }
    return cloned
  })
}

function buildResultQuantifiedSummary(result: StageAiArtifactsResult): string {
  const symCount = result.stagedSymbols.length
  const hasDrawing = Boolean(result.stagedDrawing)
  const symPart =
    symCount > 0
      ? `${symCount} 个自定义图元（${result.stagedSymbols
          .map(s => `${s.name} · ${s.ports.length} 口`)
          .join('、')}）`
      : ''
  const drawingPart = hasDrawing
    ? `1 张电路图（${result.summary.nodeCount} 设备 · ${result.summary.edgeCount} 连线）`
    : ''

  if (symPart && drawingPart) return `识别到 ${symPart} + ${drawingPart}`
  if (symPart) return `识别到 ${symPart}`
  return `识别到 ${drawingPart}`
}

export type AiAssistantDrawerProps = {
  editor: EditorView
  open: boolean
  revision: number
  openRequest?: { readonly seq: number; readonly tab: SmartDrawerTab; readonly dslSource?: string } | null
  onClose: () => void
  onOpenSymbolMaker: (stagedSymbol: CustomSymbolDef) => void
}

export default function AiAssistantDrawer({
  editor,
  open,
  revision,
  openRequest,
  onClose,
  onOpenSymbolMaker
}: AiAssistantDrawerProps) {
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

  // 安全默认模式：当前页非空默认「局部改图」，空页默认「新建整页」
  const [scopeMode, setScopeMode] = useState<AiEditScopeMode>(() =>
    isCurrentPageEmpty ? 'full' : 'patch'
  )
  const prevPageStateRef = useRef<{ pageId: string; empty: boolean }>({
    pageId: activePageId,
    empty: isCurrentPageEmpty
  })

  // 选区聚焦芯片状态（画布有新选区时自动挂出，点 × 可关闭当前选区聚焦）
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

  // 3 秒应用完成轻提示条 [撤销]（严格绑定提交时的页面、历史指针与栈顶 Commit 引用，防止误撤用户后续新编辑）
  const [undoToast, setUndoToast] = useState<{
    count: number
    token: number
    expectedPageId: string
    expectedHistoryCurrent: number
    expectedTopCommit: Commit | null
  } | null>(null)
  const undoTimerRef = useRef<number | null>(null)
  const undoTokenSeqRef = useRef(0)
  const injectedDslSeqRef = useRef(0)
  const lastRevisionRef = useRef(revision)

  const isUndoToastStillTop = useCallback(
    (
      toast: {
        expectedPageId: string
        expectedHistoryCurrent: number
        expectedTopCommit: Commit | null
      } | null
    ): boolean => {
      if (!toast || !toast.expectedTopCommit) return false
      const curPageId = editor.getActivePageId()
      const curHistory = editor.history.current
      const curTopCommit =
        editor.getDocStoreIfInitialized?.()?.getHistory().undoStack.at(-1) ?? null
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
      const expectedPageId = editor.getActivePageId()
      const expectedHistoryCurrent = editor.history.current
      const expectedTopCommit =
        editor.getDocStoreIfInitialized?.()?.getHistory().undoStack.at(-1) ?? null
      setUndoToast({
        count,
        token,
        expectedPageId,
        expectedHistoryCurrent,
        expectedTopCommit
      })
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast(prev => (prev?.token === token ? null : prev))
        undoTimerRef.current = null
      }, 3400)
    },
    [editor]
  )

  // 监听历史变化、切页与 AI 预览清理事件：用户产生新编辑/手动撤销/切页时立即收起旧 [撤销] 提示条；Escape/切工具时同步清空预演卡片
  useEffect(() => {
    const checkToastOnMutation = () => {
      setUndoToast(prev => (prev && isUndoToastStillTop(prev) ? prev : null))
    }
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

  // 当焦点仍在抽屉内文本域时按 Escape，同样立即取消局部改图预演与画布虚线框
  useEffect(() => {
    if (!stagedLocalEdit) return
    const onEscWhenStaged = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || editor.selector.editing) {
        return
      }
      const blockingOverlay = document.querySelector(
        '.ant-modal-wrap [role="dialog"], .ant-dropdown:not(.ant-dropdown-hidden), .ant-popover:not(.ant-popover-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)'
      )
      if (blockingOverlay && blockingOverlay.getClientRects().length > 0) return
      editor.clearAiPreviewOverlay(true)
    }
    window.addEventListener('keydown', onEscWhenStaged)
    return () => window.removeEventListener('keydown', onEscWhenStaged)
  }, [stagedLocalEdit, editor])

  // 画布内容发生任何新变更（revision 推进）时，自动失效旧 stagedLocalEdit 并校核 [撤销] 提示条版本
  useEffect(() => {
    if (lastRevisionRef.current !== revision) {
      lastRevisionRef.current = revision
      setStagedLocalEdit(null)
      setFallbackRepairText(null)
      editor.setAiPreviewOverlay(null)
      setUndoToast(prev => (prev && isUndoToastStillTop(prev) ? prev : null))
    }
  }, [revision, editor, isUndoToastStillTop])

  // 页面切换或空/非空翻转时，自动同步安全默认模式并清除旧页局部预演框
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
        if (somCaptureSeqRef.current === seq) {
          setSomLoading(false)
        }
        return null
      }
    },
    [somIncludeAllLabels, isCurrentPageEmpty, editor, theme]
  )

  useEffect(() => {
    if (!open || activeTab !== 'ai' || !somEnabled || isCurrentPageEmpty) return
    void refreshSetOfMarkSnapshot(somIncludeAllLabels)
  }, [open, activeTab, somEnabled, somIncludeAllLabels, isCurrentPageEmpty, revision, activePageId, theme, refreshSetOfMarkSnapshot])

  // 严密同步主画布 sky 虚线高亮：抽屉关闭、切到文本代码页、切离选择工具、取消或无有效局部预演时立即清除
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
    return () => {
      abortControllerRef.current?.abort()
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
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
    async (
      text: string,
      onFallback: (val: string) => void,
      successToast: string
    ): Promise<boolean> => {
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
    if (somSnapshot && somSnapshot.includeAllLabels === somIncludeAllLabels) {
      return somSnapshot
    }
    return await refreshSetOfMarkSnapshot(somIncludeAllLabels)
  }, [somEnabled, isCurrentPageEmpty, somSnapshot, somIncludeAllLabels, refreshSetOfMarkSnapshot])

  const handleSaveSomImage = useCallback(async () => {
    const snap = await ensureActiveSomSnapshot()
    if (!snap) return
    const savedName = downloadSetOfMarkImage(snap.blob, activePageName)
    message.success(`已保存编号截图「${savedName}」`)
  }, [ensureActiveSomSnapshot, activePageName, message])

  const handleCopySomImage = useCallback(async () => {
    const snap = await ensureActiveSomSnapshot()
    if (!snap) return
    const ok = await copySetOfMarkImageToClipboard(snap.blob)
    if (ok) {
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
      if (alsoSaveSomImage && activeSom) {
        downloadSetOfMarkImage(activeSom.blob, activePageName)
      }
      const toastText =
        alsoSaveSomImage && activeSom
          ? '已复制含编号映射的提示词并保存编号截图 PNG'
          : '已复制完整提示词，可直接粘贴给豆包 / DeepSeek / Kimi'
      const ok = await copyTextWithFallback(
        prompt,
        val => setFallbackPromptText(val || null),
        toastText
      )
      if (ok) {
        setCopiedSuccess(true)
        window.setTimeout(() => setCopiedSuccess(false), 2400)
      }
    },
    [
      ensureActiveSomSnapshot,
      effectiveScope,
      userAsk,
      editor,
      mergedCustomSymbols,
      focusedUuids,
      extractCurrentCanvasContextDsl,
      activePageName,
      copyTextWithFallback
    ]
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
        if (findDuplicateSymbolByName(currentLib, sym.name)) {
          nextStrategies[sym.id] = 'keepBoth'
        }
      }
      setConflictStrategyBySymId(nextStrategies)
      setTargetMode(isCurrentPageEmpty ? 'current' : atPageLimit ? 'replace' : 'newPage')
      window.requestAnimationFrame(() => {
        resultSectionRef.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' })
      })
    },
    [isCurrentPageEmpty, atPageLimit]
  )

  const applyNewLocalEditStage = useCallback((staged: StagedLocalEditState) => {
    setStageResult(null)
    setStagedLocalEdit(staged)
    setFallbackRepairText(null)
    window.requestAnimationFrame(() => {
      resultSectionRef.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' })
    })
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
        const stagedPatch = stageLocalEditOps(editor, trimmed, mergedCustomSymbols)
        applyNewLocalEditStage(stagedPatch)
        return
      }

      if (hasDslOrSymSignal && effectiveScope === 'patch') {
        setScopeMode('full')
      }
      const staged = stageAiArtifacts(trimmed, editor.project, mergedCustomSymbols, {
        requireDsl: false
      })
      applyNewStageResult(staged, false)
    },
    [
      isCurrentPageEmpty,
      effectiveScope,
      editor,
      mergedCustomSymbols,
      applyNewLocalEditStage,
      applyNewStageResult,
      message
    ]
  )

  const handleSelectProvider = (providerId: AiProviderId) => {
    setActiveAiProvider(providerId)
    setDirectClientError(null)
    if (!isProviderReady(providerId)) setConfigExpanded(true)
  }

  const activeProviderId = aiSettings.activeProviderId
  const activeSlot = aiSettings.slots[activeProviderId]
  const baseUrlValidation = useMemo(
    () =>
      activeSlot.baseUrl.trim()
        ? validateAiBaseUrl(activeSlot.baseUrl)
        : { ok: false as const, code: 'EMPTY_URL' as const, message: '请填写接口 BaseURL' },
    [activeSlot.baseUrl]
  )

  const handleRunDirectGeneration = async (repairFrom?: StagedLocalEditState) => {
    const cleanAsk =
      userAsk.trim() ||
      (repairFrom
        ? '请修正上一轮局部改图操作'
        : somEnabled && effectiveScope === 'patch'
          ? '请结合视口编号截图，将重叠遮挡的文字标签用 moveLabel 调整到清晰无遮挡方位'
          : '')
    if (!cleanAsk) {
      message.warning('请先输入或点选一条组态设计需求')
      return
    }

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    setDirectClientError(null)
    setStageResult(null)
    if (!repairFrom) setStagedLocalEdit(null)
    setAutoRepairedBadge(false)
    setRunningPhase(repairFrom ? 'repairing' : 'generating')

    const activeSom = await ensureActiveSomSnapshot()
    if (controller.signal.aborted) {
      setRunningPhase(null)
      return
    }

    if (effectiveScope === 'patch') {
      try {
        const chatRes = await requestDirectLocalEditChat({
          editor,
          userAsk: cleanAsk,
          customSymbols: mergedCustomSymbols,
          selectedUuids: focusedUuids.length > 0 ? focusedUuids : undefined,
          setOfMark: activeSom ? { plan: activeSom.plan, dataUrl: activeSom.dataUrl } : null,
          repairContext: repairFrom
            ? { previousText: repairFrom.rawText, issues: repairFrom.preview.issues }
            : undefined,
          signal: controller.signal,
          clientConfig: {
            providerId: activeProviderId,
            baseUrl: activeSlot.baseUrl,
            model: activeSlot.model,
            apiKey: activeSlot.apiKey
          }
        })
        if (controller.signal.aborted) {
          setRunningPhase(null)
          return
        }
        setRunningPhase(null)
        if (!chatRes.ok) {
          if (chatRes.code === 'ABORTED') return
          setDirectClientError(chatRes)
          return
        }
        const stagedPatch = stageLocalEditOps(editor, chatRes.content, mergedCustomSymbols)
        applyNewLocalEditStage(stagedPatch)
        if (stagedPatch.ok && isProviderReady(activeProviderId)) {
          setConfigExpanded(false)
        }
      } catch (err) {
        if (controller.signal.aborted) return
        setRunningPhase(null)
        setDirectClientError({
          ok: false,
          code: 'NETWORK_OR_CORS',
          message: err instanceof Error ? err.message : '请求异常中断，请改用免 Key 模式',
          canFallbackToCopyPrompt: true
        })
      }
      return
    }

    const currentCanvasDsl = extractCurrentCanvasContextDsl()
    const asksOnlySymbol =
      /图元/.test(cleanAsk) && !/配电|母线|馈线|并网|电路|单线图|接线图|画/.test(cleanAsk)

    try {
      const genResult = await runDirectAiGeneration({
        userAsk: cleanAsk,
        project: editor.project,
        existingLibrarySymbols: mergedCustomSymbols,
        currentCanvasDsl,
        pageName: activePageName,
        setOfMarkMappingText: activeSom?.plan.promptMappingText,
        visionImageDataUrl: activeSom?.dataUrl,
        requireDsl: !asksOnlySymbol,
        signal: controller.signal,
        onStatusChange: phase => setRunningPhase(phase),
        clientConfig: {
          providerId: activeProviderId,
          baseUrl: activeSlot.baseUrl,
          model: activeSlot.model,
          apiKey: activeSlot.apiKey
        }
      })

      if (controller.signal.aborted) {
        setRunningPhase(null)
        return
      }
      setRunningPhase(null)

      if (genResult.clientError) {
        if (genResult.clientError.code === 'ABORTED') return
        setDirectClientError(genResult.clientError)
        return
      }

      if (genResult.stageResult) {
        applyNewStageResult(genResult.stageResult, genResult.autoRepaired)
        if (genResult.ok && isProviderReady(activeProviderId)) {
          setConfigExpanded(false)
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return
      setRunningPhase(null)
      setDirectClientError({
        ok: false,
        code: 'NETWORK_OR_CORS',
        message: err instanceof Error ? err.message : '请求异常中断，请改用免 Key 模式',
        canFallbackToCopyPrompt: true
      })
    }
  }

  const handleStopDirect = () => {
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
    setRunningPhase(null)
  }

  const handleRescueToNoKey = async () => {
    setMode('nokey')
    setDirectClientError(null)
    await handleCopyPromptForExternalAi()
  }

  const handleCancelLocalEdit = useCallback(() => {
    setStagedLocalEdit(null)
    setFallbackRepairText(null)
    editor.setAiPreviewOverlay(null)
  }, [editor])

  const handleConfirmApplyLocalEdit = () => {
    if (!stagedLocalEdit?.ok) return
    const res = commitLocalEditOpsToEditor(editor, stagedLocalEdit.ops, mergedCustomSymbols)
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

  const handleApplyPartialLocalEdit = () => {
    if (!stagedLocalEdit?.partialValidOps || stagedLocalEdit.partialValidOps.length === 0) return
    const res = commitLocalEditOpsToEditor(
      editor,
      stagedLocalEdit.partialValidOps,
      mergedCustomSymbols
    )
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

  const handleAutoFixLocalEdit = async () => {
    if (!stagedLocalEdit) return
    if (mode === 'direct') {
      await handleRunDirectGeneration(stagedLocalEdit)
      return
    }
    await copyTextWithFallback(
      stagedLocalEdit.repairPrompt,
      val => setFallbackRepairText(val || null),
      '已复制局部改图纠错提示词，可发回 AI 对话框修正'
    )
  }

  const saveSingleStagedSymbol = (
    sym: CustomSymbolDef,
    silentToast = false
  ): { ok: true; savedId: string; savedName: string } | { ok: false; message: string } => {
    const alreadySavedId = savedSymbolIdMap[sym.id]
    if (alreadySavedId) {
      const found = listCustomSymbols().find(s => s.id === alreadySavedId)
      if (found) return { ok: true, savedId: found.id, savedName: found.name }
    }
    const currentLib = listCustomSymbols()
    const hasDup = Boolean(findDuplicateSymbolByName(currentLib, sym.name))
    const strategy: SymbolConflictStrategy | undefined = hasDup
      ? (conflictStrategyBySymId[sym.id] ?? 'keepBoth')
      : 'overwrite'

    const res = upsertCustomSymbol(sym, { strategy })
    if (!res.ok) {
      if (!silentToast) message.error(res.message)
      return { ok: false, message: res.message }
    }
    setSavedSymbolIdMap(prev => ({ ...prev, [sym.id]: res.symbol.id }))
    if (!silentToast) {
      message.success(
        res.action === 'overwritten'
          ? `已覆盖更新「我的图元」中的「${res.symbol.name}」`
          : `已将「${res.symbol.name}」存入「我的图元」`
      )
    }
    return { ok: true, savedId: res.symbol.id, savedName: res.symbol.name }
  }

  const executeApplyDrawing = (extraIdMap?: ReadonlyMap<string, string>) => {
    if (!stageResult || !stageResult.stagedDrawing) return
    const mergedIdMap = new Map<string, string>(Object.entries(savedSymbolIdMap))
    if (extraIdMap) {
      for (const [k, v] of extraIdMap.entries()) mergedIdMap.set(k, v)
    }
    const childrenToCommit = remapSymbolIdsInChildren(
      stageResult.stagedDrawing.children,
      mergedIdMap
    )
    const committed = commitCompiledDrawingToEditor(editor, {
      children: childrenToCommit,
      pageName: stageResult.summary.pageName,
      targetMode,
      sourceTag: 'AI'
    })
    if (!committed.ok) {
      message.error(committed.message)
      return
    }
    if (committed.targetMode === 'newPage') {
      message.success(`已在新建子页「${committed.appliedPageName}」应用 AI 电路图`)
    } else if (committed.targetMode === 'replace') {
      message.success(`已覆盖当前页为「${committed.appliedPageName}」（按 Ctrl/⌘+Z 可一步还原）`)
    } else {
      message.success(`已在当前页应用「${committed.appliedPageName}」（按 Ctrl/⌘+Z 可一步撤回）`)
    }
  }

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

  const handleApplyDrawingOnly = () => {
    if (!stageResult?.stagedDrawing) return
    confirmIfReplacingPage(() => executeApplyDrawing())
  }

  const handleApplyAll = () => {
    if (!stageResult) return
    confirmIfReplacingPage(() => {
      const idMap = new Map<string, string>()
      for (const sym of stageResult.stagedSymbols) {
        const saved = saveSingleStagedSymbol(sym, true)
        if (!saved.ok) {
          message.error(`保存自定义图元「${sym.name}」失败：${saved.message}`)
          return
        }
        idMap.set(sym.id, saved.savedId)
      }
      if (stageResult.stagedDrawing) {
        executeApplyDrawing(idMap)
      } else if (stageResult.stagedSymbols.length > 0) {
        message.success(`已将 ${stageResult.stagedSymbols.length} 个自定义图元存入「我的图元」`)
      }
    })
  }

  const handleSwitchToDslCodeTab = () => {
    if (!stageResult?.dslSource) return
    for (const sym of stageResult.stagedSymbols) {
      if (!savedSymbolIdMap[sym.id]) {
        saveSingleStagedSymbol(sym, true)
      }
    }
    setInjectedDsl({ seq: ++injectedDslSeqRef.current, text: stageResult.dslSource })
    setActiveTab('dsl')
  }

  const handleCopyRepairPrompt = async () => {
    if (!stageResult) return
    const text =
      stageResult.repairPrompt ||
      '请严格按照 ```dx-symbol（可选）与 ```dx-dsl 代码块格式重新输出组态拓扑，不要只输出解释文字。'
    await copyTextWithFallback(
      text,
      val => setFallbackRepairText(val || null),
      '已复制纠错提示词，可发回 AI 对话框重试'
    )
  }

  const previewCompiled = useMemo(() => {
    if (!stageResult?.ok || !stageResult.dslSource) return null
    const combined = [...stageResult.stagedSymbols, ...mergedCustomSymbols]
    const res = compileDslToDrawing(stageResult.dslSource, editor.project, {
      customSymbols: combined,
      validateDrawing: normalizeDocument
    })
    return res.ok ? res : null
  }, [stageResult, mergedCustomSymbols, editor.project])

  const toastElement = undoToast ? (
    <div
      className="dx-ai-undo-toast"
      role="status"
      aria-live="polite"
      data-testid="ai-undo-toast"
    >
      <span>已应用 {undoToast.count} 项修改</span>
      <button
        type="button"
        className="dx-ai-undo-toast-btn"
        data-testid="ai-undo-toast-btn"
        onClick={() => {
          if (!isUndoToastStillTop(undoToast)) {
            setUndoToast(null)
            message.info('画布已有后续修改，请使用 Ctrl/⌘+Z 按步撤销')
            return
          }
          editor.history.undo()
          setUndoToast(null)
        }}
      >
        <RollbackOutlined aria-hidden />
        <span>撤销</span>
      </button>
    </div>
  ) : null

  if (!open) {
    return toastElement
  }

  const hasBothArtifacts = Boolean(
    stageResult?.ok &&
      stageResult.stagedSymbols.length > 0 &&
      stageResult.stagedDrawing !== null
  )

  return (
    <>
      {toastElement}

      {isMobileViewport && (
        <div
          className="dx-ai-mobile-backdrop"
          aria-hidden="true"
          data-testid="ai-mobile-backdrop"
          onClick={onClose}
        />
      )}

      <aside
        className={`dx-ai-drawer${isMobileViewport ? ' is-mobile-sheet' : ''}`}
        role="region"
        aria-label="智能出图"
        data-testid="ai-assistant-drawer"
      >
        <header className="dx-ai-header">
          <div className="dx-ai-title-wrap">
            <span className="dx-ai-title-dot" aria-hidden="true" />
            <h2 className="dx-ai-title">智能出图</h2>
            <span className="dx-ai-kbd" aria-hidden="true">
              Ctrl/⌘+J
            </span>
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

        {/* 一级双分页切换：AI 对话 / 文本代码 */}
        <div className="dx-smart-top-tabs" role="tablist" aria-label="智能出图分页">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ai'}
            data-testid="smart-tab-ai"
            className={`dx-smart-top-tab${activeTab === 'ai' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('ai')}
          >
            <span>AI 对话</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dsl'}
            data-testid="smart-tab-dsl"
            className={`dx-smart-top-tab${activeTab === 'dsl' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('dsl')}
          >
            <CodeOutlined aria-hidden />
            <span>文本代码</span>
          </button>
        </div>

        {activeTab === 'dsl' ? (
          <DslCodeTabPanel
            editor={editor}
            theme={theme}
            revision={revision}
            customSymbols={mergedCustomSymbols}
            injectedSource={injectedDsl}
            onClose={onClose}
            onAppliedSuccess={onClose}
            onSwitchToAi={() => setActiveTab('ai')}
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
                  aria-selected={mode === 'nokey'}
                  data-testid="ai-mode-nokey"
                  className={`dx-ai-mode-tab${mode === 'nokey' ? ' is-active' : ''}`}
                  onClick={() => setMode('nokey')}
                >
                  免 Key 粘贴
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'direct'}
                  data-testid="ai-mode-direct"
                  className={`dx-ai-mode-tab${mode === 'direct' ? ' is-active' : ''}`}
                  onClick={() => setMode('direct')}
                >
                  直连 AI
                </button>
              </div>
            </div>

            <div className="dx-ai-body">
              {mode === 'direct' && (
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
                      onClick={() => setConfigExpanded(v => !v)}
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
                              onClick={() => handleSelectProvider(preset.id)}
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
                          status={
                            activeSlot.baseUrl.trim() && !baseUrlValidation.ok ? 'error' : undefined
                          }
                          onChange={e => {
                            updateAiProviderSlot(activeProviderId, { baseUrl: e.target.value })
                            setDirectClientError(null)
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
                            setDirectClientError(null)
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
                              setDirectClientError(null)
                            }}
                          />
                        </div>
                      )}

                      <div className="dx-ai-key-controls">
                        <Checkbox
                          checked={aiSettings.sessionOnly}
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
                            message.success('已清空所有预设槽位保存的 API Key')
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
              )}

              {/* 出图范围与需求输入区 */}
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
                    onClick={() => {
                      setScopeMode('patch')
                      setStageResult(null)
                    }}
                  >
                    局部改图（保留现有排版）
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={effectiveScope === 'full'}
                    data-testid="ai-scope-full"
                    className={`dx-ai-scope-opt${effectiveScope === 'full' ? ' is-selected' : ''}`}
                    onClick={() => {
                      setScopeMode('full')
                      handleCancelLocalEdit()
                    }}
                  >
                    {isCurrentPageEmpty ? '新建整页' : '重画整页'}
                  </button>
                </div>

                {activeFocusedNodes.length > 0 && (
                  <div className="dx-ai-focus-chip" data-testid="ai-selection-chip">
                    <span className="dx-ai-focus-chip-text" title={`聚焦选区：${focusChipLabel}`}>
                      聚焦选区：{focusChipLabel}
                    </span>
                    <button
                      type="button"
                      className="dx-ai-focus-chip-close"
                      aria-label="取消聚焦选区"
                      data-testid="ai-selection-chip-clear"
                      onClick={() => setDismissedSelectionKey(rawSelectionKey)}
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
                      onClick={() => setUserAsk(promptText)}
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
                  onToggleEnabled={next => {
                    setSomEnabled(next)
                    if (!next) setSomSnapshot(null)
                  }}
                  onToggleIncludeAllLabels={next => setSomIncludeAllLabels(next)}
                  onRefresh={() => void refreshSetOfMarkSnapshot(somIncludeAllLabels)}
                  onSaveImage={() => void handleSaveSomImage()}
                  onCopyImage={() => void handleCopySomImage()}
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
                  onChange={e => setUserAsk(e.target.value)}
                />

                {effectiveScope === 'full' && (
                  <div className="dx-ai-context-row">
                    <Checkbox
                      checked={attachCanvas && !isCurrentPageEmpty}
                      disabled={isCurrentPageEmpty}
                      data-testid="ai-attach-canvas-checkbox"
                      onChange={e => setAttachCanvas(e.target.checked)}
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
                        onClick={() => void handleCopyPromptForExternalAi(true)}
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
                        onClick={() => void handleCopyPromptForExternalAi(false)}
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
                      onClick={() => void handleCopyPromptForExternalAi(false)}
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
                          onClick={handleStopDirect}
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
                        onClick={() => void handleRunDirectGeneration()}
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

              {/* 免 Key 粘贴区 */}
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
                    onChange={e => setPastedReply(e.target.value)}
                    onPaste={e => {
                      const clipText = e.clipboardData?.getData('text/plain') ?? ''
                      if (!clipText.trim()) return
                      const target = e.currentTarget
                      const start = target.selectionStart ?? pastedReply.length
                      const end = target.selectionEnd ?? pastedReply.length
                      const mergedText =
                        pastedReply.slice(0, start) + clipText + pastedReply.slice(end)
                      e.preventDefault()
                      setPastedReply(mergedText)
                      runStagingOnPastedText(mergedText)
                    }}
                  />
                  <Button
                    block
                    data-testid="ai-parse-reply-btn"
                    className="dx-ai-secondary-btn"
                    onClick={() => runStagingOnPastedText(pastedReply)}
                  >
                    解析回复
                  </Button>
                </section>
              )}

              {/* 直连异常卡片 */}
              {mode === 'direct' && directClientError && (
                <section
                  className="dx-ai-error-card"
                  role="alert"
                  data-testid="ai-direct-error-card"
                >
                  <div className="dx-ai-error-head">
                    <ExclamationCircleOutlined aria-hidden />
                    <strong>直连请求未完成</strong>
                  </div>
                  <p className="dx-ai-error-msg">{directClientError.message}</p>
                  {directClientError.canFallbackToCopyPrompt && (
                    <Button
                      block
                      icon={<CopyOutlined />}
                      data-testid="ai-rescue-to-nokey-btn"
                      className="dx-ai-rescue-btn"
                      onClick={() => void handleRescueToNoKey()}
                    >
                      {directClientError.code === 'VISION_NOT_SUPPORTED' || somEnabled
                        ? '一键切回免 Key 模式（复制提示词）'
                        : '改用免 Key 复制本次提示词'}
                    </Button>
                  )}
                </section>
              )}

              {/* 局部改图确认卡 / 局部改图出错拦截卡 */}
              {stagedLocalEdit && (
                <div ref={el => { resultSectionRef.current = el }}>
                  <LocalEditConfirmCard
                    staged={stagedLocalEdit}
                    mode={mode}
                    busy={Boolean(runningPhase)}
                    fallbackRepairText={fallbackRepairText}
                    onConfirmApply={handleConfirmApplyLocalEdit}
                    onCancel={handleCancelLocalEdit}
                    onAutoFix={() => void handleAutoFixLocalEdit()}
                    onApplyPartial={handleApplyPartialLocalEdit}
                  />
                </div>
              )}

              {/* 整页 DSL / 自定义图元确认卡片 */}
              {stageResult && stageResult.ok && (
                <section
                  ref={resultSectionRef}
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
                        const chosenStrategy =
                          conflictStrategyBySymId[sym.id] ?? 'keepBoth'

                        return (
                          <div
                            key={sym.id}
                            className="dx-ai-symbol-item"
                            data-testid={`ai-staged-symbol-${idx}`}
                          >
                            <div className="dx-ai-symbol-main">
                              <div
                                className={`dx-ai-sym-thumb${theme === 'dark' ? ' is-dark' : ''}`}
                              >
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
                                    onClick={() =>
                                      setConflictStrategyBySymId(prev => ({
                                        ...prev,
                                        [sym.id]: 'keepBoth'
                                      }))
                                    }
                                  >
                                    另存副本
                                  </button>
                                  <button
                                    type="button"
                                    role="radio"
                                    aria-checked={chosenStrategy === 'overwrite'}
                                    data-testid={`ai-conflict-overwrite-${idx}`}
                                    className={chosenStrategy === 'overwrite' ? 'is-selected' : ''}
                                    onClick={() =>
                                      setConflictStrategyBySymId(prev => ({
                                        ...prev,
                                        [sym.id]: 'overwrite'
                                      }))
                                    }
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
                                onClick={() => saveSingleStagedSymbol(sym, false)}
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
                    <div
                      className="dx-ai-staged-drawing"
                      data-testid="ai-staged-drawing-card"
                    >
                      <div className="dx-ai-drawing-head">
                        <strong title={stageResult.summary.pageName}>
                          {stageResult.summary.pageName}
                        </strong>
                        <span>
                          母线 {stageResult.summary.busCount} · 设备{' '}
                          {stageResult.summary.deviceCount} · 连线{' '}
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
                                onClick={() => setTargetMode('current')}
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
                                onClick={() => setTargetMode('newPage')}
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
                                onClick={() => setTargetMode('newPage')}
                              >
                                新建子页（推荐）
                              </button>
                              <button
                                type="button"
                                role="radio"
                                aria-checked={targetMode === 'replace'}
                                data-testid="ai-target-replace"
                                className={`dx-ai-target-opt${targetMode === 'replace' ? ' is-selected' : ''}`}
                                onClick={() => setTargetMode('replace')}
                              >
                                覆盖当前页
                              </button>
                            </>
                          )}
                        </div>
                        {atPageLimit && (
                          <span
                            className="dx-ai-page-limit-hint"
                            data-testid="ai-page-limit-hint"
                          >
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
                            onClick={handleApplyDrawingOnly}
                          >
                            应用到画布
                          </Button>
                        )}
                        {hasBothArtifacts && (
                          <Tooltip title="仅将电路图应用到目标页（推荐使用下方「全部应用」同步把新图元入库）">
                            <Button
                              data-testid="ai-apply-drawing-btn"
                              onClick={handleApplyDrawingOnly}
                            >
                              仅应用到画布
                            </Button>
                          </Tooltip>
                        )}
                        <Button
                          data-testid="ai-open-in-dsl-btn"
                          onClick={handleSwitchToDslCodeTab}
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
                      onClick={handleApplyAll}
                    >
                      全部应用（存入图元库并生成电路图）
                    </Button>
                  )}
                </section>
              )}

              {stageResult && !stageResult.ok && (
                <section
                  ref={resultSectionRef}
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
                    onClick={() => void handleCopyRepairPrompt()}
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
              )}
            </div>

            {mode === 'nokey' && (
              <footer className="dx-ai-footer">
                <button
                  type="button"
                  className="dx-ai-switch-guide"
                  data-testid="ai-guide-to-direct"
                  onClick={() => setMode('direct')}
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
