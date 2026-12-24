import type { IObject } from '@/dxCanvas'
import { createBinding, createPoint, emptyProject, type Binding, type Drawing, type Entity, type Point, type Project, type RuntimeSnapshot, type Scalar } from '@/monitor/model'
import type { LocalSampler } from '@/monitor/runtime'
import { loadInitialGridDataset } from './dataLoader'
import { EDGE_CATEGORY_LABELS, NODE_CATEGORY_LABELS, RAW_BIZ_TYPE_LABELS } from './parser'
import { TIDE_REGIMES, type EdgeCategory, type GridDataset, type GridEdgeRecord, type GridNodeRecord, type TideRegimeKey } from './types'

export const GRID_NODEMAP_SOURCE_ID = 'nodemap-local-v1'

export type GridPresetKey = 'all' | 'north' | 'south' | 'gasTurbine' | 'converter' | 'river' | 'offshore'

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

export type GridEntityInsight = {
  entityId: string
  kind: 'node' | 'edge'
  node?: GridNodeRecord
  edge?: GridEdgeRecord
  peerConnections: Array<{
    edgeId: string
    edgeName: string
    voltageLabel: string
    peerId?: string
    peerName: string
    hasTide: boolean
    tide: GridEdgeRecord['tide']
  }>
  counterpart?: {
    id: string
    name: string
    zone: string
  }
}

