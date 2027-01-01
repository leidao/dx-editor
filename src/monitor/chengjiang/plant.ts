import { createPoint, emptyProject, type Point, type Project, type RuntimeSnapshot, type Scalar } from '../model'
import type { LocalSampler } from '../runtime'

export const modes = [
  { id: 'split', label: '正常分列', focus: 'station-power', tip: '两路进线各带一台主变，110 kV 和 10 kV 分段均断开。' },
  { id: 'export', label: '午间反送', focus: 'station-power', tip: '风光出力超过负荷，储能充电，剩余功率经两路进线送出。' },
  { id: 'peak', label: '晚峰重载', focus: 't1-load', tip: '光伏退出，两组储能放电。1 号主变负载率超过 90% 告警线。' },
  {
    id: 'incoming',
    label: '进线转供',
    focus: 'q100-closed',
    tip: 'QF101 分位，QF100 合位。Ⅱ 段经 110 kV 分段向 Ⅰ 段送电。'
  },
  {
    id: 'coupler',
    label: '母线转供',
    focus: 'q900-closed',
    tip: 'QF901 分位，QF900 合位。两段 10 kV 负荷均由 2 号主变承担。'
  },
  { id: 'trip', label: '馈线跳闸', focus: 'q913-closed', tip: '轨交牵引 QF913 保护动作，开关分位，有功、电流降为零。' },
  { id: 'loss', label: '遥测中断', focus: 'q322-power', tip: '东湖光伏功率和电流离线，独立开关遥信与上级计量仍有效。' }
] as const

export type Mode = (typeof modes)[number]['id']
export type Feeder = {
  id: string
  name: string
  bank: 1 | 2
  kv: 10 | 35
  kind: 'wind' | 'pv' | 'load' | 'storage' | 'ev'
  // MW leaving the bus, in split / midday / evening operation.
  power: [number, number, number]
}
export const feeders: Feeder[] = [
  { id: 'q311', name: '临江风场', bank: 1, kv: 35, kind: 'wind', power: [-8, -15, -2] },
  { id: 'q312', name: '江滩光伏', bank: 1, kv: 35, kind: 'pv', power: [-5, -15, 0] },
  { id: 'q313', name: '钢厂专线', bank: 1, kv: 35, kind: 'load', power: [11, 9, 22.4] },
  { id: 'q321', name: '云岭风场', bank: 2, kv: 35, kind: 'wind', power: [-6, -14, -4] },
  { id: 'q322', name: '东湖光伏', bank: 2, kv: 35, kind: 'pv', power: [-4, -13, 0] },
  { id: 'q323', name: '港区专线', bank: 2, kv: 35, kind: 'load', power: [9, 7, 12] },
  { id: 'q911', name: '科创园', bank: 1, kv: 10, kind: 'load', power: [5.2, 4.2, 7.8] },
  { id: 'q912', name: '西城居民', bank: 1, kv: 10, kind: 'load', power: [3.9, 2.5, 8.3] },
  { id: 'q913', name: '轨交牵引', bank: 1, kv: 10, kind: 'load', power: [4.2, 2.8, 6] },
  { id: 'q914', name: '充电站', bank: 1, kv: 10, kind: 'ev', power: [2, 2.6, 6.5] },
  { id: 'q915', name: '储能一站', bank: 1, kv: 10, kind: 'storage', power: [1.2, 4, -3.5] },
  { id: 'q921', name: '市立医院', bank: 2, kv: 10, kind: 'load', power: [3.1, 3.1, 4.2] },
  { id: 'q922', name: '净水厂', bank: 2, kv: 10, kind: 'load', power: [2.8, 2, 3.4] },
  { id: 'q923', name: '东城居民', bank: 2, kv: 10, kind: 'load', power: [3.7, 2.1, 6.1] },
  { id: 'q924', name: '数据中心', bank: 2, kv: 10, kind: 'load', power: [4.5, 4.3, 6.5] },
  { id: 'q925', name: '储能二站', bank: 2, kv: 10, kind: 'storage', power: [1.3, 3.5, -2.5] }
]
export const banks = [1, 2] as const
export const levels = [110, 35, 10] as const
export const section = (bank: number) => (bank === 1 ? 'Ⅰ' : 'Ⅱ')
const sourceId = 'chengjiang-local-v1'
const setpoints = new Set(feeders.map(item => item.id + '-power'))
const pf = 0.96
const amps = (mw: number, kv: number) => (Math.abs(mw) * 1000) / (Math.sqrt(3) * kv * pf)
const tenth = (v: number) => Math.round(v * 10) / 10

/** Lossless, balanced real-power accounting for the seven illustrative states.
 * The sign convention is into the station at the incomers, out of the bus at
 * feeders, and I -> II on both ties. A failed meter does not disconnect a load.
 * The two independent 35 kV buses have no cross tie. This is not a load flow. */
