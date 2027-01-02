import { executeEditOpsInTx, type CompileEditOpsOptions } from '#core/ai/compileOps'
import {
  MAX_EDIT_OPS_BATCH,
  type ChangeSummaryLine,
  type EditOp,
  type EditOpIssue
} from '#core/ai/ops'
import { anchorSyncHook } from '#core/doc/anchor'
import { createDocStore, type Commit, type DocStore } from '#core/doc/store'
import {
  wireEndpointSyncHook,
  type WireEndpointDiagnostic
} from '#core/topology/wireData'
import {
  DEFAULT_WIRE_ENDPOINT_TOLERANCE,
  validateDrawingWireEndpoints
} from '#core/topology/wireValidation'
import type { Drawing, IObject } from '#core/types'

const MAX_DOCUMENT_OBJECTS = 10_000

export interface EditOpsPreviewResult {
  readonly ok: boolean
  readonly added: readonly ChangeSummaryLine[]
  readonly modified: readonly ChangeSummaryLine[]
  readonly removed: readonly ChangeSummaryLine[]
  readonly highlightIds: readonly string[]
  readonly issues: readonly EditOpIssue[]
  readonly nextDoc?: Drawing
}

export interface ApplyEditOpsOptions extends CompileEditOpsOptions {
  readonly label?: string
}

export interface EditOpsApplyResult extends EditOpsPreviewResult {
  readonly commit: Commit | null
}

function describeTagCn(rec: IObject): string {
  if (rec.tag === 'Img') return '设备'
  if (rec.tag === 'Line') return rec.userData?.role === 'busbar' ? '母线' : '导线'
  if (rec.tag === 'Text') return rec.userData?.anchor ? '挂靠标签' : '文本'
  return String(rec.tag ?? '图元')
}

function buildFailedPreview(issues: readonly EditOpIssue[]): EditOpsPreviewResult {
  return {
    ok: false,
    added: [],
    modified: [],
    removed: [],
    highlightIds: [],
    issues
  }
}

/**
 * 在隔离副本 DocStore 上原子预演 EditOp 列表，执行碰撞校验与拓扑/导线端点一致性检查。
 * 任一条失败整批拒绝，原输入 doc 100% 零改动。
 */
