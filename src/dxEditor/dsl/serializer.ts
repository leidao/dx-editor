import { Matrix3, Vector2, type IObject } from '@/dxCanvas'
import { getBuiltinSymbolById } from '@/dxEditor/customSymbol/builtinSymbols'
import {
  extractProjectCustomSymbols,
  type CustomSymbolDef
} from '@/dxEditor/customSymbol/schema'
import { DisjointSet } from '@/dxEditor/topologyCore'
import {
  MAX_PAGE_NAME_LENGTH,
  type Drawing,
  type Project,
  type TopologyRoleConfig,
  type TopologyRoleKind
} from '@/monitor/model'
import { inferTopologyRole } from '@/monitor/topologyEnergize'
import { sanitizeDslLabel, type DslDirection } from './parser'

export type SerializeDslOptions = {
  pageName?: string
  customSymbols?: readonly CustomSymbolDef[]
}

export type SerializeDslResult = {
  dsl: string
  nodeCount: number
  edgeCount: number
  skippedDecorativeCount: number
  skippedTypes: string[]
}

const FORBIDDEN_IDS = new Set<string>([
  '__proto__',
  'prototype',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString'
])

const DSL_RAW_UUID_RE = /^dsl-(?:dev|bus)-\d+-([A-Za-z0-9_-]{1,64})$/
const DSL_LBL_UUID_RE = /^dsl-(?:bus-)?lbl-(?:\d+-)?([A-Za-z0-9_-]*)$/
const VOLTAGE_TOKEN_RE = /(\d+(?:\.\d+)?\s*(?:kV|V|MV))\b/i

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function isValidSerializedNodeId(id: string): boolean {
  if (!id || id.length > 64 || FORBIDDEN_IDS.has(id)) return false
  if (id.startsWith('-') || id.startsWith('#') || id.includes('--') || id.includes('->')) {
    return false
  }
  for (let i = 0; i < id.length; i++) {
    const code = id.charCodeAt(i)
    const ch = id[i]
    const asciiOk =
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      ch === '_' ||
      ch === '-' ||
      ch === '#'
    const cjkOk = code >= 0x4e00 && code <= 0x9fff
    if (!asciiOk && !cjkOk) return false
  }
  return true
}

function localMatrixOf(node: IObject): Matrix3 {
  const [px, py] =
    Array.isArray(node.position) && node.position.length >= 2
      ? [Number(node.position[0]) || 0, Number(node.position[1]) || 0]
      : [0, 0]
  const [sx, sy] =
    Array.isArray(node.scale) && node.scale.length >= 2
      ? [Number(node.scale[0]) || 1, Number(node.scale[1]) || 1]
      : [1, 1]
  const rot = typeof node.rotate === 'number' && Number.isFinite(node.rotate) ? node.rotate : 0
  return new Matrix3().scale(sx, sy).rotate(rot).translate(px, py)
}

function getLineRole(node: IObject): 'wire' | 'busbar' | 'drawing' {
  const role = isPlainObject(node.userData) ? node.userData.role : undefined
  if (role === 'drawing' || role === 'busbar' || role === 'wire') return role
  return node.name === '母线' ? 'busbar' : 'wire'
}

type WorldAabb = {
  minX: number
  minY: number
  maxX: number
  maxY: number
  cx: number
  cy: number
}

type FlattenedBus = {
  node: IObject
  uuid: string
  rawName: string
  worldPoints: [number, number][]
  aabb: WorldAabb
  dslId: string
  label: string
  voltage?: string
}

