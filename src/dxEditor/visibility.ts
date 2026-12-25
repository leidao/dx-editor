import { Bounds, Box, Group, type Object2D } from '@/dxCanvas'
import { hasInk } from '@/monitor/ink'

type EditingEditorLike = {
  selector?: {
    editing?: boolean
    single?: boolean
    list?: Object2D[]
  }
}

/** 提取当前正处于 TextEditInner 内联文字编辑态（临时隐藏原 Text 节点）的目标文本 UUID */
export function getEditingTextUuid(editor?: EditingEditorLike | null): string | undefined {
  if (!editor?.selector?.editing || !editor.selector.single) return undefined
  const current = editor.selector.list?.[0]
  if (!current) return undefined
  const text = current instanceof Box ? current.children[0] : current
  return text?.uuid
}

/** 沿 parent 链向上检查直至 root，任一祖先或自身 visible === false 即判定不可见（内联编辑中的临时隐藏文本除外） */
export function isVisibleInTree(
  node: Object2D | null | undefined,
  root?: Object2D | null,
  editingUuid?: string | null
): boolean {
  if (!node) return false
  for (let cur: Object2D | undefined = node; cur && cur !== root; cur = cur.parent) {
    if (!cur.visible && cur.uuid !== editingUuid) return false
  }
  return true
}

function finiteBounds(bounds: Bounds): Bounds | undefined {
  return Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.minY) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.maxY) &&
    bounds.minX <= bounds.maxX &&
    bounds.minY <= bounds.maxY
    ? bounds
    : undefined
}

function hasBoxFrame(node: Box): boolean {
  const style = node.style
  return style.globalAlpha !== 0 && (hasInk(style.fillStyle) || hasInk(style.strokeStyle))
}

function subtreeVisibleBounds(node: Object2D, editingUuid?: string | null): Bounds | undefined {
  if (!node.visible && node.uuid !== editingUuid) return undefined

  if (node instanceof Box) {
    if (hasBoxFrame(node)) return finiteBounds(node.bounds)
    for (const child of node.children) {
      if (subtreeVisibleBounds(child, editingUuid)) return finiteBounds(node.bounds)
    }
    return undefined
  }

  if (node instanceof Group) {
    const result = new Bounds()
    for (const child of node.children) {
      const childBounds = subtreeVisibleBounds(child, editingUuid)
      if (childBounds) result.include(childBounds)
    }
    return finiteBounds(result)
  }

  return finiteBounds(node.bounds)
}

/** 递归计算节点可见子树的世界包围盒（不改动底层 Group.bounds，且兼容 TextEditInner 临时隐藏文字的 Box 外框测量） */
export function visibleBounds(
  node: Object2D | null | undefined,
  root?: Object2D | null,
  editingUuid?: string | null
): Bounds | undefined {
  if (!node || !isVisibleInTree(node, root, editingUuid)) return undefined
  return subtreeVisibleBounds(node, editingUuid)
}

/** 批量提取列表中全部可见图元的有效世界包围盒，供全图适配与标尺遮罩安全消费 */
export function collectVisibleBoundsNodes(
  list: readonly Object2D[],
  root?: Object2D | null,
  editingUuid?: string | null
): Array<{ bounds: Bounds }> {
  const result: Array<{ bounds: Bounds }> = []
  for (const item of list) {
    const bounds = visibleBounds(item, root, editingUuid)
    if (bounds) result.push({ bounds })
  }
  return result
}
