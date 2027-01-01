import { encodeCsvWithBom } from '#core/delivery/csvSafe'
import { buildCustomSymbolsMap, selectTargetPages } from '#core/delivery/deliveryTypes'
import { expandWirelistNetGroups, type RawNetGroup } from '#core/delivery/wirelistExpand'
import {
  collectVisibleWirelistNodes,
  compareLex,
  formatNetCode,
  getCustomWireName,
  isBusbarLink,
  isPortLink,
  OPEN_ENDED_TERMINAL_LABEL,
  resolveBusbarDisplayName,
  resolveDeviceDisplayName,
  resolveDevicePortName,
  WIRELIST_CSV_HEADERS,
  type TerminalLeaf,
  type WirelistConnectionType,
  type WirelistExtractOptions,
  type WirelistExtractResult,
  type WirelistRow
} from '#core/delivery/wirelistHelpers'
import { DisjointSet } from '#core/topology/disjointSet'
import { isEffectiveBusbar } from '#core/topology/lineRole'
import { getSymbolPorts, isPlainObject, type Drawing, type Entity } from '#core/types'

export {
  OPEN_ENDED_TERMINAL_LABEL,
  resolveDevicePortName,
  WIRELIST_CSV_HEADERS,
  type WirelistConnectionType,
  type WirelistExtractOptions,
  type WirelistExtractResult,
  type WirelistRow
}

