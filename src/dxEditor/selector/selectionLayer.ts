import { Line, Object2D, Vector2 } from '@/dxCanvas'
import type { EditorView } from '..'
import { canResize, shapeCorners } from './resize'

const borderWidth = 2

function drawDot(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.closePath()
  ctx.stroke()
  ctx.fill()
}

/** A snap target is a world position, its marker is measured in CSS pixels. */
export class WireSnapMarker extends Object2D {
  name = '吸附点'
  enableCamera = false
  hittable = false
  editable = false
  index = 501
  point?: Vector2

  drawShape(ctx: CanvasRenderingContext2D) {
    const scene = this.getScene()
    if (!this.point || !scene) return
    const page = scene.getPageByWorld(this.point.x, this.point.y)
    ctx.fillStyle = 'rgb(255,5,5)'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = borderWidth
    drawDot(ctx, page.x, page.y, 4)
  }
}

/** Screen-space selection feedback lives on sky, outside the file and PNG. */
export class SelectionLayer extends Object2D {
  name = '选区轮廓'
  enableCamera = false
  hittable = false
  editable = false
  index = 500

  constructor(private editor: EditorView) { super() }

  private get enabled() {
    const { selector, suspended } = this.editor
    return !suspended && selector.hittable && !selector.editing
  }

  private corners(item: Object2D) {
    const { sky } = this.editor
    if (canResize(item)) return shapeCorners(item).map(point => sky.getPageByWorld(point.x, point.y))
    return this.box(item.bounds)
  }

  private box({ minX, minY, maxX, maxY }: Object2D['bounds']) {
    const { sky } = this.editor
    return [sky.getPageByWorld(minX, minY), sky.getPageByWorld(maxX, minY),
      sky.getPageByWorld(maxX, maxY), sky.getPageByWorld(minX, maxY)]
  }

  private drawLineHandles(ctx: CanvasRenderingContext2D, line: Line) {
    const { camera, viewPort } = this.editor.sky
    const matrix = camera.pvMatrix.multiply(line.worldMatrix)
    const page = new Vector2()
    const radius = 5
    const margin = radius + borderWidth / 2
    const right = viewPort.viewportWidth + margin
    const bottom = viewPort.viewportHeight + margin
    ctx.fillStyle = '#1687ff'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = borderWidth
    line.forEachPoint((x, y) => {
      page.set(x, y).applyMatrix3(matrix)
      if (!(page.x >= -margin && page.x <= right && page.y >= -margin && page.y <= bottom)) return
      drawDot(ctx, page.x, page.y, radius)
    })
    const end = this.editor.vertexEditor?.focusedEnd
    if (!end) return
    const point = line.pointAt(end === 'start' ? 0 : line.pointCount - 1)?.applyMatrix3(matrix)
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return
    ctx.strokeStyle = '#c96213'
    ctx.beginPath()
    ctx.arc(point.x, point.y, 10, 0, Math.PI * 2)
    ctx.stroke()
  }

  hit(event: globalThis.PointerEvent) {
    const { selector, sky } = this.editor
    if (!this.enabled || !selector.single) return
    const shape = selector.list[0]
    if (!canResize(shape)) return
    const points = this.corners(shape)
    const point = sky.getPageByClient(event.clientX, event.clientY)
    let index = -1
    let distance = event.pointerType === 'touch' ? 13 : 7
    points.forEach((corner, i) => {
      const gap = point.distanceTo(corner)
      if (gap <= distance) { index = i; distance = gap }
    })
    if (index === -1) return
    const diagonal = points[index].clone().sub(points[(index + 2) % 4])
    const cursor = diagonal.x * diagonal.y >= 0 ? 'nwse-resize' as const : 'nesw-resize' as const
    return { shape, index, cursor }
  }

  private drawHoverPreview(ctx: CanvasRenderingContext2D, hovered: Object2D) {
    const { sky } = this.editor
    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (hovered instanceof Line) {
      const matrix = sky.camera.pvMatrix.clone().multiply(hovered.worldMatrix)
      const pt = new Vector2()
      const pts: Vector2[] = []
      hovered.forEachRenderPoint((x, y) => {
        pt.set(x, y).applyMatrix3(matrix)
        if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) pts.push(pt.clone())
      })
      if (pts.length >= 2) {
        const basePx = Math.max(1.8, Number(hovered.style.lineWidth ?? 2) * sky.camera.zoom)
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)'
        ctx.lineWidth = Math.min(13, basePx + 3.4)
        ctx.beginPath()
        ctx.moveTo(pts[0].x, pts[0].y)
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y)
        ctx.stroke()
      }
      ctx.restore()
      return
    }

    const corners = this.corners(hovered)
    if (corners.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
      ctx.restore()
      return
    }
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.52)'
    ctx.lineWidth = 1.15
    ctx.setLineDash([4, 3])
    ctx.beginPath()
    for (const [index, p] of corners.entries()) {
      const x = Math.round(p.x) + 0.5
      const y = Math.round(p.y) + 0.5
      if (index === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.stroke()
    ctx.restore()
  }

  drawShape(ctx: CanvasRenderingContext2D) {
    if (!this.enabled) return
    const { selector } = this.editor
    const hovered = selector.hoverTarget
    if (hovered && !selector.dragging && hovered.visible && !selector.hasItem(hovered)) {
      this.drawHoverPreview(ctx, hovered)
    }
    const items = selector.list
    if (!items.length) return
    if (items.length === 1 && items[0] instanceof Line) return this.drawLineHandles(ctx, items[0])
    const traceCorners = (corners: Vector2[]) => {
      ctx.beginPath()
      for (const [index, p] of corners.entries()) {
        const x = Math.round(p.x) + 0.5
        const y = Math.round(p.y) + 0.5
        if (index === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.closePath()
    }
    const outline = (corners: Vector2[], handles: boolean, dualContrast = true) => {
      if (corners.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return
      if (dualContrast) {
        ctx.save()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
        ctx.lineWidth = 2.6
        traceCorners(corners)
        ctx.stroke()
        ctx.restore()
      }
      traceCorners(corners)
      ctx.stroke()
      if (handles) {
        for (const p of corners) {
          const x = Math.round(p.x) - 3.5
          const y = Math.round(p.y) - 3.5
          ctx.fillRect(x, y, 7, 7)
          ctx.strokeRect(x, y, 7, 7)
        }
      }
    }
    ctx.strokeStyle = '#2563EB'
    ctx.fillStyle = '#FFFFFF'
    ctx.lineWidth = 1.35
    if (items.length === 1) {
      const item = items[0]
      outline(this.corners(item), canResize(item), true)
      return
    }
    ctx.lineWidth = 1
    ctx.globalAlpha = 0.55
    for (const item of items) {
      if (this.editor.tree.bounds.hit(item.bounds)) outline(this.corners(item), false, false)
    }
    ctx.globalAlpha = 1
    ctx.setLineDash([5, 3])
    outline(this.box(selector.element.bounds), false, true)
  }
}
