import type { Commit, DocIndex, Patch } from '#core/doc/types'
import { isPlainObject, type IObject } from '#core/types'
import { kindOf } from '@/monitor/references'

const GENERIC_LABELS = new Set(['编辑图形', '更新', 'update', ''])

function inferActionFromPatches(patches: readonly Patch[], explicitLabel?: string): string {
  if (explicitLabel && !GENERIC_LABELS.has(explicitLabel)) return explicitLabel
  if (patches.length > 0 && patches.every(p => p.op === 'insert')) return '添加'
  if (patches.length > 0 && patches.every(p => p.op === 'remove')) return '删除'

  const changedKeys = new Set<string>()
  const changedUserDataKeys = new Set<string>()
  const changedProjectKeys = new Set<string>()
  let hasReorder = false

  for (const p of patches) {
    if (p.op === 'reorder') {
      hasReorder = true
    } else if (p.op === 'update') {
      for (const k of Object.keys(p.changes)) {
        changedKeys.add(k)
        if (k === 'userData' && isPlainObject(p.changes.userData)) {
          for (const uk of Object.keys(p.changes.userData)) changedUserDataKeys.add(uk)
        }
      }
    } else if (p.op === 'updateProject') {
      for (const pk of Object.keys(p.changes)) changedProjectKeys.add(pk)
    }
  }

  if (changedProjectKeys.size > 0 && changedKeys.size === 0 && !hasReorder) {
    if (changedProjectKeys.has('points')) return '编辑测点'
    if (changedProjectKeys.has('entities')) return '编辑设备'
    if (changedProjectKeys.has('sources')) return '编辑数据源'
    if (changedProjectKeys.has('routing')) return '修改连线通道配置'
    if (changedProjectKeys.has('background')) return '修改画布底色'
    return '修改工程信息'
  }
  if (changedUserDataKeys.has('table')) return '编辑表格'
  if (changedUserDataKeys.has('bindings') || changedUserDataKeys.has('entityId')) return '修改数据绑定'
  if (hasReorder || changedKeys.has('index')) return '调整图层'
  if (changedKeys.has('name')) return '重命名'
  if (changedKeys.has('locked')) return '切换锁定'
  if (changedKeys.has('visible')) return '切换显隐'
  if (changedKeys.has('text')) return '编辑文字'
  if (changedKeys.has('rotate')) return '旋转'
  if (
    changedKeys.has('scale') ||
    changedKeys.has('size') ||
    changedKeys.has('width') ||
    changedKeys.has('height')
  ) {
    return '调整尺寸'
  }
  if (changedUserDataKeys.has('connections')) return '修改接线'
  if (changedKeys.has('position')) return '移动'
  if (changedKeys.has('points')) return '调整折点'
  if (changedKeys.has('style') || changedKeys.has('hoverStyle') || changedKeys.has('selectStyle')) {
    return '修改外观'
  }
  return explicitLabel || '编辑图形'
}

function resolveTargetRecord(commit: Commit, index: DocIndex, uuid: string): IObject | undefined {
  const live = index.byUuid.get(uuid)?.record
  if (live) return live
  for (let i = commit.patches.length - 1; i >= 0; i--) {
    const p = commit.patches[i]
    if ((p.op === 'remove' || p.op === 'insert') && p.node.uuid === uuid) return p.node
  }
  return undefined
}

/** 直接从 DocStore 结构化补丁提取中文历史摘要与焦点 UUID 列表（零 Immer 依赖、零画布对象引用驻留） */
export function describeCommit(
  commit: Commit,
  index: DocIndex,
  focusOverride?: readonly string[]
): { label: string; focus: string[] } {
  const baseLabel = inferActionFromPatches(commit.patches, commit.label)
  let focusIds: string[]
  if (focusOverride && focusOverride.length > 0) {
    focusIds = [...focusOverride]
  } else if (commit.added.size > 0 && commit.removed.size === 0) {
    focusIds = [...commit.added]
  } else if (commit.removed.size > 0 && commit.added.size === 0) {
    focusIds = [...commit.removed]
  } else {
    focusIds = [...commit.changed]
  }

  let detail = ''
  if (focusIds.length > 1) {
    detail = `${focusIds.length} 个图形`
  } else if (focusIds.length === 1) {
    const rec = resolveTargetRecord(commit, index, focusIds[0])
    if (rec) detail = rec.name || kindOf(rec)
  }

  return {
    label: detail && !baseLabel.endsWith(detail) ? `${baseLabel} · ${detail}` : baseLabel,
    focus: focusIds
  }
}
