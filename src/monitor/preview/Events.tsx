import { useMemo, useRef, useState } from 'react'
import { AimOutlined, ApiOutlined, CheckCircleOutlined, CloudSyncOutlined, ExperimentOutlined, SafetyCertificateOutlined, SearchOutlined } from '@ant-design/icons'
import { ConfigProvider, Input, Modal, Pagination } from 'antd'
import type { InterlockRuleId } from '#core/interlock/interlockEngine'
import type { SourceConfig } from '../model'
import { ALARM_TEXT, alarmState, formatPair } from '../rules'
import { RecordTime, type PanelProps } from './Telemetry'
import './pagination.scss'

export type InterlockLogEntry = {
  readonly id: string
  readonly at: number
  readonly kind: 'block' | 'confirm' | 'order_mistake'
  readonly ruleId?: InterlockRuleId
  readonly ruleName: string
  readonly switchUuid: string
  readonly switchName: string
  readonly message: string
  readonly suggestion?: string
}

type AlarmsProps = PanelProps & {
  interlockLogs?: readonly InterlockLogEntry[]
  onLocateSwitch?: (switchUuid: string) => void
  onClearInterlockLogs?: () => void
}

const PAGE_SIZE = 50
type AckFilter = 'all' | 'unack' | 'ack'

export function Alarms({
  project,
  live,
  runtime,
  locate,
  labels,
  interlockLogs = [],
  onLocateSwitch,
  onClearInterlockLogs,
}: AlarmsProps) {
  const [view, setView] = useState<ReturnType<typeof alarmState>>('active')
  const [query, setQuery] = useState('')
  const [ackFilter, setAckFilter] = useState<AckFilter>('all')
  const [page, setPage] = useState(1)
  const scrollRef = useRef<HTMLDivElement>(null)

  const points = useMemo(() => new Map(project.points.map(point => [point.id, point])), [project.points])
  const entities = useMemo(() => new Map(project.entities.map(entity => [entity.id, entity])), [project.entities])

  const tabItems = useMemo(
    () => live.alarms.filter(alarm =>
      alarmState(alarm) === view && points.has(alarm.pointId)
    ),
    [live.alarms, view, points]
  )

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return tabItems.filter(alarm => {
      if (ackFilter === 'unack' && alarm.acknowledged) return false
      if (ackFilter === 'ack' && !alarm.acknowledged) return false
      if (!term) return true
      const point = points.get(alarm.pointId)
      if (!point) return false
      const entity = entities.get(point.entityId)
      return [entity?.code, entity?.name, entity?.location, point.name, point.key, point.id,
        labels.get(point.sourceId), ALARM_TEXT[alarm.kind]]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(term)
    })
  }, [tabItems, ackFilter, query, points, entities, labels])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = useMemo(
    () => filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filtered, currentPage]
  )
  const hasFilter = Boolean(query.trim()) || ackFilter !== 'all'

  const changeView = (next: typeof view) => {
    setView(next)
    setPage(1)
    scrollRef.current?.scrollTo({ top: 0 })
  }

  return <>
    <div className="dx-live-filter dx-live-filter--stack">
      <div className="dx-run-actions">
        <button type="button" aria-pressed={view === 'active'} onClick={() => changeView('active')}>活动告警</button>
        <button type="button" aria-pressed={view === 'recovered'} onClick={() => changeView('recovered')}>已恢复</button>
        {project.sources.some(source => source.kind !== 'sim') &&
          <button type="button" aria-pressed={view === 'stopped'} onClick={() => changeView('stopped')}>采集中止</button>}
      </div>
      <Input
        prefix={<SearchOutlined />}
        placeholder="搜索设备、测点、路径或数据源"
        allowClear
        value={query}
        onChange={event => { setQuery(event.target.value); setPage(1) }}
      />
      <div className="dx-run-actions dx-alarm-ack-filter">
        <button type="button" aria-pressed={ackFilter === 'all'} onClick={() => { setAckFilter('all'); setPage(1) }}>全部</button>
        <button type="button" aria-pressed={ackFilter === 'unack'} onClick={() => { setAckFilter('unack'); setPage(1) }}>未确认</button>
        <button type="button" aria-pressed={ackFilter === 'ack'} onClick={() => { setAckFilter('ack'); setPage(1) }}>已确认</button>
      </div>
      {(tabItems.length > PAGE_SIZE || (hasFilter && tabItems.length > 0)) && <div className="dx-preview-summary">
        <span>{hasFilter ? `匹配 ${filtered.length} / 共 ${tabItems.length} 条` : `共 ${tabItems.length} 条`}</span>
      </div>}
    </div>
    <div className="dx-live-scroll" ref={scrollRef}>
      {interlockLogs.length > 0 && (
        <section
          className="dx-interlock-log"
          data-testid="interlock-event-log"
          aria-label="五防与操作事件日志"
        >
          <div className="dx-interlock-log-head">
            <span className="dx-interlock-log-title">
              <SafetyCertificateOutlined aria-hidden />
              <strong>五防与倒闸事件日志 ({interlockLogs.length})</strong>
            </span>
            {onClearInterlockLogs && (
              <button
                type="button"
                className="dx-interlock-log-clear"
                onClick={onClearInterlockLogs}
              >
                清空
              </button>
            )}
          </div>
          {interlockLogs.map((entry) => (
            <div
              key={entry.id}
              className={`dx-interlock-log-item is-${entry.kind}`}
              data-testid="interlock-event-item"
            >
              <div className="dx-interlock-log-top">
                <b className="dx-interlock-log-rule">{entry.ruleName}</b>
                <RecordTime at={entry.at} />
              </div>
              <div className="dx-interlock-log-msg">{entry.message}</div>
              {entry.suggestion && (
                <div className="dx-interlock-log-sug">{entry.suggestion}</div>
              )}
              {onLocateSwitch && (
                <div className="dx-interlock-log-foot">
                  <button
                    type="button"
                    onClick={() => onLocateSwitch(entry.switchUuid)}
                  >
                    <AimOutlined aria-hidden /> 定位「{entry.switchName}」
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {!pageItems.length && <div className="dx-run-empty"><CheckCircleOutlined />
        {hasFilter && tabItems.length > 0 ? '没有匹配的告警记录' :
          view === 'stopped' ? '暂无手动断开的告警记录' : view === 'recovered' ? '本次预览暂无恢复记录' : '暂无活动告警'}</div>}
      {pageItems.map(alarm => {
        const point = points.get(alarm.pointId)
        if (!point) return null
        const entity = entities.get(point.entityId)
        const limit = alarm.kind === 'high' ? point.high : alarm.kind === 'low' ? point.low : undefined
        const pair = limit !== undefined && typeof alarm.value === 'number' && formatPair(point, alarm.value, limit)
        return <article className="dx-incident" key={alarm.id} data-alarm-id={alarm.id} data-point-id={alarm.pointId}>
          <header>
            <b>{ALARM_TEXT[alarm.kind]}</b>
            {alarm.manual && <span className="dx-alarm-origin">手动模拟</span>}
            <RecordTime at={alarm.at} />
          </header>
          <button className="dx-event-link" title="查看并定位设备" onClick={() => locate(point.entityId, point.id)}>
            {entity?.code} · {entity?.name} / {point.name}
          </button>
          {labels.size > 1 && <p className="dx-alarm-source">{labels.get(point.sourceId)}</p>}
          {pair && <p>触发值 {pair[0]} · 限值 {pair[1]}</p>}
          {alarm.acknowledgedAt !== undefined && <p>确认于 <RecordTime at={alarm.acknowledgedAt} label="确认时间" /></p>}
          <footer>
            {alarm.stoppedAt !== undefined ? <span>手动断开于 <RecordTime at={alarm.stoppedAt} label="停止采集时间" />，未核实恢复</span> :
              alarm.clearedAt !== undefined ? <span>恢复于 <RecordTime at={alarm.clearedAt} label="恢复时间" /></span> :
              alarm.acknowledged ? <span>已确认，等待恢复</span> :
                <button type="button" onClick={() => runtime.acknowledge(alarm.id)}>确认告警</button>}
            <button type="button" onClick={() => locate(point.entityId, point.id)}>定位</button>
          </footer>
        </article>
      })}
      <p className="dx-run-note">确认仅在本次预览有效，不向现场发送任何指令。</p>
    </div>
    {filtered.length > PAGE_SIZE && <div className="dx-preview-pagination">
      <div className="dx-preview-pagination-total">
        {hasFilter ? `匹配 ${filtered.length} / 共 ${tabItems.length} 条` : `共 ${tabItems.length} 条`}
      </div>
      <Pagination
        size="small"
        current={currentPage}
        pageSize={PAGE_SIZE}
        total={filtered.length}
        showSizeChanger={false}
        showLessItems
        onChange={next => {
          setPage(next)
          scrollRef.current?.scrollTo({ top: 0 })
        }}
      />
    </div>}
  </>
}

export function Sources({ project, live, runtime, labels }: PanelProps) {
  const [request, setRequest] = useState<SourceConfig>()
  const pointCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { sourceId } of project.points) counts.set(sourceId, (counts.get(sourceId) ?? 0) + 1)
    return counts
  }, [project.points])
  return <div className="dx-live-scroll">
    <p className="dx-run-note">外部数据源需单独连接，退出预览将断开。模拟源在本机生成数据。</p>
    {!project.sources.length && <p className="dx-run-empty">请在数据管理中添加数据源。</p>}
    {project.sources.map(source => {
      const state = live.sources[source.id]
      const count = pointCounts.get(source.id) ?? 0
      const sim = source.kind === 'sim'
      return <article className="dx-connection-card" key={source.id}>
        <header>{sim ? <ExperimentOutlined /> : source.kind === 'http' ? <CloudSyncOutlined /> : <ApiOutlined />}
          <b title={labels.get(source.id)}>{source.name}</b>
          <span>{sim ? '模拟' : source.kind === 'http' ? 'HTTP' : 'WebSocket'}</span>
        </header>
        {labels.size > 1 && <div className="dx-connection-meta">来源 ID　{source.id}</div>}
        {!sim && <code>{source.url}</code>}
        <div className="dx-connection-meta">{count} 个测点 · {source.kind === 'ws' ? '实时推送' : `采样 ${source.intervalMs} ms`}</div>
        <p className={'dx-connection-status ' + state?.state}>{state?.message || '未连接'}</p>
        <div className="dx-connection-meta">最后采样　<RecordTime at={state?.lastAt} /></div>
        {!sim && <div className="dx-run-actions">
          {!state || state.state === 'idle'
            ? <button className="primary" disabled={count === 0} onClick={() => setRequest(source)}
                onKeyDown={event => {
                  // Focus can still be on the opener in the first frame of the dialog.
                  if (!request || event.key !== 'Escape') return
                  event.stopPropagation()
                  setRequest(undefined)
                }}>连接数据源</button>
            : <button onClick={() => runtime.disconnect(source.id)}>断开连接</button>}
          {!count && <span>请先为数据源配置测点</span>}
        </div>}
      </article>
    })}
    <ConfigProvider theme={{ token: { motion: false } }}>
      <Modal title="连接外部数据源" open={!!request} centered okText="仅本次连接" cancelText="取消"
        onCancel={() => setRequest(undefined)}
        onOk={() => {
          if (request) runtime.connect(request.id)
          setRequest(undefined)
        }}>
        {request && <strong className="dx-target-source-label">{labels.get(request.id)}</strong>}
        <p>浏览器将直接{request?.kind === 'ws' ? '连接 WebSocket 并接收消息' : '轮询以下地址并读取 JSON'}。请确认这是你信任的只读服务。</p>
        <code className="dx-target-url">{request?.url}</code>
        <p>地址来自工程文件。此次授权持续到断开连接或关闭预览。</p>
      </Modal>
    </ConfigProvider>
  </div>
}