export function extractDrawingWirelist(
  drawingInput: Drawing,
  options: WirelistExtractOptions = {}
): WirelistExtractResult {
  const { scope = 'all', alreadyNormalized = false } = options
  const doc =
    !alreadyNormalized && options.normalizeDrawing
      ? options.normalizeDrawing(drawingInput)
      : drawingInput
  const { project } = doc
  const targetPages = selectTargetPages(doc, scope, options.activePageId)
  const customById = buildCustomSymbolsMap(
    targetPages,
    options.customSymbols,
    options.extractEmbeddedSymbols
  )
  const entitiesById = new Map<string, Entity>(project.entities.map(ent => [ent.id, ent]))

  const allRows: WirelistRow[] = []
  let globalNetSeq = 0
  let openEndedCount = 0

  for (const page of targetPages) {
    const { wires, junctions, targetsByUuid } = collectVisibleWirelistNodes(page.children)
    if (wires.length === 0) continue

    wires.sort((a, b) => compareLex(String(a.uuid), String(b.uuid)))
    junctions.sort((a, b) => compareLex(String(a.uuid), String(b.uuid)))

    const junctionIdxByUuid = new Map<string, number>()
    junctions.forEach((j, idx) => junctionIdxByUuid.set(j.uuid, idx))

    const dsu = new DisjointSet(wires.length + junctions.length)
    const wireTerminalLeaves: TerminalLeaf[][] = Array.from({ length: wires.length }, () => [])
    const wireDanglingEnds = new Array<number>(wires.length).fill(0)
    const wireDanglingNames: string[][] = Array.from({ length: wires.length }, () => [])
    const junctionDegree = new Array<number>(junctions.length).fill(0)

    for (let wIdx = 0; wIdx < wires.length; wIdx++) {
      const wire = wires[wIdx]
      const wireHasGeometry = Array.isArray(wire.points) && wire.points.length >= 2
      const conns = isPlainObject(wire.userData?.connections) ? wire.userData.connections : {}

      for (const side of ['start', 'end'] as const) {
        const link = conns[side]
        if (!link || !isPlainObject(link)) {
          wireDanglingEnds[wIdx] += 1
          continue
        }
        const targetId = typeof link.targetId === 'string' ? link.targetId : ''
        if (!targetId || (wireHasGeometry && targetId === wire.uuid)) {
          wireDanglingEnds[wIdx] += 1
          continue
        }
        const target = targetsByUuid.get(targetId)
        if (!target) {
          wireDanglingEnds[wIdx] += 1
          continue
        }

        if (target.tag === 'Img' && target.userData?.junction === true) {
          const jPorts = getSymbolPorts(target)
          const validJuncLink =
            !wireHasGeometry ||
            (isPortLink(link) &&
              link.portIndex < jPorts.length &&
              Number.isFinite(jPorts[link.portIndex]?.x) &&
              Number.isFinite(jPorts[link.portIndex]?.y))
          const jIdx = validJuncLink ? junctionIdxByUuid.get(target.uuid) : undefined
          if (jIdx !== undefined) {
            dsu.union(wIdx, wires.length + jIdx)
            junctionDegree[jIdx] += 1
          } else {
            wireDanglingEnds[wIdx] += 1
          }
          continue
        }

        const targetPorts = target.tag === 'Img' ? getSymbolPorts(target) : []
        if (
          target.tag === 'Img' &&
          isPortLink(link) &&
          link.portIndex < targetPorts.length &&
          (!wireHasGeometry ||
            (Number.isFinite(targetPorts[link.portIndex]?.x) &&
              Number.isFinite(targetPorts[link.portIndex]?.y)))
        ) {
          const { name: deviceName, voltage } = resolveDeviceDisplayName(
            target,
            entitiesById,
            customById,
            options.resolveBuiltinSymbol
          )
          const portName = resolveDevicePortName(
            target,
            link.portIndex,
            customById,
            options.resolveBuiltinSymbol
          )
          wireTerminalLeaves[wIdx].push({
            kind: 'device',
            uniqueKey: `dev:${target.uuid}:${link.portIndex}`,
            deviceName,
            portName,
            sortKey: `${deviceName}:${portName}`,
            voltage
          })
          continue
        }

        if (
          target.tag === 'Line' &&
          isEffectiveBusbar(target) &&
          isBusbarLink(link) &&
          Array.isArray(target.points) &&
          link.segmentIndex + 1 < target.points.length
        ) {
          const { name: busName, voltage } = resolveBusbarDisplayName(target, entitiesById)
          wireTerminalLeaves[wIdx].push({
            kind: 'busbar',
            uniqueKey: `bus:${target.uuid}`,
            deviceName: busName,
            portName: '母线排',
            sortKey: `${busName}:母线排`,
            voltage
          })
          continue
        }

        wireDanglingEnds[wIdx] += 1
      }

      const customDanglingName = wireDanglingEnds[wIdx] > 0 ? getCustomWireName(wire) : ''
      if (customDanglingName) {
        for (let k = 0; k < wireDanglingEnds[wIdx]; k++) {
          wireDanglingNames[wIdx].push(customDanglingName)
        }
      }
    }

    const netGroups = new Map<number, RawNetGroup>()
    for (let wIdx = 0; wIdx < wires.length; wIdx++) {
      const root = dsu.find(wIdx)
      let grp = netGroups.get(root)
      if (!grp) {
        grp = {
          wires: [],
          terminalsByKey: new Map(),
          rawEndpointCount: 0,
          danglingEnds: 0,
          danglingWireNames: []
        }
        netGroups.set(root, grp)
      }
      grp.wires.push(wires[wIdx])
      grp.danglingEnds += wireDanglingEnds[wIdx]
      grp.danglingWireNames.push(...wireDanglingNames[wIdx])
      for (const leaf of wireTerminalLeaves[wIdx]) {
        grp.rawEndpointCount += 1
        if (!grp.terminalsByKey.has(leaf.uniqueKey)) grp.terminalsByKey.set(leaf.uniqueKey, leaf)
      }
    }

    for (let jIdx = 0; jIdx < junctions.length; jIdx++) {
      if (junctionDegree[jIdx] === 1) {
        const grp = netGroups.get(dsu.find(wires.length + jIdx))
        if (grp) grp.danglingEnds += 1
      }
    }

    const { stagedNets, pageOpenEnds } = expandWirelistNetGroups(page.name, netGroups.values())
    openEndedCount += pageOpenEnds
    for (const net of stagedNets) {
      globalNetSeq += 1
      const netId = formatNetCode(globalNetSeq)
      for (const r of net.rows) allRows.push({ netId, ...r })
    }
  }

  return {
    rows: allRows,
    netCount: globalNetSeq,
    openEndedCount,
    hasWires: allRows.length > 0
  }
}

export function encodeWirelistCsv(result: WirelistExtractResult): string {
  return encodeCsvWithBom(
    WIRELIST_CSV_HEADERS,
    result.rows.map(r => [
      r.netId,
      r.pageName,
      r.connectionType,
      r.fromDevice,
      r.fromPort,
      r.toDevice,
      r.toPort,
      r.cableType,
      r.remark
    ])
  )
}
