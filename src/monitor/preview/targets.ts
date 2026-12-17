import { Bounds, Box, Group, type Object2D, type Vector2 } from '@/dxCanvas'
import type { Binding, Drawing } from '../model'
import { hasInk } from '../ink'
import { bindingPoints, buildReferenceIndex, type ReferenceIndex } from '../references'

export type PreviewSelection = {
  entityId: string
  pointId?: string
  relatedPoints?: string[]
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

  constructor(root: Group, drawing: Drawing) {
    this.refs = buildReferenceIndex(drawing.project, drawing.children)
    const owners = new Map(drawing.project.points.map(point => [point.id, point.entityId]))
    root.traverse(node => {
      if (node === root) return
      const bindings: Binding[] = node.userData.bindings ?? []
      const primary = bindings.find(b => b.effect === 'value') ?? bindings.find(b => b.effect === 'bar') ??
        bindings.find(b => b.effect === 'color') ?? bindings[0]
      const entityId = node.userData.entityId || (primary && owners.get(primary.pointId))
      if (entityId) {
        const relatedPoints = [...new Set(bindings.flatMap(bindingPoints).filter(id => owners.get(id) !== entityId))]
        this.nodes.set(node.uuid, node)
        this.selections.set(node, { entityId, pointId: primary?.pointId, relatedPoints })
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

  hasReadout(pointId: string, entityId: string, inView: (bounds: Bounds) => boolean) {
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
