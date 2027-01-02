import type { DslDirection } from '#core/dsl/types'

export type DslPresetCategory = 'power' | 'new-energy' | 'water-hvac'

export type DslPreset = {
  readonly id: string
  readonly name: string
  readonly category: DslPresetCategory
  readonly direction: DslDirection
  readonly description: string
  readonly source: string
}

/**
 * 模板 1：10kV 双母线分段配电室
 * 含双电源、QF101/QF102 进线断路器、Ⅰ/Ⅱ段母线、分闸态母联 QF100、4 路馈线断路器与负荷。
 * 生成后直接兼容 Wave 4 拓扑带电仿真（拉 QF1 失电 -> 合 QF0 母联转供复电）。
 */
export const PRESET_10KV_DUAL_BUS_DSL = `页面 "10kV 双母线分段配电室"
方向: 上下

# 双路 10kV 进线电源与进线断路器
电源 S1 "1#进线电源"
电源 S2 "2#进线电源"
断路器 QF1 "QF101 1#进线" [合闸]
断路器 QF2 "QF102 2#进线" [合闸]

# I / II 段母线与分闸态母联开关
母线 B1 "10kV Ⅰ段母线" [电压=10kV]
母线 B2 "10kV Ⅱ段母线" [电压=10kV]
断路器 QF0 "QF100 母联分段" [分闸]

# Ⅰ段馈线支路
断路器 QF11 "QF111 动力一线" [合闸]
断路器 QF12 "QF112 照明母线" [合闸]
负荷 L1 "1#动力负荷"
负荷 L2 "综合楼照明"

# Ⅱ段馈线支路
断路器 QF21 "QF211 制冷机房" [合闸]
断路器 QF22 "QF212 消防水泵" [合闸]
负荷 L3 "冷水机组"
负荷 L4 "消防负荷"

# 主接线与同层横向母联拓扑
S1 -> QF1 -> B1
S2 -> QF2 -> B2
B1 -- QF0 -- B2
B1 -> QF11 -> L1
B1 -> QF12 -> L2
B2 -> QF21 -> L3
B2 -> QF22 -> L4
`

/**
 * 模板 2：光伏储能并网站
 * 含公共电网电源、升压箱变、并网柜、0.4kV 交流母线、并网逆变器、直流母线、汇流箱、光伏阵列、储能变流器与储能电池簇。
 */
export const PRESET_PV_ESS_GRID_DSL = `页面 "光伏储能并网站"
方向: 上下

# 并网接入与箱变升压单元
电源 GRID "10kV 公共电网"
升压箱变 T1 "10/0.4kV 升压箱变"
并网柜 GCB1 "0.4kV 并网柜" [合闸]
母线 AC_BUS "0.4kV 交流母线" [电压=0.4kV]

# 光伏发电与直流汇流支路
断路器 QF_PV "QF11 光伏并网" [合闸]
并网逆变器 INV1 "并网逆变器"
母线 DC_BUS "1000V 直流母线" [电压=1000V]
汇流箱 CB1 "直流汇流箱"
光伏阵列 PV1 "1#光伏阵列"
光伏阵列 PV2 "2#光伏阵列"

# 储能双向变流支路
断路器 QF_ESS "QF12 储能并网" [合闸]
储能变流器 PCS1 "储能变流器"
储能电池簇 ESS1 "储能电池簇"

# 拓扑连接
GRID -> T1 -> GCB1 -> AC_BUS
AC_BUS -> QF_PV -> INV1 -> DC_BUS
DC_BUS -> CB1
CB1 -> PV1
CB1 -> PV2
AC_BUS -> QF_ESS -> PCS1 -> ESS1
`

/**
 * 模板 3：水务双泵换热站
 * 横向左右工艺流程：储罐水箱 -> 一用一备双离心泵 + 止回阀 + 电动调节阀 -> 板式换热器 -> 电磁流量计 -> 压力变送器。
 */
