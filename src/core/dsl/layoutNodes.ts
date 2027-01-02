import { buildPlacedDevice } from '#core/dsl/layoutDeviceGeom'
import {
  BUS_COLOR,
  BUS_FONT_SIZE,
  BUS_LABEL_COLOR,
  DEVICE_FONT_SIZE,
  LABEL_COLOR,
  LABEL_FONT_FAMILY,
  makeDeterministicUuid,
  snap10,
  snapUp10,
  type CouplerPlacementInfo,
  type LayoutItem,
  type PlacedBus,
  type PlacedDevice
} from '#core/dsl/layoutModel'
import type { ParsedDslAst, QuarterTurns } from '#core/dsl/types'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import { round3 } from '#core/symbol/imageSafety'
import type { IObject } from '#core/types'

export type InstantiatedNodesResult = {
  children: IObject[]
  nodeUuidById: Record<string, string>
  placedDevices: Map<string, PlacedDevice>
  nextUuidSeq: number
}

/**
 * 实例化全部母线、设备图元与旁注文字标签（严格保持确定性 UUID 递增序号）。
 */
export function instantiateBusesAndDevices(
  ast: ParsedDslAst,
  couplerIds: ReadonlySet<string>,
  tierById: ReadonlyMap<string, number>,
  itemByNodeId: ReadonlyMap<string, LayoutItem>,
  itemCoord: ReadonlyMap<string, number>,
  busSpanMap: Map<string, PlacedBus>,
  couplerPlacementInfo: readonly CouplerPlacementInfo[],
  tierPrimaryCoord: readonly number[],
  turnsByDeviceId: ReadonlyMap<string, QuarterTurns>,
  defByDeviceId: ReadonlyMap<string, CoreSymbolDef>
): InstantiatedNodesResult {
  const dir = ast.direction
  let uuidSeq = 1
  const nodeUuidById: Record<string, string> = {}
  const placedDevices = new Map<string, PlacedDevice>()
  const children: IObject[] = []

  for (const bus of ast.buses) {
    const placed = busSpanMap.get(bus.id)!
    const busUuid = makeDeterministicUuid('dsl-bus', uuidSeq++, bus.id)
    const t = tierById.get(bus.id) ?? 0
    placed.uuid = busUuid
    placed.fixedCoord = tierPrimaryCoord[t]
    nodeUuidById[bus.id] = busUuid

    const spanLen = round3(placed.spanEnd - placed.spanStart)
    const linePos: [number, number] =
      dir === 'tb' ? [placed.spanStart, placed.fixedCoord] : [placed.fixedCoord, placed.spanStart]
    const linePoints: [number, number][] =
      dir === 'tb'
        ? [
            [0, 0],
            [spanLen, 0]
          ]
        : [
            [0, 0],
            [0, spanLen]
          ]

    children.push({
      tag: 'Line',
      uuid: busUuid,
      name: bus.label,
      index: 1,
      position: linePos,
      scale: [1, 1],
      rotate: 0,
      points: linePoints,
      style: {
        strokeStyle: BUS_COLOR,
        lineWidth: 7,
        lineCap: 'round'
      },
      hoverStyle: {},
      selectStyle: {},
      userData: {
        role: 'busbar'
      }
    })

    const displayBusText =
      bus.voltage && !bus.label.toLowerCase().includes(bus.voltage.toLowerCase())
        ? `${bus.label} (${bus.voltage})`
        : bus.label

    const lblUuid = makeDeterministicUuid('dsl-lbl', uuidSeq++, bus.id)
    if (dir === 'tb') {
      const isRightSideOfTie = ast.ties.some(tie => tie.busBId === bus.id && tie.busAId !== bus.id)
      const lblX = isRightSideOfTie ? placed.spanEnd : placed.spanStart
      const lblAlign = isRightSideOfTie ? 'right' : 'left'
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${bus.label}标签`,
        index: 4,
        position: [lblX, snap10(placed.fixedCoord - 20)],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: displayBusText,
        style: {
          fontSize: BUS_FONT_SIZE,
          fontWeight: 700,
          fillStyle: BUS_LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: lblAlign,
          textBaseline: 'bottom'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    } else {
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${bus.label}标签`,
        index: 4,
        position: [placed.fixedCoord, snap10(placed.spanStart - 20)],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: displayBusText,
        style: {
          fontSize: BUS_FONT_SIZE,
          fontWeight: 700,
          fillStyle: BUS_LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'center',
          textBaseline: 'bottom'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    }
  }

  const couplerCoordById = new Map<string, number>()
  for (const info of couplerPlacementInfo) {
    couplerCoordById.set(info.couplerDecl.id, info.couplerCoord)
  }

  for (const dev of ast.devices) {
    const devUuid = makeDeterministicUuid('dsl-dev', uuidSeq++, dev.id)
    nodeUuidById[dev.id] = devUuid
    const def = defByDeviceId.get(dev.id)!
    const turns = turnsByDeviceId.get(dev.id)!
    const isCoupler = couplerIds.has(dev.id)
    const t = tierById.get(dev.id) ?? 0
    const primary = tierPrimaryCoord[t]
    const cross = isCoupler
      ? (couplerCoordById.get(dev.id) ?? 300)
      : (itemCoord.get(itemByNodeId.get(dev.id)!.itemId) ?? 160)

    const cx = dir === 'tb' ? cross : primary
    const cy = dir === 'tb' ? primary : cross

    const placed = buildPlacedDevice(dev, devUuid, def, cx, cy, turns, isCoupler)
    placedDevices.set(dev.id, placed)

    const userData: Record<string, unknown> = {
      symbolId: def.id,
      portSize: [...def.baseSize],
      ellipseData: placed.ellipseData
    }
    if (dev.topologyRole) {
      userData.topologyRole = { ...dev.topologyRole }
    }

    children.push({
      tag: 'Img',
      uuid: devUuid,
      name: dev.label,
      index: 2,
      position: placed.position,
      offset: [0, 0],
      size: [...def.baseSize],
      scale: [1, 1],
      rotate: placed.rotateRad,
      src: def.svgSrc,
      style: {},
      hoverStyle: {},
      selectStyle: {},
      userData
    })

    const lblUuid = makeDeterministicUuid('dsl-lbl', uuidSeq++, dev.id)
    if (isCoupler && dir === 'tb') {
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${dev.label}标签`,
        index: 4,
        position: [cx, snap10(Math.floor(placed.bounds.minY) - 18)],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: dev.label,
        style: {
          fontSize: DEVICE_FONT_SIZE,
          fontWeight: 600,
          fillStyle: LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'center',
          textBaseline: 'bottom'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    } else if (dir === 'tb') {
      const labelX = snapUp10(placed.bounds.maxX + 10)
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${dev.label}标签`,
        index: 4,
        position: [labelX, cy],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: dev.label,
        style: {
          fontSize: DEVICE_FONT_SIZE,
          fontWeight: 600,
          fillStyle: LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'left',
          textBaseline: 'middle'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    } else {
      const labelY = snapUp10(placed.bounds.maxY + 18)
      children.push({
        tag: 'Text',
        uuid: lblUuid,
        name: `${dev.label}标签`,
        index: 4,
        position: [cx, labelY],
        offset: [0, 0],
        scale: [1, 1],
        rotate: 0,
        text: dev.label,
        style: {
          fontSize: DEVICE_FONT_SIZE,
          fontWeight: 600,
          fillStyle: LABEL_COLOR,
          fontFamily: LABEL_FONT_FAMILY,
          textAlign: 'center',
          textBaseline: 'middle'
        },
        hoverStyle: {},
        selectStyle: {},
        userData: {}
      })
    }
  }

  return { children, nodeUuidById, placedDevices, nextUuidSeq: uuidSeq }
}
