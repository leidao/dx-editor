import type { EditorView } from '@/dxEditor'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import {
  findDuplicateSymbolByName,
  listCustomSymbols,
  upsertCustomSymbol,
  type SymbolConflictStrategy
} from '@/dxEditor/customSymbol/store'
import {
  commitCompiledDrawingToEditor,
  type DslTargetMode
} from '@/dxEditor/dsl/commitDrawing'
import type { AiChatResult, AiProviderId, AiProviderSlotConfig } from './aiClient'
import {
  runDirectAiGeneration,
  type DirectAiStatusPhase,
  type StageAiArtifactsResult
} from './aiProtocol'
import {
  isProviderReady,
  remapSymbolIdsInChildren,
  type AiEditScopeMode
} from './AiAssistantDrawerTypes'
import {
  requestDirectLocalEditChat,
  stageLocalEditOps,
  type StagedLocalEditState
} from './localEditProtocol'
import type { SetOfMarkCaptureSnapshot } from './setOfMarkCapture'

export interface ExecuteDirectGenerationParams {
  readonly editor: EditorView
  readonly userAsk: string
  readonly effectiveScope: AiEditScopeMode
  readonly somEnabled: boolean
  readonly mergedCustomSymbols: readonly CustomSymbolDef[]
  readonly focusedUuids: readonly string[]
  readonly activePageName: string
  readonly activeProviderId: AiProviderId
  readonly activeSlot: AiProviderSlotConfig
  readonly repairFrom?: StagedLocalEditState
  readonly abortControllerRef: { current: AbortController | null }
  readonly ensureActiveSomSnapshot: () => Promise<SetOfMarkCaptureSnapshot | null>
  readonly extractCurrentCanvasContextDsl: () => string | undefined
  readonly onWarn: (msg: string) => void
  readonly setDirectClientError: (err: Extract<AiChatResult, { ok: false }> | null) => void
  readonly setStageResult: (res: StageAiArtifactsResult | null) => void
  readonly setStagedLocalEdit: (res: StagedLocalEditState | null) => void
  readonly setAutoRepairedBadge: (v: boolean) => void
  readonly setRunningPhase: (phase: DirectAiStatusPhase | null) => void
  readonly setConfigExpanded: (v: boolean) => void
  readonly applyNewLocalEditStage: (staged: StagedLocalEditState) => void
  readonly applyNewStageResult: (res: StageAiArtifactsResult, autoRepaired: boolean) => void
}

export async function executeDirectAiGeneration(
  p: ExecuteDirectGenerationParams
): Promise<void> {
  const cleanAsk =
    p.userAsk.trim() ||
    (p.repairFrom
      ? '请修正上一轮局部改图操作'
      : p.somEnabled && p.effectiveScope === 'patch'
        ? '请结合视口编号截图，将重叠遮挡的文字标签用 moveLabel 调整到清晰无遮挡方位'
        : '')
  if (!cleanAsk) {
    p.onWarn('请先输入或点选一条组态设计需求')
    return
  }

  p.abortControllerRef.current?.abort()
  const controller = new AbortController()
  p.abortControllerRef.current = controller

  p.setDirectClientError(null)
  p.setStageResult(null)
  if (!p.repairFrom) p.setStagedLocalEdit(null)
  p.setAutoRepairedBadge(false)
  p.setRunningPhase(p.repairFrom ? 'repairing' : 'generating')

  const activeSom = await p.ensureActiveSomSnapshot()
  if (controller.signal.aborted) {
    p.setRunningPhase(null)
    return
  }

  const clientConfig = {
    providerId: p.activeProviderId,
    baseUrl: p.activeSlot.baseUrl,
    model: p.activeSlot.model,
    apiKey: p.activeSlot.apiKey
  }

  if (p.effectiveScope === 'patch') {
    try {
      const chatRes = await requestDirectLocalEditChat({
        editor: p.editor,
        userAsk: cleanAsk,
        customSymbols: p.mergedCustomSymbols,
        selectedUuids: p.focusedUuids.length > 0 ? p.focusedUuids : undefined,
        setOfMark: activeSom ? { plan: activeSom.plan, dataUrl: activeSom.dataUrl } : null,
        repairContext: p.repairFrom
          ? { previousText: p.repairFrom.rawText, issues: p.repairFrom.preview.issues }
          : undefined,
        signal: controller.signal,
        clientConfig
      })
      if (controller.signal.aborted) {
        p.setRunningPhase(null)
        return
      }
      p.setRunningPhase(null)
      if (!chatRes.ok) {
        if (chatRes.code !== 'ABORTED') p.setDirectClientError(chatRes)
        return
      }
      const stagedPatch = stageLocalEditOps(p.editor, chatRes.content, p.mergedCustomSymbols)
      p.applyNewLocalEditStage(stagedPatch)
      if (stagedPatch.ok && isProviderReady(p.activeProviderId)) p.setConfigExpanded(false)
    } catch (err) {
      if (controller.signal.aborted) return
      p.setRunningPhase(null)
      p.setDirectClientError({
        ok: false,
        code: 'NETWORK_OR_CORS',
        message: err instanceof Error ? err.message : '请求异常中断，请改用免 Key 模式',
        canFallbackToCopyPrompt: true
      })
    }
    return
  }

  const asksOnlySymbol =
    /图元/.test(cleanAsk) && !/配电|母线|馈线|并网|电路|单线图|接线图|画/.test(cleanAsk)

  try {
    const genResult = await runDirectAiGeneration({
      userAsk: cleanAsk,
      project: p.editor.project,
      existingLibrarySymbols: p.mergedCustomSymbols,
      currentCanvasDsl: p.extractCurrentCanvasContextDsl(),
      pageName: p.activePageName,
      setOfMarkMappingText: activeSom?.plan.promptMappingText,
      visionImageDataUrl: activeSom?.dataUrl,
      requireDsl: !asksOnlySymbol,
      signal: controller.signal,
      onStatusChange: phase => p.setRunningPhase(phase),
      clientConfig
    })
    if (controller.signal.aborted) {
      p.setRunningPhase(null)
      return
    }
    p.setRunningPhase(null)
    if (genResult.clientError) {
      if (genResult.clientError.code !== 'ABORTED') p.setDirectClientError(genResult.clientError)
      return
    }
    if (genResult.stageResult) {
      p.applyNewStageResult(genResult.stageResult, genResult.autoRepaired)
      if (genResult.ok && isProviderReady(p.activeProviderId)) p.setConfigExpanded(false)
    }
  } catch (err) {
    if (controller.signal.aborted) return
    p.setRunningPhase(null)
    p.setDirectClientError({
      ok: false,
      code: 'NETWORK_OR_CORS',
      message: err instanceof Error ? err.message : '请求异常中断，请改用免 Key 模式',
      canFallbackToCopyPrompt: true
    })
  }
}

