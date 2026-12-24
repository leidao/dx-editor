import {
  TIDE_REGIMES,
  type DatasetDiagnostics,
  type EdgeCategory,
  type GridDataset,
  type GridEdgeRecord,
  type GridNodeRecord,
  type NodeCategory,
  type PolylineSegmentMetric,
  type RawGridPayload,
  type RawMappingItem,
  type TideValues
} from './types'

const MAX_MAPPING_ITEMS = 25_000
const MAX_VIRTUAL_TRAVERSAL_DEPTH = 16
const COLOCATED_DISTANCE_WORLD = 14

export const NODE_CATEGORY_LABELS: Record<NodeCategory, string> = {
  gasTurbine: '燃机电厂',
  powerPlant: '发电厂',
  converterStation: '换流站',
  substation: '变电站',
  switchStation: '开关站',
  storageStation: '抽水蓄能',
  offshoreWind: '海上风电',
  onshoreWind: '陆上风电',
  solarStation: '光伏电站',
  externalNode: '跨区/跨江外送端',
  linkPoint: '直流联络端点'
}

export const RAW_BIZ_TYPE_LABELS: Record<string, string> = {
  substation: '变电站',
  powerPlant: '发电厂',
  converterStation: '换流站',
  switchStation: '开关站',
  storageStation: '抽蓄电站',
  offshoreWind: '海上风电',
  onshoreWind: '陆上风电',
  solarStation: '光伏站',
  externalNode: '外送节点',
  linkPoint: '联络线端点'
}

export const EDGE_CATEGORY_LABELS: Record<EdgeCategory, string> = {
  uhv1000: '1000kV 特高压交流',
  hvdc1011: '特高压直流 / 省间联络',
  riverRed1012: '500kV 过江通道',
  riverPurple1013: '1000kV 特高压过江通道',
  keyChannel1014: '500kV 重点输电通道',
  main500: '500kV 主干线路',
  sub220: '220kV 输电线路'
}

function safeParseObject(raw: unknown): Record<string, unknown> {
  if (!raw) return {}
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string') {
    let current: unknown = raw.trim()
    for (let attempt = 0; attempt < 2; attempt++) {
      if (typeof current !== 'string' || !current) break
      try {
        current = JSON.parse(current)
      } catch {
        return {}
      }
    }
    if (current && typeof current === 'object' && !Array.isArray(current)) {
      return current as Record<string, unknown>
    }
  }
  return {}
}

function asCleanString(val: unknown): string {
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'number' && Number.isFinite(val)) return String(val)
  return ''
}

function asFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null
  if (typeof val === 'string') {
    let trimmed = val.trim()
    if (!trimmed || trimmed === '-' || trimmed === '--' || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'nan') {
      return null
    }
    // 兼容偶发的欧式小数逗号（如 "146,6"）及末尾单位
    if (/^[+-]?\d+,\d+$/.test(trimmed)) {
      trimmed = trimmed.replace(',', '.')
    } else {
      trimmed = trimmed.replace(/,/g, '').replace(/\s*(mw|kv|mva)\s*$/i, '')
    }
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) && Math.abs(parsed) < 1e9 ? parsed : null
  }
  return null
}

/** 识别测试占位脏别名（如 test1 / test3），保留有效机组名 */
export function isDirtyAliasToken(token: string): boolean {
  const s = token.trim()
  if (!s) return true
  if (/^(test|demo|mock|sample|temp|tmp|abc|aaa|xxx|null|undefined|todo)\d*$/i.test(s)) return true
  if (/^测试\d*$/.test(s)) return true
  if (/notdarw/i.test(s)) return true
  return false
}

export function formatNodeVoltage(rawVl: string): { voltage: string; label: string } {
  const clean = rawVl.trim().replace(/kv$/i, '')
  if (!clean || ['1011', '1012', '1013', '1014'].includes(clean)) {
    return { voltage: '', label: '通道端点' }
  }
  if (clean.startsWith('±')) {
    return { voltage: clean, label: `${clean}kV 直流` }
  }
  return { voltage: clean, label: `${clean}kV` }
}