export const PRESET_WATER_HEAT_EXCHANGE_DSL = `页面 "水务双泵换热站"
方向: 左右

# 蓄水供水与一用一备双泵并联支路
储罐水箱 TK1 "软化储罐水箱"
离心泵 P1 "1#循环水泵"
止回阀 CV1 "1#止回阀"
调节阀 V1 "1#调节阀" [合闸]

离心泵 P2 "2#循环水泵"
止回阀 CV2 "2#止回阀"
调节阀 V2 "2#调节阀" [分闸]

# 板式换热与出水计量终端
换热器 HX1 "板式换热器"
流量计 FT1 "电磁流量计"
压力变送器 PT1 "压力变送器"

# 工艺管路连接
TK1 -> P1 -> CV1 -> V1 -> HX1
TK1 -> P2 -> CV2 -> V2 -> HX1
HX1 -> FT1 -> PT1
`

/**
 * 模板 4：10kV 馈线五防标准检修间隔
 * 标准五防单间隔接线：电源 -> 10kV 母线 -> 母线刀闸 QS1 -> 断路器 QF1 -> 线路刀闸 QS2 -> 接地刀闸 QSG1[分闸] + 负荷。
 * 完整支持防带负荷拉合刀闸、防带电合接地刀闸、防带接地刀闸送电与标准停送电倒闸操作票演练。
 */
export const PRESET_10KV_INTERLOCK_BAY_DSL = `页面 "10kV 馈线五防标准检修间隔"
方向: 上下

# 10kV 进线电源与汇流母线
电源 S1 "10kV 系统电源"
母线 B1 "10kV Ⅰ段母线" [电压=10kV]

# 馈线间隔五防一次设备（母线刀闸 + 断路器 + 线路刀闸 + 线路接地刀闸 + 负荷）
刀闸 QS1 "QS1 母线刀闸" [合闸]
断路器 QF1 "QF1 馈线断路器" [合闸]
刀闸 QS2 "QS2 线路刀闸" [合闸]
接地刀闸 QSG1 "QSG1 线路接地刀闸" [分闸]
负荷 L1 "10kV 专线负荷"

# 主回路与线路侧接地支路连接
S1 -> B1
B1 -> QS1 -> QF1 -> QS2 -> L1
QS2 -> QSG1
`

export const INTERLOCK_DSL_PRESET: DslPreset = Object.freeze({
  id: 'interlock-10kv-bay',
  name: '10kV 馈线五防标准检修间隔',
  category: 'power',
  direction: 'tb',
  description: '含电源、10kV 母线、母线刀闸 QS1、断路器 QF1、线路刀闸 QS2、分闸态接地刀闸 QSG1 与馈线负荷，可直接体验电气五防闭锁与停送电操作票演练。',
  source: PRESET_10KV_INTERLOCK_BAY_DSL
})

export const DSL_PRESETS: readonly DslPreset[] = Object.freeze([
  Object.freeze({
    id: 'dual-bus-10kv',
    name: '10kV 双母线分段配电室',
    category: 'power',
    direction: 'tb',
    description: '双路 10kV 进线、Ⅰ/Ⅱ段母线、分闸母联 QF100 与四路馈线负荷，可直接体验拉进线失电与合母联转供复电。',
    source: PRESET_10KV_DUAL_BUS_DSL
  }),
  Object.freeze({
    id: 'pv-ess-station',
    name: '光伏储能并网站',
    category: 'new-energy',
    direction: 'tb',
    description: '含升压箱变、并网柜、交直流母线、并网逆变器、汇流箱、双组串光伏阵列、储能变流器与电池簇。',
    source: PRESET_PV_ESS_GRID_DSL
  }),
  Object.freeze({
    id: 'water-dual-pump-hx',
    name: '水务双泵换热站',
    category: 'water-hvac',
    direction: 'lr',
    description: '左右横向工艺流程：储罐水箱经一用一备双离心泵、止回阀与调节阀汇入板式换热器，接流量计与压力变送器。',
    source: PRESET_WATER_HEAT_EXCHANGE_DSL
  })
])

export const ALL_DSL_PRESETS: readonly DslPreset[] = Object.freeze([
  ...DSL_PRESETS,
  INTERLOCK_DSL_PRESET
])

export function getDslPresetById(id: string): DslPreset | undefined {
  return ALL_DSL_PRESETS.find(item => item.id === id)
}
