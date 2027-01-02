import { executeEditOpsInTx } from '#core/ai/compileOps'
import {
  parseEditOpsFromText,
  type EditOp,
  type EditOpIssue
} from '#core/ai/ops'
import { previewEditOps, type EditOpsPreviewResult } from '#core/ai/preview'
import { formatDrawingSummaryText, summarizeDrawing } from '#core/ai/reader'
import type { SetOfMarkPlanResult } from '#core/ai/setOfMarkPlan'
import { buildDocIndex } from '#core/doc/indexBuilder'
import { computeIndexedWorldAabb } from '#core/geometry/bounds2d'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import type { EditorView } from '@/dxEditor'
import { getBuiltinSymbolGroups } from '@/dxEditor/customSymbol/builtinSymbols'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import type { AiPreviewOverlayBox } from '@/dxEditor/selector/anchorAndAiOverlayLayer'
import { normalizeDocument } from '@/monitor/document'
import {
  callOpenAiCompatibleChat,
  type AiChatMessage,
  type AiChatResult,
  type AiProviderId
} from './aiClient'

export interface StagedLocalEditState {
  readonly ok: boolean
  readonly rawText: string
  readonly ops: readonly EditOp[]
  readonly preview: EditOpsPreviewResult
  readonly overlayBoxes: readonly AiPreviewOverlayBox[]
  /** 仅当存在出错项且剔除出错项后剩余合法操作二次预演 0 错误时非空 */
  readonly partialValidOps: readonly EditOp[] | null
  readonly partialPreview: EditOpsPreviewResult | null
  readonly repairPrompt: string
}

export function toCoreSymbolDefs(list: readonly CustomSymbolDef[]): CoreSymbolDef[] {
  return list.map(s => ({
    id: s.id,
    name: s.name,
    category: s.category,
    keywords: s.keywords,
    baseSize: s.baseSize,
    svgSrc: s.svgSrc,
    ports: s.ports.map(p => ({
      rx: p.rx,
      ry: p.ry,
      ...(p.name ? { name: p.name } : {}),
      ...(p.dir ? { dir: p.dir } : {})
    }))
  }))
}

function buildBuiltinCatalogCompactText(): string {
  return getBuiltinSymbolGroups()
    .map(g => `- ${g.name}：${g.symbols.map(s => (s.id === '断路器2' ? '断路器' : s.id)).join('、')}`)
    .join('\n')
}

