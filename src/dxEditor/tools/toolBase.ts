/*
 * @Description:
 * @Author: ldx
 * @Date: 2023-12-14 16:15:05
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-31 16:16:05
 */

import type { EditorView } from '../editorTypes'
import { EditorEvent } from '../event'

abstract class ToolBase {
  /** 类型 */
  type = 'base'
  get pending() { return false }
  get canRedoPoint() { return false }
  undoPoint() { this.editor.finishTool() }
  redoPoint() {}
  protected pointsChanged() {
    this.editor.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  }
  get hint(): string | undefined { return undefined }
  constructor(public editor: EditorView) {}
  /** 激活 */
  abstract active(data?:any): void
  /** 失活 */
  abstract inactive(): void
  /** 禁止切换tool */
  // get enableSwitchTool(){
  //   return this.editor.selector.dragging 
  // }
}

export default ToolBase
