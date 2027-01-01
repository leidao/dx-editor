import type { ThemeColorRole } from '../core/ThemePaletteService'
import type { Scene } from '../core/Scene'
import type { Bounds } from '../math/Bounds'
import type { Matrix3 } from '../math/Matrix3'
import type { Vector2 } from '../math/Vector2'
import type { BasicStyleType } from '../style'
import type { PathKind } from './drawingPath'
import type { DrawingTable } from './drawingTable'
import type { Group } from './Group'

export type SymbolPortDir = 'up' | 'right' | 'down' | 'left'

export interface SymbolPortData {
  x: number
  y: number
  name?: string
  dir?: SymbolPortDir
}

export type WireEndpointLink =
  | { targetId: string; portIndex: number }
  | { targetId: string; segmentIndex: number; ratio: number }

export interface WireConnectionsData {
  start?: WireEndpointLink
  end?: WireEndpointLink
}

export interface NodePageLinkData {
  targetPageId: string
  focusEntityId?: string
}

export interface NodeTopologyRoleData {
  role: 'source' | 'switch' | 'passthrough' | 'isolate'
  defaultClosed?: boolean
}

export type NodeBindingEffect = 'value' | 'color' | 'flow' | 'blink' | 'visible' | 'rotate' | 'bar'
export type NodeBindingCondition = 'always' | 'on' | 'off' | 'alarm' | 'positive' | 'above' | 'below'
export type NodeBindingVariant = 'arrows' | 'particles' | 'breathe' | 'ripple' | 'swing'

export interface NodeBindingData {
  pointId: string
  effect: NodeBindingEffect
  when: NodeBindingCondition
  threshold: number
  activeColor: string
  inactiveColor: string
  speed: number
  prefix: string
  reverse: boolean
  variant?: NodeBindingVariant
  followSign?: boolean
  closedPointId?: string
}

export interface NodeUserData extends Record<string, unknown> {
  entityId?: string
  bindings?: NodeBindingData[]
  widget?: string
  pageLink?: NodePageLinkData
  topologyRole?: NodeTopologyRoleData
  role?: 'wire' | 'busbar' | 'drawing'
  pathKind?: PathKind
  connections?: WireConnectionsData
  table?: DrawingTable
  /** 历史持久化端口数组字段名（Schema v2 字节级零漂移保留；业务代码推荐通过 getSymbolPorts / setSymbolPorts 访问） */
  ellipseData?: SymbolPortData[]
  portSize?: [number, number]
  junction?: boolean
  symbolId?: string
  colorRole?: ThemeColorRole
  fillColorRole?: ThemeColorRole
  strokeColorRole?: ThemeColorRole
  /** 绘制期临时折点缓存（导出快照时自动剥离，不落盘 Schema v2 JSON） */
  _points?: Array<{ x: number; y: number }>
  _movePoints?: Array<{ x: number; y: number }>
}

export type PortCarrier = { userData?: Record<string, unknown> | null } | null | undefined

/** 读取图元连接端口列表（底层读取持久化字段 userData.ellipseData，保证 Schema v2 JSON 字节级零漂移） */
export function getSymbolPorts(node: PortCarrier): SymbolPortData[] {
  const raw = node?.userData?.ellipseData
  return Array.isArray(raw) ? (raw as SymbolPortData[]) : []
}

/** 写入图元连接端口列表（底层写入持久化字段 userData.ellipseData，传入 null/undefined 时干净移除该键） */
export function setSymbolPorts<T extends { userData: Record<string, unknown> }>(
  node: T,
  ports: readonly SymbolPortData[] | null | undefined
): T {
  if (!node.userData || typeof node.userData !== 'object') {
    node.userData = {}
  }
  if (ports == null) {
    delete (node.userData as NodeUserData).ellipseData
  } else {
    ;(node.userData as NodeUserData).ellipseData = ports.map(p => ({
      x: p.x,
      y: p.y,
      ...(p.name !== undefined ? { name: p.name } : {}),
      ...(p.dir !== undefined ? { dir: p.dir } : {})
    }))
  }
  return node
}

