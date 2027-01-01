import { resolveDrawingPages } from '#core/doc/indexBuilder'
import { DEFAULT_MAIN_PAGE_ID, DEFAULT_MAIN_PAGE_NAME, type Commit, type DocStore } from '#core/doc/types'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import type { Drawing, DrawingPage, IObject, Project } from '#core/types'
import type { Object2D } from '@/dxCanvas'
import { SCHEMA_VERSION } from '@/monitor/model'
import { EditorEvent } from '../event'
import type { SceneSync } from '../sceneSync'

function subtreeHasWireOrBusbar(rec: IObject): boolean {
  if (rec.tag === 'Line') {
    const role = getEffectiveLineRole(rec)
    return role === 'wire' || role === 'busbar'
  }
  if (Array.isArray(rec.children)) {
    for (let i = 0; i < rec.children.length; i++) {
      if (subtreeHasWireOrBusbar(rec.children[i])) return true
    }
  }
  return false
}

/** O(k) 判断单次 Commit 是否可能影响任何导线/母线的连接、平行车道、跨线跳弧或路由配置 */
export function commitAffectsWireVisuals(commit: Commit, store: DocStore): boolean {
  if (commit.projectChanged || commit.pagesChanged) return true
  for (let i = 0; i < commit.patches.length; i++) {
    const p = commit.patches[i]
    if (p.op === 'insert' || p.op === 'remove') {
      if (subtreeHasWireOrBusbar(p.node)) return true
    } else if (p.op === 'reorder') {
      const rec = store.index.byUuid.get(p.uuid)?.record
      if (rec && subtreeHasWireOrBusbar(rec)) return true
    } else if (p.op === 'update') {
      const rec = store.index.byUuid.get(p.uuid)?.record
      if (!rec) continue
      if (subtreeHasWireOrBusbar(rec)) return true
      if (rec.tag === 'Img' && (store.index.wiresByDevice.get(p.uuid)?.size ?? 0) > 0) {
        return true
      }
    }
  }
  return false
}

/** 从 EditorView 当前内存页槽与激活树构建初始纯数据 Drawing（兼容原型桩测试） */
export function buildDrawingFromSlots(
  project: Project,
  slots: ReadonlyArray<{ id: string; name: string; children: IObject[] }>,
  activePageId: string,
  activeChildren: IObject[]
): Drawing {
  if (
    slots.length === 0 ||
    (slots.length === 1 &&
      slots[0].id === DEFAULT_MAIN_PAGE_ID &&
      slots[0].name === DEFAULT_MAIN_PAGE_NAME)
  ) {
    return {
      schemaVersion: SCHEMA_VERSION,
      project,
      children: activeChildren
    }
  }
  const resolvedActive = slots.some(s => s.id === activePageId) ? activePageId : slots[0].id
  const pages: DrawingPage[] = slots.map(slot => ({
    id: slot.id,
    name: slot.name,
    children: slot.id === resolvedActive ? activeChildren : slot.children
  }))
  return {
    schemaVersion: SCHEMA_VERSION,
    project,
    children: activeChildren,
    pages,
    activePageId: resolvedActive
  }
}

/** 仅从 DocStore.subscribe 派发供界面组件（图层树、属性栏、吸附缓存失效）监听的只读刷新事件 */
export function emitReadonlyCommitUiEvents(
  dispatch: (type: string, event: EditorEvent) => void,
  sceneSync: SceneSync,
  commit: Commit,
  focusUuids?: readonly string[],
  historyGroup?: symbol
): void {
  const resolveTargets = (ids: Iterable<string>): Object2D[] => {
    const out: Object2D[] = []
    for (const id of ids) {
      const node = sceneSync.getNode(id)
      if (node) out.push(node)
    }
    return out
  }
  if (commit.added.size > 0 && commit.removed.size === 0 && commit.changed.size === 0) {
    const targets = resolveTargets(commit.added)
    dispatch(
      EditorEvent.ADD,
      new EditorEvent('add', {
        target: targets.length === 1 ? targets[0] : targets,
        historyLabel: commit.label,
        historyGroup
      })
    )
    return
  }
  if (commit.removed.size > 0 && commit.added.size === 0 && commit.changed.size === 0) {
    dispatch(
      EditorEvent.REMOVE,
      new EditorEvent('remove', {
        historyLabel: commit.label,
        historyGroup
      })
    )
    return
  }
  const targets = resolveTargets(focusUuids && focusUuids.length > 0 ? focusUuids : commit.changed)
  dispatch(
    EditorEvent.UPDATE,
    new EditorEvent('update', {
      target: targets.length === 1 ? targets[0] : targets.length > 1 ? targets : undefined,
      historyLabel: commit.label,
      historyGroup
    })
  )
}

export { resolveDrawingPages }