export function classifyEdgeCategory(vt: string, bizType: string): { category: EdgeCategory; voltageLabel: string } {
  const code = vt.trim()
  if (code === '1000') return { category: 'uhv1000', voltageLabel: '1000kV 特高压' }
  if (code === '1011' || bizType === 'provincialLine') return { category: 'hvdc1011', voltageLabel: '直流 / 省间联络' }
  if (code === '1012') return { category: 'riverRed1012', voltageLabel: '500kV 过江通道' }
  if (code === '1013') return { category: 'riverPurple1013', voltageLabel: '1000kV 过江通道' }
  if (code === '1014') return { category: 'keyChannel1014', voltageLabel: '500kV 重点通道' }
  if (code === '500') return { category: 'main500', voltageLabel: '500kV' }
  return { category: 'sub220', voltageLabel: code ? `${code}kV` : '220kV' }
}

function detectGasTurbine(name: string, units: string[]): 'name' | 'unit_alias' | undefined {
  if (name.includes('燃')) return 'name'
  if (units.some(u => u.includes('燃机') || u.includes('燃气'))) return 'unit_alias'
  return undefined
}

function classifyNodeCategory(rawBizType: string, isGasTurbine: boolean): NodeCategory {
  if (isGasTurbine) return 'gasTurbine'
  switch (rawBizType) {
    case 'powerPlant':
      return 'powerPlant'
    case 'converterStation':
      return 'converterStation'
    case 'switchStation':
      return 'switchStation'
    case 'storageStation':
      return 'storageStation'
    case 'offshoreWind':
      return 'offshoreWind'
    case 'onshoreWind':
      return 'onshoreWind'
    case 'solarStation':
      return 'solarStation'
    case 'externalNode':
      return 'externalNode'
    case 'linkPoint':
      return 'linkPoint'
    default:
      return 'substation'
  }
}

function extractCleanAliases(
  bizExtra: Record<string, unknown>,
  ownerLabel: string,
  cleanedReport: string[]
): { units: string[]; maintenanceTags: string[] } {
  const rawAlias = safeParseObject(bizExtra.alias)
  const unitSet = new Set<string>()
  const maintSet = new Set<string>()

  for (const [key, list] of Object.entries(rawAlias)) {
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const text = asCleanString(item)
      if (!text) continue
      if (isDirtyAliasToken(text)) {
        cleanedReport.push(`${ownerLabel}[${key}]=${text}`)
        continue
      }
      if (key === 'def' || key === 'unit_status') {
        if (key === 'def' || !unitSet.size) unitSet.add(text)
      } else if (key.includes('maintenance') || key.includes('outage')) {
        maintSet.add(text)
      }
    }
  }
  return { units: [...unitSet], maintenanceTags: [...maintSet] }
}

function computePolylineMetrics(points: [number, number][]): {
  segments: PolylineSegmentMetric[]
  totalLength: number
  bounds: GridEdgeRecord['bounds']
} {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of points) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const segments: PolylineSegmentMetric[] = []
  let totalLength = 0
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    const len = Math.hypot(x1 - x0, y1 - y0)
    if (len > 1e-3) {
      segments.push({
        x0,
        y0,
        x1,
        y1,
        dx: (x1 - x0) / len,
        dy: (y1 - y0) / len,
        length: len,
        cumulativeStart: totalLength
      })
      totalLength += len
    }
  }
  // 沿折线弧长中点取中心，确保折线 focus / 浮标定位落在真实路径上
  let midX = (minX + maxX) / 2
  let midY = (minY + maxY) / 2
  if (totalLength > 0) {
    const half = totalLength / 2
    for (const seg of segments) {
      if (seg.cumulativeStart + seg.length >= half) {
        const remain = half - seg.cumulativeStart
        midX = seg.x0 + seg.dx * remain
        midY = seg.y0 + seg.dy * remain
        break
      }
    }
  }
  return {
    segments,
    totalLength,
    bounds: { minX, minY, maxX, maxY, midX, midY }
  }
}

export function parseTideRecord(rawTd: unknown): { tide: TideValues; hasTide: boolean } {
  const obj = safeParseObject(rawTd)
  const tide: TideValues = { sp: null, ss: null, sv: null, wp: null, ws: null, wv: null }
  let hasTide = false
  for (const meta of TIDE_REGIMES) {
    const val = asFiniteNumber(obj[meta.key])
    tide[meta.key] = val
    if (val !== null) hasTide = true
  }
  return { tide, hasTide }
}

/**
 * 在虚拟锚点子图上执行带 visited 与深度保护的 BFS，返回可达的真实厂站 ID 及经过的分段边 ID。
 */
