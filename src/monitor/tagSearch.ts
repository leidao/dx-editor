import { getEffectiveLineRole, isEffectiveBusbar } from '#core/topology/lineRole'
import type { IObject } from '@/dxCanvas'
import { buildPinyinTokens, normalizeGridText } from '#core/text/pinyin'
import { EFFECTS, getAllowedConditions, type Binding, type Drawing, type DrawingPage, type Entity, type Point, type Project } from './model'
import { kindOf, restrictions } from './references'

export type BindingHealth = 'bound' | 'unbound' | 'issue'
export type BindingHealthFilter = 'all' | BindingHealth

export type BindingIssueKind =
  | 'missing_entity'
  | 'missing_point'
  | 'invalid_condition'
  | 'duplicate_binding'

export type BindingIssue = {
  kind: BindingIssueKind
  message: string
  pointId?: string
}

export type IndexedBinding = {
  pointId: string
  pointName: string
  pointKey: string
  effect: string
  effectLabel: string
  unit: string
  valid: boolean
  closedPointId?: string
  closedPointName?: string
  closedPointKey?: string
}

export type DeviceTagEntry = {
  uuid: string
  name: string
  tag: string
  kind: string
  entityId?: string
  entityCode?: string
  entityName?: string
  voltage?: string
  location?: string
  path: string
  position: [number, number]
  bindings: IndexedBinding[]
  health: BindingHealth
  issues: BindingIssue[]
  restricted: boolean
  restrictionText: string
  searchText: string
  pageId?: string
  pageName?: string
}

export type HealthCounts = {
  all: number
  bound: number
  unbound: number
  issue: number
}

export type TagSearchQuery = {
  query?: string
  health?: BindingHealthFilter
}

export type TagSearchResult = {
  items: DeviceTagEntry[]
  /** 索引全量健康度计数 */
  totalCounts: HealthCounts
  /** 仅按关键词过滤后各健康度分类的命中计数（便于筛选徽标联动） */
  matchedCounts: HealthCounts
}

function safeString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function safePosition(value: unknown): [number, number] {
  if (Array.isArray(value) && value.length >= 2) {
    const x = Number(value[0])
    const y = Number(value[1])
    if (Number.isFinite(x) && Number.isFinite(y)) return [x, y]
  }
  return [0, 0]
}

function effectLabelOf(effect: string): string {
  if (Object.hasOwn(EFFECTS, effect)) return EFFECTS[effect as keyof typeof EFFECTS]
  return effect || '未定义效果'
}

function categoryOf(node: IObject): string {
  const widget = safeString(node.userData?.widget)
  if (widget) return widget
  if (node.tag === 'Img') return 'device'
  if (node.tag === 'Line') {
    if (isEffectiveBusbar(node)) return 'busbar'
    const role = safeString(node.userData?.role)
    if (role && role !== 'busbar') return role
    return getEffectiveLineRole(node)
  }
  return safeString(node.tag) || 'object'
}

function displayRank(node: IObject): number {
  const widget = safeString(node.userData?.widget)
  if (node.tag === 'Img' || widget === 'breaker' || widget === 'tie') return 0
  if (widget) return 1
  if (node.tag === 'Line' && isEffectiveBusbar(node)) return 2
  return 3
}

function shouldIndexNode(node: IObject, hasEntityId: boolean, hasBindings: boolean): boolean {
  const data = node.userData && typeof node.userData === 'object' ? node.userData : {}
  if (hasBindings) return true
  if (safeString(data.widget)) return true
  if (
    data.pageLink &&
    typeof data.pageLink === 'object' &&
    !Array.isArray(data.pageLink) &&
    Boolean(safeString((data.pageLink as { targetPageId?: unknown }).targetPageId))
  ) {
    return true
  }
  if (node.tag === 'Img') {
    if (data.junction === true) return hasEntityId
    if (node.hittable === false && !hasEntityId) return false
    return true
  }
  if (node.tag === 'Line') {
    if (isEffectiveBusbar(node)) return true
    return hasEntityId
  }
  // 排除仅作静态说明文字且未绑定测点的纯 Text 标签，避免淹没设备列表
  if (node.tag === 'Text') return false
  return hasEntityId
}

/**
 * 从当前场景图元与工程测点配置提取统一检索索引，并完成绑定健康度分析。
 * 纯函数实现，对空场景与畸形字段保持零异常容错。
 */
