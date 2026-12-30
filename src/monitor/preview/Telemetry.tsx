import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AimOutlined, DownOutlined, ExperimentOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons'
import { Input, Pagination } from 'antd'
import type { GridNodeMapMeta } from '@/nodemap/dxDrawingCase'
import type { TideRegimeKey } from '@/nodemap/types'
import type { Entity, Point, Project, RuntimeSnapshot, Sample, Scalar } from '../model'
import type { MonitorRuntime } from '../runtime'
import { exceeds, formatPair, formatValue, QUALITY_TEXT, sampleQuality, seriesSegments } from '../rules'
import GridEntityCard from './GridEntityCard'
import { readingLabel } from './readout'
import { TrendExport } from './RecordExport'
import './pagination.scss'

const PAGE_SIZE = 50

function twoDigits(value: number) {
  return String(value).padStart(2, '0')
}

export function RecordTime({ at, label }: { at?: number, label?: string }) {
  if (!at) return <>暂无采样</>
  const date = new Date(at)
  const day = [date.getFullYear(), twoDigits(date.getMonth() + 1), twoDigits(date.getDate())].join('-')
  const clock = [date.getHours(), date.getMinutes(), date.getSeconds()].map(twoDigits).join(':')
  return <time aria-label={label} dateTime={date.toISOString()} title="浏览器本地时间">{day} {clock}</time>
}
export type PanelProps = {
  project: Project
  labels: ReadonlyMap<string, string>
  live: RuntimeSnapshot
  runtime: MonitorRuntime
  locate: (entityId: string, pointId?: string) => void
}
type TelemetryProps = PanelProps & {
  selected: string
  clear: () => void
  focusPoint?: string
  relatedPoints?: string[]
  gridMeta?: GridNodeMapMeta
  gridRegime?: TideRegimeKey
  onGridRegimeChange?: (next: TideRegimeKey) => void
  onGridFlyTo?: (entityId: string) => void
  drilldown?: { targetPageName: string; onEnter: () => void }
}

function Trace({ point, samples }: { point: Point, samples: Sample[] }) {
  if (samples.length < 2) return <p className="dx-trace-empty">等待更多采样…</p>
  const numbers = samples.filter(s => sampleQuality(point, s) === 'good').map(s => Number(s.value))
  return <figure className="dx-trace">
    <figcaption>{numbers.length === samples.length ? `最近 ${samples.length} 次采样` : `有效 ${numbers.length} 条 · 有断点`}
      {numbers.length > 0 && <span>{formatPair(point, Math.min(...numbers), Math.max(...numbers), false).join(' – ')}</span>}
    </figcaption>
    <svg role="img" aria-label="测点实时趋势" viewBox="-1 -3 246 58" preserveAspectRatio="none">
      {[0, 26, 52].map(y => <path key={y} d={`M0 ${y}h244`} stroke="#D9E5F0" strokeDasharray="3 3" />)}
      {seriesSegments(samples, 244, 52).map((line, i) => line.length === 1
        ? <circle key={i} cx={line[0][0]} cy={line[0][1]} r={2} fill="#008879" />
        : <polyline key={i} stroke="#008879" strokeWidth="2" strokeLinejoin="round" fill="none"
            points={line.map(([x, y]) => x + ',' + y).join(' ')} />)}
    </svg>
  </figure>
}

function Simulator({ point, live, runtime }: Pick<PanelProps, 'live' | 'runtime'> & { point: Point }) {
  const current = live.samples[point.id]
  const [draft, setDraft] = useState(() => String(current?.value ?? point.simulation.value))
  const valid = point.type !== 'number' || (!!draft.trim() && Number.isFinite(Number(draft)))
  const force = (value: Scalar) => runtime.override(point.id, value)
  return <div className="dx-simulator">
    <b><ExperimentOutlined /> 模拟调试</b>
    {point.type === 'boolean' ? <div className="dx-run-actions">
      <button type="button" onClick={() => force(true)}>{point.trueText || '真'}</button>
      <button type="button" onClick={() => force(false)}>{point.falseText || '假'}</button>
    </div> : <form onSubmit={event => {
      event.preventDefault()
      if (valid) force(point.type === 'number' ? Number(draft) : draft)
    }}>
      {point.type === 'string' ?
        <textarea value={draft} aria-label={'模拟值 ' + point.name} rows={3} maxLength={256}
          onChange={e => setDraft(e.target.value)} /> :
        <input value={draft} aria-label={'模拟值 ' + point.name} type="number" step="any"
          onChange={e => setDraft(e.target.value)} />}
      <button disabled={!valid} type="submit">应用</button>
    </form>}
    <div className="dx-run-actions">
      <button onClick={() => runtime.override(point.id, null, 'bad')}>模拟坏值</button>
      <button onClick={() => runtime.override(point.id, null, 'offline')}>模拟断线</button>
      <button disabled={!live.overrides[point.id]} onClick={() => runtime.clearOverride(point.id)}>恢复自动</button>
    </div>
  </div>
}

