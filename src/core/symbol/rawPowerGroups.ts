import {
  CORE_ENGINEERING_STROKE,
  kw,
  pxPorts,
  surfAttr,
  type RawCoreGroupSpec
} from '#core/symbol/imageSafety'

export const RAW_POWER_GROUPS: readonly RawCoreGroupSpec[] = [
  {
    key: 'switch-protection',
    name: '开关与保护',
    defaultCollapsed: false,
    items: [
      {
        id: '断路器1', name: '断路器1', keywords: kw('QF CB 开关 断路器 真空断路器 保护'), baseSize: [90, 40],
        ports: pxPorts([90, 40], [{ x: 85, y: 20, name: 'P1', dir: 'right' }, { x: 5, y: 20, name: 'P2', dir: 'left' }]),
        bodySvg: `<rect x="15" y="6" width="59" height="28" rx="2" ${surfAttr()}/><path d="M5 20H15M74 20H85M25 20H33M56 20H64M33 20L54 11M53 16L59 24M59 16L53 24"/>`
      },
      {
        id: '断路器2', name: '断路器2', keywords: kw('QF CB 开关 断路器 手车开关 保护'), baseSize: [20, 69.647],
        ports: pxPorts([20, 69.647], [{ x: 10.000163, y: 65.000092, name: 'P1', dir: 'down' }, { x: 10.000163, y: 5, name: 'P2', dir: 'up' }]),
        bodySvg: `<rect x="2.5" y="15" width="15" height="40" rx="1.8" ${surfAttr()} stroke-width="2"/><path d="M10 5V15M10 55V65M6 10L10 6L14 10M6 60L10 64L14 60M7 23L13 29M13 23L7 29M10 47L6.5 33" stroke-width="1.9"/>`
      },
      {
        id: '断路器3', name: '断路器3', keywords: kw('QF CB 开关 断路器 保护'), baseSize: [90, 30],
        ports: pxPorts([90, 30], [{ x: 85.004426, y: 14.999977, name: 'P1', dir: 'right' }, { x: 5.004548, y: 14.999977, name: 'P2', dir: 'left' }]),
        bodySvg: `<rect x="26.5" y="5" width="37" height="20" rx="2" ${surfAttr()} stroke-width="2.1"/><path d="M5 15H26.5M63.5 15H85M13 9L7 15L13 21M19 9L13 15L19 21M77 9L83 15L77 21M71 9L77 15L71 21" stroke-width="2.1"/>`
      },
      {
        id: '刀闸', name: '刀闸', keywords: kw('QS DS 隔离开关 隔离刀闸 开关'), baseSize: [30, 90],
        ports: pxPorts([30, 90], [{ x: 10, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M10 5V24M3 24H17M10 62V84M10 62L27 25"/>`
      },
      {
        id: '接地刀闸', name: '接地刀闸', keywords: kw('QSG ES 接地开关 接地刀闸 地刀 开关'), baseSize: [50, 90],
        ports: pxPorts([50, 90], [{ x: 25, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M25 5V19.5M25 62V76M25 62L42 26M7 76H43M13 80.5H37M18 85H32"/><circle cx="25" cy="23" r="3.5" ${surfAttr()}/><circle cx="25" cy="62" r="3.5" ${surfAttr()}/>`
      },
      {
        id: '熔断器', name: '熔断器', keywords: kw('FU 保险 熔丝 跌落式熔断器 保护'), baseSize: [30, 90],
        ports: pxPorts([30, 90], [{ x: 15, y: 5, name: 'P1', dir: 'up' }, { x: 15, y: 85, name: 'P2', dir: 'down' }]),
        bodySvg: `<rect x="4" y="16" width="22" height="58" rx="1.5" ${surfAttr()} stroke-width="2.2"/><path d="M15 5V85" stroke-width="2.2"/>`
      },
      {
        id: '避雷器', name: '避雷器', keywords: kw('F FV MOA 氧化锌避雷器 浪涌保护 保护'), baseSize: [30, 100],
        ports: pxPorts([30, 100], [{ x: 15, y: 5.123711, name: 'P1', dir: 'up' }]),
        bodySvg: `<rect x="4" y="20" width="22" height="56" rx="1.5" ${surfAttr()} stroke-width="2.2"/><path d="M15 5.124V48M10.5 44L15 52L19.5 44M15 76V85M3 85H27M7 90H23M10.5 95H19.5" stroke-width="2.2"/>`
      }
    ]
  },
  {
    key: 'transformer',
    name: '变压器',
    defaultCollapsed: false,
    items: [
      {
        id: '两卷变', name: '两卷变', keywords: kw('T TM 主变 变压器 双绕组'), baseSize: [70, 90],
        ports: pxPorts([70, 90], [{ x: 40, y: 5, name: 'HV', dir: 'up' }, { x: 40, y: 86, name: 'LV', dir: 'down' }]),
        bodySvg: `<circle cx="40" cy="30" r="21" ${surfAttr()} stroke="none"/><circle cx="40" cy="60" r="21" ${surfAttr()} stroke="none"/><path d="M40 5V9M40 81V86"/><circle cx="40" cy="30" r="21"/><circle cx="40" cy="60" r="21"/><path d="M40 19V27M40 27L33 34M40 27L47 34M40 57L32 68H48Z" stroke-width="2"/>`
      },
      {
        id: '三卷变', name: '三卷变', keywords: kw('T TM 主变 变压器 三绕组'), baseSize: [90, 90],
        ports: pxPorts([90, 90], [{ x: 60, y: 5, name: 'HV', dir: 'up' }, { x: 10, y: 45, name: 'MV', dir: 'left' }, { x: 60, y: 86, name: 'LV', dir: 'down' }]),
        bodySvg: `<circle cx="60" cy="29" r="20" ${surfAttr()} stroke="none"/><circle cx="34" cy="45" r="20" ${surfAttr()} stroke="none"/><circle cx="60" cy="61" r="20" ${surfAttr()} stroke="none"/><path d="M60 5V9M10 45H14M60 81V86"/><circle cx="60" cy="29" r="20"/><circle cx="34" cy="45" r="20"/><circle cx="60" cy="61" r="20"/><path d="M60 19V26M60 26L54 32M60 26L66 32M31 39V45M31 45L26 50M31 45L36 50M60 58L53 68H67Z" stroke-width="1.9"/>`
      },
      {
        id: '双绕组变压器', name: '双绕组变压器', keywords: kw('T TM 主变 变压器 两卷变'), baseSize: [50, 140],
        ports: pxPorts([50, 140], [{ x: 25, y: 5, name: 'HV', dir: 'up' }, { x: 25, y: 135.000061, name: 'LV', dir: 'down' }]),
        bodySvg: `<circle cx="25" cy="52" r="21" ${surfAttr()} stroke="none"/><circle cx="25" cy="88" r="21" ${surfAttr()} stroke="none"/><path d="M25 5V31M25 109V135"/><circle cx="25" cy="52" r="21"/><circle cx="25" cy="88" r="21"/>`
      },
      {
        id: '三绕组变压器', name: '三绕组变压器', keywords: kw('T TM 主变 变压器 三卷变'), baseSize: [90, 90],
        ports: pxPorts([90, 90], [{ x: 30, y: 5, name: 'HV', dir: 'up' }]),
        bodySvg: `<circle cx="30" cy="29" r="20" ${surfAttr()} stroke="none"/><circle cx="58" cy="45" r="20" ${surfAttr()} stroke="none"/><circle cx="30" cy="61" r="20" ${surfAttr()} stroke="none"/><path d="M30 5V9"/><circle cx="30" cy="29" r="20"/><circle cx="58" cy="45" r="20"/><circle cx="30" cy="61" r="20"/>`
      },
      {
        id: '站用变', name: '站用变', keywords: kw('TM ST 站用变压器 所用变 厂用变 配电变压器 变压器'), baseSize: [70, 90],
        ports: pxPorts([70, 90], [{ x: 35, y: 5, name: 'HV', dir: 'up' }, { x: 35, y: 85, name: 'LV', dir: 'down' }]),
        bodySvg: `<circle cx="35" cy="33" r="16" ${surfAttr()} stroke="none"/><circle cx="35" cy="57" r="16" ${surfAttr()} stroke="none"/><path d="M35 5V17M35 73V85"/><circle cx="35" cy="33" r="16"/><circle cx="35" cy="57" r="16"/><path d="M35 25L28.5 36.5H41.5ZM29 51L35 57L41 51M35 57V65"/><path d="M51 57H61V66M55 66H67M57.5 70H64.5M59.5 74H62.5" stroke-width="2.1"/>`
      }
    ]
  },
  {
    key: 'metering',
    name: '互感器与线路',
    defaultCollapsed: false,
    items: [
      {
        id: '电流互感器', name: '电流互感器', keywords: kw('CT TA 测量 计量 互感器'), baseSize: [60, 80],
        ports: pxPorts([60, 80], [{ x: 30, y: 5, name: 'P1', dir: 'up' }, { x: 30, y: 75, name: 'P2', dir: 'down' }]),
        bodySvg: `<circle cx="30" cy="40" r="16" ${surfAttr()}/><path d="M30 5V75M46 40H54M50 35L53 45"/>`
      },
      {
        id: '电压互感器', name: '电压互感器', keywords: kw('PT VT TV 测量 计量 互感器'), baseSize: [60, 90],
        ports: pxPorts([60, 90], [{ x: 30, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<circle cx="30" cy="32" r="14" ${surfAttr()} stroke="none"/><circle cx="30" cy="50" r="14" ${surfAttr()} stroke="none"/><path d="M30 5V18M30 64V73M17 73H43M22 78H38M27 83H33"/><circle cx="30" cy="32" r="14"/><circle cx="30" cy="50" r="14"/>`
      },
      {
        id: '电缆终端', name: '电缆终端', keywords: kw('电缆头 电缆终端头 出线 线缆'), baseSize: [40, 70],
        ports: pxPorts([40, 70], [{ x: 20, y: 5, name: 'P1', dir: 'up' }, { x: 20, y: 65, name: 'P2', dir: 'down' }]),
        bodySvg: `<polygon points="8,30 32,30 20,16" ${surfAttr()}/><polygon points="8,40 32,40 20,54" ${surfAttr()}/><path d="M20 5V65"/>`
      },
      {
        id: '电缆分支箱', name: '电缆分支箱', keywords: kw('DFW 分接箱 电缆分接箱 环网分接 电缆 线路'), baseSize: [90, 70],
        ports: pxPorts([90, 70], [{ x: 45, y: 5, name: 'IN', dir: 'up' }, { x: 20, y: 65, name: 'OUT1', dir: 'down' }, { x: 45, y: 65, name: 'OUT2', dir: 'down' }, { x: 70, y: 65, name: 'OUT3', dir: 'down' }]),
        bodySvg: `<rect x="10" y="16" width="70" height="38" rx="3" ${surfAttr()} stroke-dasharray="5 3"/><path d="M18 35H72" stroke-width="3.2"/><path d="M45 5V35M20 35V65M45 35V65M70 35V65"/><circle cx="20" cy="35" r="2.6" fill="${CORE_ENGINEERING_STROKE}" stroke="none"/><circle cx="45" cy="35" r="2.6" fill="${CORE_ENGINEERING_STROKE}" stroke="none"/><circle cx="70" cy="35" r="2.6" fill="${CORE_ENGINEERING_STROKE}" stroke="none"/>`
      },
      {
        id: '出线箭头', name: '出线箭头', keywords: kw('线路 馈线 出线 方向'), baseSize: [40, 60],
        ports: pxPorts([40, 60], [{ x: 20, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M20 5V40"/><polygon points="9,38 31,38 20,54" ${surfAttr()}/>`
      }
    ]
  },
  {
    key: 'new-energy',
    name: '新能源与储能',
    defaultCollapsed: false,
    items: [
      {
        id: '光伏电源', name: '光伏电源', keywords: kw('PV 光伏 光伏发电 太阳能 新能源 分布式电源 逆变器'), baseSize: [80, 80],
        ports: pxPorts([80, 80], [{ x: 40, y: 5, name: 'AC', dir: 'up' }]),
        bodySvg: `<path d="M40 5V20"/><rect x="13" y="20" width="54" height="52" rx="2" ${surfAttr()}/><path d="M13 72L67 20M20 35Q24 27 28 35T36 35M44 57H60M44 62H49M55 62H60"/>`
      },
      {
        id: '光伏阵列', name: '光伏阵列', keywords: kw('PV DC 光伏板 太阳能 直流 组件 方阵 新能源'), baseSize: [80, 80],
        ports: pxPorts([80, 80], [{ x: 40, y: 5, name: 'DC', dir: 'up' }]),
        bodySvg: `<path d="M40 5V25M40 60V71M25 71H55M51 9H65M51 15H56M60 15H65"/><polygon points="16,25 64,25 73,60 7,60" ${surfAttr()}/><path d="M40 25V60M28 25L23.5 60M52 25L56.5 60M13 37H67M10 48H70"/>`
      },
      {
        id: '并网逆变器', name: '并网逆变器', keywords: kw('INV PV 逆变器 光伏逆变器 并网 新能源'), baseSize: [80, 90],
        ports: pxPorts([80, 90], [{ x: 40, y: 5, name: 'AC', dir: 'up' }, { x: 40, y: 85, name: 'DC', dir: 'down' }]),
        bodySvg: `<path d="M40 5V18M40 72V85"/><rect x="16" y="18" width="48" height="54" rx="2" ${surfAttr()}/><path d="M16 72L64 18M22 33Q26 25 30 33T38 33M43 55H58M43 61H48M53 61H58M7 59V31M3.5 37L7 30L10.5 37"/>`
      },
      {
        id: '风电机组', name: '风电机组', keywords: kw('WTG WT 风电 风力发电 风机 新能源 分布式电源'), baseSize: [60, 70],
        ports: pxPorts([60, 70], [{ x: 30, y: 5, name: 'AC', dir: 'up' }]),
        bodySvg: `<path d="M30 5V21"/><circle cx="30" cy="42" r="21" ${surfAttr()}/><circle cx="30" cy="42" r="3"/><path d="M30 39Q26.5 32 30 25Q33.5 32 30 39M32.6 43.5Q40 43 44.7 50.5Q36.5 50 32.6 43.5M27.4 43.5Q23.5 50 15.3 50.5Q20 43 27.4 43.5"/>`
      },
      {
        id: '储能变流器', name: '储能变流器', keywords: kw('PCS BESS 储能 变流器 双向变流器 新能源'), baseSize: [80, 90],
        ports: pxPorts([80, 90], [{ x: 40, y: 5, name: 'AC', dir: 'up' }, { x: 40, y: 85, name: 'DC', dir: 'down' }]),
        bodySvg: `<path d="M40 5V18M40 72V85"/><rect x="16" y="18" width="48" height="54" rx="2" ${surfAttr()}/><path d="M16 72L64 18M22 33Q26 25 30 33T38 33M43 55H58M43 61H48M53 61H58M7 31V59M3.5 36L7 30L10.5 36M3.5 54L7 60L10.5 54"/>`
      },
      {
        id: '储能电池簇', name: '储能电池簇', keywords: kw('BESS BMS 电池簇 电池堆 储能电池 储能 新能源'), baseSize: [70, 80],
        ports: pxPorts([70, 80], [{ x: 35, y: 5, name: 'DC', dir: 'up' }]),
        bodySvg: `<path d="M35 5V18"/><rect x="13" y="18" width="44" height="54" rx="2" ${surfAttr()}/><path d="M35 18V29M21 29H49M35 37V48M21 48H49M35 56V65"/><path d="M28 37H42M28 56H42" stroke-width="3.2"/><path d="M21 21V25M19 23H23" stroke-width="2"/>`
      },
      {
        id: '充电桩', name: '充电桩', keywords: kw('EV EVSE 电动汽车 充电设施 直流快充 交流桩 新能源 负荷'), baseSize: [70, 80],
        ports: pxPorts([70, 80], [{ x: 35, y: 5, name: 'AC', dir: 'up' }]),
        bodySvg: `<path d="M35 5V18"/><rect x="15" y="18" width="32" height="52" rx="3" ${surfAttr()}/><path d="M10 70H52M34 28L24 44H32L28 58L39 41H31ZM47 34H54Q59 34 59 40V56Q59 61 54 61H51M54 27V34M51 27H57"/>`
      }
    ]
  },
  {
    key: 'generation',
    name: '发电与负荷',
    defaultCollapsed: false,
    items: [
      {
        id: '发电机', name: '发电机', keywords: kw('G 同步发电机 发电 电源'), baseSize: [60, 70],
        ports: pxPorts([60, 70], [{ x: 30, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M30 5V21"/><circle cx="30" cy="42" r="21" ${surfAttr()}/><path d="M38.5 35A11 11 0 1 0 38.5 49V42H30.5"/>`
      },
      {
        id: '电动机', name: '电动机', keywords: kw('M 电机 负荷'), baseSize: [60, 70],
        ports: pxPorts([60, 70], [{ x: 30, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M30 5V21"/><circle cx="30" cy="42" r="21" ${surfAttr()}/><path d="M20 52V32L30 46L40 32V52"/>`
      },
      {
        id: '负荷', name: '负荷', keywords: kw('用电负荷 馈线 负载'), baseSize: [50, 60],
        ports: pxPorts([50, 60], [{ x: 25, y: 5, name: 'P1', dir: 'up' }]),
        bodySvg: `<path d="M25 5V26"/><polygon points="6,26 44,26 25,55" ${surfAttr()}/>`
      }
    ]
  },
  {
    key: 'power-other',
    name: '电源与其余元件',
    defaultCollapsed: false,
    items: [
      {
        id: '电源', name: '电源', keywords: kw('系统电源 进线 电网 电源'), baseSize: [70, 70],
        ports: pxPorts([70, 70], [{ x: 15, y: 34.999939, name: 'N', dir: 'left' }, { x: 55, y: 34.999939, name: 'P', dir: 'right' }]),
        bodySvg: `<circle cx="35" cy="35" r="28" ${surfAttr()}/><path d="M16 35H28M42 35H54M48 29V41"/>`
      },
      {
        id: '电池', name: '电池', keywords: kw('GB DC 蓄电池 直流电源 电池'), baseSize: [99.993, 30],
        ports: pxPorts([99.993, 30], [{ x: 5, y: 15.096774, name: 'N', dir: 'left' }, { x: 95, y: 15.09668, name: 'P', dir: 'right' }]),
        bodySvg: `<path d="M5 15.097H27M72 15.097H95M36 3V27M55 3V27M72 3V27"/><path d="M27 9V21M45 9V21M64 9V21" stroke-width="3.2"/>`
      },
      {
        id: '电容器', name: '电容器', keywords: kw('C 补偿电容器 无功补偿 电容'), baseSize: [80, 79.684],
        ports: pxPorts([80, 79.684], [{ x: 39.999825, y: 5, name: 'P1', dir: 'up' }, { x: 40.00024, y: 74.999886, name: 'P2', dir: 'down' }]),
        bodySvg: `<path d="M40 5V31M40 48V75M12 31H68M12 48H68"/>`
      },
      {
        id: '电抗器', name: '电抗器', keywords: kw('L 限流电抗器 并联电抗器 电抗'), baseSize: [60, 100],
        ports: pxPorts([60, 100], [{ x: 30, y: 10, name: 'P1', dir: 'up' }, { x: 30, y: 90, name: 'P2', dir: 'down' }]),
        bodySvg: `<path d="M8 10H52M30 10V23M30 23A25 25 0 1 1 5 48H30V90"/>`
      },
      {
        id: '消弧线圈', name: '消弧线圈', keywords: kw('L ARC 中性点接地 谐振接地 补偿线圈 电抗器'), baseSize: [60, 90],
        ports: pxPorts([60, 90], [{ x: 30, y: 5, name: 'P1', dir: 'up' }, { x: 30, y: 85, name: 'P2', dir: 'down' }]),
        bodySvg: `<path d="M30 5V21M30 69V85"/><path d="M30 21A8 8 0 0 1 30 37A8 8 0 0 1 30 53A8 8 0 0 1 30 69"/><path d="M21 23V41M21 49V67"/><path d="M12 67L48 25M41 25H48V32"/>`
      },
      {
        id: '接地', name: '接地', keywords: kw('PE GND 保护接地 工作接地 接地网'), baseSize: [80, 71],
        ports: pxPorts([80, 71], [{ x: 40.000103, y: 5, name: 'PE', dir: 'up' }]),
        bodySvg: `<path d="M40 5V27M8 27H72M18 46H62M28 64H52"/>`
      }
    ]
  }
]
