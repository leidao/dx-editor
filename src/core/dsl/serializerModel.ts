import { sanitizeDslLabel } from '#core/dsl/textSanitizer'
import type { DslDirection } from '#core/dsl/types'
import {
  applyAffineToPoint,
  composeAffine,
  type Affine2D
} from '#core/geometry/transform2d'
import {
  isPlainObject,
   type IObject,
  type TopologyRoleConfig,
  type TopologyRoleKind
} from '#core/types'

export type WorldAabb = {
  minX: number
  minY: number
  maxX: number
  maxY: number
  cx: number
  cy: number
}

export type FlattenedBus = {
  node: IObject
  uuid: string
  rawName: string
  worldPoints: [number, number][]
  aabb: WorldAabb
  dslId: string
  label: string
  voltage?: string
}

export type FlattenedDevice = {
  node: IObject
  uuid: string
  rawName: string
  aabb: WorldAabb
  portCount: number
  symbolTypeToken: string
  isCustomSymbol: boolean
  dslId: string
  label: string
  switchStateAttr?: '[合闸]' | '[分闸]'
  roleAttr?: string
  effectiveRole: TopologyRoleKind
}

export type FlattenedJunction = {
  node: IObject
  uuid: string
  aabb: WorldAabb
}

export type FlattenedWire = {
  node: IObject
  uuid: string
  worldPoints: [number, number][]
}

export type FlattenedTextCandidate = {
  node: IObject
  uuid: string
  text: string
  wx: number
  wy: number
  hasBindingsOrWidget: boolean
  entityId: string
}

export type SkippedItem = {
  category: string
}

export type TerminalRef =
  | {
      kind: 'bus'
      uuid: string
      dslId: string
      aabb: WorldAabb
    }
  | {
      kind: 'device'
      uuid: string
      dslId: string
      portIndex: number
      portCount: number
      effectiveRole: TopologyRoleKind
      aabb: WorldAabb
    }

export function localMatrixOf(node: IObject): Affine2D {
  const [px, py] =
    Array.isArray(node.position) && node.position.length >= 2
      ? [Number(node.position[0]) || 0, Number(node.position[1]) || 0]
      : [0, 0]
  const [sx, sy] =
    Array.isArray(node.scale) && node.scale.length >= 2
      ? [Number(node.scale[0]) || 1, Number(node.scale[1]) || 1]
      : [1, 1]
  const rot = typeof node.rotate === 'number' && Number.isFinite(node.rotate) ? node.rotate : 0
  return composeAffine(px, py, rot, sx, sy)
}

export function computePointsAabb(pts: readonly [number, number][]): WorldAabb {
  if (pts.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0, cy: 0 }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of pts) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2
  }
}

export function computeImgWorldAabb(node: IObject, worldMat: Affine2D): WorldAabb {
  const size: [number, number] =
    Array.isArray(node.size) && node.size.length >= 2
      ? [Number(node.size[0]) || 40, Number(node.size[1]) || 40]
      : [40, 40]
  const off: [number, number] =
    Array.isArray(node.offset) && node.offset.length >= 2
      ? [Number(node.offset[0]) || 0, Number(node.offset[1]) || 0]
      : [0, 0]
  const corners: [number, number][] = [
    [off[0], off[1]],
    [off[0] + size[0], off[1]],
    [off[0] + size[0], off[1] + size[1]],
    [off[0], off[1] + size[1]]
  ]
  const worldPts: [number, number][] = corners.map(([lx, ly]) =>
    applyAffineToPoint(worldMat, lx, ly)
  )
  return computePointsAabb(worldPts)
}

export function distancePointToAabb(px: number, py: number, box: WorldAabb): number {
  const dx = px < box.minX ? box.minX - px : px > box.maxX ? px - box.maxX : 0
  const dy = py < box.minY ? box.minY - py : py > box.maxY ? py - box.maxY : 0
  return Math.hypot(dx, dy)
}

function needsQuotedSymbolToken(token: string): boolean {
  if (!token) return true
  for (let i = 0; i < token.length; i++) {
    const code = token.charCodeAt(i)
    const ch = token[i]
    if (
      code <= 0x20 ||
      code === 0x3000 ||
      ch === '"' ||
      ch === "'" ||
      ch === '[' ||
      ch === ']' ||
      ch === '#'
    ) {
      return true
    }
  }
  return token.includes('//') || token.includes('->') || token.includes('--')
}