function traceAcrossVirtualAnchors(
  seedNodeId: string,
  blockedEdgeId: string,
  nodeById: Map<string, GridNodeRecord>,
  incidentEdges: Map<string, Array<{ edgeId: string; otherNodeId: string }>>
): { terminalIds: string[]; traversedEdgeIds: string[] } {
  const seed = nodeById.get(seedNodeId)
  if (!seed) return { terminalIds: [], traversedEdgeIds: [] }
  if (!seed.virtual) return { terminalIds: [seed.id], traversedEdgeIds: [] }

  const visitedNodes = new Set<string>([seedNodeId])
  const terminals = new Set<string>()
  const traversedEdges = new Set<string>()
  const queue: Array<{ nodeId: string; depth: number }> = [{ nodeId: seedNodeId, depth: 0 }]

  while (queue.length > 0) {
    const current = queue.shift()!
    if (current.depth >= MAX_VIRTUAL_TRAVERSAL_DEPTH) continue
    const neighbors = incidentEdges.get(current.nodeId) ?? []
    for (const { edgeId, otherNodeId } of neighbors) {
      if (edgeId === blockedEdgeId) continue
      const target = nodeById.get(otherNodeId)
      if (!target) continue
      traversedEdges.add(edgeId)
      if (!target.virtual) {
        terminals.add(target.id)
      } else if (!visitedNodes.has(target.id)) {
        visitedNodes.add(target.id)
        queue.push({ nodeId: target.id, depth: current.depth + 1 })
      }
    }
  }

  return { terminalIds: [...terminals], traversedEdgeIds: [...traversedEdges] }
}

