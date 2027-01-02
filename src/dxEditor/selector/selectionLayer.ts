import { Bounds, Line, Object2D, Vector2 } from '@dx/canvas'
import type { EditorView } from '..'
import type { ICursor } from '../cursor/cursorManager'
import { getEditingTextUuid, isVisibleInTree, visibleBounds } from '../visibility'
import { canResize, shapeCorners } from './resize'

const borderWidth = 2
const EDGE_HANDLE_MIN_PX = 22
type ResizeCursor = Extract<ICursor, 'ew-resize' | 'ns-resize' | 'nwse-resize' | 'nesw-resize'>

function cursorFromScreenDirection(vx: number, vy: number): ResizeCursor {
  if (!Number.isFinite(vx) || !Number.isFinite(vy) || (vx === 0 && vy === 0)) return 'nwse-resize'
  let deg = ((Math.atan2(vy, vx) * 180) / Math.PI) % 180
  if (deg < 0) deg += 180
  if (deg < 22.5 || deg >= 157.5) return 'ew-resize'
  if (deg < 67.5) return 'nwse-resize'
  if (deg < 112.5) return 'ns-resize'
  return 'nesw-resize'
}

function cornerCursor(corners: Vector2[], index: number): ResizeCursor {
  const curr = corners[index]
  const prev = curr.clone().sub(corners[(index + 3) % 4])
  const next = curr.clone().sub(corners[(index + 1) % 4])
  const prevLen = prev.length()
  const nextLen = next.length()
  if (prevLen > 1e-6 && nextLen > 1e-6) {
    const bisector = prev.divideScalar(prevLen).add(next.divideScalar(nextLen))
    if (bisector.length() > 1e-6) return cursorFromScreenDirection(bisector.x, bisector.y)
  }
  const diagonal = curr.clone().sub(corners[(index + 2) % 4])
  return diagonal.x * diagonal.y >= 0 ? 'nwse-resize' : 'nesw-resize'
}

function edgeOutwardCursor(corners: Vector2[], edgeIndex: number, midpoint: Vector2): ResizeCursor {
  const a = corners[edgeIndex]
  const b = corners[(edgeIndex + 1) % 4]
  const oppA = corners[(edgeIndex + 2) % 4]
  const oppB = corners[(edgeIndex + 3) % 4]
  const oppMidX = (oppA.x + oppB.x) * 0.5
  const oppMidY = (oppA.y + oppB.y) * 0.5
  const outX = midpoint.x - oppMidX
  const outY = midpoint.y - oppMidY
  const tx = b.x - a.x
  const ty = b.y - a.y
  // 取与屏幕边严格正交且指向对边外侧的真实外法线
  let nx = ty
  let ny = -tx
  if (nx * outX + ny * outY < 0) {
    nx = -nx
    ny = -ny
  }
  if (Math.hypot(nx, ny) < 1e-6) {
    nx = outX
    ny = outY
  }
  return cursorFromScreenDirection(nx, ny)
}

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

  private corners(item: Object2D, editingUuid?: string) {
    const { sky, tree } = this.editor
    if (canResize(item, tree)) return shapeCorners(item).map(point => sky.getPageByWorld(point.x, point.y))
    const b = visibleBounds(item, tree, editingUuid)
    return b ? this.box(b) : null
  }

  private edgeHandles(corners: Vector2[]) {
    const handles: Array<{ index: number; point: Vector2; cursor: ResizeCursor }> = []
    if (corners.length !== 4 || corners.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return handles
    for (let edge = 0; edge < 4; edge++) {
      const a = corners[edge]
      const b = corners[(edge + 1) % 4]
      if (a.distanceTo(b) < EDGE_HANDLE_MIN_PX) continue
      const point = new Vector2((a.x + b.x) * 0.5, (a.y + b.y) * 0.5)
      handles.push({
        index: 4 + edge,
        point,
        cursor: edgeOutwardCursor(corners, edge, point)
      })
    }
    return handles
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
    const { selector, sky, tree } = this.editor
    if (!this.enabled || !selector.single) return
    const shape = selector.list[0]
    if (!shape || !canResize(shape, tree)) return
    const points = shapeCorners(shape).map(pt => sky.getPageByWorld(pt.x, pt.y))
    if (points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return
    const point = sky.getPageByClient(event.clientX, event.clientY)
    const threshold = event.pointerType === 'touch' ? 13 : 7

    // 1. 4 个角柄始终优先于边中点手柄
    let index = -1
    let distance = threshold
    points.forEach((corner, i) => {
      const gap = point.distanceTo(corner)
      if (gap <= distance) { index = i; distance = gap }
    })
    if (index !== -1) {
      return { shape, index, cursor: cornerCursor(points, index) }
    }

    // 2. 角柄未命中时，再检查屏幕边长 >= 22px 的 4 个边中点手柄
    let edgeHit: { index: number; cursor: ResizeCursor } | undefined
    let edgeDistance = threshold
    for (const handle of this.edgeHandles(points)) {
      const gap = point.distanceTo(handle.point)
      if (gap <= edgeDistance) {
        edgeDistance = gap
        edgeHit = { index: handle.index, cursor: handle.cursor }
      }
    }
    if (!edgeHit) return
    return { shape, index: edgeHit.index, cursor: edgeHit.cursor }
  }

  private drawHoverPreview(ctx: CanvasRenderingContext2D, hovered: Object2D, editingUuid?: string) {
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

    const corners = this.corners(hovered, editingUuid)
    if (!corners || corners.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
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
    this.editor.smartSnap?.paint(ctx)
    const { selector, tree } = this.editor
    const editingUuid = getEditingTextUuid(this.editor)
    const hovered = selector.hoverTarget
    if (hovered && !selector.dragging && isVisibleInTree(hovered, tree, editingUuid) && !selector.hasItem(hovered)) {
      this.drawHoverPreview(ctx, hovered, editingUuid)
    }
    const items = selector.list.filter(item => isVisibleInTree(item, tree, editingUuid))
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
    const outline = (corners: Vector2[], handlePoints: Vector2[], dualContrast = true) => {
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
      for (const p of handlePoints) {
        const x = Math.round(p.x) - 3.5
        const y = Math.round(p.y) - 3.5
        ctx.fillRect(x, y, 7, 7)
        ctx.strokeRect(x, y, 7, 7)
      }
    }
    ctx.strokeStyle = '#2563EB'
    ctx.fillStyle = '#FFFFFF'
    ctx.lineWidth = 1.35
    if (items.length === 1) {
      const item = items[0]
      const corners = this.corners(item, editingUuid)
      if (!corners) return
      const handlePoints = canResize(item, tree)
        ? [...corners, ...this.edgeHandles(corners).map(h => h.point)]
        : []
      outline(corners, handlePoints, true)
      return
    }
    ctx.lineWidth = 1
    ctx.globalAlpha = 0.55
    const unionBounds = new Bounds()
    for (const item of items) {
      const itemBounds = visibleBounds(item, tree, editingUuid)
      if (!itemBounds) continue
      unionBounds.include(itemBounds)
      if (tree.bounds.hit(itemBounds)) {
        const corners = this.corners(item, editingUuid)
        if (corners) outline(corners, [], false)
      }
    }
    if (!Number.isFinite(unionBounds.minX) || !Number.isFinite(unionBounds.minY)) return
    ctx.globalAlpha = 1
    ctx.setLineDash([5, 3])
    outline(this.box(unionBounds), [], true)
  }
}
