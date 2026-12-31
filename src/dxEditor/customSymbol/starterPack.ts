import { checkImage } from '@/monitor/document'
import {
  CUSTOM_SYMBOL_PACK_FORMAT,
  CUSTOM_SYMBOL_PACK_VERSION,
  DEFAULT_ENGINEERING_STROKE,
  DEFAULT_TEMPLATE_SURFACE_COLOR,
  encodeSvgDataUri,
  formatSvgNumber,
  round3,
  round6,
  validateCustomSymbolDef,
  type CustomSymbolDef,
  type CustomSymbolPack
} from './schema'

const STROKE = DEFAULT_ENGINEERING_STROKE
const SURFACE = DEFAULT_TEMPLATE_SURFACE_COLOR
const STARTER_UPDATED_AT = 1735560000000
const SAFE_SYMBOL_FONT = 'PingFang SC, Microsoft YaHei, sans-serif'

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
      updatedAt: STARTER_UPDATED_AT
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
      updatedAt: STARTER_UPDATED_AT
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
      updatedAt: STARTER_UPDATED_AT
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
      updatedAt: STARTER_UPDATED_AT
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
      updatedAt: STARTER_UPDATED_AT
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
      updatedAt: STARTER_UPDATED_AT
    }
  ]

  const symbols = rawStarterSymbols.map(item => validateCustomSymbolDef(item))
  return {
    format: CUSTOM_SYMBOL_PACK_FORMAT,
    version: CUSTOM_SYMBOL_PACK_VERSION,
    symbols
  }
}