export function buildLocalEditSystemPrompt(options: {
  readonly editor: EditorView
  readonly customSymbols: readonly CustomSymbolDef[]
  readonly selectedUuids?: readonly string[]
  readonly setOfMarkPlan?: SetOfMarkPlanResult | null
}): string {
  const doc = options.editor.docStore.doc
  const pageId = options.editor.getActivePageId()
  const summary = summarizeDrawing(doc, {
    pageId,
    selectedUuids: options.selectedUuids
  })
  const summaryText = formatDrawingSummaryText(summary)
  const pointsLine =
    doc.project.points.length > 0
      ? `\n可用测点(${doc.project.points.length}): ` +
        doc.project.points
          .slice(0, 60)
          .map(p => `${p.id}(${p.type}${p.unit ? ':' + p.unit : ''})`)
          .join(', ')
      : ''
  const customLine =
    options.customSymbols.length > 0
      ? `\n自定义图元: ${options.customSymbols.map(s => `"${s.name}"(${s.ports.length}口)`).join(', ')}`
      : ''
  const somSection = options.setOfMarkPlan
    ? `\n\n${options.setOfMarkPlan.promptMappingText}\n提示：截图中的深青色圆角编号牌 1..N 对应上方主对象，朱红/琥珀色编号牌 T1..Tk 对应重叠或待调整文字标签；请严格使用映射表中的真实 uuid 输出操作（切勿把编号 1 或 T1 直接当成 uuid）。`
    : ''

  return `你是 DX 电力与工业组态编辑器的无损局部改图助手。当前画布非空，请保留全部无关既有图元的 uuid、坐标与台账，只输出需要执行的增量操作 JSON。

## 1. 当前页面紧凑结构大纲（两段式读图第一段）
${summaryText}${pointsLine}${somSection}

## 2. 可用内置图元清单
${buildBuiltinCatalogCompactText()}${customLine}

## 3. 输出契约（仅输出 1 个 \`\`\`json 代码块，单批 <= 50 条）
输出格式为 \`{"ops": [ ... ]}\`，仅允许以下 9 种 EditOp：
- 新增设备（自动挂靠同名标签）：\`{"op":"addDevice","symbol":"断路器","id":"q916","name":"新增馈线开关","near":"b10-1","side":"bottom","gap":24}\`（\`side\` 取 \`top|bottom|left|right\`）
- 连线（端口为 0-based 下标如 \`q916:1\`，母线直接写 \`b10-1\`）：\`{"op":"connect","from":"b10-1","to":"q916:1","wireId":"q916-bus","name":"母线引线"}\`
- 断开导线：\`{"op":"disconnect","wire":"导线uuid"}\`
- 删除图元（自动级联移除关联导线与挂靠标签）：\`{"op":"delete","id":"图元uuid"}\`
- 重命名：\`{"op":"rename","id":"图元uuid","name":"新名称"}\`
- 切换开关分合态：\`{"op":"setState","id":"开关uuid","closed":false}\`
- 移动图元：\`{"op":"move","id":"图元uuid","near":"参考uuid","side":"bottom","gap":60}\`
- 移动文字标签（解除文字重叠或切换方位，gap 默认 8，范围 0..120）：\`{"op":"moveLabel","id":"标签uuid","side":"right","gap":8,"near":"宿主uuid(可选)"}\`
- 绑定测点：\`{"op":"bindPoint","id":"图元uuid","point":"测点id","effect":"color"}\``
}

export function buildLocalEditCopyablePrompt(
  userAsk: string,
  options: {
    readonly editor: EditorView
    readonly customSymbols: readonly CustomSymbolDef[]
    readonly selectedUuids?: readonly string[]
    readonly setOfMarkPlan?: SetOfMarkPlanResult | null
  }
): string {
  const sys = buildLocalEditSystemPrompt(options)
  const defaultAsk = options.setOfMarkPlan
    ? '请结合附带的视口编号截图，将存在遮挡重叠的文字标签（T1..Tk）用 moveLabel 调整到清晰无遮挡方位'
    : '请在 10kV Ⅰ段母线旁新增一路馈线开关与负荷并完成连线'
  const ask = userAsk.trim() || defaultAsk
  const imageAttachNote = options.setOfMarkPlan
    ? '\n（已附带当前视口编号截图 PNG，请结合图片中的编号徽章与上方映射表输出 EditOp JSON）'
    : ''
  return `${sys}\n\n## 用户局部改图需求\n${ask}${imageAttachNote}\n\n请直接输出 \`\`\`json 操作包：`
}

export function buildLocalEditRepairPrompt(
  rawText: string,
  issues: readonly EditOpIssue[]
): string {
  const errLines = issues
    .map(iss => `- 第 ${iss.opIndex} 条操作 [${iss.code}]：${iss.message}`)
    .join('\n')
  return `上一轮输出的局部改图 EditOp JSON 未通过预演校验，原画布未做任何修改。错误明细：\n${errLines}\n\n原输出内容：\n${rawText.slice(0, 4000)}\n\n请修正错误目标 ID、端口索引（0-based）或间距避免重叠，仅重新输出完整的 \`\`\`json {"ops":[...]} 代码块：`
}

