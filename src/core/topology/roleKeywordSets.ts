import type { TopologyRoleKind } from '#core/types'
import type { TopologyEquipmentCategory } from '#core/topology/energizeTypes'

export const VALID_TOPOLOGY_ROLES = new Set<TopologyRoleKind>([
  'source',
  'switch',
  'passthrough',
  'isolate'
])

export const SWITCH_SYMBOL_IDS = new Set<string>([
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

export const SWITCH_NAME_KEYWORDS = [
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

export const PRIMARY_SOURCE_SYMBOL_IDS = new Set<string>(['电源', '发电机', '柴发机组', '光伏电源'])

export const PASSIVE_NON_SOURCE_SYMBOL_IDS = new Set<string>([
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

export const PASSIVE_EQUIPMENT_NAME_RE =
  /(?:互感器|\bPT\b|\bVT\b|\bTV\b|\bCT\b|变压器|主变|站用变|箱变|电抗器|电容器|消弧线圈|电表|继电器)/i

export const MICROGRID_SOURCE_SYMBOL_IDS = new Set<string>([
  '光伏阵列',
  '风电机组',
  '储能电池簇',
  '储能变流器',
  '电池'
])

export const BOOLEAN_SWITCH_POINT_ID_RE =
  /(?:^|[-_.:])(closed|close|breaker|tie|switch|hv|mv|lv|pos|status|state)$/i

export const GROUNDING_SWITCH_CODE_RE = /(?:^|[^A-Za-z0-9])(?:QSG|ES|JN)\d*(?:$|[^A-Za-z0-9])/i
export const ISOLATOR_PREFIX_RE = /^(?:QS|DS)(?:\d+|\b)/i
export const ISOLATOR_TOKEN_RE = /(?:^|[^A-Za-z0-9])(?:QS|DS)\d+(?:$|[^A-Za-z0-9])/i

export const TRANSFORMER_SYMBOL_IDS = new Set<string>([
  '两卷变',
  '三卷变',
  '双绕组变压器',
  '三绕组变压器',
  '站用变',
  '接地变',
  '隔离变压器',
  '升压箱变'
])

export const MOTOR_SYMBOL_IDS = new Set<string>(['电动机', '离心泵', '离心风机', '压缩机', '变频器'])
export const REACTIVE_SYMBOL_IDS = new Set<string>(['电容器', '电抗器', '消弧线圈'])

export const LOAD_TERMINAL_SYMBOL_IDS = new Set<string>([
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

export const LOAD_BEARING_CATEGORIES = new Set<TopologyEquipmentCategory>([
  'source',
  'transformer',
  'motor',
  'reactive',
  'load'
])
