import type { EditorView } from './index'
import type { Object2D } from '@dx/canvas'
import { assertObjectCount, migrateNumericStyles } from '@/monitor/document'
import { visitObjects } from '@/monitor/validation'

/** A gesture may temporarily draw on the design layer. Only committed shapes
 * can enter history, the selection or the clipboard. */
export function pendingShape(editor: EditorView) {
  const tool = editor.tool?.activeTool
  return tool && ('wire' in tool ? tool.wire : 'busbar' in tool ? tool.busbar
    : 'rect' in tool ? tool.rect : 'ellipse' in tool ? tool.ellipse : null)
}

export function designChildren(editor: EditorView) {
  const preview = pendingShape(editor)
  return preview ? editor.tree.children.filter(item => item !== preview) : editor.tree.children
}

/** Reject before typing or starting a gesture, including the child of a label. */
export function hasRoom(editor: EditorView, extra = 1) {
  try {
    const inactiveCount = typeof editor.getInactiveObjectCount === 'function' ? editor.getInactiveObjectCount() : 0
    assertObjectCount(designChildren(editor), extra + inactiveCount)
    return true
  } catch (error) {
    editor.reportError((error as Error).message + '，请先移除部分图形')
    return false
  }
}

export function snapshotChildren(objects: Object2D[], editingId?: string) {
  const children = objects.map(item => item.toJSON())
  visitObjects(children, item => {
    migrateNumericStyles(item)
    // The final vertices are in points. Pointer buffers become stale on transforms.
    if (item.tag === 'Line' && item.userData) {
      delete item.userData._points
      delete item.userData._movePoints
    }
    if (editingId && item.uuid === editingId) delete item.visible
  })
  return children
}