export function escapeDslQuoted(text: string): string {
  return text.replace(/\\/g, '').replace(/"/g, "'")
}

export function formatSymbolTypeToken(rawTypeName: string, forceQuoteIfSpaces = true): string {
  const cleaned = sanitizeDslLabel(rawTypeName, 64) || '负荷'
  if (forceQuoteIfSpaces && needsQuotedSymbolToken(cleaned)) {
    return `"${escapeDslQuoted(cleaned)}"`
  }
  return cleaned
}

export function classifyDecorativeCategory(node: IObject): string {
  const ud = isPlainObject(node.userData) ? node.userData : {}
  if (ud.table) return '表格'
  const widget = typeof ud.widget === 'string' ? ud.widget : ''
  if (widget === 'trend') return '趋势图'
  if (widget === 'readout') return '数值框'
  if (widget === 'lamp') return '指示灯'
  if (widget === 'bar') return '进度条'
  if (node.tag === 'Rect') return '矩形'
  if (node.tag === 'Ellipse') return '椭圆'
  if (node.tag === 'Line') return '手绘线条'
  if (node.tag === 'Text' || node.tag === 'Box') return '说明文字'
  if (node.tag === 'Img') return '装饰图片'
  return node.tag || '装饰图形'
}

export function readExplicitTopologyRole(node: IObject): TopologyRoleConfig | null {
  if (!isPlainObject(node.userData) || !isPlainObject(node.userData.topologyRole)) return null
  const raw = node.userData.topologyRole
  const role = raw.role
  if (role !== 'source' && role !== 'switch' && role !== 'passthrough' && role !== 'isolate') {
    return null
  }
  if (typeof raw.defaultClosed === 'boolean') {
    return { role, defaultClosed: raw.defaultClosed }
  }
  return { role }
}

export function formatRoleBracket(
  role: TopologyRoleKind,
  symbolToken: string,
  rawName: string
): string {
  if (role === 'source') return '[角色=电源]'
  if (role === 'switch') return '[角色=开关]'
  if (role === 'isolate') {
    if (symbolToken.includes('接地') || rawName.includes('接地')) return '[角色=接地]'
    return '[角色=隔离]'
  }
  return '[角色=负荷]'
}

export function compareDeterministicOrder(
  a: { aabb: WorldAabb; uuid: string },
  b: { aabb: WorldAabb; uuid: string }
): number {
  const ay = Math.round(a.aabb.cy / 20)
  const by = Math.round(b.aabb.cy / 20)
  if (ay !== by) return ay - by
  const ax = Math.round(a.aabb.cx / 20)
  const bx = Math.round(b.aabb.cx / 20)
  if (ax !== bx) return ax - bx
  return a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0
}

export function formatTerminalEndpoint(term: TerminalRef): string {
  if (term.kind === 'bus') return term.dslId
  if (term.portCount >= 3 && term.portIndex >= 0 && term.portIndex < term.portCount) {
    return `${term.dslId}:${term.portIndex + 1}`
  }
  return term.dslId
}

export function orientPairByFlow(
  a: TerminalRef,
  b: TerminalRef,
  direction: DslDirection
): [TerminalRef, TerminalRef] {
  const primA = direction === 'tb' ? a.aabb.cy : a.aabb.cx
  const primB = direction === 'tb' ? b.aabb.cy : b.aabb.cx
  if (Math.abs(primA - primB) > 12) {
    return primA <= primB ? [a, b] : [b, a]
  }
  const roleA = a.kind === 'device' ? a.effectiveRole : 'passthrough'
  const roleB = b.kind === 'device' ? b.effectiveRole : 'passthrough'
  if (roleA === 'source' && roleB !== 'source') return [a, b]
  if (roleB === 'source' && roleA !== 'source') return [b, a]
  if (roleA === 'isolate' && roleB !== 'isolate') return [b, a]
  if (roleB === 'isolate' && roleA !== 'isolate') return [a, b]

  const crossA = direction === 'tb' ? a.aabb.cx : a.aabb.cy
  const crossB = direction === 'tb' ? b.aabb.cx : b.aabb.cy
  if (Math.abs(crossA - crossB) > 1) {
    return crossA <= crossB ? [a, b] : [b, a]
  }
  return [a, b]
}
