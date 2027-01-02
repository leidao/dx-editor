import { EDGE_CATEGORY_LABELS, NODE_CATEGORY_LABELS, RAW_BIZ_TYPE_LABELS } from './parser'
import { buildPinyinTokens, normalizeGridText } from '#core/text/pinyin'
import type { EdgeCategory, GridDataset, GridEdgeRecord, GridNodeRecord, NodeCategory, TideRegimeKey } from './types'

export type SearchResultEntry = {
  key: string
  kind: 'node' | 'edge'
  id: string
  title: string
  subtitle: string
  badge: string
  zone: string
  voltageLabel: string
  categoryKey: NodeCategory | EdgeCategory
  isGasTurbine: boolean
  hasTide: boolean
  normalizedTitle: string
  normalizedCircuits: string[]
  pinyinTokens: string[]
  searchBlob: string
}

export type GroupedSearchResponse = {
  query: string
  totalMatched: number
  items: SearchResultEntry[]
  allMatchedRefs: Array<{ kind: 'node' | 'edge'; id: string }>
  countsByKind: { nodes: number; edges: number; gasTurbines: number }
}

const NODE_SYNONYMS: Record<NodeCategory, string[]> = {
  gasTurbine: ['燃机', '燃气', '燃机电厂', '气电', '电厂', '电源'],
  powerPlant: ['发电厂', '电厂', '火电', '煤电', '热电', '核电', '电源'],
  converterStation: ['换流站', '直流站', '特高压直流', '换流'],
  substation: ['变电站', '变电', '枢纽变'],
  switchStation: ['开关站', '开关'],
  storageStation: ['抽水蓄能', '抽蓄', '蓄能', '储能'],
  offshoreWind: ['海上风电', '海风', '风电', '风电场', '新能源'],
  onshoreWind: ['陆上风电', '陆风', '风电', '风电场', '新能源'],
  solarStation: ['光伏', '光伏站', '光伏电站', '太阳能', '新能源'],
  externalNode: ['外送', '外送节点', '省外', '跨江端', '跨省'],
  linkPoint: ['联络线端点', '直流端点', '联络点']
}

const EDGE_SYNONYMS: Record<EdgeCategory, string[]> = {
  uhv1000: ['1000kv', '特高压', '交流特高压', '线路'],
  hvdc1011: ['直流', '特高压直流', '省间联络线', '省间', '联络线', '外电入苏', '线路'],
  riverRed1012: ['过江', '过江通道', '跨江', '跨江通道', '500kv过江', '线路'],
  riverPurple1013: ['过江', '特高压过江', '1000kv过江', '跨江', 'gil', '线路'],
  keyChannel1014: ['重点通道', '重要线路', '断面', '500kv通道', '直流近区', '线路'],
  main500: ['500kv', '主网', '主干网', '500线路', '线路'],
  sub220: ['220kv', '220线路', '配网主干', '线路']
}

export function buildGridSearchIndex(dataset: GridDataset): SearchResultEntry[] {
  const entries: SearchResultEntry[] = []

  // 索引全部可渲染节点（自动排除 virtual=true 的 notDarw 锚点）
  for (const node of dataset.renderableNodes) {
    const catLabel = NODE_CATEGORY_LABELS[node.category]
    const rawLabel = RAW_BIZ_TYPE_LABELS[node.rawBizType] ?? ''
    const neighborNames = node.neighborNodeIds
      .slice(0, 12)
      .map(id => dataset.nodeById.get(id)?.name ?? '')
      .filter(Boolean)
    const pinyinTokens = [
      ...buildPinyinTokens(node.name),
      ...node.units.slice(0, 6).flatMap(u => buildPinyinTokens(u))
    ]
    const capInfo = [
      node.unitCapacity ? `装机${node.unitCapacity}MW` : '',
      node.transformerVolume ? `主变${node.transformerVolume}MVA` : '',
      node.affiliatedCompanies
    ].filter(Boolean)

    const subtitleParts = [
      node.zone,
      node.voltageLabel,
      node.isGasTurbine && node.rawBizType === 'substation' ? '燃机接入站' : '',
      node.units.length ? `${node.units.length}台机组` : '',
      ...capInfo
    ].filter(Boolean)

    const tokens = [
      node.name,
      node.id,
      catLabel,
      rawLabel,
      node.zone,
      node.voltage,
      node.voltageLabel,
      ...NODE_SYNONYMS[node.category],
      ...node.units,
      ...node.maintenanceTags,
      ...capInfo,
      ...neighborNames,
      ...pinyinTokens
    ]
    const searchBlob = normalizeGridText(tokens.filter(Boolean).join(' '))

    entries.push({
      key: `node:${node.id}`,
      kind: 'node',
      id: node.id,
      title: node.name,
      subtitle: subtitleParts.join(' · '),
      badge: node.isGasTurbine ? '燃机' : catLabel,
      zone: node.zone,
      voltageLabel: node.voltageLabel,
      categoryKey: node.category,
      isGasTurbine: node.isGasTurbine,
      hasTide: false,
      normalizedTitle: normalizeGridText(node.name),
      normalizedCircuits: node.units.map(normalizeGridText),
      pinyinTokens,
      searchBlob
    })
  }

  // 索引全部线路（多回共线归并同一几何条目，同时每一回名称均可直接精确命中）
  for (const edge of dataset.edges) {
    const catLabel = EDGE_CATEGORY_LABELS[edge.category]
    const pinyinTokens = [
      ...buildPinyinTokens(edge.name),
      ...edge.circuits.flatMap(c => buildPinyinTokens(c)),
      ...buildPinyinTokens(edge.fromLabel),
      ...buildPinyinTokens(edge.toLabel)
    ]
    const maxAbsTide = edge.hasTide
      ? Math.max(...Object.values(edge.tide).map(v => (v === null ? 0 : Math.abs(v))))
      : 0
    const statusKeywords = [
      edge.hasTide ? '有潮流 实测潮流' : '无潮流',
      maxAbsTide >= 1200 ? '重载 大潮流 高负载' : '',
      edge.lineState
    ]

    const tokens = [
      edge.name,
      edge.rawName,
      edge.id,
      ...edge.circuits,
      catLabel,
      edge.voltageLabel,
      edge.zone,
      edge.fromLabel,
      edge.toLabel,
      ...EDGE_SYNONYMS[edge.category],
      ...statusKeywords,
      ...edge.units,
      ...pinyinTokens
    ]
    const searchBlob = normalizeGridText(tokens.filter(Boolean).join(' '))

    entries.push({
      key: `edge:${edge.id}`,
      kind: 'edge',
      id: edge.id,
      title: edge.name,
      subtitle: `${edge.fromLabel} → ${edge.toLabel} · ${edge.zone}${edge.hasTide ? ` · 峰值 ${Math.round(maxAbsTide)} MW` : ''}`,
      badge: edge.voltageLabel,
      zone: edge.zone,
      voltageLabel: edge.voltageLabel,
      categoryKey: edge.category,
      isGasTurbine: false,
      hasTide: edge.hasTide,
      normalizedTitle: normalizeGridText(edge.name),
      normalizedCircuits: edge.circuits.map(normalizeGridText),
      pinyinTokens,
      searchBlob
    })
  }

  return entries
}

