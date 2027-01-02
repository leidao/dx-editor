import type {
  AabbBox,
  DslBusDecl,
  DslDeviceDecl,
  DslDirection,
  PortDir,
  QuarterTurns
} from '#core/dsl/types'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import { round3 } from '#core/symbol/imageSafety'
import type { IObject } from '#core/types'

export const LABEL_FONT_FAMILY = 'Arial, PingFang SC, sans-serif'
export const DEVICE_FONT_SIZE = 14
export const BUS_FONT_SIZE = 15
export const WIRE_COLOR = '#1B68D7'
export const BUS_COLOR = '#0F4FB8'
export const LABEL_COLOR = '#183452'
export const BUS_LABEL_COLOR = '#0F4FB8'

export const DEFAULT_COL_PITCH_TB = 160
export const DEFAULT_ROW_PITCH_LR = 180
export const DEFAULT_TIER_GAP_TB = 150
export const DEFAULT_TIER_GAP_LR = 190
export const BUS_OVERHANG_PX = 70
export const MIN_BUS_SPAN_PX = 180
export const TIE_CORRIDOR_MIN_PX = 160
export const TRACK_SPACING_PX = 16
export const MIN_BBOX_CLEARANCE_PX = 36

export type PlacedPort = {
  index: number
  localX: number
  localY: number
  worldX: number
  worldY: number
  worldDir?: PortDir
  name?: string
}

export type PlacedDevice = {
  decl: DslDeviceDecl
  uuid: string
  def: CoreSymbolDef
  cx: number
  cy: number
  turns: QuarterTurns
  rotateRad: number
  position: [number, number]
  rotW: number
  rotH: number
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
  ellipseData: Array<{ x: number; y: number; name?: string; dir?: PortDir }>
  ports: PlacedPort[]
  isCoupler: boolean
}

export type PlacedBus = {
  decl: DslBusDecl
  uuid: string
  direction: DslDirection
  /** tb 模式为固定 y；lr 模式为固定 x */
  fixedCoord: number
  /** tb 模式为 [x0, x1]；lr 模式为 [y0, y1] */
  spanStart: number
  spanEnd: number
}

export type LayoutItem = {
  itemId: string
  kind: 'device' | 'dummy'
  nodeId?: string
  edgeIndex?: number
  tier: number
  section: number
  declOrder: number
  extentNeg: number
  extentPos: number
}

export type TieChainGroup = {
  busIds: string[]
  couplersByLeftBus: Map<string, string>
}

export type CouplerPlacementInfo = {
  couplerDecl: DslDeviceDecl
  leftBusId: string
  rightBusId: string
  couplerCoord: number
  tier: number
}

export type EdgePortAssignment = {
  fromPortIdx?: number
  toPortIdx?: number
}

export function snap10(v: number): number {
  const s = Math.round(v / 10) * 10
  return Object.is(s, -0) ? 0 : s
}

export function snapUp10(v: number): number {
  const s = Math.ceil(v / 10) * 10
  return Object.is(s, -0) ? 0 : s
}

/**
 * 保守估算单行文本像素宽度（同时兼容浏览器真实 Canvas 字体与 Node 测试）。
 */
export function estimateDslTextWidth(text: string, fontSize: number): number {
  let total = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code > 0x7f) {
      total += fontSize * 1.06
    } else {
      total += Math.max(10, fontSize * 0.72)
    }
  }
  return Math.ceil(total)
}

export function makeDeterministicUuid(prefix: string, seq: number, rawId: string): string {
  let slug = ''
  for (let i = 0; i < rawId.length && slug.length < 32; i++) {
    const code = rawId.charCodeAt(i)
    if (
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      rawId[i] === '_' ||
      rawId[i] === '-'
    ) {
      slug += rawId[i]
    }
  }
  return slug ? `${prefix}-${seq}-${slug}` : `${prefix}-${seq}`
}

/**
 * 计算平面 JSON IObject（Img / Text / Line）的保守轴对齐外接包围盒。
 */
