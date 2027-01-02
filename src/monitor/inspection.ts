import type { IObject } from '@dx/canvas'
import { analyzeDrawingTopology, getEffectiveLineRole } from '#core/topology/topologyCore'
import { bindingPoints, buildMultiPageReferenceIndex, buildReferenceIndex, restrictions } from './references'
import { EFFECTS, getAllowedConditions, type Binding, type Drawing, type Point } from './model'
import { getAllDrawingPages, isMultiPageDrawing } from './pages'
import { SOURCE_METHOD } from './rules'

const primaryEffects: Record<string, { label: string, effect: Binding['effect'] }> = {
  readout: { label: '数值框', effect: 'value' }, trend: { label: '趋势图', effect: 'value' },
  bar: { label: '进度条', effect: 'bar' }, tank: { label: '液位罐', effect: 'bar' },
  tankIso: { label: '立体液位罐', effect: 'bar' }, lamp: { label: '指示灯', effect: 'color' },
  tie: { label: '母联', effect: 'color' }, breaker: { label: '断路器', effect: 'color' }
}

export type Finding = {
  label: string
  reason: string
  level: 'error' | 'warning' | 'info'
  action?: 'binding' | 'wiring'
  endpoint?: 'start' | 'end'
  uuid?: string
  entityId?: string
  sourceId?: string
  tab?: 'entities' | 'points' | 'sources'
  path?: string
  position?: [number, number]
  restriction?: string
  detail?: string
  pointId?: string
  effect?: Binding['effect']
  pageId?: string
  pageName?: string
}

const rank = { error: 0, warning: 1, info: 2 }

export function filterFindings(findings: Finding[], level: Finding['level'] | 'all', query: string) {
  const term = query.trim().toLowerCase().replaceAll(' / ', '/')
  return findings.filter(item => {
    if (level !== 'all' && item.level !== level) return false
    if (!term) return true
    const path = item.path ? item.path + ' / ' + item.label : item.label
    return [item.pageName, path, item.detail, item.reason, item.restriction]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .replaceAll(' / ', '/')
      .includes(term)
  })
}

function nameOf(node: IObject): string {
  return node.name || node.tag
}

function bindingIssue(binding: Binding, point?: Point) {
  if (!point) return '规则引用的测点不存在'
  if (!getAllowedConditions(point).includes(binding.when)) {
    if (binding.when === 'on' || binding.when === 'off') {
      return `「${point.name}」的开关条件不适用于${point.type === 'number' ? '数值' : '文本'}测点`
    }
    return `「${point.name}」的数值条件应使用数值测点`
  }
  if (binding.when === 'alarm' && point.low === undefined && point.high === undefined) {
    return `「${point.name}」需要设置越限阈值`
  }
}