function buildOverlayBoxesForPreview(
  editor: EditorView,
  preview: EditOpsPreviewResult
): AiPreviewOverlayBox[] {
  if (!preview.ok) return []
  const boxes: AiPreviewOverlayBox[] = []
  const curIndex = editor.docStore.index
  const nextIndex = preview.nextDoc ? buildDocIndex(preview.nextDoc) : null

  for (const item of preview.modified) {
    const b = computeIndexedWorldAabb(curIndex, item.id, item.tag === 'Line')
    if (b) {
      boxes.push({
        id: item.id,
        kind: 'modified',
        label: item.name,
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY
      })
    }
  }
  for (const item of preview.removed) {
    const b = computeIndexedWorldAabb(curIndex, item.id, item.tag === 'Line')
    if (b) {
      boxes.push({
        id: item.id,
        kind: 'removed',
        label: item.name,
        minX: b.minX,
        minY: b.minY,
        maxX: b.maxX,
        maxY: b.maxY
      })
    }
  }
  if (nextIndex) {
    for (const item of preview.added) {
      // 主画布仅对即将新增的设备位置画轻轮廓框提示，跳过标签与引线避免视觉叠框杂乱
      if (item.tag === 'Text' || item.tag === 'Line') continue
      const b = computeIndexedWorldAabb(nextIndex, item.id, item.tag === 'Line')
      if (b) {
        boxes.push({
          id: item.id,
          kind: 'added',
          label: item.tag === 'Img' ? item.name : undefined,
          minX: b.minX,
          minY: b.minY,
          maxX: b.maxX,
          maxY: b.maxY
        })
      }
    }
  }
  return boxes
}

/** 尝试逐轮剔除报错的 opIndex 项，仅当剩余非空子集二次 previewEditOps 0 错误通过时返回可用子集 */
function computePartialValidSubset(
  editor: EditorView,
  ops: readonly EditOp[],
  coreSymbols: readonly CoreSymbolDef[]
): { ops: EditOp[]; preview: EditOpsPreviewResult } | null {
  if (ops.length <= 1 || ops.length > 50) return null
  const doc = editor.docStore.doc
  const pageId = editor.getActivePageId()
  let candidate = [...ops]

  for (let guard = 0; guard < ops.length && candidate.length > 0; guard++) {
    const res = previewEditOps(doc, candidate, { pageId, customSymbols: coreSymbols })
    if (res.ok) {
      try {
        if (res.nextDoc) normalizeDocument(res.nextDoc)
        return { ops: candidate, preview: res }
      } catch {
        return null
      }
    }
    const badIdx = (res.issues[0]?.opIndex ?? 0) - 1
    if (badIdx < 0 || badIdx >= candidate.length) return null
    candidate = candidate.filter((_, i) => i !== badIdx)
  }
  return null
}

/** 解析并隔离预演局部改图回复，生成确认卡数据、画布虚线高亮坐标与可选跳过错误子集 */
export function stageLocalEditOps(
  editor: EditorView,
  rawText: string,
  customSymbols: readonly CustomSymbolDef[]
): StagedLocalEditState {
  const coreSymbols = toCoreSymbolDefs(customSymbols)
  const parsed = parseEditOpsFromText(rawText)
  if (!parsed.ok) {
    const failedPreview: EditOpsPreviewResult = {
      ok: false,
      added: [],
      modified: [],
      removed: [],
      highlightIds: [],
      issues: parsed.issues
    }
    return {
      ok: false,
      rawText,
      ops: [],
      preview: failedPreview,
      overlayBoxes: [],
      partialValidOps: null,
      partialPreview: null,
      repairPrompt: buildLocalEditRepairPrompt(rawText, parsed.issues)
    }
  }

  const pageId = editor.getActivePageId()
  let preview = previewEditOps(editor.docStore.doc, parsed.ops, {
    pageId,
    customSymbols: coreSymbols
  })

  if (preview.ok && preview.nextDoc) {
    try {
      normalizeDocument(preview.nextDoc)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Schema 校验未通过'
      preview = {
        ok: false,
        added: [],
        modified: [],
        removed: [],
        highlightIds: [],
        issues: [{ opIndex: parsed.ops.length, code: 'OP_CONSISTENCY_ERROR', message: msg }]
      }
    }
  }

  if (preview.ok) {
    return {
      ok: true,
      rawText,
      ops: parsed.ops,
      preview,
      overlayBoxes: buildOverlayBoxesForPreview(editor, preview),
      partialValidOps: null,
      partialPreview: null,
      repairPrompt: ''
    }
  }

  const partial = computePartialValidSubset(editor, parsed.ops, coreSymbols)
  return {
    ok: false,
    rawText,
    ops: parsed.ops,
    preview,
    overlayBoxes: [],
    partialValidOps: partial ? partial.ops : null,
    partialPreview: partial ? partial.preview : null,
    repairPrompt: buildLocalEditRepairPrompt(rawText, preview.issues)
  }
}