export type GridNodeMapMeta = {
  dataset: GridDataset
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

export function isGridNodeMap(project?: Partial<Project> | null): boolean {
  if (!project || !Array.isArray(project.sources) || project.sources.length !== 1) return false
  const [source] = project.sources
  return Boolean(source && source.kind === 'sim' && source.id === GRID_NODEMAP_SOURCE_ID)
}

function encodeSvg(body: string, size = 40): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${body}</svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

/** 12 类高对比白昼制图矢量设备图元（外衬高反差白边光环，在浅色底图与深色模式下均一眼跳出，严守 document.ts 安全 SVG 规范） */
const GRID_SYMBOLS = {
  gasTurbine: encodeSvg(
    '<circle cx="20" cy="20" r="18.5" fill="#FFFFFF" stroke="#EA580C" stroke-width="2.2"/>' +
    '<circle cx="20" cy="20" r="15" fill="#F59E0B" stroke="#B45309" stroke-width="1.8"/>' +
    '<path d="M20 9.5C23.8 14.2 25.8 17 25.8 20.8C25.8 24.6 23.2 27.5 20 27.5C16.8 27.5 14.2 24.6 14.2 20.8C14.2 18.1 15.5 15.8 17.6 13.6C17.4 16 18.5 17.3 20 18.1C19.2 15 19.3 12 20 9.5Z" fill="#FFFFFF" stroke="#FEF3C7" stroke-width="0.9" stroke-linejoin="round"/>'
  ),
  converterStation: encodeSvg(
    '<polygon points="20,1.5 38.5,20 20,38.5 1.5,20" fill="#FFFFFF" stroke="#0E7490" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<polygon points="20,5 35,20 20,35 5,20" fill="#0891B2" stroke="#06B6D4" stroke-width="1.4" stroke-linejoin="round"/>' +
    '<path d="M13 17.2Q16.5 13.2 20 17.2T27 17.2M13 23H27" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>'
  ),
  powerPlant: encodeSvg(
    '<circle cx="20" cy="20" r="17.5" fill="#FFFFFF" stroke="#B91C1C" stroke-width="2"/>' +
    '<circle cx="20" cy="20" r="14" fill="#DC2626"/>' +
    '<path d="M12.5 20Q16.2 13.8 20 20T27.5 20" fill="none" stroke="#FFFFFF" stroke-width="2.5" stroke-linecap="round"/>'
  ),
  storageStation: encodeSvg(
    '<circle cx="20" cy="20" r="17.5" fill="#FFFFFF" stroke="#047857" stroke-width="2"/>' +
    '<circle cx="20" cy="20" r="14" fill="#059669"/>' +
    '<path d="M21 10.5L14.2 21H20L19 29.5L25.8 19H20Z" fill="#FFFFFF" stroke="#D1FAE5" stroke-width="0.8" stroke-linejoin="round"/>'
  ),
  offshoreWind: encodeSvg(
    '<circle cx="20" cy="20" r="17" fill="#FFFFFF" stroke="#0F766E" stroke-width="2.4"/>' +
    '<circle cx="20" cy="20" r="13.5" fill="#F0FDFA"/>' +
    '<path d="M20 18V27.5M20 18L13.2 13.2M20 18L26.8 13.2M20 18V10.2M12.5 29.5Q16.2 27.8 20 29.5T27.5 29.5" fill="none" stroke="#0F766E" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>'
  ),
  onshoreWind: encodeSvg(
    '<circle cx="20" cy="20" r="16" fill="#FFFFFF" stroke="#0284C7" stroke-width="2.3"/>' +
    '<circle cx="20" cy="20" r="12.5" fill="#F0F9FF"/>' +
    '<path d="M20 19V28.5M20 19L13.8 14.2M20 19L26.2 14.2M20 19V11.2" fill="none" stroke="#0284C7" stroke-width="2.3" stroke-linecap="round"/>'
  ),
  solarStation: encodeSvg(
    '<rect x="4.5" y="4.5" width="31" height="31" rx="8" fill="#FFFFFF" stroke="#B45309" stroke-width="2.2"/>' +
    '<rect x="7.5" y="7.5" width="25" height="25" rx="5.5" fill="#FEF3C7"/>' +
    '<path d="M11.5 15H28.5L30.2 26.5H9.8ZM10.6 20.8H29.4M17.2 15L16.2 26.5M22.8 15L23.8 26.5" fill="none" stroke="#B45309" stroke-width="1.9" stroke-linejoin="round"/>'
  ),
  substation1000: encodeSvg(
    '<circle cx="20" cy="20" r="17.5" fill="#FFFFFF" stroke="#4F46E5" stroke-width="3.2"/>' +
    '<circle cx="20" cy="20" r="10.5" fill="#EEF2FF" stroke="#4338CA" stroke-width="2.2"/>' +
    '<circle cx="20" cy="20" r="4.5" fill="#4F46E5"/>'
  ),
  substation500: encodeSvg(
    '<circle cx="20" cy="20" r="16.5" fill="#FFFFFF" stroke="#EA580C" stroke-width="3"/>' +
    '<circle cx="20" cy="20" r="9.5" fill="#FFF7ED" stroke="#C2410C" stroke-width="1.9"/>' +
    '<circle cx="20" cy="20" r="4" fill="#EA580C"/>'
  ),
  substation220: encodeSvg(
    '<circle cx="20" cy="20" r="14.5" fill="#FFFFFF" stroke="#64748B" stroke-width="3.2"/>' +
    '<circle cx="20" cy="20" r="5.5" fill="#475569"/>'
  ),
  switchStation: encodeSvg(
    '<rect x="5.5" y="5.5" width="29" height="29" rx="6.5" fill="#FFFFFF" stroke="#4F46E5" stroke-width="2.6"/>' +
    '<path d="M11.5 20H16L24 14M24 20H28.5" fill="none" stroke="#3730A3" stroke-width="2.5" stroke-linecap="round"/>'
  ),
  linkPoint: encodeSvg(
    '<circle cx="20" cy="20" r="15.5" fill="#FFFFFF" stroke="#0284C7" stroke-width="3"/>' +
    '<circle cx="20" cy="20" r="7" fill="#0284C7"/>'
  )
} as const

function symbolForNode(node: GridNodeRecord): { src: string; size: [number, number] } {
  switch (node.category) {
    case 'gasTurbine':
      return { src: GRID_SYMBOLS.gasTurbine, size: [44, 44] }
    case 'converterStation':
      return { src: GRID_SYMBOLS.converterStation, size: [48, 48] }
    case 'powerPlant':
      return { src: GRID_SYMBOLS.powerPlant, size: [32, 32] }
    case 'storageStation':
      return { src: GRID_SYMBOLS.storageStation, size: [34, 34] }
    case 'offshoreWind':
      return { src: GRID_SYMBOLS.offshoreWind, size: [27, 27] }
    case 'onshoreWind':
      return { src: GRID_SYMBOLS.onshoreWind, size: [25, 25] }
    case 'solarStation':
      return { src: GRID_SYMBOLS.solarStation, size: [25, 25] }
    case 'switchStation':
      return { src: GRID_SYMBOLS.switchStation, size: [21, 21] }
    case 'linkPoint':
      return { src: GRID_SYMBOLS.linkPoint, size: [21, 21] }
    default:
      if (node.voltage === '1000' || node.voltage.includes('800')) {
        return { src: GRID_SYMBOLS.substation1000, size: [34, 34] }
      }
      if (node.voltage === '500' || node.voltage.includes('500')) {
        return { src: GRID_SYMBOLS.substation500, size: [24, 24] }
      }
      return { src: GRID_SYMBOLS.substation220, size: [13, 13] }
  }
}

const EDGE_VISUALS: Record<
  EdgeCategory,
  { stroke: string; width: number; flowColor: string; variant: 'arrows' | 'particles'; minSpeed: number; maxSpeed: number }
> = {
  uhv1000: { stroke: '#4F46E5', width: 9.8, flowColor: '#FFFFFF', variant: 'arrows', minSpeed: 0.55, maxSpeed: 1.5 },
  hvdc1011: { stroke: '#0284C7', width: 6.8, flowColor: '#FFFFFF', variant: 'particles', minSpeed: 0.65, maxSpeed: 1.65 },
  riverRed1012: { stroke: '#DC2626', width: 11.2, flowColor: '#FFFFFF', variant: 'arrows', minSpeed: 0.55, maxSpeed: 1.55 },
  riverPurple1013: { stroke: '#7C3AED', width: 11.6, flowColor: '#FFFFFF', variant: 'arrows', minSpeed: 0.65, maxSpeed: 1.6 },
  keyChannel1014: { stroke: '#2563EB', width: 6.2, flowColor: '#FFFFFF', variant: 'particles', minSpeed: 0.55, maxSpeed: 1.45 },
  main500: { stroke: '#E05D44', width: 6.2, flowColor: '#FFFBEB', variant: 'arrows', minSpeed: 0.42, maxSpeed: 1.25 },
  // 220kV 底网采用退晕冷银蓝，激活局部潮流时采用克制石板灰粒子，绝不抢夺 500kV/特高压/燃机的主视觉焦点
  sub220: { stroke: '#CBD5E1', width: 2.2, flowColor: '#475569', variant: 'particles', minSpeed: 0.35, maxSpeed: 1.05 }
}

function labelStyleForNode(node: GridNodeRecord): {
  color: string
  fontSize: number
  fontWeight: number
  priority: number
  minZoom: number
} {
  if (node.category === 'gasTurbine') {
    return { color: '#9A3412', fontSize: 16, fontWeight: 700, priority: 100, minZoom: 0.08 }
  }
  if (node.category === 'converterStation') {
    return { color: '#0E7490', fontSize: 16, fontWeight: 700, priority: 98, minZoom: 0.08 }
  }
  if (node.voltage === '1000' || node.voltage.includes('800')) {
    return { color: '#3730A3', fontSize: 15, fontWeight: 700, priority: 92, minZoom: 0.1 }
  }
  if (node.category === 'powerPlant' || node.category === 'storageStation') {
    return { color: '#991B1B', fontSize: 14, fontWeight: 600, priority: 84, minZoom: 0.14 }
  }
  if (node.category === 'offshoreWind' || node.category === 'onshoreWind' || node.category === 'solarStation') {
    return { color: '#0F766E', fontSize: 13, fontWeight: 600, priority: 74, minZoom: 0.18 }
  }
  if (node.voltage === '500' || node.voltage.includes('500')) {
    return { color: '#1E293B', fontSize: 13.5, fontWeight: 600, priority: 78, minZoom: 0.16 }
  }
  if (node.category === 'switchStation' || node.category === 'linkPoint') {
    return { color: '#334155', fontSize: 12.5, fontWeight: 500, priority: 60, minZoom: 0.25 }
  }
  return { color: '#475569', fontSize: 11.5, fontWeight: 500, priority: 40, minZoom: 0.34 }
}

/** 计算多段折线的平行偏移点列（用于 1011/1014 直流与重点输电通道的三线并列走廊） */
function offsetPolyline(points: [number, number][], offset: number): [number, number][] {
  if (points.length < 2 || offset === 0) return points
  const out: [number, number][] = []
  for (let i = 0; i < points.length; i++) {
    let nx = 0
    let ny = 0
    if (i > 0) {
      const dx = points[i][0] - points[i - 1][0]
      const dy = points[i][1] - points[i - 1][1]
      const len = Math.hypot(dx, dy) || 1
      nx += -dy / len
      ny += dx / len
    }
    if (i < points.length - 1) {
      const dx = points[i + 1][0] - points[i][0]
      const dy = points[i + 1][1] - points[i][1]
      const len = Math.hypot(dx, dy) || 1
      nx += -dy / len
      ny += dx / len
    }
    const nlen = Math.hypot(nx, ny) || 1
    out.push([
      Number((points[i][0] + (nx / nlen) * offset).toFixed(1)),
      Number((points[i][1] + (ny / nlen) * offset).toFixed(1))
    ])
  }
  return out
}

function tenth(value: number): number {
  return Math.round(value * 10) / 10
}

function parseCapacityNumber(raw: string): number | null {
  const m = /(\d+(?:\.\d+)?)/.exec(raw)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) && n > 0 ? n : null
}

