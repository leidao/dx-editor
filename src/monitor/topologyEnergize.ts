import type { IObject } from '@/dxCanvas'
import type {
  Binding,
  Entity,
  Point,
  Project,
  TopologyRoleConfig,
  TopologyRoleKind
} from './model'

export type TopologySourceTier = 'explicit' | 'primary' | 'microgrid' | 'none'

export type TopologySwitchKind = 'breaker' | 'isolator' | 'grounding' | 'nonElectrical'

export type TopologyEquipmentCategory =
  | 'source'
  | 'transformer'
  | 'motor'
  | 'reactive'
  | 'load'
  | 'switch'
  | 'busbar'
  | 'wire'
  | 'passive'

export type TopologySwitchMeta = {
  uuid: string
  name: string
  switchKind: TopologySwitchKind
  closedPointId?: string
  defaultClosed: boolean
  autoDetected: boolean
  isGroundingSwitch?: boolean
}

export type InferredTopologyRole = {
  role: TopologyRoleKind
  autoDetected: boolean
  defaultClosed?: boolean
  closedPointId?: string
  sourceTier: TopologySourceTier
  switchKind?: TopologySwitchKind
  isGroundingSwitch?: boolean
  microgridCandidate?: boolean
}

export type InferTopologyRoleOptions = {
  /** 是否允许将二级微网发电/储能图元升格为电源（全页无显式/一级主电源时启用） */
  allowMicrogridSource?: boolean
}

export type TopologyGraph = {
  /** 紧凑整数顶点总数（0 .. vertexCount - 1） */
  vertexCount: number
  /** 调试与只读检视用顶点键（bus:{uuid} / wire:{uuid} / port:{uuid}:{idx} / dev:{uuid}） */
  vertexKeys: readonly string[]
  vertexIndexByKey: ReadonlyMap<string, number>
  /** 所有导电网络节点 UUID（严格排除 Rect/Text/表格/读数框等非导电装饰图元） */
  conductiveUuids: Set<string>
  /** 开关设备元数据索引 */
  switches: Map<string, TopologySwitchMeta>
  /** 生效电源起点 UUID 集合 */
  sources: Set<string>
  /** 全页生效的电源识别层级 */
  sourceTier: TopologySourceTier
  /** 各导电设备解析后的拓扑角色快照 */
  nodeRoles: Map<string, InferredTopologyRole>
  /** 各导电图元（设备/母线/导线）的细粒度设备类别索引（供五防负荷连通判定复用） */
  nodeEquipmentCategories: ReadonlyMap<string, TopologyEquipmentCategory>
  /** 顶点下标 -> 所属导电图元 UUID 映射（长度 === vertexCount） */
  vertexOwnerUuids: readonly (string | undefined)[]
  /** 各开关断开门控边后的外接端子侧顶点列表（兼容 1 口内置刀闸/地刀与 2+ 口标准开关） */
  switchTerminalSides: ReadonlyMap<string, readonly number[]>
  /** 设备台账 entityId -> 代表主体导电图元 UUID 列表（供公式引擎 energized / zeroWhenDeenergized 查询） */
  entityRepresentativeUuids: ReadonlyMap<string, readonly string[]>
  /** 内部预编译扁平 CSR 图与零分配 BFS 工作缓冲 */
  readonly _csr: {
    headOffset: Int32Array
    edgeTo: Int32Array
    edgeSwitchIdx: Int32Array
    sourceSeedVertices: Int32Array
    switchList: readonly TopologySwitchMeta[]
    switchClosedBuf: Uint8Array
    conductiveUuidList: readonly string[]
    conductiveRepVertex: Int32Array
    visitedBuf: Uint8Array
    queueBuf: Int32Array
  }
}

export type EnergizationResult = {
  energizedUuids: Set<string>
  deEnergizedUuids: Set<string>
  switchStates: Map<string, boolean>
  sourceCount: number
  energizedCount: number
  totalConductiveCount: number
  hasSources: boolean
}

const VALID_ROLES = new Set<TopologyRoleKind>(['source', 'switch', 'passthrough', 'isolate'])

const SWITCH_SYMBOL_IDS = new Set<string>([
  '断路器1',
  '断路器2',
  '断路器3',
  '断路器',
  '刀闸',
  '接地刀闸',
  '负荷开关',
  '手车开关',
  '熔断器',
  '接触器',
  '双电源切换开关',
  '并网柜',
  '调节阀',
  '进线开关',
  '母联',
  'starter-water-3way-motor-valve'
])

const SWITCH_NAME_KEYWORDS = [
  '断路器',
  '接地刀闸',
  '接地开关',
  '隔离开关',
  '刀闸',
  '负荷开关',
  '手车开关',
  '熔断器',
  '接触器',
  '双电源切换开关',
  '切换开关',
  '并网柜',
  '并网开关',
  '调节阀',
  '进线开关',
  '分段开关',
  '联络开关',
  '母联开关',
  '母联'
] as const

const PRIMARY_SOURCE_SYMBOL_IDS = new Set<string>([
  '电源',
  '发电机',
  '柴发机组',
  '光伏电源'
])

const PASSIVE_NON_SOURCE_SYMBOL_IDS = new Set<string>([
  '两卷变',
  '三卷变',
  '双绕组变压器',
  '三绕组变压器',
  '站用变',
  '接地变',
  '隔离变压器',
  '升压箱变',
  '电流互感器',
  '电压互感器',
  '零序电流互感器',
  '电缆终端',
  '电缆分支箱',
  '出线箭头',
  '充电桩',
  '电动机',
  '负荷',
  '电容器',
  '电抗器',
  '消弧线圈',
  '配电箱',
  '汇流箱',
  '多功能电表',
  '继电器'
])

