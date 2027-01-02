import {
  classifyDecorativeCategory,
  compareDeterministicOrder,
  distancePointToAabb,
  type FlattenedBus,
  type FlattenedDevice,
  type FlattenedTextCandidate,
  type SkippedItem
} from '#core/dsl/serializerModel'
import { isValidDslNodeId, sanitizeDslLabel } from '#core/dsl/textSanitizer'
import { isPlainObject } from '#core/types'

const DSL_RAW_UUID_RE = /^dsl-(?:dev|bus)-\d+-([A-Za-z0-9_-]{1,64})$/
const DSL_LBL_UUID_RE = /^dsl-(?:bus-)?lbl-(?:\d+-)?([A-Za-z0-9_-]*)$/

/**
 * 为已展平的母线与设备分配无冲突确定性 DSL ID，并过滤附属标签（同时回填母线括号电压）。
 */
export function assignNodeIdsAndFilterLabels(
  buses: FlattenedBus[],
  devices: FlattenedDevice[],
  textCandidates: readonly FlattenedTextCandidate[],
  skippedItems: SkippedItem[]
): void {
  buses.sort(compareDeterministicOrder)
  devices.sort(compareDeterministicOrder)

  const rawSlugCounts = new Map<string, number>()
  for (const item of [...buses, ...devices]) {
    const m = DSL_RAW_UUID_RE.exec(item.uuid)
    if (m && isValidDslNodeId(m[1])) {
      rawSlugCounts.set(m[1], (rawSlugCounts.get(m[1]) ?? 0) + 1)
    }
  }
  const usedIds = new Set<string>()
  for (const item of [...buses, ...devices]) {
    const m = DSL_RAW_UUID_RE.exec(item.uuid)
    if (m && isValidDslNodeId(m[1]) && rawSlugCounts.get(m[1]) === 1 && !usedIds.has(m[1])) {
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
        dev.effectiveRole === 'source' ? 'S' : dev.effectiveRole === 'switch' ? 'QF' : 'D'
      let idx = devCounter
      while (usedIds.has(`${prefix}${idx}`)) idx++
      dev.dslId = `${prefix}${idx}`
      usedIds.add(dev.dslId)
      devCounter++
    }
    if (!dev.label) dev.label = dev.dslId
  }

  const busByDslId = new Map<string, FlattenedBus>(buses.map(b => [b.dslId, b]))
  for (const txt of textCandidates) {
    const trimmedText = txt.text.trim()
    if (!trimmedText && !txt.hasBindingsOrWidget) continue

    const isDslGeneratedLabel =
      txt.uuid.startsWith('dsl-lbl-') || txt.uuid.startsWith('dsl-bus-lbl-')
    if (isDslGeneratedLabel && !txt.hasBindingsOrWidget) {
      const targetSlug = DSL_LBL_UUID_RE.exec(txt.uuid)?.[1]
      const matchedBus = targetSlug ? busByDslId.get(targetSlug) : undefined
      if (matchedBus && !matchedBus.voltage) {
        const prefix = `${matchedBus.rawName} (`
        if (trimmedText.startsWith(prefix) && trimmedText.endsWith(')')) {
          const innerV = trimmedText.slice(prefix.length, -1).trim()
          if (innerV) matchedBus.voltage = sanitizeDslLabel(innerV, 24) || undefined
        }
      }
      continue
    }

    if (!txt.hasBindingsOrWidget) {
      let affiliated = false
      const normalizedTxt = trimmedText.replace(/\s+/g, ' ')
      for (const dev of devices) {
        const devNameNorm = dev.rawName.replace(/\s+/g, ' ')
        if (devNameNorm && (normalizedTxt === devNameNorm || normalizedTxt === dev.label)) {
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
          const withVolt = bus.voltage ? `${busNameNorm} (${bus.voltage})` : ''
          if (
            busNameNorm &&
            (normalizedTxt === busNameNorm ||
              normalizedTxt === bus.label ||
              (withVolt && normalizedTxt === withVolt))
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
}
