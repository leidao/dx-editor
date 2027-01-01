import type { IObject } from '@/dxCanvas'
import { getBuiltinSymbolById } from '@/dxEditor/customSymbol/builtinSymbols'
import { round6, type QuarterTurns } from '@/dxEditor/customSymbol/portOps'
import {
  LEGACY_CORE_BUILTIN_SYMBOL_IDS,
  round3,
  type CustomSymbolDef,
  type PortDir
} from '@/dxEditor/customSymbol/schema'
import type { WireConnection } from '@/dxEditor/wireConnections'
import { normalizeDocument } from '@/monitor/document'
import { ImportDiagnosticError } from '@/monitor/importDiagnostics'
import {
  emptyProject,
  SCHEMA_VERSION,
  type Drawing,
  type Project
} from '@/monitor/model'
import {
  parseDsl,
  type DslBusDecl,
  type DslDeviceDecl,
  type DslDirection,
  type DslEdgeDecl,
  type DslEndpointRef,
  type DslIssue,
  type ParseDslOptions,
  type ParsedDslAst
} from './parser'

export type CompileDslOptions = ParseDslOptions

export type AabbBox = {
  uuid: string
  tag: string
  name: string
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type CompileDslSuccess = {
  ok: true
  drawing: Drawing
  children: IObject[]
  pageName: string
  direction: DslDirection
  ast: ParsedDslAst
  /** DSL 声明节点 ID -> 生成画布对象 uuid 映射 */
  nodeUuidById: Record<string, string>
  issues: []
}

export type CompileDslFailure = {
  ok: false
  issues: DslIssue[]
}

export type CompileDslResult = CompileDslSuccess | CompileDslFailure

const LABEL_FONT_FAMILY = 'Arial, PingFang SC, sans-serif'
const DEVICE_FONT_SIZE = 14
const BUS_FONT_SIZE = 15
const WIRE_COLOR = '#1B68D7'
const BUS_COLOR = '#0F4FB8'
const LABEL_COLOR = '#183452'
const BUS_LABEL_COLOR = '#0F4FB8'

const DEFAULT_COL_PITCH_TB = 160
const DEFAULT_ROW_PITCH_LR = 180
const DEFAULT_TIER_GAP_TB = 150
const DEFAULT_TIER_GAP_LR = 190
const BUS_OVERHANG_PX = 70
const MIN_BUS_SPAN_PX = 180
const TIE_CORRIDOR_MIN_PX = 160
const TRACK_SPACING_PX = 16
const MIN_BBOX_CLEARANCE_PX = 36

const CLOCKWISE_DIRS: readonly PortDir[] = ['up', 'right', 'down', 'left']

/** 图元内含正立文字/标识，横向排版时保持 0° 不旋转以保证可读性 */
const UPRIGHT_TEXT_SYMBOL_IDS = new Set<string>([
  '双电源切换开关',
  '零序电流互感器',
  '多功能电表',
  '柴发机组',
  '流量计',
  '压力变送器',
  'PLC 控制器',
  '温度传感器',
  '液位传感器',
  '阀门执行器',
  '继电器',
  '声光报警器'
])

function snap10(v: number): number {
  const s = Math.round(v / 10) * 10
  return Object.is(s, -0) ? 0 : s
}

function snapUp10(v: number): number {
  const s = Math.ceil(v / 10) * 10
  return Object.is(s, -0) ? 0 : s
}

/**
 * 保守估算单行文本像素宽度（同时兼容浏览器真实 Canvas 字体与 Node 测试 mock）。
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

function makeDeterministicUuid(prefix: string, seq: number, rawId: string): string {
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

type PlacedPort = {
  index: number
  localX: number
  localY: number
  worldX: number
  worldY: number
  worldDir?: PortDir
  name?: string
}

type PlacedDevice = {
  decl: DslDeviceDecl
  uuid: string
  def: CustomSymbolDef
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

type PlacedBus = {
  decl: DslBusDecl
  uuid: string
  direction: DslDirection
  /** tb 模式为固定 y；lr 模式为固定 x */
  fixedCoord: number
  /** tb 模式为 [x0, x1]；lr 模式为 [y0, y1] */
  spanStart: number
  spanEnd: number
}

function rotateDir(dir: PortDir | undefined, turns: QuarterTurns): PortDir | undefined {
  if (!dir) return undefined
  const idx = CLOCKWISE_DIRS.indexOf(dir)
  if (idx < 0) return undefined
  return CLOCKWISE_DIRS[(idx + turns) % 4]
}

function decideSymbolQuarterTurns(
  def: CustomSymbolDef,
  direction: DslDirection,
  isCoupler: boolean
): QuarterTurns {
  const dirs = new Set<PortDir>()
  for (const p of def.ports) {
    if (p.dir) dirs.add(p.dir)
  }
  const hasVertical = dirs.has('up') || dirs.has('down')
  const hasHorizontal = dirs.has('left') || dirs.has('right')

  if (isCoupler) {
    if (direction === 'tb') {
      // 横向母联需要左右端口
      if (dirs.has('left') && dirs.has('right')) return 0
      if (hasVertical) return 1
      return 0
    }
    // lr 模式下纵向联络需要上下端口
    if (dirs.has('up') && dirs.has('down')) return 0
    if (hasHorizontal) return 1
    return 0
  }

  if (direction === 'tb') {
    // 纵向主接线：仅有左右端口而无上下端口的图元（如电源、断路器1、断路器3、升压箱变、电池）顺时针转 90°
    if (!hasVertical && hasHorizontal) {
      return 1
    }
    return 0
  }

  // 横向工艺流程（lr）：
  if (hasHorizontal) return 0
  if (UPRIGHT_TEXT_SYMBOL_IDS.has(def.id)) return 0
  if (hasVertical) return 3
  return 0
}

function getRotatedDimensions(def: CustomSymbolDef, turns: QuarterTurns): [number, number] {
  const [w, h] = def.baseSize
  return turns % 2 === 1 ? [round3(h), round3(w)] : [round3(w), round3(h)]
}

function buildPlacedDevice(
  decl: DslDeviceDecl,
  uuid: string,
  def: CustomSymbolDef,
  cx: number,
  cy: number,
  turns: QuarterTurns,
  isCoupler: boolean
): PlacedDevice {
  const [w, h] = def.baseSize
  const isLegacyCore = LEGACY_CORE_BUILTIN_SYMBOL_IDS.has(def.id)
  const ellipseData = def.ports.map(p => ({
    x: round3(p.rx * w),
    y: round3(p.ry * h),
    ...(!isLegacyCore && p.name ? { name: p.name } : {}),
    ...(!isLegacyCore && p.dir ? { dir: p.dir } : {})
  }))

  let posX = 0
  let posY = 0
  let rotateRad = 0
  let minX = 0
  let minY = 0
  let maxX = 0
  let maxY = 0

  if (turns === 0) {
    rotateRad = 0
    posX = round3(cx - w / 2)
    posY = round3(cy - h / 2)
    minX = posX
    minY = posY
    maxX = round3(posX + w)
    maxY = round3(posY + h)
  } else if (turns === 1) {
    rotateRad = Math.PI / 2
    posX = round3(cx + h / 2)
    posY = round3(cy - w / 2)
    minX = round3(posX - h)
    minY = posY
    maxX = posX
    maxY = round3(posY + w)
  } else if (turns === 2) {
    rotateRad = Math.PI
    posX = round3(cx + w / 2)
    posY = round3(cy + h / 2)
    minX = round3(posX - w)
    minY = round3(posY - h)
    maxX = posX
    maxY = posY
  } else {
    rotateRad = -Math.PI / 2
    posX = round3(cx - h / 2)
    posY = round3(cy + w / 2)
    minX = posX
    minY = round3(posY - w)
    maxX = round3(posX + h)
    maxY = posY
  }

  const ports: PlacedPort[] = ellipseData.map((ep, idx) => {
    const lx = ep.x
    const ly = ep.y
    let wx = 0
    let wy = 0
    if (turns === 0) {
      wx = round3(posX + lx)
      wy = round3(posY + ly)
    } else if (turns === 1) {
      wx = round3(posX - ly)
      wy = round3(posY + lx)
    } else if (turns === 2) {
      wx = round3(posX - lx)
      wy = round3(posY - ly)
    } else {
      wx = round3(posX + ly)
      wy = round3(posY - lx)
    }
    return {
      index: idx,
      localX: lx,
      localY: ly,
      worldX: wx,
      worldY: wy,
      worldDir: rotateDir(def.ports[idx]?.dir, turns),
      name: def.ports[idx]?.name
    }
  })

  const [rotW, rotH] = getRotatedDimensions(def, turns)
  return {
    decl,
    uuid,
    def,
    cx,
    cy,
    turns,
    rotateRad,
    position: [posX, posY],
    rotW,
    rotH,
    bounds: { minX, minY, maxX, maxY },
    ellipseData,
    ports,
    isCoupler
  }
}

type TieChainGroup = {
  busIds: string[]
  couplersByLeftBus: Map<string, string>
}