const PASSIVE_EQUIPMENT_NAME_RE =
  /(?:互感器|\bPT\b|\bVT\b|\bTV\b|\bCT\b|变压器|主变|站用变|箱变|电抗器|电容器|消弧线圈|电表|继电器)/i

const MICROGRID_SOURCE_SYMBOL_IDS = new Set<string>([
  '光伏阵列',
  '风电机组',
  '储能电池簇',
  '储能变流器',
  '电池'
])

const BOOLEAN_SWITCH_POINT_ID_RE =
  /(?:^|[-_.:])(closed|close|breaker|tie|switch|hv|mv|lv|pos|status|state)$/i

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function getObjectLineRole(item: IObject): 'wire' | 'busbar' | 'drawing' {
  const role = isPlainObject(item.userData) ? item.userData.role : undefined
  if (role === 'drawing' || role === 'busbar' || role === 'wire') return role
  return item.name === '母线' ? 'busbar' : 'wire'
}

function readExplicitTopologyRole(obj: IObject): TopologyRoleConfig | null {
  if (!isPlainObject(obj.userData) || !Object.hasOwn(obj.userData, 'topologyRole')) return null
  const raw = obj.userData.topologyRole
  if (!isPlainObject(raw) || !Object.hasOwn(raw, 'role')) return null
  const role = raw.role
  if (typeof role !== 'string' || !VALID_ROLES.has(role as TopologyRoleKind)) return null
  const typedRole = role as TopologyRoleKind
  if (Object.hasOwn(raw, 'defaultClosed') && typeof raw.defaultClosed === 'boolean') {
    return { role: typedRole, defaultClosed: raw.defaultClosed }
  }
  return { role: typedRole }
}

const GROUNDING_SWITCH_CODE_RE = /(?:^|[^A-Za-z0-9])(?:QSG|ES|JN)\d*(?:$|[^A-Za-z0-9])/i
const ISOLATOR_PREFIX_RE = /^(?:QS|DS)(?:\d+|\b)/i
const ISOLATOR_TOKEN_RE = /(?:^|[^A-Za-z0-9])(?:QS|DS)\d+(?:$|[^A-Za-z0-9])/i

const TRANSFORMER_SYMBOL_IDS = new Set<string>([
  '两卷变',
  '三卷变',
  '双绕组变压器',
  '三绕组变压器',
  '站用变',
  '接地变',
  '隔离变压器',
  '升压箱变'
])

const MOTOR_SYMBOL_IDS = new Set<string>([
  '电动机',
  '离心泵',
  '离心风机',
  '压缩机',
  '变频器'
])

const REACTIVE_SYMBOL_IDS = new Set<string>(['电容器', '电抗器', '消弧线圈'])

const LOAD_TERMINAL_SYMBOL_IDS = new Set<string>([
  '负荷',
  '出线箭头',
  '充电桩',
  '配电箱',
  '汇流箱',
  '并网逆变器',
  '储能变流器',
  '储能电池簇',
  '光伏阵列',
  '风电机组',
  '电池'
])

const LOAD_BEARING_CATEGORIES = new Set<TopologyEquipmentCategory>([
  'source',
  'transformer',
  'motor',
  'reactive',
  'load'
])

export function isLoadBearingEquipmentCategory(category: TopologyEquipmentCategory | undefined): boolean {
  return category !== undefined && LOAD_BEARING_CATEGORIES.has(category)
}

function isGroundingSwitchText(symbolId: string, name: string, entityCode = ''): boolean {
  if (symbolId === '接地刀闸') return true
  if (
    name.includes('接地刀闸') ||
    name.includes('接地开关') ||
    name === '地刀' ||
    name.includes('地刀')
  ) {
    return true
  }
  if ((name.includes('接地') && !name.includes('接地变') && name !== '接地' && !/^(?:保护|工作)?接地(?:网|极|端)?$/.test(name))) {
    return true
  }
  return GROUNDING_SWITCH_CODE_RE.test(name) || (Boolean(entityCode) && GROUNDING_SWITCH_CODE_RE.test(entityCode))
}

export function classifySwitchKind(
  widget: string,
  symbolId: string,
  name: string,
  entity?: Entity
): TopologySwitchKind {
  const code = entity?.code?.trim() ?? ''
  const kind = entity?.kind?.trim() ?? ''
  const entName = entity?.name?.trim() ?? ''

  // 1) 水务/热力非电气调节阀等元件标 nonElectrical（豁免电气五防）
  if (
    symbolId === '调节阀' ||
    symbolId === 'starter-water-3way-motor-valve' ||
    symbolId.includes('阀') ||
    name.includes('阀') ||
    kind.includes('阀')
  ) {
    return 'nonElectrical'
  }

  // 2) 接地刀闸
  if (
    isGroundingSwitchText(symbolId, name, code) ||
    kind.includes('接地刀闸') ||
    kind.includes('接地开关') ||
    entName.includes('接地刀闸') ||
    entName.includes('地刀')
  ) {
    return 'grounding'
  }

  // 3) 显式断路器与分段/母联组件（如澄江 QF100/QF900 widget: 'tie'）强制归为 breaker
  if (widget === 'breaker' || widget === 'tie') {
    return 'breaker'
  }

  // 4) 隔离开关 / 刀闸（已排除接地刀闸）
  if (
    symbolId === '刀闸' ||
    name.includes('刀闸') ||
    name.includes('隔离开关') ||
    kind.includes('刀闸') ||
    kind.includes('隔离开关') ||
    ISOLATOR_PREFIX_RE.test(name) ||
    ISOLATOR_PREFIX_RE.test(code) ||
    ISOLATOR_TOKEN_RE.test(name)
  ) {
    return 'isolator'
  }

  // 5) 其余断路器/负荷开关/分段开关/手车开关/熔断器/接触器/并网柜均归为 breaker
  return 'breaker'
}

