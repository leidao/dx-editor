import { Object2D, Vector2, type Group } from '@dx/canvas'
import { getPortWorldPoint } from '@/shared/wireConnections'
import type { EditorView } from '..'
import type { CircuitTrace } from '../connectionTrace'

export function traceSurface(target: Object2D, root: Group) {
  for (let node: Object2D | undefined = target; node && node !== root; node = node.parent) {
    if (!node.visible) return 'hidden'
    if (node.parent === root) return node.enableCamera ? 'world' : 'fixed'
  }
  return 'hidden'
}

/** The overlay lives exclusively on the editor's screen-space assistance layer.
 * Reproject the actual wire vertices on pan, zoom and geometry edits. */
export class TraceLayer extends Object2D {
  name = '接线追踪'
  enableCamera = false
  hittable = false
  editable = false
  index = 490

  constructor(private editor: EditorView, private trace: CircuitTrace) { super() }

  drawShape(ctx: CanvasRenderingContext2D) {
    const { sky, tree, suspended, selector } = this.editor
    if (suspended || !selector.hittable || selector.editing) return
    const { wires, busbars, ports, open } = this.trace
    const page = new Vector2()
    const camera = sky.camera.pvMatrix
    const accent = '#008D80'
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.beginPath()
    for (const lines of [wires,busbars]) for (const line of lines) {
      const surface = traceSurface(line,tree)
      if (surface === 'hidden') continue
      const matrix = surface === 'world' ? camera.clone().multiply(line.worldMatrix) : line.worldMatrix
      line.forEachRenderPoint((u,v,i) => {
        const {x,y} = page.set(u,v).applyMatrix3(matrix)
        if (i) ctx.lineTo(x,y)
        else ctx.moveTo(x,y)
      })
    }
    ctx.strokeStyle = 'rgba(0, 176, 157, 0.23)'
    ctx.lineWidth = 12
    ctx.stroke()
    ctx.strokeStyle = accent
    ctx.lineWidth = 3.5
    ctx.stroke()

    function marker(point: Vector2, missing: boolean) {
      const {x,y} = point
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      ctx.beginPath()
      ctx.arc(x,y,8,0,Math.PI*2)
      ctx.lineWidth = 5
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = missing ? '#D86518' : accent
      ctx.stroke()
      if (missing) {
        ctx.beginPath()
        ctx.moveTo(x+6,y-6)
        ctx.lineTo(x+15,y-15)
        ctx.lineTo(x+15,y-11)
        ctx.stroke()
      }
    }
    for (const {target,portIndex} of ports) {
      const surface = traceSurface(target,tree)
      if (surface === 'hidden') continue
      const point = getPortWorldPoint(target,portIndex)
      if (point) marker(surface === 'world' ? point.applyMatrix3(camera) : point,false)
    }
    for (const {wire,side} of open) {
      const surface = traceSurface(wire,tree)
      if (surface === 'hidden') continue
      const point = wire.pointAt(side === 'start' ? 0 : wire.pointCount-1)?.applyMatrix3(wire.worldMatrix)
      if (point) marker(surface === 'world' ? point.applyMatrix3(camera) : point,true)
    }
  }
}
