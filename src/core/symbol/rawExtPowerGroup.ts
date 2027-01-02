import { kw, pxPorts, surfAttr, symText, type RawCoreGroupSpec } from '#core/symbol/imageSafety'

export const RAW_EXT_POWER_GROUP: RawCoreGroupSpec = {
  key: 'ext-power-distribution',
  name: '扩展电力与配电',
  defaultCollapsed: true,
  items: [
    {
      id: '负荷开关', name: '负荷开关', keywords: kw('QL FN FKN 负荷隔离开关 环网开关 配电开关'), baseSize: [52, 90],
      ports: pxPorts([52, 90], [{ x: 26, y: 5, name: 'IN', dir: 'up' }, { x: 26, y: 85, name: 'OUT', dir: 'down' }]),
      bodySvg: `<rect x="7" y="14" width="38" height="62" rx="3" ${surfAttr()}/><path d="M26 5V23M19 23H33M26 63V85M26 63L38 29"/><circle cx="26" cy="27" r="4" ${surfAttr()}/>`
    },
    {
      id: '双电源切换开关', name: '双电源切换开关', keywords: kw('ATS ATSE 双电源 备自投 自投自复 切换开关'), baseSize: [92, 84],
      ports: pxPorts([92, 84], [{ x: 24, y: 5, name: 'N1', dir: 'up' }, { x: 68, y: 5, name: 'N2', dir: 'up' }, { x: 46, y: 79, name: 'LOAD', dir: 'down' }]),
      bodySvg: `<rect x="8" y="14" width="76" height="56" rx="3" ${surfAttr()}/><path d="M24 5V26M68 5V26M46 56V79M46 56L26 28"/><path d="M25 40H67" stroke-dasharray="4 3" stroke-width="1.8"/><circle cx="24" cy="26" r="3" ${surfAttr()}/><circle cx="68" cy="26" r="3" ${surfAttr()}/>` + symText('ATS', 64, 57, 10)
    },
    {
      id: '手车开关', name: '手车开关', keywords: kw('VCB CB 抽出式 移开式 中置柜 高压手车'), baseSize: [52, 96],
      ports: pxPorts([52, 96], [{ x: 26, y: 5, name: 'TOP', dir: 'up' }, { x: 26, y: 91, name: 'BOT', dir: 'down' }]),
      bodySvg: `<rect x="9" y="24" width="34" height="48" rx="2.5" ${surfAttr()}/><path d="M26 5V24M26 72V91M19 15L26 8L33 15M19 21L26 14L33 21M19 75L26 82L33 75M19 81L26 88L33 81"/><path d="M22 33L30 41M30 33L22 41M26 62L18 44"/>`
    },
    {
      id: '接触器', name: '接触器', keywords: kw('KM CJX 交流接触器 直流接触器 电磁接触器 电机控制'), baseSize: [64, 86],
      ports: pxPorts([64, 86], [{ x: 38, y: 5, name: 'L1', dir: 'up' }, { x: 38, y: 81, name: 'T1', dir: 'down' }]),
      bodySvg: `<rect x="7" y="34" width="18" height="18" rx="1.5" ${surfAttr()}/><path d="M38 5V26M38 60V81M38 60L50 28M38 22A6 6 0 0 1 38 34"/><path d="M25 43H43" stroke-dasharray="3 3" stroke-width="1.8"/>`
    },
    {
      id: '接地变', name: '接地变', keywords: kw('TZ DKSC Z型变 曲折变 中性点变压器 接地变压器'), baseSize: [76, 90],
      ports: pxPorts([76, 90], [{ x: 34, y: 5, name: 'BUS', dir: 'up' }, { x: 34, y: 85, name: 'N', dir: 'down' }]),
      bodySvg: `<circle cx="34" cy="45" r="24" ${surfAttr()}/><path d="M34 5V21M34 69V85M34 45V33L40 28M34 45L24 52L24 59M34 45L44 52L44 59"/><path d="M58 45H67V62M61 62H73M63.5 66H70.5M65.5 70H68.5" stroke-width="2"/>`
    },
    {
      id: '隔离变压器', name: '隔离变压器', keywords: kw('TI 屏蔽变 安全隔离变 UPS变压器 净化变'), baseSize: [76, 92],
      ports: pxPorts([76, 92], [{ x: 36, y: 5, name: 'PRI', dir: 'up' }, { x: 36, y: 87, name: 'SEC', dir: 'down' }]),
      bodySvg: `<rect x="10" y="15" width="52" height="62" rx="4" ${surfAttr()}/><path d="M36 5V15M36 77V87"/><circle cx="36" cy="31" r="11"/><circle cx="36" cy="61" r="11"/><path d="M16 46H66" stroke-dasharray="4 3" stroke-width="2"/><path d="M66 46V56M61 56H71M63.5 60H68.5" stroke-width="1.9"/>`
    },
    {
      id: '并网柜', name: '并网柜', keywords: kw('GCB 并网开关柜 同期柜 联络柜 成套开关柜'), baseSize: [76, 96],
      ports: pxPorts([76, 96], [{ x: 38, y: 5, name: 'GRID', dir: 'up' }, { x: 38, y: 91, name: 'FEED', dir: 'down' }]),
      bodySvg: `<rect x="12" y="14" width="52" height="68" rx="3" ${surfAttr()}/><path d="M38 5V14M38 82V91M12 30H64M20 22H32M46 22H56M38 34V44M38 62V76M38 62L30 46M34 41L42 47M42 41L34 47"/>`
    },
    {
      id: '配电箱', name: '配电箱', keywords: kw('AL AP PZ30 动力配电箱 照明箱 低压终端箱'), baseSize: [80, 84],
      ports: pxPorts([80, 84], [{ x: 40, y: 5, name: 'IN', dir: 'up' }, { x: 20, y: 79, name: 'F1', dir: 'down' }, { x: 40, y: 79, name: 'F2', dir: 'down' }, { x: 60, y: 79, name: 'F3', dir: 'down' }]),
      bodySvg: `<rect x="10" y="18" width="60" height="48" rx="2.5" ${surfAttr()}/><path d="M40 5V18M20 66V79M40 66V79M60 66V79M10 66L70 18M10 50L50 18M30 66L70 34"/>`
    },
    {
      id: '零序电流互感器', name: '零序电流互感器', keywords: kw('ZCT LJ 零序CT 剩余电流互感器 漏电检测 接地选线'), baseSize: [72, 80],
      ports: pxPorts([72, 80], [{ x: 32, y: 5, name: 'L_IN', dir: 'up' }, { x: 32, y: 75, name: 'L_OUT', dir: 'down' }, { x: 67, y: 40, name: 'I0', dir: 'right' }]),
      bodySvg: `<ellipse cx="32" cy="40" rx="22" ry="11" ${surfAttr()}/><path d="M32 5V75M54 40H67"/>` + symText('I0', 56, 26, 9.5)
    },
    {
      id: '继电器', name: '继电器', keywords: kw('KA KT 中间继电器 时间继电器 保护继电器 控制继电器'), baseSize: [76, 76],
      ports: pxPorts([76, 76], [{ x: 22, y: 5, name: 'A1', dir: 'up' }, { x: 22, y: 71, name: 'A2', dir: 'down' }, { x: 56, y: 5, name: 'COM', dir: 'up' }, { x: 56, y: 71, name: 'NO', dir: 'down' }]),
      bodySvg: `<rect x="10" y="25" width="24" height="26" rx="1.5" ${surfAttr()}/><path d="M22 5V25M22 51V71M14 47L30 29M56 5V26M56 52V71M56 52L66 28"/><path d="M34 38H59" stroke-dasharray="3 3" stroke-width="1.8"/>`
    },
    {
      id: '多功能电表', name: '多功能电表', keywords: kw('WHM PJ 电能表 智能电表 电力监控仪表 计量表'), baseSize: [76, 80],
      ports: pxPorts([76, 80], [{ x: 38, y: 5, name: 'IN', dir: 'up' }, { x: 38, y: 75, name: 'OUT', dir: 'down' }]),
      bodySvg: `<rect x="12" y="14" width="52" height="52" rx="3.5" ${surfAttr()}/><rect x="19" y="22" width="38" height="18" rx="1.5" ${surfAttr()} stroke-width="1.8"/><path d="M38 5V14M38 66V75M23 55H29M35 55H41M47 55H53"/>` + symText('kWh', 38, 31, 10)
    },
    {
      id: '汇流箱', name: '汇流箱', keywords: kw('PVS DCB 直流汇流 组串汇流箱 多路汇流 配电汇流'), baseSize: [96, 78],
      ports: pxPorts([96, 78], [{ x: 48, y: 5, name: 'SUM_OUT', dir: 'up' }, { x: 18, y: 73, name: 'CH1', dir: 'down' }, { x: 38, y: 73, name: 'CH2', dir: 'down' }, { x: 58, y: 73, name: 'CH3', dir: 'down' }, { x: 78, y: 73, name: 'CH4', dir: 'down' }]),
      bodySvg: `<rect x="8" y="16" width="80" height="46" rx="3" ${surfAttr()}/><path d="M16 28H80" stroke-width="3"/><path d="M48 5V28M18 28V73M38 28V73M58 28V73M78 28V73"/><path d="M14 48H22L18 40ZM34 48H42L38 40ZM54 48H62L58 40ZM74 48H82L78 40Z" stroke-width="1.8"/>`
    },
    {
      id: '升压箱变', name: '升压箱变', keywords: kw('YB ZGS 箱式变电站 欧式箱变 美式箱变 预装式变电站'), baseSize: [96, 80],
      ports: pxPorts([96, 80], [{ x: 5, y: 44, name: 'LV', dir: 'left' }, { x: 91, y: 44, name: 'HV', dir: 'right' }]),
      bodySvg: `<rect x="12" y="20" width="72" height="48" rx="2" ${surfAttr()}/><polygon points="8,20 48,10 88,20" ${surfAttr()}/><path d="M5 44H12M84 44H91M32 20V68M64 20V68M18 44H26M70 44H78"/><circle cx="43" cy="44" r="9"/><circle cx="53" cy="44" r="9"/>`
    },
    {
      id: '柴发机组', name: '柴发机组', keywords: kw('DG GENSET 柴油发电机组 应急发电 备用电源 燃气机组'), baseSize: [92, 80],
      ports: pxPorts([92, 80], [{ x: 64, y: 5, name: 'AC_OUT', dir: 'up' }, { x: 5, y: 46, name: 'FUEL', dir: 'left' }]),
      bodySvg: `<rect x="12" y="18" width="72" height="50" rx="3" ${surfAttr()}/><path d="M5 46H12M64 5V18M18 32H40V56H18ZM24 26V32M34 26V32M40 44H48"/><circle cx="64" cy="44" r="15" ${surfAttr()}/>` + symText('G', 64, 44, 13)
    }
  ]
}