function classifyEquipmentCategory(
  symbolId: string,
  name: string,
  resolvedRole: InferredTopologyRole,
  isJunction: boolean,
  entity?: Entity
): TopologyEquipmentCategory {
  if (resolvedRole.role === 'source') return 'source'
  if (resolvedRole.role === 'switch') return 'switch'
  if (isJunction || resolvedRole.role === 'isolate') return 'passive'

  const kind = entity?.kind?.trim() ?? ''
  if (
    TRANSFORMER_SYMBOL_IDS.has(symbolId) ||
    /(?:变压器|主变|站用变|箱变|接地变|两卷变|三卷变)/.test(name) ||
    /(?:变压器|主变|箱变)/.test(kind)
  ) {
    return 'transformer'
  }
  if (
    MOTOR_SYMBOL_IDS.has(symbolId) ||
    /(?:电动机|电机|水泵|离心泵|压缩机)/.test(name) ||
    /(?:电机|电动机|水泵)/.test(kind)
  ) {
    return 'motor'
  }
  if (
    REACTIVE_SYMBOL_IDS.has(symbolId) ||
    /(?:电容器|电容|电抗器|电抗|消弧线圈)/.test(name) ||
    /(?:电容|电抗|消弧)/.test(kind)
  ) {
    return 'reactive'
  }
  if (
    resolvedRole.microgridCandidate ||
    LOAD_TERMINAL_SYMBOL_IDS.has(symbolId) ||
    /(?:负荷|负载|出线|接入点|充电桩|逆变器|变流器|专线)/.test(name) ||
    ['负荷', '出线', '光伏', '风电', '充电', '储能'].includes(kind)
  ) {
    return 'load'
  }
  return 'passive'
}

function isTieOrCouplerSwitch(widget: string, symbolId: string, name: string): boolean {
  if (widget === 'tie') return true
  return /(?:母联|分段|联络)/.test(name) || /(?:母联|分段|联络)/.test(symbolId)
}

function isIsolateDevice(symbolId: string, name: string): boolean {
  if (isGroundingSwitchText(symbolId, name)) return false
  if (symbolId === '接地' || symbolId === '避雷器') return true
  if (name === '接地' || name === '避雷器') return true
  if (name.includes('接地变')) return false
  return /^(?:保护|工作)?接地(?:网|极|端)?$/.test(name) || name.includes('避雷器')
}

function isSwitchDevice(widget: string, symbolId: string, name: string): boolean {
  if (widget === 'breaker' || widget === 'tie') return true
  if (symbolId && SWITCH_SYMBOL_IDS.has(symbolId)) return true
  if (name === '地刀') return true
  for (let i = 0; i < SWITCH_NAME_KEYWORDS.length; i++) {
    if (name.includes(SWITCH_NAME_KEYWORDS[i])) return true
  }
  if (!/(?:开关室|开关站|开关场)/.test(name) && name.endsWith('开关')) return true
  return false
}

function isOutgoingOrLoadTerminalName(name: string): boolean {
  return /(?:出线|接入点|负荷|负载|充电桩|电动机)$/.test(name)
}

function isPrimarySourceDevice(
  symbolId: string,
  name: string,
  entityId: string,
  portCount: number,
  entitiesById?: ReadonlyMap<string, Entity>
): boolean {
  if (symbolId && PRIMARY_SOURCE_SYMBOL_IDS.has(symbolId)) return true
  if (symbolId && PASSIVE_NON_SOURCE_SYMBOL_IDS.has(symbolId)) return false
  if (isOutgoingOrLoadTerminalName(name) || PASSIVE_EQUIPMENT_NAME_RE.test(name)) return false

  if (
    name === '电源' ||
    name === '发电机' ||
    name === '柴发机组' ||
    name === '光伏电源' ||
    /(?:电源端|系统电源|进线电源)$/.test(name) ||
    name.includes('电源') ||
    name.includes('发电机') ||
    name.includes('柴发机组')
  ) {
    return true
  }

  if (portCount === 1) {
    if (name.includes('进线') || entityId.includes('进线')) return true
    const entity = entityId ? entitiesById?.get(entityId) : undefined
    if (entity && (entity.kind === '进线' || entity.name.includes('进线'))) return true
  }

  return false
}

function isMicrogridSourceCandidate(symbolId: string, name: string): boolean {
  if (symbolId && MICROGRID_SOURCE_SYMBOL_IDS.has(symbolId)) return true
  if (isOutgoingOrLoadTerminalName(name)) return false
  return (
    name.includes('光伏阵列') ||
    name.includes('风电机组') ||
    name.includes('储能电池簇') ||
    name.includes('储能变流器') ||
    name === '电池' ||
    name.includes('蓄电池')
  )
}

