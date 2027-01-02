/*
 * @Description: 绘制线段
 * @Author: ldx
 * @Date: 2023-12-09 10:21:06
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 15:07:03
 */
import type { StopId } from '#core/doc/types'
import { canonicalizeDraftObject, insertRecordsCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { hasRoom } from '../design'
import type { EditorView } from '../editorTypes'
import ToolBase from './toolBase'
import globalConfig from '@/dxEditor/config'
import { Text } from '@/dxCanvas'
import { getClosestTimesVal } from '@/dxEditor/utils'
import { EditorEvent, PointerEvent } from '@/dxEditor/event'
import { IPointerEvent } from '@/dxCanvas/event'
export default class ToolDrawText extends ToolBase {
  readonly type = 'drawText'
  private createdText: Text | null = null
  private stop?: StopId

  constructor(editor: EditorView) {
    super(editor)
  }

  onTap = (event: PointerEvent) => {
    if (!hasRoom(this.editor)) return
    const { clientX, clientY } = event.origin as IPointerEvent
    const worldPoint = this.editor.tree.getWorldByClient(clientX, clientY)
    const x = getClosestTimesVal(worldPoint.x, globalConfig.moveSize)
    const y = getClosestTimesVal(worldPoint.y, globalConfig.moveSize)
    const draft = new Text({
      position: [x, y - 1],
      text: '',
      style: {
        fontSize: 12,
        fillStyle: '#000',
        textAlign: 'left',
        textBaseline: 'top'
      },
      hoverStyle: {
        fillStyle: '#ff0000'
      },
      selectStyle: {
        fillStyle: '#ff0000'
      }
    })
    const rec = canonicalizeDraftObject(draft)
    draft.destroy()
    const host = getCommandHost(this.editor)
    this.stop = host.beginStop()
    insertRecordsCommand(host, [rec], { label: '添加', interactive: true })
    const live = host.getLiveNode(rec.uuid)
    if (!(live instanceof Text)) {
      host.rollbackStop(this.stop)
      this.stop = undefined
      return
    }
    this.createdText = live
    this.editor.guideline.visible = false
    this.editor.selector.openInnerEditor(live)
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
  }

  onCloseInnerEditor = (event: EditorEvent) => {
    const text = this.createdText
    const stop = this.stop
    this.createdText = null
    this.stop = undefined
    if (text && stop !== undefined) {
      const host = getCommandHost(this.editor)
      const current = host.getLiveNode(text.uuid)
      const content = current instanceof Text ? current.getText() : text.getText()
      if (event.cancel || !content.trim()) {
        this.editor.selector.cancel()
        host.rollbackStop(stop)
      } else {
        host.squashStop(stop, '添加', [text.uuid])
      }
    }
    this.editor.tree?.render?.()
    this.editor.tool.setActiveTool('operationGraph')
  }

  active() {
    this.editor.guideline.visible = true
    this.editor.selector.hittable = false
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap);
    this.editor.addEventListener(EditorEvent.CLOSEINNEREDIT, this.onCloseInnerEditor)
  }
  inactive() {
    this.editor.guideline.visible = false
    this.editor.selector.hittable = true
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap);
    this.editor.removeEventListener(EditorEvent.CLOSEINNEREDIT, this.onCloseInnerEditor)
  }
}