export function computeObjectAabb(item: IObject): AabbBox | null {
  if (!item || typeof item !== 'object') return null
  const uuid = typeof item.uuid === 'string' ? item.uuid : ''
  const tag = typeof item.tag === 'string' ? item.tag : ''
  const name = typeof item.name === 'string' ? item.name : tag
  const pos: [number, number] =
    Array.isArray(item.position) && item.position.length === 2
      ? [item.position[0], item.position[1]]
      : [0, 0]

  if (tag === 'Img') {
    const size: [number, number] =
      Array.isArray(item.size) && item.size.length === 2 ? [item.size[0], item.size[1]] : [40, 40]
    const off: [number, number] =
      Array.isArray(item.offset) && item.offset.length === 2
        ? [item.offset[0], item.offset[1]]
        : [0, 0]
    const rot = typeof item.rotate === 'number' && Number.isFinite(item.rotate) ? item.rotate : 0
    const c = Math.cos(rot)
    const s = Math.sin(rot)
    const corners: [number, number][] = [
      [off[0], off[1]],
      [off[0] + size[0], off[1]],
      [off[0] + size[0], off[1] + size[1]],
      [off[0], off[1] + size[1]]
    ]
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const [lx, ly] of corners) {
      const wx = pos[0] + c * lx - s * ly
      const wy = pos[1] + s * lx + c * ly
      minX = Math.min(minX, wx)
      minY = Math.min(minY, wy)
      maxX = Math.max(maxX, wx)
      maxY = Math.max(maxY, wy)
    }
    return { uuid, tag, name, minX: round3(minX), minY: round3(minY), maxX: round3(maxX), maxY: round3(maxY) }
  }

  if (tag === 'Text') {
    const text = typeof item.text === 'string' ? item.text : ''
    const fontSize = typeof item.style?.fontSize === 'number' ? item.style.fontSize : 14
    const align = typeof item.style?.textAlign === 'string' ? item.style.textAlign : 'left'
    const baseline = typeof item.style?.textBaseline === 'string' ? item.style.textBaseline : 'alphabetic'
    const w = estimateDslTextWidth(text, fontSize)
    const h = fontSize
    const alignRatio = align === 'center' ? -0.5 : align === 'right' || align === 'end' ? -1 : 0
    const baseRatio =
      baseline === 'top'
        ? 0
        : baseline === 'middle'
          ? -0.5
          : baseline === 'bottom' || baseline === 'ideographic'
            ? -1
            : -0.78
    const minX = pos[0] + w * alignRatio
    const minY = pos[1] + h * baseRatio
    return { uuid, tag, name, minX: round3(minX), minY: round3(minY), maxX: round3(minX + w), maxY: round3(minY + h) }
  }

  if (tag === 'Line' && Array.isArray(item.points) && item.points.length >= 2) {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const pt of item.points) {
      if (!Array.isArray(pt) || pt.length < 2) continue
      minX = Math.min(minX, pos[0] + pt[0])
      minY = Math.min(minY, pos[1] + pt[1])
      maxX = Math.max(maxX, pos[0] + pt[0])
      maxY = Math.max(maxY, pos[1] + pt[1])
    }
    return { uuid, tag, name, minX: round3(minX), minY: round3(minY), maxX: round3(maxX), maxY: round3(maxY) }
  }

  return null
}

export function simplifyOrthogonalPoints(raw: [number, number][]): [number, number][] {
  const dedup: [number, number][] = []
  for (let i = 0; i < raw.length; i++) {
    const [x, y] = raw[i]
    const last = dedup[dedup.length - 1]
    if (!last || Math.abs(last[0] - x) > 1e-4 || Math.abs(last[1] - y) > 1e-4) {
      dedup.push([x, y])
    } else if (i === raw.length - 1) {
      dedup[dedup.length - 1] = [x, y]
    }
  }
  if (dedup.length <= 2) return dedup
  const out: [number, number][] = [dedup[0]]
  for (let i = 1; i < dedup.length - 1; i++) {
    const prev = out[out.length - 1]
    const curr = dedup[i]
    const next = dedup[i + 1]
    const sameX = Math.abs(prev[0] - curr[0]) < 1e-4 && Math.abs(curr[0] - next[0]) < 1e-4
    const sameY = Math.abs(prev[1] - curr[1]) < 1e-4 && Math.abs(curr[1] - next[1]) < 1e-4
    if (sameX || sameY) continue
    out.push(curr)
  }
  out.push(dedup[dedup.length - 1])
  return out
}
