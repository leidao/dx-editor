/*
 * @Description: 放置剪贴板图形
 * @Author: ldx
 * @Date: 2023-12-09 10:21:06
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-07 09:44:57
 */
import type { EditorView } from '../editorTypes'
import ToolBase from './toolBase'
import { getClosestTimesVal } from '@/dxEditor/utils'
import globalConfig from '@/dxEditor/config'
import { IPointerEvent, Vector2, type Object2D } from '@dx/canvas'
import { canonicalizeDraftObjects, insertRecordsCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { EditorEvent, KeyEvent, PointerEvent } from '../event'
import { remapCopiedLabelAnchors, remapWireConnections } from '@/shared/wireConnections'
import { assertAppend } from '@/monitor/document'
/** 放置剪贴板图形 */
export default class ToolPasteGraph extends ToolBase {
  readonly type = 'pasteGraph'
  previewOrigin = new Vector2()

  constructor(editor: EditorView) {
    super(editor)
  }
  onTap = (event?: PointerEvent) => {
    const { position, children } = this.editor.pasteData
    if (children.length === 0) return
    if (event?.origin) this.onMove(event)
    const siblings = this.editor.tree.children
    const front = siblings[siblings.length - 1]?.index ?? 0
    const placed = children.map(child => {
      const element = child.clone()
      element.index = front
      element.position.add(position)
      return element
    })
    remapWireConnections(children, placed)
    remapCopiedLabelAnchors(children, placed)
    const records = canonicalizeDraftObjects(placed)
    for (const draft of placed) draft.destroy()
    try {
      const host = getCommandHost(this.editor)
      assertAppend(this.editor.docStore ? this.editor.docStore.doc : this.editor.getDocument(), records)
      insertRecordsCommand(host, records, { label: '添加' })
      const liveNodes = records
        .map(r => host.getLiveNode(r.uuid))
        .filter((n): n is Object2D => Boolean(n))
      this.editor.selector.select(...liveNodes)
    } catch (error) {
      this.editor.tool.setActiveTool('operationGraph')
      this.editor.reportError?.('无法粘贴，请检查原图并重新复制。' + (error as Error).message)
      return
    }
    this.editor.dispatchEvent(EditorEvent.PASTE_CHANGE, new EditorEvent('paste'))
    this.editor.tool.setActiveTool('operationGraph')
  }
  onMove = (event: PointerEvent) => {
    const {clientX,clientY} = event.origin as IPointerEvent
    const pagePoint = this.editor.tree.getWorldByClient(clientX,clientY)
    const px = pagePoint.x - this.previewOrigin.x
    const py = pagePoint.y - this.previewOrigin.y
    const x = getClosestTimesVal(px, globalConfig.moveSize)
    const y = getClosestTimesVal(py, globalConfig.moveSize)
    this.editor.pasteData.position.set(x,y)
    this.editor.sky.render()
  }
  onKeydown = (event: KeyEvent) => {
    const { code } = event.origin as KeyboardEvent
    switch (code) {
      case 'Escape':
        this.editor.tool.setActiveTool('operationGraph')
        break;
      default:
        break;
    }
  }

  active() {
    this.editor.sky.add(this.editor.pasteData)
    const { x, y } = this.editor.pasteData.bounds
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.editor.reportError('剪贴板没有可放置的图形，请重新复制')
      this.editor.tool.setActiveTool('operationGraph')
      return
    }
    this.previewOrigin.set(x, y)
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }
  inactive() {
    this.editor.sky.remove(this.editor.pasteData)
    this.editor.pasteData.position.set(0,0)
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }

}
