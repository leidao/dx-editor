import type { Entity } from '#core/types'
import type {
  InferredTopologyRole,
  TopologyEquipmentCategory,
  TopologySwitchKind
} from '#core/topology/energizeTypes'
import {
  BOOLEAN_SWITCH_POINT_ID_RE,
  GROUNDING_SWITCH_CODE_RE,
  ISOLATOR_PREFIX_RE,
  ISOLATOR_TOKEN_RE,
  LOAD_BEARING_CATEGORIES,
  LOAD_TERMINAL_SYMBOL_IDS,
  MICROGRID_SOURCE_SYMBOL_IDS,
  MOTOR_SYMBOL_IDS,
  PASSIVE_EQUIPMENT_NAME_RE,
  PASSIVE_NON_SOURCE_SYMBOL_IDS,
  PRIMARY_SOURCE_SYMBOL_IDS,
  REACTIVE_SYMBOL_IDS,
  SWITCH_NAME_KEYWORDS,
  SWITCH_SYMBOL_IDS,
  TRANSFORMER_SYMBOL_IDS,
  VALID_TOPOLOGY_ROLES
} from '#core/topology/roleKeywordSets'

export { BOOLEAN_SWITCH_POINT_ID_RE, VALID_TOPOLOGY_ROLES }

export function isLoadBearingEquipmentCategory(
  category: TopologyEquipmentCategory | undefined
): boolean {
  return category !== undefined && LOAD_BEARING_CATEGORIES.has(category)
}

export function isGroundingSwitchText(symbolId: string, name: string, entityCode = ''): boolean {
  if (symbolId === '接地刀闸') return true
  if (
    name.includes('接地刀闸') ||
    name.includes('接地开关') ||
    name === '地刀' ||
    name.includes('地刀')
  ) {
    return true
  }
  if (
    name.includes('接地') &&
    !name.includes('接地变') &&
    name !== '接地' &&
    !/^(?:保护|工作)?接地(?:网|极|端)?$/.test(name)
  ) {
    return true
  }
  return (
    GROUNDING_SWITCH_CODE_RE.test(name) ||
    (Boolean(entityCode) && GROUNDING_SWITCH_CODE_RE.test(entityCode))
  )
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

  if (
    symbolId === '调节阀' ||
    symbolId === 'starter-water-3way-motor-valve' ||
    symbolId.includes('阀') ||
    name.includes('阀') ||
    kind.includes('阀')
  ) {
    return 'nonElectrical'
  }

  if (
    isGroundingSwitchText(symbolId, name, code) ||
    kind.includes('接地刀闸') ||
    kind.includes('接地开关') ||
    entName.includes('接地刀闸') ||
    entName.includes('地刀')
  ) {
    return 'grounding'
  }

  if (widget === 'breaker' || widget === 'tie') {
    return 'breaker'
  }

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

  return 'breaker'
}

export function classifyEquipmentCategory(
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

export function isTieOrCouplerSwitch(widget: string, symbolId: string, name: string): boolean {
  if (widget === 'tie') return true
  return /(?:母联|分段|联络)/.test(name) || /(?:母联|分段|联络)/.test(symbolId)
}

export function isIsolateDevice(symbolId: string, name: string): boolean {
  if (isGroundingSwitchText(symbolId, name)) return false
  if (symbolId === '接地' || symbolId === '避雷器') return true
  if (name === '接地' || name === '避雷器') return true
  if (name.includes('接地变')) return false
  return /^(?:保护|工作)?接地(?:网|极|端)?$/.test(name) || name.includes('避雷器')
}

export function isSwitchDevice(widget: string, symbolId: string, name: string): boolean {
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

export function isPrimarySourceDevice(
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

export function isMicrogridSourceCandidate(symbolId: string, name: string): boolean {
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