function computeEdgePeakAbsMw(edge: GridEdgeRecord): number {
  let peak = 0
  for (const r of TIDE_REGIMES) {
    const v = edge.tide[r.key]
    if (v !== null && Math.abs(v) > peak) peak = Math.abs(v)
  }
  return peak
}

function flowSpeedForEdge(edge: GridEdgeRecord): number {
  const cfg = EDGE_VISUALS[edge.category]
  const peak = computeEdgePeakAbsMw(edge)
  const scaleRef = edge.category === 'sub220' ? 320 : edge.category === 'main500' ? 1400 : 3200
  const ratio = Math.min(1, Math.sqrt(Math.max(0, peak) / scaleRef))
  return Number((cfg.minSpeed + (cfg.maxSpeed - cfg.minSpeed) * ratio).toFixed(2))
}

function buildYangtzeBackdropGroup(dataset: GridDataset): IObject {
  const padX = 160
  const padY = 140
  const minX = Math.floor(dataset.bounds.minX - padX)
  const minY = Math.floor(dataset.bounds.minY - padY)
  const width = Math.ceil(dataset.bounds.width + padX * 2)
  const height = Math.ceil(dataset.bounds.height + padY * 2)
  const riverY = Math.round(dataset.riverY)
  const steps = 10
  const riverKnots = (dy: number, waveAmp: number): [number, number][] => {
    const pts: [number, number][] = []
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = Number((minX + 36 + (width - 72) * t).toFixed(1))
      const wave = Math.sin(t * Math.PI * 2.15 - 0.35) * waveAmp - t * 28
      pts.push([x - (minX + 36), Number((wave + dy).toFixed(1))])
    }
    return pts
  }

  const children: IObject[] = [
    {
      tag: 'Rect',
      uuid: 'nm-bg-frame',
      name: '省网调度图幅底板',
      index: 0,
      position: [minX, minY],
      scale: [1, 1],
      rotate: 0,
      width,
      height,
      locked: true,
      hittable: false,
      style: {
        fillStyle: '#F8FAFC',
        strokeStyle: '#CBD5E1',
        lineWidth: 3
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Line',
      uuid: 'nm-river-bed',
      name: '长江主航道水域',
      index: 1,
      position: [minX + 36, riverY],
      scale: [1, 1],
      rotate: 0,
      points: riverKnots(0, 20),
      locked: true,
      hittable: false,
      style: {
        strokeStyle: '#DBEAFE',
        lineWidth: 78,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    },
    {
      tag: 'Line',
      uuid: 'nm-river-core',
      name: '长江中泓线',
      index: 2,
      position: [minX + 36, riverY],
      scale: [1, 1],
      rotate: 0,
      points: riverKnots(0, 20),
      locked: true,
      hittable: false,
      style: {
        strokeStyle: '#BFDBFE',
        lineWidth: 28,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    },
    {
      tag: 'Line',
      uuid: 'nm-river-crest',
      name: '长江波纹线',
      index: 3,
      position: [minX + 36, riverY],
      scale: [1, 1],
      rotate: 0,
      points: riverKnots(-9, 18),
      locked: true,
      hittable: false,
      style: {
        strokeStyle: '#60A5FA',
        globalAlpha: 0.55,
        lineWidth: 3,
        lineDash: [26, 18],
        lineCap: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: { role: 'drawing', pathKind: 'curve' }
    },
    {
      tag: 'Text',
      uuid: 'nm-zone-north',
      name: '江北电网分区标题',
      index: 4,
      position: [minX + 96, minY + 78],
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: '江北电网 · 新能源外送与特高压交直流汇集区',
      style: {
        fillStyle: '#64748B',
        fontSize: 32,
        fontWeight: 700,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'left',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Text',
      uuid: 'nm-zone-river',
      name: '长江断面标注',
      index: 5,
      position: [minX + 120, riverY - 56],
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: '长江跨江输电断面（500kV / 1000kV 过江大通道）',
      style: {
        fillStyle: '#1D4ED8',
        fontSize: 23,
        fontWeight: 700,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'left',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    },
    {
      tag: 'Text',
      uuid: 'nm-zone-south',
      name: '江南电网分区标题',
      index: 6,
      position: [minX + 96, minY + height - 78],
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      locked: true,
      hittable: false,
      text: '江南电网 · 核心负荷中心与燃机调峰支撑区',
      style: {
        fillStyle: '#64748B',
        fontSize: 32,
        fontWeight: 700,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'left',
        textBaseline: 'middle'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    }
  ]

  return {
    tag: 'Group',
    uuid: 'layer-backdrop',
    name: '底图与长江断面',
    index: 0,
    position: [0, 0],
    scale: [1, 1],
    rotate: 0,
    locked: true,
    hittable: false,
    style: {},
    hoverStyle: {},
    selectStyle: {},
    userData: {},
    children
  }
}

function buildMeta(dataset: GridDataset): GridNodeMapMeta {
  const entityInsightById = new Map<string, GridEntityInsight>()
  const oneHopByEntityId = new Map<string, ReadonlySet<string>>()
  const backboneEdgeIds = new Set<string>()
  const sub220EdgeIds = new Set<string>()

  const presetSets: Record<GridPresetKey, Set<string>> = {
    all: new Set(),
    north: new Set(),
    south: new Set(),
    gasTurbine: new Set(),
    converter: new Set(),
    river: new Set(),
    offshore: new Set()
  }

  for (const edge of dataset.edges) {
    presetSets.all.add(edge.id)
    if (edge.zone === '江北') presetSets.north.add(edge.id)
    if (edge.zone === '江南') presetSets.south.add(edge.id)
    if (edge.category === 'sub220') sub220EdgeIds.add(edge.id)
    else backboneEdgeIds.add(edge.id)
    if (edge.category === 'uhv1000' || edge.category === 'hvdc1011' || edge.category === 'keyChannel1014') {
      presetSets.converter.add(edge.id)
    }
    if (edge.category === 'riverRed1012' || edge.category === 'riverPurple1013') {
      presetSets.river.add(edge.id)
    }

    const hop = new Set<string>([edge.id, ...edge.logicalGroupEdgeIds, ...edge.resolvedStartNodeIds, ...edge.resolvedEndNodeIds])
    oneHopByEntityId.set(edge.id, hop)

    const peerNodes = [...new Set([...edge.resolvedStartNodeIds, ...edge.resolvedEndNodeIds])]
      .map(id => dataset.nodeById.get(id))
      .filter((n): n is GridNodeRecord => Boolean(n && !n.virtual))

    entityInsightById.set(edge.id, {
      entityId: edge.id,
      kind: 'edge',
      edge,
      peerConnections: peerNodes.map(n => ({
        edgeId: edge.id,
        edgeName: edge.name,
        voltageLabel: edge.voltageLabel,
        peerId: n.id,
        peerName: `${n.name} (${n.zone})`,
        hasTide: edge.hasTide,
        tide: edge.tide
      }))
    })
  }

  for (const node of dataset.renderableNodes) {
    presetSets.all.add(node.id)
    if (node.zone === '江北') presetSets.north.add(node.id)
    if (node.zone === '江南') presetSets.south.add(node.id)
    if (node.isGasTurbine) presetSets.gasTurbine.add(node.id)
    if (node.category === 'converterStation' || node.category === 'linkPoint' || node.voltage === '1000') {
      presetSets.converter.add(node.id)
    }
    if (node.category === 'offshoreWind') {
      presetSets.offshore.add(node.id)
    }
    const connectedEdges = node.connectedEdgeIds
      .map(id => dataset.edgeById.get(id))
      .filter((e): e is GridEdgeRecord => Boolean(e))
    if (
      connectedEdges.some(e => e.category === 'riverRed1012' || e.category === 'riverPurple1013') ||
      (node.category === 'externalNode' && Boolean(node.counterpartNodeId))
    ) {
      presetSets.river.add(node.id)
      if (node.counterpartNodeId) presetSets.river.add(node.counterpartNodeId)
    }

    const hop = new Set<string>([node.id, ...node.neighborNodeIds])
    for (const edge of connectedEdges) {
      hop.add(edge.id)
      for (const segId of edge.logicalGroupEdgeIds) hop.add(segId)
    }
    if (node.counterpartNodeId) hop.add(node.counterpartNodeId)
    oneHopByEntityId.set(node.id, hop)

    const counterpartNode = node.counterpartNodeId ? dataset.nodeById.get(node.counterpartNodeId) : undefined
    const peerConnections = connectedEdges
      .map(edge => {
        const peerId = [...edge.resolvedStartNodeIds, ...edge.resolvedEndNodeIds].find(id => id !== node.id)
        const peer = peerId ? dataset.nodeById.get(peerId) : undefined
        return {
          edgeId: edge.id,
          edgeName: edge.name,
          voltageLabel: edge.voltageLabel,
          peerId: peer && !peer.virtual ? peer.id : undefined,
          peerName: peer && !peer.virtual ? peer.name : edge.toLabel !== node.name ? edge.toLabel : edge.fromLabel,
          hasTide: edge.hasTide,
          tide: edge.tide
        }
      })
      .sort((a, b) => {
        const rankV = (v: string) => (v.includes('1000') || v.includes('直流') ? 0 : v.includes('过江') ? 1 : v.includes('500') ? 2 : 3)
        return rankV(a.voltageLabel) - rankV(b.voltageLabel)
      })

    entityInsightById.set(node.id, {
      entityId: node.id,
      kind: 'node',
      node,
      peerConnections,
      counterpart: counterpartNode
        ? { id: counterpartNode.id, name: counterpartNode.name, zone: counterpartNode.zone }
        : undefined
    })
  }

  const stationBaseMwByRegime = {} as Record<TideRegimeKey, Map<string, number>>
  const summaryByRegime = {} as Record<TideRegimeKey, RegimeSummary>

  const reversibleCount = dataset.edges.filter(edge => {
    if (!edge.hasTide) return false
    let pos = false
    let neg = false
    for (const r of TIDE_REGIMES) {
      const val = edge.tide[r.key]
      if (val !== null && val > 1) pos = true
      if (val !== null && val < -1) neg = true
    }
    return pos && neg
  }).length

  for (const regime of TIDE_REGIMES) {
    const stationMap = new Map<string, number>()
    for (const node of dataset.renderableNodes) {
      let sumAbs = 0
      let signedSum = 0
      let count = 0
      for (const eid of node.connectedEdgeIds) {
        const e = dataset.edgeById.get(eid)
        const v = e?.tide[regime.key]
        if (v !== null && v !== undefined) {
          count++
          sumAbs += Math.abs(v)
          const isStart = e!.resolvedStartNodeIds.includes(node.id)
          signedSum += isStart ? v : -v
        }
      }
      let stationMw: number
      if (count > 0) {
        const isSource =
          node.isGasTurbine ||
          node.category === 'powerPlant' ||
          node.category === 'offshoreWind' ||
          node.category === 'onshoreWind' ||
          node.category === 'solarStation' ||
          node.category === 'storageStation'
        stationMw = tenth(isSource ? Math.max(12, sumAbs * 0.72) : Math.abs(signedSum) > 5 ? signedSum : sumAbs * 0.5)
      } else {
        const cap = parseCapacityNumber(node.unitCapacity || node.transformerVolume)
        const factor = regime.key === 'sp' || regime.key === 'wp' ? 0.78 : regime.key === 'sv' || regime.key === 'wv' ? 0.36 : 0.56
        stationMw = tenth((cap ?? (node.isGasTurbine ? 780 : 180)) * factor)
      }
      stationMap.set(node.id, stationMw)
    }
    stationBaseMwByRegime[regime.key] = stationMap

    let crossRiverMw = 0
    let uhvDcMw = 0
    let activeLines = 0
    let peakEdgeId = ''
    let peakEdgeName = ''
    let peakMw = 0
    for (const edge of dataset.edges) {
      const val = edge.tide[regime.key]
      if (val === null) continue
      if (Math.abs(val) > 0.1) activeLines++
      if (edge.category === 'riverRed1012' || edge.category === 'riverPurple1013') {
        crossRiverMw += val
      }
      if (edge.category === 'uhv1000' || edge.category === 'hvdc1011') {
        uhvDcMw += Math.abs(val)
      }
      if (Math.abs(val) > Math.abs(peakMw)) {
        peakMw = val
        peakEdgeId = edge.id
        peakEdgeName = edge.name
      }
    }
    let gasOutputMw = 0
    for (const node of dataset.renderableNodes) {
      if (node.isGasTurbine) gasOutputMw += Math.abs(stationMap.get(node.id) ?? 0)
    }

    const tips: Record<TideRegimeKey, string> = {
      sp: '夏季晚峰重负荷：江北风电与特高压直流满功率南送，江南燃机群全开顶峰支撑。',
      ss: '夏季腰荷平衡态：跨江通道保持稳态北电南送，沿海新能源与主力火电协同出力。',
      sv: '夏季低谷调峰态：负荷回落，部分跨江联络线与抽蓄潮流反转消纳夜间风电。',
      wp: '冬季晚峰供暖态：全省取暖与工业负荷叠加，特高压交直流与燃机联合保供。',
      ws: '冬季腰荷运行态：南北断面功率平稳互济，500kV 环网均衡分担潮流。',
      wv: '冬季深谷反送态：沿海大风叠加低谷负荷，共 ' + reversibleCount + ' 条跨区/主干通道发生潮流方向反转。'
    }

    summaryByRegime[regime.key] = {
      key: regime.key,
      label: regime.label,
      shortLabel: regime.shortLabel,
      crossRiverMw: tenth(crossRiverMw),
      gasOutputMw: tenth(gasOutputMw),
      uhvDcMw: tenth(uhvDcMw),
      activeLines,
      reversibleCount,
      peakEdgeId,
      peakEdgeName,
      peakMw: tenth(peakMw),
      tip: tips[regime.key]
    }
  }

  const labelLodEntries: GridLabelLodEntry[] = dataset.renderableNodes
    .filter(node => node.category !== 'externalNode')
    .map(node => {
      const style = labelStyleForNode(node)
      const { size } = symbolForNode(node)
      return {
        uuid: `label-${node.id}`,
        entityId: node.id,
        text: node.name,
        x: node.x,
        y: Number((node.y + size[1] / 2 + style.fontSize * 0.72 + 3).toFixed(1)),
        fontSize: style.fontSize,
        priority: style.priority,
        minZoom: style.minZoom
      }
    })
    .sort((a, b) => b.priority - a.priority)

  return {
    dataset,
    entityInsightById,
    oneHopByEntityId,
    presetEntityIds: {
      all: presetSets.all,
      north: presetSets.north,
      south: presetSets.south,
      gasTurbine: presetSets.gasTurbine,
      converter: presetSets.converter,
      river: presetSets.river,
      offshore: presetSets.offshore
    },
    presetFitEntityIds: {
      all: [],
      north: [...presetSets.north],
      south: [...presetSets.south],
      gasTurbine: [...presetSets.gasTurbine],
      converter: [...presetSets.converter],
      river: [...presetSets.river],
      offshore: [...presetSets.offshore]
    },
    backboneEdgeIds,
    sub220EdgeIds,
    labelLodEntries,
    stationBaseMwByRegime,
    summaryByRegime
  }
}

function buildEntityLocation(node: GridNodeRecord): string {
  const parts: string[] = [node.zone]
  if (node.isGasTurbine) {
    parts.push(node.rawBizType === 'substation' ? '燃机接入变电站' : '燃机调峰电厂')
  } else if (RAW_BIZ_TYPE_LABELS[node.rawBizType]) {
    parts.push(RAW_BIZ_TYPE_LABELS[node.rawBizType])
  }
  if (node.unitCapacity) parts.push(`装机 ${node.unitCapacity}`)
  else if (node.transformerVolume) parts.push(`容量 ${node.transformerVolume}`)
  if (node.units.length > 0) parts.push(node.units.slice(0, 6).join(' / '))
  if (node.maintenanceTags.length > 0) parts.push(`检修:${node.maintenanceTags.slice(0, 2).join(',')}`)
  return parts.filter(Boolean).join(' · ').slice(0, 120)
}

function buildEdgeLocation(edge: GridEdgeRecord): string {
  const parts: string[] = [
    edge.zone,
    `${edge.fromLabel} → ${edge.toLabel}`
  ]
  if (edge.circuits.length > 1) parts.push(edge.circuits.join(' / '))
  if (!edge.hasTide) parts.push('无工况记录')
  return parts.filter(Boolean).join(' · ').slice(0, 120)
}

let cachedResult: { drawing: Drawing; meta: GridNodeMapMeta } | undefined
let pendingPromise: Promise<{ drawing: Drawing; meta: GridNodeMapMeta }> | undefined

/**
 * 将解析后的省级电网拓扑无损构建为原生 DX v2 Drawing 工程：
 * - 全部厂站、燃机、换流站、外送胶囊、特高压/500kV/220kV 线路均为真实 DX Object2D + Entity + Point + Binding
 * - 线路采用 role: 'busbar' 承载原生 flow 粒子与箭头潮流（避免地理交叉线误触发电气网络合并与跨线跳弧），0 工程检查告警
 */
export function buildGridNodeMapDrawing(dataset: GridDataset): { drawing: Drawing; meta: GridNodeMapMeta } {
  const meta = buildMeta(dataset)
  const project = emptyProject('长洲主网节点地图 · 燃机 / 换流站 / 六工况潮流')
  project.background = '#EDF2F7'
  project.description =
    '虚构省级主干电网仿真案例（全脱敏合成拓扑） · 含 29 座燃机、5 座换流站、跨江特高压/500kV 通道及 220kV 输电网，支持夏峰至冬谷 6 大典型工况潮流切换、一度拓扑透视与全局任意内容检索。'
  project.sources[0] = {
    ...project.sources[0],
    id: GRID_NODEMAP_SOURCE_ID,
    name: '长洲电网六工况潮流仿真源',
    intervalMs: 1000,
    staleMs: 5000
  }

  const entities: Entity[] = []
  const points: Point[] = []
  const spStationMap = meta.stationBaseMwByRegime.sp

  let stationSeq = 1
  for (const node of dataset.renderableNodes) {
    const codePrefix = node.isGasTurbine ? 'GT' : node.category === 'converterStation' ? 'CV' : 'ST'
    const code = `${codePrefix}${String(stationSeq++).padStart(4, '0')}`
    const kindLabel = node.isGasTurbine && node.rawBizType === 'substation'
      ? '燃机接入站'
      : NODE_CATEGORY_LABELS[node.category]
    entities.push({
      id: node.id,
      code,
      name: node.name,
      kind: kindLabel,
      voltage: node.voltageLabel,
      location: buildEntityLocation(node)
    })

    const initialMw = spStationMap.get(node.id) ?? 0
    const pointLabel =
      node.isGasTurbine || node.category === 'powerPlant' || node.category === 'offshoreWind' || node.category === 'onshoreWind' || node.category === 'solarStation'
        ? '上网有功出力'
        : node.category === 'storageStation'
          ? '抽蓄有功功率'
          : node.category === 'converterStation'
            ? '换流输送有功'
            : '节点交换有功'

    points.push(
      createPoint(node.id, GRID_NODEMAP_SOURCE_ID, {
        id: `${node.id}-power`,
        key: `GRID.${code}.P`,
        name: pointLabel,
        type: 'number',
        unit: 'MW',
        precision: 1,
        simulation: { mode: 'constant', value: initialMw, amplitude: 0, periodSec: 30 }
      })
    )
  }

  let lineSeq = 1
  for (const edge of dataset.edges) {
    const code = `LN${String(lineSeq++).padStart(4, '0')}`
    entities.push({
      id: edge.id,
      code,
      name: edge.name,
      kind: EDGE_CATEGORY_LABELS[edge.category],
      voltage: edge.voltageLabel,
      location: buildEdgeLocation(edge)
    })

    if (edge.hasTide) {
      const spVal = edge.tide.sp ?? edge.tide.wp ?? edge.tide.ss ?? 0
      points.push(
        createPoint(edge.id, GRID_NODEMAP_SOURCE_ID, {
          id: `${edge.id}-flow`,
          key: `GRID.${code}.MW`,
          name: '断面潮流有功',
          type: 'number',
          unit: 'MW',
          precision: 1,
          simulation: { mode: 'constant', value: tenth(spVal), amplitude: 0, periodSec: 30 }
        })
      )
    } else {
      points.push(
        createPoint(edge.id, GRID_NODEMAP_SOURCE_ID, {
          id: `${edge.id}-flow`,
          key: `GRID.${code}.STATE`,
          name: '通道运行状态',
          type: 'string',
          unit: '',
          simulation: { mode: 'constant', value: '在运 · 无历史工况潮流', amplitude: 0, periodSec: 30 }
        })
      )
    }
  }

  project.entities = entities
  project.points = points

  // 构建分层清晰、可在 DX 编辑器左侧图层树独立开关的 10 个原生 Group 图层
  const lines220: IObject[] = []
  const lines500: IObject[] = []
  const linesUhvAndRiver: IObject[] = []

  let order = 1
  for (const edge of dataset.edges) {
    const cfg = EDGE_VISUALS[edge.category]
    const [x0, y0] = edge.points[0]
    const localPoints = edge.points.map(([x, y]) => [Number((x - x0).toFixed(1)), Number((y - y0).toFixed(1))])
    const bindings: Binding[] = edge.hasTide
      ? [
          createBinding(`${edge.id}-flow`, 'flow', {
            when: 'always',
            followSign: true,
            variant: cfg.variant,
            speed: flowSpeedForEdge(edge),
            activeColor: cfg.flowColor
          })
        ]
      : []

    // 1011 直流联络与 1014 重点通道绘制标志性的三线并列走廊（两侧平行护线静态不进检索，中心主线承载潮流与拾取）
    if (edge.category === 'hvdc1011' || edge.category === 'keyChannel1014') {
      const railColor = edge.category === 'hvdc1011' ? '#38BDF8' : '#60A5FA'
      for (const side of [-1, 1] as const) {
        const shifted = offsetPolyline(edge.points, side * 6.8)
        for (let s = 0; s < shifted.length - 1; s++) {
          const [sx, sy] = shifted[s]
          const [ex, ey] = shifted[s + 1]
          linesUhvAndRiver.push({
            tag: 'Line',
            uuid: `rail-${edge.id}-${side > 0 ? 'r' : 'l'}-${s}`,
            name: `${edge.name} · 走廊护线`,
            index: order++,
            position: [sx, sy],
            scale: [1, 1],
            rotate: 0,
            hittable: false,
            points: [[0, 0], [Number((ex - sx).toFixed(1)), Number((ey - sy).toFixed(1))]],
            style: {
              strokeStyle: railColor,
              lineWidth: 2.2,
              lineCap: 'round'
            },
            hoverStyle: {},
            selectStyle: {},
            userData: { role: 'drawing', pathKind: 'straight' }
          })
        }
      }
    }

    const lineObj: IObject = {
      tag: 'Line',
      uuid: `line-${edge.id}`,
      name: edge.name,
      index: order++,
      position: [x0, y0],
      scale: [1, 1],
      rotate: 0,
      points: localPoints,
      style: {
        strokeStyle: cfg.stroke,
        lineWidth: cfg.width,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {
        strokeStyle: '#EA580C',
        lineWidth: Math.max(5.5, cfg.width + 2.4)
      },
      selectStyle: {
        strokeStyle: '#0284C7',
        lineWidth: Math.max(6, cfg.width + 2.8)
      },
      userData: {
        role: 'busbar',
        entityId: edge.id,
        ...(bindings.length ? { bindings } : {})
      }
    }

    if (edge.category === 'sub220') {
      lines220.push(lineObj)
    } else if (edge.category === 'main500') {
      lines500.push(lineObj)
    } else {
      linesUhvAndRiver.push(lineObj)
      // 为直流、特高压及跨江通道补充醒目的走廊铭牌
      if (!edge.inferredName) {
        const calloutColor =
          edge.category === 'riverRed1012'
            ? '#B91C1C'
            : edge.category === 'riverPurple1013'
              ? '#6D28D9'
              : edge.category === 'uhv1000'
                ? '#3730A3'
                : '#1D4ED8'
        const midIdx = Math.floor(edge.points.length / 2)
        const pa = edge.points[Math.max(0, midIdx - 1)]
        const pb = edge.points[Math.min(edge.points.length - 1, midIdx)]
        const isVert = Math.abs(pb[1] - pa[1]) > Math.abs(pb[0] - pa[0]) * 1.1
        const midPx = (pa[0] + pb[0]) / 2
        const midPy = (pa[1] + pb[1]) / 2
        linesUhvAndRiver.push({
          tag: 'Text',
          uuid: `corridor-title-${edge.id}`,
          name: `${edge.name} · 通道铭牌`,
          index: order++,
          position: [
            Number((isVert ? midPx + 18 : midPx).toFixed(1)),
            Number((isVert ? midPy : midPy - 16).toFixed(1))
          ],
          offset: [0, 0],
          scale: [1, 1],
          rotate: 0,
          text: edge.name,
          style: {
            fillStyle: calloutColor,
            fontSize: 15,
            fontWeight: 700,
            fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
            textAlign: isVert ? 'left' : 'center',
            textBaseline: 'middle',
            shadowColor: '#FFFFFF',
            shadowBlur: 5
          },
          hoverStyle: { fillStyle: '#C2410C' },
          selectStyle: { fillStyle: '#0284C7' },
          hittable: false,
          userData: {}
        })
      }
    }
  }

  const substationNodes: IObject[] = []
  const renewableNodes: IObject[] = []
  const converterAndPortalNodes: IObject[] = []
  const gasAndMainPlants: IObject[] = []
  const backboneLabels: IObject[] = []
  const sub220Labels: IObject[] = []

  for (const node of dataset.renderableNodes) {
    if (node.category === 'externalNode') {
      const verticalText = Array.from(node.name).slice(0, 8).join('\n')
      converterAndPortalNodes.push({
        tag: 'Box',
        uuid: `portal-${node.id}`,
        name: node.name,
        index: order++,
        position: [Number(node.x.toFixed(1)), Number(node.y.toFixed(1))],
        scale: [1, 1],
        rotate: 0,
        hitChildren: false,
        padding: [10, 12],
        cornerRadius: 10,
        style: {
          fillStyle: '#FFFFFF',
          strokeStyle: '#3B82F6',
          lineWidth: 2.2
        },
        hoverStyle: {
          fillStyle: '#FFF7ED',
          strokeStyle: '#EA580C'
        },
        selectStyle: {
          fillStyle: '#EFF6FF',
          strokeStyle: '#0284C7'
        },
        userData: { entityId: node.id },
        children: [
          {
            tag: 'Text',
            uuid: `portal-text-${node.id}`,
            name: `${node.name} · 文字`,
            index: 1,
            position: [0, 0],
            offset: [0, 0],
            scale: [1, 1],
            rotate: 0,
            text: verticalText,
            style: {
              fillStyle: '#0F172A',
              fontSize: 12.5,
              fontWeight: 700,
              fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
              textAlign: 'center',
              textBaseline: 'middle'
            },
            hoverStyle: {},
            selectStyle: {},
            userData: {}
          }
        ]
      })
      continue
    }

    const { src, size } = symbolForNode(node)
    const [w, h] = size
    const bindings: Binding[] = []
    if (node.isGasTurbine) {
      bindings.push(
        createBinding(`${node.id}-power`, 'blink', {
          when: 'positive',
          variant: 'ripple',
          activeColor: '#EA580C',
          speed: 0.52
        })
      )
    } else if (node.category === 'converterStation') {
      bindings.push(
        createBinding(`${node.id}-power`, 'blink', {
          when: 'always',
          variant: 'breathe',
          activeColor: '#0891B2',
          speed: 0.45
        })
      )
    }

    const imgObj: IObject = {
      tag: 'Img',
      uuid: `node-${node.id}`,
      name: node.name,
      index: order++,
      position: [Number((node.x - w / 2).toFixed(1)), Number((node.y - h / 2).toFixed(1))],
      scale: [1, 1],
      rotate: 0,
      size: [w, h],
      src,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData: {
        entityId: node.id,
        ...(bindings.length ? { bindings } : {})
      }
    }

    if (node.isGasTurbine || node.category === 'powerPlant' || node.category === 'storageStation') {
      gasAndMainPlants.push(imgObj)
    } else if (node.category === 'converterStation' || node.category === 'linkPoint') {
      converterAndPortalNodes.push(imgObj)
    } else if (node.category === 'offshoreWind' || node.category === 'onshoreWind' || node.category === 'solarStation') {
      renewableNodes.push(imgObj)
    } else {
      substationNodes.push(imgObj)
    }

    const lbl = labelStyleForNode(node)
    const labelObj: IObject = {
      tag: 'Text',
      uuid: `label-${node.id}`,
      name: `${node.name} · 站名`,
      index: order++,
      position: [Number(node.x.toFixed(1)), Number((node.y + h / 2 + lbl.fontSize * 0.72 + 3).toFixed(1))],
      offset: [0, 0],
      scale: [1, 1],
      rotate: 0,
      hittable: false,
      text: node.name,
      style: {
        fillStyle: lbl.color,
        fontSize: lbl.fontSize,
        fontWeight: lbl.fontWeight,
        fontFamily: 'PingFang SC, Microsoft YaHei, sans-serif',
        textAlign: 'center',
        textBaseline: 'middle',
        shadowColor: '#FFFFFF',
        shadowBlur: 5
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {}
    }

    if (lbl.priority >= 65) {
      backboneLabels.push(labelObj)
    } else {
      sub220Labels.push(labelObj)
    }
  }

  const makeLayer = (uuid: string, name: string, layerIndex: number, items: IObject[], extra: Partial<IObject> = {}): IObject => ({
    tag: 'Group',
    uuid,
    name,
    index: layerIndex,
    position: [0, 0],
    scale: [1, 1],
    rotate: 0,
    style: {},
    hoverStyle: {},
    selectStyle: {},
    userData: {},
    ...extra,
    children: items
  })

  const children: IObject[] = [
    buildYangtzeBackdropGroup(dataset),
    makeLayer('layer-220kv-lines', '220kV 输电网', 1, lines220),
    makeLayer('layer-500kv-lines', '500kV 主干网', 2, lines500),
    makeLayer('layer-uhv-river-lines', '特高压交直流与跨江通道', 3, linesUhvAndRiver),
    makeLayer('layer-substations', '变电站与开关站', 4, substationNodes),
    makeLayer('layer-renewables', '新能源场站（海上风电/风光）', 5, renewableNodes),
    makeLayer('layer-converters-portals', '换流站与跨江端点', 6, converterAndPortalNodes),
    makeLayer('layer-gas-main-plants', '燃机与主力电厂', 7, gasAndMainPlants),
    makeLayer('layer-backbone-labels', '主网与电源站名标注', 8, backboneLabels, { hittable: false }),
    // 编辑态默认收起 800+ 个密集 220kV 站名保持图面清爽，可在左侧图层树一键展开；运行预览由智能 LOD 按缩放平滑揭示
    makeLayer('layer-220kv-labels', '220kV 站名标注', 9, sub220Labels, { visible: false, hittable: false })
  ]

  return {
    drawing: {
      schemaVersion: 2,
      project,
      children
    },
    meta
  }
}

export async function ensureGridNodeMapBundle(): Promise<{ drawing: Drawing; meta: GridNodeMapMeta }> {
  if (cachedResult) return cachedResult
  if (!pendingPromise) {
    pendingPromise = loadInitialGridDataset().then(dataset => {
      cachedResult = buildGridNodeMapDrawing(dataset)
      return cachedResult
    }).finally(() => {
      pendingPromise = undefined
    })
  }
  return pendingPromise
}

export async function loadGridNodeMapDrawing(): Promise<Drawing> {
  const { drawing } = await ensureGridNodeMapBundle()
  // 返回独立深拷贝，确保用户在 DX 编辑器中编辑、拖拽或删除图元不污染内置示例母本
  return JSON.parse(JSON.stringify(drawing)) as Drawing
}

export function getCachedGridNodeMapMeta(): GridNodeMapMeta | undefined {
  return cachedResult?.meta
}

export async function ensureGridNodeMapMeta(): Promise<GridNodeMapMeta> {
  const { meta } = await ensureGridNodeMapBundle()
  return meta
}

/**
 * 六大典型工况（夏峰/夏腰/夏谷/冬峰/冬腰/冬谷）实时采样函数：
 * - 有潮流记录的 1,345 条线路严格输出对应工况的合成 MW 值（叠加 ±1.2% 柔和实时波动供趋势线呼吸，绝不改变正负潮流方向）
 * - 无潮流记录的 190 条线路保持状态字符串，不产生虚假流动粒子
 * - 完整保留用户在右侧面板施加的「手动模拟值 / 坏值 / 断线」覆盖
 */
export function gridNodeMapSampler(regime: TideRegimeKey, meta?: GridNodeMapMeta): LocalSampler {
  return (elapsed: number, overrides: RuntimeSnapshot['overrides'] = {}) => {
    const activeMeta = meta ?? cachedResult?.meta
    if (!activeMeta) return {}
    const out: Record<string, Scalar | null> = {}
    const wave = Math.sin((elapsed * 2 * Math.PI) / 24000) * 0.012
    const stationMap = activeMeta.stationBaseMwByRegime[regime]

    for (const node of activeMeta.dataset.renderableNodes) {
      const pid = `${node.id}-power`
      const base = stationMap.get(node.id) ?? 0
      out[pid] = tenth(base * (1 + wave))
    }

    for (const edge of activeMeta.dataset.edges) {
      const pid = `${edge.id}-flow`
      if (!edge.hasTide) {
        out[pid] = '在运 · 无历史工况潮流'
        continue
      }
      const raw = edge.tide[regime]
      if (raw === null) {
        out[pid] = 0
      } else {
        // 乘以 (1 + wave) 且 wave ∈ [-0.012, 0.012] > -1，严格保持正负号与零值不翻转
        out[pid] = tenth(raw * (1 + wave))
      }
    }

    for (const [id, override] of Object.entries(overrides)) {
      out[id] = override.value
    }
    return out
  }
}
