export interface IObject {
  [key: string]: any
}

export const SCHEMA_VERSION = 2
export const DEFAULT_BACKGROUND = '#F6F9FD'
export const MAX_FILE_BYTES = 16 * 1024 * 1024
export const MAX_DRAWING_NUMBER = 1_000_000_000
export const MAX_PAGES = 20
export const MAX_PAGE_NAME_LENGTH = 40

export type Scalar = number | boolean | string

export type Quality = 'good' | 'bad' | 'stale' | 'offline'

export type Sample = {
  value: Scalar | null
  ts: number
  quality: Quality
}

export type RoutingSettings = {
  separateParallelConnectors?: boolean
  parallelLaneSpacing?: number
  maxLaneEdges?: number
}

export type TopologyRoleKind = 'source' | 'switch' | 'passthrough' | 'isolate'

export type TopologyRoleConfig = {
  role: TopologyRoleKind
  defaultClosed?: boolean
}

export type SourceConfig = {
  id: string
  name: string
  kind: 'sim' | 'http' | 'ws'
  url: string
  intervalMs: number
  staleMs: number
}

export type Entity = {
  id: string
  name: string
  code: string
  kind: string
  voltage: string
  location: string
}

export type Point = {
  id: string
  name: string
  entityId: string
  sourceId: string
  key: string
  type: 'number' | 'boolean' | 'string'
  unit: string
  precision: number
  low?: number
  high?: number
  trueText: string
  falseText: string
  simulation: {
    mode: 'sine' | 'toggle' | 'constant' | 'ramp'
    value: Scalar
    amplitude: number
    periodSec: number
  }
  formula?: string
  zeroWhenDeenergized?: boolean
}

export type BindingEffect = 'value' | 'color' | 'flow' | 'blink' | 'visible' | 'rotate' | 'bar'
export type BindingCondition = 'always' | 'on' | 'off' | 'alarm' | 'positive' | 'above' | 'below'
export type BindingVariant = 'arrows' | 'particles' | 'breathe' | 'ripple' | 'swing'

export type Binding = {
  pointId: string
  effect: BindingEffect
  when: BindingCondition
  threshold: number
  activeColor: string
  inactiveColor: string
  speed: number
  prefix: string
  reverse: boolean
  variant?: BindingVariant
  followSign?: boolean
  closedPointId?: string
}

export type Project = {
  name: string
  description: string
  background: string
  sources: SourceConfig[]
  entities: Entity[]
  points: Point[]
  routing?: RoutingSettings
}

export type DrawingPage = {
  id: string
  name: string
  children: IObject[]
}

export type Drawing = {
  schemaVersion: 2
  project: Project
  children: IObject[]
  pages?: DrawingPage[]
  activePageId?: string
}

export type SymbolPortDir = 'up' | 'right' | 'down' | 'left'

export interface SymbolPortData {
  x: number
  y: number
  name?: string
  dir?: SymbolPortDir
}

export type PortCarrier = { userData?: Record<string, unknown> | null } | null | undefined

/** 读取图元连接端口列表（底层读取持久化字段 userData.ellipseData） */
export function getSymbolPorts(node: PortCarrier): SymbolPortData[] {
  const raw = node?.userData?.ellipseData
  return Array.isArray(raw) ? (raw as SymbolPortData[]) : []
}

export function emptyProject(name = '未命名工程'): Project {
  return {
    name,
    description: '',
    background: DEFAULT_BACKGROUND,
    sources: [{ id: 'sim', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }],
    entities: [],
    points: []
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  )
}