export function persistStagedCustomSymbol(params: {
  readonly sym: CustomSymbolDef
  readonly savedSymbolIdMap: Readonly<Record<string, string>>
  readonly conflictStrategyBySymId: Readonly<Record<string, 'overwrite' | 'keepBoth'>>
  readonly setSavedSymbolIdMap: React.Dispatch<React.SetStateAction<Record<string, string>>>
  readonly silentToast: boolean
  readonly onSuccess: (msg: string) => void
  readonly onError: (msg: string) => void
}): { ok: true; savedId: string; savedName: string } | { ok: false; message: string } {
  const { sym, savedSymbolIdMap, conflictStrategyBySymId, setSavedSymbolIdMap, silentToast, onSuccess, onError } = params
  const alreadySavedId = savedSymbolIdMap[sym.id]
  if (alreadySavedId) {
    const found = listCustomSymbols().find(s => s.id === alreadySavedId)
    if (found) return { ok: true, savedId: found.id, savedName: found.name }
  }
  const hasDup = Boolean(findDuplicateSymbolByName(listCustomSymbols(), sym.name))
  const strategy: SymbolConflictStrategy | undefined = hasDup
    ? (conflictStrategyBySymId[sym.id] ?? 'keepBoth')
    : 'overwrite'
  const res = upsertCustomSymbol(sym, { strategy })
  if (!res.ok) {
    if (!silentToast) onError(res.message)
    return { ok: false, message: res.message }
  }
  setSavedSymbolIdMap(prev => ({ ...prev, [sym.id]: res.symbol.id }))
  if (!silentToast) {
    onSuccess(
      res.action === 'overwritten'
        ? `已覆盖更新「我的图元」中的「${res.symbol.name}」`
        : `已将「${res.symbol.name}」存入「我的图元」`
    )
  }
  return { ok: true, savedId: res.symbol.id, savedName: res.symbol.name }
}

export function applyStagedDrawingToCanvas(params: {
  readonly editor: EditorView
  readonly stageResult: StageAiArtifactsResult | null
  readonly savedSymbolIdMap: Readonly<Record<string, string>>
  readonly extraIdMap?: ReadonlyMap<string, string>
  readonly targetMode: DslTargetMode
  readonly onSuccess: (msg: string) => void
  readonly onError: (msg: string) => void
}): void {
  const { editor, stageResult, savedSymbolIdMap, extraIdMap, targetMode, onSuccess, onError } = params
  if (!stageResult?.stagedDrawing) return
  const mergedIdMap = new Map<string, string>(Object.entries(savedSymbolIdMap))
  if (extraIdMap) for (const [k, v] of extraIdMap.entries()) mergedIdMap.set(k, v)
  const committed = commitCompiledDrawingToEditor(editor, {
    children: remapSymbolIdsInChildren(stageResult.stagedDrawing.children, mergedIdMap),
    pageName: stageResult.summary.pageName,
    targetMode,
    sourceTag: 'AI'
  })
  if (!committed.ok) {
    onError(committed.message)
    return
  }
  if (committed.targetMode === 'newPage') {
    onSuccess(`已在新建子页「${committed.appliedPageName}」应用 AI 电路图`)
  } else if (committed.targetMode === 'replace') {
    onSuccess(`已覆盖当前页为「${committed.appliedPageName}」（按 Ctrl/⌘+Z 可一步还原）`)
  } else {
    onSuccess(`已在当前页应用「${committed.appliedPageName}」（按 Ctrl/⌘+Z 可一步撤回）`)
  }
}
