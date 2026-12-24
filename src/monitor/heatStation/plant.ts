import { createPoint, emptyProject, type Point, type Project, type RuntimeSnapshot, type Scalar } from '../model'
import type { LocalSampler } from '../runtime'

export const HEAT_STATION_SOURCE_ID = 'heat-scada-sim'

export type HeatScenarioKey = 'normal' | 'peak' | 'single' | 'makeup' | 'fault'

export type HeatScenarioOption = {
  id: HeatScenarioKey
  label: string
  summary: string
}

export const HEAT_SCENARIOS: readonly HeatScenarioOption[] = [
  {
    id: 'normal',
    label: '标准双线供热',
    summary: '1/2 线板换与双循环泵均衡投运，1#补水泵稳压运行，缓冲水箱波浪液位稳定在 2.68 m。'
  },
  {
    id: 'peak',
    label: '极寒满负荷',
    summary: '电动调节阀开至 92%，一二次供水温压与瞬时热量拉满，双循环泵 48.5 Hz 高频顶峰。'
  },
  {
    id: 'single',
    label: '1#泵检修单线',
    summary: 'NO.1 循环泵切停检修（叶轮停转、1 线支路停流），2 线循环泵提频至 46 Hz 独立承担供热。'
  },
  {
    id: 'makeup',
    label: '低液位联锁补水',
    summary: '软化水箱液位偏低触发联锁，NO.1/NO.2 双补水泵与深井泵全开补水，液位动态回升。'
  },
  {
    id: 'fault',
    label: '变频故障告警',
    summary: '触发循环变频器故障与过滤器差压偏高告警，顶部红色故障灯闪烁并推送实时越限告警。'
  }
]

export function isHeatStation(project: Project): boolean {
  return project.sources.some(s => s.id === HEAT_STATION_SOURCE_ID)
}