export function frame(mode: Mode, elapsed: number, overrides: RuntimeSnapshot['overrides'] = {}) {
  const out: Record<string, Scalar | null> = {}
  const wave = Math.sin((elapsed * 2 * Math.PI) / 30000)
  const column = mode === 'export' ? 1 : mode === 'peak' ? 2 : 0
  const fromB = mode === 'incoming'
  const lowTie = mode === 'coupler'
  const mv = [0, 0, 0],
    lv = [0, 0, 0]
  let demand = 0,
    generation = 0,
    storage = 0

  for (const { id, bank, kv, power, kind } of feeders) {
    const tripped = id === 'q913' && mode === 'trip'
    const status = overrides[id + '-closed']?.value
    const closed = typeof status === 'boolean' ? status : !tripped
    const manual = overrides[id + '-power']?.value
    const factor = kind === 'wind' || kind === 'pv' ? 0.022 : 0.016
    const automatic = tenth(power[column] * (1 + wave * factor))
    const setpoint = typeof manual === 'number' ? manual : automatic
    const p = closed ? setpoint : 0
    const missing = mode === 'loss' && id === 'q322'
    out[id + '-closed'] = closed
    out[id + '-power'] = missing && typeof manual !== 'number' ? null : p
    out[id + '-current'] = missing ? null : amps(p, kv)
    if (id === 'q913') {
      const signal = overrides['q913-trip']?.value
      const trip = typeof signal === 'number' ? signal : Number(tripped && !closed)
      out[id + '-trip'] = trip
      out[id + '-relay'] = trip > 0 ? '保护动作' : '保护正常'
    }
    if (kind === 'storage') {
      out[id + '-soc'] = [0, 64, 72][bank] + (column === 1 ? 9 : column === 2 ? -16 : 0)
      storage += p
    } else if (kind === 'pv' || kind === 'wind') generation -= p
    else demand += p
    if (kv === 35) mv[bank] += p
    else lv[bank] += p
  }

  const low1 = lowTie ? 0 : lv[1]
  const low2 = lowTie ? lv[1] + lv[2] : lv[2]
  const t1 = tenth(mv[1] + low1),
    t2 = tenth(mv[2] + low2)
  const total = tenth(t1 + t2)
  out['station-power'] = total
  out['station-generation'] = tenth(generation)
  out['station-demand'] = tenth(demand)
  out['station-storage'] = tenth(storage)
  out['station-hz'] = 50 + wave * 0.035
  out['q100-closed'] = fromB
  out['q100-power'] = fromB ? -t1 : 0
  out['q900-closed'] = lowTie
  out['q900-power'] = lowTie ? -tenth(lv[1]) : 0

  for (const bank of banks) {
    const t = 't' + bank,
      line = 'q10' + bank
    const mw = bank === 1 ? t1 : t2
    const incoming = fromB ? (bank === 1 ? 0 : total) : mw
    const load = (Math.abs(mw) / (50 * pf)) * 100
    out[line + '-power'] = incoming
    out[line + '-current'] = amps(incoming, 110)
    out[line + '-closed'] = !fromB || bank === 2
    out[t + '-power'] = mw
    out[t + '-medium'] = tenth(mv[bank])
    out[t + '-low'] = tenth(bank === 1 ? low1 : low2)
    out[t + '-hv'] = true
    out[t + '-mv'] = true
    out[t + '-lv'] = !lowTie || bank === 2
    out[t + '-load'] = load
    out[t + '-oil'] = 43 + 0.38 * load + bank
    out[t + '-tap'] = column === 2 ? 10 : column === 1 ? 8 : 9
    const voltage = (column === 1 ? 1.045 : column === 2 ? 0.989 : 1.021) + wave * 0.003
    for (const kv of levels) {
      const tied = (kv === 110 && fromB) || (kv === 10 && lowTie)
      out['b' + kv + '-' + bank + '-voltage'] = kv * (voltage + (bank === 1 && !tied ? 0.004 : 0))
    }
  }
  // Retain a feeder setpoint while open, but keep its measured power, current
  // and every upstream total at the same operating state. Other overrides are
  // independent instrument readings, including intentionally bad telemetry.
  for (const [id, reading] of Object.entries(overrides)) {
    if (!setpoints.has(id)) out[id] = reading.value
  }
  return out
}

export function sampler(mode: Mode): LocalSampler {
  return (elapsed, overrides) => frame(mode, elapsed, overrides)
}