type FlattenedDevice = {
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

type FlattenedJunction = {
  node: IObject
  uuid: string
  aabb: WorldAabb
}

type FlattenedWire = {
  node: IObject
  uuid: string
  worldPoints: [number, number][]
}

type FlattenedTextCandidate = {
  node: IObject
  uuid: string
  text: string
  wx: number
  wy: number
  hasBindingsOrWidget: boolean
  entityId: string
}

type SkippedItem = {
  category: string
}

function computePointsAabb(pts: readonly [number, number][]): WorldAabb {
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

function computeImgWorldAabb(node: IObject, worldMat: Matrix3): WorldAabb {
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
  const tmp = new Vector2()
  const worldPts: [number, number][] = corners.map(([lx, ly]) => {
    tmp.set(lx, ly).applyMatrix3(worldMat)
    return [tmp.x, tmp.y]
  })
  return computePointsAabb(worldPts)
}

function distancePointToAabb(px: number, py: number, box: WorldAabb): number {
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

function escapeDslQuoted(text: string): string {
  return text.replace(/\\/g, '').replace(/"/g, "'")
}

function formatSymbolTypeToken(rawTypeName: string, forceQuoteIfSpaces = true): string {
  const cleaned = sanitizeDslLabel(rawTypeName, 64) || '负荷'
  if (forceQuoteIfSpaces && needsQuotedSymbolToken(cleaned)) {
    return `"${escapeDslQuoted(cleaned)}"`
  }
  return cleaned
}

function inferFallbackBuiltinSymbolId(node: IObject): string {
  const ud = isPlainObject(node.userData) ? node.userData : {}
  const widget = typeof ud.widget === 'string' ? ud.widget.trim().toLowerCase() : ''
  const name = typeof node.name === 'string' ? node.name.trim() : ''
  const upper = name.toUpperCase()

  if (widget === 'breaker' || widget === 'tie') return '断路器'
  if (widget === 'incoming') return '电源'
  if (widget === 'outgoing') return '负荷'
  if (widget === 'transformer') return '两卷变'

  if (name.includes('接地刀闸') || name.includes('接地开关') || name === '地刀') return '接地刀闸'
  if (name.includes('隔离开关') || name.includes('刀闸')) return '刀闸'
  if (name.includes('双电源')) return '双电源切换开关'
  if (name.includes('负荷开关')) return '负荷开关'
  if (name.includes('手车')) return '手车开关'
  if (name.includes('接触器')) return '接触器'
  if (name.includes('并网柜')) return '并网柜'
  if (
    name.includes('断路器') ||
    name.includes('母联') ||
    name.includes('分段') ||
    name.includes('开关')
  ) {
    return '断路器'
  }
  if (name.includes('三卷变') || name.includes('三绕组')) return '三卷变'
  if (name.includes('站用变')) return '站用变'
  if (name.includes('箱变')) return '升压箱变'
  if (name.includes('接地变')) return '接地变'
  if (name.includes('隔离变')) return '隔离变压器'
  if (name.includes('主变') || name.includes('变压器') || name.includes('两卷变')) return '两卷变'
  if (name.includes('零序')) return '零序电流互感器'
  if (name.includes('电流互感器') || /\b(?:CT|TA)\d*\b/.test(upper)) return '电流互感器'
  if (name.includes('电压互感器') || /\b(?:PT|VT|TV)\d*\b/.test(upper)) return '电压互感器'
  if (name.includes('避雷器')) return '避雷器'
  if (name.includes('熔断器')) return '熔断器'
  if (name.includes('电容器') || name.includes('电容')) return '电容器'
  if (name.includes('电抗器') || name.includes('电抗')) return '电抗器'
  if (name.includes('消弧')) return '消弧线圈'
  if (name.includes('光伏')) return '光伏阵列'
  if (name.includes('逆变')) return '并网逆变器'
  if (name.includes('风电') || name.includes('风机')) return '风电机组'
  if (name.includes('变流') || upper.includes('PCS')) return '储能变流器'
  if (name.includes('储能') || name.includes('电池')) return '储能电池簇'
  if (name.includes('汇流')) return '汇流箱'
  if (name.includes('充电桩')) return '充电桩'
  if (name.includes('柴发')) return '柴发机组'
  if (name.includes('发电机')) return '发电机'
  if (name.includes('电动机') || name.includes('电机')) return '电动机'
  if (name.includes('止回阀') || name.includes('单向阀')) return '止回阀'
  if (name.includes('执行器')) return '阀门执行器'
  if (name.includes('阀')) return '调节阀'
  if (name.includes('离心风机')) return '离心风机'
  if (name.includes('压缩机')) return '压缩机'
  if (name.includes('泵')) return '离心泵'
  if (name.includes('换热')) return '换热器'
  if (name.includes('水箱') || name.includes('储罐')) return '储罐水箱'
  if (name.includes('流量')) return '流量计'
  if (name.includes('压力') || name.includes('变送')) return '压力变送器'
  if (upper.includes('PLC')) return 'PLC 控制器'
  if (name.includes('变频')) return '变频器'
  if (name.includes('温度')) return '温度传感器'
  if (name.includes('液位')) return '液位传感器'
  if (name.includes('报警')) return '声光报警器'
  if (name.includes('继电器')) return '继电器'
  if (name.includes('电表')) return '多功能电表'
  if (name.includes('配电箱')) return '配电箱'
  if (name.includes('电缆终端')) return '电缆终端'
  if (name.includes('电缆分支')) return '电缆分支箱'
  if (name.includes('出线')) return '出线箭头'
  if (name === '接地' || name.endsWith('接地')) return '接地'
  if (name.includes('电源') || name.includes('电网') || name.includes('进线')) return '电源'
  return '负荷'
}

function classifyDecorativeCategory(node: IObject): string {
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

function readExplicitTopologyRole(node: IObject): TopologyRoleConfig | null {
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

function formatRoleBracket(role: TopologyRoleKind, symbolToken: string, rawName: string): string {
  if (role === 'source') return '[角色=电源]'
  if (role === 'switch') return '[角色=开关]'
  if (role === 'isolate') {
    if (symbolToken.includes('接地') || rawName.includes('接地')) return '[角色=接地]'
    return '[角色=隔离]'
  }
  return '[角色=负荷]'
}

function compareDeterministicOrder(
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

type TerminalRef =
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

function formatTerminalEndpoint(term: TerminalRef): string {
  if (term.kind === 'bus') return term.dslId
  if (term.portCount >= 3 && term.portIndex >= 0 && term.portIndex < term.portCount) {
    return `${term.dslId}:${term.portIndex + 1}`
  }
  return term.dslId
}

function orientPairByFlow(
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

/**
 * 纯函数反导出：将画布图元树（含嵌套 Group、连接点 Junction、母联、自定义图元与装饰层）还原为规范中文 DSL。
 * 零 DOM 依赖、零画布修改、多次调用字节级 100% 确定性一致。
 */
export function serializeDrawingToDsl(
  childrenInput: readonly IObject[],
  project?: Project,
  options?: SerializeDslOptions
): SerializeDslResult {
  const rawChildren: readonly IObject[] = Array.isArray(childrenInput)
    ? childrenInput
    : isPlainObject(childrenInput) && Array.isArray((childrenInput as unknown as Drawing).children)
      ? (childrenInput as unknown as Drawing).children
      : []

  // 合并显式传入的 customSymbols 与当前画布内嵌的自包含自定义图元定义（区分已知库名称 vs 仅从实例提取的 ID）
  const explicitCustomIds = new Set<string>()
  const customById = new Map<string, CustomSymbolDef>()
  if (Array.isArray(options?.customSymbols)) {
    for (const sym of options.customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customById.set(sym.id, sym)
        explicitCustomIds.add(sym.id)
      }
    }
  }
  for (const extracted of extractProjectCustomSymbols(rawChildren)) {
    if (!customById.has(extracted.id)) {
      customById.set(extracted.id, extracted)
    }
  }

  const pointsById = project?.points?.length
    ? new Map(project.points.map(pt => [pt.id, pt]))
    : undefined
  const entitiesById = project?.entities?.length
    ? new Map(project.entities.map(ent => [ent.id, ent]))
    : undefined

  // 预先统计全部连接目标 UUID，用于区分零端口且未接线的装饰贴图与真实导电节点
  const referencedTargetUuids = new Set<string>()
  const preScanConnections = (items: readonly IObject[]) => {
    for (const item of items) {
      if (!item || typeof item !== 'object' || item.visible === false) continue
      if (item.tag === 'Line' && getLineRole(item) === 'wire') {
        const conns = isPlainObject(item.userData) && isPlainObject(item.userData.connections)
          ? item.userData.connections
          : undefined
        if (conns) {
          for (const side of ['start', 'end'] as const) {
            const link = conns[side]
            if (isPlainObject(link) && typeof link.targetId === 'string' && link.targetId) {
              referencedTargetUuids.add(link.targetId)
            }
          }
        }
      }
      if (Array.isArray(item.children) && item.children.length > 0) {
        preScanConnections(item.children)
      }
    }
  }
  preScanConnections(rawChildren)

  const buses: FlattenedBus[] = []
  const devices: FlattenedDevice[] = []
  const junctions: FlattenedJunction[] = []
  const wires: FlattenedWire[] = []
  const textCandidates: FlattenedTextCandidate[] = []
  const skippedItems: SkippedItem[] = []

  const tmpVec = new Vector2()

  const walk = (items: readonly IObject[], parentMatrix: Matrix3, depth: number) => {
    if (depth > 24) return
    for (const node of items) {
      if (!node || typeof node !== 'object') continue
      if (node.visible === false) continue
      if (depth === 0 && node.enableCamera === false) continue

      const worldMat = new Matrix3().multiplyMatrices(parentMatrix, localMatrixOf(node))
      const uuid = typeof node.uuid === 'string' ? node.uuid : ''
      const ud = isPlainObject(node.userData) ? node.userData : {}

      if (node.tag === 'Group') {
        if (Array.isArray(node.children) && node.children.length > 0) {
          walk(node.children, worldMat, depth + 1)
        }
        continue
      }

      if (node.tag === 'Box') {
        // 按钮标签盒：若非组态容器则按文本/标注候选处理
        const firstChild = Array.isArray(node.children) ? node.children[0] : undefined
        if (
          Array.isArray(node.children) &&
          node.children.length === 1 &&
          firstChild &&
          firstChild.tag === 'Text'
        ) {
          const hasBindingsOrWidget =
            Boolean(ud.widget) ||
            (Array.isArray(ud.bindings) && ud.bindings.length > 0) ||
            (isPlainObject(firstChild.userData) &&
              (Boolean(firstChild.userData.widget) ||
                (Array.isArray(firstChild.userData.bindings) &&
                  firstChild.userData.bindings.length > 0)))
          const off = Array.isArray(firstChild.offset) ? firstChild.offset : [0, 0]
          const pos = Array.isArray(firstChild.position) ? firstChild.position : [0, 0]
          tmpVec.set((Number(pos[0]) || 0) + (Number(off[0]) || 0), (Number(pos[1]) || 0) + (Number(off[1]) || 0)).applyMatrix3(worldMat)
          textCandidates.push({
            node,
            uuid,
            text: typeof firstChild.text === 'string' ? firstChild.text : '',
            wx: tmpVec.x,
            wy: tmpVec.y,
            hasBindingsOrWidget,
            entityId: typeof ud.entityId === 'string' ? ud.entityId : ''
          })
        } else if (Array.isArray(node.children) && node.children.length > 0) {
          walk(node.children, worldMat, depth + 1)
        } else {
          skippedItems.push({ category: classifyDecorativeCategory(node) })
        }
        continue
      }

      if (node.tag === 'Line') {
        const role = getLineRole(node)
        if (role === 'drawing') {
          skippedItems.push({ category: classifyDecorativeCategory(node) })
          continue
        }
        const rawPts = Array.isArray(node.points) ? node.points : []
        const worldPoints: [number, number][] = []
        for (const pt of rawPts) {
          if (!Array.isArray(pt) || pt.length < 2) continue
          tmpVec.set(Number(pt[0]) || 0, Number(pt[1]) || 0).applyMatrix3(worldMat)
          worldPoints.push([tmpVec.x, tmpVec.y])
        }
        if (role === 'busbar') {
          if (!uuid || worldPoints.length < 2) continue
          const rawName = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : '母线'
          let voltage: string | undefined
          const entId = typeof ud.entityId === 'string' ? ud.entityId : ''
          const ent = entId ? entitiesById?.get(entId) : undefined
          if (ent?.voltage && ent.voltage !== '—') {
            voltage = sanitizeDslLabel(ent.voltage.replace(/\s+/g, ''), 24) || undefined
          }
          if (!voltage) {
            const vm = VOLTAGE_TOKEN_RE.exec(rawName)
            if (vm) {
              voltage = sanitizeDslLabel(vm[1].replace(/\s+/g, ''), 24) || undefined
            }
          }
          buses.push({
            node,
            uuid,
            rawName,
            worldPoints,
            aabb: computePointsAabb(worldPoints),
            dslId: '',
            label: sanitizeDslLabel(rawName) || '母线',
            voltage
          })
        } else {
          if (!uuid) continue
          wires.push({ node, uuid, worldPoints })
        }
        continue
      }

      if (node.tag === 'Img') {
        if (!uuid) continue
        const aabb = computeImgWorldAabb(node, worldMat)
        if (ud.junction === true) {
          junctions.push({ node, uuid, aabb })
          continue
        }

        const rawSymId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
        const rawPorts = Array.isArray(ud.ellipseData) ? ud.ellipseData : []
        const src = typeof node.src === 'string' ? node.src : typeof node.style?.src === 'string' ? node.style.src : ''
        const isBitmapWithoutPorts =
          !rawSymId &&
          !ud.widget &&
          rawPorts.length === 0 &&
          !referencedTargetUuids.has(uuid) &&
          /^data:image\/(?:png|jpeg|gif|webp)\b/i.test(src)
        if (isBitmapWithoutPorts) {
          skippedItems.push({ category: '装饰图片' })
          continue
        }

        let symbolTypeToken = ''
        let isCustomSymbol = false
        let defPortCount = rawPorts.length

        if (rawSymId) {
          if (rawSymId === '断路器2') {
            symbolTypeToken = '断路器'
            defPortCount = getBuiltinSymbolById('断路器2')?.ports.length ?? (rawPorts.length || 2)
          } else {
            const builtin = getBuiltinSymbolById(rawSymId)
            if (builtin) {
              symbolTypeToken = formatSymbolTypeToken(builtin.id, false)
              defPortCount = builtin.ports.length
            } else {
              const custom = customById.get(rawSymId)
              if (custom) {
                const tokenSource = explicitCustomIds.has(rawSymId) ? custom.name : custom.id
                symbolTypeToken = formatSymbolTypeToken(tokenSource, true)
                isCustomSymbol = true
                defPortCount = custom.ports.length
              }
            }
          }
        }

        if (!symbolTypeToken) {
          const fallbackId = inferFallbackBuiltinSymbolId(node)
          symbolTypeToken = formatSymbolTypeToken(fallbackId, false)
          const fbDef = getBuiltinSymbolById(fallbackId === '断路器' ? '断路器2' : fallbackId)
          if (defPortCount === 0 && fbDef) {
            defPortCount = fbDef.ports.length
          }
        }

        const rawName = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : ''
        const explicitRole = readExplicitTopologyRole(node)
        const strippedNode: IObject = explicitRole
          ? {
              ...node,
              userData: { ...ud, topologyRole: undefined }
            }
          : node
        const autoInferred = inferTopologyRole(strippedNode, project)
        const autoRole: TopologyRoleKind = autoInferred?.role ?? 'passthrough'
        const effectiveRole: TopologyRoleKind = explicitRole?.role ?? autoRole

        let switchStateAttr: '[合闸]' | '[分闸]' | undefined
        if (explicitRole?.role === 'switch' && typeof explicitRole.defaultClosed === 'boolean') {
          switchStateAttr = explicitRole.defaultClosed ? '[合闸]' : '[分闸]'
        } else if (effectiveRole === 'switch' && pointsById && Array.isArray(ud.bindings)) {
          for (const b of ud.bindings) {
            if (!isPlainObject(b) || typeof b.pointId !== 'string') continue
            const pt = pointsById.get(b.pointId)
            if (pt?.type === 'boolean' && typeof pt.simulation?.value === 'boolean') {
              switchStateAttr = pt.simulation.value ? '[合闸]' : '[分闸]'
              break
            }
          }
        }

        let roleAttr: string | undefined
        if (explicitRole) {
          const reconstructedBySwitchStateOnly =
            !isCustomSymbol &&
            explicitRole.role === 'switch' &&
            autoRole === 'switch' &&
            Boolean(switchStateAttr)
          if (!reconstructedBySwitchStateOnly) {
            roleAttr = formatRoleBracket(explicitRole.role, symbolTypeToken, rawName)
          }
        }

        devices.push({
          node,
          uuid,
          rawName,
          aabb,
          portCount: Math.max(rawPorts.length, defPortCount),
          symbolTypeToken,
          isCustomSymbol,
          dslId: '',
          label: sanitizeDslLabel(rawName) || '',
          switchStateAttr,
          roleAttr,
          effectiveRole
        })
        continue
      }

      if (node.tag === 'Text') {
        const off = Array.isArray(node.offset) ? node.offset : [0, 0]
        tmpVec.set(Number(off[0]) || 0, Number(off[1]) || 0).applyMatrix3(worldMat)
        const hasBindingsOrWidget =
          Boolean(ud.widget) || (Array.isArray(ud.bindings) && ud.bindings.length > 0)
        textCandidates.push({
          node,
          uuid,
          text: typeof node.text === 'string' ? node.text : '',
          wx: tmpVec.x,
          wy: tmpVec.y,
          hasBindingsOrWidget,
          entityId: typeof ud.entityId === 'string' ? ud.entityId : ''
        })
        continue
      }

      // 其余纯装饰图形（Rect / Ellipse / 表格 / 趋势图等）
      skippedItems.push({ category: classifyDecorativeCategory(node) })
    }
  }

  walk(rawChildren, new Matrix3(), 0)

  // 按 (round(worldY / 20), round(worldX / 20), uuid) 确定性排序全部母线与设备
  buses.sort(compareDeterministicOrder)
  devices.sort(compareDeterministicOrder)

  // 分配确定性无冲突节点 ID（优先复用唯一的 dsl-dev-\d+-<RAW> / dsl-bus-\d+-<RAW>）
  const rawSlugCounts = new Map<string, number>()
  for (const item of [...buses, ...devices]) {
    const m = DSL_RAW_UUID_RE.exec(item.uuid)
    if (m && isValidSerializedNodeId(m[1])) {
      rawSlugCounts.set(m[1], (rawSlugCounts.get(m[1]) ?? 0) + 1)
    }
  }

  const usedIds = new Set<string>()
  for (const item of [...buses, ...devices]) {
    const m = DSL_RAW_UUID_RE.exec(item.uuid)
    if (m && isValidSerializedNodeId(m[1]) && rawSlugCounts.get(m[1]) === 1 && !usedIds.has(m[1])) {
      item.dslId = m[1]
      usedIds.add(m[1])
    }
  }

  let busCounter = 1
  for (const bus of buses) {
    if (!bus.dslId) {
      while (usedIds.has(`B${busCounter}`)) busCounter++
      bus.dslId = `B${busCounter++}`
      usedIds.add(bus.dslId)
    }
    if (!bus.label) bus.label = bus.dslId
  }

  let devCounter = 1
  for (const dev of devices) {
    if (!dev.dslId) {
      const prefix =
        dev.effectiveRole === 'source'
          ? 'S'
          : dev.effectiveRole === 'switch'
            ? 'QF'
            : 'D'
      let idx = devCounter
      while (usedIds.has(`${prefix}${idx}`)) idx++
      dev.dslId = `${prefix}${idx}`
      usedIds.add(dev.dslId)
      devCounter++
    }
    if (!dev.label) dev.label = dev.dslId
  }

  const busByUuid = new Map<string, FlattenedBus>(buses.map(b => [b.uuid, b]))
  const busByDslId = new Map<string, FlattenedBus>(buses.map(b => [b.dslId, b]))
  const devByUuid = new Map<string, FlattenedDevice>(devices.map(d => [d.uuid, d]))
  const junctionByUuid = new Map<string, FlattenedJunction>(junctions.map(j => [j.uuid, j]))

  // 附属标签静默消噪（并从 dsl-lbl-* 括号后缀中找回未包含在母线名里的电压，如 `主母线 (35kV)`）
  for (const txt of textCandidates) {
    const trimmedText = txt.text.trim()
    if (!trimmedText && !txt.hasBindingsOrWidget) {
      continue
    }

    const isDslGeneratedLabel =
      txt.uuid.startsWith('dsl-lbl-') || txt.uuid.startsWith('dsl-bus-lbl-')
    if (isDslGeneratedLabel && !txt.hasBindingsOrWidget) {
      const lblMatch = DSL_LBL_UUID_RE.exec(txt.uuid)
      const targetSlug = lblMatch?.[1]
      const matchedBus = targetSlug ? busByDslId.get(targetSlug) : undefined
      if (matchedBus && !matchedBus.voltage) {
        const prefix = `${matchedBus.rawName} (`
        if (trimmedText.startsWith(prefix) && trimmedText.endsWith(')')) {
          const innerV = trimmedText.slice(prefix.length, -1).trim()
          if (innerV) {
            matchedBus.voltage = sanitizeDslLabel(innerV, 24) || undefined
          }
        }
      }
      continue
    }

    if (!txt.hasBindingsOrWidget) {
      let affiliated = false
      const normalizedTxt = trimmedText.replace(/\s+/g, ' ')
      for (const dev of devices) {
        const devNameNorm = dev.rawName.replace(/\s+/g, ' ')
        if (!devNameNorm) continue
        if (normalizedTxt === devNameNorm || normalizedTxt === dev.label) {
          const sameEntity =
            Boolean(txt.entityId) &&
            isPlainObject(dev.node.userData) &&
            dev.node.userData.entityId === txt.entityId
          if (sameEntity || distancePointToAabb(txt.wx, txt.wy, dev.aabb) <= 120) {
            affiliated = true
            break
          }
        }
      }
      if (!affiliated) {
        for (const bus of buses) {
          const busNameNorm = bus.rawName.replace(/\s+/g, ' ')
          if (!busNameNorm) continue
          const withVolt = bus.voltage ? `${busNameNorm} (${bus.voltage})` : ''
          if (
            normalizedTxt === busNameNorm ||
            normalizedTxt === bus.label ||
            (withVolt && normalizedTxt === withVolt)
          ) {
            if (distancePointToAabb(txt.wx, txt.wy, bus.aabb) <= 120) {
              affiliated = true
              break
            }
          }
        }
      }
      if (affiliated) continue
    }

    skippedItems.push({ category: classifyDecorativeCategory(txt.node) })
  }

  // 自动判定排版主方向（tb 上下 vs lr 左右）
  let direction: DslDirection = 'tb'
  if (buses.length > 0) {
    let horizSpan = 0
    let vertSpan = 0
    for (const bus of buses) {
      horizSpan += bus.aabb.maxX - bus.aabb.minX
      vertSpan += bus.aabb.maxY - bus.aabb.minY
    }
    direction = vertSpan > horizSpan * 1.15 ? 'lr' : 'tb'
  } else if (wires.length > 0) {
    let sumDx = 0
    let sumDy = 0
    for (const w of wires) {
      if (w.worldPoints.length < 2) continue
      const p0 = w.worldPoints[0]
      const pN = w.worldPoints[w.worldPoints.length - 1]
      sumDx += Math.abs(pN[0] - p0[0])
      sumDy += Math.abs(pN[1] - p0[1])
    }
    if (sumDx > sumDy * 1.15) {
      direction = 'lr'
    }
  }

  // 解析全部导线端点，构建直连边与 Junction 连通簇
  type ResolvedWireEnd =
    | { kind: 'terminal'; term: TerminalRef }
    | { kind: 'junction'; junctionIdx: number }

  const junctionIdxByUuid = new Map<string, number>()
  junctions.forEach((j, idx) => junctionIdxByUuid.set(j.uuid, idx))
  const junctionDsu = new DisjointSet(junctions.length)
  const pendingClusterAttachments: Array<{ junctionIdx: number; term: TerminalRef }> = []

  type ExtractedEdge = {
    from: TerminalRef
    to: TerminalRef
    sortKey: string
  }
  const rawEdges: ExtractedEdge[] = []
  const seenEdgeKeys = new Set<string>()

  const pushUniqueEdge = (a: TerminalRef, b: TerminalRef) => {
    if (a.uuid === b.uuid) return
    const [from, to] = orientPairByFlow(a, b, direction)
    const epFrom = formatTerminalEndpoint(from)
    const epTo = formatTerminalEndpoint(to)
    const undirectedKey =
      epFrom <= epTo ? `${epFrom}|${epTo}` : `${epTo}|${epFrom}`
    if (seenEdgeKeys.has(undirectedKey)) return
    seenEdgeKeys.add(undirectedKey)
    const prim = direction === 'tb' ? Math.round(from.aabb.cy / 20) : Math.round(from.aabb.cx / 20)
    const cross = direction === 'tb' ? Math.round(from.aabb.cx / 20) : Math.round(from.aabb.cy / 20)
    const sortKey = `${String(prim + 100000).padStart(7, '0')}:${String(cross + 100000).padStart(7, '0')}:${epFrom}->${epTo}`
    rawEdges.push({ from, to, sortKey })
  }

  const resolveEndpoint = (link: unknown): ResolvedWireEnd | null => {
    if (!isPlainObject(link) || typeof link.targetId !== 'string' || !link.targetId) return null
    const targetId = link.targetId
    const jIdx = junctionIdxByUuid.get(targetId)
    if (jIdx !== undefined && junctionByUuid.has(targetId)) {
      return { kind: 'junction', junctionIdx: jIdx }
    }
    const bus = busByUuid.get(targetId)
    if (bus) {
      return {
        kind: 'terminal',
        term: {
          kind: 'bus',
          uuid: bus.uuid,
          dslId: bus.dslId,
          aabb: bus.aabb
        }
      }
    }
    const dev = devByUuid.get(targetId)
    if (dev) {
      const portIndex =
        typeof link.portIndex === 'number' && Number.isInteger(link.portIndex) && link.portIndex >= 0
          ? link.portIndex
          : 0
      return {
        kind: 'terminal',
        term: {
          kind: 'device',
          uuid: dev.uuid,
          dslId: dev.dslId,
          portIndex,
          portCount: dev.portCount,
          effectiveRole: dev.effectiveRole,
          aabb: dev.aabb
        }
      }
    }
    return null
  }

  const sortedWires = [...wires].sort((a, b) =>
    a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0
  )

  for (const w of sortedWires) {
    const ud = isPlainObject(w.node.userData) ? w.node.userData : {}
    const conns = isPlainObject(ud.connections) ? ud.connections : undefined
    if (!conns) continue
    const startEnd = resolveEndpoint(conns.start)
    const finishEnd = resolveEndpoint(conns.end)
    if (!startEnd || !finishEnd) continue

    if (startEnd.kind === 'terminal' && finishEnd.kind === 'terminal') {
      pushUniqueEdge(startEnd.term, finishEnd.term)
    } else if (startEnd.kind === 'junction' && finishEnd.kind === 'junction') {
      junctionDsu.union(startEnd.junctionIdx, finishEnd.junctionIdx)
    } else if (startEnd.kind === 'junction' && finishEnd.kind === 'terminal') {
      pendingClusterAttachments.push({
        junctionIdx: startEnd.junctionIdx,
        term: finishEnd.term
      })
    } else if (startEnd.kind === 'terminal' && finishEnd.kind === 'junction') {
      pendingClusterAttachments.push({
        junctionIdx: finishEnd.junctionIdx,
        term: startEnd.term
      })
    }
  }

  // Junction 星型簇收缩：含母线则连母线，纯设备则由源侧主干端连各分支
  if (pendingClusterAttachments.length > 0) {
    const clusterTerms = new Map<number, Map<string, TerminalRef>>()
    for (const att of pendingClusterAttachments) {
      const root = junctionDsu.find(att.junctionIdx)
      let termMap = clusterTerms.get(root)
      if (!termMap) {
        termMap = new Map()
        clusterTerms.set(root, termMap)
      }
      const key =
        att.term.kind === 'bus'
          ? `bus:${att.term.uuid}`
          : `dev:${att.term.uuid}:${att.term.portIndex}`
      if (!termMap.has(key)) {
        termMap.set(key, att.term)
      }
    }

    const sortedRoots = [...clusterTerms.keys()].sort((a, b) => a - b)
    for (const root of sortedRoots) {
      const terms = [...clusterTerms.get(root)!.values()]
      if (terms.length < 2) continue

      const busTerms = terms
        .filter((t): t is Extract<TerminalRef, { kind: 'bus' }> => t.kind === 'bus')
        .sort(compareDeterministicOrder)

      if (busTerms.length > 0) {
        const hubBus = busTerms[0]
        for (const t of terms) {
          if (t.uuid === hubBus.uuid) continue
          pushUniqueEdge(hubBus, t)
        }
      } else {
        terms.sort((a, b) => {
          const roleA = a.kind === 'device' ? a.effectiveRole : 'passthrough'
          const roleB = b.kind === 'device' ? b.effectiveRole : 'passthrough'
          if (roleA === 'source' && roleB !== 'source') return -1
          if (roleB === 'source' && roleA !== 'source') return 1
          const primA = direction === 'tb' ? a.aabb.cy : a.aabb.cx
          const primB = direction === 'tb' ? b.aabb.cy : b.aabb.cx
          if (Math.abs(primA - primB) > 12) return primA - primB
          return compareDeterministicOrder(a, b)
        })
        const trunk = terms[0]
        for (let i = 1; i < terms.length; i++) {
          if (terms[i].uuid === trunk.uuid) continue
          pushUniqueEdge(trunk, terms[i])
        }
      }
    }
  }

  // 双口开关两侧仅各连 1 段同层母线 B1 与 B2 时，还原为 `B1 -- QF100 -- B2`
  const incidentEdgeIndicesByDevUuid = new Map<string, number[]>()
  rawEdges.forEach((edge, idx) => {
    if (edge.from.kind === 'device') {
      const list = incidentEdgeIndicesByDevUuid.get(edge.from.uuid) ?? []
      list.push(idx)
      incidentEdgeIndicesByDevUuid.set(edge.from.uuid, list)
    }
    if (edge.to.kind === 'device') {
      const list = incidentEdgeIndicesByDevUuid.get(edge.to.uuid) ?? []
      list.push(idx)
      incidentEdgeIndicesByDevUuid.set(edge.to.uuid, list)
    }
  })

  const consumedTieEdgeIndices = new Set<number>()
  const tieLines: Array<{ sortKey: string; text: string }> = []

  for (const dev of devices) {
    if (dev.portCount !== 2 || dev.effectiveRole !== 'switch') continue
    const inc = incidentEdgeIndicesByDevUuid.get(dev.uuid)
    if (!inc || inc.length !== 2) continue
    const [eIdx1, eIdx2] = inc
    if (consumedTieEdgeIndices.has(eIdx1) || consumedTieEdgeIndices.has(eIdx2)) continue
    const e1 = rawEdges[eIdx1]
    const e2 = rawEdges[eIdx2]
    const peer1 = e1.from.uuid === dev.uuid ? e1.to : e1.from
    const peer2 = e2.from.uuid === dev.uuid ? e2.to : e2.from
    if (peer1.kind !== 'bus' || peer2.kind !== 'bus' || peer1.uuid === peer2.uuid) continue

    const selfSide1 = e1.from.uuid === dev.uuid ? e1.from : e1.to
    const selfSide2 = e2.from.uuid === dev.uuid ? e2.from : e2.to
    if (
      selfSide1.kind === 'device' &&
      selfSide2.kind === 'device' &&
      selfSide1.portIndex === selfSide2.portIndex
    ) {
      continue
    }

    const sameTier =
      direction === 'tb'
        ? Math.abs(peer1.aabb.cy - peer2.aabb.cy) <= 40
        : Math.abs(peer1.aabb.cx - peer2.aabb.cx) <= 40
    if (!sameTier) continue

    const firstIs1 =
      direction === 'tb'
        ? peer1.aabb.cx <= peer2.aabb.cx
        : peer1.aabb.cy <= peer2.aabb.cy
    const leftBus = firstIs1 ? peer1 : peer2
    const rightBus = firstIs1 ? peer2 : peer1

    consumedTieEdgeIndices.add(eIdx1)
    consumedTieEdgeIndices.add(eIdx2)
    tieLines.push({
      sortKey: `${leftBus.dslId}--${dev.dslId}--${rightBus.dslId}`,
      text: `${leftBus.dslId} -- ${dev.dslId} -- ${rightBus.dslId}`
    })
  }

  const arrowEdges = rawEdges
    .filter((_, idx) => !consumedTieEdgeIndices.has(idx))
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))

  tieLines.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))

  // 统计跳过装饰图形
  const skippedDecorativeCount = skippedItems.length
  const skippedTypesSet = new Set<string>()
  for (const item of skippedItems) {
    skippedTypesSet.add(item.category)
  }
  const skippedTypes = [...skippedTypesSet]

  // 组装确定性中文 DSL 文本
  const rawPageName =
    options?.pageName?.trim() ||
    project?.name?.trim() ||
    '未命名工程'
  const safePageName = sanitizeDslLabel(rawPageName, MAX_PAGE_NAME_LENGTH) || '未命名工程'

  const lines: string[] = []
  if (skippedDecorativeCount > 0) {
    lines.push(`# 提示：已跳过 ${skippedDecorativeCount} 个纯装饰/标注图形（不会修改原画布）`)
  }
  lines.push(`页面 "${escapeDslQuoted(safePageName)}"`)
  lines.push(`方向: ${direction === 'lr' ? '左右' : '上下'}`)

  const orderedDecls: Array<
    | { kind: 'bus'; item: FlattenedBus }
    | { kind: 'device'; item: FlattenedDevice }
  > = [
    ...buses.map(item => ({ kind: 'bus' as const, item })),
    ...devices.map(item => ({ kind: 'device' as const, item }))
  ].sort((a, b) => compareDeterministicOrder(a.item, b.item))

  if (orderedDecls.length > 0) {
    lines.push('')
    for (const entry of orderedDecls) {
      if (entry.kind === 'bus') {
        const b = entry.item
        const vPart = b.voltage ? ` [电压=${b.voltage}]` : ''
        lines.push(`母线 ${b.dslId} "${escapeDslQuoted(b.label)}"${vPart}`)
      } else {
        const d = entry.item
        const attrs: string[] = []
        if (d.switchStateAttr) attrs.push(d.switchStateAttr)
        if (d.roleAttr) attrs.push(d.roleAttr)
        const attrPart = attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
        lines.push(`${d.symbolTypeToken} ${d.dslId} "${escapeDslQuoted(d.label)}"${attrPart}`)
      }
    }
  }

  if (tieLines.length > 0 || arrowEdges.length > 0) {
    lines.push('')
    for (const tie of tieLines) {
      lines.push(tie.text)
    }
    for (const edge of arrowEdges) {
      lines.push(`${formatTerminalEndpoint(edge.from)} -> ${formatTerminalEndpoint(edge.to)}`)
    }
  }

  const dsl = `${lines.join('\n')}\n`
  const nodeCount = buses.length + devices.length
  const edgeCount = arrowEdges.length + tieLines.length * 2

  return {
    dsl,
    nodeCount,
    edgeCount,
    skippedDecorativeCount,
    skippedTypes
  }
}

export const serializeCanvasToDsl = serializeDrawingToDsl
