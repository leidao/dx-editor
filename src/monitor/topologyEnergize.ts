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

export type TopologySwitchMeta = {
  uuid: string
  name: string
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

function isGroundingSwitchText(symbolId: string, name: string): boolean {
  if (symbolId === '接地刀闸') return true
  return name.includes('接地刀闸') || name.includes('接地开关') || name === '地刀'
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
  const grounding = isImg && isGroundingSwitchText(symbolId, name)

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
  if (grounding || isSwitchDevice(widget, symbolId, name)) {
    const defaultClosed =
      grounding || isTieOrCouplerSwitch(widget, symbolId, name) ? false : true
    const closedPointId = resolveClosedPointId(obj, pointsById)
    return {
      role: 'switch',
      autoDetected: true,
      defaultClosed,
      ...(closedPointId ? { closedPointId } : {}),
      sourceTier: 'none',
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
  const vertexIndexByKey = new Map<string, number>()
  const allocVertex = (key: string): number => {
    const idx = vertexKeys.length
    vertexKeys.push(key)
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
          const busVertex = allocVertex(`bus:${uuid}`)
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
          const wireVertex = allocVertex(`wire:${uuid}`)
          registerConductive(uuid, wireVertex)
          wires.push({ obj: node, uuid, wireVertex })
        }
        continue
      }

      if (tag === 'Img') {
        const initialRole = inferRoleInternal(node, pointsById, entitiesById, false)
        if (!initialRole) continue

        const devVertex = allocVertex(`dev:${uuid}`)
        registerConductive(uuid, devVertex)

        const rawPorts =
          isPlainObject(node.userData) && Array.isArray(node.userData.ellipseData)
            ? node.userData.ellipseData
            : []
        const portVertices = new Array<number>(rawPorts.length)
        for (let p = 0; p < rawPorts.length; p++) {
          portVertices[p] = allocVertex(`port:${uuid}:${p}`)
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
  const rawEdges: RawDirectedEdge[] = []

  const addUndirectedEdge = (u: number, v: number, switchIdx = -1) => {
    rawEdges.push({ from: u, to: v, switchIdx })
    rawEdges.push({ from: v, to: u, switchIdx })
  }

  const addDirectedEdge = (from: number, to: number, switchIdx = -1) => {
    rawEdges.push({ from, to, switchIdx })
  }

  let microgridSourceCount = 0

  for (const bus of buses.values()) {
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
      const meta: TopologySwitchMeta = {
        uuid: entry.uuid,
        name: typeof entry.obj.name === 'string' && entry.obj.name.trim() ? entry.obj.name.trim() : entry.uuid,
        ...(resolvedRole.closedPointId ? { closedPointId: resolvedRole.closedPointId } : {}),
        defaultClosed: resolvedRole.defaultClosed ?? true,
        autoDetected: resolvedRole.autoDetected,
        ...(resolvedRole.isGroundingSwitch ? { isGroundingSwitch: true } : {})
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
    const userData = isPlainObject(wireObj.userData) ? wireObj.userData : undefined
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

  return {
    vertexCount,
    vertexKeys,
    vertexIndexByKey,
    conductiveUuids,
    switches,
    sources,
    sourceTier,
    nodeRoles,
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
