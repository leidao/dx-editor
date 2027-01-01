import { getEffectiveLineRole } from '#core/topology/lineRole'
import type { IObject } from '@/dxCanvas'
import type { Binding, DrawingPage, Point, Project } from './model'
import { drawingNames, type PathKind } from '../dxCanvas/objects/drawingPath'

export type CanvasRef = {
  uuid: string
  name: string
  tag: string
  entityId?: string
  bindings: Binding[]
  kind: string
  position: [number, number]
  path: string
  restriction: string
  pageId?: string
  pageName?: string
}

export type PointBindingRef = { ref: CanvasRef, effects: Binding['effect'][] }

export function bindingPoints(rule: Binding) {
  return rule.closedPointId ? [rule.pointId, rule.closedPointId] : [rule.pointId]
}

const widgetLabels = new Map(Object.entries({
  readout: '数值框', lamp: '指示灯', bar: '进度条', trend: '趋势图', breaker: '断路器', tie: '母联'
}))
const typeLabels = new Map(Object.entries({
  Group: '组合', Box: '标签', Ellipse: '椭圆', Text: '文字', Rect: '矩形', Img: '图元'
}))

export function kindOf(node: IObject) {
  if (node.tag === 'Img' && node.userData?.junction) return '连接点'
  if (node.tag === 'Rect' && node.userData?.table) return '表格'
  if (node.tag === 'Line') {
    const role = getEffectiveLineRole(node)
    if (role === 'drawing') return drawingNames[node.userData?.pathKind as PathKind] ?? '折线'
    return role === 'busbar' ? '母线' : '导线'
  }
  return widgetLabels.get(node.userData?.widget) ?? typeLabels.get(node.tag) ?? node.tag
}

export function restrictions(node: IObject) {
  const reasons = []
  if (node.visible === false) reasons.push('已隐藏')
  if (node.locked) reasons.push('已锁定')
  if (node.hittable === false) reasons.push('禁止命中')
  return reasons.length ? `「${node.name || kindOf(node)}」${reasons.join('、')}` : ''
}

function append<T>(index: Map<string, T[]>, key: string, item: T) {
  const entries = index.get(key)
  if (entries) entries.push(item)
  else index.set(key, [item])
}

/** One diagram can display signals from several devices. The same object
 * appears only once per queried entity, and once per point with all effects. */
export function buildReferenceIndex(project: Project, children: IObject[]) {
  const entityObjects = new Map<string, CanvasRef[]>()
  const pointObjects = new Map<string, PointBindingRef[]>()
  const entityPoints = new Map<string, Point[]>()
  const sourcePoints = new Map<string, Point[]>()
  const pointOwners = new Map<string, string>()
  for (const point of project.points) {
    pointOwners.set(point.id, point.entityId)
    append(entityPoints, point.entityId, point)
    append(sourcePoints, point.sourceId, point)
  }

  function visit(nodes: IObject[], path: string, inherited: string) {
    for (const node of nodes) {
      const { entityId, bindings = [] } = node.userData ?? {}
      const name = node.name || kindOf(node)
      const restriction = [inherited, restrictions(node)].filter(Boolean).join(' · ')
      if (entityId || bindings.length) {
        const ref: CanvasRef = {
          uuid: node.uuid, name, tag: node.tag, entityId, bindings, path,
          position: node.position ?? [0, 0], kind: kindOf(node), restriction
        }
        const devices = new Set<string>()
        if (entityId) devices.add(entityId)
        const byPoint = new Map<string, Set<Binding['effect']>>()
        for (const binding of bindings as Binding[]) {
          for (const pointId of bindingPoints(binding)) {
            const owner = pointOwners.get(pointId)
            if (owner) devices.add(owner)
            const set = byPoint.get(pointId) ?? new Set()
            set.add(binding.effect)
            byPoint.set(pointId, set)
          }
        }
        for (const device of devices) append(entityObjects, device, ref)
        for (const [pointId, effects] of byPoint) append(pointObjects, pointId, { ref, effects: [...effects] })
      }
      if (node.children?.length) visit(node.children, path ? path + ' / ' + name : name, restriction)
    }
  }
  visit(children, '', '')
  for (const refs of entityObjects.values()) {
    refs.sort((a, b) => Number(b.tag === 'Img') - Number(a.tag === 'Img'))
  }
  return { entityObjects, pointObjects, entityPoints, sourcePoints }
}

/** 汇总多页工程所有页面的实体与测点引用，每个引用附带所属 pageId 与 pageName。 */
export function buildMultiPageReferenceIndex(project: Project, pages: DrawingPage[]) {
  const entityObjects = new Map<string, CanvasRef[]>()
  const pointObjects = new Map<string, PointBindingRef[]>()
  const entityPoints = new Map<string, Point[]>()
  const sourcePoints = new Map<string, Point[]>()
  const pointOwners = new Map<string, string>()
  for (const point of project.points) {
    pointOwners.set(point.id, point.entityId)
    append(entityPoints, point.entityId, point)
    append(sourcePoints, point.sourceId, point)
  }

  for (const page of pages) {
    const pageMeta = { pageId: page.id, pageName: page.name }
    const visit = (nodes: IObject[], path: string, inherited: string) => {
      for (const node of nodes) {
        const { entityId, bindings = [] } = node.userData ?? {}
        const name = node.name || kindOf(node)
        const restriction = [inherited, restrictions(node)].filter(Boolean).join(' · ')
        if (entityId || bindings.length) {
          const ref: CanvasRef = {
            uuid: node.uuid,
            name,
            tag: node.tag,
            entityId,
            bindings,
            path,
            position: node.position ?? [0, 0],
            kind: kindOf(node),
            restriction,
            ...pageMeta
          }
          const devices = new Set<string>()
          if (entityId) devices.add(entityId)
          const byPoint = new Map<string, Set<Binding['effect']>>()
          for (const binding of bindings as Binding[]) {
            for (const pointId of bindingPoints(binding)) {
              const owner = pointOwners.get(pointId)
              if (owner) devices.add(owner)
              const set = byPoint.get(pointId) ?? new Set()
              set.add(binding.effect)
              byPoint.set(pointId, set)
            }
          }
          for (const device of devices) append(entityObjects, device, ref)
          for (const [pointId, effects] of byPoint) append(pointObjects, pointId, { ref, effects: [...effects] })
        }
        if (node.children?.length) visit(node.children, path ? path + ' / ' + name : name, restriction)
      }
    }
    visit(Array.isArray(page.children) ? page.children : [], '', '')
  }

  for (const refs of entityObjects.values()) {
    refs.sort((a, b) => Number(b.tag === 'Img') - Number(a.tag === 'Img'))
  }
  return { entityObjects, pointObjects, entityPoints, sourcePoints }
}

export type ReferenceIndex = ReturnType<typeof buildReferenceIndex>