export function buildDeviceTagIndex(
  project?: Partial<Project> | null,
  children?: IObject[] | null,
  pages?: DrawingPage[] | null
): DeviceTagEntry[] {
  const entities = Array.isArray(project?.entities) ? project.entities : []
  const points = Array.isArray(project?.points) ? project.points : []
  const multiPage = Array.isArray(pages) && pages.length > 1
  const pageList: Array<{ id?: string; name?: string; children: unknown }> = multiPage
    ? pages.map(page => ({
        id: safeString(page?.id),
        name: safeString(page?.name),
        children: page?.children
      }))
    : [
        {
          children:
            Array.isArray(pages) && pages.length === 1 && Array.isArray(pages[0]?.children)
              ? pages[0].children
              : Array.isArray(children)
                ? children
                : []
        }
      ]

  const entityMap = new Map<string, Entity>()
  for (const entity of entities) {
    if (entity && typeof entity === 'object' && typeof entity.id === 'string' && entity.id) {
      entityMap.set(entity.id, entity)
    }
  }

  const pointMap = new Map<string, Point>()
  for (const point of points) {
    if (point && typeof point === 'object' && typeof point.id === 'string' && point.id) {
      pointMap.set(point.id, point)
    }
  }

  type DraftRecord = {
    node: IObject
    uuid: string
    name: string
    tag: string
    kind: string
    category: string
    rank: number
    order: number
    entityId?: string
    entity?: Entity
    path: string
    position: [number, number]
    restrictionText: string
    textContent: string
    bindings: IndexedBinding[]
    issues: BindingIssue[]
    duplicateKeys: Array<{ key: string; pointId: string; pointLabel: string }>
    pageId?: string
    pageName?: string
  }

  const drafts: DraftRecord[] = []
  const categoryPointOwners = new Map<string, Set<string>>()
  const seenUuids = new Set<string>()
  let order = 0

  function visit(
    nodes: unknown,
    parentNames: string[],
    inheritedRestriction: string,
    pageScope: { id?: string; name?: string }
  ) {
    if (!Array.isArray(nodes)) return
    for (const raw of nodes) {
      if (!raw || typeof raw !== 'object') continue
      const node = raw as IObject
      const uuid = safeString(node.uuid)
      const tag = safeString(node.tag) || 'Object'
      const data = node.userData && typeof node.userData === 'object' ? node.userData : {}
      const rawBindings = Array.isArray(data.bindings) ? data.bindings : []
      const entityId = safeString(data.entityId) || undefined
      const fallbackKind = kindOf(node)
      const nodeName = safeString(node.name) || fallbackKind
      const selfRestriction = restrictions(node)
      const restrictionText = [inheritedRestriction, selfRestriction].filter(Boolean).join(' · ')

      if (uuid && !seenUuids.has(uuid) && shouldIndexNode(node, Boolean(entityId), rawBindings.length > 0)) {
        seenUuids.add(uuid)
        const entity = entityId ? entityMap.get(entityId) : undefined
        const issues: BindingIssue[] = []
        const indexedBindings: IndexedBinding[] = []
        const localSeen = new Set<string>()
        const duplicateKeys: Array<{ key: string; pointId: string; pointLabel: string }> = []
        const category = categoryOf(node)

        if (entityId && !entity) {
          issues.push({
            kind: 'missing_entity',
            message: `关联设备实体「${entityId}」不存在`
          })
        }

        for (const rawRule of rawBindings) {
          if (!rawRule || typeof rawRule !== 'object') {
            issues.push({
              kind: 'missing_point',
              message: '存在畸形或空的测点绑定规则'
            })
            continue
          }
          const rule = rawRule as Partial<Binding>
          const pointId = safeString(rule.pointId)
          const effect = safeString(rule.effect)
          const effectLabel = effectLabelOf(effect)
          const point = pointId ? pointMap.get(pointId) : undefined
          const pointLabel = point ? `${point.name || point.key || point.id}` : pointId || '空测点'

          let ruleValid = true
          if (!pointId || !point) {
            ruleValid = false
            issues.push({
              kind: 'missing_point',
              pointId: pointId || undefined,
              message: `引用了无效测点「${pointId || '空'}」`
            })
          } else {
            const when = safeString(rule.when)
            if (when && !getAllowedConditions(point).includes(when as Binding['when'])) {
              ruleValid = false
              issues.push({
                kind: 'invalid_condition',
                pointId,
                message: `测点「${pointLabel}」的条件与数据类型不匹配`
              })
            } else if (when === 'alarm' && point.low === undefined && point.high === undefined) {
              ruleValid = false
              issues.push({
                kind: 'invalid_condition',
                pointId,
                message: `测点「${pointLabel}」缺少越限阈值配置`
              })
            }
          }

          const closedPointId = safeString(rule.closedPointId)
          const closedPoint = closedPointId ? pointMap.get(closedPointId) : undefined
          if (closedPointId && !closedPoint) {
            ruleValid = false
            issues.push({
              kind: 'missing_point',
              pointId: closedPointId,
              message: `合位条件引用了无效测点「${closedPointId}」`
            })
          }

          if (pointId) {
            const localKey = `${pointId}::${effect}`
            if (localSeen.has(localKey)) {
              issues.push({
                kind: 'duplicate_binding',
                pointId,
                message: `同一图元重复绑定测点「${pointLabel}」`
              })
            } else {
              localSeen.add(localKey)
            }

            // 跨图元重复绑定检测：同一页面内同类别设备/组件（排除共享状态变色或潮流的导线）绑定同一 (pointId, effect) 视为重复配置
            if (point && category !== 'wire') {
              const scopePrefix = pageScope.id ? `${pageScope.id}::` : ''
              const globalKey = `${scopePrefix}${category}::${pointId}::${effect}`
              let owners = categoryPointOwners.get(globalKey)
              if (!owners) {
                owners = new Set()
                categoryPointOwners.set(globalKey, owners)
              }
              owners.add(uuid)
              duplicateKeys.push({ key: globalKey, pointId, pointLabel })
            }
          }

          indexedBindings.push({
            pointId,
            pointName: point?.name || pointId || '未知测点',
            pointKey: point?.key || '',
            effect,
            effectLabel,
            unit: point?.unit || '',
            valid: ruleValid,
            closedPointId: closedPointId || undefined,
            closedPointName: closedPoint?.name,
            closedPointKey: closedPoint?.key
          })
        }

        const kind = entity?.kind && (node.tag === 'Img' || node.tag === 'Box') && !data.widget ? entity.kind : fallbackKind
        const textContent = node.tag === 'Text' ? safeString(node.text) : ''

        drafts.push({
          node,
          uuid,
          name: nodeName,
          tag,
          kind,
          category,
          rank: displayRank(node),
          order: order++,
          entityId,
          entity,
          path: parentNames.join(' / '),
          position: safePosition(node.position),
          restrictionText,
          textContent,
          bindings: indexedBindings,
          issues,
          duplicateKeys,
          pageId: pageScope.id,
          pageName: pageScope.name
        })
      }

      if (Array.isArray(node.children) && node.children.length > 0) {
        visit(node.children, [...parentNames, nodeName], restrictionText, pageScope)
      }
    }
  }

  for (const page of pageList) {
    visit(page.children, [], '', multiPage ? { id: page.id, name: page.name } : {})
  }

  // 合并跨图元重复绑定诊断并生成最终索引项
  const entries: DeviceTagEntry[] = drafts.map(draft => {
    const issues = draft.issues.slice()
    const reportedDuplicate = new Set<string>()
    for (const { key, pointId, pointLabel } of draft.duplicateKeys) {
      const owners = categoryPointOwners.get(key)
      if (owners && owners.size > 1 && !reportedDuplicate.has(pointId)) {
        reportedDuplicate.add(pointId)
        issues.push({
          kind: 'duplicate_binding',
          pointId,
          message: `与其他图元重复绑定测点「${pointLabel}」（共 ${owners.size} 处）`
        })
      }
    }

    const health: BindingHealth =
      issues.length > 0 ? 'issue' : draft.bindings.length > 0 ? 'bound' : 'unbound'

    const tokens: string[] = [
      draft.uuid,
      draft.name,
      draft.kind,
      draft.tag,
      draft.entityId ?? '',
      draft.entity?.code ?? '',
      draft.entity?.name ?? '',
      draft.entity?.kind ?? '',
      draft.entity?.voltage ?? '',
      draft.entity?.location ?? '',
      draft.pageName ?? '',
      draft.path,
      draft.textContent,
      ...draft.bindings.flatMap(b => [
        b.pointId,
        b.pointName,
        b.pointKey,
        b.effect,
        b.effectLabel,
        b.closedPointId ?? '',
        b.closedPointName ?? '',
        b.closedPointKey ?? ''
      ]),
      ...issues.map(i => i.message)
    ]
    const pinyinTokens = [
      ...buildPinyinTokens(draft.name),
      ...buildPinyinTokens(draft.entity?.name ?? ''),
      ...buildPinyinTokens(draft.entity?.kind ?? ''),
      ...buildPinyinTokens(draft.entity?.location ?? ''),
      ...buildPinyinTokens(draft.pageName ?? '')
    ]
    const rawJoined = tokens.filter(Boolean).join(' ').toLocaleLowerCase()
    const normalizedJoined = normalizeGridText(rawJoined)
    const searchText = [rawJoined, normalizedJoined, ...pinyinTokens].filter(Boolean).join(' ')

    return {
      uuid: draft.uuid,
      name: draft.name,
      tag: draft.tag,
      kind: draft.kind,
      entityId: draft.entityId,
      entityCode: draft.entity?.code,
      entityName: draft.entity?.name,
      voltage: draft.entity?.voltage,
      location: draft.entity?.location,
      path: draft.path,
      position: draft.position,
      bindings: draft.bindings,
      health,
      issues,
      restricted: Boolean(draft.restrictionText),
      restrictionText: draft.restrictionText,
      searchText,
      ...(multiPage && draft.pageId ? { pageId: draft.pageId, pageName: draft.pageName ?? '' } : {})
    }
  })

  // 保持稳定的图元优先级排序（设备 -> 监控组件 -> 母线 -> 导线）
  const rankByUuid = new Map(drafts.map(d => [d.uuid, { rank: d.rank, order: d.order }]))
  entries.sort((a, b) => {
    const ra = rankByUuid.get(a.uuid)!
    const rb = rankByUuid.get(b.uuid)!
    if (ra.rank !== rb.rank) return ra.rank - rb.rank
    return ra.order - rb.order
  })

  return entries
}