export type Object2DType<TUserData extends Record<string, unknown> = NodeUserData> = {
  uuid?: string
  position?: [number, number]
  rotate?: number
  scale?: [number, number]
  visible?: boolean
  locked?: boolean
  index?: number
  name?: string
  parent?: Scene | Group | undefined
  enableCamera?: boolean
  enableBoundsBoxOptimize?: boolean
  userData?: TUserData
  hitBounds?: boolean
  hittable?: boolean
  editable?: boolean
  style?: BasicStyleType
  hoverStyle?: BasicStyleType
  selectStyle?: BasicStyleType
  state?: string
  [key: string]: any
}

export const DIRTY_NONE = 0
export const DIRTY_LOCAL_MATRIX = 1
export const DIRTY_WORLD_MATRIX = 2
export const DIRTY_BOUNDS = 4
export const DIRTY_CHILD_BOUNDS = 8
export const DIRTY_ALL = DIRTY_LOCAL_MATRIX | DIRTY_WORLD_MATRIX | DIRTY_BOUNDS

export function isUnsafeOptionKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype' || key === 'tag'
}

export interface IObject {
  [key: string]: any
}

export interface IBoundsProvider {
  readonly bounds: Bounds
  getLocalContentBounds(out?: Bounds): Bounds
  expandTransformedContentBounds(target: Bounds, matrix: Matrix3): void
}

export interface ISceneHost {
  readonly tag: string
  readonly bounds: Bounds
  readonly cullBounds: Bounds
  readonly camera: {
    readonly zoom: number
    readonly position: Vector2
    readonly pvMatrix: Matrix3
    readonly pvMatrixRef: Matrix3
  }
  render(): void
  getPageByWorld(x: number, y: number): Vector2
  _notifySpatialNodeDirty?(node: unknown): void
  _markSpatialStructureDirty?(): void
}

export interface IParentNode extends IBoundsProvider {
  readonly tag: string
  readonly scale: Vector2
  readonly isEnableCamera: boolean
  readonly isHitBounds: boolean
  readonly worldScale: Vector2
  readonly worldMatrix: Matrix3
  readonly anchorWorldMatrixRef: Matrix3
  readonly _worldVersion: number
  parent?: IParentNode
  _dirtyFlags: number
  updatingChildren?: boolean
  remove(...objs: any[]): any
  getScene(): ISceneHost | null
  computeBoundsBox(updateChildBoundsBox?: boolean): void
  _notifySpatialDirty(): void
}

function cloneJsonValue(val: unknown): unknown {
  if (val === null || typeof val === 'boolean' || typeof val === 'string') return val
  if (typeof val === 'number') return Number.isFinite(val) ? (val === 0 ? 0 : val) : null
  if (typeof val !== 'object') return undefined
  if (typeof (val as { toJSON?: unknown }).toJSON === 'function') {
    return cloneJsonValue((val as { toJSON: () => unknown }).toJSON())
  }
  if (Array.isArray(val)) {
    const out = new Array<unknown>(val.length)
    for (let i = 0; i < val.length; i++) {
      const item = cloneJsonValue(val[i])
      out[i] = item === undefined ? null : item
    }
    return out
  }
  return cloneJsonObject(val as Record<string, unknown>)
}

/** 等价于 JSON.parse(JSON.stringify(obj)) 的零序列化纯对象深克隆（自动剥离 undefined 键与函数，非有限数转 null） */
export function cloneJsonObject<T extends Record<string, unknown>>(obj: T): T {
  if (!obj || typeof obj !== 'object') return {} as T
  const keys = Object.keys(obj)
  if (keys.length === 0) return {} as T
  const out: Record<string, unknown> = {}
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const cloned = cloneJsonValue(obj[key])
    if (cloned !== undefined) {
      if (key === '__proto__') {
        Object.defineProperty(out, '__proto__', {
          value: cloned,
          enumerable: true,
          writable: true,
          configurable: true
        })
      } else {
        out[key] = cloned
      }
    }
  }
  return out as T
}
