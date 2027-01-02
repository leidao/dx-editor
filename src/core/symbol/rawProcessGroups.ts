import {
  CORE_ENGINEERING_STROKE,
  kw,
  pxPorts,
  surfAttr,
  symText,
  type RawCoreGroupSpec
} from '#core/symbol/imageSafety'

export const RAW_PROCESS_GROUPS: readonly RawCoreGroupSpec[] = [
  {
    key: 'water-hvac-process',
    name: '水务与暖通过程',
    defaultCollapsed: true,
    items: [
      {
        id: '调节阀', name: '调节阀', keywords: kw('CV FCV TCV 控制阀 气动调节阀 电动调节阀 比例阀'), baseSize: [80, 76],
        ports: pxPorts([80, 76], [{ x: 5, y: 50, name: 'IN', dir: 'left' }, { x: 75, y: 50, name: 'OUT', dir: 'right' }, { x: 40, y: 5, name: 'CTRL', dir: 'up' }]),
        bodySvg: `<path d="M5 50H14M66 50H75M40 5V14M40 28V50"/><path d="M26 28A14 14 0 0 1 54 28Z" ${surfAttr()}/><polygon points="14,35 40,50 14,65" ${surfAttr()}/><polygon points="66,35 40,50 66,65" ${surfAttr()}/>`
      },
      {
        id: '止回阀', name: '止回阀', keywords: kw('NRV CHECK 单向阀 逆止阀 止回门 防倒流阀'), baseSize: [80, 60],
        ports: pxPorts([80, 60], [{ x: 5, y: 30, name: 'IN', dir: 'left' }, { x: 75, y: 30, name: 'OUT', dir: 'right' }]),
        bodySvg: `<path d="M5 30H16M64 30H75"/><rect x="16" y="14" width="48" height="32" rx="2.5" ${surfAttr()}/><path d="M22 18V42M22 18L56 42M49 42H57V34"/><circle cx="22" cy="18" r="3" fill="${CORE_ENGINEERING_STROKE}" stroke="none"/>`
      },
      {
        id: '离心泵', name: '离心泵', keywords: kw('PUMP 循环水泵 增压泵 给水泵 冷冻泵 冷却水泵'), baseSize: [80, 76],
        ports: pxPorts([80, 76], [{ x: 5, y: 42, name: 'IN', dir: 'left' }, { x: 75, y: 21, name: 'OUT', dir: 'right' }]),
        bodySvg: `<path d="M5 42H16M18 68L27 58M55 68L46 58M14 68H60"/><rect x="36" y="15" width="39" height="12" ${surfAttr()}/><circle cx="38" cy="41" r="22" ${surfAttr()}/><polygon points="31,32 49,41 31,50"/>`
      },
      {
        id: '换热器', name: '换热器', keywords: kw('HEX PHE 板式换热器 管壳式换热器 热交换器 汽水换热'), baseSize: [96, 76],
        ports: pxPorts([96, 76], [{ x: 26, y: 5, name: 'H_IN', dir: 'up' }, { x: 70, y: 71, name: 'H_OUT', dir: 'down' }, { x: 5, y: 38, name: 'C_IN', dir: 'left' }, { x: 91, y: 38, name: 'C_OUT', dir: 'right' }]),
        bodySvg: `<path d="M26 5V14M70 62V71M5 38H14M82 38H91"/><rect x="14" y="14" width="68" height="48" rx="8" ${surfAttr()}/><path d="M14 38H24L32 23L44 53L56 23L68 53L74 38H82"/>`
      },
      {
        id: '储罐水箱', name: '储罐水箱', keywords: kw('TANK 蓄水箱 缓冲罐 膨胀水箱 储液罐 清水池'), baseSize: [84, 96],
        ports: pxPorts([84, 96], [{ x: 5, y: 30, name: 'IN', dir: 'left' }, { x: 79, y: 74, name: 'OUT', dir: 'right' }, { x: 42, y: 5, name: 'VENT', dir: 'up' }]),
        bodySvg: `<path d="M5 30H16M68 74H79M42 5V14"/><path d="M16 24Q42 10 68 24V82H16Z" ${surfAttr()}/><path d="M16 56Q29 50 42 56T68 56M58 32V72M54 40H58M54 52H58M54 64H58"/>`
      },
      {
        id: '离心风机', name: '离心风机', keywords: kw('FAN AHU 送风机 排风机 鼓风机 引风机 新风机'), baseSize: [80, 76],
        ports: pxPorts([80, 76], [{ x: 5, y: 44, name: 'IN', dir: 'left' }, { x: 57, y: 5, name: 'OUT', dir: 'up' }]),
        bodySvg: `<path d="M5 44H16M18 69H58"/><rect x="49" y="5" width="16" height="36" ${surfAttr()}/><circle cx="38" cy="44" r="22" ${surfAttr()}/><circle cx="38" cy="44" r="8"/><path d="M38 22V36M60 44H46M38 66V52M16 44H30" stroke-width="1.9"/>`
      },
      {
        id: '压缩机', name: '压缩机', keywords: kw('COMP 空压机 冷水机组 螺杆压缩机 制冷主机 热泵主机'), baseSize: [80, 76],
        ports: pxPorts([80, 76], [{ x: 5, y: 38, name: 'SUCTION', dir: 'left' }, { x: 75, y: 38, name: 'DISCH', dir: 'right' }]),
        bodySvg: `<path d="M5 38H16M64 38H75"/><circle cx="40" cy="38" r="24" ${surfAttr()}/><path d="M23 22L59 30M23 54L59 46"/>`
      },
      {
        id: '流量计', name: '流量计', keywords: kw('FT FE FI 电磁流量计 涡街流量计 超声波水表 热量表'), baseSize: [80, 76],
        ports: pxPorts([80, 76], [{ x: 5, y: 52, name: 'IN', dir: 'left' }, { x: 75, y: 52, name: 'OUT', dir: 'right' }, { x: 40, y: 5, name: 'SIG', dir: 'up' }]),
        bodySvg: `<path d="M5 52H16M64 52H75M40 5V11M40 35V41M16 42V62M64 42V62"/><rect x="16" y="41" width="48" height="22" rx="2" ${surfAttr()}/><path d="M22 44Q40 52 58 44M22 60Q40 52 58 60" stroke-width="1.8"/><circle cx="40" cy="23" r="12" ${surfAttr()}/>` + symText('FT', 40, 23, 9.5)
      },
      {
        id: '压力变送器', name: '压力变送器', keywords: kw('PT PI PE 压力表 差压变送器 远传压力计 水压传感器'), baseSize: [64, 80],
        ports: pxPorts([64, 80], [{ x: 32, y: 5, name: 'SIG', dir: 'up' }, { x: 32, y: 75, name: 'PROC', dir: 'down' }]),
        bodySvg: `<path d="M32 5V14M32 54V75M24 65H40"/><circle cx="32" cy="34" r="20" ${surfAttr()}/><path d="M13 36H51" stroke-width="1.8"/>` + symText('PT', 32, 25, 11)
      }
    ]
  },
  {
    key: 'automation-instrumentation',
    name: '自动化与仪表控制',
    defaultCollapsed: true,
    items: [
      {
        id: 'PLC 控制器', name: 'PLC 控制器', keywords: kw('PLC RTU DCS 可编程控制器 工业主控 边缘网关'), baseSize: [96, 80],
        ports: pxPorts([96, 80], [{ x: 48, y: 5, name: 'PWR', dir: 'up' }, { x: 5, y: 28, name: 'DI1', dir: 'left' }, { x: 5, y: 54, name: 'DI2', dir: 'left' }, { x: 91, y: 28, name: 'DO1', dir: 'right' }, { x: 91, y: 54, name: 'DO2', dir: 'right' }, { x: 48, y: 75, name: 'BUS', dir: 'down' }]),
        bodySvg: `<path d="M48 5V12M48 68V75M5 28H14M5 54H14M82 28H91M82 54H91"/><rect x="14" y="12" width="68" height="56" rx="3" ${surfAttr()}/><path d="M14 24H82M22 18H26M31 18H35M40 18H44"/>` + symText('PLC', 48, 45, 14)
      },
      {
        id: '变频器', name: '变频器', keywords: kw('VFD VSD 变频调速器 软启动器 伺服驱动 电机变频'), baseSize: [80, 90],
        ports: pxPorts([80, 90], [{ x: 40, y: 5, name: 'AC_IN', dir: 'up' }, { x: 40, y: 85, name: 'UVW', dir: 'down' }, { x: 5, y: 45, name: 'AI_CMD', dir: 'left' }]),
        bodySvg: `<path d="M40 5V16M40 74V85M5 45H16"/><rect x="16" y="16" width="48" height="58" rx="3" ${surfAttr()}/><path d="M16 74L64 16M22 30Q26 23 30 30T38 30M40 58Q44 50 48 58T56 58M44 65L54 51"/>`
      },
      {
        id: '温度传感器', name: '温度传感器', keywords: kw('TT TE TI PT100 热电阻 热电偶 温度变送器'), baseSize: [64, 86],
        ports: pxPorts([64, 86], [{ x: 32, y: 5, name: 'SIG', dir: 'up' }, { x: 32, y: 81, name: 'PROBE', dir: 'down' }]),
        bodySvg: `<path d="M32 5V13M22 49H42"/><rect x="28" y="45" width="8" height="31" rx="4" ${surfAttr()}/><path d="M32 76V81"/><circle cx="32" cy="29" r="16" ${surfAttr()}/>` + symText('TT', 32, 29, 11)
      },
      {
        id: '液位传感器', name: '液位传感器', keywords: kw('LT LI LS 液位计 超声波液位 雷达液位 浮球液位'), baseSize: [68, 88],
        ports: pxPorts([68, 88], [{ x: 34, y: 5, name: 'SIG', dir: 'up' }, { x: 34, y: 83, name: 'LEVEL', dir: 'down' }]),
        bodySvg: `<path d="M34 5V13M20 46H48M34 45V72"/><circle cx="34" cy="29" r="16" ${surfAttr()}/><circle cx="34" cy="76" r="6" ${surfAttr()}/><path d="M24 58Q34 54 44 58M21 66Q34 61 47 66" stroke-width="1.8"/>` + symText('LT', 34, 29, 11)
      },
      {
        id: '阀门执行器', name: '阀门执行器', keywords: kw('MOV ACT 电动头 电动执行机构 气动执行器 风阀驱动器'), baseSize: [76, 80],
        ports: pxPorts([76, 80], [{ x: 24, y: 5, name: 'CMD', dir: 'up' }, { x: 52, y: 5, name: 'FB', dir: 'up' }, { x: 38, y: 75, name: 'STEM', dir: 'down' }]),
        bodySvg: `<path d="M24 5V16M52 5V16M38 56V75M28 66H48M58 36H68M68 26V46"/><rect x="18" y="16" width="40" height="40" rx="6" ${surfAttr()}/>` + symText('M', 38, 36, 15)
      },
      {
        id: '声光报警器', name: '声光报警器', keywords: kw('ALM HORN 蜂鸣器 警示灯 火灾声光 声光警号'), baseSize: [72, 80],
        ports: pxPorts([72, 80], [{ x: 25, y: 75, name: 'PWR', dir: 'down' }, { x: 47, y: 75, name: 'TRIG', dir: 'down' }]),
        bodySvg: `<path d="M25 64V75M47 64V75M36 8V16M14 16L20 22M58 16L52 22M8 38H15M57 38H64"/><path d="M20 56V38A16 16 0 0 1 52 38V56Z" ${surfAttr()}/><rect x="15" y="56" width="42" height="8" rx="2" ${surfAttr()}/>`
      }
    ]
  }
]
