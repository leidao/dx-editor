import { Group, type IObject, type Object2D } from '@dx/canvas'
import { assertFileSize, normalizeDocument } from '@/monitor/document'
import { visitObjects } from '@/monitor/validation'
import { poseFromMatrix } from './affine'
import { canonicalizeDraftObject } from './commands/editorCommands'
import { getCommandHost } from './commands/runtime'
import type { EditorView } from './index'

function selection(editor: EditorView) {
  const items = editor.selector.list
  if (
    editor.suspended ||
    editor.downing ||
    editor.selector.editing ||
    (editor.tool.activeTool && editor.tool.activeTool.type !== 'operationGraph')
  ) {
    throw new Error('请先结束当前操作，再调整组合')
  }
  const parent = items[0]?.parent
  if (!parent || items.some(item => item.parent !== parent)) {
    throw new Error('请选择同一层级、同一个父组下的图形')
  }
  for (let node: Group | undefined = parent; node !== editor.tree; node = node.parent) {
    if (!node || node.tag !== 'Group' || !node.hitChildren || !node.visible || node.locked || !node.hittable) {
      throw new Error('当前父组无法编辑，请先检查图层的可见性和锁定状态')
    }
  }
  const selected = new Set(items)
  const roots = parent.children.filter(node => selected.has(node))
  if (
    roots.length !== items.length ||
    roots.some(node => node.locked || !node.visible || !node.editable || !node.hittable || !node.enableCamera)
  ) {
    throw new Error('请选择可见、未锁定并允许编辑的图形')
  }
  const first = parent.children.indexOf(roots[0])
  if (parent.children[first + roots.length - 1] !== roots[roots.length - 1]) {
    throw new Error('请选择图层中相邻的对象，避免组合后遮挡顺序变化')
  }
  return { parent, first, roots }
}

/** 兼容既有单测导出的离线替换预检函数 */
export function checkReplacement(
  editor: EditorView,
  parent: Group,
  first: number,
  count: number,
  replacements: IObject[]
) {
  const candidate = structuredClone(editor.getDocument())
  let siblings = parent === editor.tree ? candidate.children : undefined
  if (!siblings) {
    visitObjects(candidate.children, node => {
      if (node.uuid === parent.uuid) siblings = node.children
    })
  }
  if (!siblings || siblings[first]?.uuid !== parent.children[first]?.uuid) {
    throw new Error('图层已变化，请重新选择')
  }
  siblings.splice(first, count, ...replacements)
  assertFileSize(JSON.stringify(candidate))
  normalizeDocument(candidate)
}

export function groupSelection(editor: EditorView) {
  try {
    if (editor.selector.list.length < 2) throw new Error('请至少选择两个图形进行组合')
    const { parent, first, roots } = selection(editor)
    const host = getCommandHost(editor)
    const parentUuid = parent === editor.tree ? null : parent.uuid
    const draftGroup = new Group({ name: '组合', index: roots[0].index })
    const emptyGroup = canonicalizeDraftObject(draftGroup)
    const groupUuid = emptyGroup.uuid
    draftGroup.destroy()
    host.transact(
      '组合图形',
      tx => {
        tx.insert(emptyGroup, { parentUuid, index: first })
        for (let i = 0; i < roots.length; i++) {
          tx.reorder(roots[i].uuid, i, groupUuid)
        }
      },
      { rethrow: true, focusUuids: [groupUuid] }
    )
    const liveGroup = host.getLiveNode(groupUuid)
    if (liveGroup) editor.selector.select(liveGroup)
    editor.render?.()
  } catch (error) {
    editor.reportError((error as Error).message)
  }
}

function checkGroup(group: Object2D): asserts group is Group {
  if (!(group instanceof Group) || group.tag !== 'Group' || !group.hitChildren) {
    throw new Error('只能拆开普通组合，标签和整体图元不能拆开')
  }
  if (!group.children.length) throw new Error('空组合没有可拆开的内容')
  if (group.userData.bindings?.length || group.userData.widget) {
    throw new Error('组合有独立绑定规则，请先移除或转移到子图形')
  }
  if ([group.style, group.hoverStyle, group.selectStyle].some(style => Object.keys(style).length)) {
    throw new Error('组合有独立样式，请先调整样式再拆开')
  }
  if (group.userData.entityId) {
    let inherited = false
    group.traverse(node => {
      if (node !== group && node.userData.entityId === group.userData.entityId) inherited = true
    })
    if (!inherited) throw new Error('请先将组合关联的设备绑定到子图形，避免丢失设备关联')
  }
}

export function ungroupSelection(editor: EditorView) {
  try {
    if (editor.selector.list.length !== 1) throw new Error('请选择一个普通组合')
    const { parent, first, roots: [group] } = selection(editor)
    checkGroup(group)
    const children = group.children.slice()
    const poses = children.map(item => poseFromMatrix(group.matrix.multiply(item.matrix)))
    const lower = parent.children[first - 1]?.index ?? -Infinity
    const upper = parent.children[first + 1]?.index ?? Infinity
    const keep = children[0].index >= lower && children[children.length - 1].index <= upper
    const nextIndices = children.map(item => (keep ? item.index : group.index))
    const host = getCommandHost(editor)
    const parentUuid = parent === editor.tree ? null : parent.uuid
    const childUuids = children.map(c => c.uuid)

    host.transact(
      '取消组合',
      tx => {
        for (let i = 0; i < children.length; i++) {
          const pose = poses[i]
          tx.update(children[i].uuid, {
            position: [pose.position[0], pose.position[1]],
            scale: [pose.scale[0], pose.scale[1]],
            rotate: pose.rotate,
            index: nextIndices[i]
          })
          tx.reorder(children[i].uuid, first + i, parentUuid)
        }
        tx.remove(group.uuid)
      },
      { rethrow: true, focusUuids: childUuids }
    )
    editor.selector.select(...children)
    editor.render?.()
  } catch (error) {
    editor.reportError((error as Error).message)
  }
}