export function parseGridDataset(payload: unknown): GridDataset {
  if (!payload || typeof payload !== 'object') {
    throw new Error('电网拓扑数据格式无效：根节点不是 JSON 对象')
  }
  const root = payload as Partial<RawGridPayload>
  if (!Array.isArray(root.mapping)) {
    throw new Error('电网拓扑数据格式无效：缺少 mapping 数组')
  }
  if (root.mapping.length > MAX_MAPPING_ITEMS) {
    throw new Error(`电网拓扑图元数量超出安全上限（${root.mapping.length} > ${MAX_MAPPING_ITEMS}）`)
  }

  const cleanedAliasEntries: string[] = []
  let skippedInvalidItems = 0

  const nodeById = new Map<string, GridNodeRecord>()
  const rawEdges: Array<{ item: RawMappingItem; extra: Record<string, unknown>; bizExtra: Record<string, unknown> }> = []

  for (const raw of root.mapping) {
    if (!raw || typeof raw !== 'object') {
      skippedInvalidItems++
      continue
    }
    const id = asCleanString(raw.elementId)
    if (!id) {
      skippedInvalidItems++
      continue
    }
    const extra = safeParseObject(raw.extraInfo)
    const bizExtra = safeParseObject(raw.bizExtraInfo)

    if (raw.elementType === 'NODE') {
      if (nodeById.has(id)) {
        skippedInvalidItems++
        continue
      }
      const x = asFiniteNumber(extra.x)
      const y = asFiniteNumber(extra.y)
      if (x === null || y === null) {
        skippedInvalidItems++
        continue
      }
      const rawBizType = asCleanString(raw.bizType) || 'substation'
      const rawName = asCleanString(raw.bizName)
      const virtual = rawBizType === 'notDarw'
      const { units, maintenanceTags } = extractCleanAliases(bizExtra, `${rawName || id}(#${id})`, cleanedAliasEntries)
      const gasTurbineBasis = virtual ? undefined : detectGasTurbine(rawName, units)
      const isGasTurbine = Boolean(gasTurbineBasis)
      const { voltage, label: voltageLabel } = formatNodeVoltage(asCleanString(extra.vl) || '220')

      const displayName = !virtual && (/notdarw/i.test(rawName) || !rawName)
        ? (rawBizType === 'linkPoint' ? `直流联络点 #${id}` : `节点 #${id}`)
        : rawName

      nodeById.set(id, {
        id,
        name: displayName,
        rawName,
        x,
        y,
        rawBizType,
        category: classifyNodeCategory(rawBizType, isGasTurbine),
        isGasTurbine,
        gasTurbineBasis,
        virtual,
        voltage,
        voltageLabel,
        zone: asCleanString(extra.zn),
        operationStatus: asCleanString(extra.os),
        transformerVolume: asCleanString(extra.tv),
        transformerNum: asCleanString(extra.tn),
        unitCapacity: asCleanString(extra.uc),
        unitCount: asCleanString(extra.un),
        affiliatedCompanies: asCleanString(extra.ac),
        units,
        maintenanceTags,
        colocatedIds: [],
        connectedEdgeIds: [],
        neighborNodeIds: []
      })
    } else if (raw.elementType === 'EDGE') {
      rawEdges.push({ item: raw, extra, bizExtra })
    } else {
      skippedInvalidItems++
    }
  }

  // 先为 linkPoint（原始名称为 notDarw3/5/7/9/11 的直流联络圆环）根据直连直流线路或共址换流站赋予清晰业务名称
  for (const { item, extra } of rawEdges) {
    const sn = asCleanString(extra.sn)
    const en = asCleanString(extra.en)
    const edgeName = asCleanString(item.bizName).replace(/notdarw\S*/gi, '').trim()
    if (!edgeName) continue
    for (const endId of [sn, en]) {
      const n = nodeById.get(endId)
      if (n && !n.virtual && n.rawBizType === 'linkPoint' && /notdarw/i.test(n.rawName)) {
        n.name = edgeName.endsWith('端点') ? edgeName : `${edgeName} · 联络端点`
      }
    }
  }

  // 构建节点邻接索引以解析经过 notDarw 虚拟锚点的分段线路
  const incident = new Map<string, Array<{ edgeId: string; otherNodeId: string }>>()
  const validRawEdges: Array<{
    id: string
    rawName: string
    rawBizType: string
    vt: string
    tp: string
    startId: string
    endId: string
    knees: [number, number][]
    extra: Record<string, unknown>
    bizExtra: Record<string, unknown>
  }> = []
  const seenEdgeIds = new Set<string>()

  for (const { item, extra, bizExtra } of rawEdges) {
    const id = asCleanString(item.elementId)
    const startId = asCleanString(extra.sn)
    const endId = asCleanString(extra.en)
    if (!id || seenEdgeIds.has(id) || !nodeById.has(startId) || !nodeById.has(endId) || startId === endId) {
      skippedInvalidItems++
      continue
    }
    seenEdgeIds.add(id)
    const rawKnees = Array.isArray(extra.kp) ? extra.kp : []
    const knees: [number, number][] = []
    for (const kp of rawKnees) {
      if (kp && typeof kp === 'object') {
        const kx = asFiniteNumber((kp as Record<string, unknown>).x)
        const ky = asFiniteNumber((kp as Record<string, unknown>).y)
        if (kx !== null && ky !== null) knees.push([kx, ky])
      }
    }
    validRawEdges.push({
      id,
      rawName: asCleanString(item.bizName),
      rawBizType: asCleanString(item.bizType) || 'line',
      vt: asCleanString(extra.vt) || '220',
      tp: asCleanString(extra.tp),
      startId,
      endId,
      knees,
      extra,
      bizExtra
    })
    let listA = incident.get(startId)
    if (!listA) { listA = []; incident.set(startId, listA) }
    listA.push({ edgeId: id, otherNodeId: endId })

    let listB = incident.get(endId)
    if (!listB) { listB = []; incident.set(endId, listB) }
    listB.push({ edgeId: id, otherNodeId: startId })
  }

  const edges: GridEdgeRecord[] = []
  const edgeById = new Map<string, GridEdgeRecord>()
  const duplicateTitleCounter = new Map<string, number>()

  // 先统计潜在无名并行线
  const pairCounts = new Map<string, number>()
  const draftEndpoints = validRawEdges.map(raw => {
    const startTrace = traceAcrossVirtualAnchors(raw.startId, raw.id, nodeById, incident)
    const endTrace = traceAcrossVirtualAnchors(raw.endId, raw.id, nodeById, incident)
    const startNames = startTrace.terminalIds.map(id => nodeById.get(id)?.name).filter(Boolean) as string[]
    const endNames = endTrace.terminalIds.map(id => nodeById.get(id)?.name).filter(Boolean) as string[]
    const fromLabel = startNames.length ? startNames.join(' / ') : (endNames[0] ? `${endNames[0]}外延端` : '通道首端')
    const toLabel = endNames.length ? endNames.join(' / ') : (startNames[0] ? `${startNames[0]}外延端` : '通道末端')
    const cleanRaw = raw.rawName.replace(/notdarw\S*/gi, '').trim()
    const needsFallbackName = !cleanRaw || /^\d+$/.test(cleanRaw)
    if (needsFallbackName) {
      const pairKey = `${fromLabel}::${toLabel}::${raw.vt}`
      pairCounts.set(pairKey, (pairCounts.get(pairKey) ?? 0) + 1)
    }
    return { raw, startTrace, endTrace, fromLabel, toLabel, cleanRaw, needsFallbackName }
  })

  for (const draft of draftEndpoints) {
    const { raw, startTrace, endTrace, fromLabel, toLabel, cleanRaw } = draft
    const startNode = nodeById.get(raw.startId)!
    const endNode = nodeById.get(raw.endId)!
    const { category, voltageLabel } = classifyEdgeCategory(raw.vt, raw.rawBizType)

    let displayName = cleanRaw
    let inferredName = false
    if (!cleanRaw) {
      inferredName = true
      const pairKey = `${fromLabel}::${toLabel}::${raw.vt}`
      const totalSame = pairCounts.get(pairKey) ?? 1
      const idx = (duplicateTitleCounter.get(pairKey) ?? 0) + 1
      duplicateTitleCounter.set(pairKey, idx)
      displayName = `${fromLabel}—${toLabel} ${voltageLabel}${totalSame > 1 ? ` #${idx}` : ''}`
    } else if (/^\d+$/.test(cleanRaw)) {
      // 纯数字编号补充首末厂站前缀或保留线号后缀，杜绝不知所云的裸数字
      displayName = `${cleanRaw}线 (${fromLabel}—${toLabel})`
    }

    const circuits = cleanRaw
      ? cleanRaw.split(/[/／、]+/).map(s => s.trim()).filter(Boolean)
      : [displayName]

    const points: [number, number][] = [
      [startNode.x, startNode.y],
      ...raw.knees,
      [endNode.x, endNode.y]
    ]
    const { segments, totalLength, bounds } = computePolylineMetrics(points)
    const { tide, hasTide } = parseTideRecord(raw.extra.td)
    const { units } = extractCleanAliases(raw.bizExtra, `Edge#${raw.id}`, cleanedAliasEntries)

    const zone =
      startNode.zone && endNode.zone && startNode.zone !== endNode.zone
        ? '跨江互联'
        : startNode.zone || endNode.zone || (bounds.midY < 1880 ? '江北' : '江南')

    const inferredEndpoint = startNode.virtual || endNode.virtual
    const logicalGroupEdgeIds = [
      raw.id,
      ...new Set([...startTrace.traversedEdgeIds, ...endTrace.traversedEdgeIds])
    ]

    const record: GridEdgeRecord = {
      id: raw.id,
      name: displayName,
      rawName: raw.rawName,
      inferredName,
      circuits,
      rawBizType: raw.rawBizType,
      rawVoltageCode: raw.vt,
      category,
      voltageLabel,
      lineState: raw.tp || '在运',
      zone,
      startId: raw.startId,
      endId: raw.endId,
      resolvedStartNodeIds: startTrace.terminalIds,
      resolvedEndNodeIds: endTrace.terminalIds,
      fromLabel,
      toLabel,
      inferredEndpoint,
      logicalGroupEdgeIds,
      points,
      segments,
      totalLength,
      bounds,
      hasTide,
      tide,
      units
    }
    edges.push(record)
    edgeById.set(record.id, record)
  }

  // 回填每个真实厂站的一度关联边与对端真实厂站（自动穿透虚拟锚点）
  const nodeEdgesMap = new Map<string, Set<string>>()
  const nodeNeighborsMap = new Map<string, Set<string>>()

  for (const edge of edges) {
    const endpoints = [...new Set([...edge.resolvedStartNodeIds, ...edge.resolvedEndNodeIds])]
    for (const nid of endpoints) {
      let eSet = nodeEdgesMap.get(nid)
      if (!eSet) { eSet = new Set(); nodeEdgesMap.set(nid, eSet) }
      for (const gid of edge.logicalGroupEdgeIds) eSet.add(gid)

      let nSet = nodeNeighborsMap.get(nid)
      if (!nSet) { nSet = new Set(); nodeNeighborsMap.set(nid, nSet) }
      for (const peerId of endpoints) {
        if (peerId !== nid) nSet.add(peerId)
      }
    }
  }

  const nodes = [...nodeById.values()]
  const renderableNodes = nodes.filter(n => !n.virtual)

  for (const node of renderableNodes) {
    node.connectedEdgeIds = [...(nodeEdgesMap.get(node.id) ?? [])]
    node.neighborNodeIds = [...(nodeNeighborsMap.get(node.id) ?? [])]
  }

  // 自动配对跨江/外送节点（如 "至澄南变" <-> "澄南变"）
  const realByName = new Map<string, GridNodeRecord>()
  for (const node of renderableNodes) {
    if (node.rawBizType !== 'externalNode' && !realByName.has(node.name)) {
      realByName.set(node.name, node)
    }
  }
  for (const node of renderableNodes) {
    if (node.rawBizType === 'externalNode' && node.name.startsWith('至') && node.name.length > 1) {
      const targetName = node.name.slice(1).trim()
      const target = realByName.get(targetName)
      if (target && target.id !== node.id) {
        node.counterpartNodeId = target.id
      }
    }
  }

  // 共址/贴近节点检测（如换流站与直流联络端点共址重叠）
  let colocatedPairCount = 0
  for (let i = 0; i < renderableNodes.length; i++) {
    for (let j = i + 1; j < renderableNodes.length; j++) {
      const a = renderableNodes[i]
      const b = renderableNodes[j]
      if (Math.hypot(a.x - b.x, a.y - b.y) <= COLOCATED_DISTANCE_WORLD) {
        a.colocatedIds.push(b.id)
        b.colocatedIds.push(a.id)
        colocatedPairCount++
      }
    }
  }

  // 计算全图世界坐标包围盒与长江河道 Y 位置
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of renderableNodes) {
    if (node.x < minX) minX = node.x
    if (node.y < minY) minY = node.y
    if (node.x > maxX) maxX = node.x
    if (node.y > maxY) maxY = node.y
  }
  for (const edge of edges) {
    if (edge.bounds.minX < minX) minX = edge.bounds.minX
    if (edge.bounds.minY < minY) minY = edge.bounds.minY
    if (edge.bounds.maxX > maxX) maxX = edge.bounds.maxX
    if (edge.bounds.maxY > maxY) maxY = edge.bounds.maxY
  }
  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 3150; maxY = 3950
  }

  // 根据江北最南与江南最北或跨江外送节点推断河道中心 Y
  const riverExternalYs = renderableNodes
    .filter(n => n.rawBizType === 'externalNode' && n.y > minY + 300 && n.y < maxY - 300 && Boolean(n.counterpartNodeId))
    .map(n => n.y)
  const riverY = riverExternalYs.length >= 2
    ? riverExternalYs.reduce((sum, y) => sum + y, 0) / riverExternalYs.length
    : (minY + maxY) / 2

  const categoryCounts: Record<NodeCategory, number> = {
    gasTurbine: 0,
    powerPlant: 0,
    converterStation: 0,
    substation: 0,
    switchStation: 0,
    storageStation: 0,
    offshoreWind: 0,
    onshoreWind: 0,
    solarStation: 0,
    externalNode: 0,
    linkPoint: 0
  }
  for (const node of renderableNodes) {
    categoryCounts[node.category]++
  }

  const edgeCategoryCounts: Record<EdgeCategory, number> = {
    uhv1000: 0,
    hvdc1011: 0,
    riverRed1012: 0,
    riverPurple1013: 0,
    keyChannel1014: 0,
    main500: 0,
    sub220: 0
  }
  for (const edge of edges) {
    edgeCategoryCounts[edge.category]++
  }

  const edgesWithTide = edges.filter(e => e.hasTide).length
  const diagnostics: DatasetDiagnostics = {
    totalRawItems: root.mapping.length,
    totalNodes: nodes.length,
    renderableNodes: renderableNodes.length,
    virtualNodes: nodes.length - renderableNodes.length,
    totalEdges: edges.length,
    edgesWithTide,
    edgesWithoutTide: edges.length - edgesWithTide,
    gasTurbineCount: renderableNodes.filter(n => n.isGasTurbine).length,
    cleanedAliasEntries,
    skippedInvalidItems,
    colocatedPairCount
  }

  return {
    name: asCleanString(root.name) || '省级主网节点拓扑图',
    synthetic: Boolean(root.synthetic),
    updatedAt: asCleanString(root.updatedAt) || '2026-12-24',
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(100, maxX - minX),
      height: Math.max(100, maxY - minY)
    },
    riverY,
    nodes,
    renderableNodes,
    nodeById,
    edges,
    edgeById,
    categoryCounts,
    edgeCategoryCounts,
    diagnostics
  }
}