function resolveClosedPointId(
  obj: IObject,
  pointsById?: ReadonlyMap<string, Point>
): string | undefined {
  if (!isPlainObject(obj.userData) || !Array.isArray(obj.userData.bindings)) return undefined
  const bindings = obj.userData.bindings as Binding[]
  if (bindings.length === 0) return undefined

  if (pointsById && pointsById.size > 0) {
    // 优先取显式绑定在开关颜色/显隐状态上的布尔遥信测点
    let fallbackBoolId: string | undefined
    for (let i = 0; i < bindings.length; i++) {
      const rule = bindings[i]
      if (!isPlainObject(rule)) continue
      const pointId = typeof rule.pointId === 'string' ? rule.pointId : ''
      if (pointId) {
        const pt = pointsById.get(pointId)
        if (pt?.type === 'boolean') {
          if (rule.effect === 'color' || rule.when === 'on' || rule.when === 'off') {
            return pointId
          }
          fallbackBoolId ??= pointId
        } else if (!pt && (rule.when === 'on' || rule.when === 'off')) {
          fallbackBoolId ??= pointId
        }
      }
      const closedId = typeof rule.closedPointId === 'string' ? rule.closedPointId : ''
      if (closedId) {
        const closedPt = pointsById.get(closedId)
        if (!closedPt || closedPt.type === 'boolean') {
          fallbackBoolId ??= closedId
        }
      }
    }
    return fallbackBoolId
  }

  for (let i = 0; i < bindings.length; i++) {
    const rule = bindings[i]
    if (!isPlainObject(rule)) continue
    if (
      typeof rule.pointId === 'string' &&
      rule.pointId &&
      (rule.when === 'on' || rule.when === 'off')
    ) {
      return rule.pointId
    }
  }
  for (let i = 0; i < bindings.length; i++) {
    const rule = bindings[i]
    if (!isPlainObject(rule)) continue
    if (typeof rule.closedPointId === 'string' && rule.closedPointId) {
      return rule.closedPointId
    }
    if (
      typeof rule.pointId === 'string' &&
      rule.pointId &&
      BOOLEAN_SWITCH_POINT_ID_RE.test(rule.pointId)
    ) {
      return rule.pointId
    }
  }
  return undefined
}

function inferRoleInternal(
  obj: IObject,
  pointsById: ReadonlyMap<string, Point> | undefined,
  entitiesById: ReadonlyMap<string, Entity> | undefined,
  allowMicrogridSource: boolean
): InferredTopologyRole | null {
  if (!obj || typeof obj !== 'object') return null

  const explicit = readExplicitTopologyRole(obj)
  const isImg = obj.tag === 'Img'
  const isBusbar = obj.tag === 'Line' && getObjectLineRole(obj) === 'busbar'

  if (!isImg && !(isBusbar && explicit !== null)) {
    return null
  }

  const userData = isPlainObject(obj.userData) ? obj.userData : {}
  const ports = isImg && Array.isArray(userData.ellipseData) ? userData.ellipseData : []
  if (isImg && ports.length === 0 && explicit === null) {
    return null
  }

  const symbolId = typeof userData.symbolId === 'string' ? userData.symbolId.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const widget = typeof userData.widget === 'string' ? userData.widget.trim() : ''
  const entityId = typeof userData.entityId === 'string' ? userData.entityId.trim() : ''
  const entity = entityId ? entitiesById?.get(entityId) : undefined
  const switchKindCandidate = isImg ? classifySwitchKind(widget, symbolId, name, entity) : 'breaker'
  const grounding = isImg && switchKindCandidate === 'grounding'

  if (explicit !== null) {
    if (explicit.role === 'switch') {
      const closedPointId = resolveClosedPointId(obj, pointsById)
      const heuristicDefault =
        grounding || isTieOrCouplerSwitch(widget, symbolId, name) ? false : true
      const defaultClosed =
        typeof explicit.defaultClosed === 'boolean' ? explicit.defaultClosed : heuristicDefault
      return {
        role: 'switch',
        autoDetected: false,
        defaultClosed,
        ...(closedPointId ? { closedPointId } : {}),
        sourceTier: 'none',
        switchKind: isImg ? switchKindCandidate : 'breaker',
        ...(grounding ? { isGroundingSwitch: true } : {})
      }
    }
    if (explicit.role === 'source') {
      // 接地刀闸铁律：接地刀闸无论分合绝不作为电源起点向母线反向供电
      if (grounding) {
        const closedPointId = resolveClosedPointId(obj, pointsById)
        return {
          role: 'switch',
          autoDetected: false,
          defaultClosed: typeof explicit.defaultClosed === 'boolean' ? explicit.defaultClosed : false,
          ...(closedPointId ? { closedPointId } : {}),
          sourceTier: 'none',
          switchKind: 'grounding',
          isGroundingSwitch: true
        }
      }
      return {
        role: 'source',
        autoDetected: false,
        sourceTier: 'explicit'
      }
    }
    return {
      role: explicit.role,
      autoDetected: false,
      sourceTier: 'none'
    }
  }

  // Junction 中心单端口连接点固定作为全导通节点
  if (userData.junction === true) {
    return {
      role: 'passthrough',
      autoDetected: true,
      sourceTier: 'none'
    }
  }

  // 1. 先判 isolate（接地、避雷器，严格区分接地刀闸与接地变）
  if (isIsolateDevice(symbolId, name)) {
    return {
      role: 'isolate',
      autoDetected: true,
      sourceTier: 'none'
    }
  }

  // 2. 再判 switch（断路器、刀闸、接地刀闸、分段/母联、负荷开关、手车开关、熔断器、调节阀等）
  if (
    grounding ||
    switchKindCandidate === 'isolator' ||
    switchKindCandidate === 'nonElectrical' ||
    isSwitchDevice(widget, symbolId, name)
  ) {
    const defaultClosed =
      grounding || isTieOrCouplerSwitch(widget, symbolId, name) ? false : true
    const closedPointId = resolveClosedPointId(obj, pointsById)
    return {
      role: 'switch',
      autoDetected: true,
      defaultClosed,
      ...(closedPointId ? { closedPointId } : {}),
      sourceTier: 'none',
      switchKind: switchKindCandidate,
      ...(grounding ? { isGroundingSwitch: true } : {})
    }
  }

  // 3. 一级主电源 primary（严排澄江风光储馈线末端接入点、出线箭头与进线PT/变压器）
  if (isPrimarySourceDevice(symbolId, name, entityId, ports.length, entitiesById)) {
    return {
      role: 'source',
      autoDetected: true,
      sourceTier: 'primary'
    }
  }

  // 4. 二级微网回退源候选（光伏阵列、风电机组、储能电池簇、储能变流器、电池）
  if (isMicrogridSourceCandidate(symbolId, name)) {
    if (allowMicrogridSource) {
      return {
        role: 'source',
        autoDetected: true,
        sourceTier: 'microgrid',
        microgridCandidate: true
      }
    }
    return {
      role: 'passthrough',
      autoDetected: true,
      sourceTier: 'none',
      microgridCandidate: true
    }
  }

  // 5. 其余多口/单口设备默认作为内部导通设备（变压器、CT、PT、负荷、电抗器等）
  return {
    role: 'passthrough',
    autoDetected: true,
    sourceTier: 'none'
  }
}