export function previewEditOps(
  doc: Drawing,
  ops: readonly EditOp[],
  options: CompileEditOpsOptions = {}
): EditOpsPreviewResult {
  if (!Array.isArray(ops) || ops.length === 0) {
    return buildFailedPreview([
      { opIndex: 0, code: 'OP_EMPTY_BATCH', message: '操作批次不能为空' }
    ])
  }
  if (ops.length > MAX_EDIT_OPS_BATCH) {
    return buildFailedPreview([
      {
        opIndex: MAX_EDIT_OPS_BATCH + 1,
        code: 'OP_BATCH_LIMIT_EXCEEDED',
        message: `单批操作数（${ops.length} 条）超过上限 ${MAX_EDIT_OPS_BATCH} 条，已整批拒绝`
      }
    ])
  }

  const sandbox = createDocStore(doc, {
    derive: [wireEndpointSyncHook, anchorSyncHook]
  })
  const beforeRecords = new Map<string, IObject>()
  for (const [uuid, entry] of sandbox.index.byUuid.entries()) {
    beforeRecords.set(uuid, entry.record)
  }
  const makeWireDiagKey = (d: WireEndpointDiagnostic) =>
    `${d.pageId}|${d.wireId}|${d.side ?? ''}|${d.code}|${d.targetId ?? ''}`
  const beforeWireDiagKeys = new Set(
    validateDrawingWireEndpoints(sandbox.doc, DEFAULT_WIRE_ENDPOINT_TOLERANCE).map(makeWireDiagKey)
  )

  let compileIssue: EditOpIssue | null = null
  const commit = sandbox.transact('预演 AI 局部改图', tx => {
    compileIssue = executeEditOpsInTx(tx, ops, options)
  })

  if (compileIssue !== null) {
    return buildFailedPreview([compileIssue])
  }

  // 一致性检查 1：总图元上限
  if (sandbox.index.byUuid.size > MAX_DOCUMENT_OBJECTS) {
    return buildFailedPreview([
      {
        opIndex: ops.length,
        code: 'OP_CONSISTENCY_ERROR',
        message: `预演后工程图元总数（${sandbox.index.byUuid.size}）超过 ${MAX_DOCUMENT_OBJECTS} 上限`
      }
    ])
  }

  // 一致性检查 2：拦截本批新产生的断链/端点偏离诊断，或涉及 added / changed / removed 的任何导线异常
  const touchedIds = new Set<string>([
    ...(commit?.added ?? []),
    ...(commit?.changed ?? []),
    ...(commit?.removed ?? [])
  ])
  const wireDiagnostics = validateDrawingWireEndpoints(
    sandbox.doc,
    DEFAULT_WIRE_ENDPOINT_TOLERANCE
  ).filter(
    d =>
      !beforeWireDiagKeys.has(makeWireDiagKey(d)) ||
      touchedIds.has(d.wireId) ||
      (d.targetId ? touchedIds.has(d.targetId) : false)
  )

  if (wireDiagnostics.length > 0) {
    const first = wireDiagnostics[0]
    return buildFailedPreview([
      {
        opIndex: ops.length,
        code: 'OP_CONSISTENCY_ERROR',
        targetId: first.wireId,
        message: `拓扑/导线一致性校验未通过（${first.code}）：${first.message}`
      }
    ])
  }

  const added: ChangeSummaryLine[] = []
  const modified: ChangeSummaryLine[] = []
  const removed: ChangeSummaryLine[] = []
  const highlightIds: string[] = []

  if (commit) {
    for (const id of commit.added) {
      const rec = sandbox.index.byUuid.get(id)?.record
      if (!rec) continue
      const name = typeof rec.name === 'string' && rec.name ? rec.name : id
      const kindCn = describeTagCn(rec)
      added.push({
        kind: 'added',
        id,
        tag: String(rec.tag ?? ''),
        name,
        summary: `+ 新增${kindCn} ${id}「${name}」`
      })
      highlightIds.push(id)
    }
    for (const id of commit.changed) {
      if (commit.added.has(id) || commit.removed.has(id)) continue
      const rec = sandbox.index.byUuid.get(id)?.record
      if (!rec) continue
      const name = typeof rec.name === 'string' && rec.name ? rec.name : id
      const kindCn = describeTagCn(rec)
      modified.push({
        kind: 'modified',
        id,
        tag: String(rec.tag ?? ''),
        name,
        summary: `~ 修改${kindCn} ${id}「${name}」`
      })
      highlightIds.push(id)
    }
    for (const id of commit.removed) {
      const prev = beforeRecords.get(id)
      const tag = String(prev?.tag ?? 'Object')
      const name = typeof prev?.name === 'string' && prev.name ? prev.name : id
      const kindCn = prev ? describeTagCn(prev) : '图元'
      removed.push({
        kind: 'removed',
        id,
        tag,
        name,
        summary: `- 删除${kindCn} ${id}「${name}」`
      })
    }
  }

  return {
    ok: true,
    added,
    modified,
    removed,
    highlightIds,
    issues: [],
    nextDoc: sandbox.doc
  }
}

/**
 * 校验并原子提交 EditOp 列表到真实 DocStore（与 DSL 共用同一撤销栈，一次性落盘为 1 条历史记录，按 1 次 undo 完整还原）。
 * 任一条校验失败则整批拒绝，原 store.doc 与 historyDepth 均保持 0 改动。
 */
export function applyEditOps(
  store: DocStore,
  ops: readonly EditOp[],
  options: ApplyEditOpsOptions = {}
): EditOpsApplyResult {
  const preview = previewEditOps(store.doc, ops, options)
  if (!preview.ok) {
    return { ...preview, commit: null }
  }

  const label = options.label ?? `AI 局部改图（${ops.length} 项操作）`
  const commit = store.transact(
    label,
    tx => {
      const issue = executeEditOpsInTx(tx, ops, options)
      if (issue) throw new Error(issue.message)
    },
    { derive: [wireEndpointSyncHook, anchorSyncHook] }
  )

  return {
    ...preview,
    nextDoc: store.doc,
    commit
  }
}
