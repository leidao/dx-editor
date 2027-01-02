/*
 * @Description:
 * @Author: ldx
 * @Date: 2023-12-09 09:38:54
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-31 16:16:20
 */

import ToolBase from './toolBase'
import { EditorEvent } from '../event'
import type { EditorView } from '../editorTypes'
class ToolManager {
  toolMap = new Map<string, ToolBase>()
  /**
   * keyboard => tool type
   */
  keyboardMap = new Map<string, string>()
  /** 激活的tool */
  activeTool: ToolBase | null = null
  /** 切换选中toolbar */
  setSelectedName?: (toolName: string) => void
  constructor(public editor: EditorView) {}
  /** 注册 */
  register(tool: ToolBase) {
    if (!tool.type) {
      throw new Error(`tool ${tool.type} 属性没有定义`)
    }
    if (this.toolMap.has(tool.type)) {
      console.warn(`tool ${tool.type} 已经被注册过`)
    }
    this.toolMap.set(tool.type, tool)
  }
  /** 取消注册 */
  unRegister(name: string) {
    this.toolMap.delete(name)
  }
 
  /** 设置工具激活 */
  setActiveTool(toolName: string, data?: unknown) {
    const tool = this.toolMap.get(toolName)
    if (!tool) throw new Error(`没有 ${toolName} 对应的工具对象`)

    // The closing text tool still owns its new label. Let its cleanup
    // callback finish before removing its listeners or activating a new tool.
    if (this.editor.selector.editing) this.editor.selector.closeInnerEditor()
    if (toolName !== 'operationGraph') {
      this.editor.clearAiPreviewOverlay?.(true)
    }
    this.activeTool?.inactive()
    this.activeTool = tool
    tool.active(data)
    this.setSelectedName?.(tool.type)
    this.editor.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  }
  getActiveToolName() {
    return this.activeTool?.type
  }
  destroy(){
    this.toolMap.clear()
  }
}
export default ToolManager
