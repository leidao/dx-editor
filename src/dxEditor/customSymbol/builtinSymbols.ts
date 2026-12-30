import { checkImage } from '@/monitor/document'
import { encodeSvgDataUri, formatSvgNumber } from './bakeSvg'
import { round6 } from './portOps'
import {
  CUSTOM_SYMBOL_PACK_FORMAT,
  CUSTOM_SYMBOL_PACK_VERSION,
  round3,
  validateCustomSymbolDef,
  type CustomSymbolDef,
  type CustomSymbolPack,
  type CustomSymbolPort,
  type PortDir
} from './schema'
import { DEFAULT_ENGINEERING_STROKE } from './svgImportSanitizer'
import { DEFAULT_TEMPLATE_SURFACE_COLOR } from './templateSvg'

export type BuiltinSymbolGroup = {
  readonly key: string
  readonly name: string
  readonly defaultCollapsed: boolean
  readonly symbols: readonly CustomSymbolDef[]
}

const STROKE = DEFAULT_ENGINEERING_STROKE
const SURFACE = DEFAULT_TEMPLATE_SURFACE_COLOR
const BUILTIN_UPDATED_AT = 1735560000000
const SAFE_SYMBOL_FONT = 'PingFang SC, Microsoft YaHei, sans-serif'

type RawBuiltinSpec = {
  id: string
  name: string
  keywords: string[]
  baseSize: [number, number]
  ports: CustomSymbolPort[]
  bodySvg: string
}

type RawGroupSpec = {
  key: string
  name: string
  defaultCollapsed: boolean
  items: RawBuiltinSpec[]
}

function pxPorts(
  baseSize: [number, number],
  list: ReadonlyArray<{ x: number; y: number; name: string; dir: PortDir }>
): CustomSymbolPort[] {
  const [w, h] = baseSize
  return list.map(item => ({
    rx: round6(Math.max(0, Math.min(1, item.x / w))),
    ry: round6(Math.max(0, Math.min(1, item.y / h))),
    name: item.name,
    dir: item.dir
  }))
}

function kw(spaceSeparated: string): string[] {
  return spaceSeparated
    .split(/\s+/)
    .map(s => s.trim())
    .filter(Boolean)
}

function wrapPureSvg(
  width: number,
  height: number,
  inner: string,
  stroke: string = STROKE,
  strokeWidth = 2.4
): string {
  const w = formatSvgNumber(round3(width))
  const h = formatSvgNumber(round3(height))
  const sw = formatSvgNumber(strokeWidth)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<g fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
    `${inner}</g></svg>`
  const src = encodeSvgDataUri(svg)
  checkImage(src)
  return src
}

function surfAttr(fill: string = SURFACE): string {
  return `data-fill-role="surface" fill="${fill}"`
}

function symText(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  color: string = STROKE
): string {
  const f = formatSvgNumber
  return (
    `<text x="${f(x)}" y="${f(y)}" fill="${color}" stroke="none"` +
    ` font-size="${f(fontSize)}" font-weight="700" font-family="${SAFE_SYMBOL_FONT}"` +
    ` text-anchor="middle" dominant-baseline="central">${text}</text>`
  )
}

function deepFreezeDef(def: CustomSymbolDef): CustomSymbolDef {
  Object.freeze(def.keywords)
  Object.freeze(def.baseSize)
  for (const p of def.ports) {
    Object.freeze(p)
  }
  Object.freeze(def.ports)
  if (def.template) {
    Object.freeze(def.template)
  }
  return Object.freeze(def)
}