export type CommitLocalEditResult =
  | { ok: true; appliedCount: number; committed: boolean }
  | { ok: false; message: string }

/** 经 EditorView.transact 一次性提交局部改图为 1 条历史记录（1 次撤销完整还原；0 净改动时不污染撤销栈） */
export function commitLocalEditOpsToEditor(
  editor: EditorView,
  ops: readonly EditOp[],
  customSymbols: readonly CustomSymbolDef[]
): CommitLocalEditResult {
  const coreSymbols = toCoreSymbolDefs(customSymbols)
  const pageId = editor.getActivePageId()
  const precheck = previewEditOps(editor.docStore.doc, ops, {
    pageId,
    customSymbols: coreSymbols
  })
  if (!precheck.ok || !precheck.nextDoc) {
    return { ok: false, message: precheck.issues[0]?.message ?? '局部改图预检未通过' }
  }
  try {
    normalizeDocument(precheck.nextDoc)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '文档校验未通过' }
  }

  const totalChangedCount =
    precheck.added.length + precheck.modified.length + precheck.removed.length

  if (totalChangedCount === 0) {
    editor.finishTool()
    editor.setAiPreviewOverlay(null)
    editor.render()
    return { ok: true, appliedCount: 0, committed: false }
  }

  try {
    editor.finishTool()
    editor.setAiPreviewOverlay(null)
    const commit = editor.transact(
      `AI 局部改图（${ops.length} 步）`,
      tx => {
        const issue = executeEditOpsInTx(tx, ops, { pageId, customSymbols: coreSymbols })
        if (issue) throw new Error(issue.message)
      },
      { rethrow: true, focusUuids: precheck.highlightIds }
    )
    editor.render()
    if (!commit || commit.patches.length === 0) {
      return { ok: true, appliedCount: 0, committed: false }
    }
    return { ok: true, appliedCount: Math.max(ops.length, totalChangedCount), committed: true }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '应用局部改图失败' }
  }
}

export async function requestDirectLocalEditChat(params: {
  readonly editor: EditorView
  readonly userAsk: string
  readonly customSymbols: readonly CustomSymbolDef[]
  readonly selectedUuids?: readonly string[]
  readonly setOfMark?: { readonly plan: SetOfMarkPlanResult; readonly dataUrl: string } | null
  readonly repairContext?: { readonly previousText: string; readonly issues: readonly EditOpIssue[] }
  readonly signal: AbortSignal
  readonly clientConfig: {
    readonly providerId: AiProviderId
    readonly baseUrl: string
    readonly model: string
    readonly apiKey: string
  }
}): Promise<AiChatResult> {
  const systemPrompt = buildLocalEditSystemPrompt({
    editor: params.editor,
    customSymbols: params.customSymbols,
    selectedUuids: params.selectedUuids,
    setOfMarkPlan: params.setOfMark?.plan ?? null
  })
  const firstUserContent: AiChatMessage['content'] = params.setOfMark?.dataUrl
    ? [
        { type: 'text', text: params.userAsk },
        { type: 'image_url', image_url: { url: params.setOfMark.dataUrl } }
      ]
    : params.userAsk

  const messages: AiChatMessage[] = params.repairContext
    ? [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: firstUserContent },
        { role: 'assistant', content: params.repairContext.previousText },
        {
          role: 'user',
          content: buildLocalEditRepairPrompt(
            params.repairContext.previousText,
            params.repairContext.issues
          )
        }
      ]
    : [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: firstUserContent }
      ]

  return await callOpenAiCompatibleChat({
    providerId: params.clientConfig.providerId,
    baseUrl: params.clientConfig.baseUrl,
    model: params.clientConfig.model,
    apiKey: params.clientConfig.apiKey,
    messages,
    signal: params.signal
  })
}