function Reading({ point, live, project, runtime, locate, located, labels }: PanelProps & { point: Point, located: boolean }) {
  const [open, setOpen] = useState(false)
  const source = project.sources.find(item => item.id === point.sourceId)
  const sample = live.samples[point.id]
  const quality = sampleQuality(point, sample)
  const display = readingLabel(point, sample)
  const text = quality === 'good' && typeof sample?.value === 'string' ? sample.value : undefined
  const alarm = quality === 'good' && exceeds(point, sample?.value)
  return <div className={located ? 'dx-signal is-located' : 'dx-signal'} data-point-id={point.id}>
    <button type="button" className="dx-signal-row" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="dx-signal-name" title={point.name}>{point.name}{live.overrides[point.id] && <em>手动</em>}</span>
      <strong className={alarm ? 'alarm' : quality} title={display}>
        {display}{quality !== 'good' && <small> {QUALITY_TEXT[quality]}</small>}
      </strong>
      {open ? <DownOutlined /> : <RightOutlined />}
      {labels.size > 1 && <small className="dx-signal-source">{labels.get(point.sourceId)}</small>}
      {located && <code>{point.key}</code>}
    </button>
    {open && <div className="dx-signal-details">
      <div><span>{labels.size > 1 ? point.id : source?.name} · {QUALITY_TEXT[quality]}</span><RecordTime at={sample?.ts} /></div>
      {!located && <code>{point.key}</code>}
      <div className="dx-reading-detail">
        <div>{point.name}{text !== undefined && !text.trim() && (text ? ' · 纯空白文本' : ' · 空文本')}</div>
        <div className="dx-reading-full">{text || display}</div>
      </div>
      {(point.low !== undefined || point.high !== undefined) && <p>
        {point.low !== undefined && <span>下限 {formatValue(point, point.low)}</span>}
        {point.high !== undefined && <span>上限 {formatValue(point, point.high)}</span>}
      </p>}
      <div className="dx-run-actions">
        <button type="button" onClick={() => locate(point.entityId, point.id)}><AimOutlined /> 定位测点</button>
        {point.type === 'number' && <TrendExport project={project} runtime={runtime}
          pointId={point.id} disabled={!live.history[point.id]?.length} />}
      </div>
      {point.type === 'number' && <Trace point={point} samples={live.history[point.id] || []} />}
      {source?.kind === 'sim' && <Simulator point={point} live={live} runtime={runtime} />}
    </div>}
  </div>
}