/**
 * 分级零配置自动识别单个图元的拓扑角色。
 * 严格排除 Rect 背景面板、Text 标签/读数框、手绘装饰线条及无端口背景贴图。
 */
export function inferTopologyRole(
  obj: IObject,
  project?: Project,
  options?: InferTopologyRoleOptions
): InferredTopologyRole | null {
  const pointsById = project?.points?.length
    ? new Map(project.points.map(pt => [pt.id, pt]))
    : undefined
  const entitiesById = project?.entities?.length
    ? new Map(project.entities.map(ent => [ent.id, ent]))
    : undefined
  return inferRoleInternal(
    obj,
    pointsById,
    entitiesById,
    Boolean(options?.allowMicrogridSource)
  )
}

type CollectedBus = {
  obj: IObject
  uuid: string
  busVertex: number
  segmentCount: number
  explicitRole: InferredTopologyRole | null
}

type CollectedWire = {
  obj: IObject
  uuid: string
  wireVertex: number
}

type CollectedImg = {
  obj: IObject
  uuid: string
  devVertex: number
  portVertices: number[]
  initialRole: InferredTopologyRole
}

type RawDirectedEdge = {
  from: number
  to: number
  switchIdx: number
}

/**
 * 构建当前页结构化端子级拓扑图（仅依据 wire.userData.connections.{start, end}，零几何相交建边）。
 */
