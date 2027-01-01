import { Bounds, Box, Group, Line, type Object2D, type Scene, Vector2 } from '@/dxCanvas'
import { distancePointToLineSegment } from '@/dxCanvas/objects/ObjectUtils'
import type { Binding, Drawing, PageLink } from '../model'
import { hasInk } from '../ink'
import { getActiveDrawingPage, getAllDrawingPages, isMultiPageDrawing, readObjectPageLink } from '../pages'
import { bindingPoints, buildReferenceIndex, type ReferenceIndex } from '../references'

export type PreviewSelection = {
  entityId: string
  pointId?: string
  relatedPoints?: string[]
  pageLink?: PageLink
}

export function shown(node: Object2D) {
  for (let current: Object2D | undefined = node; current; current = current.parent) {
    if (!current.visible) return false
  }
  return true
}

function hasFrame(node: Box) {
  const style = node.style
  return style.globalAlpha !== 0 && (hasInk(style.fillStyle) || hasInk(style.strokeStyle))
}

function extent(node: Object2D, includeHidden: boolean): Bounds | undefined {
  if (!includeHidden && !node.visible) return
  // A Box can still paint its own frame when all its text is hidden.
  if (node instanceof Group && !(node instanceof Box && hasFrame(node))) {
    const result = new Bounds()
    for (const child of node.children) {
      const bounds = extent(child, includeHidden)
      if (bounds) result.include(bounds)
    }
    if (!Number.isFinite(result.x) || !Number.isFinite(result.y)) return
    return result
  }
  const { x, y, width, height } = node.bounds
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(width) && Number.isFinite(height) &&
      width >= 0 && height >= 0 && (width || height)) return node.bounds
}

export function visibleBounds(node: Object2D) {
  return shown(node) ? extent(node, false) : undefined
}

function rank(node: Object2D, entityId: string, pointId?: string) {
  const { widget, bindings = [] } = node.userData
  const breaker = widget === 'breaker' || widget === 'tie'
  if (pointId) {
    const effects = (bindings as Binding[]).filter(rule => bindingPoints(rule).includes(pointId)).map(rule => rule.effect)
    if (breaker && effects.includes('color')) return 0
    if (effects.includes('value') && widget !== 'trend') return 1
    if (widget === 'lamp' || widget === 'trend' || effects.includes('bar')) return 2
    return effects.includes('color') ? 3 : 4
  }
  const external = node.userData.entityId === entityId ? 0 : 10
  if (breaker) return external
  if (node.tag === 'Img') return external + (bindings.length ? 1 : 2)
  if (widget) return external + 3
  return external + (node.tag === 'Line' || node.tag === 'Text' ? 5 : 4)
}

/** Use design references for identity and the running copy for geometry and visibility. */
export class PreviewTargets {
  private readonly refs: ReferenceIndex
  private readonly nodes = new Map<string, Object2D>()
  private readonly selections = new Map<Object2D, PreviewSelection>()
  private readonly surfaces: { shape: Object2D, target: Object2D }[] = []
  readonly pageLinkNodes: Object2D[] = []

  constructor(root: Group, drawing: Drawing) {
    this.refs = buildReferenceIndex(drawing.project, drawing.children)
    const owners = new Map(drawing.project.points.map(point => [point.id, point.entityId]))
    const multi = isMultiPageDrawing(drawing)
    const validPageIds = multi ? new Set(getAllDrawingPages(drawing).map(page => page.id)) : null
    const currentPageId = multi ? getActiveDrawingPage(drawing).id : ''
    root.traverse(node => {
      if (node === root) return
      const bindings: Binding[] = node.userData.bindings ?? []
      const primary = bindings.find(b => b.effect === 'value') ?? bindings.find(b => b.effect === 'bar') ??
        bindings.find(b => b.effect === 'color') ?? bindings[0]
      const entityId = node.userData.entityId || (primary && owners.get(primary.pointId))
      const rawLink = multi ? readObjectPageLink(node) : null
      const directLink =
        rawLink && validPageIds?.has(rawLink.targetPageId) && rawLink.targetPageId !== currentPageId
          ? rawLink
          : undefined
      if (directLink) {
        this.pageLinkNodes.push(node)
      }
      let effectiveLink = directLink
      if (multi && !effectiveLink) {
        for (let anc = node.parent; anc && anc !== root; anc = anc.parent) {
          const ancLink = this.selections.get(anc)?.pageLink
          if (ancLink) {
            effectiveLink = ancLink
            break
          }
        }
      }
      if (entityId || effectiveLink) {
        const relatedPoints = entityId
          ? [...new Set(bindings.flatMap(bindingPoints).filter(id => owners.get(id) !== entityId))]
          : []
        this.nodes.set(node.uuid, node)
        const sel: PreviewSelection = { entityId: entityId || '', pointId: primary?.pointId, relatedPoints }
        if (effectiveLink) sel.pageLink = effectiveLink
        this.selections.set(node, sel)
      }
      if (node.tag === 'Group') return
      // Group.isPointInGraph enforces editor locks. In read-only mode test
      // the visible leaf and route the hit to its nearest associated ancestor.
      for (let target: Object2D | undefined = node; target && target !== root; target = target.parent) {
        if (this.selections.has(target)) {
          this.surfaces.push({ shape: node, target })
          break
        }
      }
    })
  }