export default function Telemetry(props: TelemetryProps) {
  const { project, selected, clear, locate, focusPoint, relatedPoints, labels } = props
  const [query, setQuery] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  const groups = useMemo(() => {
    const term = query.trim().toLowerCase()
    const related = new Set(relatedPoints)
    const assigned = new Map<string, Point[]>()
    for (const point of project.points) {
      if (selected && point.entityId !== selected && !related.has(point.id)) continue
      const list = assigned.get(point.entityId) || []
      list.push(point)
      assigned.set(point.entityId, list)
    }
    const entities = project.entities.filter(entity => !selected || entity.id === selected || assigned.has(entity.id))
    if (selected) entities.sort((a, b) => Number(b.id === selected) - Number(a.id === selected))
    return entities.map(entity => {
      const all = assigned.get(entity.id) || []
      if (!term) return { entity, points: all }
      const entityMatch = (!selected || related.size > 0) &&
        [entity.code, entity.name, entity.location].join(' ').toLowerCase().includes(term)
      const points = entityMatch
        ? all
        : all.filter(point => [point.key, point.name, point.id, labels.get(point.sourceId)].join(' ').toLowerCase().includes(term))
      return { entity, points }
    }).filter(({ points }) => !term || points.length)
  }, [project, selected, relatedPoints, query, labels])

  const { entries, totalPoints } = useMemo(() => {
    const list: { entity: Entity, point?: Point }[] = []
    let count = 0
    for (const { entity, points } of groups) {
      if (!points.length) {
        list.push({ entity })
      } else {
        count += points.length
        for (const point of points) list.push({ entity, point })
      }
    }
    return { entries: list, totalPoints: count }
  }, [groups])

  const [page, setPage] = useState(() => {
    const index = focusPoint ? entries.findIndex(({ point }) => point?.id === focusPoint) : -1
    return index < 0 ? 1 : Math.floor(index / PAGE_SIZE) + 1
  })
  useLayoutEffect(() => {
    if (focusPoint) scrollRef.current?.querySelector('.dx-signal.is-located')?.scrollIntoView({ block: 'center' })
  }, [focusPoint])

  const changePage = (next: number) => {
    setPage(next)
    scrollRef.current?.scrollTo({ top: 0 })
  }

  const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)

  const pageGroups = useMemo(() => {
    const slice = entries.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
    const grouped: { entity: Entity, points: Point[] }[] = []
    for (const item of slice) {
      const last = grouped[grouped.length - 1]
      if (last && last.entity.id === item.entity.id) {
        if (item.point) last.points.push(item.point)
      } else {
        grouped.push({ entity: item.entity, points: item.point ? [item.point] : [] })
      }
    }
    return grouped
  }, [entries, currentPage])

  return <>
    <div className={selected ? 'dx-live-filter dx-live-filter--stack' : 'dx-live-filter'}>
      {selected && <div className="dx-live-filter-bar">
        <button type="button" onClick={() => { setQuery(''); changePage(1); clear() }}>← 所有设备</button>
      </div>}
      <Input
        prefix={<SearchOutlined />}
        placeholder={selected && !relatedPoints?.length ? '搜索测点、路径或数据源' : '搜索设备、测点、路径或数据源'}
        allowClear
        value={query}
        onChange={event => { setQuery(event.target.value); changePage(1) }}
      />
    </div>
    <div className="dx-live-scroll" ref={scrollRef}>
      {!pageGroups.length && <p className="dx-run-empty">{query ? '没有匹配的测点' : '请返回编辑，在数据管理中添加实体和测点。'}</p>}
      {pageGroups.map(({ entity, points }) => <section className="dx-asset" key={entity.id}>
        <button className="dx-asset-heading" onClick={() => locate(entity.id)} title="定位到图纸">
          {selected && entity.id !== selected && <span className="dx-cross-device">跨设备</span>}
          <b>{entity.name}</b><code>{entity.code}</code><AimOutlined />
        </button>
        {selected && <div className="dx-asset-meta">{[entity.kind, entity.voltage, entity.location].filter(Boolean).join(' · ')}</div>}
        {selected && entity.id === selected && props.drilldown && (
          <div className="dx-telemetry-drilldown">
            <button
              type="button"
              className="dx-telemetry-drilldown-btn"
              onClick={props.drilldown.onEnter}
              title={`进入子画面：${props.drilldown.targetPageName}`}
            >
              <span className="dx-telemetry-drilldown-label">进入子画面：{props.drilldown.targetPageName}</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
        {selected && entity.id === selected && props.gridMeta && props.gridRegime && props.onGridFlyTo && (
          <GridEntityCard
            entityId={entity.id}
            meta={props.gridMeta}
            regime={props.gridRegime}
            live={props.live}
            onRegimeChange={props.onGridRegimeChange}
            onFlyToEntity={props.onGridFlyTo}
          />
        )}
        {!points.length && <p className="dx-run-empty">尚未配置测点</p>}
        {points.map(point => <Reading {...props} key={point.id} point={point} located={point.id === focusPoint} />)}
      </section>)}
    </div>
    {entries.length > PAGE_SIZE && <div className="dx-preview-pagination">
      <div className="dx-preview-pagination-total">
        {selected || groups.length <= 1 ? `共 ${totalPoints} 点` : `共 ${groups.length} 设备 · ${totalPoints} 点`}
      </div>
      <Pagination
        size="small"
        current={currentPage}
        pageSize={PAGE_SIZE}
        total={entries.length}
        showSizeChanger={false}
        showLessItems
        onChange={changePage}
      />
    </div>}
  </>
}
