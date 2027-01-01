import type { IObject } from '#core/types'

export interface WireLinkRecord {
  readonly rawConnectionsRef: unknown
  readonly devices: readonly string[]
  readonly busbars: readonly string[]
}

export interface WireReverseTables {
  readonly wiresByDevice: Map<string, Set<string>>
  readonly wiresByBusbar: Map<string, Set<string>>
  readonly linksByWire: Map<string, WireLinkRecord>
}

function extractWireLinks(record: IObject): WireLinkRecord | null {
  if (record.tag !== 'Line') return null
  const rawConnections = record.userData?.connections
  if (!rawConnections || typeof rawConnections !== 'object' || Array.isArray(rawConnections)) {
    return null
  }
  const connObj = rawConnections as Record<string, unknown>
  const devices: string[] = []
  const busbars: string[] = []
  for (const side of ['start', 'end'] as const) {
    const raw = connObj[side]
    if (!raw || typeof raw !== 'object') continue
    const link = raw as Record<string, unknown>
    if (typeof link.targetId !== 'string' || link.targetId.length === 0) continue
    if (typeof link.portIndex === 'number' && Number.isInteger(link.portIndex) && link.portIndex >= 0) {
      if (!devices.includes(link.targetId)) devices.push(link.targetId)
    } else if (
      typeof link.segmentIndex === 'number' &&
      Number.isInteger(link.segmentIndex) &&
      link.segmentIndex >= 0 &&
      typeof link.ratio === 'number' &&
      Number.isFinite(link.ratio) &&
      link.ratio >= 0 &&
      link.ratio <= 1
    ) {
      if (!busbars.includes(link.targetId)) busbars.push(link.targetId)
    }
  }
  if (devices.length === 0 && busbars.length === 0) return null
  return { rawConnectionsRef: rawConnections, devices, busbars }
}

function addReverseLink(map: Map<string, Set<string>>, targetId: string, wireId: string): void {
  let set = map.get(targetId)
  if (!set) {
    set = new Set<string>()
    map.set(targetId, set)
  }
  set.add(wireId)
}

function removeReverseLink(map: Map<string, Set<string>>, targetId: string, wireId: string): void {
  const set = map.get(targetId)
  if (!set) return
  set.delete(wireId)
  if (set.size === 0) map.delete(targetId)
}

export function unlinkWire(tables: WireReverseTables, wireId: string): void {
  const prev = tables.linksByWire.get(wireId)
  if (!prev) return
  for (const devId of prev.devices) removeReverseLink(tables.wiresByDevice, devId, wireId)
  for (const busId of prev.busbars) removeReverseLink(tables.wiresByBusbar, busId, wireId)
  tables.linksByWire.delete(wireId)
}

/** O(1) 增量同步单条图元的导线反向索引（connections 引用未变时零开销跳过） */
export function syncWireLinkForRecord(
  tables: WireReverseTables,
  wireId: string,
  record: IObject
): void {
  const prev = tables.linksByWire.get(wireId)
  if (record.tag !== 'Line' && !prev) return
  const rawConn = record.tag === 'Line' ? record.userData?.connections : undefined
  if (prev && prev.rawConnectionsRef === rawConn) return
  if (prev) unlinkWire(tables, wireId)
  const next = extractWireLinks(record)
  if (!next) return
  tables.linksByWire.set(wireId, next)
  for (const devId of next.devices) addReverseLink(tables.wiresByDevice, devId, wireId)
  for (const busId of next.busbars) addReverseLink(tables.wiresByBusbar, busId, wireId)
}
