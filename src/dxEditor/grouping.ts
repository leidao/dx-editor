import { Group, type IObject, type Object2D } from '@/dxCanvas'
import { assertFileSize, normalizeDocument } from '@/monitor/document'
import { visitObjects } from '@/monitor/validation'
import type { EditorView } from './index'
import { poseFromMatrix } from './affine'
import { applyPose } from './transform'
import { EditorEvent } from './event'

function selection(editor: EditorView) {
  const items = editor.selector.list
  if (editor.suspended || editor.downing || editor.selector.editing ||
    (editor.tool.activeTool && editor.tool.activeTool.type !== 'operationGraph')) {
    throw new Error('请先结束当前操作，再调整组合')
  }
  const parent = items[0]?.parent
  if (!parent || items.some(item => item.parent !== parent)) throw new Error('请选择同一层级、同一个父组下的图形')
  for (let node: Group | undefined = parent; node !== editor.tree; node = node.parent) {
    if (!node || node.tag !== 'Group' || !node.hitChildren || !node.visible || node.locked || !node.hittable) {
      throw new Error('当前父组无法编辑，请先检查图层的可见性和锁定状态')
    }
  }
  const selected = new Set(items)
  const roots = parent.children.filter(node => selected.has(node))
  if (roots.length !== items.length || roots.some(node => node.locked || !node.visible || !node.editable || !node.hittable || !node.enableCamera)) {
    throw new Error('请选择可见、未锁定并允许编辑的图形')
  }
  const first = parent.children.indexOf(roots[0])
  if (parent.children[first + roots.length - 1] !== roots[roots.length - 1]) {
    throw new Error('请选择图层中相邻的对象，避免组合后遮挡顺序变化')
  }
  return { parent, first, roots }
}

/** Validate a detached, complete project before changing parent pointers.
 * Wires can have targets on either side of the group boundary. */
export function checkReplacement(editor: EditorView, parent: Group, first: number, count: number, replacements: IObject[]) {
  const candidate = editor.getDocument()
  let siblings = parent === editor.tree ? candidate.children : undefined
  if (!siblings) visitObjects(candidate.children, node => {
    if (node.uuid === parent.uuid) siblings = node.children
  })
  if (!siblings || siblings[first]?.uuid !== parent.children[first]?.uuid) throw new Error('图层已变化，请重新选择')
  siblings.splice(first, count, ...replacements)
  assertFileSize(JSON.stringify(candidate))
  normalizeDocument(candidate)
}

function commit(editor: EditorView, parent: Group, order: Object2D[], targets: Object2D[], historyLabel: string) {
  // add() sorts ties by insertion order. Restore the replaced slot in case
  // subsequent siblings had the same index as the new items.
  parent.children = order
  editor.selector.select(...targets)
  editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: targets, historyLabel }))
  editor.render()
}

export function groupSelection(editor: EditorView) {
  try {
    if (editor.selector.list.length < 2) throw new Error('请至少选择两个图形进行组合')
    const { parent, first, roots } = selection(editor)
    const group = new Group({ name: '组合', index: roots[0].index })
    const raw = group.toJSON()
    raw.children = roots.map(item => item.toJSON())
    checkReplacement(editor, parent, first, roots.length, [raw])
    const order = parent.children.slice()
    order.splice(first, roots.length, group)
    parent.remove(...roots)
    group.add(...roots)
    parent.add(group)
    commit(editor, parent, order, [group], '组合图形')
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
    // Keep the old child indices whenever they still fit between the neighbors.
    const lower = parent.children[first - 1]?.index ?? -Infinity
    const upper = parent.children[first + 1]?.index ?? Infinity
    const keep = children[0].index >= lower && children[children.length - 1].index <= upper
    const raw = children.map((item, i) => ({
      ...item.toJSON(), ...poses[i], index: keep ? item.index : group.index
    }))
    checkReplacement(editor, parent, first, 1, raw)
    const order = parent.children.slice()
    order.splice(first, 1, ...children)
    parent.remove(group)
    group.clear()
    children.forEach((item, i) => {
      item.index = raw[i].index
      applyPose(item, poses[i])
    })
    parent.add(...children)
    commit(editor, parent, order, children, '取消组合')
  } catch (error) {
    editor.reportError((error as Error).message)
  }
}
