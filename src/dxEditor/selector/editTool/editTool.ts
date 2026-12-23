/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-09-27 16:04:35
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 18:00:04
 */

import { EditToolCreator } from "./EditToolCreator"
import { DragEvent, EditorEvent } from '../../event'
// import EditSelect from "./editSelect"
import { Object2D } from "@/dxCanvas";
import { EditorView } from "@/dxEditor";
import { translateWorld } from '../../transform'

export default class EditTool {
  public get tag() { return 'EditTool' }
  static registerEditTool() {
    EditToolCreator.register(this)
  }
  editBoxMap = new Map()
  // moveData = { x: 0, y: 0 }
  constructor(public editor: EditorView) { }
  /** 元素移动 */
  onDrag(event: DragEvent) {
    const coord = this.editor.tree.getWorldLenByPage(event.moveX, event.moveY)
    if (event.target) translateWorld(event.target, coord.x, coord.y)
  }
  onDragEnd(event: DragEvent) {
    event.target?.computeBoundsBox(true)
  }
  onHoverEnter(event: EditorEvent) {
    const element = event.target as Object2D
    this.editor.cursor.setCursor('move')
    if (this.editor.selector.leafList.has(element)) return
    element.state = 'hoverEnter'
    this.updateEditBox(element)
  }
  onHover(_event: EditorEvent) {
    // ew-resize 'ns-resize'
  }
  onHoverLeave(event: EditorEvent) {
    const element = event.target as Object2D
    this.editor.cursor.setCursor('auto')
    if (this.editor.selector.leafList.has(element)) return
    element.state = 'hoverLeave'
    this.updateEditBox(element)
  }

  onSelect(event: EditorEvent) {
    const element = event.target as Object2D
    this.editor.cursor.setCursor('move')
    element.state = 'select'
    this.updateEditBox(element)

  }
  onUnSelect(event: EditorEvent) {
    const element = event.target as Object2D
    this.editor.cursor.setCursor('auto')
    element.state = 'none'
    this.updateEditBox(element)
  }
  updateEditBox(_element: Object2D) {
    // 悬停/选中态仅影响图元外观，不改变拓扑或几何，严禁触发全图平行车道/跳弧重算
    if (typeof this.editor.renderTreeVisualOnly === 'function') {
      this.editor.renderTreeVisualOnly()
    } else {
      this.editor.tree.render()
    }
  }
}
