import { AimOutlined } from '@ant-design/icons'
import { Select } from 'antd'
import { useState } from 'react'
import type { Point, RuntimeSnapshot } from '../model'
import { exceeds, QUALITY_TEXT, reading, sampleQuality } from '../rules'
import type { MonitorRuntime } from '../runtime'
import { feeders, modes, sampler, type Mode } from './plant'
import './study.scss'

const areas = [
  { label: '两路进线', ids: ['q101', 'q102', 'q100'] },
  { label: '1 号主变', ids: ['t1'] },
  { label: '2 号主变', ids: ['t2'] },
  { label: '35 kV Ⅰ 段', ids: ['b35-1'] },
  { label: '35 kV Ⅱ 段', ids: ['b35-2'] },
  { label: '10 kV Ⅰ 段', ids: ['b10-1'] },
  { label: '10 kV Ⅱ 段', ids: ['b10-2'] }
]
for (const feeder of feeders) {
  const bus = 'b' + feeder.kv + '-' + feeder.bank
  areas.find(area => area.ids[0] === bus)!.ids.push(feeder.id)
}

const captions = {
  'station-power': '全站净受电',
  't1-load': '1 号主变负载率',
  'q100-closed': 'QF100',
  'q900-closed': 'QF900',
  'q913-closed': 'QF913',
  'q322-power': '东湖光伏有功'
}

type Props = {
  runtime: MonitorRuntime
  points: Point[]
  live: RuntimeSnapshot
  dimension?: '2d' | '25d'
  onDimensionChange?: (next: '2d' | '25d') => void
  onModeChange?: (next: Mode) => void
  showArea: (entities: string[], panel?: string) => void
  onFocus: (pointId: string, follow?: boolean) => void
}

export default function StudyBar({
  runtime,
  points,
  live,
  dimension = '2d',
  onDimensionChange,
  onModeChange,
  showArea,
  onFocus
}: Props) {
  const [mode, setMode] = useState<Mode>('split')
  const current = modes.find(item => item.id === mode)!
  const point = points.find(item => item.id === current.focus)!
  const sample = live.samples[point.id]
  const quality = sampleQuality(point, sample)
  const warning = quality !== 'good' || exceeds(point, sample.value)
  const manual = Object.keys(live.overrides).length
  const change = (id: string) => {
    const next = modes.find(item => item.id === id)
    if (!next || mode === id) return
    setMode(next.id)
    onModeChange?.(next.id)
    runtime.setSimulation(sampler(next.id))
    if (current.focus !== next.focus) onFocus(next.focus, true)
  }

  return <section className="dx-study" aria-label="澄江站工况">
    <div className="dx-study-controls">
      <strong>模拟工况</strong>
      <div className="dx-study-tabs">
        {modes.map(item => <button key={item.id} type="button" aria-pressed={mode === item.id}
          onClick={() => change(item.id)}>{item.label}</button>)}
      </div>
      <Select
        aria-label="切换工况"
        className="dx-study-switch"
        popupMatchSelectWidth={false}
        value={mode}
        options={modes.map(item => ({ value: item.id, label: item.label }))}
        onChange={val => change(val)}
      />
      <Select<string | null>
        aria-label="分区查看"
        className="dx-study-select"
        popupMatchSelectWidth={false}
        value={null}
        placeholder="分区查看"
        options={[
          { value: '全站', label: '全站' },
          { value: '全站统计', label: '全站统计' },
          ...areas.map(area => ({ value: area.label, label: area.label }))
        ]}
        onChange={value => {
          if (!value) return
          const ids = areas.find(area => area.label === value)?.ids ?? []
          showArea(ids, value === '全站统计' ? 'meter-panel' : undefined)
        }}
      />
      <button type="button" className="dx-study-focus" onClick={() => onFocus(current.focus)}>
        <AimOutlined aria-hidden />查看重点
      </button>
      {onDimensionChange && (
        <div className="dx-dim-tabs" role="group" aria-label="切换澄江站 2D 与 2.5D 组态视角">
          <button
            type="button"
            aria-pressed={dimension === '2d'}
            onClick={() => onDimensionChange('2d')}
          >
            2D 一次接线
          </button>
          <button
            type="button"
            aria-pressed={dimension === '25d'}
            onClick={() => onDimensionChange('25d')}
          >
            2.5D 轴测变电站
          </button>
        </div>
      )}
    </div>
    <div className="dx-study-hint">
      <span role="status">{manual ? '已叠加手动值。馈线分闸时功率设定暂存，合闸后生效。' : current.tip}</span>
      {manual > 0 && <button type="button" onClick={() => runtime.setSimulation(sampler(mode), true)}>
        清除 {manual} 项手动值
      </button>}
      <output aria-label="工况读数" aria-live="off" className={warning ? 'is-warning' : ''}>
        {captions[current.focus]} <b>{quality === 'good' ? reading(point, sample) : QUALITY_TEXT[quality]}</b>
      </output>
    </div>
  </section>
}