function buildTieChainGroups(ast: ParsedDslAst): TieChainGroup[] {
  if (ast.ties.length === 0) return []
  const nextByBus = new Map<string, { couplerId: string; nextBusId: string }>()
  const hasPrev = new Set<string>()

  for (const tie of ast.ties) {
    if (!nextByBus.has(tie.busAId) && tie.busAId !== tie.busBId) {
      nextByBus.set(tie.busAId, { couplerId: tie.couplerId, nextBusId: tie.busBId })
      hasPrev.add(tie.busBId)
    }
  }

  const visited = new Set<string>()
  const groups: TieChainGroup[] = []

  const collectFrom = (startBus: string) => {
    const busIds: string[] = [startBus]
    const couplersByLeftBus = new Map<string, string>()
    visited.add(startBus)
    let curr = startBus
    while (nextByBus.has(curr)) {
      const link = nextByBus.get(curr)!
      if (visited.has(link.nextBusId)) break
      couplersByLeftBus.set(curr, link.couplerId)
      busIds.push(link.nextBusId)
      visited.add(link.nextBusId)
      curr = link.nextBusId
    }
    if (busIds.length >= 2) {
      groups.push({ busIds, couplersByLeftBus })
    }
  }

  for (const bus of ast.buses) {
    if (!visited.has(bus.id) && nextByBus.has(bus.id) && !hasPrev.has(bus.id)) {
      collectFrom(bus.id)
    }
  }
  for (const bus of ast.buses) {
    if (!visited.has(bus.id) && nextByBus.has(bus.id)) {
      collectFrom(bus.id)
    }
  }
  return groups
}

function assignNodeTiers(
  ast: ParsedDslAst,
  tieGroups: readonly TieChainGroup[],
  couplerIds: ReadonlySet<string>
): { tierById: Map<string, number>; forwardEdges: DslEdgeDecl[] } {
  const nonCouplerIds = ast.declarations
    .filter(d => !couplerIds.has(d.id))
    .map(d => d.id)

  const adj = new Map<string, DslEdgeDecl[]>()
  for (const id of nonCouplerIds) adj.set(id, [])
  for (const edge of ast.edges) {
    if (edge.isTieWire) continue
    if (couplerIds.has(edge.from.nodeId) || couplerIds.has(edge.to.nodeId)) continue
    adj.get(edge.from.nodeId)?.push(edge)
  }

  // DFS 标记回边，确保有环输入也能 O(V+E) 终止定层
  const color = new Map<string, 0 | 1 | 2>()
  const backEdges = new Set<DslEdgeDecl>()
  const dfs = (u: string) => {
    color.set(u, 1)
    const outgoing = adj.get(u) ?? []
    for (const edge of outgoing) {
      const v = edge.to.nodeId
      const c = color.get(v) ?? 0
      if (c === 1) {
        backEdges.add(edge)
      } else if (c === 0) {
        dfs(v)
      }
    }
    color.set(u, 2)
  }
  for (const id of nonCouplerIds) {
    if ((color.get(id) ?? 0) === 0) dfs(id)
  }

  const forwardEdges = ast.edges.filter(
    e => !e.isTieWire && !couplerIds.has(e.from.nodeId) && !couplerIds.has(e.to.nodeId) && !backEdges.has(e)
  )

  const tierById = new Map<string, number>()
  for (const id of nonCouplerIds) tierById.set(id, 0)

  const maxPasses = nonCouplerIds.length + 2
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false
    for (const edge of forwardEdges) {
      const tu = tierById.get(edge.from.nodeId) ?? 0
      const tv = tierById.get(edge.to.nodeId) ?? 0
      if (tv < tu + 1) {
        tierById.set(edge.to.nodeId, tu + 1)
        changed = true
      }
    }
    for (const group of tieGroups) {
      let maxT = 0
      for (const bId of group.busIds) {
        maxT = Math.max(maxT, tierById.get(bId) ?? 0)
      }
      for (const bId of group.busIds) {
        if ((tierById.get(bId) ?? 0) < maxT) {
          tierById.set(bId, maxT)
          changed = true
        }
      }
    }
    if (!changed) break
  }

  for (const tie of ast.ties) {
    tierById.set(tie.couplerId, tierById.get(tie.busAId) ?? 0)
  }

  return { tierById, forwardEdges }
}

/**
 * 计算平面 JSON IObject（Img / Text / Line）的保守轴对齐外接包围盒，供布局与碰撞回归测试使用。
 */