export function heatStationProject(): Project {
  const project = emptyProject('长洲智慧换热站 · 2D / 2.5D 远程工艺组态')
  project.background = '#070C14'
  project.description =
    '融合换热站远程监控大屏与透明视窗动态波浪液位罐工艺组态，支持画布直点启停 4 台水泵、手自动切换、实时趋势报表与 2D / 2.5D 视角一键无缝切换。'
  project.sources[0] = {
    id: HEAT_STATION_SOURCE_ID,
    name: '换热站 PLC 实时遥测',
    kind: 'sim',
    url: '',
    intervalMs: 1000,
    staleMs: 5000
  }

  project.entities = [
    { id: 'plc', code: 'PLC-01', name: '站控 PLC 与能耗总览', kind: '智能站控柜', voltage: '380 V', location: '主控配电间' },
    { id: 'pri', code: 'PRI-IN', name: '一次高温热网进站总管', kind: '热源总管与调节阀', voltage: '24 V', location: '一次网入口区' },
    { id: 'hx1', code: 'HX-101', name: '1线板式换热机组', kind: '板式换热器', voltage: '—', location: '换热主机岛北侧' },
    { id: 'hx2', code: 'HX-102', name: '2线板式换热机组', kind: '板式换热器', voltage: '—', location: '换热主机岛南侧' },
    { id: 'c1', code: 'CP-01', name: 'NO.1 循环泵', kind: '变频循环水泵', voltage: '380 V', location: '二次网循环泵组' },
    { id: 'c2', code: 'CP-02', name: 'NO.2 循环泵', kind: '变频循环水泵', voltage: '380 V', location: '二次网循环泵组' },
    { id: 'm1', code: 'MP-01', name: 'NO.1 补水泵', kind: '变频定压补水泵', voltage: '380 V', location: '定压补水撬块' },
    { id: 'm2', code: 'MP-02', name: 'NO.2 补水泵', kind: '变频定压补水泵', voltage: '380 V', location: '定压补水撬块' },
    { id: 'tank', code: 'TK-201', name: '软化缓冲储水罐', kind: '透明视窗搅拌液位罐', voltage: '380 V', location: '软化补水制水区' },
    { id: 'sump', code: 'TK-202', name: '集水坑与深井生水单元', kind: '深井与排污单元', voltage: '380 V', location: '站房地下集水区' }
  ]

  const points: Point[] = []
  const addNum = (
    entityId: string,
    id: string,
    name: string,
    unit: string,
    value: number,
    amplitude = 0.6,
    precision = 1,
    limits: { low?: number; high?: number } = {}
  ) => {
    points.push(
      createPoint(entityId, HEAT_STATION_SOURCE_ID, {
        id,
        key: `heat.${id}`,
        name,
        unit,
        precision,
        ...limits,
        simulation: { mode: amplitude > 0 ? 'sine' : 'constant', value, amplitude, periodSec: 18 }
      })
    )
  }

  const addBool = (entityId: string, id: string, name: string, value: boolean, trueText = '运行', falseText = '停止') => {
    points.push(
      createPoint(entityId, HEAT_STATION_SOURCE_ID, {
        id,
        key: `heat.${id}`,
        name,
        type: 'boolean',
        trueText,
        falseText,
        simulation: { mode: 'constant', value, amplitude: 0, periodSec: 20 }
      })
    )
  }

  // 站控模式、告警与左侧大屏 KPI / 趋势测点
  addBool('plc', 'sys-auto', '站控运行模式', true, '自动联锁', '手动控制')
  addBool('plc', 'vfd-fault', '循环变频器故障', false, '故障告警', '正常')
  addBool('plc', 'mp-fault', '补水变频器故障', false, '故障告警', '正常')
  addNum('plc', 'kpi-water', '日累计耗水量', 'm³', 55.3, 1.4, 1, { low: 0, high: 100 })
  addNum('plc', 'kpi-elec', '日累计耗电量', 'kWh', 182.8, 4.5, 1, { low: 0, high: 300 })
  addNum('plc', 'kpi-heat', '日累计供热量', 'GJ', 133.9, 3.2, 1, { low: 0, high: 220 })
  addNum('plc', 'trend-pri-heat', '一次侧总热功率曲线', 'GJ/h', 26.8, 2.6, 1, { low: 5, high: 46 })
  addNum('plc', 'trend-sec-heat', '二次侧供热输出曲线', 'GJ/h', 25.4, 2.3, 1, { low: 5, high: 44 })

  // 一次高温管网与电动调节阀、除污器
  addNum('pri', 'pri-flow', '一次网瞬时流量', 'm³/h', 48.6, 2.1, 1, { low: 5, high: 95 })
  addNum('pri', 'pri-heat', '一次网瞬时热量', 'GJ', 26.4, 1.2, 1, { low: 2, high: 48 })
  addNum('pri', 'ev1-open', '电动调节阀开度', '%', 64.5, 3.5, 1, { low: 0, high: 100 })
  addNum('pri', 'flt-dp', '一次除污器差压', 'MPa', 0.042, 0.004, 3, { low: 0, high: 0.085 })
  addNum('pri', 'pri-sup-p', '一次供水压力', 'MPa', 0.86, 0.02, 2, { low: 0.45, high: 1.25 })
  addNum('pri', 'pri-sup-t', '一次供水温度', '°C', 108.5, 1.6, 1, { low: 70, high: 128 })
  addNum('pri', 'pri-ret-p', '一次回水压力', 'MPa', 0.48, 0.02, 2, { low: 0.25, high: 0.85 })
  addNum('pri', 'pri-ret-t', '一次回水温度', '°C', 58.4, 1.1, 1, { low: 35, high: 78 })

  // 1 线板式换热器与二次侧表计
  addNum('hx1', 'hx1-sup-p', '1线二次供水压力', 'MPa', 0.56, 0.015, 2, { low: 0.3, high: 0.78 })
  addNum('hx1', 'hx1-sup-t', '1线二次供水温度', '°C', 54.6, 1.1, 1, { low: 35, high: 65 })
  addNum('hx1', 'hx1-ret-p', '1线二次回水压力', 'MPa', 0.36, 0.012, 2, { low: 0.2, high: 0.58 })
  addNum('hx1', 'hx1-ret-t', '1线二次回水温度', '°C', 41.8, 0.8, 1, { low: 25, high: 55 })
  addNum('hx1', 'hx1-flow', '1线二次瞬时流量', 'm³/h', 62.4, 2.2, 1, { low: 0, high: 110 })
  addNum('hx1', 'hx1-heat', '1线二次瞬时热量', 'GJ', 14.2, 0.7, 1, { low: 0, high: 26 })
  addNum('hx1', 'hx1-flt-dp', '1线过滤器差压', 'MPa', 0.031, 0.003, 3, { low: 0, high: 0.08 })

  // 2 线板式换热器与二次侧表计
  addNum('hx2', 'hx2-sup-p', '2线二次供水压力', 'MPa', 0.55, 0.015, 2, { low: 0.3, high: 0.78 })
  addNum('hx2', 'hx2-sup-t', '2线二次供水温度', '°C', 53.8, 1.0, 1, { low: 35, high: 65 })
  addNum('hx2', 'hx2-ret-p', '2线二次回水压力', 'MPa', 0.35, 0.012, 2, { low: 0.2, high: 0.58 })
  addNum('hx2', 'hx2-ret-t', '2线二次回水温度', '°C', 41.4, 0.8, 1, { low: 25, high: 55 })
  addNum('hx2', 'hx2-flow', '2线二次瞬时流量', 'm³/h', 59.8, 2.0, 1, { low: 0, high: 110 })
  addNum('hx2', 'hx2-heat', '2线二次瞬时热量', 'GJ', 13.6, 0.6, 1, { low: 0, high: 26 })
  addNum('hx2', 'hx2-flt-dp', '2线过滤器差压', 'MPa', 0.029, 0.003, 3, { low: 0, high: 0.08 })

  // 4 台核心水泵（循环泵 ×2 + 补水泵 ×2）
  addBool('c1', 'c1-run', 'NO.1 循环泵启停', true)
  addNum('c1', 'c1-freq', 'NO.1 循环泵频率', 'Hz', 38.5, 0.8, 1, { low: 0, high: 50 })

  addBool('c2', 'c2-run', 'NO.2 循环泵启停', true)
  addNum('c2', 'c2-freq', 'NO.2 循环泵频率', 'Hz', 37.8, 0.8, 1, { low: 0, high: 50 })

  addBool('m1', 'm1-run', 'NO.1 补水泵启停', true)
  addNum('m1', 'm1-freq', 'NO.1 补水泵频率', 'Hz', 34.6, 0.7, 1, { low: 0, high: 50 })

  addBool('m2', 'm2-run', 'NO.2 补水泵启停', false)
  addNum('m2', 'm2-freq', 'NO.2 补水泵频率', 'Hz', 0.0, 0, 1, { low: 0, high: 50 })

  // 透明视窗软化缓冲储水罐（融合掘金动态液位 + 搅拌桨旋转）与深井/集水坑
  addNum('tank', 'tank-level', '缓冲水箱液位', 'm', 2.68, 0.24, 2, { low: 0.8, high: 4.0 })
  addBool('tank', 'tank-mixer', '阻垢搅拌桨状态', true)
  addNum('tank', 'sol-open', '补水电磁阀开度', '%', 42.5, 2.4, 1, { low: 0, high: 100 })

  addBool('sump', 'well-run', '深井生水泵状态', true)
  addNum('sump', 'well-flow', '自来水补水流量', 'm³/h', 12.6, 0.8, 1, { low: 0, high: 35 })
  addNum('sump', 'sump-level', '集水坑池液位', 'm', 1.16, 0.14, 2, { low: 0.2, high: 2.4 })
  addBool('sump', 'drain-run', '集水坑排水泵状态', true)

  project.points = points
  return project
}