const RAW_BUILTIN_GROUPS: readonly RawGroupSpec[] = [
  // ======================== 1. 开关与保护（原 7 个，默认展开） ========================
  {
    key: 'switch-protection',
    name: '开关与保护',
    defaultCollapsed: false,
    items: [
      {
        id: '断路器1',
        name: '断路器1',
        keywords: kw('QF CB 开关 断路器 真空断路器 保护'),
        baseSize: [90, 40],
        ports: pxPorts([90, 40], [
          { x: 85, y: 20, name: 'P1', dir: 'right' },
          { x: 5, y: 20, name: 'P2', dir: 'left' }
        ]),
        bodySvg:
          `<rect x="15" y="6" width="59" height="28" rx="2" ${surfAttr()}/>` +
          `<path d="M5 20H15M74 20H85M25 20H33M56 20H64M33 20L54 11M53 16L59 24M59 16L53 24"/>`
      },
      {
        id: '断路器2',
        name: '断路器2',
        keywords: kw('QF CB 开关 断路器 手车开关 保护'),
        baseSize: [20, 69.647],
        ports: pxPorts([20, 69.647], [
          { x: 10.000163, y: 65.000092, name: 'P1', dir: 'down' },
          { x: 10.000163, y: 5, name: 'P2', dir: 'up' }
        ]),
        bodySvg:
          `<rect x="2.5" y="15" width="15" height="40" rx="1.8" ${surfAttr()} stroke-width="2"/>` +
          `<path d="M10 5V15M10 55V65M6 10L10 6L14 10M6 60L10 64L14 60M7 23L13 29M13 23L7 29M10 47L6.5 33" stroke-width="1.9"/>`
      },
      {
        id: '断路器3',
        name: '断路器3',
        keywords: kw('QF CB 开关 断路器 保护'),
        baseSize: [90, 30],
        ports: pxPorts([90, 30], [
          { x: 85.004426, y: 14.999977, name: 'P1', dir: 'right' },
          { x: 5.004548, y: 14.999977, name: 'P2', dir: 'left' }
        ]),
        bodySvg:
          `<rect x="26.5" y="5" width="37" height="20" rx="2" ${surfAttr()} stroke-width="2.1"/>` +
          `<path d="M5 15H26.5M63.5 15H85M13 9L7 15L13 21M19 9L13 15L19 21M77 9L83 15L77 21M71 9L77 15L71 21" stroke-width="2.1"/>`
      },
      {
        id: '刀闸',
        name: '刀闸',
        keywords: kw('QS DS 隔离开关 隔离刀闸 开关'),
        baseSize: [30, 90],
        ports: pxPorts([30, 90], [{ x: 10, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M10 5V24M3 24H17M10 62V84M10 62L27 25"/>`
      },
      {
        id: '接地刀闸',
        name: '接地刀闸',
        keywords: kw('QSG ES 接地开关 接地刀闸 地刀 开关'),
        baseSize: [50, 90],
        ports: pxPorts([50, 90], [{ x: 25, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<path d="M25 5V19.5M25 62V76M25 62L42 26M7 76H43M13 80.5H37M18 85H32"/>` +
          `<circle cx="25" cy="23" r="3.5" ${surfAttr()}/>` +
          `<circle cx="25" cy="62" r="3.5" ${surfAttr()}/>`
      },
      {
        id: '熔断器',
        name: '熔断器',
        keywords: kw('FU 保险 熔丝 跌落式熔断器 保护'),
        baseSize: [30, 90],
        ports: pxPorts([30, 90], [
          { x: 15, y: 5, name: 'P1', dir: 'up' },
          { x: 15, y: 85, name: 'P2', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="4" y="16" width="22" height="58" rx="1.5" ${surfAttr()} stroke-width="2.2"/>` +
          `<path d="M15 5V85" stroke-width="2.2"/>`
      },
      {
        id: '避雷器',
        name: '避雷器',
        keywords: kw('F FV MOA 氧化锌避雷器 浪涌保护 保护'),
        baseSize: [30, 100],
        ports: pxPorts([30, 100], [{ x: 15, y: 5.123711, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<rect x="4" y="20" width="22" height="56" rx="1.5" ${surfAttr()} stroke-width="2.2"/>` +
          `<path d="M15 5.124V48M10.5 44L15 52L19.5 44M15 76V85M3 85H27M7 90H23M10.5 95H19.5" stroke-width="2.2"/>`
      }
    ]
  },

  // ======================== 2. 变压器（原 5 个，默认展开） ========================
  {
    key: 'transformer',
    name: '变压器',
    defaultCollapsed: false,
    items: [
      {
        id: '两卷变',
        name: '两卷变',
        keywords: kw('T TM 主变 变压器 双绕组'),
        baseSize: [70, 90],
        ports: pxPorts([70, 90], [
          { x: 40, y: 5, name: 'HV', dir: 'up' },
          { x: 40, y: 86, name: 'LV', dir: 'down' }
        ]),
        bodySvg:
          `<circle cx="40" cy="30" r="21" ${surfAttr()} stroke="none"/>` +
          `<circle cx="40" cy="60" r="21" ${surfAttr()} stroke="none"/>` +
          `<path d="M40 5V9M40 81V86"/>` +
          `<circle cx="40" cy="30" r="21"/>` +
          `<circle cx="40" cy="60" r="21"/>` +
          `<path d="M40 19V27M40 27L33 34M40 27L47 34M40 57L32 68H48Z" stroke-width="2"/>`
      },
      {
        id: '三卷变',
        name: '三卷变',
        keywords: kw('T TM 主变 变压器 三绕组'),
        baseSize: [90, 90],
        ports: pxPorts([90, 90], [
          { x: 60, y: 5, name: 'HV', dir: 'up' },
          { x: 10, y: 45, name: 'MV', dir: 'left' },
          { x: 60, y: 86, name: 'LV', dir: 'down' }
        ]),
        bodySvg:
          `<circle cx="60" cy="29" r="20" ${surfAttr()} stroke="none"/>` +
          `<circle cx="34" cy="45" r="20" ${surfAttr()} stroke="none"/>` +
          `<circle cx="60" cy="61" r="20" ${surfAttr()} stroke="none"/>` +
          `<path d="M60 5V9M10 45H14M60 81V86"/>` +
          `<circle cx="60" cy="29" r="20"/>` +
          `<circle cx="34" cy="45" r="20"/>` +
          `<circle cx="60" cy="61" r="20"/>` +
          `<path d="M60 19V26M60 26L54 32M60 26L66 32M31 39V45M31 45L26 50M31 45L36 50M60 58L53 68H67Z" stroke-width="1.9"/>`
      },
      {
        id: '双绕组变压器',
        name: '双绕组变压器',
        keywords: kw('T TM 主变 变压器 两卷变'),
        baseSize: [50, 140],
        ports: pxPorts([50, 140], [
          { x: 25, y: 5, name: 'HV', dir: 'up' },
          { x: 25, y: 135.000061, name: 'LV', dir: 'down' }
        ]),
        bodySvg:
          `<circle cx="25" cy="52" r="21" ${surfAttr()} stroke="none"/>` +
          `<circle cx="25" cy="88" r="21" ${surfAttr()} stroke="none"/>` +
          `<path d="M25 5V31M25 109V135"/>` +
          `<circle cx="25" cy="52" r="21"/>` +
          `<circle cx="25" cy="88" r="21"/>`
      },
      {
        id: '三绕组变压器',
        name: '三绕组变压器',
        keywords: kw('T TM 主变 变压器 三卷变'),
        baseSize: [90, 90],
        ports: pxPorts([90, 90], [{ x: 30, y: 5, name: 'HV', dir: 'up' }]),
        bodySvg:
          `<circle cx="30" cy="29" r="20" ${surfAttr()} stroke="none"/>` +
          `<circle cx="58" cy="45" r="20" ${surfAttr()} stroke="none"/>` +
          `<circle cx="30" cy="61" r="20" ${surfAttr()} stroke="none"/>` +
          `<path d="M30 5V9"/>` +
          `<circle cx="30" cy="29" r="20"/>` +
          `<circle cx="58" cy="45" r="20"/>` +
          `<circle cx="30" cy="61" r="20"/>`
      },
      {
        id: '站用变',
        name: '站用变',
        keywords: kw('TM ST 站用变压器 所用变 厂用变 配电变压器 变压器'),
        baseSize: [70, 90],
        ports: pxPorts([70, 90], [
          { x: 35, y: 5, name: 'HV', dir: 'up' },
          { x: 35, y: 85, name: 'LV', dir: 'down' }
        ]),
        bodySvg:
          `<circle cx="35" cy="33" r="16" ${surfAttr()} stroke="none"/>` +
          `<circle cx="35" cy="57" r="16" ${surfAttr()} stroke="none"/>` +
          `<path d="M35 5V17M35 73V85"/>` +
          `<circle cx="35" cy="33" r="16"/>` +
          `<circle cx="35" cy="57" r="16"/>` +
          `<path d="M35 25L28.5 36.5H41.5ZM29 51L35 57L41 51M35 57V65"/>` +
          `<path d="M51 57H61V66M55 66H67M57.5 70H64.5M59.5 74H62.5" stroke-width="2.1"/>`
      }
    ]
  },

  // ======================== 3. 互感器与线路（原 5 个，默认展开） ========================
  {
    key: 'metering',
    name: '互感器与线路',
    defaultCollapsed: false,
    items: [
      {
        id: '电流互感器',
        name: '电流互感器',
        keywords: kw('CT TA 测量 计量 互感器'),
        baseSize: [60, 80],
        ports: pxPorts([60, 80], [
          { x: 30, y: 5, name: 'P1', dir: 'up' },
          { x: 30, y: 75, name: 'P2', dir: 'down' }
        ]),
        bodySvg:
          `<circle cx="30" cy="40" r="16" ${surfAttr()}/>` +
          `<path d="M30 5V75M46 40H54M50 35L53 45"/>`
      },
      {
        id: '电压互感器',
        name: '电压互感器',
        keywords: kw('PT VT TV 测量 计量 互感器'),
        baseSize: [60, 90],
        ports: pxPorts([60, 90], [{ x: 30, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<circle cx="30" cy="32" r="14" ${surfAttr()} stroke="none"/>` +
          `<circle cx="30" cy="50" r="14" ${surfAttr()} stroke="none"/>` +
          `<path d="M30 5V18M30 64V73M17 73H43M22 78H38M27 83H33"/>` +
          `<circle cx="30" cy="32" r="14"/>` +
          `<circle cx="30" cy="50" r="14"/>`
      },
      {
        id: '电缆终端',
        name: '电缆终端',
        keywords: kw('电缆头 电缆终端头 出线 线缆'),
        baseSize: [40, 70],
        ports: pxPorts([40, 70], [
          { x: 20, y: 5, name: 'P1', dir: 'up' },
          { x: 20, y: 65, name: 'P2', dir: 'down' }
        ]),
        bodySvg:
          `<polygon points="8,30 32,30 20,16" ${surfAttr()}/>` +
          `<polygon points="8,40 32,40 20,54" ${surfAttr()}/>` +
          `<path d="M20 5V65"/>`
      },
      {
        id: '电缆分支箱',
        name: '电缆分支箱',
        keywords: kw('DFW 分接箱 电缆分接箱 环网分接 电缆 线路'),
        baseSize: [90, 70],
        ports: pxPorts([90, 70], [
          { x: 45, y: 5, name: 'IN', dir: 'up' },
          { x: 20, y: 65, name: 'OUT1', dir: 'down' },
          { x: 45, y: 65, name: 'OUT2', dir: 'down' },
          { x: 70, y: 65, name: 'OUT3', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="10" y="16" width="70" height="38" rx="3" ${surfAttr()} stroke-dasharray="5 3"/>` +
          `<path d="M18 35H72" stroke-width="3.2"/>` +
          `<path d="M45 5V35M20 35V65M45 35V65M70 35V65"/>` +
          `<circle cx="20" cy="35" r="2.6" fill="${STROKE}" stroke="none"/>` +
          `<circle cx="45" cy="35" r="2.6" fill="${STROKE}" stroke="none"/>` +
          `<circle cx="70" cy="35" r="2.6" fill="${STROKE}" stroke="none"/>`
      },
      {
        id: '出线箭头',
        name: '出线箭头',
        keywords: kw('线路 馈线 出线 方向'),
        baseSize: [40, 60],
        ports: pxPorts([40, 60], [{ x: 20, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<path d="M20 5V40"/>` +
          `<polygon points="9,38 31,38 20,54" ${surfAttr()}/>`
      }
    ]
  },

  // ======================== 4. 新能源与储能（原 7 个，默认展开） ========================
  {
    key: 'new-energy',
    name: '新能源与储能',
    defaultCollapsed: false,
    items: [
      {
        id: '光伏电源',
        name: '光伏电源',
        keywords: kw('PV 光伏 光伏发电 太阳能 新能源 分布式电源 逆变器'),
        baseSize: [80, 80],
        ports: pxPorts([80, 80], [{ x: 40, y: 5, name: 'AC', dir: 'up' }]),
        bodySvg:
          `<path d="M40 5V20"/>` +
          `<rect x="13" y="20" width="54" height="52" rx="2" ${surfAttr()}/>` +
          `<path d="M13 72L67 20M20 35Q24 27 28 35T36 35M44 57H60M44 62H49M55 62H60"/>`
      },
      {
        id: '光伏阵列',
        name: '光伏阵列',
        keywords: kw('PV DC 光伏板 太阳能 直流 组件 方阵 新能源'),
        baseSize: [80, 80],
        ports: pxPorts([80, 80], [{ x: 40, y: 5, name: 'DC', dir: 'up' }]),
        bodySvg:
          `<path d="M40 5V25M40 60V71M25 71H55M51 9H65M51 15H56M60 15H65"/>` +
          `<polygon points="16,25 64,25 73,60 7,60" ${surfAttr()}/>` +
          `<path d="M40 25V60M28 25L23.5 60M52 25L56.5 60M13 37H67M10 48H70"/>`
      },
      {
        id: '并网逆变器',
        name: '并网逆变器',
        keywords: kw('INV PV 逆变器 光伏逆变器 并网 新能源'),
        baseSize: [80, 90],
        ports: pxPorts([80, 90], [
          { x: 40, y: 5, name: 'AC', dir: 'up' },
          { x: 40, y: 85, name: 'DC', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M40 5V18M40 72V85"/>` +
          `<rect x="16" y="18" width="48" height="54" rx="2" ${surfAttr()}/>` +
          `<path d="M16 72L64 18M22 33Q26 25 30 33T38 33M43 55H58M43 61H48M53 61H58M7 59V31M3.5 37L7 30L10.5 37"/>`
      },
      {
        id: '风电机组',
        name: '风电机组',
        keywords: kw('WTG WT 风电 风力发电 风机 新能源 分布式电源'),
        baseSize: [60, 70],
        ports: pxPorts([60, 70], [{ x: 30, y: 5, name: 'AC', dir: 'up' }]),
        bodySvg:
          `<path d="M30 5V21"/>` +
          `<circle cx="30" cy="42" r="21" ${surfAttr()}/>` +
          `<circle cx="30" cy="42" r="3"/>` +
          `<path d="M30 39Q26.5 32 30 25Q33.5 32 30 39M32.6 43.5Q40 43 44.7 50.5Q36.5 50 32.6 43.5M27.4 43.5Q23.5 50 15.3 50.5Q20 43 27.4 43.5"/>`
      },
      {
        id: '储能变流器',
        name: '储能变流器',
        keywords: kw('PCS BESS 储能 变流器 双向变流器 新能源'),
        baseSize: [80, 90],
        ports: pxPorts([80, 90], [
          { x: 40, y: 5, name: 'AC', dir: 'up' },
          { x: 40, y: 85, name: 'DC', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M40 5V18M40 72V85"/>` +
          `<rect x="16" y="18" width="48" height="54" rx="2" ${surfAttr()}/>` +
          `<path d="M16 72L64 18M22 33Q26 25 30 33T38 33M43 55H58M43 61H48M53 61H58M7 31V59M3.5 36L7 30L10.5 36M3.5 54L7 60L10.5 54"/>`
      },
      {
        id: '储能电池簇',
        name: '储能电池簇',
        keywords: kw('BESS BMS 电池簇 电池堆 储能电池 储能 新能源'),
        baseSize: [70, 80],
        ports: pxPorts([70, 80], [{ x: 35, y: 5, name: 'DC', dir: 'up' }]),
        bodySvg:
          `<path d="M35 5V18"/>` +
          `<rect x="13" y="18" width="44" height="54" rx="2" ${surfAttr()}/>` +
          `<path d="M35 18V29M21 29H49M35 37V48M21 48H49M35 56V65"/>` +
          `<path d="M28 37H42M28 56H42" stroke-width="3.2"/>` +
          `<path d="M21 21V25M19 23H23" stroke-width="2"/>`
      },
      {
        id: '充电桩',
        name: '充电桩',
        keywords: kw('EV EVSE 电动汽车 充电设施 直流快充 交流桩 新能源 负荷'),
        baseSize: [70, 80],
        ports: pxPorts([70, 80], [{ x: 35, y: 5, name: 'AC', dir: 'up' }]),
        bodySvg:
          `<path d="M35 5V18"/>` +
          `<rect x="15" y="18" width="32" height="52" rx="3" ${surfAttr()}/>` +
          `<path d="M10 70H52M34 28L24 44H32L28 58L39 41H31ZM47 34H54Q59 34 59 40V56Q59 61 54 61H51M54 27V34M51 27H57"/>`
      }
    ]
  },

  // ======================== 5. 发电与负荷（原 3 个，默认展开） ========================
  {
    key: 'generation',
    name: '发电与负荷',
    defaultCollapsed: false,
    items: [
      {
        id: '发电机',
        name: '发电机',
        keywords: kw('G 同步发电机 发电 电源'),
        baseSize: [60, 70],
        ports: pxPorts([60, 70], [{ x: 30, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<path d="M30 5V21"/>` +
          `<circle cx="30" cy="42" r="21" ${surfAttr()}/>` +
          `<path d="M38.5 35A11 11 0 1 0 38.5 49V42H30.5"/>`
      },
      {
        id: '电动机',
        name: '电动机',
        keywords: kw('M 电机 负荷'),
        baseSize: [60, 70],
        ports: pxPorts([60, 70], [{ x: 30, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<path d="M30 5V21"/>` +
          `<circle cx="30" cy="42" r="21" ${surfAttr()}/>` +
          `<path d="M20 52V32L30 46L40 32V52"/>`
      },
      {
        id: '负荷',
        name: '负荷',
        keywords: kw('用电负荷 馈线 负载'),
        baseSize: [50, 60],
        ports: pxPorts([50, 60], [{ x: 25, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg:
          `<path d="M25 5V26"/>` +
          `<polygon points="6,26 44,26 25,55" ${surfAttr()}/>`
      }
    ]
  },

  // ======================== 6. 电源与其余元件（原 6 个，默认展开） ========================
  {
    key: 'power-other',
    name: '电源与其余元件',
    defaultCollapsed: false,
    items: [
      {
        id: '电源',
        name: '电源',
        keywords: kw('系统电源 进线 电网 电源'),
        baseSize: [70, 70],
        ports: pxPorts([70, 70], [
          { x: 15, y: 34.999939, name: 'N', dir: 'left' },
          { x: 55, y: 34.999939, name: 'P', dir: 'right' }
        ]),
        bodySvg:
          `<circle cx="35" cy="35" r="28" ${surfAttr()}/>` +
          `<path d="M16 35H28M42 35H54M48 29V41"/>`
      },
      {
        id: '电池',
        name: '电池',
        keywords: kw('GB DC 蓄电池 直流电源 电池'),
        baseSize: [99.993, 30],
        ports: pxPorts([99.993, 30], [
          { x: 5, y: 15.096774, name: 'N', dir: 'left' },
          { x: 95, y: 15.09668, name: 'P', dir: 'right' }
        ]),
        bodySvg:
          `<path d="M5 15.097H27M72 15.097H95M36 3V27M55 3V27M72 3V27"/>` +
          `<path d="M27 9V21M45 9V21M64 9V21" stroke-width="3.2"/>`
      },
      {
        id: '电容器',
        name: '电容器',
        keywords: kw('C 补偿电容器 无功补偿 电容'),
        baseSize: [80, 79.684],
        ports: pxPorts([80, 79.684], [
          { x: 39.999825, y: 5, name: 'P1', dir: 'up' },
          { x: 40.00024, y: 74.999886, name: 'P2', dir: 'down' }
        ]),
        bodySvg: `<path d="M40 5V31M40 48V75M12 31H68M12 48H68"/>`
      },
      {
        id: '电抗器',
        name: '电抗器',
        keywords: kw('L 限流电抗器 并联电抗器 电抗'),
        baseSize: [60, 100],
        ports: pxPorts([60, 100], [
          { x: 30, y: 10, name: 'P1', dir: 'up' },
          { x: 30, y: 90, name: 'P2', dir: 'down' }
        ]),
        bodySvg: `<path d="M8 10H52M30 10V23M30 23A25 25 0 1 1 5 48H30V90"/>`
      },
      {
        id: '消弧线圈',
        name: '消弧线圈',
        keywords: kw('L ARC 中性点接地 谐振接地 补偿线圈 电抗器'),
        baseSize: [60, 90],
        ports: pxPorts([60, 90], [
          { x: 30, y: 5, name: 'P1', dir: 'up' },
          { x: 30, y: 85, name: 'P2', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M30 5V21M30 69V85"/>` +
          `<path d="M30 21A8 8 0 0 1 30 37A8 8 0 0 1 30 53A8 8 0 0 1 30 69"/>` +
          `<path d="M21 23V41M21 49V67"/>` +
          `<path d="M12 67L48 25M41 25H48V32"/>`
      },
      {
        id: '接地',
        name: '接地',
        keywords: kw('PE GND 保护接地 工作接地 接地网'),
        baseSize: [80, 71],
        ports: pxPorts([80, 71], [{ x: 40.000103, y: 5, name: 'PE', dir: 'up' }]),
        bodySvg: `<path d="M40 5V27M8 27H72M18 46H62M28 64H52"/>`
      }
    ]
  },

  // ================ 7. 扩展电力与配电（新增 14 个，默认折叠，避让 新能源 / QF） ================
  {
    key: 'ext-power-distribution',
    name: '扩展电力与配电',
    defaultCollapsed: true,
    items: [
      {
        id: '负荷开关',
        name: '负荷开关',
        keywords: kw('QL FN FKN 负荷隔离开关 环网开关 配电开关'),
        baseSize: [52, 90],
        ports: pxPorts([52, 90], [
          { x: 26, y: 5, name: 'IN', dir: 'up' },
          { x: 26, y: 85, name: 'OUT', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="7" y="14" width="38" height="62" rx="3" ${surfAttr()}/>` +
          `<path d="M26 5V23M19 23H33M26 63V85M26 63L38 29"/>` +
          `<circle cx="26" cy="27" r="4" ${surfAttr()}/>`
      },
      {
        id: '双电源切换开关',
        name: '双电源切换开关',
        keywords: kw('ATS ATSE 双电源 备自投 自投自复 切换开关'),
        baseSize: [92, 84],
        ports: pxPorts([92, 84], [
          { x: 24, y: 5, name: 'N1', dir: 'up' },
          { x: 68, y: 5, name: 'N2', dir: 'up' },
          { x: 46, y: 79, name: 'LOAD', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="8" y="14" width="76" height="56" rx="3" ${surfAttr()}/>` +
          `<path d="M24 5V26M68 5V26M46 56V79M46 56L26 28"/>` +
          `<path d="M25 40H67" stroke-dasharray="4 3" stroke-width="1.8"/>` +
          `<circle cx="24" cy="26" r="3" ${surfAttr()}/>` +
          `<circle cx="68" cy="26" r="3" ${surfAttr()}/>` +
          symText('ATS', 64, 57, 10)
      },
      {
        id: '手车开关',
        name: '手车开关',
        keywords: kw('VCB CB 抽出式 移开式 中置柜 高压手车'),
        baseSize: [52, 96],
        ports: pxPorts([52, 96], [
          { x: 26, y: 5, name: 'TOP', dir: 'up' },
          { x: 26, y: 91, name: 'BOT', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="9" y="24" width="34" height="48" rx="2.5" ${surfAttr()}/>` +
          `<path d="M26 5V24M26 72V91M19 15L26 8L33 15M19 21L26 14L33 21M19 75L26 82L33 75M19 81L26 88L33 81"/>` +
          `<path d="M22 33L30 41M30 33L22 41M26 62L18 44"/>`
      },
      {
        id: '接触器',
        name: '接触器',
        keywords: kw('KM CJX 交流接触器 直流接触器 电磁接触器 电机控制'),
        baseSize: [64, 86],
        ports: pxPorts([64, 86], [
          { x: 38, y: 5, name: 'L1', dir: 'up' },
          { x: 38, y: 81, name: 'T1', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="7" y="34" width="18" height="18" rx="1.5" ${surfAttr()}/>` +
          `<path d="M38 5V26M38 60V81M38 60L50 28M38 22A6 6 0 0 1 38 34"/>` +
          `<path d="M25 43H43" stroke-dasharray="3 3" stroke-width="1.8"/>`
      },
      {
        id: '接地变',
        name: '接地变',
        keywords: kw('TZ DKSC Z型变 曲折变 中性点变压器 接地变压器'),
        baseSize: [76, 90],
        ports: pxPorts([76, 90], [
          { x: 34, y: 5, name: 'BUS', dir: 'up' },
          { x: 34, y: 85, name: 'N', dir: 'down' }
        ]),
        bodySvg:
          `<circle cx="34" cy="45" r="24" ${surfAttr()}/>` +
          `<path d="M34 5V21M34 69V85M34 45V33L40 28M34 45L24 52L24 59M34 45L44 52L44 59"/>` +
          `<path d="M58 45H67V62M61 62H73M63.5 66H70.5M65.5 70H68.5" stroke-width="2"/>`
      },
      {
        id: '隔离变压器',
        name: '隔离变压器',
        keywords: kw('TI 屏蔽变 安全隔离变 UPS变压器 净化变'),
        baseSize: [76, 92],
        ports: pxPorts([76, 92], [
          { x: 36, y: 5, name: 'PRI', dir: 'up' },
          { x: 36, y: 87, name: 'SEC', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="10" y="15" width="52" height="62" rx="4" ${surfAttr()}/>` +
          `<path d="M36 5V15M36 77V87"/>` +
          `<circle cx="36" cy="31" r="11"/>` +
          `<circle cx="36" cy="61" r="11"/>` +
          `<path d="M16 46H66" stroke-dasharray="4 3" stroke-width="2"/>` +
          `<path d="M66 46V56M61 56H71M63.5 60H68.5" stroke-width="1.9"/>`
      },
      {
        id: '并网柜',
        name: '并网柜',
        keywords: kw('GCB 并网开关柜 同期柜 联络柜 成套开关柜'),
        baseSize: [76, 96],
        ports: pxPorts([76, 96], [
          { x: 38, y: 5, name: 'GRID', dir: 'up' },
          { x: 38, y: 91, name: 'FEED', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="12" y="14" width="52" height="68" rx="3" ${surfAttr()}/>` +
          `<path d="M38 5V14M38 82V91M12 30H64M20 22H32M46 22H56M38 34V44M38 62V76M38 62L30 46M34 41L42 47M42 41L34 47"/>`
      },
      {
        id: '配电箱',
        name: '配电箱',
        keywords: kw('AL AP PZ30 动力配电箱 照明箱 低压终端箱'),
        baseSize: [80, 84],
        ports: pxPorts([80, 84], [
          { x: 40, y: 5, name: 'IN', dir: 'up' },
          { x: 20, y: 79, name: 'F1', dir: 'down' },
          { x: 40, y: 79, name: 'F2', dir: 'down' },
          { x: 60, y: 79, name: 'F3', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="10" y="18" width="60" height="48" rx="2.5" ${surfAttr()}/>` +
          `<path d="M40 5V18M20 66V79M40 66V79M60 66V79M10 66L70 18M10 50L50 18M30 66L70 34"/>`
      },
      {
        id: '零序电流互感器',
        name: '零序电流互感器',
        keywords: kw('ZCT LJ 零序CT 剩余电流互感器 漏电检测 接地选线'),
        baseSize: [72, 80],
        ports: pxPorts([72, 80], [
          { x: 32, y: 5, name: 'L_IN', dir: 'up' },
          { x: 32, y: 75, name: 'L_OUT', dir: 'down' },
          { x: 67, y: 40, name: 'I0', dir: 'right' }
        ]),
        bodySvg:
          `<ellipse cx="32" cy="40" rx="22" ry="11" ${surfAttr()}/>` +
          `<path d="M32 5V75M54 40H67"/>` +
          symText('I0', 56, 26, 9.5)
      },
      {
        id: '继电器',
        name: '继电器',
        keywords: kw('KA KT 中间继电器 时间继电器 保护继电器 控制继电器'),
        baseSize: [76, 76],
        ports: pxPorts([76, 76], [
          { x: 22, y: 5, name: 'A1', dir: 'up' },
          { x: 22, y: 71, name: 'A2', dir: 'down' },
          { x: 56, y: 5, name: 'COM', dir: 'up' },
          { x: 56, y: 71, name: 'NO', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="10" y="25" width="24" height="26" rx="1.5" ${surfAttr()}/>` +
          `<path d="M22 5V25M22 51V71M14 47L30 29M56 5V26M56 52V71M56 52L66 28"/>` +
          `<path d="M34 38H59" stroke-dasharray="3 3" stroke-width="1.8"/>`
      },
      {
        id: '多功能电表',
        name: '多功能电表',
        keywords: kw('WHM PJ 电能表 智能电表 电力监控仪表 计量表'),
        baseSize: [76, 80],
        ports: pxPorts([76, 80], [
          { x: 38, y: 5, name: 'IN', dir: 'up' },
          { x: 38, y: 75, name: 'OUT', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="12" y="14" width="52" height="52" rx="3.5" ${surfAttr()}/>` +
          `<rect x="19" y="22" width="38" height="18" rx="1.5" ${surfAttr()} stroke-width="1.8"/>` +
          `<path d="M38 5V14M38 66V75M23 55H29M35 55H41M47 55H53"/>` +
          symText('kWh', 38, 31, 10)
      },
      {
        id: '汇流箱',
        name: '汇流箱',
        keywords: kw('PVS DCB 直流汇流 组串汇流箱 多路汇流 配电汇流'),
        baseSize: [96, 78],
        ports: pxPorts([96, 78], [
          { x: 48, y: 5, name: 'SUM_OUT', dir: 'up' },
          { x: 18, y: 73, name: 'CH1', dir: 'down' },
          { x: 38, y: 73, name: 'CH2', dir: 'down' },
          { x: 58, y: 73, name: 'CH3', dir: 'down' },
          { x: 78, y: 73, name: 'CH4', dir: 'down' }
        ]),
        bodySvg:
          `<rect x="8" y="16" width="80" height="46" rx="3" ${surfAttr()}/>` +
          `<path d="M16 28H80" stroke-width="3"/>` +
          `<path d="M48 5V28M18 28V73M38 28V73M58 28V73M78 28V73"/>` +
          `<path d="M14 48H22L18 40ZM34 48H42L38 40ZM54 48H62L58 40ZM74 48H82L78 40Z" stroke-width="1.8"/>`
      },
      {
        id: '升压箱变',
        name: '升压箱变',
        keywords: kw('YB ZGS 箱式变电站 欧式箱变 美式箱变 预装式变电站'),
        baseSize: [96, 80],
        ports: pxPorts([96, 80], [
          { x: 5, y: 44, name: 'LV', dir: 'left' },
          { x: 91, y: 44, name: 'HV', dir: 'right' }
        ]),
        bodySvg:
          `<rect x="12" y="20" width="72" height="48" rx="2" ${surfAttr()}/>` +
          `<polygon points="8,20 48,10 88,20" ${surfAttr()}/>` +
          `<path d="M5 44H12M84 44H91M32 20V68M64 20V68M18 44H26M70 44H78"/>` +
          `<circle cx="43" cy="44" r="9"/>` +
          `<circle cx="53" cy="44" r="9"/>`
      },
      {
        id: '柴发机组',
        name: '柴发机组',
        keywords: kw('DG GENSET 柴油发电机组 应急发电 备用电源 燃气机组'),
        baseSize: [92, 80],
        ports: pxPorts([92, 80], [
          { x: 64, y: 5, name: 'AC_OUT', dir: 'up' },
          { x: 5, y: 46, name: 'FUEL', dir: 'left' }
        ]),
        bodySvg:
          `<rect x="12" y="18" width="72" height="50" rx="3" ${surfAttr()}/>` +
          `<path d="M5 46H12M64 5V18M18 32H40V56H18ZM24 26V32M34 26V32M40 44H48"/>` +
          `<circle cx="64" cy="44" r="15" ${surfAttr()}/>` +
          symText('G', 64, 44, 13)
      }
    ]
  },

  // ================ 8. 水务与暖通过程（新增 9 个，默认折叠，避让 新能源 / QF） ================
  {
    key: 'water-hvac-process',
    name: '水务与暖通过程',
    defaultCollapsed: true,
    items: [
      {
        id: '调节阀',
        name: '调节阀',
        keywords: kw('CV FCV TCV 控制阀 气动调节阀 电动调节阀 比例阀'),
        baseSize: [80, 76],
        ports: pxPorts([80, 76], [
          { x: 5, y: 50, name: 'IN', dir: 'left' },
          { x: 75, y: 50, name: 'OUT', dir: 'right' },
          { x: 40, y: 5, name: 'CTRL', dir: 'up' }
        ]),
        bodySvg:
          `<path d="M5 50H14M66 50H75M40 5V14M40 28V50"/>` +
          `<path d="M26 28A14 14 0 0 1 54 28Z" ${surfAttr()}/>` +
          `<polygon points="14,35 40,50 14,65" ${surfAttr()}/>` +
          `<polygon points="66,35 40,50 66,65" ${surfAttr()}/>`
      },
      {
        id: '止回阀',
        name: '止回阀',
        keywords: kw('NRV CHECK 单向阀 逆止阀 止回门 防倒流阀'),
        baseSize: [80, 60],
        ports: pxPorts([80, 60], [
          { x: 5, y: 30, name: 'IN', dir: 'left' },
          { x: 75, y: 30, name: 'OUT', dir: 'right' }
        ]),
        bodySvg:
          `<path d="M5 30H16M64 30H75"/>` +
          `<rect x="16" y="14" width="48" height="32" rx="2.5" ${surfAttr()}/>` +
          `<path d="M22 18V42M22 18L56 42M49 42H57V34"/>` +
          `<circle cx="22" cy="18" r="3" fill="${STROKE}" stroke="none"/>`
      },
      {
        id: '离心泵',
        name: '离心泵',
        keywords: kw('PUMP 循环水泵 增压泵 给水泵 冷冻泵 冷却水泵'),
        baseSize: [80, 76],
        ports: pxPorts([80, 76], [
          { x: 5, y: 42, name: 'IN', dir: 'left' },
          { x: 75, y: 21, name: 'OUT', dir: 'right' }
        ]),
        bodySvg:
          `<path d="M5 42H16M18 68L27 58M55 68L46 58M14 68H60"/>` +
          `<rect x="36" y="15" width="39" height="12" ${surfAttr()}/>` +
          `<circle cx="38" cy="41" r="22" ${surfAttr()}/>` +
          `<polygon points="31,32 49,41 31,50"/>`
      },
      {
        id: '换热器',
        name: '换热器',
        keywords: kw('HEX PHE 板式换热器 管壳式换热器 热交换器 汽水换热'),
        baseSize: [96, 76],
        ports: pxPorts([96, 76], [
          { x: 26, y: 5, name: 'H_IN', dir: 'up' },
          { x: 70, y: 71, name: 'H_OUT', dir: 'down' },
          { x: 5, y: 38, name: 'C_IN', dir: 'left' },
          { x: 91, y: 38, name: 'C_OUT', dir: 'right' }
        ]),
        bodySvg:
          `<path d="M26 5V14M70 62V71M5 38H14M82 38H91"/>` +
          `<rect x="14" y="14" width="68" height="48" rx="8" ${surfAttr()}/>` +
          `<path d="M14 38H24L32 23L44 53L56 23L68 53L74 38H82"/>`
      },
      {
        id: '储罐水箱',
        name: '储罐水箱',
        keywords: kw('TANK 蓄水箱 缓冲罐 膨胀水箱 储液罐 清水池'),
        baseSize: [84, 96],
        ports: pxPorts([84, 96], [
          { x: 5, y: 30, name: 'IN', dir: 'left' },
          { x: 79, y: 74, name: 'OUT', dir: 'right' },
          { x: 42, y: 5, name: 'VENT', dir: 'up' }
        ]),
        bodySvg:
          `<path d="M5 30H16M68 74H79M42 5V14"/>` +
          `<path d="M16 24Q42 10 68 24V82H16Z" ${surfAttr()}/>` +
          `<path d="M16 56Q29 50 42 56T68 56M58 32V72M54 40H58M54 52H58M54 64H58"/>`
      },
      {
        id: '离心风机',
        name: '离心风机',
        keywords: kw('FAN AHU 送风机 排风机 鼓风机 引风机 新风机'),
        baseSize: [80, 76],
        ports: pxPorts([80, 76], [
          { x: 5, y: 44, name: 'IN', dir: 'left' },
          { x: 57, y: 5, name: 'OUT', dir: 'up' }
        ]),
        bodySvg:
          `<path d="M5 44H16M18 69H58"/>` +
          `<rect x="49" y="5" width="16" height="36" ${surfAttr()}/>` +
          `<circle cx="38" cy="44" r="22" ${surfAttr()}/>` +
          `<circle cx="38" cy="44" r="8"/>` +
          `<path d="M38 22V36M60 44H46M38 66V52M16 44H30" stroke-width="1.9"/>`
      },
      {
        id: '压缩机',
        name: '压缩机',
        keywords: kw('COMP 空压机 冷水机组 螺杆压缩机 制冷主机 热泵主机'),
        baseSize: [80, 76],
        ports: pxPorts([80, 76], [
          { x: 5, y: 38, name: 'SUCTION', dir: 'left' },
          { x: 75, y: 38, name: 'DISCH', dir: 'right' }
        ]),
        bodySvg:
          `<path d="M5 38H16M64 38H75"/>` +
          `<circle cx="40" cy="38" r="24" ${surfAttr()}/>` +
          `<path d="M23 22L59 30M23 54L59 46"/>`
      },
      {
        id: '流量计',
        name: '流量计',
        keywords: kw('FT FE FI 电磁流量计 涡街流量计 超声波水表 热量表'),
        baseSize: [80, 76],
        ports: pxPorts([80, 76], [
          { x: 5, y: 52, name: 'IN', dir: 'left' },
          { x: 75, y: 52, name: 'OUT', dir: 'right' },
          { x: 40, y: 5, name: 'SIG', dir: 'up' }
        ]),
        bodySvg:
          `<path d="M5 52H16M64 52H75M40 5V11M40 35V41M16 42V62M64 42V62"/>` +
          `<rect x="16" y="41" width="48" height="22" rx="2" ${surfAttr()}/>` +
          `<path d="M22 44Q40 52 58 44M22 60Q40 52 58 60" stroke-width="1.8"/>` +
          `<circle cx="40" cy="23" r="12" ${surfAttr()}/>` +
          symText('FT', 40, 23, 9.5)
      },
      {
        id: '压力变送器',
        name: '压力变送器',
        keywords: kw('PT PI PE 压力表 差压变送器 远传压力计 水压传感器'),
        baseSize: [64, 80],
        ports: pxPorts([64, 80], [
          { x: 32, y: 5, name: 'SIG', dir: 'up' },
          { x: 32, y: 75, name: 'PROC', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M32 5V14M32 54V75M24 65H40"/>` +
          `<circle cx="32" cy="34" r="20" ${surfAttr()}/>` +
          `<path d="M13 36H51" stroke-width="1.8"/>` +
          symText('PT', 32, 25, 11)
      }
    ]
  },

  // ================ 9. 自动化与仪表控制（新增 6 个，默认折叠，避让 新能源 / QF） ================
  {
    key: 'automation-instrumentation',
    name: '自动化与仪表控制',
    defaultCollapsed: true,
    items: [
      {
        id: 'PLC 控制器',
        name: 'PLC 控制器',
        keywords: kw('PLC RTU DCS 可编程控制器 工业主控 边缘网关'),
        baseSize: [96, 80],
        ports: pxPorts([96, 80], [
          { x: 48, y: 5, name: 'PWR', dir: 'up' },
          { x: 5, y: 28, name: 'DI1', dir: 'left' },
          { x: 5, y: 54, name: 'DI2', dir: 'left' },
          { x: 91, y: 28, name: 'DO1', dir: 'right' },
          { x: 91, y: 54, name: 'DO2', dir: 'right' },
          { x: 48, y: 75, name: 'BUS', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M48 5V12M48 68V75M5 28H14M5 54H14M82 28H91M82 54H91"/>` +
          `<rect x="14" y="12" width="68" height="56" rx="3" ${surfAttr()}/>` +
          `<path d="M14 24H82M22 18H26M31 18H35M40 18H44"/>` +
          symText('PLC', 48, 45, 14)
      },
      {
        id: '变频器',
        name: '变频器',
        keywords: kw('VFD VSD 变频调速器 软启动器 伺服驱动 电机变频'),
        baseSize: [80, 90],
        ports: pxPorts([80, 90], [
          { x: 40, y: 5, name: 'AC_IN', dir: 'up' },
          { x: 40, y: 85, name: 'UVW', dir: 'down' },
          { x: 5, y: 45, name: 'AI_CMD', dir: 'left' }
        ]),
        bodySvg:
          `<path d="M40 5V16M40 74V85M5 45H16"/>` +
          `<rect x="16" y="16" width="48" height="58" rx="3" ${surfAttr()}/>` +
          `<path d="M16 74L64 16M22 30Q26 23 30 30T38 30M40 58Q44 50 48 58T56 58M44 65L54 51"/>`
      },
      {
        id: '温度传感器',
        name: '温度传感器',
        keywords: kw('TT TE TI PT100 热电阻 热电偶 温度变送器'),
        baseSize: [64, 86],
        ports: pxPorts([64, 86], [
          { x: 32, y: 5, name: 'SIG', dir: 'up' },
          { x: 32, y: 81, name: 'PROBE', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M32 5V13M22 49H42"/>` +
          `<rect x="28" y="45" width="8" height="31" rx="4" ${surfAttr()}/>` +
          `<path d="M32 76V81"/>` +
          `<circle cx="32" cy="29" r="16" ${surfAttr()}/>` +
          symText('TT', 32, 29, 11)
      },
      {
        id: '液位传感器',
        name: '液位传感器',
        keywords: kw('LT LI LS 液位计 超声波液位 雷达液位 浮球液位'),
        baseSize: [68, 88],
        ports: pxPorts([68, 88], [
          { x: 34, y: 5, name: 'SIG', dir: 'up' },
          { x: 34, y: 83, name: 'LEVEL', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M34 5V13M20 46H48M34 45V72"/>` +
          `<circle cx="34" cy="29" r="16" ${surfAttr()}/>` +
          `<circle cx="34" cy="76" r="6" ${surfAttr()}/>` +
          `<path d="M24 58Q34 54 44 58M21 66Q34 61 47 66" stroke-width="1.8"/>` +
          symText('LT', 34, 29, 11)
      },
      {
        id: '阀门执行器',
        name: '阀门执行器',
        keywords: kw('MOV ACT 电动头 电动执行机构 气动执行器 风阀驱动器'),
        baseSize: [76, 80],
        ports: pxPorts([76, 80], [
          { x: 24, y: 5, name: 'CMD', dir: 'up' },
          { x: 52, y: 5, name: 'FB', dir: 'up' },
          { x: 38, y: 75, name: 'STEM', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M24 5V16M52 5V16M38 56V75M28 66H48M58 36H68M68 26V46"/>` +
          `<rect x="18" y="16" width="40" height="40" rx="6" ${surfAttr()}/>` +
          symText('M', 38, 36, 15)
      },
      {
        id: '声光报警器',
        name: '声光报警器',
        keywords: kw('ALM HORN 蜂鸣器 警示灯 火灾声光 声光警号'),
        baseSize: [72, 80],
        ports: pxPorts([72, 80], [
          { x: 25, y: 75, name: 'PWR', dir: 'down' },
          { x: 47, y: 75, name: 'TRIG', dir: 'down' }
        ]),
        bodySvg:
          `<path d="M25 64V75M47 64V75M36 8V16M14 16L20 22M58 16L52 22M8 38H15M57 38H64"/>` +
          `<path d="M20 56V38A16 16 0 0 1 52 38V56Z" ${surfAttr()}/>` +
          `<rect x="15" y="56" width="42" height="8" rx="2" ${surfAttr()}/>`
      }
    ]
  }
]

let cachedGroups: readonly BuiltinSymbolGroup[] | null = null
let cachedAllSymbols: readonly CustomSymbolDef[] | null = null
let cachedSymbolById: Map<string, CustomSymbolDef> | null = null
let cachedLegacyCoreIds: ReadonlySet<string> | null = null

function ensureBuiltinRegistry(): {
  groups: readonly BuiltinSymbolGroup[]
  all: readonly CustomSymbolDef[]
  byId: Map<string, CustomSymbolDef>
  legacyIds: ReadonlySet<string>
} {
  if (cachedGroups && cachedAllSymbols && cachedSymbolById && cachedLegacyCoreIds) {
    return {
      groups: cachedGroups,
      all: cachedAllSymbols,
      byId: cachedSymbolById,
      legacyIds: cachedLegacyCoreIds
    }
  }

  const all: CustomSymbolDef[] = []
  const byId = new Map<string, CustomSymbolDef>()
  const legacyIds = new Set<string>()

  const groups: BuiltinSymbolGroup[] = RAW_BUILTIN_GROUPS.map(groupSpec => {
    const symbols: CustomSymbolDef[] = groupSpec.items.map(item => {
      const svgSrc = wrapPureSvg(item.baseSize[0], item.baseSize[1], item.bodySvg)
      const validated = validateCustomSymbolDef({
        id: item.id,
        name: item.name,
        category: groupSpec.name,
        keywords: item.keywords,
        baseSize: item.baseSize,
        svgSrc,
        ports: item.ports,
        updatedAt: BUILTIN_UPDATED_AT
      })
      const frozen = deepFreezeDef(validated)
      all.push(frozen)
      byId.set(frozen.id, frozen)
      if (!groupSpec.defaultCollapsed) {
        legacyIds.add(frozen.id)
      }
      return frozen
    })
    Object.freeze(symbols)
    return Object.freeze({
      key: groupSpec.key,
      name: groupSpec.name,
      defaultCollapsed: groupSpec.defaultCollapsed,
      symbols
    })
  })

  cachedGroups = Object.freeze(groups)
  cachedAllSymbols = Object.freeze(all)
  cachedSymbolById = byId
  cachedLegacyCoreIds = legacyIds

  return {
    groups: cachedGroups,
    all: cachedAllSymbols,
    byId: cachedSymbolById,
    legacyIds: cachedLegacyCoreIds
  }
}

/**
 * 获取全部 9 个内置图元分组（前 6 组 defaultCollapsed=false 共 33 个，后 3 组 defaultCollapsed=true 共 29 个）。
 */
export function getBuiltinSymbolGroups(): readonly BuiltinSymbolGroup[] {
  return ensureBuiltinRegistry().groups
}

/**
 * 获取按分组顺序拍平的全部 62 个只读纯矢量内置图元列表（[0] 为 断路器1）。
 */
export function listBuiltinSymbols(): readonly CustomSymbolDef[] {
  return ensureBuiltinRegistry().all
}

/**
 * 按图元 ID O(1) 查询内置纯矢量图元定义。
 */
export function getBuiltinSymbolById(id: string): CustomSymbolDef | undefined {
  return ensureBuiltinRegistry().byId.get(id)
}

export function isBuiltinSymbolId(id: string): boolean {
  return ensureBuiltinRegistry().byId.has(id)
}

export function isLegacyCoreBuiltinSymbolId(id: string): boolean {
  return ensureBuiltinRegistry().legacyIds.has(id)
}

/**
 * 按名称与关键词检索内置图元库（大小写不敏感子串匹配，与左侧面板过滤口径一致）。
 */
export function searchBuiltinSymbols(query: string): CustomSymbolDef[] {
  const all = listBuiltinSymbols()
  const term = typeof query === 'string' ? query.trim().toLocaleLowerCase() : ''
  if (!term) return [...all]
  return all.filter(sym =>
    [sym.name, ...sym.keywords].some(val => val.toLocaleLowerCase().includes(term))
  )
}

/**
 * 构建内置一键示例自定义图元包（6 个多行业复合自定义图元，带两级 / 分类与 3~8 个命名归一化端口）。
 * 每次调用返回独立可变副本，全部通过 validateCustomSymbolDef 与 checkImage()。
 */
export function buildStarterCustomSymbolPack(): CustomSymbolPack {
  const rawStarterSymbols: CustomSymbolDef[] = [
    // 1. 微网/光储一体柜（6 口）
    {
      id: 'starter-microgrid-pv-ess-cabinet',
      name: '光储一体柜',
      category: '微网/一体柜',
      keywords: ['微网', '光储一体柜', 'PV', 'PCS', 'EMS', '储能一体机'],
      baseSize: [120, 96],
      svgSrc: wrapPureSvg(
        120,
        96,
        `<rect x="10" y="10" width="100" height="76" rx="4" ${surfAttr()} stroke="#2A6B62"/>` +
          `<path d="M0 34H10M0 68H10M110 34H120M110 68H120M60 0V10M60 86V96M10 26H110M60 26V86" stroke="#2A6B62"/>` +
          `<path d="M22 44H48M27 50H43M22 60H48M27 66H43M68 78L102 34M73 46Q77 40 81 46T89 46M86 68H98" stroke="#2A6B62" stroke-width="2"/>` +
          symText('EMS · PCS', 60, 18, 9.5, '#2A6B62'),
        '#2A6B62',
        2.2
      ),
      ports: [
        { rx: 0, ry: round6(34 / 96), name: 'PV_IN1', dir: 'left' },
        { rx: 0, ry: round6(68 / 96), name: 'PV_IN2', dir: 'left' },
        { rx: 1, ry: round6(34 / 96), name: 'AC_GRID', dir: 'right' },
        { rx: 1, ry: round6(68 / 96), name: 'AC_LOAD', dir: 'right' },
        { rx: 0.5, ry: 0, name: 'EMS_BUS', dir: 'up' },
        { rx: 0.5, ry: 1, name: 'PE_GND', dir: 'down' }
      ],
      updatedAt: BUILTIN_UPDATED_AT
    },

    // 2. 水务/三通电动调节阀（3 口）
    {
      id: 'starter-water-3way-motor-valve',
      name: '三通电动调节阀',
      category: '水务/调节阀组',
      keywords: ['水务', '三通电动调节阀', '3WAY', 'MOV', '混水阀', '分流阀'],
      baseSize: [96, 96],
      svgSrc: wrapPureSvg(
        96,
        96,
        `<path d="M0 54H14M82 54H96M48 84V96M48 32V54" stroke="#255E8A"/>` +
          `<circle cx="48" cy="18" r="14" ${surfAttr()} stroke="#255E8A"/>` +
          `<polygon points="14,38 48,54 14,70" ${surfAttr()} stroke="#255E8A"/>` +
          `<polygon points="82,38 48,54 82,70" ${surfAttr()} stroke="#255E8A"/>` +
          `<polygon points="32,84 48,54 64,84" ${surfAttr()} stroke="#255E8A"/>` +
          symText('M', 48, 18, 12, '#255E8A'),
        '#255E8A',
        2.2
      ),
      ports: [
        { rx: 0, ry: round6(54 / 96), name: 'IN_A', dir: 'left' },
        { rx: 1, ry: round6(54 / 96), name: 'OUT_AB', dir: 'right' },
        { rx: 0.5, ry: 1, name: 'IN_B', dir: 'down' }
      ],
      updatedAt: BUILTIN_UPDATED_AT
    },

    // 3. 暖通/双泵联动机组（4 口）
    {
      id: 'starter-hvac-dual-pump-skid',
      name: '双泵联动机组',
      category: '暖通/泵站撬块',
      keywords: ['暖通', '双泵联动机组', '一用一备', '变频泵组', '循环水机组'],
      baseSize: [128, 96],
      svgSrc: wrapPureSvg(
        128,
        96,
        `<rect x="12" y="10" width="104" height="76" rx="5" ${surfAttr()} stroke="#2A6B62"/>` +
          `<path d="M0 48H24M24 28V68M24 28H44M24 68H44M78 28H104M78 68H104M104 28V68M104 48H128M64 0V10M64 86V96" stroke="#2A6B62"/>` +
          `<circle cx="60" cy="28" r="13" ${surfAttr()} stroke="#2A6B62"/>` +
          `<circle cx="60" cy="68" r="13" ${surfAttr()} stroke="#2A6B62"/>` +
          `<polygon points="55,22 68,28 55,34" stroke="#2A6B62"/>` +
          `<polygon points="55,62 68,68 55,74" stroke="#2A6B62"/>`,
        '#2A6B62',
        2.2
      ),
      ports: [
        { rx: 0, ry: 0.5, name: 'RET_IN', dir: 'left' },
        { rx: 1, ry: 0.5, name: 'SUP_OUT', dir: 'right' },
        { rx: 0.5, ry: 0, name: 'BA_CTRL', dir: 'up' },
        { rx: 0.5, ry: 1, name: 'DRAIN', dir: 'down' }
      ],
      updatedAt: BUILTIN_UPDATED_AT
    },

    // 4. 自动化/8路IO采集模块（8 口）
    {
      id: 'starter-auto-8ch-io-module',
      name: '8路IO采集模块',
      category: '自动化/远程IO',
      keywords: ['自动化', '8路IO采集模块', 'RTU', 'RS485', 'Modbus', '数据采集'],
      baseSize: [112, 120],
      svgSrc: wrapPureSvg(
        112,
        120,
        `<rect x="14" y="8" width="84" height="104" rx="4" ${surfAttr()} stroke="#3F5250"/>` +
          `<path d="M0 24H14M0 48H14M0 72H14M0 96H14M98 24H112M98 48H112M98 72H112M98 96H112M14 34H98" stroke="#3F5250"/>` +
          `<circle cx="24" cy="48" r="2.5" fill="#3F5250" stroke="none"/>` +
          `<circle cx="24" cy="72" r="2.5" fill="#3F5250" stroke="none"/>` +
          `<circle cx="24" cy="96" r="2.5" fill="#3F5250" stroke="none"/>` +
          `<circle cx="88" cy="48" r="2.5" fill="#3F5250" stroke="none"/>` +
          `<circle cx="88" cy="72" r="2.5" fill="#3F5250" stroke="none"/>` +
          `<circle cx="88" cy="96" r="2.5" fill="#3F5250" stroke="none"/>` +
          symText('8-CH I/O', 56, 21, 10.5, '#3F5250') +
          symText('RTU', 56, 68, 12, '#3F5250'),
        '#3F5250',
        2.1
      ),
      ports: [
        { rx: 0, ry: 0.2, name: 'AI1', dir: 'left' },
        { rx: 0, ry: 0.4, name: 'AI2', dir: 'left' },
        { rx: 0, ry: 0.6, name: 'DI1', dir: 'left' },
        { rx: 0, ry: 0.8, name: 'DI2', dir: 'left' },
        { rx: 1, ry: 0.2, name: 'AO1', dir: 'right' },
        { rx: 1, ry: 0.4, name: 'DO1', dir: 'right' },
        { rx: 1, ry: 0.6, name: 'RS485', dir: 'right' },
        { rx: 1, ry: 0.8, name: 'DC24V', dir: 'right' }
      ],
      updatedAt: BUILTIN_UPDATED_AT
    },

    // 5. 电力/双母线分段单元（4 口）
    {
      id: 'starter-power-dual-bus-tie',
      name: '双母线分段单元',
      category: '电力/母线单元',
      keywords: ['电力', '双母线分段单元', '母联', '分段柜', '10kV母线'],
      baseSize: [140, 96],
      svgSrc: wrapPureSvg(
        140,
        96,
        `<rect x="10" y="10" width="120" height="76" rx="4" ${surfAttr()} stroke="#B83B2E"/>` +
          `<path d="M0 30H54M86 30H140" stroke="#B83B2E" stroke-width="3.2"/>` +
          `<rect x="54" y="20" width="32" height="20" rx="2" ${surfAttr()} stroke="#B83B2E"/>` +
          `<path d="M62 30L76 24M38 30V96M102 30V96M34 56L42 64M42 56L34 64M98 56L106 64M106 56L98 64" stroke="#B83B2E"/>`,
        '#B83B2E',
        2.2
      ),
      ports: [
        { rx: 0, ry: round6(30 / 96), name: 'BUS_I', dir: 'left' },
        { rx: 1, ry: round6(30 / 96), name: 'BUS_II', dir: 'right' },
        { rx: round6(38 / 140), ry: 1, name: 'FEED_I', dir: 'down' },
        { rx: round6(102 / 140), ry: 1, name: 'FEED_II', dir: 'down' }
      ],
      updatedAt: BUILTIN_UPDATED_AT
    },

    // 6. 化工/带液位反应釜（4 口）
    {
      id: 'starter-chem-reactor-vessel',
      name: '带液位反应釜',
      category: '化工/反应容器',
      keywords: ['化工', '带液位反应釜', '搅拌釜', '夹套釜', '过程容器'],
      baseSize: [104, 120],
      svgSrc: wrapPureSvg(
        104,
        120,
        `<path d="M52 0V8M0 38H20M84 68H104M52 106V120" stroke="#965E0F"/>` +
          `<rect x="40" y="8" width="24" height="16" rx="3" ${surfAttr()} stroke="#965E0F"/>` +
          `<path d="M20 40A32 14 0 0 1 84 40V92A32 14 0 0 1 20 92Z" ${surfAttr()} stroke="#965E0F"/>` +
          `<path d="M52 24V82M34 62L70 68M34 68L70 62M34 80H70M74 44V88M70 54H74M70 70H74" stroke="#965E0F"/>` +
          symText('M', 52, 16, 10, '#965E0F'),
        '#965E0F',
        2.2
      ),
      ports: [
        { rx: 0.5, ry: 0, name: 'AGIT_PWR', dir: 'up' },
        { rx: 0, ry: round6(38 / 120), name: 'FEED_IN', dir: 'left' },
        { rx: 1, ry: round6(68 / 120), name: 'JACKET', dir: 'right' },
        { rx: 0.5, ry: 1, name: 'BOTTOM_OUT', dir: 'down' }
      ],
      updatedAt: BUILTIN_UPDATED_AT
    }
  ]

  const symbols = rawStarterSymbols.map(item => validateCustomSymbolDef(item))
  return {
    format: CUSTOM_SYMBOL_PACK_FORMAT,
    version: CUSTOM_SYMBOL_PACK_VERSION,
    symbols
  }
}
