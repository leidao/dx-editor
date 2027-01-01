import type { StopId } from '#core/doc/types'
import { IPointerEvent, Rect, Vector2 } from '@/dxCanvas'
import {
  canonicalizeDraftObject,
  insertRecordsCommand,
  updateNodesCommand
} from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { DragEvent, KeyEvent, PointerEvent } from '@/dxEditor/event'
import globalConfig from '@/dxEditor/config'
import { getClosestTimesVal } from '@/dxEditor/utils'
import ToolBase from './toolBase'
import { hasRoom } from '../design'
import type { EditorView } from '@/dxEditor'
import { emptyTable, type DrawingTable } from '@/dxCanvas/objects/drawingTable'

export type TablePlacement = { name: string, table: DrawingTable }

export default class ToolDrawRect extends ToolBase {
  readonly type: string
  private start = new Vector2()
  private rect: Rect | null = null
  private stop?: StopId
  private placement?: TablePlacement
  private ghost?: Rect

  get hint() {
    const cells = this.placement?.table.cells
    if (cells) return `${cells.length} 行 × ${cells[0].length} 列　单击放置或拖出范围　Esc 取消`
  }

  constructor(editor: EditorView, private table = false) {
    super(editor)
    this.type = table ? 'drawTable' : 'drawRect'
  }

  private createRect() {
    return new Rect({
      name: this.placement?.name ?? '矩形', position: this.start.toArray(),
      style: this.table ? { fillStyle: '#ffffff', strokeStyle: '#516b89', lineWidth: 1 }
        : { fillStyle: '#d9d9d9', strokeStyle: '#666', lineWidth: 1 },
      userData: this.placement ? { table: this.placement.table } : {}
    })
  }

  onTap = () => {
    if (!this.table || !hasRoom(this.editor)) return
    const draft = this.createRect()
    this.defaultSize(draft)
    const rec = canonicalizeDraftObject(draft)
    draft.destroy()
    const host = getCommandHost(this.editor)
    insertRecordsCommand(host, [rec], { label: '添加' })
    const live = host.getLiveNode(rec.uuid)
    this.editor.tree?.render?.()
    this.editor.tool.setActiveTool('operationGraph')
    if (this.table && live?.parent === this.editor.tree) this.editor.selector.select(live)
  }

  private point(event: PointerEvent | DragEvent) {
    const { clientX, clientY } = event.origin as IPointerEvent
    const point = this.editor.tree.getWorldByClient(clientX, clientY)
    const step = globalConfig.moveSize
    return new Vector2(getClosestTimesVal(point.x, step), getClosestTimesVal(point.y, step))
  }

  private defaultSize(rect: Rect) {
    const cells = this.placement!.table.cells
    rect.setRect(cells[0].length * 120, cells.length * 32)
  }

  private onMove = (event: PointerEvent) => {
    if (!this.ghost || this.rect) return
    this.ghost.visible = true
    this.ghost.position.copy(this.point(event))
    this.editor.sky.render()
  }

  private hideGhost = () => {
    if (!this.ghost) return
    this.ghost.visible = false
    this.editor.sky.render()
  }

  onDown = (event: PointerEvent) => {
    this.hideGhost()
    this.start.copy(this.point(event))
  }

  onDragStart = (event: DragEvent) => {
    if (!hasRoom(this.editor)) return
    const draft = this.createRect()
    const rec = canonicalizeDraftObject(draft)
    draft.destroy()
    const host = getCommandHost(this.editor)
    this.stop = host.beginStop()
    insertRecordsCommand(host, [rec], { label: '添加', interactive: true })
    const live = host.getLiveNode(rec.uuid)
    if (!(live instanceof Rect)) {
      host.rollbackStop(this.stop)
      this.stop = undefined
      return
    }
    this.rect = live
    this.onDrag(event)
  }

  onDrag = (event: DragEvent) => {
    if (!this.rect) return
    const end = this.point(event)
    const rawW = end.x - this.start.x
    const rawH = end.y - this.start.y
    const posX = rawW < 0 ? this.start.x + rawW : this.start.x
    const posY = rawH < 0 ? this.start.y + rawH : this.start.y
    const width = Math.abs(rawW)
    const height = Math.abs(rawH)
    updateNodesCommand(
      getCommandHost(this.editor),
      [{ uuid: this.rect.uuid, patch: { position: [posX, posY], width, height } }],
      { label: '添加', interactive: true }
    )
    this.editor.tree?.render?.()
  }

  onDragEnd = (event: DragEvent) => {
    if (!this.rect) return
    this.onDrag(event)
    const rect = this.rect
    const stop = this.stop
    this.rect = null
    this.stop = undefined
    const host = getCommandHost(this.editor)
    if (Math.abs(rect.width) < 1 || Math.abs(rect.height) < 1) {
      if (stop !== undefined) host.rollbackStop(stop)
      this.editor.tool.setActiveTool('operationGraph')
      this.editor.tree?.render?.()
      return
    }
    if (stop !== undefined) host.squashStop(stop, '添加', [rect.uuid])
    this.editor.tree?.render?.()
    this.editor.tool.setActiveTool('operationGraph')
    if (this.table && rect.parent === this.editor.tree) this.editor.selector.select(rect)
  }

  onKeydown = (event: KeyEvent) => {
    if ((event.origin as KeyboardEvent).code === 'Escape') this.editor.tool.setActiveTool('operationGraph')
  }

  active(placement?: TablePlacement) {
    if (this.table) {
      this.placement = placement ?? { name: '表格', table: emptyTable() }
      this.ghost = this.createRect()
      this.defaultSize(this.ghost)
      this.ghost.style.strokeStyle = '#1767dd'
      this.ghost.style.fillStyle = 'rgba(235,244,255,0.66)'
      this.ghost.visible = false
      this.editor.sky.add(this.ghost)
      this.editor.domElement.addEventListener('pointerleave', this.hideGhost)
      this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    }
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.addEventListener(PointerEvent.DOWN, this.onDown)
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(DragEvent.START, this.onDragStart)
    this.editor.addEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.addEventListener(DragEvent.END, this.onDragEnd)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }

  inactive() {
    if (this.ghost) {
      this.editor.sky.remove(this.ghost)
      this.ghost = this.placement = undefined
      this.editor.domElement.removeEventListener('pointerleave', this.hideGhost)
      this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    }
    if (this.stop !== undefined) {
      getCommandHost(this.editor).rollbackStop(this.stop)
      this.stop = undefined
    }
    this.rect = null
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.tree.render()
    this.editor.removeEventListener(PointerEvent.DOWN, this.onDown)
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(DragEvent.START, this.onDragStart)
    this.editor.removeEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.removeEventListener(DragEvent.END, this.onDragEnd)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }
}