export function buildTopologyGraph(children: IObject[], project?: Project): TopologyGraph {
  const pointsById = project?.points?.length
    ? new Map(project.points.map(pt => [pt.id, pt]))
    : undefined
  const entitiesById = project?.entities?.length
    ? new Map(project.entities.map(ent => [ent.id, ent]))
    : undefined

  const vertexKeys: string[] = []
  const vertexOwnerUuids: (string | undefined)[] = []
  const vertexIndexByKey = new Map<string, number>()
  const allocVertex = (key: string, ownerUuid?: string): number => {
    const idx = vertexKeys.length
    vertexKeys.push(key)
    vertexOwnerUuids.push(ownerUuid)
    vertexIndexByKey.set(key, idx)
    return idx
  }

  const conductiveUuids = new Set<string>()
  const conductiveUuidList: string[] = []
  const conductiveRepVertices: number[] = []
  const registerConductive = (uuid: string, repVertex: number) => {
    conductiveUuids.add(uuid)
    conductiveUuidList.push(uuid)
    conductiveRepVertices.push(repVertex)
  }

  const buses = new Map<string, CollectedBus>()
  const wires: CollectedWire[] = []
  const imgs = new Map<string, CollectedImg>()

  let explicitSourceCount = 0
  let primarySourceCount = 0

  const collectTree = (nodes: unknown, depth: number) => {
    if (!Array.isArray(nodes)) return
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i] as IObject
      if (!node || typeof node !== 'object') continue
      if (node.visible === false) continue
      if (depth === 0 && node.enableCamera === false) continue

      const tag = node.tag
      if (tag === 'Group' || tag === 'Box') {
        collectTree(node.children, depth + 1)
        continue
      }

      const uuid = typeof node.uuid === 'string' ? node.uuid : ''
      if (!uuid || conductiveUuids.has(uuid)) continue

      if (tag === 'Line') {
        const lineRole = getObjectLineRole(node)
        if (lineRole === 'drawing') continue
        if (lineRole === 'busbar') {
          const busVertex = allocVertex(`bus:${uuid}`, uuid)
          registerConductive(uuid, busVertex)
          const pts = Array.isArray(node.points) ? node.points : []
          const explicitRole = inferRoleInternal(node, pointsById, entitiesById, false)
          if (explicitRole?.role === 'source') {
            explicitSourceCount++
          }
          buses.set(uuid, {
            obj: node,
            uuid,
            busVertex,
            segmentCount: Math.max(0, pts.length - 1),
            explicitRole
          })
        } else {
          const wireVertex = allocVertex(`wire:${uuid}`, uuid)
          registerConductive(uuid, wireVertex)
          wires.push({ obj: node, uuid, wireVertex })
        }
        continue
      }

      if (tag === 'Img') {
        const initialRole = inferRoleInternal(node, pointsById, entitiesById, false)
        if (!initialRole) continue

        const devVertex = allocVertex(`dev:${uuid}`, uuid)
        registerConductive(uuid, devVertex)

        const rawPorts =
          isPlainObject(node.userData) && Array.isArray(node.userData.ellipseData)
            ? node.userData.ellipseData
            : []
        const portVertices = new Array<number>(rawPorts.length)
        for (let p = 0; p < rawPorts.length; p++) {
          portVertices[p] = allocVertex(`port:${uuid}:${p}`, uuid)
        }

        if (initialRole.role === 'source') {
          if (initialRole.sourceTier === 'explicit') explicitSourceCount++
          else if (initialRole.sourceTier === 'primary') primarySourceCount++
        }

        imgs.set(uuid, {
          obj: node,
          uuid,
          devVertex,
          portVertices,
          initialRole
        })
      }
    }
  }

  collectTree(children, 0)

  const allowMicrogrid = explicitSourceCount === 0 && primarySourceCount === 0

  const switches = new Map<string, TopologySwitchMeta>()
  const switchList: TopologySwitchMeta[] = []
  const switchIndexByUuid = new Map<string, number>()
  const sources = new Set<string>()
  const sourceSeedVertexList: number[] = []
  const nodeRoles = new Map<string, InferredTopologyRole>()
  const nodeEquipmentCategories = new Map<string, TopologyEquipmentCategory>()
  const singlePortSwitchWires = new Map<string, number[]>()
  const entityPrimaryBuckets = new Map<string, string[]>()
  const entitySwitchBuckets = new Map<string, string[]>()
  const entitySourceBuckets = new Map<string, string[]>()
  const entityWireBuckets = new Map<string, string[]>()
  const rawEdges: RawDirectedEdge[] = []

  const pushBucket = (map: Map<string, string[]>, key: string, uuid: string) => {
    const arr = map.get(key)
    if (arr) arr.push(uuid)
    else map.set(key, [uuid])
  }

  const addUndirectedEdge = (u: number, v: number, switchIdx = -1) => {
    rawEdges.push({ from: u, to: v, switchIdx })
    rawEdges.push({ from: v, to: u, switchIdx })
  }

  const addDirectedEdge = (from: number, to: number, switchIdx = -1) => {
    rawEdges.push({ from, to, switchIdx })
  }

  let microgridSourceCount = 0

  for (const bus of buses.values()) {
    const busEntityId =
      isPlainObject(bus.obj.userData) && typeof bus.obj.userData.entityId === 'string'
        ? bus.obj.userData.entityId.trim()
        : ''
    if (busEntityId) {
      pushBucket(
        bus.explicitRole?.role === 'source' ? entitySourceBuckets : entityPrimaryBuckets,
        busEntityId,
        bus.uuid
      )
    }
    nodeEquipmentCategories.set(
      bus.uuid,
      bus.explicitRole?.role === 'source' ? 'source' : 'busbar'
    )
    if (!bus.explicitRole) continue
    nodeRoles.set(bus.uuid, bus.explicitRole)
    if (bus.explicitRole.role === 'source') {
      sources.add(bus.uuid)
      sourceSeedVertexList.push(bus.busVertex)
    }
  }

  for (const entry of imgs.values()) {
    let resolvedRole = entry.initialRole
    if (allowMicrogrid && resolvedRole.microgridCandidate && resolvedRole.autoDetected) {
      resolvedRole = {
        role: 'source',
        autoDetected: true,
        sourceTier: 'microgrid',
        microgridCandidate: true
      }
      microgridSourceCount++
    }
    nodeRoles.set(entry.uuid, resolvedRole)

    const ud = isPlainObject(entry.obj.userData) ? entry.obj.userData : {}
    const symbolId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
    const widget = typeof ud.widget === 'string' ? ud.widget.trim() : ''
    const name = typeof entry.obj.name === 'string' ? entry.obj.name.trim() : ''
    const entityId = typeof ud.entityId === 'string' ? ud.entityId.trim() : ''
    const entity = entityId ? entitiesById?.get(entityId) : undefined
    const isJunction = ud.junction === true

    const eqCat = classifyEquipmentCategory(symbolId, name, resolvedRole, isJunction, entity)
    nodeEquipmentCategories.set(entry.uuid, eqCat)

    if (entityId && !isJunction) {
      if (resolvedRole.role === 'passthrough' || resolvedRole.role === 'isolate') {
        pushBucket(entityPrimaryBuckets, entityId, entry.uuid)
      } else if (resolvedRole.role === 'switch') {
        pushBucket(entitySwitchBuckets, entityId, entry.uuid)
      } else if (resolvedRole.role === 'source') {
        pushBucket(entitySourceBuckets, entityId, entry.uuid)
      }
    }

    const { devVertex, portVertices } = entry

    if (resolvedRole.role === 'source') {
      // 接地刀闸铁律二次兜底
      if (!resolvedRole.isGroundingSwitch) {
        sources.add(entry.uuid)
        sourceSeedVertexList.push(devVertex)
      }
      for (let p = 0; p < portVertices.length; p++) {
        addUndirectedEdge(portVertices[p], devVertex, -1)
      }
    } else if (resolvedRole.role === 'passthrough') {
      for (let p = 0; p < portVertices.length; p++) {
        addUndirectedEdge(portVertices[p], devVertex, -1)
      }
    } else if (resolvedRole.role === 'isolate') {
      // isolate 仅允许端口单向汇入自身状态点，出度为 0，绝不跨端口或同口反向传电
      for (let p = 0; p < portVertices.length; p++) {
        addDirectedEdge(portVertices[p], devVertex, -1)
      }
    } else if (resolvedRole.role === 'switch') {
      const switchIdx = switchList.length
      const resolvedSwitchKind =
        resolvedRole.switchKind ?? classifySwitchKind(widget, symbolId, name, entity)
      const meta: TopologySwitchMeta = {
        uuid: entry.uuid,
        name: name || entry.uuid,
        switchKind: resolvedSwitchKind,
        ...(resolvedRole.closedPointId ? { closedPointId: resolvedRole.closedPointId } : {}),
        defaultClosed: resolvedRole.defaultClosed ?? true,
        autoDetected: resolvedRole.autoDetected,
        ...(resolvedRole.isGroundingSwitch || resolvedSwitchKind === 'grounding'
          ? { isGroundingSwitch: true }
          : {})
      }
      switchList.push(meta)
      switches.set(entry.uuid, meta)
      switchIndexByUuid.set(entry.uuid, switchIdx)

      for (let p = 0; p < portVertices.length; p++) {
        addUndirectedEdge(portVertices[p], devVertex, switchIdx)
      }
    }
  }

  // 严格只依据 wire.userData.connections.{start, end} 建立导电连接边
  for (let i = 0; i < wires.length; i++) {
    const { obj: wireObj, uuid: wireUuid, wireVertex } = wires[i]
    nodeEquipmentCategories.set(wireUuid, 'wire')
    const userData = isPlainObject(wireObj.userData) ? wireObj.userData : undefined
    const wireEntityId =
      userData && typeof userData.entityId === 'string' ? userData.entityId.trim() : ''
    if (wireEntityId) {
      pushBucket(entityWireBuckets, wireEntityId, wireUuid)
    }
    const connections = userData && isPlainObject(userData.connections) ? userData.connections : undefined
    if (!connections) continue

    for (const side of ['start', 'end'] as const) {
      const link = connections[side]
      if (!isPlainObject(link)) continue
      const targetId = typeof link.targetId === 'string' ? link.targetId : ''
      if (!targetId || targetId === wireUuid) continue

      if ('portIndex' in link && link.portIndex !== undefined) {
        if ('segmentIndex' in link || 'ratio' in link) continue
        const portIndex = link.portIndex
        if (typeof portIndex !== 'number' || !Number.isInteger(portIndex) || portIndex < 0) continue
        const targetImg = imgs.get(targetId)
        if (!targetImg || portIndex >= targetImg.portVertices.length) continue

        const portVertex = targetImg.portVertices[portIndex]
        const targetRole = nodeRoles.get(targetId)

        if (targetRole?.role === 'isolate') {
          // isolate 端子为单向吸收终点，绝不向同端子其他导线反向导通
          addDirectedEdge(wireVertex, portVertex, -1)
        } else if (targetRole?.role === 'switch' && targetImg.portVertices.length === 1) {
          // 旧版单口开关（如内置 1 口刀闸/接地刀闸）：导线到单端口边同样受开关分合控制，分闸彻底阻断扩散并标记自身断开
          const switchIdx = switchIndexByUuid.get(targetId) ?? -1
          addUndirectedEdge(wireVertex, portVertex, switchIdx)
          const existing = singlePortSwitchWires.get(targetId)
          if (existing) {
            if (!existing.includes(wireVertex)) existing.push(wireVertex)
          } else {
            singlePortSwitchWires.set(targetId, [wireVertex])
          }
        } else {
          addUndirectedEdge(wireVertex, portVertex, -1)
        }
      } else {
        const segIdx = link.segmentIndex
        const ratio = link.ratio
        if (
          typeof segIdx !== 'number' ||
          !Number.isInteger(segIdx) ||
          segIdx < 0 ||
          typeof ratio !== 'number' ||
          !Number.isFinite(ratio) ||
          ratio < 0 ||
          ratio > 1
        ) {
          continue
        }
        const targetBus = buses.get(targetId)
        if (!targetBus) continue
        if (targetBus.segmentCount > 0 && segIdx >= targetBus.segmentCount) continue
        if (targetBus.explicitRole?.role === 'isolate') {
          addDirectedEdge(wireVertex, targetBus.busVertex, -1)
        } else {
          addUndirectedEdge(wireVertex, targetBus.busVertex, -1)
        }
      }
    }
  }

  const vertexCount = vertexKeys.length
  const edgeCount = rawEdges.length
  const headOffset = new Int32Array(vertexCount + 1)

  for (let i = 0; i < edgeCount; i++) {
    headOffset[rawEdges[i].from + 1]++
  }
  for (let v = 0; v < vertexCount; v++) {
    headOffset[v + 1] += headOffset[v]
  }

  const edgeTo = new Int32Array(edgeCount)
  const edgeSwitchIdx = new Int32Array(edgeCount)
  const cursor = new Int32Array(headOffset)

  for (let i = 0; i < edgeCount; i++) {
    const e = rawEdges[i]
    const pos = cursor[e.from]++
    edgeTo[pos] = e.to
    edgeSwitchIdx[pos] = e.switchIdx
  }

  const sourceTier: TopologySourceTier =
    explicitSourceCount > 0
      ? 'explicit'
      : primarySourceCount > 0
        ? 'primary'
        : microgridSourceCount > 0
          ? 'microgrid'
          : 'none'

  const switchTerminalSides = new Map<string, readonly number[]>()
  for (const sw of switchList) {
    const imgEntry = imgs.get(sw.uuid)
    if (!imgEntry) continue
    if (imgEntry.portVertices.length >= 2) {
      switchTerminalSides.set(sw.uuid, [...imgEntry.portVertices])
    } else if (imgEntry.portVertices.length === 1) {
      const extWires = singlePortSwitchWires.get(sw.uuid)
      switchTerminalSides.set(sw.uuid, extWires ? [...extWires] : [...imgEntry.portVertices])
    } else {
      switchTerminalSides.set(sw.uuid, [])
    }
  }

  const entityRepresentativeUuids = new Map<string, readonly string[]>()
  const allEntityKeys = new Set<string>([
    ...entityPrimaryBuckets.keys(),
    ...entitySwitchBuckets.keys(),
    ...entitySourceBuckets.keys(),
    ...entityWireBuckets.keys()
  ])
  for (const entId of allEntityKeys) {
    const reps =
      entityPrimaryBuckets.get(entId) ??
      entitySwitchBuckets.get(entId) ??
      entitySourceBuckets.get(entId) ??
      entityWireBuckets.get(entId) ??
      []
    if (reps.length > 0) {
      entityRepresentativeUuids.set(entId, reps)
    }
  }

  return {
    vertexCount,
    vertexKeys,
    vertexIndexByKey,
    conductiveUuids,
    switches,
    sources,
    sourceTier,
    nodeRoles,
    nodeEquipmentCategories,
    vertexOwnerUuids,
    switchTerminalSides,
    entityRepresentativeUuids,
    _csr: {
      headOffset,
      edgeTo,
      edgeSwitchIdx,
      sourceSeedVertices: Int32Array.from(sourceSeedVertexList),
      switchList,
      switchClosedBuf: new Uint8Array(switchList.length),
      conductiveUuidList,
      conductiveRepVertex: Int32Array.from(conductiveRepVertices),
      visitedBuf: new Uint8Array(vertexCount),
      queueBuf: new Int32Array(vertexCount)
    }
  }
}

