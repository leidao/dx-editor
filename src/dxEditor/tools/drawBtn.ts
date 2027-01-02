/*
 * @Description: 绘制按钮
 * @Author: ldx
 * @Date: 2023-12-09 10:21:06
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 17:42:04
 */
import type { EditorView } from '../editorTypes'
import ToolBase from './toolBase'
import globalConfig from '@/dxEditor/config'
import { canonicalizeDraftObject, insertRecordsCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { getClosestTimesVal } from '@/dxEditor/utils'
import { KeyEvent, PointerEvent } from '@/dxEditor/event'
import { Group, IPointerEvent, Text } from '@/dxCanvas'
import { Box } from '@/dxCanvas/objects/Box'
import { hasRoom } from '../design'
export default class ToolDrawBtn extends ToolBase {
  readonly type = 'drawBtn'
  btn: Group | null = null


  constructor(editor: EditorView) {
    super(editor)
  }

  onTap = (event: PointerEvent) => {
    if (!hasRoom(this.editor, 2)) return
    const { clientX, clientY } = event.origin as IPointerEvent
    const worldPoint = this.editor.tree.getWorldByClient(clientX, clientY)
    const x = getClosestTimesVal(worldPoint.x, globalConfig.moveSize)
    const y = getClosestTimesVal(worldPoint.y, globalConfig.moveSize)
    this.btn = new Box({
      position: [x, y],
      cornerRadius: 6,
      padding: [10, 10],
      style: {
        fillStyle: '#32cd79',
      },
      hoverStyle: {
        fillStyle: '#ff0000',
      },
      selectStyle: {
        fillStyle: '#ff0000',
      },
      name: '按钮',
      hitChildren: false,
    })
    const text = new Text({
      text: 'Text',
      style: {
        fontSize: 16,
        fontWeight: 700,
        fillStyle: '#000',
        textAlign: 'center',
        textBaseline: 'middle'
      },
      hittable: false,
    })
    this.btn.add(text)
    const rec = canonicalizeDraftObject(this.btn)
    this.btn.destroy()
    const host = getCommandHost(this.editor)
    insertRecordsCommand(host, [rec], { label: '添加' })
    this.btn = (host.getLiveNode(rec.uuid) as Group | undefined) ?? null
    this.editor.tree?.render?.()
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
    this.editor.guideline.visible = true
    this.editor.selector.hittable = false
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }
  inactive() {
    this.editor.guideline.visible = false
    this.editor.selector.hittable = true
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }
}