/**
 * 物理耦合仿真采样器：
 * - 支持 5 大典型运行工况；
 * - 同时实时感知用户在画布上直接点击「开 / 关」水泵后的手动覆盖状态（getOverrides），
 *   停泵后自动将该泵频率归零、对应支路流量/热量归零并联动总热负荷变化。
 */
export function heatStationSampler(
  scenario: HeatScenarioKey = 'normal'
): LocalSampler {
  return (elapsed, overrides) => {
    const t = elapsed / 1000
    const wave1 = Math.sin((t * Math.PI * 2) / 14)
    const wave2 = Math.cos((t * Math.PI * 2) / 19)
    const wave3 = Math.sin((t * Math.PI * 2) / 9)

    const isPeak = scenario === 'peak'
    const isSingle = scenario === 'single'
    const isMakeup = scenario === 'makeup'
    const isFault = scenario === 'fault'

    const baseStates: Record<string, boolean> = {
      'sys-auto': !isSingle,
      'vfd-fault': isFault,
      'mp-fault': false,
      'c1-run': !isSingle && !isFault,
      'c2-run': true,
      'm1-run': true,
      'm2-run': isMakeup || isPeak,
      'tank-mixer': true,
      'well-run': true,
      'drain-run': true
    }

    const boolVal = (id: string) =>
      typeof overrides[id]?.value === 'boolean' ? (overrides[id].value as boolean) : baseStates[id]

    const c1On = boolVal('c1-run')
    const c2On = boolVal('c2-run')
    const m1On = boolVal('m1-run')
    const m2On = boolVal('m2-run')
    const wellOn = boolVal('well-run')

    const c1Freq = c1On ? Number(((isPeak ? 48.4 : 38.6) + wave1 * 0.9).toFixed(1)) : 0
    const c2Freq = c2On ? Number(((isPeak ? 48.0 : isSingle || isFault ? 45.8 : 37.9) + wave2 * 0.8).toFixed(1)) : 0
    const m1Freq = m1On ? Number(((isMakeup ? 46.5 : 34.6) + wave2 * 0.6).toFixed(1)) : 0
    const m2Freq = m2On ? Number(((isMakeup ? 45.2 : 36.4) + wave1 * 0.6).toFixed(1)) : 0

    const hx1Flow = c1On ? Number(((isPeak ? 82.6 : 62.4) + wave1 * 2.1).toFixed(1)) : 0
    const hx2Flow = c2On ? Number(((isPeak ? 80.8 : isSingle || isFault ? 76.5 : 59.8) + wave2 * 1.9).toFixed(1)) : 0
    const hx1Heat = c1On ? Number((hx1Flow * (isPeak ? 0.27 : 0.228)).toFixed(1)) : 0
    const hx2Heat = c2On ? Number((hx2Flow * (isPeak ? 0.268 : 0.226)).toFixed(1)) : 0

    const activeLinesCount = (c1On ? 1 : 0) + (c2On ? 1 : 0)
    const totalSecHeat = Number(
      Math.max(0, hx1Heat + hx2Heat + (activeLinesCount > 0 ? wave3 * 0.85 + Math.sin(t * 0.95) * 0.42 : 0)).toFixed(1)
    )
    const valveOpen =
      activeLinesCount === 0
        ? 8.0
        : Number(((isPeak ? 91.5 : activeLinesCount === 1 ? 48.0 : 65.2) + wave1 * 2.6).toFixed(1))
    const priFlow =
      activeLinesCount === 0 ? 0 : Number(((hx1Flow + hx2Flow) * 0.41 + wave2 * 1.1).toFixed(1))
    const priHeat =
      activeLinesCount === 0
        ? 0
        : Number(Math.max(0, totalSecHeat * 1.05 + 0.5 + wave1 * 0.65).toFixed(1))

    // 水箱动态波浪液位：补水泵开启数量联动液位均值与波动
    const makeupCount = (m1On ? 1 : 0) + (m2On ? 1 : 0)
    const baseTankLevel = isMakeup
      ? 1.52 + ((t % 16) / 16) * 1.45
      : makeupCount === 2
        ? 3.18
        : makeupCount === 1
          ? 2.68
          : 1.42
    const tankLevel = Number(Math.max(0.45, Math.min(3.85, baseTankLevel + wave3 * 0.16)).toFixed(2))
    const sumpLevel = Number((1.16 + wave2 * 0.18 + (isFault ? 0.65 : 0)).toFixed(2))

    const resolvedBools: Record<string, boolean> = {}
    for (const key of Object.keys(baseStates)) {
      resolvedBools[key] = boolVal(key)
    }

    const out: Record<string, Scalar | null> = {
      ...resolvedBools,
      'kpi-water': Number(((isPeak ? 74.6 : 55.3) + wave1 * 1.3).toFixed(1)),
      'kpi-elec': Number(((isPeak ? 248.5 : 182.8) + (c1Freq + c2Freq) * 0.25).toFixed(1)),
      'kpi-heat': Number(((isPeak ? 186.4 : 133.9) + totalSecHeat * 0.35).toFixed(1)),
      'trend-pri-heat': priHeat,
      'trend-sec-heat': totalSecHeat,

      'pri-flow': priFlow,
      'pri-heat': priHeat,
      'ev1-open': valveOpen,
      'flt-dp': Number(((isFault ? 0.094 : isPeak ? 0.058 : 0.042) + Math.abs(wave1) * 0.004).toFixed(3)),
      'pri-sup-p': Number(((isPeak ? 0.96 : 0.86) + wave1 * 0.018).toFixed(2)),
      'pri-sup-t': Number(((isPeak ? 121.4 : 108.5) + wave1 * 1.4).toFixed(1)),
      'pri-ret-p': Number((0.48 + wave2 * 0.015).toFixed(2)),
      'pri-ret-t': Number(((activeLinesCount === 0 ? 84.0 : isPeak ? 63.2 : 58.4) + wave2 * 0.9).toFixed(1)),

      'hx1-sup-p': Number(((c1On ? 0.56 : 0.38) + wave1 * 0.012).toFixed(2)),
      'hx1-sup-t': Number(((c1On ? (isPeak ? 61.8 : 54.6) : 40.5) + wave1 * 0.9).toFixed(1)),
      'hx1-ret-p': Number((0.36 + wave2 * 0.01).toFixed(2)),
      'hx1-ret-t': Number(((c1On ? 41.8 : 39.2) + wave2 * 0.7).toFixed(1)),
      'hx1-flow': hx1Flow,
      'hx1-heat': hx1Heat,
      'hx1-flt-dp': Number((0.031 + Math.abs(wave2) * 0.003).toFixed(3)),

      'hx2-sup-p': Number(((c2On ? 0.55 : 0.38) + wave2 * 0.012).toFixed(2)),
      'hx2-sup-t': Number(((c2On ? (isPeak ? 61.2 : isFault ? 66.4 : 53.8) : 40.2) + wave2 * 0.9).toFixed(1)),
      'hx2-ret-p': Number((0.35 + wave1 * 0.01).toFixed(2)),
      'hx2-ret-t': Number(((c2On ? 41.4 : 39.0) + wave1 * 0.7).toFixed(1)),
      'hx2-flow': hx2Flow,
      'hx2-heat': hx2Heat,
      'hx2-flt-dp': Number((0.029 + Math.abs(wave1) * 0.003).toFixed(3)),

      'c1-freq': c1Freq,
      'c2-freq': c2Freq,
      'm1-freq': m1Freq,
      'm2-freq': m2Freq,

      'tank-level': tankLevel,
      'sol-open': Number(((makeupCount > 0 ? 46.5 + makeupCount * 18 : 0) + wave1 * 2.1).toFixed(1)),
      'well-flow': wellOn && makeupCount > 0 ? Number((9.4 * makeupCount + wave2 * 0.8).toFixed(1)) : 0,
      'sump-level': sumpLevel
    }

    // 保留用户对任意数值或离线质量测点的手动覆盖值
    for (const [id, forced] of Object.entries(overrides) as Array<[string, RuntimeSnapshot['overrides'][string]]>) {
      if (forced && forced.quality === 'good' && typeof forced.value === 'number') {
        out[id] = forced.value
      }
    }
    return out
  }
}
