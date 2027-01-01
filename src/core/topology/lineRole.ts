export type LineRole = 'wire' | 'busbar' | 'drawing'

export type LineRoleCarrier = {
  readonly tag?: string
  readonly name?: string
  readonly hittable?: boolean
  readonly userData?: { readonly role?: unknown } | null
}

/**
 * 读取线条原始声明角色（未显式设置 userData.role 时，兼容旧版按名称『母线』回退）。
 */
export function getRawLineRole(line: LineRoleCarrier | null | undefined): LineRole {
  const role = line?.userData?.role
  if (role === 'drawing' || role === 'busbar' || role === 'wire') return role
  return line?.name === '母线' ? 'busbar' : 'wire'
}

/**
 * 全局唯一有效母线判定规则：
 * 一条线段被视为有效母线，当且仅当其原始角色为 'busbar' 且 hittable !== false。
 * 历史存档中标了 role: 'busbar' 但 hittable: false 的装饰线自动排除，无需篡改旧存档。
 */
export function isEffectiveBusbar(node: LineRoleCarrier | null | undefined): boolean {
  if (!node) return false
  if (node.tag !== undefined && node.tag !== 'Line') return false
  if (node.hittable === false) return false
  return getRawLineRole(node) === 'busbar'
}

/**
 * 获取用于吸附、拓扑、带电推演和清单提取的有效线条角色：
 * 若原始角色为 'busbar' 但 hittable === false，按非导电装饰线 'drawing' 处理，严禁误降级为 'wire'。
 */
export function getEffectiveLineRole(line: LineRoleCarrier | null | undefined): LineRole {
  const raw = getRawLineRole(line)
  if (raw === 'busbar' && line?.hittable === false) return 'drawing'
  return raw
}