  selection(node: Object2D) { return this.selections.get(node) }

  hasReadout(pointId: string, entityId: string | undefined, inView: (bounds: Bounds) => boolean) {
    return this.refs.pointObjects.get(pointId)?.some(({ ref, effects }) => {
      if (ref.tag !== 'Text' || ref.entityId !== entityId || !effects.includes('value')) return false
      const node = this.nodes.get(ref.uuid)
      const bounds = node && visibleBounds(node)
      return bounds && inView(bounds)
    })
  }

  hit(point: Vector2) {
    for (let i = this.surfaces.length - 1; i >= 0; i--) {
      const { shape, target } = this.surfaces[i]
      if (!shape.isPointInBounds(point)) continue
      if (shape instanceof Box && !hasFrame(shape)) continue
      let enabled = true
      for (let node: Object2D | undefined = shape; node; node = node.parent) {
        if (!node.visible || !node.hittable) { enabled = false; break }
      }
      if (enabled && shape.isPointInGraph(point)) return target
    }
  }

  /**
   * 屏幕像素级高容差拾取与同址重叠多候选解析：
   * - 精确命中优先按绘制栈顶到底排序，100% 兼容既有单线图拾取语义；
   * - 缩小全景下自动为细线（220kV 9px 屏幕热区）与微小厂站图标提供舒适命中半径，并返回同址重叠候选列表支持连续点击轮换。
   */
  hitAt(point: Vector2, scene: Scene, cycleIndex = 0): { target?: Object2D; candidates: Object2D[] } {
    const zoom = Math.max(0.04, scene.camera.zoom)
    const pagePt = scene.getPageByWorld(point.x, point.y)
    const marginWorld = 10 / zoom

    type Scored = {
      target: Object2D
      entityKey: string
      exact: boolean
      isLine: number
      distPx: number
      lineWidth: number
      paintOrder: number
    }
    const bestByEntity = new Map<string, Scored>()

    const record = (entry: Scored) => {
      const prev = bestByEntity.get(entry.entityKey)
      if (!prev) {
        bestByEntity.set(entry.entityKey, entry)
        return
      }
      if (entry.exact !== prev.exact) {
        if (entry.exact) bestByEntity.set(entry.entityKey, entry)
        return
      }
      if (entry.isLine !== prev.isLine) {
        if (entry.isLine < prev.isLine) bestByEntity.set(entry.entityKey, entry)
        return
      }
      if (Math.abs(entry.distPx - prev.distPx) > 0.6) {
        if (entry.distPx < prev.distPx) bestByEntity.set(entry.entityKey, entry)
        return
      }
      if (entry.paintOrder > prev.paintOrder) {
        bestByEntity.set(entry.entityKey, entry)
      }
    }

    for (let i = this.surfaces.length - 1; i >= 0; i--) {
      const { shape, target } = this.surfaces[i]
      if (shape instanceof Box && !hasFrame(shape)) continue
      let enabled = true
      for (let node: Object2D | undefined = shape; node; node = node.parent) {
        if (!node.visible || !node.hittable) { enabled = false; break }
      }
      if (!enabled) continue

      const b = shape.bounds
      if (
        point.x < b.minX - marginWorld ||
        point.x > b.maxX + marginWorld ||
        point.y < b.minY - marginWorld ||
        point.y > b.maxY + marginWorld
      ) {
        continue
      }

      const sel = this.selections.get(target)
      const isActionWidget = typeof target.userData?.widget === 'string' && target.userData.widget.startsWith('action')
      const entityKey = isActionWidget ? target.uuid : (sel?.entityId || target.uuid)
      const isLine = shape instanceof Line ? 1 : 0
      const lineWidth = shape instanceof Line ? Number(shape.style.lineWidth ?? 2) : 0

      if (shape.isPointInBounds(point) && shape.isPointInGraph(point)) {
        record({
          target,
          entityKey,
          exact: true,
          isLine,
          distPx: 0,
          lineWidth,
          paintOrder: i
        })
        continue
      }

      if (shape instanceof Line) {
        const matrix = shape.worldMatrix
        let prevPage: Vector2 | undefined
        let minDist = Infinity
        shape.forEachPathPoint((lx, ly) => {
          const wp = new Vector2(lx, ly).applyMatrix3(matrix)
          const pp = scene.getPageByWorld(wp.x, wp.y)
          if (prevPage) {
            const d = Math.abs(distancePointToLineSegment(pagePt, prevPage, pp))
            if (d < minDist) minDist = d
          }
          prevPage = pp
        })
        const limitPx = Math.max(9, (lineWidth * zoom) / 2 + 6)
        if (minDist <= limitPx) {
          record({
            target,
            entityKey,
            exact: false,
            isLine: 1,
            distPx: minDist,
            lineWidth,
            paintOrder: i
          })
        }
      } else {
        const pMin = scene.getPageByWorld(b.minX, b.minY)
        const pMax = scene.getPageByWorld(b.maxX, b.maxY)
        const dx = Math.max(0, pMin.x - pagePt.x, pagePt.x - pMax.x)
        const dy = Math.max(0, pMin.y - pagePt.y, pagePt.y - pMax.y)
        const distPx = Math.hypot(dx, dy)
        if (distPx <= 7.5) {
          record({
            target,
            entityKey,
            exact: false,
            isLine: 0,
            distPx,
            lineWidth: 0,
            paintOrder: i
          })
        }
      }
    }

    const sorted = [...bestByEntity.values()].sort((a, b) => {
      // 厂站图元始终优先于穿过其下方的输电线路
      if (a.isLine !== b.isLine) return a.isLine - b.isLine
      if (a.exact !== b.exact) return a.exact ? -1 : 1
      if (a.exact && b.exact) return b.paintOrder - a.paintOrder
      if (Math.abs(a.distPx - b.distPx) > 1.5) return a.distPx - b.distPx
      if (a.isLine && b.isLine && a.lineWidth !== b.lineWidth) return b.lineWidth - a.lineWidth
      return b.paintOrder - a.paintOrder
    })

    // 若光标直接命中了厂站节点，剔除仅因端点汇交于该站中心而被顺带扫入的进出线，
    // 避免悬停任意变电站都误报“同位置共 N 个对象”以及二次点击误跳到进出线上
    const hasStationHit = sorted.some(s => s.isLine === 0 && (s.exact || s.distPx <= 6.5))
    const filtered = hasStationHit ? sorted.filter(s => s.isLine === 0) : sorted.slice(0, 1)

    const candidates = filtered.map(s => s.target)
    if (!candidates.length) return { target: undefined, candidates: [] }
    return {
      target: candidates[((cycleIndex % candidates.length) + candidates.length) % candidates.length],
      candidates
    }
  }

  resolve(entityId: string, pointId?: string) {
    const direct = pointId ? this.refs.pointObjects.get(pointId) : undefined
    const refs = direct?.map(entry => entry.ref) ?? this.refs.entityObjects.get(entityId) ?? []
    const nodes: Object2D[] = []
    let hidden = false
    for (const ref of refs) {
      const node = this.nodes.get(ref.uuid)
      if (!node) continue
      if (visibleBounds(node)) nodes.push(node)
      else if (!shown(node) || extent(node, true)) hidden = true
    }
    const priority = direct ? pointId : undefined
    nodes.sort((a, b) => rank(a, entityId, priority) - rank(b, entityId, priority))
    const status = nodes.length ? 'ready' : hidden ? 'hidden' : refs.length ? 'empty' : 'missing'
    return { status, nodes, fallback: !!pointId && !direct }
  }
}
