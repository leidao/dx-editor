import type { StopId } from '#core/doc/types'
import { Ellipse, IPointerEvent, Vector2 } from '@/dxCanvas'
import {
  canonicalizeDraftObject,
  insertRecordsCommand,
  updateNodesCommand
} from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { DragEvent, KeyEvent, PointerEvent } from '@/dxEditor/event'
import type { EditorView } from '@/dxEditor'
import globalConfig from '@/dxEditor/config'
import { getClosestTimesVal } from '@/dxEditor/utils'
import ToolBase from './toolBase'
import { hasRoom } from '../design'

export default class ToolDrawEllipse extends ToolBase {
  readonly type: string
  private start = new Vector2()
  private ellipse: Ellipse | null = null
  private stop?: StopId

  constructor(editor: EditorView, private circle = false) {
    super(editor)
    this.type = circle ? 'drawCircle' : 'drawEllipse'
  }

  private point(event: PointerEvent | DragEvent) {
    const { clientX, clientY } = event.origin as IPointerEvent
    const point = this.editor.tree.getWorldByClient(clientX, clientY)
    const step = globalConfig.moveSize
    return new Vector2(getClosestTimesVal(point.x, step), getClosestTimesVal(point.y, step))
  }

  onDown = (event: PointerEvent) => { this.start.copy(this.point(event)) }

  onDragStart = (event: DragEvent) => {
    if (!hasRoom(this.editor)) return
    const draft = new Ellipse({
      name: this.circle ? '圆' : '椭圆',
      position: this.start.toArray(),
      width: 0,
      height: 0,
      style: { fillStyle: '#d9d9d9', strokeStyle: '#666', lineWidth: 1 }
    })
    const rec = canonicalizeDraftObject(draft)
    draft.destroy()
    const host = getCommandHost(this.editor)
    this.stop = host.beginStop()
    insertRecordsCommand(host, [rec], { label: '添加', interactive: true })
    const live = host.getLiveNode(rec.uuid)
    if (!(live instanceof Ellipse)) {
      host.rollbackStop(this.stop)
      this.stop = undefined
      return
    }
    this.ellipse = live
    this.onDrag(event)
  }

  onDrag = (event: DragEvent) => {
    if (!this.ellipse) return
    const end = this.point(event)
    let width = Math.abs(end.x - this.start.x)
    let height = Math.abs(end.y - this.start.y)
    if (this.circle) width = height = Math.min(width, height)
    const cx = this.start.x + (Math.sign(end.x - this.start.x) * width) / 2
    const cy = this.start.y + (Math.sign(end.y - this.start.y) * height) / 2
    updateNodesCommand(
      getCommandHost(this.editor),
      [{ uuid: this.ellipse.uuid, patch: { position: [cx, cy], width, height } }],
      { label: '添加', interactive: true }
    )
    this.editor.tree?.render?.()
  }

  onDragEnd = (event: DragEvent) => {
    if (!this.ellipse) return
    this.onDrag(event)
    const ellipse = this.ellipse
    const stop = this.stop
    this.ellipse = null
    this.stop = undefined
    const host = getCommandHost(this.editor)
    if (ellipse.width < 1 || ellipse.height < 1) {
      if (stop !== undefined) host.rollbackStop(stop)
    } else if (stop !== undefined) {
      host.squashStop(stop, '添加', [ellipse.uuid])
    }
    this.editor.tree?.render?.()
    this.editor.tool.setActiveTool('operationGraph')
  }

  onKeydown = (event: KeyEvent) => {
    if ((event.origin as KeyboardEvent).code === 'Escape') this.editor.tool.setActiveTool('operationGraph')
  }

  active() {
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.addEventListener(PointerEvent.DOWN, this.onDown)
    this.editor.addEventListener(DragEvent.START, this.onDragStart)
    this.editor.addEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.addEventListener(DragEvent.END, this.onDragEnd)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }

  inactive() {
    if (this.stop !== undefined) {
      getCommandHost(this.editor).rollbackStop(this.stop)
      this.stop = undefined
    }
    this.ellipse = null
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.tree.render()
    this.editor.removeEventListener(PointerEvent.DOWN, this.onDown)
    this.editor.removeEventListener(DragEvent.START, this.onDragStart)
    this.editor.removeEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.removeEventListener(DragEvent.END, this.onDragEnd)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }
}
