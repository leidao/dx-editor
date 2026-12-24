import { Line, type IPointerEvent } from '@/dxCanvas'
import { EditorEvent, PointerEvent } from '../event'
import { WireSnapMarker } from '../selector/selectionLayer'
import { branchTarget, insertJunction } from '../junction'
import ToolBase from './toolBase'

export default class ToolPlaceJunction extends ToolBase {
  readonly type = 'placeJunction'
  private marker = new WireSnapMarker()

  active() {
    const { editor } = this
    editor.selector.hittable = false
    editor.guideline.visible = true
    editor.sky.add(this.marker)
    editor.domElement.addEventListener('pointerleave', this.hide)
    editor.addEventListener(PointerEvent.MOVE, this.move)
    editor.addEventListener(PointerEvent.TAP, this.tap)
    editor.sky.render()
  }

  private target(event: PointerEvent) {
    const { tree, camera, selector } = this.editor
    const origin = event.origin as IPointerEvent & { shiftKey?: boolean }
    const { clientX, clientY } = origin
    const chosen = selector.single && selector.list[0]
    const connectCrossing = Boolean(origin.shiftKey || this.editor.shiftKey)
    return branchTarget(
      tree,
      tree.getWorldByClient(clientX, clientY),
      8 / camera.zoom,
      chosen instanceof Line ? chosen : undefined,
      { connectCrossing }
    )
  }

  private move = (event: PointerEvent) => {
    const target = this.target(event)
    this.marker.point = 'error' in target ? undefined : target.point
    this.editor.sky.render()
  }

  private hide = () => {
    this.marker.point = undefined
    this.editor.guideline.coord.set(-1, -1)
    this.editor.sky.render()
  }

  private tap = (event: PointerEvent) => {
    const { editor } = this
    const target = this.target(event)
    if ('error' in target) return editor.reportError(target.error)
    let dot
    try {
      dot = insertJunction(editor, target)
    } catch (error) {
      editor.reportError((error as Error).message)
      return
    }
    editor.finishTool()
    editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: dot }))
    if (dot.parent) editor.selector.select(dot)
    editor.render()
  }

  inactive() {
    const { editor } = this
    editor.domElement.removeEventListener('pointerleave', this.hide)
    editor.removeEventListener(PointerEvent.MOVE, this.move)
    editor.removeEventListener(PointerEvent.TAP, this.tap)
    editor.sky.remove(this.marker)
    editor.selector.hittable = true
    editor.guideline.visible = false
    this.hide()
  }
}