export function computeObjectAabb(item: IObject): AabbBox | null {
  if (!item || typeof item !== 'object') return null
  const uuid = typeof item.uuid === 'string' ? item.uuid : ''
  const tag = typeof item.tag === 'string' ? item.tag : ''
  const name = typeof item.name === 'string' ? item.name : tag
  const pos: [number, number] =
    Array.isArray(item.position) && item.position.length === 2 ? [item.position[0], item.position[1]] : [0, 0]

  if (tag === 'Img') {
    const size: [number, number] =
      Array.isArray(item.size) && item.size.length === 2 ? [item.size[0], item.size[1]] : [40, 40]
    const off: [number, number] =
      Array.isArray(item.offset) && item.offset.length === 2 ? [item.offset[0], item.offset[1]] : [0, 0]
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
    return {
      uuid,
      tag,
      name,
      minX: round3(minX),
      minY: round3(minY),
      maxX: round3(minX + w),
      maxY: round3(minY + h)
    }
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

function simplifyOrthogonalPoints(raw: [number, number][]): [number, number][] {
  const dedup: [number, number][] = []
  for (const [x, y] of raw) {
    const rx = round3(x)
    const ry = round3(y)
    const last = dedup[dedup.length - 1]
    if (!last || Math.abs(last[0] - rx) > 1e-4 || Math.abs(last[1] - ry) > 1e-4) {
      dedup.push([rx, ry])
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

type LayoutItem = {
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

/**
 * 将已通过语法/语义校验的 ParsedDslAst 排版编译为经过 normalizeDocument 预检的 Drawing。
 */
export function layoutDslAst(
  ast: ParsedDslAst,
  project?: Project,
  options?: CompileDslOptions
): CompileDslSuccess {
  const customMap = new Map<string, CustomSymbolDef>()
  if (Array.isArray(options?.customSymbols)) {
    for (const sym of options.customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customMap.set(sym.id, sym)
      }
    }
  }
  const dir = ast.direction
  const tieGroups = buildTieChainGroups(ast)
  const couplerIds = new Set<string>(ast.ties.map(t => t.couplerId))
  const busById = new Map<string, DslBusDecl>(ast.buses.map(b => [b.id, b]))
  const deviceById = new Map<string, DslDeviceDecl>(ast.devices.map(d => [d.id, d]))

  const { tierById } = assignNodeTiers(ast, tieGroups, couplerIds)

  let maxTier = 0
  for (const t of tierById.values()) {
    if (t > maxTier) maxTier = t
  }

  // 1) 按母联分段计算每个节点的归属分区（Section 0, 1, ...），保证双母线/多段母线左右支路零交叉
  const sectionByNodeId = new Map<string, number>()
  let sectionCount = 1

  if (tieGroups.length > 0) {
    // 以最长/主母联组建立主分区种子，其余独立母联组依次追加或对齐
    let nextSec = 0
    for (const group of tieGroups) {
      group.busIds.forEach((bId, idx) => {
        if (!sectionByNodeId.has(bId)) {
          sectionByNodeId.set(bId, nextSec + idx)
        }
      })
      nextSec += group.busIds.length
    }
    sectionCount = Math.max(1, nextSec)

    const undirectedAdj = new Map<string, string[]>()
    for (const d of ast.declarations) undirectedAdj.set(d.id, [])
    for (const e of ast.edges) {
      if (e.isTieWire) continue
      if (couplerIds.has(e.from.nodeId) || couplerIds.has(e.to.nodeId)) continue
      undirectedAdj.get(e.from.nodeId)?.push(e.to.nodeId)
      undirectedAdj.get(e.to.nodeId)?.push(e.from.nodeId)
    }

    const bfsQueue: string[] = [...sectionByNodeId.keys()]
    let qHead = 0
    while (qHead < bfsQueue.length) {
      const curr = bfsQueue[qHead++]
      const sec = sectionByNodeId.get(curr)!
      for (const nb of undirectedAdj.get(curr) ?? []) {
        if (!sectionByNodeId.has(nb)) {
          sectionByNodeId.set(nb, sec)
          bfsQueue.push(nb)
        }
      }
    }
    for (const d of ast.declarations) {
      if (!couplerIds.has(d.id) && !sectionByNodeId.has(d.id)) {
        sectionByNodeId.set(d.id, 0)
      }
    }
  } else {
    for (const d of ast.declarations) {
      if (!couplerIds.has(d.id)) {
        sectionByNodeId.set(d.id, 0)
      }
    }
  }

  // 2) 预计算各设备旋转方向与副轴（tb 为 X，lr 为 Y）尺寸包络
  const turnsByDeviceId = new Map<string, QuarterTurns>()
  const dimsByDeviceId = new Map<string, [number, number]>()
  const defByDeviceId = new Map<string, CustomSymbolDef>()

  for (const dev of ast.devices) {
    const def = getBuiltinSymbolById(dev.symbolId) ?? customMap.get(dev.symbolId)
    if (!def) {
      throw new Error(`未找到图元定义「${dev.symbolId}」`)
    }
    const isCoupler = couplerIds.has(dev.id)
    const turns = decideSymbolQuarterTurns(def, dir, isCoupler)
    turnsByDeviceId.set(dev.id, turns)
    dimsByDeviceId.set(dev.id, getRotatedDimensions(def, turns))
    defByDeviceId.set(dev.id, def)
  }

  // 3) 构建分层排版项（非母线、非母联设备 + 跨多层长边虚拟过道节点）
  const items: LayoutItem[] = []
  const itemById = new Map<string, LayoutItem>()
  const itemByNodeId = new Map<string, LayoutItem>()
  let declCounter = 0

  for (const dev of ast.devices) {
    if (couplerIds.has(dev.id)) continue
    const [rotW, rotH] = dimsByDeviceId.get(dev.id)!
    const labelW = estimateDslTextWidth(dev.label, DEVICE_FONT_SIZE)

    let extentNeg: number
    let extentPos: number
    if (dir === 'tb') {
      extentNeg = Math.ceil(rotW / 2)
      extentPos = Math.ceil(rotW / 2) + 10 + labelW
    } else {
      extentNeg = Math.ceil(rotH / 2)
      extentPos = Math.ceil(rotH / 2) + 20 + DEVICE_FONT_SIZE
    }

    const item: LayoutItem = {
      itemId: `node:${dev.id}`,
      kind: 'device',
      nodeId: dev.id,
      tier: tierById.get(dev.id) ?? 0,
      section: sectionByNodeId.get(dev.id) ?? 0,
      declOrder: declCounter++,
      extentNeg,
      extentPos
    }
    items.push(item)
    itemById.set(item.itemId, item)
    itemByNodeId.set(dev.id, item)
  }

  // 为跨层边（|t2 - t1| > 1）在中间每一层插入虚拟走廊占位点，杜绝长跨线穿过其他设备
  const dummyIdsByEdgeIdx = new Map<number, string[]>()
  ast.edges.forEach((edge, eIdx) => {
    if (edge.isTieWire) return
    if (couplerIds.has(edge.from.nodeId) || couplerIds.has(edge.to.nodeId)) return
    const tFrom = tierById.get(edge.from.nodeId) ?? 0
    const tTo = tierById.get(edge.to.nodeId) ?? 0
    const lo = Math.min(tFrom, tTo)
    const hi = Math.max(tFrom, tTo)
    if (hi - lo <= 1) return

    const sec = sectionByNodeId.get(edge.from.nodeId) ?? sectionByNodeId.get(edge.to.nodeId) ?? 0
    const chainIds: string[] = []
    const step = tTo > tFrom ? 1 : -1
    for (let t = tFrom + step; t !== tTo; t += step) {
      const dummyId = `dummy:${eIdx}:${t}`
      const dummyItem: LayoutItem = {
        itemId: dummyId,
        kind: 'dummy',
        edgeIndex: eIdx,
        tier: t,
        section: sec,
        declOrder: declCounter++,
        extentNeg: 24,
        extentPos: 24
      }
      items.push(dummyItem)
      itemById.set(dummyId, dummyItem)
      chainIds.push(dummyId)
    }
    dummyIdsByEdgeIdx.set(eIdx, chainIds)
  })

  // 建立排版项之间的邻接层连线（拆解跨层边为逐层相邻段；连接母线的边记录在 busNeighbors 中）
  const downNeighbors = new Map<string, string[]>()
  const upNeighbors = new Map<string, string[]>()
  const itemBusNeighbors = new Map<string, string[]>()
  const busConnectedItems = new Map<string, string[]>()

  for (const it of items) {
    downNeighbors.set(it.itemId, [])
    upNeighbors.set(it.itemId, [])
    itemBusNeighbors.set(it.itemId, [])
  }
  for (const b of ast.buses) {
    busConnectedItems.set(b.id, [])
  }

  const linkItems = (upperItemId: string, lowerItemId: string) => {
    downNeighbors.get(upperItemId)?.push(lowerItemId)
    upNeighbors.get(lowerItemId)?.push(upperItemId)
  }

  ast.edges.forEach((edge, eIdx) => {
    if (edge.isTieWire) return
    const uId = edge.from.nodeId
    const vId = edge.to.nodeId
    if (couplerIds.has(uId) || couplerIds.has(vId)) return

    const uIsBus = busById.has(uId)
    const vIsBus = busById.has(vId)
    const dummies = dummyIdsByEdgeIdx.get(eIdx) ?? []

    const seq: Array<{ kind: 'bus'; busId: string } | { kind: 'item'; itemId: string }> = []
    seq.push(uIsBus ? { kind: 'bus', busId: uId } : { kind: 'item', itemId: `node:${uId}` })
    for (const dId of dummies) seq.push({ kind: 'item', itemId: dId })
    seq.push(vIsBus ? { kind: 'bus', busId: vId } : { kind: 'item', itemId: `node:${vId}` })

    for (let k = 0; k < seq.length - 1; k++) {
      const a = seq[k]
      const b = seq[k + 1]
      if (a.kind === 'item' && b.kind === 'item') {
        const ta = itemById.get(a.itemId)!.tier
        const tb = itemById.get(b.itemId)!.tier
        if (ta < tb) linkItems(a.itemId, b.itemId)
        else if (tb < ta) linkItems(b.itemId, a.itemId)
      } else if (a.kind === 'bus' && b.kind === 'item') {
        itemBusNeighbors.get(b.itemId)?.push(a.busId)
        busConnectedItems.get(a.busId)?.push(b.itemId)
      } else if (a.kind === 'item' && b.kind === 'bus') {
        itemBusNeighbors.get(a.itemId)?.push(b.busId)
        busConnectedItems.get(b.busId)?.push(a.itemId)
      }
    }
  })

  // 4) 在每个 Section 内部：重心排序 + 串联支路锁列 + 防碰撞居中对齐
  const itemCoord = new Map<string, number>()
  const busSpanMap = new Map<string, PlacedBus>()
  const defaultPitch = dir === 'tb' ? DEFAULT_COL_PITCH_TB : DEFAULT_ROW_PITCH_LR
  let sectionStartCoord = 140

  // 索引哪些母线属于哪个 Section
  const busesBySection = new Map<number, DslBusDecl[]>()
  for (let s = 0; s < sectionCount; s++) busesBySection.set(s, [])
  for (const b of ast.buses) {
    const s = sectionByNodeId.get(b.id) ?? 0
    if (!busesBySection.has(s)) busesBySection.set(s, [])
    busesBySection.get(s)!.push(b)
  }

  // 查找某个 Section 右侧是否存在横向母联联络到下一 Section
  const couplerAfterSection = new Map<number, DslDeviceDecl>()
  for (const group of tieGroups) {
    for (let i = 0; i < group.busIds.length - 1; i++) {
      const leftBus = group.busIds[i]
      const couplerId = group.couplersByLeftBus.get(leftBus)
      const sec = sectionByNodeId.get(leftBus)
      if (couplerId && sec !== undefined && deviceById.has(couplerId)) {
        couplerAfterSection.set(sec, deviceById.get(couplerId)!)
      }
    }
  }

  const couplerPlacementInfo: Array<{
    couplerDecl: DslDeviceDecl
    leftBusId: string
    rightBusId: string
    couplerCoord: number
    tier: number
  }> = []

  for (let sec = 0; sec < sectionCount; sec++) {
    const secItems = items.filter(it => it.section === sec)
    const secBuses = busesBySection.get(sec) ?? []

    if (secItems.length === 0 && secBuses.length === 0) {
      continue
    }

    // 按层分桶
    const tierBuckets = new Map<number, LayoutItem[]>()
    for (let t = 0; t <= maxTier; t++) tierBuckets.set(t, [])
    for (const it of secItems) {
      tierBuckets.get(it.tier)!.push(it)
    }

    // 初始按声明顺序排列，随后上下双向重心扫描减少交叉
    const orderRank = new Map<string, number>()
    const refreshRanks = () => {
      for (let t = 0; t <= maxTier; t++) {
        const list = tierBuckets.get(t)!
        list.forEach((it, idx) => orderRank.set(it.itemId, idx))
      }
    }
    refreshRanks()

    for (let sweep = 0; sweep < 3; sweep++) {
      for (let t = 1; t <= maxTier; t++) {
        const list = tierBuckets.get(t)!
        if (list.length <= 1) continue
        const bary = new Map<string, number>()
        list.forEach((it, idx) => {
          const ups = (upNeighbors.get(it.itemId) ?? []).filter(id => itemById.get(id)?.section === sec)
          if (ups.length > 0) {
            const avg = ups.reduce((acc, id) => acc + (orderRank.get(id) ?? 0), 0) / ups.length
            bary.set(it.itemId, avg)
          } else {
            bary.set(it.itemId, idx)
          }
        })
        list.sort((a, b) => {
          const diff = (bary.get(a.itemId) ?? 0) - (bary.get(b.itemId) ?? 0)
          return Math.abs(diff) > 1e-6 ? diff : a.declOrder - b.declOrder
        })
        list.forEach((it, idx) => orderRank.set(it.itemId, idx))
      }

      for (let t = maxTier - 1; t >= 0; t--) {
        const list = tierBuckets.get(t)!
        if (list.length <= 1) continue
        const bary = new Map<string, number>()
        list.forEach((it, idx) => {
          const downs = (downNeighbors.get(it.itemId) ?? []).filter(id => itemById.get(id)?.section === sec)
          if (downs.length > 0) {
            const avg = downs.reduce((acc, id) => acc + (orderRank.get(id) ?? 0), 0) / downs.length
            bary.set(it.itemId, avg)
          } else {
            bary.set(it.itemId, idx)
          }
        })
        list.sort((a, b) => {
          const diff = (bary.get(a.itemId) ?? 0) - (bary.get(b.itemId) ?? 0)
          return Math.abs(diff) > 1e-6 ? diff : a.declOrder - b.declOrder
        })
        list.forEach((it, idx) => orderRank.set(it.itemId, idx))
      }
    }

    // 识别同一 Section 内严格 1:1 串联链（同一串联支路严格共享同一中心坐标！）
    const chainIdByItem = new Map<string, number>()
    const chainMembers = new Map<number, LayoutItem[]>()
    let nextChainId = 1

    for (let t = 0; t <= maxTier; t++) {
      for (const it of tierBuckets.get(t)!) {
        let cId = chainIdByItem.get(it.itemId)
        if (cId === undefined) {
          cId = nextChainId++
          chainIdByItem.set(it.itemId, cId)
          chainMembers.set(cId, [it])
        }
        const downs = (downNeighbors.get(it.itemId) ?? []).filter(
          id => itemById.get(id)?.section === sec && itemById.get(id)?.tier === it.tier + 1
        )
        if (downs.length === 1) {
          const childId = downs[0]
          const childUps = (upNeighbors.get(childId) ?? []).filter(
            id => itemById.get(id)?.section === sec
          )
          if (childUps.length === 1 && !chainIdByItem.has(childId)) {
            // 验证合并后不破坏 child 所在层的相对次序
            chainIdByItem.set(childId, cId)
            chainMembers.get(cId)!.push(itemById.get(childId)!)
          }
        }
      }
    }

    // 计算每条串联链的最大左右包络
    const chainExtentNeg = new Map<number, number>()
    const chainExtentPos = new Map<number, number>()
    for (const [cId, members] of chainMembers.entries()) {
      let neg = 0
      let pos = 0
      for (const m of members) {
        neg = Math.max(neg, m.extentNeg)
        pos = Math.max(pos, m.extentPos)
      }
      chainExtentNeg.set(cId, neg)
      chainExtentPos.set(cId, pos)
    }

    const minPairGap = (leftItem: LayoutItem, rightItem: LayoutItem): number => {
      const cL = chainIdByItem.get(leftItem.itemId)!
      const cR = chainIdByItem.get(rightItem.itemId)!
      const req = (chainExtentPos.get(cL) ?? leftItem.extentPos) +
        (chainExtentNeg.get(cR) ?? rightItem.extentNeg) +
        MIN_BBOX_CLEARANCE_PX
      return Math.max(defaultPitch, snapUp10(req))
    }

    // 初始紧凑左对齐赋坐标（满足同层间距与同链同列约束）
    const chainCoord = new Map<number, number>()
    // 按层上从左到右拓扑约束求每条链的最左合法坐标
    for (const [cId, members] of chainMembers.entries()) {
      const minNeg = chainExtentNeg.get(cId) ?? 40
      chainCoord.set(cId, snap10(Math.max(sectionStartCoord, sectionStartCoord + minNeg - 40)))
      void members
    }

    for (let pass = 0; pass < chainMembers.size + 2; pass++) {
      let updated = false
      for (let t = 0; t <= maxTier; t++) {
        const list = tierBuckets.get(t)!
        for (let i = 0; i < list.length - 1; i++) {
          const leftIt = list[i]
          const rightIt = list[i + 1]
          const cL = chainIdByItem.get(leftIt.itemId)!
          const cR = chainIdByItem.get(rightIt.itemId)!
          if (cL === cR) continue
          const needed = (chainCoord.get(cL) ?? sectionStartCoord) + minPairGap(leftIt, rightIt)
          if ((chainCoord.get(cR) ?? 0) < needed) {
            chainCoord.set(cR, snap10(needed))
            updated = true
          }
        }
      }
      if (!updated) break
    }

    // 多轮防碰撞双向居中对齐（使父支路居中在子支路上方、汇合节点居中在并联支路中间）
    const allChainIds = [...chainMembers.keys()]
    for (let round = 0; round < 6; round++) {
      const order = round % 2 === 0 ? [...allChainIds].reverse() : allChainIds
      for (const cId of order) {
        const members = chainMembers.get(cId)!
        const peerCoords: number[] = []

        for (const m of members) {
          for (const nbId of [...(upNeighbors.get(m.itemId) ?? []), ...(downNeighbors.get(m.itemId) ?? [])]) {
            const nbChain = chainIdByItem.get(nbId)
            if (nbChain !== undefined && nbChain !== cId) {
              peerCoords.push(chainCoord.get(nbChain)!)
            }
          }
          for (const busId of itemBusNeighbors.get(m.itemId) ?? []) {
            const busPeers = (busConnectedItems.get(busId) ?? [])
              .map(id => chainIdByItem.get(id))
              .filter((oc): oc is number => oc !== undefined && oc !== cId)
            for (const oc of busPeers) {
              peerCoords.push(chainCoord.get(oc)!)
            }
          }
        }

        if (peerCoords.length === 0) continue
        const desired = snap10(peerCoords.reduce((a, b) => a + b, 0) / peerCoords.length)

        let lo = snap10(sectionStartCoord)
        let hi = Infinity
        for (const m of members) {
          const list = tierBuckets.get(m.tier)!
          const idx = list.indexOf(m)
          if (idx > 0) {
            const prevIt = list[idx - 1]
            const prevC = chainIdByItem.get(prevIt.itemId)!
            lo = Math.max(lo, (chainCoord.get(prevC) ?? lo) + minPairGap(prevIt, m))
          }
          if (idx >= 0 && idx < list.length - 1) {
            const nextIt = list[idx + 1]
            const nextC = chainIdByItem.get(nextIt.itemId)!
            hi = Math.min(hi, (chainCoord.get(nextC) ?? hi) - minPairGap(m, nextIt))
          }
        }

        if (lo <= hi) {
          const clamped = snap10(Math.max(lo, Math.min(hi, desired)))
          if (clamped >= lo && clamped <= hi) {
            chainCoord.set(cId, clamped)
          }
        }
      }
    }

    for (const [cId, members] of chainMembers.entries()) {
      const coord = chainCoord.get(cId) ?? sectionStartCoord
      for (const m of members) {
        itemCoord.set(m.itemId, coord)
      }
    }

    // 5) 计算本 Section 内每条母线的伸缩跨度，并避让同层非母线设备
    let sectionRightBound = sectionStartCoord
    for (const it of secItems) {
      const c = itemCoord.get(it.itemId) ?? sectionStartCoord
      sectionRightBound = Math.max(sectionRightBound, c + it.extentPos)
    }

    // 同层如果既有局部母线（如 DC_BUS）又有同层独立支路设备（如 ESS1），确保母线右端与右侧设备间距 >= 40px
    for (const bus of secBuses) {
      const busTier = tierById.get(bus.id) ?? 0
      const connected = (busConnectedItems.get(bus.id) ?? [])
        .map(id => itemCoord.get(id))
        .filter((v): v is number => v !== undefined)

      const labelW = estimateDslTextWidth(bus.label, BUS_FONT_SIZE)
      const minSpan = Math.max(MIN_BUS_SPAN_PX, snapUp10(labelW + 40))

      let spanStart: number
      let spanEnd: number
      if (connected.length > 0) {
        const minTap = Math.min(...connected)
        const maxTap = Math.max(...connected)
        spanStart = snap10(minTap - BUS_OVERHANG_PX)
        spanEnd = snap10(maxTap + BUS_OVERHANG_PX)
      } else {
        spanStart = snap10(sectionStartCoord)
        spanEnd = snap10(sectionStartCoord + minSpan)
      }

      if (spanEnd - spanStart < minSpan) {
        const center = snap10((spanStart + spanEnd) / 2)
        const half = snapUp10(minSpan / 2)
        spanStart = center - half
        spanEnd = center + half
      }

      // 检查同层（tier === busTier）右侧是否有非本母线设备与母线重叠，若有则整体右推该设备所在链
      const sameTierItems = tierBuckets.get(busTier) ?? []
      for (const stItem of sameTierItems) {
        const stCoord = itemCoord.get(stItem.itemId) ?? 0
        const stLeft = stCoord - stItem.extentNeg
        const stRight = stCoord + stItem.extentPos
        if (stCoord >= (spanStart + spanEnd) / 2 && stLeft < spanEnd + 40) {
          const shift = snapUp10(spanEnd + 40 - stLeft)
          const targetChain = chainIdByItem.get(stItem.itemId)!
          for (const [otherCid, members] of chainMembers.entries()) {
            if ((chainCoord.get(otherCid) ?? 0) >= (chainCoord.get(targetChain) ?? 0)) {
              const nextVal = (chainCoord.get(otherCid) ?? 0) + shift
              chainCoord.set(otherCid, nextVal)
              for (const m of members) itemCoord.set(m.itemId, nextVal)
            }
          }
        } else if (stCoord < (spanStart + spanEnd) / 2 && stRight > spanStart - 40) {
          const shift = snapUp10(stRight + 40 - spanStart)
          spanStart += shift
          spanEnd += shift
        }
      }

      busSpanMap.set(bus.id, {
        decl: bus,
        uuid: '',
        direction: dir,
        fixedCoord: 0,
        spanStart,
        spanEnd
      })
      sectionRightBound = Math.max(sectionRightBound, spanEnd)
    }

    for (const it of secItems) {
      const c = itemCoord.get(it.itemId) ?? sectionStartCoord
      sectionRightBound = Math.max(sectionRightBound, c + it.extentPos)
    }

    // 若右侧紧邻下一 Section，预留母联走廊（>= 160px）或常规分区间距
    const coupler = couplerAfterSection.get(sec)
    if (coupler) {
      const [cRotW, cRotH] = dimsByDeviceId.get(coupler.id)!
      const couplerSpan = dir === 'tb' ? cRotW : cRotH
      const couplerLabelW = estimateDslTextWidth(coupler.label, DEVICE_FONT_SIZE)
      const corridorSpan = Math.max(
        TIE_CORRIDOR_MIN_PX,
        snapUp10(Math.max(couplerSpan + 80, (dir === 'tb' ? couplerLabelW : DEVICE_FONT_SIZE * 2) + 56))
      )

      // 找到本 Section 与下一 Section 相连的母联对
      const tieDecl = ast.ties.find(t => t.couplerId === coupler.id)!
      const leftBusPlaced = busSpanMap.get(tieDecl.busAId)
      const leftAnchorEnd = leftBusPlaced ? Math.max(leftBusPlaced.spanEnd, snap10(sectionRightBound - 20)) : snap10(sectionRightBound)
      if (leftBusPlaced && leftAnchorEnd > leftBusPlaced.spanEnd) {
        leftBusPlaced.spanEnd = leftAnchorEnd
      }
      const couplerCenter = snap10(leftAnchorEnd + corridorSpan / 2)
      const nextBusStart = snap10(leftAnchorEnd + corridorSpan)

      couplerPlacementInfo.push({
        couplerDecl: coupler,
        leftBusId: tieDecl.busAId,
        rightBusId: tieDecl.busBId,
        couplerCoord: couplerCenter,
        tier: tierById.get(coupler.id) ?? 0
      })

      // 下一 Section 的设备列起点留出母线左悬挑裕度
      sectionStartCoord = snap10(nextBusStart + BUS_OVERHANG_PX)
    } else {
      sectionStartCoord = snapUp10(sectionRightBound + 100)
    }
  }

  // 对母联右端母线的左端起点对齐到母联走廊右边界（保证走廊宽度精确 >= 160px 对称）
  for (const info of couplerPlacementInfo) {
    const leftBus = busSpanMap.get(info.leftBusId)
    const rightBus = busSpanMap.get(info.rightBusId)
    if (leftBus && rightBus) {
      const halfCorridor = info.couplerCoord - leftBus.spanEnd
      const targetRightStart = snap10(info.couplerCoord + halfCorridor)
      if (rightBus.spanStart > targetRightStart) {
        rightBus.spanStart = targetRightStart
      }
    }
  }

  // 若整体最小副轴坐标偏负，统一平移至 >= 80px 正坐标区（严格 10px 步进）
  let globalMinCross = Infinity
  for (const it of items) {
    const c = itemCoord.get(it.itemId) ?? 0
    globalMinCross = Math.min(globalMinCross, c - it.extentNeg)
  }
  for (const b of busSpanMap.values()) {
    globalMinCross = Math.min(globalMinCross, b.spanStart)
  }
  if (Number.isFinite(globalMinCross) && globalMinCross < 60) {
    const shift = snapUp10(80 - globalMinCross)
    for (const [k, v] of itemCoord.entries()) itemCoord.set(k, v + shift)
    for (const b of busSpanMap.values()) {
      b.spanStart += shift
      b.spanEnd += shift
    }
    for (const info of couplerPlacementInfo) {
      info.couplerCoord += shift
    }
  }

  // 6) 统计相邻层走廊内的跨列折线数量，动态分配 10px 对齐的主轴层坐标（tierPrimaryCoord）
  const corridorCrossCount = new Array<number>(Math.max(1, maxTier)).fill(0)
  ast.edges.forEach((edge, eIdx) => {
    if (edge.isTieWire) return
    const uId = edge.from.nodeId
    const vId = edge.to.nodeId
    if (couplerIds.has(uId) || couplerIds.has(vId)) return
    const dummies = dummyIdsByEdgeIdx.get(eIdx) ?? []
    const seqIds = [
      busById.has(uId) ? `bus:${uId}` : `node:${uId}`,
      ...dummies,
      busById.has(vId) ? `bus:${vId}` : `node:${vId}`
    ]
    for (let k = 0; k < seqIds.length - 1; k++) {
      const aKey = seqIds[k]
      const bKey = seqIds[k + 1]
      const ta = aKey.startsWith('bus:')
        ? (tierById.get(aKey.slice(4)) ?? 0)
        : (itemById.get(aKey)?.tier ?? 0)
      const tb = bKey.startsWith('bus:')
        ? (tierById.get(bKey.slice(4)) ?? 0)
        : (itemById.get(bKey)?.tier ?? 0)
      const cIdx = Math.min(ta, tb)
      if (cIdx < 0 || cIdx >= corridorCrossCount.length) continue
      const ca = aKey.startsWith('bus:') ? null : (itemCoord.get(aKey) ?? 0)
      const cb = bKey.startsWith('bus:') ? null : (itemCoord.get(bKey) ?? 0)
      // 只要非直通同列（或图元端口可能错位），均预留一条独立走廊轨道名额
      if (ca === null || cb === null || Math.abs(ca - cb) > 1 || dir === 'lr') {
        corridorCrossCount[cIdx] += 1
      }
    }
  })

  // 计算每层主轴最大半尺寸（tb 模式看 rotH/2，lr 模式看 max(rotW/2, labelW/2)）
  const tierHalfPrimary = new Array<number>(maxTier + 1).fill(20)
  for (const dev of ast.devices) {
    const t = tierById.get(dev.id) ?? 0
    const [rotW, rotH] = dimsByDeviceId.get(dev.id)!
    if (dir === 'tb') {
      tierHalfPrimary[t] = Math.max(tierHalfPrimary[t], Math.ceil(rotH / 2))
    } else {
      const labelW = estimateDslTextWidth(dev.label, DEVICE_FONT_SIZE)
      tierHalfPrimary[t] = Math.max(tierHalfPrimary[t], Math.ceil(Math.max(rotW / 2, labelW / 2)))
    }
  }

  const tierPrimaryCoord = new Array<number>(maxTier + 1).fill(0)
  tierPrimaryCoord[0] = snap10(Math.max(100, tierHalfPrimary[0] + 60))
  const baseTierGap = dir === 'tb' ? DEFAULT_TIER_GAP_TB : DEFAULT_TIER_GAP_LR

  for (let t = 0; t < maxTier; t++) {
    const tracksReserve = Math.max(0, corridorCrossCount[t] - 1) * TRACK_SPACING_PX + 56
    const minNeeded = tierHalfPrimary[t] + tierHalfPrimary[t + 1] + Math.max(72, tracksReserve)
    const step = Math.max(baseTierGap, snapUp10(minNeeded))
    tierPrimaryCoord[t + 1] = snap10(tierPrimaryCoord[t] + step)
  }

  // 7) 实例化全部母线、设备图元与标签
  let uuidSeq = 1
  const nextOrderIndex = () => uuidSeq
  const nodeUuidById: Record<string, string> = {}
  const placedDevices = new Map<string, PlacedDevice>()
  const children: IObject[] = []

  // 7a) 母线与母线标签
  for (const bus of ast.buses) {
    const placed = busSpanMap.get(bus.id)!
    const busUuid = makeDeterministicUuid('dsl-bus', uuidSeq++, bus.id)
    const t = tierById.get(bus.id) ?? 0
    placed.uuid = busUuid
    placed.fixedCoord = tierPrimaryCoord[t]
    nodeUuidById[bus.id] = busUuid

    const spanLen = round3(placed.spanEnd - placed.spanStart)
    const linePos: [number, number] =
      dir === 'tb' ? [placed.spanStart, placed.fixedCoord] : [placed.fixedCoord, placed.spanStart]
    const linePoints: [number, number][] =
      dir === 'tb'
        ? [
            [0, 0],
            [spanLen, 0]
          ]
        : [
            [0, 0],
            [0, spanLen]
          ]

    children.push({
      tag: 'Line',
      uuid: busUuid,
      name: bus.label,
      index: 1,
      position: linePos,
      scale: [1, 1],
      rotate: 0,
      points: linePoints,
      style: {
        strokeStyle: BUS_COLOR,
        lineWidth: 7,
        lineCap: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        role: 'busbar'
      }
    })

    const displayBusText =
      bus.voltage && !bus.label.toLowerCase().includes(bus.voltage.toLowerCase())
        ? `${bus.label} (${bus.voltage})`
        : bus.label

    const lblUuid = makeDeterministicUuid('dsl-lbl', uuidSeq++, bus.id)
    if (dir === 'tb') {
      // 同层多段母线：首段左对齐，右侧段若紧邻母联则右对齐远离母联走廊
      const isRightSideOfTie = ast.ties.some(tie => tie.busBId === bus.id && tie.busAId !== bus.id)
      const lblX = isRightSideOfTie ? placed.spanEnd : placed.spanStart
      const lblAlign = isRightSideOfTie ? 'right' : 'left'
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${bus.label}标签`,
        index: 4,
        position: [lblX, snap10(placed.fixedCoord - 20)],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: displayBusText,
        style: {
          fontSize: BUS_FONT_SIZE,
          fontWeight: 700,
          fillStyle: BUS_LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: lblAlign,
          textBaseline: 'bottom'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    } else {
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${bus.label}标签`,
        index: 4,
        position: [placed.fixedCoord, snap10(placed.spanStart - 20)],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: displayBusText,
        style: {
          fontSize: BUS_FONT_SIZE,
          fontWeight: 700,
          fillStyle: BUS_LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'center',
          textBaseline: 'bottom'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    }
  }

  // 7b) 设备图元（普通分层设备 + 横向母联开关）与旁注标签
  const couplerCoordById = new Map<string, number>()
  for (const info of couplerPlacementInfo) {
    couplerCoordById.set(info.couplerDecl.id, info.couplerCoord)
  }

  for (const dev of ast.devices) {
    const devUuid = makeDeterministicUuid('dsl-dev', uuidSeq++, dev.id)
    nodeUuidById[dev.id] = devUuid
    const def = defByDeviceId.get(dev.id)!
    const turns = turnsByDeviceId.get(dev.id)!
    const isCoupler = couplerIds.has(dev.id)
    const t = tierById.get(dev.id) ?? 0
    const primary = tierPrimaryCoord[t]
    const cross = isCoupler
      ? (couplerCoordById.get(dev.id) ?? 300)
      : (itemCoord.get(itemByNodeId.get(dev.id)!.itemId) ?? 160)

    const cx = dir === 'tb' ? cross : primary
    const cy = dir === 'tb' ? primary : cross

    const placed = buildPlacedDevice(dev, devUuid, def, cx, cy, turns, isCoupler)
    placedDevices.set(dev.id, placed)

    const userData: Record<string, unknown> = {
      symbolId: def.id,
      portSize: [...def.baseSize],
      ellipseData: placed.ellipseData
    }
    if (dev.topologyRole) {
      userData.topologyRole = { ...dev.topologyRole }
    }

    children.push({
      tag: 'Img',
      uuid: devUuid,
      name: dev.label,
      index: 2,
      position: placed.position,
      offset: [0, 0],
      size: [...def.baseSize],
      scale: [1, 1],
      rotate: placed.rotateRad,
      src: def.svgSrc,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData
    })

    const lblUuid = makeDeterministicUuid('dsl-lbl', uuidSeq++, dev.id)
    if (isCoupler && dir === 'tb') {
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${dev.label}标签`,
        index: 4,
        position: [cx, snap10(Math.floor(placed.bounds.minY) - 18)],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: dev.label,
        style: {
          fontSize: DEVICE_FONT_SIZE,
          fontWeight: 600,
          fillStyle: LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'center',
          textBaseline: 'bottom'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    } else if (dir === 'tb') {
      const labelX = snapUp10(placed.bounds.maxX + 10)
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${dev.label}标签`,
        index: 4,
        position: [labelX, cy],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: dev.label,
        style: {
          fontSize: DEVICE_FONT_SIZE,
          fontWeight: 600,
          fillStyle: LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'left',
          textBaseline: 'middle'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    } else {
      const labelY = snapUp10(placed.bounds.maxY + 18)
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${dev.label}标签`,
        index: 4,
        position: [cx, labelY],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: dev.label,
        style: {
          fontSize: DEVICE_FONT_SIZE,
          fontWeight: 600,
          fillStyle: LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'center',
          textBaseline: 'middle'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    }
  }

  // 8) 智能端口分配：同侧多口图元（如汇流箱 CH1..CH4、配电箱 F1..F3）按对端坐标排序无交叉分配独立端口
  type EdgePortAssignment = {
    fromPortIdx?: number
    toPortIdx?: number
  }
  const edgePorts: EdgePortAssignment[] = ast.edges.map(() => ({}))

  const getNodeCenter = (nodeId: string): [number, number] => {
    const dev = placedDevices.get(nodeId)
    if (dev) return [dev.cx, dev.cy]
    const bus = busSpanMap.get(nodeId)
    if (bus) {
      const mid = (bus.spanStart + bus.spanEnd) / 2
      return dir === 'tb' ? [mid, bus.fixedCoord] : [bus.fixedCoord, mid]
    }
    return [0, 0]
  }

  const desiredExitDir = (
    selfId: string,
    peerId: string,
    isTieWire?: boolean
  ): PortDir => {
    const [sx, sy] = getNodeCenter(selfId)
    const [px, py] = getNodeCenter(peerId)
    if (isTieWire) {
      if (dir === 'tb') return px >= sx ? 'right' : 'left'
      return py >= sy ? 'down' : 'up'
    }
    if (dir === 'tb') {
      if (Math.abs(py - sy) > 1) return py > sy ? 'down' : 'up'
      return px >= sx ? 'right' : 'left'
    }
    if (Math.abs(px - sx) > 1) return px > sx ? 'right' : 'left'
    return py >= sy ? 'down' : 'up'
  }

  type PendingDeviceSideReq = {
    edgeIdx: number
    side: 'from' | 'to'
    peerCrossCoord: number
    peerPoint: [number, number]
    desiredDir: PortDir
    explicitDir?: PortDir
  }

  const requestsByDeviceDir = new Map<string, PendingDeviceSideReq[]>()

  ast.edges.forEach((edge, eIdx) => {
    const assignSide = (side: 'from' | 'to', ep: DslEndpointRef, peerEp: DslEndpointRef) => {
      const dev = placedDevices.get(ep.nodeId)
      if (!dev) return // 母线端在布线阶段按挂点计算 ratio

      if (ep.portNumber !== undefined) {
        const idx = Math.max(0, Math.min(dev.ports.length - 1, ep.portNumber - 1))
        if (side === 'from') edgePorts[eIdx].fromPortIdx = idx
        else edgePorts[eIdx].toPortIdx = idx
        return
      }

      const wantDir = ep.portDir ?? desiredExitDir(ep.nodeId, peerEp.nodeId, edge.isTieWire)
      const [px, py] = getNodeCenter(peerEp.nodeId)
      const peerCross = dir === 'tb' ? px : py
      const key = `${dev.decl.id}|${wantDir}`
      if (!requestsByDeviceDir.has(key)) requestsByDeviceDir.set(key, [])
      requestsByDeviceDir.get(key)!.push({
        edgeIdx: eIdx,
        side,
        peerCrossCoord: peerCross,
        peerPoint: [px, py],
        desiredDir: wantDir,
        explicitDir: ep.portDir
      })
    }

    assignSide('from', edge.from, edge.to)
    assignSide('to', edge.to, edge.from)
  })

  // 记录每个设备端口已使用次数，用于无同向端口时优先挑选空闲最近端口
  const usedCountByPort = new Map<string, number[]>()
  for (const dev of placedDevices.values()) {
    usedCountByPort.set(dev.decl.id, new Array<number>(dev.ports.length).fill(0))
  }
  ast.edges.forEach((_, eIdx) => {
    const f = edgePorts[eIdx].fromPortIdx
    if (f !== undefined) {
      const counts = usedCountByPort.get(ast.edges[eIdx].from.nodeId)
      if (counts) counts[f]++
    }
    const t = edgePorts[eIdx].toPortIdx
    if (t !== undefined) {
      const counts = usedCountByPort.get(ast.edges[eIdx].to.nodeId)
      if (counts) counts[t]++
    }
  })

  for (const [key, reqs] of requestsByDeviceDir.entries()) {
    const sep = key.lastIndexOf('|')
    const devId = key.slice(0, sep)
    const wantDir = key.slice(sep + 1) as PortDir
    const dev = placedDevices.get(devId)!
    const counts = usedCountByPort.get(devId)!

    // 按对端副轴坐标排序，使多分支出线左右/上下顺序一一对应不打结
    reqs.sort((a, b) => a.peerCrossCoord - b.peerCrossCoord || a.edgeIdx - b.edgeIdx)

    const matchingPorts = dev.ports
      .filter(p => p.worldDir === wantDir)
      .sort((a, b) => (dir === 'tb' ? a.worldX - b.worldX : a.worldY - b.worldY) || a.index - b.index)

    if (matchingPorts.length > 0) {
      reqs.forEach((req, idx) => {
        let chosen: PlacedPort
        if (matchingPorts.length === 1) {
          chosen = matchingPorts[0]
        } else if (reqs.length === 1) {
          // 单条连线接入多口侧（如 4 口汇流箱只接 1 串）：选最靠近对端坐标的端口
          chosen = matchingPorts.reduce((best, cand) => {
            const dCand = Math.abs((dir === 'tb' ? cand.worldX : cand.worldY) - req.peerCrossCoord)
            const dBest = Math.abs((dir === 'tb' ? best.worldX : best.worldY) - req.peerCrossCoord)
            return dCand < dBest ? cand : best
          })
        } else if (reqs.length <= matchingPorts.length) {
          const slot = Math.round((idx * (matchingPorts.length - 1)) / (reqs.length - 1))
          chosen = matchingPorts[slot]
        } else {
          chosen = matchingPorts[idx % matchingPorts.length]
        }

        counts[chosen.index]++
        if (req.side === 'from') edgePorts[req.edgeIdx].fromPortIdx = chosen.index
        else edgePorts[req.edgeIdx].toPortIdx = chosen.index
      })
    } else {
      // 图元在该方向无原生端口（例如 lr 模式下正立的压力变送器只有 up/down 端口）：选距离对端最近且少占用的端口
      for (const req of reqs) {
        let bestPort = dev.ports[0]
        let bestScore = Infinity
        for (const cand of dev.ports) {
          const dist = Math.hypot(cand.worldX - req.peerPoint[0], cand.worldY - req.peerPoint[1])
          const score = dist + counts[cand.index] * 60
          if (score < bestScore) {
            bestScore = score
            bestPort = cand
          }
        }
        counts[bestPort.index]++
        if (req.side === 'from') edgePorts[req.edgeIdx].fromPortIdx = bestPort.index
        else edgePorts[req.edgeIdx].toPortIdx = bestPort.index
      }
    }
  }

  // 9) 正交导线路由与母线比例接入点生成（16px 独立走廊轨道错位，0 共线重叠、0 断线）
  const corridorTrackUsed = new Array<number>(Math.max(1, maxTier + 1)).fill(0)
  const busTapUsedCoords = new Map<string, number[]>()
  for (const b of ast.buses) busTapUsedCoords.set(b.id, [])

  const allocateCorridorTrack = (tierLo: number): number => {
    const safeTier = Math.max(0, Math.min(maxTier - 1, tierLo))
    const idx = corridorTrackUsed[safeTier]++
    const pA = tierPrimaryCoord[safeTier] + tierHalfPrimary[safeTier]
    const pB = tierPrimaryCoord[safeTier + 1] - tierHalfPrimary[safeTier + 1]
    const center = Math.round((pA + pB) / 2)
    // 交替向中心两侧按 16px 展开：0, +16, -16, +32, -32...
    const signedStep = idx === 0 ? 0 : (idx % 2 === 1 ? Math.ceil(idx / 2) : -Math.ceil(idx / 2))
    return center + signedStep * TRACK_SPACING_PX
  }

  const allocateBusTap = (
    bus: PlacedBus,
    preferredCross: number,
    isTieEnd?: 'min' | 'max'
  ): { point: [number, number]; conn: WireConnection } => {
    let tapCross: number
    if (isTieEnd === 'min') {
      tapCross = bus.spanStart
    } else if (isTieEnd === 'max') {
      tapCross = bus.spanEnd
    } else {
      const margin = Math.min(24, Math.max(8, (bus.spanEnd - bus.spanStart) * 0.08))
      tapCross = Math.max(bus.spanStart + margin, Math.min(bus.spanEnd - margin, preferredCross))
      const used = busTapUsedCoords.get(bus.decl.id)!
      // 若已有另一条导线在极近位置挂接同一母线，错开 16px 防止任何平行引线重合
      let shiftTry = 0
      while (used.some(u => Math.abs(u - tapCross) < 12) && shiftTry < 12) {
        shiftTry++
        const delta = (shiftTry % 2 === 1 ? 1 : -1) * Math.ceil(shiftTry / 2) * TRACK_SPACING_PX
        const cand = Math.max(bus.spanStart + margin, Math.min(bus.spanEnd - margin, preferredCross + delta))
        if (!used.some(u => Math.abs(u - cand) < 12)) {
          tapCross = cand
          break
        }
      }
      used.push(tapCross)
    }

    const totalSpan = Math.max(1, bus.spanEnd - bus.spanStart)
    const ratio = round6(Math.max(0, Math.min(1, (tapCross - bus.spanStart) / totalSpan)))
    const exactCross = round3(bus.spanStart + ratio * totalSpan)
    const point: [number, number] =
      dir === 'tb' ? [exactCross, bus.fixedCoord] : [bus.fixedCoord, exactCross]
    return {
      point,
      conn: {
        targetId: bus.uuid,
        segmentIndex: 0,
        ratio
      }
    }
  }

  let sideBypassCounter = 0
  const startBackwardsCountByDev = new Map<string, number>()

  const routeSingleSegmentOrtho = (
    p1: [number, number],
    dir1: PortDir | undefined,
    dev1: PlacedDevice | undefined,
    p2: [number, number],
    dir2: PortDir | undefined,
    dev2: PlacedDevice | undefined,
    corridorTier: number,
    isTieWire?: boolean
  ): [number, number][] => {
    // 母联直线或严格同轴面对面端口 -> 2 顶点笔直正交线段
    if (isTieWire) {
      if (Math.abs(p1[1] - p2[1]) < 1e-3 || Math.abs(p1[0] - p2[0]) < 1e-3) {
        return [p1, p2]
      }
    }

    if (dir === 'tb') {
      const goingDown = p2[1] >= p1[1]
      const startBackwards =
        (goingDown && dir1 === 'up') || (!goingDown && dir1 === 'down')
      const endBackwards =
        (goingDown && dir2 === 'down') || (!goingDown && dir2 === 'up')
      const startSideways = dir1 === 'left' || dir1 === 'right'
      const endSideways = dir2 === 'left' || dir2 === 'right'

      // 同列面对面笔直正交 2 顶点直连
      if (
        !startBackwards &&
        !endBackwards &&
        !startSideways &&
        !endSideways &&
        Math.abs(p1[0] - p2[0]) < 1e-3
      ) {
        return [p1, p2]
      }

      const pts: [number, number][] = [p1]
      let curX = p1[0]
      let curY = p1[1]

      if (startBackwards && dev1) {
        const portShared = (usedCountByPort.get(dev1.decl.id)?.[0] ?? 0) > 1 && dev1.ports.length === 1
        const backSeq = startBackwardsCountByDev.get(dev1.decl.id) ?? 0
        startBackwardsCountByDev.set(dev1.decl.id, backSeq + 1)

        if (portShared && backSeq === 0) {
          // 单口串联首条向下出线：直接水平向左出端口，避免与上方竖直进线共线重叠
          const bypassX = round3(dev1.bounds.minX - 16 - (sideBypassCounter++ % 3) * 12)
          pts.push([bypassX, curY])
          curX = bypassX
        } else if (portShared && backSeq === 1) {
          // 单口分叉第二条向下出线：水平向右越过右侧文字标签外缘再下行，实现上/左/右三向零重叠分流
          const rightExtent = itemByNodeId.get(dev1.decl.id)?.extentPos ?? dev1.rotW / 2 + 120
          const bypassX = round3(dev1.cx + rightExtent + 12)
          pts.push([bypassX, curY])
          curX = bypassX
        } else {
          // 单口朝反方向（如顶部 1 口朝上的电源/发电机向下出线）：向端口方向探出 16px 后从左侧绕过本体（避开右侧文字标签）
          const outY = round3(curY + (dir1 === 'up' ? -16 : 16) - backSeq * 12)
          const bypassX = round3(dev1.bounds.minX - 16 - (sideBypassCounter++ % 3) * 12)
          pts.push([curX, outY], [bypassX, outY])
          curX = bypassX
          curY = outY
        }
      } else if (startSideways) {
        const outX = round3(curX + (dir1 === 'left' ? -20 : 20))
        pts.push([outX, curY])
        curX = outX
      }

      let endEntryX = p2[0]
      let endEntryY = p2[1]
      const tailPts: [number, number][] = []

      if (endBackwards && dev2) {
        const outY = round3(p2[1] + (dir2 === 'up' ? -16 : 16))
        const bypassX = round3(dev2.bounds.minX - 16 - (sideBypassCounter++ % 3) * 12)
        endEntryX = bypassX
        endEntryY = outY
        tailPts.push([bypassX, outY], [p2[0], outY], p2)
      } else if (endSideways) {
        const outX = round3(p2[0] + (dir2 === 'left' ? -20 : 20))
        endEntryX = outX
        endEntryY = p2[1]
        tailPts.push([outX, p2[1]], p2)
      } else {
        tailPts.push(p2)
      }

      if (Math.abs(curX - endEntryX) < 1e-3) {
        pts.push(...tailPts)
      } else {
        const trackY = allocateCorridorTrack(corridorTier)
        pts.push([curX, trackY], [endEntryX, trackY], [endEntryX, endEntryY], ...tailPts)
      }

      return simplifyOrthogonalPoints(pts)
    }

    // dir === 'lr' 横向工艺模式
    const goingRight = p2[0] >= p1[0]
    const startBackwards =
      (goingRight && dir1 === 'left') || (!goingRight && dir1 === 'right')
    const endBackwards =
      (goingRight && dir2 === 'right') || (!goingRight && dir2 === 'left')
    const startVertical = dir1 === 'up' || dir1 === 'down'
    const endVertical = dir2 === 'up' || dir2 === 'down'

    if (
      !startBackwards &&
      !endBackwards &&
      !startVertical &&
      !endVertical &&
      Math.abs(p1[1] - p2[1]) < 1e-3
    ) {
      return [p1, p2]
    }

    const pts: [number, number][] = [p1]
    let curX = p1[0]
    let curY = p1[1]

    if (startBackwards && dev1) {
      const outX = round3(curX + (dir1 === 'left' ? -16 : 16))
      // 避开设备下方标签，从上方绕过
      const bypassY = round3(dev1.bounds.minY - 16 - (sideBypassCounter++ % 3) * 12)
      pts.push([outX, curY], [outX, bypassY])
      curX = outX
      curY = bypassY
    } else if (startVertical) {
      const outY = round3(curY + (dir1 === 'up' ? -18 : 18))
      pts.push([curX, outY])
      curY = outY
    }

    let endEntryX = p2[0]
    let endEntryY = p2[1]
    const tailPts: [number, number][] = []

    if (endBackwards && dev2) {
      const outX = round3(p2[0] + (dir2 === 'left' ? -16 : 16))
      const bypassY = round3(dev2.bounds.minY - 16 - (sideBypassCounter++ % 3) * 12)
      endEntryX = outX
      endEntryY = bypassY
      tailPts.push([outX, bypassY], [outX, p2[1]], p2)
    } else if (endVertical) {
      const outY = round3(p2[1] + (dir2 === 'up' ? -18 : 18))
      endEntryX = p2[0]
      endEntryY = outY
      tailPts.push([p2[0], outY], p2)
    } else {
      tailPts.push(p2)
    }

    if (Math.abs(curY - endEntryY) < 1e-3) {
      pts.push(...tailPts)
    } else {
      const trackX = allocateCorridorTrack(corridorTier)
      pts.push([trackX, curY], [trackX, endEntryY], [endEntryX, endEntryY], ...tailPts)
    }

    return simplifyOrthogonalPoints(pts)
  }

  // 逐边生成标准 Wire Line 对象（完整绑定 connections.{start, end}）
  ast.edges.forEach((edge, eIdx) => {
    const uId = edge.from.nodeId
    const vId = edge.to.nodeId
    const uDev = placedDevices.get(uId)
    const vDev = placedDevices.get(vId)
    const uBus = busSpanMap.get(uId)
    const vBus = busSpanMap.get(vId)

    let startPt: [number, number]
    let startDir: PortDir | undefined
    let startConn: WireConnection

    let endPt: [number, number]
    let endDir: PortDir | undefined
    let endConn: WireConnection

    // 先解析设备侧精确端口坐标，使母线侧可直接按对端端口 X/Y 垂直正交直连！
    const uPort = uDev ? uDev.ports[edgePorts[eIdx].fromPortIdx ?? 0] : undefined
    const vPort = vDev ? vDev.ports[edgePorts[eIdx].toPortIdx ?? 0] : undefined

    if (uDev && uPort) {
      startPt = [uPort.worldX, uPort.worldY]
      startDir = uPort.worldDir
      startConn = { targetId: uDev.uuid, portIndex: uPort.index }
    } else if (uBus) {
      let tieEnd: 'min' | 'max' | undefined
      if (edge.isTieWire && vDev) {
        const busMid = (uBus.spanStart + uBus.spanEnd) / 2
        const couplerCross = dir === 'tb' ? vDev.cx : vDev.cy
        tieEnd = couplerCross >= busMid ? 'max' : 'min'
      }
      const preferred = vPort
        ? (dir === 'tb' ? vPort.worldX : vPort.worldY)
        : vBus
          ? (vBus.spanStart + vBus.spanEnd) / 2
          : (uBus.spanStart + uBus.spanEnd) / 2
      const tap = allocateBusTap(uBus, preferred, tieEnd)
      startPt = tap.point
      startConn = tap.conn
    } else {
      return
    }

    if (vDev && vPort) {
      endPt = [vPort.worldX, vPort.worldY]
      endDir = vPort.worldDir
      endConn = { targetId: vDev.uuid, portIndex: vPort.index }
    } else if (vBus) {
      let tieEnd: 'min' | 'max' | undefined
      if (edge.isTieWire && uDev) {
        const busMid = (vBus.spanStart + vBus.spanEnd) / 2
        const couplerCross = dir === 'tb' ? uDev.cx : uDev.cy
        tieEnd = couplerCross <= busMid ? 'min' : 'max'
      }
      const preferred = uPort
        ? (dir === 'tb' ? uPort.worldX : uPort.worldY)
        : (dir === 'tb' ? startPt[0] : startPt[1])
      const tap = allocateBusTap(vBus, preferred, tieEnd)
      endPt = tap.point
      endConn = tap.conn
    } else {
      return
    }

    const dummies = dummyIdsByEdgeIdx.get(eIdx) ?? []
    const tFrom = tierById.get(uId) ?? 0
    const tTo = tierById.get(vId) ?? 0

    let worldPoints: [number, number][]
    if (dummies.length === 0) {
      const corridorTier = Math.min(tFrom, tTo)
      worldPoints = routeSingleSegmentOrtho(
        startPt,
        startDir,
        uDev,
        endPt,
        endDir,
        vDev,
        corridorTier,
        edge.isTieWire
      )
    } else {
      // 跨多层长连线：沿虚拟过道点逐层穿过独立走廊轨道
      const waypoints: Array<{ pt: [number, number]; tier: number }> = []
      for (const dId of dummies) {
        const dItem = itemById.get(dId)!
        const cross = itemCoord.get(dId)!
        const prim = tierPrimaryCoord[dItem.tier]
        waypoints.push({
          pt: dir === 'tb' ? [cross, prim] : [prim, cross],
          tier: dItem.tier
        })
      }

      const forwardDir: PortDir =
        dir === 'tb'
          ? (tTo >= tFrom ? 'down' : 'up')
          : (tTo >= tFrom ? 'right' : 'left')
      const backwardDir: PortDir =
        dir === 'tb'
          ? (tTo >= tFrom ? 'up' : 'down')
          : (tTo >= tFrom ? 'left' : 'right')

      const combined: [number, number][] = []
      // 首段：起点 -> 第一个过道点
      const seg0 = routeSingleSegmentOrtho(
        startPt,
        startDir,
        uDev,
        waypoints[0].pt,
        backwardDir,
        undefined,
        Math.min(tFrom, waypoints[0].tier),
        false
      )
      combined.push(...seg0)

      for (let w = 0; w < waypoints.length - 1; w++) {
        const segMid = routeSingleSegmentOrtho(
          waypoints[w].pt,
          forwardDir,
          undefined,
          waypoints[w + 1].pt,
          backwardDir,
          undefined,
          Math.min(waypoints[w].tier, waypoints[w + 1].tier),
          false
        )
        combined.push(...segMid.slice(1))
      }

      const lastWp = waypoints[waypoints.length - 1]
      const segLast = routeSingleSegmentOrtho(
        lastWp.pt,
        forwardDir,
        undefined,
        endPt,
        endDir,
        vDev,
        Math.min(lastWp.tier, tTo),
        false
      )
      combined.push(...segLast.slice(1))
      worldPoints = simplifyOrthogonalPoints(combined)
    }

    if (worldPoints.length < 2) {
      worldPoints = [startPt, endPt]
    }

    const [originX, originY] = worldPoints[0]
    const localPoints: [number, number][] = worldPoints.map(([wx, wy]) => [
      round3(wx - originX),
      round3(wy - originY)
    ])

    const wireUuid = makeDeterministicUuid('dsl-wire', nextOrderIndex(), `${uId}-${vId}`)
    uuidSeq++

    children.push({
      tag: 'Line',
      uuid: wireUuid,
      name: `导线 · ${uId} → ${vId}`,
      index: 0,
      position: [originX, originY],
      scale: [1, 1],
      rotate: 0,
      points: localPoints,
      style: {
        strokeStyle: WIRE_COLOR,
        lineWidth: 3,
        lineCap: 'round',
        lineJoin: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        role: 'wire',
        connections: {
          start: startConn,
          end: endConn
        }
      }
    })
  })

  // 10) 离屏沙箱预检出口：产出必须 100% 通过 normalizeDocument()
  const baseProject = project ? JSON.parse(JSON.stringify(project)) : emptyProject(ast.pageName)
  const rawDrawing: Drawing = {
    schemaVersion: SCHEMA_VERSION,
    project: baseProject,
    children
  }
  const normalized = normalizeDocument(rawDrawing)

  return {
    ok: true,
    drawing: normalized,
    children: normalized.children,
    pageName: ast.pageName,
    direction: ast.direction,
    ast,
    nodeUuidById,
    issues: []
  }
}

/**
 * 编译声明式文本 DSL 为经过 normalizeDocument() 沙箱预检的标准 Drawing（永不抛未捕获异常）。
 */
export function compileDslToDrawing(
  source: string,
  project?: Project,
  options?: CompileDslOptions
): CompileDslResult {
  const parsed = parseDsl(source, options)
  if (!parsed.ok) {
    return {
      ok: false,
      issues: parsed.issues
    }
  }

  try {
    return layoutDslAst(parsed.ast, project, options)
  } catch (error) {
    if (error instanceof ImportDiagnosticError && error.issues.length > 0) {
      return {
        ok: false,
        issues: error.issues.map(issue => ({
          line: 1,
          code: 'SYNTAX_ERROR',
          message: issue.message
        }))
      }
    }
    return {
      ok: false,
      issues: [
        {
          line: 1,
          code: 'SYNTAX_ERROR',
          message: error instanceof Error ? error.message : 'DSL 编译生成图纸校验失败'
        }
      ]
    }
  }
}
