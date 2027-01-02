import type { Drawing, Quality, Scalar } from '#core/types'

export const GRID_NODEMAP_SOURCE_ID = 'nodemap-local-v1'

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

export type TideValues = Record<TideRegimeKey, number | null>

export type GridPresetKey =
  | 'all'
  | 'north'
  | 'south'
  | 'gasTurbine'
  | 'converter'
  | 'river'
  | 'offshore'

export type GridPresetMeta = {
  key: GridPresetKey
  label: string
  description: string
}

export const GRID_PRESETS: readonly GridPresetMeta[] = [
  { key: 'all', label: '全网全景', description: '长洲省江北—长江断面—江南全网拓扑全景' },
  { key: 'north', label: '江北电网', description: '沿海风电基地、特高压直流送受端与主力电源区' },
  { key: 'south', label: '江南电网', description: '高密度负荷中心、燃机调峰集群与受端枢纽网架' },
  { key: 'gasTurbine', label: '全部燃机 (29)', description: '一键高亮全网 29 座燃机电厂与燃机接入站' },
  { key: 'converter', label: '换流站与特高压', description: '换流站、1000kV 特高压交流与直流重点外送通道' },
  { key: 'river', label: '跨江输电大通道', description: '跨越长江断面的 500kV / 1000kV 过江大动脉与对岸落点' },
  { key: 'offshore', label: '沿海海上风电', description: '东部沿海海上风电并网群与送出汇集断面' }
] as const

export type EdgeCategory =
  | 'uhv1000'
  | 'hvdc1011'
  | 'riverRed1012'
  | 'riverPurple1013'
  | 'keyChannel1014'
  | 'main500'
  | 'sub220'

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

export type RegimeSummary = {
  key: TideRegimeKey
  label: string
  shortLabel: string
  crossRiverMw: number
  gasOutputMw: number
  uhvDcMw: number
  activeLines: number
  reversibleCount: number
  peakEdgeId: string
  peakEdgeName: string
  peakMw: number
  tip: string
}

export type GridLabelLodEntry = {
  uuid: string
  entityId: string
  text: string
  x: number
  y: number
  fontSize: number
  priority: number
  minZoom: number
}

export type GridNodeInsightRecord = {
  id: string
  name: string
  x: number
  y: number
  rawBizType: string
  category: NodeCategory
  isGasTurbine: boolean
  voltage: string
  voltageLabel: string
  zone: string
  transformerVolume: string
  unitCapacity: string
  units: string[]
  maintenanceTags: string[]
  counterpartNodeId?: string
  colocatedIds: string[]
}

export type GridEdgeInsightRecord = {
  id: string
  name: string
  circuits: string[]
  category: EdgeCategory
  voltageLabel: string
  zone: string
  resolvedStartNodeIds: string[]
  resolvedEndNodeIds: string[]
  fromLabel: string
  toLabel: string
  hasTide: boolean
  tide: TideValues
  units: string[]
}

export type GridEntityInsight = {
  entityId: string
  kind: 'node' | 'edge'
  node?: GridNodeInsightRecord
  edge?: GridEdgeInsightRecord
  peerConnections: Array<{
    edgeId: string
    edgeName: string
    voltageLabel: string
    peerId?: string
    peerName: string
    hasTide: boolean
    tide: TideValues
  }>
  counterpart?: {
    id: string
    name: string
    zone: string
  }
}

export type GridDatasetSummary<
  TNode extends GridNodeInsightRecord = GridNodeInsightRecord,
  TEdge extends GridEdgeInsightRecord = GridEdgeInsightRecord
> = {
  name: string
  synthetic: boolean
  updatedAt: string
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number }
  riverY: number
  nodes: TNode[]
  renderableNodes: TNode[]
  nodeById: Map<string, TNode>
  edges: TEdge[]
  edgeById: Map<string, TEdge>
  diagnostics: {
    renderableNodes: number
    totalEdges: number
    edgesWithTide: number
    gasTurbineCount: number
  }
}

export type GridNodeMapMeta<TDataset extends GridDatasetSummary = GridDatasetSummary> = {
  dataset: TDataset
  entityInsightById: Map<string, GridEntityInsight>
  oneHopByEntityId: Map<string, ReadonlySet<string>>
  presetEntityIds: Record<GridPresetKey, ReadonlySet<string>>
  presetFitEntityIds: Record<GridPresetKey, string[]>
  backboneEdgeIds: ReadonlySet<string>
  sub220EdgeIds: ReadonlySet<string>
  labelLodEntries: GridLabelLodEntry[]
  stationBaseMwByRegime: Record<TideRegimeKey, Map<string, number>>
  summaryByRegime: Record<TideRegimeKey, RegimeSummary>
}

export type Grid25DBeaconMeta = {
  entityId: string
  pointId: string
  name: string
  kind: 'gas' | 'converter' | 'uhv' | 'plant' | 'storage'
  gx: number
  gy: number
  baseRadius: number
  minPillarWorld: number
  maxPillarWorld: number
  refMw: number
  glowRgb: string
  coreHex: string
}

export type Grid25DWindRotorMeta = {
  entityId: string
  pointId: string
  hubX: number
  hubY: number
  bladeWorld: number
  offshore: boolean
  phaseOffset: number
}

export type Grid25DFlylineMeta = {
  entityId: string
  pointId: string
  category: EdgeCategory
  hasTide: boolean
  glowRgb: string
  coreHex: string
  widthWorld: number
  speed: number
  elevatedPts: [number, number][]
  groundPts: [number, number][]
}

export type Grid25DVfxMeta = {
  beacons: Grid25DBeaconMeta[]
  windRotors: Grid25DWindRotorMeta[]
  flylines: Grid25DFlylineMeta[]
}

export type Grid25DBundle = {
  drawing: Drawing
  labelLodEntries: GridLabelLodEntry[]
  vfx25d: Grid25DVfxMeta
}

export type GridOverrideMap = Record<string, { value: Scalar | null; quality: Quality }>
export type GridLocalSampler = (elapsed: number, overrides?: GridOverrideMap) => Record<string, Scalar | null>
