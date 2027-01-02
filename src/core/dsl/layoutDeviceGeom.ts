import type { PlacedDevice, PlacedPort } from '#core/dsl/layoutModel'
import type { DslDeviceDecl, DslDirection, PortDir, QuarterTurns } from '#core/dsl/types'
import {
  getBuiltinSymbolById,
  isLegacyCoreBuiltinSymbolId,
  type CoreSymbolDef
} from '#core/symbol/catalog'
import { isSafeEmbeddedImageSrc, round3 } from '#core/symbol/imageSafety'

const CLOCKWISE_DIRS: readonly PortDir[] = ['up', 'right', 'down', 'left']

/** 图元内含正立文字/标识，横向排版时保持 0° 不旋转以保证可读性 */
const UPRIGHT_TEXT_SYMBOL_IDS = new Set<string>([
  '双电源切换开关',
  '零序电流互感器',
  '多功能电表',
  '柴发机组',
  '流量计',
  '压力变送器',
  'PLC 控制器',
  '温度传感器',
  '液位传感器',
  '阀门执行器',
  '继电器',
  '声光报警器'
])

export function rotateDir(dir: PortDir | undefined, turns: QuarterTurns): PortDir | undefined {
  if (!dir) return undefined
  const idx = CLOCKWISE_DIRS.indexOf(dir)
  if (idx < 0) return undefined
  return CLOCKWISE_DIRS[(idx + turns) % 4]
}

export function decideSymbolQuarterTurns(
  def: CoreSymbolDef,
  direction: DslDirection,
  isCoupler: boolean
): QuarterTurns {
  const dirs = new Set<PortDir>()
  for (const p of def.ports) {
    if (p.dir) dirs.add(p.dir)
  }
  const hasVertical = dirs.has('up') || dirs.has('down')
  const hasHorizontal = dirs.has('left') || dirs.has('right')

  if (isCoupler) {
    if (direction === 'tb') {
      if (dirs.has('left') && dirs.has('right')) return 0
      if (hasVertical) return 1
      return 0
    }
    if (dirs.has('up') && dirs.has('down')) return 0
    if (hasHorizontal) return 1
    return 0
  }

  if (direction === 'tb') {
    if (!hasVertical && hasHorizontal) return 1
    return 0
  }

  if (hasHorizontal) return 0
  if (UPRIGHT_TEXT_SYMBOL_IDS.has(def.id)) return 0
  if (hasVertical) return 3
  return 0
}

export function getRotatedDimensions(def: CoreSymbolDef, turns: QuarterTurns): [number, number] {
  const [w, h] = def.baseSize
  return turns % 2 === 1 ? [round3(h), round3(w)] : [round3(w), round3(h)]
}

export function buildPlacedDevice(
  decl: DslDeviceDecl,
  uuid: string,
  def: CoreSymbolDef,
  cx: number,
  cy: number,
  turns: QuarterTurns,
  isCoupler: boolean
): PlacedDevice {
  const [w, h] = def.baseSize
  const isLegacyCore = isLegacyCoreBuiltinSymbolId(def.id)
  const ellipseData = def.ports.map(p => ({
    x: round3(p.rx * w),
    y: round3(p.ry * h),
    ...(!isLegacyCore && p.name ? { name: p.name } : {}),
    ...(!isLegacyCore && p.dir ? { dir: p.dir } : {})
  }))

  let posX = 0
  let posY = 0
  let rotateRad = 0
  let minX = 0
  let minY = 0
  let maxX = 0
  let maxY = 0

  if (turns === 0) {
    rotateRad = 0
    posX = round3(cx - w / 2)
    posY = round3(cy - h / 2)
    minX = posX
    minY = posY
    maxX = round3(posX + w)
    maxY = round3(posY + h)
  } else if (turns === 1) {
    rotateRad = Math.PI / 2
    posX = round3(cx + h / 2)
    posY = round3(cy - w / 2)
    minX = round3(posX - h)
    minY = posY
    maxX = posX
    maxY = round3(posY + w)
  } else if (turns === 2) {
    rotateRad = Math.PI
    posX = round3(cx + w / 2)
    posY = round3(cy + h / 2)
    minX = round3(posX - w)
    minY = round3(posY - h)
    maxX = posX
    maxY = posY
  } else {
    rotateRad = -Math.PI / 2
    posX = round3(cx - h / 2)
    posY = round3(cy + w / 2)
    minX = posX
    minY = round3(posY - w)
    maxX = round3(posX + h)
    maxY = posY
  }

  const ports: PlacedPort[] = ellipseData.map((ep, idx) => {
    const lx = ep.x
    const ly = ep.y
    let wx = 0
    let wy = 0
    if (turns === 0) {
      wx = round3(posX + lx)
      wy = round3(posY + ly)
    } else if (turns === 1) {
      wx = round3(posX - ly)
      wy = round3(posY + lx)
    } else if (turns === 2) {
      wx = round3(posX - lx)
      wy = round3(posY - ly)
    } else {
      wx = round3(posX + ly)
      wy = round3(posY - lx)
    }
    return {
      index: idx,
      localX: lx,
      localY: ly,
      worldX: wx,
      worldY: wy,
      worldDir: rotateDir(def.ports[idx]?.dir, turns),
      name: def.ports[idx]?.name
    }
  })

  const [rotW, rotH] = getRotatedDimensions(def, turns)
  return {
    decl,
    uuid,
    def,
    cx,
    cy,
    turns,
    rotateRad,
    position: [posX, posY],
    rotW,
    rotH,
    bounds: { minX, minY, maxX, maxY },
    ellipseData,
    ports,
    isCoupler
  }
}

export function precomputeDeviceGeometry(
  devices: readonly DslDeviceDecl[],
  dir: DslDirection,
  couplerIds: ReadonlySet<string>,
  customMap: ReadonlyMap<string, CoreSymbolDef>
): {
  turnsByDeviceId: Map<string, QuarterTurns>
  dimsByDeviceId: Map<string, [number, number]>
  defByDeviceId: Map<string, CoreSymbolDef>
} {
  const turnsByDeviceId = new Map<string, QuarterTurns>()
  const dimsByDeviceId = new Map<string, [number, number]>()
  const defByDeviceId = new Map<string, CoreSymbolDef>()

  for (const dev of devices) {
    const def = getBuiltinSymbolById(dev.symbolId) ?? customMap.get(dev.symbolId)
    if (!def) {
      throw new Error(`未找到图元定义「${dev.symbolId}」`)
    }
    if (!isSafeEmbeddedImageSrc(def.svgSrc)) {
      throw new Error(`图元「${dev.symbolId}」图片未通过安全检查`)
    }
    if (
      !Array.isArray(def.baseSize) ||
      !(def.baseSize[0] > 0) ||
      !(def.baseSize[1] > 0) ||
      !Number.isFinite(def.baseSize[0]) ||
      !Number.isFinite(def.baseSize[1])
    ) {
      throw new Error(`图元「${dev.symbolId}」基准尺寸无效`)
    }
    const isCoupler = couplerIds.has(dev.id)
    const turns = decideSymbolQuarterTurns(def, dir, isCoupler)
    turnsByDeviceId.set(dev.id, turns)
    dimsByDeviceId.set(dev.id, getRotatedDimensions(def, turns))
    defByDeviceId.set(dev.id, def)
  }

  return { turnsByDeviceId, dimsByDeviceId, defByDeviceId }
}