export function inspectDrawing(drawing: Drawing) {
  const { project } = drawing
  const multiPage = isMultiPageDrawing(drawing)
  const pages = getAllDrawingPages(drawing)
  const pageIds = new Set(pages.map(page => page.id))
  const findings: Finding[] = []
  const pointMap = new Map(project.points.map(point => [point.id, point]))
  const entities = new Map(project.entities.map(entity => [entity.id, entity.code + ' · ' + entity.name]))
  const used = new Set<string>()
  const references = multiPage
    ? buildMultiPageReferenceIndex(project, pages)
    : buildReferenceIndex(project, pages[0]?.children ?? [])
  const refs = new Map<string, string[]>()
  for (const [entityId, targets] of references.entityObjects) refs.set(entityId, targets.map(target => target.uuid))
  let totalObjects = 0
  let bound = 0
  let rules = 0

  for (const page of pages) {
    const pageChildren = Array.isArray(page.children) ? page.children : []
    const pageMeta = multiPage ? { pageId: page.id, pageName: page.name } : {}
    const objects = new Map<string, { node: IObject, parents: IObject[] }>()
    const connectionCounts = new Map<string, number>()

    // Index first so a wire can reference a target later in the drawing.
    const index = (nodes: IObject[], parents: IObject[]) => {
      for (const node of nodes) {
        objects.set(node.uuid, { node, parents })
        if (node.tag === 'Line' && node.userData?.connections) {
          for (const end of ['start', 'end']) {
            const id = node.userData.connections[end]?.targetId
            if (id) connectionCounts.set(id, (connectionCounts.get(id) ?? 0) + 1)
          }
        }
        if (node.children?.length) index(node.children, [...parents, node])
      }
    }
    index(pageChildren, [])
    totalObjects += objects.size

    for (const { node, parents } of objects.values()) {
      const { uuid, tag } = node
      const { entityId, bindings = [], connections = {}, role, widget, pageLink } = node.userData ?? {}
      const related = new Set<string>()
      const issues: Omit<Finding, 'label'>[] = []
      if (entityId) {
        if (!entities.has(entityId)) issues.push({ level: 'error', action: 'binding', reason: '关联的实体不存在' })
        related.add(entityId)
      }
      if (tag === 'Line' && getEffectiveLineRole(node) === 'wire' && role !== 'busbar' && role !== 'drawing') {
        const missing = (['start', 'end'] as const).filter(side => !objects.has(connections[side]?.targetId))
        const broken = missing.filter(side => connections[side])
        if (broken.length) {
          const ends = broken.length === 2 ? '两端' : broken[0] === 'start' ? '起点' : '终点'
          issues.push({ level: 'error', action: 'wiring', endpoint: broken[0], reason: `${ends}连接的目标不存在` })
        } else if (missing.length) {
          issues.push({
            level: 'warning', action: 'wiring', endpoint: missing[0],
            reason: missing.length === 2 ? '导线两端均未连接' : `${missing[0] === 'start' ? '起点' : '终点'}未连接`
          })
        }
      }
      const primary = primaryEffects[widget]
      if (primary && !bindings.some((rule: Binding) => rule.effect === primary.effect)) {
        issues.push({ level: 'warning', action: 'binding', reason: `${primary.label}尚未绑定「${EFFECTS[primary.effect]}」规则` })
      } else if (tag === 'Img' && node.userData?.junction) {
        const degree = connectionCounts.get(uuid) ?? 0
        if (degree === 0) {
          issues.push({ level: 'warning', action: 'wiring', reason: '连接点未接入导线' })
        } else if (degree === 1) {
          issues.push({ level: 'warning', action: 'wiring', reason: '连接点仅接入单端导线，未形成分支或延续' })
        }
      } else if (tag === 'Img' && !entityId && !bindings.length) {
        issues.push({ level: 'info', reason: '图元未关联实体，可作为静态符号保留' })
      }
      if (pageLink && typeof pageLink === 'object' && !Array.isArray(pageLink)) {
        const targetPageId = typeof pageLink.targetPageId === 'string' ? pageLink.targetPageId : ''
        if (!targetPageId || !pageIds.has(targetPageId)) {
          issues.push({ level: 'warning', action: 'binding', reason: '子画面下钻目标页不存在' })
        } else if (targetPageId === page.id) {
          issues.push({ level: 'warning', action: 'binding', reason: '子画面下钻目标页不能指向当前页自身' })
        }
        if (pageLink.focusEntityId !== undefined) {
          const focusEntityId = typeof pageLink.focusEntityId === 'string' ? pageLink.focusEntityId : ''
          if (!focusEntityId || !entities.has(focusEntityId)) {
            issues.push({ level: 'warning', action: 'binding', reason: '子画面下钻聚焦的目标设备实体不存在' })
          }
        }
      }
      if (bindings.length) bound++
      for (const binding of bindings as Binding[]) {
        rules++
        const point = pointMap.get(binding.pointId)
        for (const id of bindingPoints(binding)) {
          const linked = pointMap.get(id)
          if (!linked) continue
          related.add(linked.entityId)
          used.add(id)
        }
        const reason = bindingIssue(binding, point)
        if (reason && !issues.some(issue => issue.pointId === binding.pointId && issue.reason === reason)) {
          issues.push({ level: 'error', action: 'binding', reason, pointId: binding.pointId, effect: binding.effect })
        }
      }
      if (!issues.length) continue
      const path = parents.map(nameOf).join(' / ')
      const restriction = [...parents, node].map(restrictions).filter(Boolean).join(' · ')
      for (const issue of issues) {
        const signal = issue.pointId && pointMap.get(issue.pointId)
        const devices = signal ? new Set([entityId, signal.entityId]) : related
        const keys = issue.pointId ? [signal ? signal.key : issue.pointId]
          : new Set((bindings as Binding[]).flatMap(bindingPoints).map(id => pointMap.get(id)?.key))
        const detail = [...Array.from(devices, id => entities.get(id)), ...keys].filter(Boolean).join(' / ')
        findings.push({
          ...issue,
          uuid,
          label: nameOf(node),
          path,
          position: node.position ?? [0, 0],
          restriction,
          detail,
          ...pageMeta
        })
      }
    }

    const topology = analyzeDrawingTopology(pageChildren)
    for (const overlap of topology.collinearOverlaps) {
      for (const [selfId, otherName] of [
        [overlap.wireAId, overlap.wireBName],
        [overlap.wireBId, overlap.wireAName]
      ] as const) {
        const entry = objects.get(selfId)
        if (!entry) continue
        const { node, parents } = entry
        const path = parents.map(nameOf).join(' / ')
        const restriction = [...parents, node].map(restrictions).filter(Boolean).join(' · ')
        findings.push({
          uuid: selfId,
          label: nameOf(node),
          level: 'warning',
          action: 'wiring',
          reason: `与非同网导线「${otherName}」存在共线重叠（约 ${Math.round(overlap.overlapLength)} px），未建立电气连接`,
          path,
          position: node.position ?? [0, 0],
          restriction,
          detail: `仅告警不自动合并拓扑 · 重叠中点 (${Math.round(overlap.midpoint[0])}, ${Math.round(overlap.midpoint[1])})`,
          ...pageMeta
        })
      }
    }
  }

  const withPoints = new Set(project.points.map(point => point.entityId))
  for (const entity of project.entities) {
    const item = { label: entity.name, detail: entity.code, entityId: entity.id }
    if (!refs.has(entity.id)) {
      findings.push({ ...item, level: 'warning', tab: 'entities', reason: '实体尚未关联图形' })
    }
    if (!withPoints.has(entity.id)) {
      findings.push({ ...item, level: 'warning', tab: 'points', reason: '实体尚未配置测点' })
    }
  }
  const usedSources = new Set(project.points.map(point => point.sourceId))
  for (const source of project.sources) {
    if (source.kind !== 'sim' && !usedSources.has(source.id)) {
      findings.push({
        label: source.name, level: 'info', tab: 'sources', sourceId: source.id,
        detail: SOURCE_METHOD[source.kind] + ' · ' + source.id, reason: '当前数据源没有测点'
      })
    }
  }
  findings.sort((a, b) => rank[a.level] - rank[b.level])
  return { findings, rules, bound, objects: totalObjects, used: used.size, refs, references }
}

export type Inspection = ReturnType<typeof inspectDrawing>
