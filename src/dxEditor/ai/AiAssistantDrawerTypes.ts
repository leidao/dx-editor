import type { IObject } from '@dx/canvas'
import type { EditorView } from '@/dxEditor'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import {
  loadAiSettings,
  validateAiBaseUrl,
  type AiProviderId
} from './aiClient'
import type { StageAiArtifactsResult } from './aiProtocol'

export type AiAssistantMode = 'nokey' | 'direct'
export type SmartDrawerTab = 'ai' | 'dsl'
export type AiEditScopeMode = 'patch' | 'full'

export type AiAssistantDrawerProps = {
  editor: EditorView
  open: boolean
  revision: number
  openRequest?: { readonly seq: number; readonly tab: SmartDrawerTab; readonly dslSource?: string } | null
  onClose: () => void
  onOpenSymbolMaker: (stagedSymbol: CustomSymbolDef) => void
}

export const PROVIDER_PILL_LABELS: Record<AiProviderId, string> = {
  zhipu: '智谱 GLM-4-Flash',
  siliconflow: '硅基流动 Free',
  gemini: 'Gemini Free',
  ollama: '本地 Ollama',
  custom: '自定义'
}

export const EDIT_OP_KEYWORDS_RE =
  /"op"\s*:\s*"(?:addDevice|connect|disconnect|delete|rename|setState|move|moveLabel|bindPoint)"/

export function hasAnyConfiguredDirectProvider(): boolean {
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

export function isProviderReady(providerId: AiProviderId): boolean {
  const settings = loadAiSettings()
  const slot = settings.slots[providerId]
  const urlValid = validateAiBaseUrl(slot.baseUrl).ok
  const hasModel = Boolean(slot.model.trim())
  if (!urlValid || !hasModel) return false
  if (providerId === 'ollama' || providerId === 'custom') return true
  return Boolean(slot.apiKey.trim())
}

export function remapSymbolIdsInChildren(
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

export function buildResultQuantifiedSummary(result: StageAiArtifactsResult): string {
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
