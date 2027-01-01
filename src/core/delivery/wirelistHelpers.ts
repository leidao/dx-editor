import type {
  DeliveryPageScope,
  DeliverySymbolResolvers,
  SymbolDefMeta
} from '#core/delivery/deliveryTypes'
import { getEffectiveLineRole, isEffectiveBusbar } from '#core/topology/lineRole'
import { getSymbolPorts, isPlainObject, type Entity, type IObject, type PortCarrier } from '#core/types'

export type WirelistConnectionType = '直连' | 'T接分支' | '悬空'

export type WirelistRow = {
  netId: string
  pageName: string
  connectionType: WirelistConnectionType
  fromDevice: string
  fromPort: string
  toDevice: string
  toPort: string
  cableType: string
  remark: string
  openEnded: boolean
}

export type WirelistExtractOptions = DeliverySymbolResolvers & {
  scope?: DeliveryPageScope
  activePageId?: string
  customSymbols?: readonly SymbolDefMeta[]
  alreadyNormalized?: boolean
}

export type WirelistExtractResult = {
  rows: WirelistRow[]
  netCount: number
  openEndedCount: number
  hasWires: boolean
}

export const WIRELIST_CSV_HEADERS = [
  '导线/网络号',
  '所在页面',
  '连接类型',
  '起点设备',
  '起点端口',
  '终点设备',
  '终点端口',
  '线缆/母线类型',
  '备注'
] as const

export const OPEN_ENDED_TERMINAL_LABEL = '未连接（悬空）'

export type TerminalLeaf = {
  kind: 'device' | 'busbar'
  uniqueKey: string
  deviceName: string
  portName: string
  sortKey: string
  voltage: string
}

export type PortLink = { targetId: string; portIndex: number }
export type BusbarLink = { targetId: string; segmentIndex: number; ratio: number }

const VOLTAGE_TOKEN_RE = /(\d+(?:\.\d+)?\s*(?:kV|V|MV))\b/i