/** 面向 Drawing 的便捷检索索引入口：单页工程保持原样，多页工程跨全页索引并附带 pageId / pageName。 */
export function buildDrawingDeviceTagIndex(drawing?: Partial<Drawing> | null): DeviceTagEntry[] {
  if (!drawing || typeof drawing !== 'object') return []
  return buildDeviceTagIndex(drawing.project, drawing.children, drawing.pages)
}

function emptyCounts(): HealthCounts {
  return { all: 0, bound: 0, unbound: 0, issue: 0 }
}

function countByHealth(entries: DeviceTagEntry[]): HealthCounts {
  const counts = emptyCounts()
  counts.all = entries.length
  for (const entry of entries) {
    counts[entry.health]++
  }
  return counts
}

function relevanceScore(entry: DeviceTagEntry, normalizedQuery: string): number {
  if (!normalizedQuery) return 0
  const gridQuery = normalizeGridText(normalizedQuery)
  const name = entry.name.toLocaleLowerCase()
  const normName = normalizeGridText(entry.name)
  const code = (entry.entityCode ?? '').toLocaleLowerCase()
  const entityName = (entry.entityName ?? '').toLocaleLowerCase()
  const normEntityName = normalizeGridText(entry.entityName ?? '')
  const uuid = entry.uuid.toLocaleLowerCase()
  if (name === normalizedQuery || normName === gridQuery || code === normalizedQuery || uuid === normalizedQuery) return 0
  if (
    name.startsWith(normalizedQuery) ||
    normName.startsWith(gridQuery) ||
    code.startsWith(normalizedQuery) ||
    entityName.startsWith(normalizedQuery) ||
    normEntityName.startsWith(gridQuery)
  ) {
    return 1
  }
  if (entry.bindings.some(b => {
    const pn = b.pointName.toLocaleLowerCase()
    const pk = b.pointKey.toLocaleLowerCase()
    const pid = b.pointId.toLocaleLowerCase()
    return pn === normalizedQuery || pk === normalizedQuery || pid === normalizedQuery
  })) {
    return 2
  }
  if (
    name.includes(normalizedQuery) ||
    normName.includes(gridQuery) ||
    code.includes(normalizedQuery) ||
    entityName.includes(normalizedQuery) ||
    normEntityName.includes(gridQuery)
  ) {
    return 3
  }
  if ((entry.kind ?? '').toLocaleLowerCase().includes(normalizedQuery)) {
    return 3.5
  }
  return 4
}

