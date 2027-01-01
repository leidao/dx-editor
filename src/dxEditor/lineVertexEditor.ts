import { Line, OrbitEvent, Vector2, type Object2D } from '@/dxCanvas'
import { MAX_CURVE_KNOTS } from '@/dxCanvas/objects/drawingPath'
import { WireSnapMarker } from './selector/selectionLayer'
import { DragEvent, EditorEvent, PointerEvent } from './event'
import type { EditorView } from './index'
import globalConfig from './config'
import { getClosestTimesVal } from './utils'
import { isVisibleInTree } from './visibility'
import {
  findWirePort,
  getLineRole,
  isBusbar,
  isSameConnection,
  remapBusbarSegments,
  syncWireConnections,
  WireConnection,
  WireConnections,
  WirePort,
} from './wireConnections'

type Vertex = { line: Line, index: number, original: [number, number][], data: Line['userData'] }

/** Editable vertex handles for the selected wire or busbar. */
export default class LineVertexEditor {
  focusedEnd?: keyof WireConnections
  private snapIndicator: WireSnapMarker | null = null
  private pending: Vertex | null = null
  private changed = false

  constructor(private editor: EditorView) {
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, this.onSelectionChange)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, this.refresh)
    editor.addEventListener(EditorEvent.VIEW_CHANGE, this.refresh)
    editor.addEventListener(EditorEvent.DRAG, this.refresh)
    editor.addEventListener(DragEvent.START, this.onDragStart)
    editor.addEventListener(DragEvent.DRAG, this.onDrag)
    editor.addEventListener(DragEvent.END, this.onDragEnd)
    editor.orbitControler.addEventListener(OrbitEvent.CHANGE, this.onOrbitChange)
  }

  get selectedLine(): Line | null {
    const { selector, tree } = this.editor
    if (selector.hittable === false || !selector.single || !(selector.element instanceof Line)) return null
    const line = selector.element
    if (!isVisibleInTree(line, tree)) return null
    for (let cur: Object2D | undefined = line; cur && cur !== tree; cur = cur.parent) {
      if (cur.locked || !cur.hittable) return null
    }
    return line
  }

  private onSelectionChange = () => {
    this.focusedEnd = undefined
    this.refresh()
  }

  focusEndpoint(end: keyof WireConnections) {
    const line = this.selectedLine
    if (!line || getLineRole(line) !== 'wire') return
    const world = line.pointAt(end === 'start' ? 0 : line.pointCount - 1)?.applyMatrix3(line.worldMatrix)
    if (!world || !Number.isFinite(world.x) || !Number.isFinite(world.y)) return
    this.focusedEnd = end
    const { tree, camera, orbitControler } = this.editor
    const { viewportWidth, viewportHeight } = tree.viewPort
    this.editor.fitToWindow = false
    camera.zoom = Math.max(camera.zoom, 1.6)
    camera.position.set(world.x * camera.zoom - viewportWidth / 2, world.y * camera.zoom - viewportHeight / 2)
    orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
  }

  /** Called before normal selection begins, so a vertex can be grabbed off the thin line. */
  capture(event: PointerEvent): boolean {
    this.pending = null
    this.changed = false
    const line = this.selectedLine
    if (!line) return false
    const origin = event.origin as globalThis.PointerEvent
    const click = this.editor.tree.getWorldByClient(origin.clientX, origin.clientY)
    const matrix = line.worldMatrix
    const world = new Vector2()
    const preferred = this.focusedEnd === 'start' ? 0 : this.focusedEnd === 'end' ? line.pointCount - 1 : undefined
    let hit = -1
    let distance = (8 / this.editor.camera.zoom) ** 2
    // Equal distances use paint order, except for a deliberately located terminal.
    line.forEachPoint((x, y, index) => {
      const next = world.set(x, y).applyMatrix3(matrix).distanceToSquared(click)
      if (next < distance || (next === distance && hit !== preferred)) {
        distance = next
        hit = index
      }
    })
    if (hit < 0) return false
    this.pending = { line, index: hit, original: line.getPoints(), data: structuredClone(line.userData) }
    return true
  }

  get capturing() { return !!this.pending }

  cancel() {
    const vertex = this.pending
    const wasChanged = this.changed
    this.pending = null
    this.changed = false
    this.updateSnapIndicator(null)
    if (!vertex) return
    if (wasChanged) {
      vertex.line.userData = vertex.data
      vertex.line.setPoints(vertex.original)
      if (typeof this.editor.renderContent === 'function') this.editor.renderContent(false)
      else this.editor.render()
      this.refresh()
    } else if (this.editor.lastParallelLanes?.degraded) {
      if (typeof this.editor.renderContent === 'function') this.editor.renderContent(false)
      else this.editor.render()
    }
  }

  private findSnapTarget(line: Line, index: number, rawWorld: Vector2): WirePort | null {
    if (getLineRole(line) !== 'wire') return null
    const tree = this.editor.tree
    if (!tree || typeof tree.traverse !== 'function') return null
    const tolerance = typeof tree.getWorldLenByPage === 'function'
      ? tree.getWorldLenByPage(8, 0).x
      : 8 / (this.editor.camera?.zoom || 1)
    const candidate = findWirePort(tree, rawWorld, tolerance, [line.uuid])
    if (!candidate) return null
    const otherEnd = index === 0 ? 'end' : 'start'
    const otherConnection = (line.userData.connections as WireConnections | undefined)?.[otherEnd]
    if (isSameConnection(otherConnection, candidate.connection)) return null
    return candidate
  }

  private updateSnapIndicator(position: Vector2 | null) {
    const sky = this.editor.sky
    if (!sky) return
    if (!position) {
      if (this.snapIndicator) {
        sky.remove(this.snapIndicator)
        this.snapIndicator = null
        sky.render()
      }
      return
    }
    if (!this.snapIndicator) {
      this.snapIndicator = new WireSnapMarker()
      sky.add(this.snapIndicator)
    }
    this.snapIndicator.point = position
    sky.render()
  }

  private updateEndpointConnection(
    line: Line,
    index: number,
    pointCount: number,
    connection?: WireConnection
  ): boolean {
    if (index !== 0 && index !== pointCount - 1) return false
    const end = index === 0 ? 'start' : 'end'
    const connections = line.userData.connections as WireConnections | undefined
    const prev = connections?.[end]
    if (connection && connection.targetId !== line.uuid) {
      if (isSameConnection(prev, connection)) return false
      if (!line.userData.connections || typeof line.userData.connections !== 'object') {
        line.userData.connections = {}
      }
      ;(line.userData.connections as WireConnections)[end] = connection
      return true
    }
    if (!prev) return false
    delete connections![end]
    return true
  }

  private setWorldPoint(
    line: Line,
    index: number,
    world: Vector2,
    commit = true,
    connection?: WireConnection
  ): boolean {
    const point = line.pointAt(index)
    if (!point) return false
    const local = world.clone().applyMatrix3(line.worldMatrix.clone().invert())
    const pointChanged = !point.equals(local)
    const connectionChanged = this.updateEndpointConnection(line, index, line.pointCount, connection)
    if (!pointChanged && !connectionChanged) return false
    if (pointChanged) line.replacePoints(index, 1, local.toArray() as [number, number])
    this.updatePointCache(line)
    if (isBusbar(line) && typeof this.editor.tree?.traverse === 'function') {
      syncWireConnections(this.editor.tree)
    }
    this.refresh()
    if (typeof this.editor.renderContent === 'function') this.editor.renderContent(!commit)
    else this.editor.render()
    if (commit) this.editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: line }))
    return true
  }

  private updatePointCache(line: Line) {
    const matrix = line.worldMatrix
    const point = new Vector2()
    const points: { x: number, y: number }[] = []
    line.forEachPoint((x, y) => {
      point.set(x, y).applyMatrix3(matrix)
      points.push({ x: point.x, y: point.y })
    })
    line.userData._points = points
    line.userData._movePoints = points.slice()
  }

  changeCoordinate(index: number, axis: 'x' | 'y', value: number) {
    const line = this.selectedLine
    if (!line || !Number.isFinite(value)) return
    const world = line.pointAt(index)?.applyMatrix3(line.worldMatrix)
    if (!world) return
    // Reconfirming an endpoint is not a move. Keep the connection and avoid an inverse transform.
    if (world[axis] === value) return
    world[axis] = value
    this.setWorldPoint(line, index, world)
  }

  insertAfter(index: number) {
    const line = this.selectedLine
    if (!line || index < 0 || index >= line.pointCount - 1) return
    if (getLineRole(line) === 'drawing' && (line.userData.pathKind !== 'curve' || line.pointCount >= MAX_CURVE_KNOTS)) return
    const a = line.pointAt(index), b = line.pointAt(index + 1)
    line.replacePoints(index + 1, 0, [(a.x + b.x) / 2, (a.y + b.y) / 2])
    this.updatePointCache(line)
    if (isBusbar(line) && typeof this.editor.tree?.traverse === 'function') {
      remapBusbarSegments(this.editor.tree, line, { type: 'insert', index: index + 1 })
      syncWireConnections(this.editor.tree)
    }
    this.refresh()
    this.editor.render()
    this.editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: line }))
  }

  remove(index: number) {
    const line = this.selectedLine
    if (!line || index <= 0 || index >= line.pointCount - 1) return
    if (getLineRole(line) === 'drawing' && line.userData.pathKind !== 'curve') return
    line.replacePoints(index, 1)
    this.updatePointCache(line)
    if (isBusbar(line) && typeof this.editor.tree?.traverse === 'function') {
      remapBusbarSegments(this.editor.tree, line, { type: 'remove', index })
      syncWireConnections(this.editor.tree)
    }
    this.refresh()
    this.editor.render()
    this.editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: line }))
  }

  private onDragStart = (event: DragEvent) => this.onDrag(event)

  private onDrag = (event: DragEvent) => {
    if (!this.pending) return
    if (!isVisibleInTree(this.pending.line, this.editor.tree)) {
      this.cancel()
      return
    }
    const origin = event.origin as globalThis.PointerEvent
    const rawWorld = this.editor.tree.getWorldByClient(origin.clientX, origin.clientY)
    const { line, index } = this.pending
    const isEndpoint = index === 0 || index === line.pointCount - 1
    const snap = isEndpoint ? this.findSnapTarget(line, index, rawWorld) : null
    this.updateSnapIndicator(snap?.position ?? null)
    const world = snap
      ? snap.position.clone()
      : new Vector2(
        getClosestTimesVal(rawWorld.x, globalConfig.moveSize),
        getClosestTimesVal(rawWorld.y, globalConfig.moveSize)
      )
    if (this.setWorldPoint(line, index, world, false, snap?.connection)) {
      this.changed = true
    }
  }

  private onDragEnd = (event: DragEvent) => {
    if (!this.pending) return
    this.onDrag(event)
    const line = this.pending.line
    this.pending = null
    this.updateSnapIndicator(null)
    if (typeof this.editor.renderContent === 'function') this.editor.renderContent(false)
    else this.editor.render()
    if (this.changed) this.editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: line }))
    this.changed = false
  }

  private refresh = () => this.editor.sky.render()

  private onOrbitChange = () => {
    if (this.selectedLine || this.snapIndicator) {
      this.editor.sky.render()
    }
  }

  destroy() {
    this.editor.removeEventListener(EditorEvent.SELECTION_CHANGE, this.onSelectionChange)
    this.editor.removeEventListener(EditorEvent.HISTORY_CHANGE, this.refresh)
    this.editor.removeEventListener(EditorEvent.VIEW_CHANGE, this.refresh)
    this.editor.removeEventListener(EditorEvent.DRAG, this.refresh)
    this.editor.removeEventListener(DragEvent.START, this.onDragStart)
    this.editor.removeEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.removeEventListener(DragEvent.END, this.onDragEnd)
    this.editor.orbitControler.removeEventListener(OrbitEvent.CHANGE, this.onOrbitChange)
    this.updateSnapIndicator(null)
  }
}
