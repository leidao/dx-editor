import { Line, type IPointerEvent } from '@/dxCanvas'
import { drawingNames, MAX_CURVE_KNOTS, type PathKind, type PathPoint } from '@/dxCanvas/objects/drawingPath'
import type { EditorView } from '@/dxEditor'
import { canonicalizeDraftObject, insertRecordsCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { DragEvent, KeyEvent, PointerEvent } from '../event'
import { hasRoom } from '../design'
import { getClosestTimesVal } from '../utils'
import config from '../config'
import ToolBase from './toolBase'

const types = { straight: 'drawStraight', arc: 'drawArc', curve: 'drawCurve' }
const distance = (a: PathPoint, b: PathPoint) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Reduce nearly collinear pen samples, retaining the last point of the stroke.
function appendSample(points: PathPoint[], next: PathPoint, step: number) {
  const end = points.at(-1)!
  if (distance(end, next) < step) return
  const prev = points.at(-2)
  if (prev && (distance(prev, end) + distance(end, next) - distance(prev, next) < step * 0.02)) {
    points.pop()
  }
  if (points.length === MAX_CURVE_KNOTS) points.pop()
  points.push(next)
}

export default class ToolDrawPath extends ToolBase {
  readonly type: string
  private start?: PathPoint
  private anchors: PathPoint[] = []
  private undone: PathPoint[] = []
  private preview?: Line
  private sketch = false
  private lastTap = 0

  constructor(editor: EditorView, private kind: PathKind) {
    super(editor)
    this.type = types[kind]
  }

  get pending() { return !!this.preview }
  get canRedoPoint() { return this.undone.length > 0 }

  undoPoint() {
    if (this.anchors.length < 2) return this.editor.finishTool()
    this.undone.push(this.anchors.pop()!)
    this.refreshPoints()
  }
  redoPoint() {
    const point = this.undone.pop()
    if (!point) return
    this.anchors.push(point)
    this.refreshPoints()
  }
  private refreshPoints() {
    this.lastTap = 0
    this.show(this.kind === 'arc' && this.anchors.length === 2
      ? [this.anchors[0], this.anchors[0], this.anchors[1]] : this.anchors)
    this.pointsChanged()
  }
  get hint() {
    if (this.kind === 'arc' && this.anchors.length === 2) return '单击弧上点确定弯曲方向和弧度　Esc 取消'
    if (this.kind === 'curve' && this.anchors.length) return '单击加点　双击或 Enter 完成　Esc 取消'
  }

  private point(event: DragEvent | PointerEvent, free = false): PathPoint {
    const { clientX, clientY, shiftKey } = event.origin as IPointerEvent
    const p = this.editor.tree.getWorldByClient(clientX, clientY)
    if (free) return [p.x, p.y]
    const x = getClosestTimesVal(p.x, config.moveSize), y = getClosestTimesVal(p.y, config.moveSize)
    if (this.kind !== 'straight' || !shiftKey || !this.anchors.length) return [x, y]
    const [a, b] = this.anchors[0]
    const dx = x - a, dy = y - b
    const slope = Math.tan(Math.PI / 8)
    if (Math.abs(dy) < slope * Math.abs(dx)) return [x, b]
    if (Math.abs(dx) < slope * Math.abs(dy)) return [a, y]
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    return [a + Math.sign(dx) * side, b + Math.sign(dy) * side]
  }

  private begin(first: PathPoint) {
    if (!hasRoom(this.editor)) return
    this.anchors = [first]
    this.preview = new Line({
      name: drawingNames[this.kind], position: first, points: [[0, 0]],
      style: { lineWidth: 2, strokeStyle: '#304e70', lineCap: 'round', lineJoin: 'round' },
      userData: { role: 'drawing', pathKind: this.kind }
    })
    this.editor.sky.add(this.preview)
    this.pointsChanged()
  }

  private show(path: PathPoint[]) {
    if (!this.preview) return
    const [a, b] = path[0]
    this.preview.setPoints(path.map(([x, y]) => [x - a, y - b]))
    this.editor.sky.render()
  }

  private withEnd(next: PathPoint): PathPoint[] {
    const [a, b] = this.anchors
    if (this.kind !== 'arc') return [...this.anchors, next]
    if (b) return [a, next, b]
    // Dragging produces a ready-to-edit arc with a quarter-chord rise.
    return [a, [(a[0] + next[0]) / 2 + (next[1] - a[1]) / 4,
      (a[1] + next[1]) / 2 - (next[0] - a[0]) / 4], next]
  }

  private finish(points: PathPoint[]) {
    const line = this.preview
    if (!line || points.length < 2 || !points.some(point => distance(point, points[0]) > 0)) return
    this.show(points)
    this.editor.sky.remove(line)
    this.preview = undefined
    const rec = canonicalizeDraftObject(line)
    line.destroy()
    this.editor.tool.setActiveTool('operationGraph')
    const host = getCommandHost(this.editor)
    insertRecordsCommand(host, [rec], { label: '添加' })
    const live = host.getLiveNode(rec.uuid)
    if (live && live.parent === this.editor.tree) this.editor.selector.select(live)
    this.editor.render()
  }

  private onDown = (event: PointerEvent) => {
    this.start = this.point(event, this.kind === 'curve')
  }

  private onDragStart = (event: DragEvent) => {
    if (!this.start) return
    if (!this.preview) {
      this.sketch = this.kind === 'curve'
      this.begin(this.start)
    }
    this.onDrag(event)
  }

  private onDrag = (event: DragEvent) => {
    if (!this.preview) return
    if (this.sketch) {
      appendSample(this.anchors, this.point(event, true), 4 / this.editor.camera.zoom)
      this.show(this.anchors)
    } else this.show(this.withEnd(this.point(event)))
  }

  private onDragEnd = (event: DragEvent) => {
    if (!this.preview) return
    if (this.sketch) {
      const point = this.point(event, true)
      if (distance(point, this.anchors.at(-1)!) > 0) appendSample(this.anchors, point, 0)
      this.finish(this.anchors)
    } else this.finish(this.withEnd(this.point(event)))
    if (this.preview) this.editor.tool.setActiveTool('operationGraph')
  }

  private onMove = (event: PointerEvent) => {
    if (this.preview && !this.editor.downing) this.show(this.withEnd(this.point(event)))
  }

  private onTap = (event: PointerEvent) => {
    const point = this.point(event)
    const now = (event.origin as IPointerEvent).timeStamp
    const repeated = now - this.lastTap < 350
    this.lastTap = now
    if (!this.preview) return this.begin(point)
    const gap = distance(point, this.anchors.at(-1)!)
    if (this.kind === 'curve' && repeated && gap * this.editor.camera.zoom < 4 && this.anchors.length > 1) {
      return this.finish(this.anchors)
    }
    if (!gap) return
    if (this.kind === 'straight' || (this.kind === 'arc' && this.anchors.length === 2)) {
      if (this.kind === 'arc' && !distance(point, this.anchors[0])) return
      return this.finish(this.withEnd(point))
    }
    this.show(this.withEnd(point))
    this.undone = []
    this.anchors.push(point)
    this.pointsChanged()
    if (this.anchors.length >= MAX_CURVE_KNOTS) this.finish(this.anchors)
  }

  private onKey = (event: KeyEvent) => {
    if (this.kind === 'curve' && (event.origin as KeyboardEvent).key === 'Enter') {
      this.finish(this.anchors)
    }
  }

  active() {
    const editor = this.editor
    editor.selector.cancel()
    editor.selector.hittable = false
    editor.guideline.visible = true
    editor.addEventListener(PointerEvent.DOWN, this.onDown)
    editor.addEventListener(PointerEvent.MOVE, this.onMove)
    editor.addEventListener(PointerEvent.TAP, this.onTap)
    editor.addEventListener(DragEvent.START, this.onDragStart)
    editor.addEventListener(DragEvent.DRAG, this.onDrag)
    editor.addEventListener(DragEvent.END, this.onDragEnd)
    editor.addEventListener(KeyEvent.HOLD, this.onKey)
  }

  inactive() {
    const editor = this.editor
    if (this.preview) editor.sky.remove(this.preview)
    this.preview = this.start = undefined
    this.anchors = []
    this.undone = []
    this.sketch = false
    this.lastTap = 0
    editor.selector.hittable = true
    editor.guideline.visible = false
    editor.removeEventListener(PointerEvent.DOWN, this.onDown)
    editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    editor.removeEventListener(PointerEvent.TAP, this.onTap)
    editor.removeEventListener(DragEvent.START, this.onDragStart)
    editor.removeEventListener(DragEvent.DRAG, this.onDrag)
    editor.removeEventListener(DragEvent.END, this.onDragEnd)
    editor.removeEventListener(KeyEvent.HOLD, this.onKey)
    editor.sky.render()
  }
}
