import type { IObject } from '@/dxCanvas'

export const SCHEMA_VERSION = 2
export const DEFAULT_BACKGROUND = '#F6F9FD'
export const MAX_FILE_BYTES = 16 * 1024 * 1024
export const MAX_DRAWING_NUMBER = 1_000_000_000
export const GITHUB_REPO_URL = 'https://github.com/leidao/dx-editor'

export type Scalar = number | boolean | string
export type RoutingSettings = {
  separateParallelConnectors?: boolean
  parallelLaneSpacing?: number
  maxLaneEdges?: number
}

export type Project = {
  name: string
  description: string
  background: string
  sources: SourceConfig[]
  entities: Entity[]
  points: Point[]
  /** 可选正交连线路由配置，未含该字段的旧工程自动回退默认值 */
  routing?: RoutingSettings
}
export type Drawing = { schemaVersion: 2, project: Project, children: IObject[] }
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
}
export const EFFECTS = {
  value: '实时数值',
  color: '状态变色',
  flow: '线路流动',
  blink: '闪烁提示',
  visible: '条件显隐',
  rotate: '旋转',
  bar: '进度条'
}
export const CONDITIONS = {
  always: '数据正常时', on: '合位 / 真', off: '分位 / 假', alarm: '数值越限',
  positive: '正值', above: '大于阈值', below: '小于阈值'
}

const allowedConditions: Record<Point['type'], readonly (keyof typeof CONDITIONS)[]> = {
  number: ['always', 'alarm', 'positive', 'above', 'below'],
  boolean: ['on', 'off', 'always'],
  string: ['always']
}

/** Unsupported legacy rules remain editable until the author fixes them. */
export function getAllowedConditions(point?: Point) {
  return point ? allowedConditions[point.type] : Object.keys(CONDITIONS) as (keyof typeof CONDITIONS)[]
}

export type Binding = {
  pointId: string
  effect: keyof typeof EFFECTS
  when: keyof typeof CONDITIONS
  threshold: number
  activeColor: string
  inactiveColor: string
  speed: number
  prefix: string
  reverse: boolean
  /** Optional so existing files keep their original paint and timing. */
  variant?: 'arrows' | 'particles' | 'breathe' | 'ripple' | 'swing'
  followSign?: boolean
  /** Only show numeric flow while this independent switch indicates closed. */
  closedPointId?: string
}
export type Quality = 'good' | 'bad' | 'stale' | 'offline'
export type Sample = { value: Scalar | null, ts: number, quality: Quality }
export type TrendSample = Sample & { recordedAt?: number, manual?: boolean }
export type SourceStatus = {
  state: 'idle' | 'connecting' | 'online' | 'error' | 'stale'
  message: string
  lastAt?: number
}
export type Alarm = {
  id: string
  pointId: string
  at: number
  kind: 'high' | 'low' | 'bad' | 'stale' | 'offline'
  value: Scalar | null
  acknowledged: boolean
  acknowledgedAt?: number
  manual?: boolean
  clearedAt?: number
  /** Sampling was stopped by the operator. The condition was never observed to clear. */
  stoppedAt?: number
}
export type RuntimeSnapshot = {
  samples: Record<string, Sample>
  sources: Record<string, SourceStatus>
  history: Record<string, TrendSample[]>
  alarms: Alarm[]
  overrides: Record<string, Sample>
}

export function newId(prefix: string) {
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)
  return `${prefix}-${random}`
}

export function emptyProject(name = '未命名工程'): Project {
  return {
    name, description: '', background: DEFAULT_BACKGROUND,
    sources: [{ id: 'sim', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }],
    entities: [], points: []
  }
}

export function createPoint(entityId: string, sourceId: string, patch: Partial<Point> = {}): Point {
  const type = patch.type || 'number'
  return {
    id: newId('pt'), entityId, sourceId, name: '', key: '', type, unit: '', precision: 1,
    trueText: '合闸', falseText: '分闸',
    simulation: {
      mode: type === 'number' ? 'sine' : type === 'boolean' ? 'toggle' : 'constant',
      value: type === 'number' ? 50 : type === 'boolean' ? true : '正常', amplitude: 10, periodSec: 20
    },
    ...patch
  }
}

export function createBinding(pointId: string, effect: Binding['effect'] = 'value', patch: Partial<Binding> = {}): Binding {
  return {
    pointId, effect,
    when: effect === 'blink' ? 'alarm' : effect === 'color' ? 'on' : effect === 'flow' ? 'positive' : 'always',
    threshold: 0, activeColor: effect === 'blink' ? '#CE5B18' : '#008879', inactiveColor: '#8193A7',
    speed: 1, prefix: '', reverse: false, ...patch
  }
}