export function chengjiangProject() {
  const project = emptyProject('澄江枢纽站 · 110 / 35 / 10 kV 一次接线图')
  project.background = '#0C1D31'
  project.description =
    '虚构电网联调案例 · 两台 50 MVA 三绕组主变。进线正值受电，馈线正值流出母线，储能正值充电，分段正值从Ⅰ至Ⅱ。7 种本机工况按固定接线估算有功平衡，忽略网损与无功。改画接线不会重算模型，不能用于现场操作。'
  project.sources[0] = { ...project.sources[0], id: sourceId, name: '澄江站本地模拟' }
  const initial = frame('split', 0)

  function equipment(id: string, code: string, name: string, kind: string, voltage: string, location: string) {
    project.entities.push({ id, code, name, kind, voltage, location })
    return (field: string, label: string, unit = '', options: Partial<Point> = {}) => {
      const pointId = id + '-' + field
      const value = initial[pointId]
      if (value == null) throw new Error('缺少初始模拟值 ' + pointId)
      const type = typeof value === 'boolean' ? 'boolean' : typeof value === 'string' ? 'string' : 'number'
      project.points.push(
        createPoint(id, sourceId, {
          id: pointId,
          key: 'CJ.' + code + '.' + field,
          name: label,
          unit,
          type,
          simulation: { mode: 'constant', value, amplitude: 0, periodSec: 30 },
          ...options
        })
      )
    }
  }
  const station = equipment('station', 'CJ', '全站汇总', '综合量', '110 / 35 / 10 kV', '主控室')
  station('power', '净受电有功', 'MW', {
    formula: 'round(${t1-power} + ${t2-power}, 1)'
  })
  station('generation', '风光出力', 'MW')
  station('demand', '用电负荷', 'MW')
  station('storage', '储能净充电', 'MW')
  station('hz', '系统频率', 'Hz', { precision: 2, low: 49.8, high: 50.2 })
  for (const bank of banks) {
    const side = section(bank) + ' 段'
    const line = equipment('q10' + bank, 'QF10' + bank, bank === 1 ? '江北线' : '南岭线', '进线', '110 kV', side)
    line('closed', '进线分合位')
    line('power', '受电有功', 'MW')
    line('current', '进线电流', 'A', { precision: 0 })
    const t = equipment('t' + bank, 'T' + bank, bank + ' 号主变', '三绕组变压器', '110 / 35 / 10 kV', '主变区')
    t('power', '高压侧有功', 'MW', {
      formula: `if(energized("t${bank}"), round(\${t${bank}-medium} + \${t${bank}-low}, 1), 0)`
    })
    t('load', '负载率', '%', {
      low: 0,
      high: 90,
      formula: `(abs(\${t${bank}-power}) / 48) * 100`
    })
    t('oil', '顶层油温', '℃', { high: 85 })
    t('tap', '分接档位', '档', { precision: 0 })
    t('hv', 'QF11' + bank + ' 高压侧分合位')
    t('mv', 'QF30' + bank + ' 中压侧分合位')
    t('lv', 'QF90' + bank + ' 低压侧分合位')
    t('medium', '中压侧有功', 'MW')
    t('low', '低压侧有功', 'MW')
    for (const kv of levels) {
      const level = kv + ' kV'
      const bus = equipment('b' + kv + '-' + bank, 'B' + kv + '-' + bank, level + ' ' + side + '母线', '母线', level, side)
      bus('voltage', '母线线电压', 'kV', { low: kv * 0.93, high: kv * 1.07, precision: kv === 110 ? 1 : 2 })
    }
  }
  for (const [id, kv] of [
    ['q100', 110],
    ['q900', 10]
  ] as const) {
    const point = equipment(id, 'QF' + id.slice(1), kv + ' kV 分段', '分段断路器', kv + ' kV', '分段间隔')
    point('closed', '分段分合位')
    point('power', 'Ⅰ 至 Ⅱ 有功', 'MW')
  }
  const kinds = { pv: '光伏', wind: '风电', load: '出线', ev: '充电', storage: '储能' }
  for (const { id, name, kind, bank, kv } of feeders) {
    const point = equipment(id, 'QF' + id.slice(1), name, kinds[kind], kv + ' kV', section(bank) + ' 段')
    point('closed', '开关分合位')
    point('power', '馈线有功', 'MW')
    point('current', '馈线电流', 'A', { precision: 0 })
    if (kind === 'storage') point('soc', '荷电状态', '%', { low: 10, high: 95, precision: 0 })
    if (id === 'q913') {
      point('trip', '保护动作', '', { high: 0, precision: 0 })
      point('relay', '保护状态')
    }
  }
  return project
}

// Preserve normal editing of v2 files: only the intact local telemetry contract
// enables the lab. Retargeted sources and custom waveforms use their own inputs.
export function isChengjiang(project: Project) {
  const [source] = project.sources
  if (project.sources.length !== 1 || source.kind !== 'sim' || source.id !== sourceId) return false
  const expected = chengjiangProject()
  if (project.points.length !== expected.points.length) return false
  const codes = new Map(project.entities.map(entity => [entity.id, entity.code]))
  if (!expected.entities.every(entity => codes.get(entity.id) === entity.code)) return false
  const byId = new Map(project.points.map(p => [p.id, p]))
  return expected.points.every(p => {
    const other = byId.get(p.id)
    return (
      other?.entityId === p.entityId &&
      other.sourceId === sourceId &&
      other.key === p.key &&
      other.type === p.type &&
      other.unit === p.unit &&
      other.low === p.low &&
      other.high === p.high &&
      other.simulation.mode === 'constant' &&
      other.simulation.value === p.simulation.value
    )
  })
}
