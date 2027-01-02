import {
  formatRoleBracket,
  formatSymbolTypeToken,
  readExplicitTopologyRole,
  type FlattenedDevice,
  type WorldAabb
} from '#core/dsl/serializerModel'
import { sanitizeDslLabel } from '#core/dsl/textSanitizer'
import { getBuiltinSymbolById, type CoreSymbolDef } from '#core/symbol/catalog'
import { inferTopologyRole } from '#core/topology/topologyEnergize'
import {
  getSymbolPorts,
  isPlainObject,
  type IObject,
  type Point,
  type Project,
  type TopologyRoleKind
} from '#core/types'

export function inferFallbackBuiltinSymbolId(node: IObject): string {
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

export function buildFlattenedDevice(
  node: IObject,
  uuid: string,
  aabb: WorldAabb,
  referencedTargetUuids: ReadonlySet<string>,
  customById: ReadonlyMap<string, CoreSymbolDef>,
  explicitCustomIds: ReadonlySet<string>,
  project: Project | undefined,
  pointsById: ReadonlyMap<string, Point> | undefined
): FlattenedDevice | 'decorative_bitmap' {
  const ud = isPlainObject(node.userData) ? node.userData : {}
  const rawSymId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
  const rawPorts = getSymbolPorts(node)
  const src =
    typeof node.src === 'string'
      ? node.src
      : typeof node.style?.src === 'string'
        ? node.style.src
        : ''
  const isBitmapWithoutPorts =
    !rawSymId &&
    !ud.widget &&
    rawPorts.length === 0 &&
    !referencedTargetUuids.has(uuid) &&
    /^data:image\/(?:png|jpeg|gif|webp)\b/i.test(src)
  if (isBitmapWithoutPorts) return 'decorative_bitmap'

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
    if (defPortCount === 0 && fbDef) defPortCount = fbDef.ports.length
  }

  const rawName = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : ''
  const explicitRole = readExplicitTopologyRole(node)
  const strippedNode: IObject = explicitRole
    ? { ...node, userData: { ...ud, topologyRole: undefined } }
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

  return {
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
  }
}