function defaultResolveSwitchClosed(sw: TopologySwitchMeta): boolean {
  return sw.defaultClosed
}

/**
 * 基于预分配 Uint8Array 与紧凑整型队列执行多源队列 BFS 带电推演。
 */
export function evaluateEnergization(
  graph: TopologyGraph,
  resolveSwitchClosed: (sw: TopologySwitchMeta) => boolean = defaultResolveSwitchClosed
): EnergizationResult {
  const {
    headOffset,
    edgeTo,
    edgeSwitchIdx,
    sourceSeedVertices,
    switchList,
    switchClosedBuf,
    conductiveUuidList,
    conductiveRepVertex,
    visitedBuf,
    queueBuf
  } = graph._csr

  const switchStates = new Map<string, boolean>()
  for (let i = 0; i < switchList.length; i++) {
    const sw = switchList[i]
    const closed = Boolean(resolveSwitchClosed(sw))
    switchClosedBuf[i] = closed ? 1 : 0
    switchStates.set(sw.uuid, closed)
  }

  const sourceCount = graph.sources.size
  const totalConductiveCount = conductiveUuidList.length
  const energizedUuids = new Set<string>()
  const deEnergizedUuids = new Set<string>()

  if (sourceCount === 0 || totalConductiveCount === 0) {
    for (let i = 0; i < totalConductiveCount; i++) {
      deEnergizedUuids.add(conductiveUuidList[i])
    }
    return {
      energizedUuids,
      deEnergizedUuids,
      switchStates,
      sourceCount,
      energizedCount: 0,
      totalConductiveCount,
      hasSources: sourceCount > 0
    }
  }

  visitedBuf.fill(0)
  let qHead = 0
  let qTail = 0

  for (let i = 0; i < sourceSeedVertices.length; i++) {
    const seed = sourceSeedVertices[i]
    if (visitedBuf[seed] === 0) {
      visitedBuf[seed] = 1
      queueBuf[qTail++] = seed
    }
  }

  while (qHead < qTail) {
    const u = queueBuf[qHead++]
    const start = headOffset[u]
    const end = headOffset[u + 1]
    for (let e = start; e < end; e++) {
      const gateIdx = edgeSwitchIdx[e]
      if (gateIdx >= 0 && switchClosedBuf[gateIdx] === 0) continue
      const v = edgeTo[e]
      if (visitedBuf[v] === 0) {
        visitedBuf[v] = 1
        queueBuf[qTail++] = v
      }
    }
  }

  for (let i = 0; i < totalConductiveCount; i++) {
    const uuid = conductiveUuidList[i]
    if (visitedBuf[conductiveRepVertex[i]] === 1) {
      energizedUuids.add(uuid)
    } else {
      deEnergizedUuids.add(uuid)
    }
  }

  return {
    energizedUuids,
    deEnergizedUuids,
    switchStates,
    sourceCount,
    energizedCount: energizedUuids.size,
    totalConductiveCount,
    hasSources: true
  }
}

/**
 * 查询指定图元 UUID 或设备台账 entityId 当前是否带电。
 * - 若匹配导电图元 UUID，直接返回该导电图元带电态；
 * - 若匹配设备 entityId，按「设备本体(主变/母线/负荷) > 开关本体 > 电源本体 > 导线」代表节点判定；
 * - 若目标在当前拓扑图中无关联导电图元（如全站虚拟汇总实体），默认返回 true 不误作失电处理。
 */
export function isTopologyTargetEnergized(
  graph: TopologyGraph,
  result: EnergizationResult,
  uuidOrEntityId: string
): boolean {
  const key = typeof uuidOrEntityId === 'string' ? uuidOrEntityId.trim() : ''
  if (!key) return true
  if (graph.conductiveUuids.has(key)) {
    return result.energizedUuids.has(key)
  }
  const reps = graph.entityRepresentativeUuids.get(key)
  if (!reps || reps.length === 0) {
    return true
  }
  for (let i = 0; i < reps.length; i++) {
    if (result.energizedUuids.has(reps[i])) return true
  }
  return false
}