function scoreEntry(entry: SearchResultEntry, tokens: string[], joined: string): number {
  const { normalizedTitle, normalizedCircuits, pinyinTokens } = entry
  if (normalizedTitle === joined || normalizedCircuits.includes(joined)) return 0
  if (pinyinTokens.includes(joined)) return 1
  if (normalizedTitle.startsWith(joined) || normalizedCircuits.some(c => c.startsWith(joined))) return 2
  if (pinyinTokens.some(p => p.startsWith(joined))) return 3
  if (entry.isGasTurbine && tokens.some(t => t.includes('燃'))) return 4
  if (tokens.every(t => normalizedTitle.includes(t) || normalizedCircuits.some(c => c.includes(t)))) return 5
  // 节点优先于普通 220kV 线路
  const kindRank = entry.kind === 'node' ? 6 : entry.categoryKey === 'sub220' ? 8 : 7
  return kindRank
}

/**
 * 多维任意内容搜索：零正则注入风险（纯字符串归一化包含匹配），支持空格多词交集、简拼/全拼、罗马数字互搜、机组号、电压、类别与分区。
 */
export function queryGridSearch(
  index: readonly SearchResultEntry[],
  rawQuery: string,
  limit = 80
): GroupedSearchResponse {
  const normalized = normalizeGridText(rawQuery)
  const tokens = normalized.split(/\s+/).filter(Boolean)
  if (!tokens.length) {
    return {
      query: '',
      totalMatched: 0,
      items: [],
      allMatchedRefs: [],
      countsByKind: { nodes: 0, edges: 0, gasTurbines: 0 }
    }
  }

  const matched: SearchResultEntry[] = []
  let nodeCount = 0
  let edgeCount = 0
  let gasCount = 0

  for (const entry of index) {
    let ok = true
    for (const tk of tokens) {
      if (!entry.searchBlob.includes(tk)) {
        ok = false
        break
      }
    }
    if (ok) {
      matched.push(entry)
      if (entry.kind === 'node') nodeCount++
      else edgeCount++
      if (entry.isGasTurbine) gasCount++
    }
  }

  const joined = tokens.join('')
  matched.sort((a, b) => {
    const sa = scoreEntry(a, tokens, joined)
    const sb = scoreEntry(b, tokens, joined)
    if (sa !== sb) return sa - sb
    return a.title.localeCompare(b.title, 'zh-CN')
  })

  return {
    query: rawQuery.trim(),
    totalMatched: matched.length,
    items: matched.slice(0, Math.max(1, limit)),
    allMatchedRefs: matched.map(m => ({ kind: m.kind, id: m.id })),
    countsByKind: { nodes: nodeCount, edges: edgeCount, gasTurbines: gasCount }
  }
}

export function formatEdgeTideSummary(edge: GridEdgeRecord, regime: TideRegimeKey): string {
  if (!edge.hasTide) return '暂无实测工况潮流'
  const val = edge.tide[regime]
  if (val === null) return '当前工况无记录'
  const dir = val >= 0 ? `${edge.fromLabel} → ${edge.toLabel}` : `${edge.toLabel} → ${edge.fromLabel}`
  return `${Math.abs(val).toFixed(1)} MW (${dir})`
}

export function describeNodeHeadline(node: GridNodeRecord): string {
  const parts = [
    node.isGasTurbine ? '燃机' : NODE_CATEGORY_LABELS[node.category],
    node.voltageLabel,
    node.zone
  ].filter(Boolean)
  return parts.join(' · ')
}
