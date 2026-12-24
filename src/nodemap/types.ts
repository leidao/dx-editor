export type TideRegimeKey = 'sp' | 'ss' | 'sv' | 'wp' | 'ws' | 'wv'

export type TideRegimeMeta = {
  key: TideRegimeKey
  label: string
  shortLabel: string
  season: 'summer' | 'winter'
}

export const TIDE_REGIMES: readonly TideRegimeMeta[] = [
  { key: 'sp', label: '夏峰工况', shortLabel: '夏峰', season: 'summer' },
  { key: 'ss', label: '夏腰工况', shortLabel: '夏腰', season: 'summer' },
  { key: 'sv', label: '夏谷工况', shortLabel: '夏谷', season: 'summer' },
  { key: 'wp', label: '冬峰工况', shortLabel: '冬峰', season: 'winter' },
  { key: 'ws', label: '冬腰工况', shortLabel: '冬腰', season: 'winter' },
  { key: 'wv', label: '冬谷工况', shortLabel: '冬谷', season: 'winter' }
] as const

export type RawNodeBizType =
  | 'substation'
  | 'powerPlant'
  | 'converterStation'
  | 'switchStation'
  | 'storageStation'
  | 'offshoreWind'
  | 'onshoreWind'
  | 'solarStation'
  | 'externalNode'
  | 'linkPoint'
  | 'notDarw'
  | string

export type RawEdgeBizType = 'line' | 'riverChannel' | 'provincialLine' | string

export type NodeCategory =
  | 'gasTurbine'
  | 'powerPlant'
  | 'converterStation'
  | 'substation'
  | 'switchStation'
  | 'storageStation'
  | 'offshoreWind'
  | 'onshoreWind'
  | 'solarStation'
  | 'externalNode'
  | 'linkPoint'

export type EdgeCategory =
  | 'uhv1000'
  | 'hvdc1011'
  | 'riverRed1012'
  | 'riverPurple1013'
  | 'keyChannel1014'
  | 'main500'
  | 'sub220'

export type RawMappingItem = {
  elementId: string | number
  elementType: 'NODE' | 'EDGE'
  bizType: string
  bizName: string
  extraInfo?: Record<string, unknown> | string | null
  bizExtraInfo?: Record<string, unknown> | string | null
}

export type RawGridPayload = {
  name?: string
  source?: string
  synthetic?: boolean
  version?: number
  updatedAt?: string
  mapping: RawMappingItem[]
}

export type TideValues = Record<TideRegimeKey, number | null>

export type GridNodeRecord = {
  id: string
  name: string
  rawName: string
  x: number
  y: number
  rawBizType: RawNodeBizType
  /** 主视觉分类（燃机单独提升为一等视觉分类，同时保留 rawBizType 原始拓扑类型） */
  category: NodeCategory
  isGasTurbine: boolean
  gasTurbineBasis?: 'name' | 'unit_alias'
  /** 是否为纯虚拟折线锚点（notDarw）：不绘制、不可点、不进搜索 */
  virtual: boolean
  voltage: string
  voltageLabel: string
  zone: string
  operationStatus: string
  transformerVolume: string
  transformerNum: string
  unitCapacity: string
  unitCount: string
  affiliatedCompanies: string
  units: string[]
  maintenanceTags: string[]
  /** 跨江或省外端点自动配对的对岸厂站 ID（例如 "至澄南变" -> "澄南变"） */
  counterpartNodeId?: string
  /** 同坐标或极近距离（<14px）的共址节点 ID 列表 */
  colocatedIds: string[]
  /** 穿过虚拟锚点后的一度直连线路 ID 列表 */
  connectedEdgeIds: string[]
  /** 穿过虚拟锚点后的一度对端真实厂站 ID 列表 */
  neighborNodeIds: string[]
}

export type PolylineSegmentMetric = {
  x0: number
  y0: number
  x1: number
  y1: number
  dx: number
  dy: number
  length: number
  cumulativeStart: number
}

export type GridEdgeRecord = {
  id: string
  /** 清洗归一化后的显示名称（空名或虚拟锚点线自动生成可读名称，绝不含 notDarw 或纯数字 ID） */
  name: string
  rawName: string
  inferredName: boolean
  /** 多回共线拆分后的回路名称数组 */
  circuits: string[]
  rawBizType: RawEdgeBizType
  rawVoltageCode: string
  category: EdgeCategory
  voltageLabel: string
  lineState: string
  zone: string
  startId: string
  endId: string
  /** 穿过 notDarw 虚拟锚点解析出的真实首端厂站 ID 列表（支持 T 接多端） */
  resolvedStartNodeIds: string[]
  /** 穿过 notDarw 虚拟锚点解析出的真实末端厂站 ID 列表（支持 T 接多端） */
  resolvedEndNodeIds: string[]
  fromLabel: string
  toLabel: string
  inferredEndpoint: boolean
  /** 经过同一组 notDarw 锚点串联的同逻辑通道分段边 ID（含自身） */
  logicalGroupEdgeIds: string[]
  /** 完整折线世界坐标点列 [start, ...knees, end] */
  points: [number, number][]
  /** 预计算分段长度与累计弧长表，供 60fps 粒子按相位 O(log K) 取点 */
  segments: PolylineSegmentMetric[]
  totalLength: number
  bounds: { minX: number; minY: number; maxX: number; maxY: number; midX: number; midY: number }
  /** 是否含有至少一个有效工况潮流数值 */
  hasTide: boolean
  tide: TideValues
  units: string[]
}

export type DatasetDiagnostics = {
  totalRawItems: number
  totalNodes: number
  renderableNodes: number
  virtualNodes: number
  totalEdges: number
  edgesWithTide: number
  edgesWithoutTide: number
  gasTurbineCount: number
  cleanedAliasEntries: string[]
  skippedInvalidItems: number
  colocatedPairCount: number
}

export type GridDataset = {
  name: string
  synthetic: boolean
  updatedAt: string
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number }
  riverY: number
  nodes: GridNodeRecord[]
  renderableNodes: GridNodeRecord[]
  nodeById: Map<string, GridNodeRecord>
  edges: GridEdgeRecord[]
  edgeById: Map<string, GridEdgeRecord>
  categoryCounts: Record<NodeCategory, number>
  edgeCategoryCounts: Record<EdgeCategory, number>
  diagnostics: DatasetDiagnostics
}

export type NodeMapTheme = 'dark' | 'light'

export type MapSelection =
  | { kind: 'node'; id: string; candidates?: HitCandidate[] }
  | { kind: 'edge'; id: string; candidates?: HitCandidate[] }

export type HitCandidate = {
  kind: 'node' | 'edge'
  id: string
  label: string
  sublabel: string
  distancePx: number
  priority: number
}