export function compareLex(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function extractVoltageToken(text: string): string {
  const m = VOLTAGE_TOKEN_RE.exec(text)
  return m ? m[1].replace(/\s+/g, ' ').trim() : ''
}

export function resolveBusbarDisplayName(
  bus: IObject,
  entitiesById: Map<string, Entity>
): { name: string; voltage: string } {
  const entId = typeof bus.userData?.entityId === 'string' ? bus.userData.entityId : ''
  const ent = entId ? entitiesById.get(entId) : undefined
  const rawName = String(bus.name || '').replace(/\s+/g, ' ').trim()
  const baseName = rawName || ent?.name?.trim() || `母线(${String(bus.uuid ?? '').slice(0, 6)})`
  const name = ent?.code && !baseName.includes(ent.code) ? `${ent.code} · ${baseName}` : baseName
  const voltage =
    (ent?.voltage && ent.voltage !== '—' ? ent.voltage.trim() : '') || extractVoltageToken(baseName)
  return { name, voltage }
}

export function resolveDeviceDisplayName(
  dev: IObject,
  entitiesById: Map<string, Entity>,
  customById: Map<string, SymbolDefMeta>,
  resolveBuiltinSymbol?: (id: string) => SymbolDefMeta | undefined
): { name: string; voltage: string } {
  const entId = typeof dev.userData?.entityId === 'string' ? dev.userData.entityId : ''
  const ent = entId ? entitiesById.get(entId) : undefined
  const rawSymId = typeof dev.userData?.symbolId === 'string' ? dev.userData.symbolId.trim() : ''
  const symName =
    (rawSymId && (resolveBuiltinSymbol?.(rawSymId)?.name ?? customById.get(rawSymId)?.name)) || ''
  const rawName = String(dev.name || '').replace(/\s+/g, ' ').trim()
  const baseName =
    rawName && rawName !== 'Img' && rawName !== '图元'
      ? rawName
      : ent?.name?.trim() || symName || `设备(${String(dev.uuid ?? '').slice(0, 6)})`
  const name = ent?.code && !baseName.includes(ent.code) ? `${ent.code} · ${baseName}` : baseName
  const voltage =
    (ent?.voltage && ent.voltage !== '—' ? ent.voltage.trim() : '') || extractVoltageToken(baseName)
  return { name, voltage }
}

export function resolveDevicePortName(
  dev: PortCarrier,
  portIndex: number,
  customById?: Map<string, SymbolDefMeta>,
  resolveBuiltinSymbol?: (id: string) => SymbolDefMeta | undefined
): string {
  const rawPorts = getSymbolPorts(dev)
  const instancePortName =
    typeof rawPorts[portIndex]?.name === 'string' ? rawPorts[portIndex].name.trim() : ''
  if (instancePortName) return instancePortName

  const symbolId = typeof dev?.userData?.symbolId === 'string' ? dev.userData.symbolId.trim() : ''
  if (symbolId) {
    const builtinPortName = resolveBuiltinSymbol?.(symbolId)?.ports?.[portIndex]?.name?.trim()
    if (builtinPortName) return builtinPortName
    const customPortName = customById?.get(symbolId)?.ports?.[portIndex]?.name?.trim()
    if (customPortName) return customPortName
  }

  return `P${portIndex + 1}`
}

export function getCustomWireName(wire: IObject): string {
  if (typeof wire.name !== 'string') return ''
  const trimmed = wire.name.trim()
  if (
    !trimmed ||
    trimmed === '导线' ||
    trimmed === '线段' ||
    trimmed === 'Line' ||
    trimmed.startsWith('导线 · ')
  ) {
    return ''
  }
  return wire.name
}

export function formatNetCode(seq: number): string {
  return `NET-${String(seq).padStart(2, '0')}`
}

export function inferCableType(terminals: readonly TerminalLeaf[], hasBusbar: boolean): string {
  const voltage = terminals.map(t => t.voltage).find(Boolean) || ''
  if (hasBusbar) {
    return voltage ? `${voltage} 母线引线` : '母线引线'
  }
  return voltage ? `${voltage} 一次连接线` : '一次导线'
}

export function isPortLink(link: unknown): link is PortLink {
  if (!isPlainObject(link)) return false
  return (
    typeof link.targetId === 'string' &&
    typeof link.portIndex === 'number' &&
    Number.isInteger(link.portIndex) &&
    link.portIndex >= 0 &&
    !('segmentIndex' in link) &&
    !('ratio' in link)
  )
}

export function isBusbarLink(link: unknown): link is BusbarLink {
  if (!isPlainObject(link)) return false
  return (
    typeof link.targetId === 'string' &&
    typeof link.segmentIndex === 'number' &&
    Number.isInteger(link.segmentIndex) &&
    link.segmentIndex >= 0 &&
    typeof link.ratio === 'number' &&
    Number.isFinite(link.ratio) &&
    link.ratio >= 0 &&
    link.ratio <= 1
  )
}

/**
 * 纯 JSON 收集页面中可见的导线、显式连接点与连接目标（与 buildExportNodes 可见性过滤规则一致，零 DOM 依赖）。
 */
export function collectVisibleWirelistNodes(items: readonly IObject[]) {
  const wires: IObject[] = []
  const junctions: IObject[] = []
  const targetsByUuid = new Map<string, IObject>()

  const walk = (list: readonly IObject[], inLabel: boolean, parentVisible: boolean) => {
    if (!Array.isArray(list)) return
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const visible = parentVisible && item.visible !== false && item.style?.globalAlpha !== 0
      if (!visible && !inLabel) continue

      if (item.tag === 'Group' || item.tag === 'Box') {
        if (Array.isArray(item.children) && item.children.length > 0) {
          walk(item.children, inLabel || item.tag === 'Box', visible)
        }
        continue
      }

      const uuid = typeof item.uuid === 'string' ? item.uuid : ''
      if (!uuid) continue

      if (item.tag === 'Img') {
        targetsByUuid.set(uuid, item)
        if (item.userData?.junction === true) {
          junctions.push(item)
        }
      } else if (item.tag === 'Line') {
        const role = getEffectiveLineRole(item)
        if (role === 'busbar' && isEffectiveBusbar(item)) {
          targetsByUuid.set(uuid, item)
        } else if (role === 'wire') {
          wires.push(item)
        }
      }
    }
  }

  walk(items, false, true)
  return { wires, junctions, targetsByUuid }
}