/**
 * 多维过滤设备与测点索引：支持大小写不敏感、中文、拼音与简拼、罗马数字归一化、多词空格交集、特殊字符安全匹配与健康度分类筛选。
 */
export function filterDeviceTagEntries(
  entries: readonly DeviceTagEntry[] | null | undefined,
  options: TagSearchQuery = {}
): TagSearchResult {
  const list = Array.isArray(entries) ? entries : []
  const totalCounts = countByHealth(list)
  const rawQuery = typeof options.query === 'string' ? options.query : ''
  const normalized = rawQuery.trim().toLocaleLowerCase()
  const tokens = normalized
    ? normalized.split(/\s+/).filter(Boolean).map(raw => ({ raw, norm: normalizeGridText(raw) }))
    : []
  const health: BindingHealthFilter =
    options.health === 'bound' || options.health === 'unbound' || options.health === 'issue'
      ? options.health
      : 'all'

  const queryMatched =
    tokens.length === 0
      ? list.slice()
      : list.filter(entry =>
          tokens.every(({ raw, norm }) =>
            entry.searchText.includes(raw) || (Boolean(norm) && entry.searchText.includes(norm))
          )
        )

  const matchedCounts = countByHealth(queryMatched)
  const filtered = health === 'all' ? queryMatched : queryMatched.filter(entry => entry.health === health)

  if (normalized) {
    const scores = new Map(filtered.map(entry => [entry.uuid, relevanceScore(entry, normalized)]))
    filtered.sort((a, b) => (scores.get(a.uuid) ?? 4) - (scores.get(b.uuid) ?? 4))
  }

  return {
    items: filtered,
    totalCounts,
    matchedCounts
  }
}
