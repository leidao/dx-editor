import { occupiedKey } from '@/dxEditor/keybord/focus'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowLeftOutlined, BellOutlined, BorderOutlined, CaretRightOutlined, CloseOutlined, ExpandOutlined, MinusOutlined,
  PauseOutlined, PlusOutlined, RightOutlined, LeftOutlined, SearchOutlined
} from '@ant-design/icons'
import { App as AntApp } from 'antd'
import { usePanel } from '@/usePanel'
import type { PartialRoutingConfig } from '@/dxEditor/parallelLanes'
import type { Drawing } from '../model'
import { visitObjects } from '../validation'
import { MonitorRuntime } from '../runtime'
import { isChengjiang, sampler } from '../chengjiang/plant'
import StudyBar from '../chengjiang/StudyBar'
import { alarmState, sourceLabels } from '../rules'
import { MonitorBoard, type MapLocation } from './board'
import type { PreviewSelection } from './targets'
import Telemetry from './Telemetry'
import { Alarms, Sources } from './Events'
import RecordExport from './RecordExport'
import TagSearchDialog from '../TagSearchDialog'
import { buildDeviceTagIndex, type DeviceTagEntry } from '../tagSearch'
import './preview.scss'

function Clock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  return <time>{new Date(now).toLocaleTimeString('zh-CN', { hour12: false })}</time>
}

type Tab = 'values' | 'alarms' | 'sources'
const tabs = { values: '实时数据', alarms: '告警', sources: '数据源' }

type PreviewProps = { drawing: Drawing, onExit: () => void, exitLabel?: string, routing?: PartialRoutingConfig }

export default function Preview({ drawing, onExit, exitLabel = '返回编辑', routing }: PreviewProps) {
  const { project } = drawing
  const { message } = AntApp.useApp()
  const [study] = useState(() => isChengjiang(project))
  // 预览会话启动时固化路由配置快照，防止父组件跨断点重渲染导致 MonitorBoard/runtime 意外重建与停机
  const [sessionRouting] = useState(() => routing)
  const [runtime] = useState(() => new MonitorRuntime(project, {}, study ? sampler('split') : undefined))
  const [objectCount] = useState(() => {
    let count = 0
    visitObjects(drawing.children, () => count++)
    return count
  })
  const live = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot)
  const canvas = useRef<HTMLDivElement>(null)
  const board = useRef<MonitorBoard>()
  const followingStudy = useRef(false)
  const [tab, setTab] = useState<Tab>('values')
  const [selection, setSelection] = useState<PreviewSelection>({ entityId: '' })
  const [location, setLocation] = useState<MapLocation>()
  const labels = useMemo(() => sourceLabels(project.sources), [project.sources])
  const targetLabel = useMemo(() => {
    if (!location) return
    const entity = project.entities.find(item => item.id === location.entityId)
    const point = location.pointId && project.points.find(item => item.id === location.pointId)
    const caption = point ? point.name + (location.fallback ? ' · 设备图形' : '') : entity?.name
    const title = [entity?.code, caption, location.kind].filter(Boolean).join(' · ')
    const source = point && labels.size > 1 ? labels.get(point.sourceId) : undefined
    return { title, source }
  }, [project, location, labels])
  const [side, setSide] = usePanel(850)
  const [motion, setMotion] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [rate, setRate] = useState(1)
  const [zoom, setZoom] = useState(1)
  const [key, setKey] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchEntries = useMemo(
    () => (searchOpen ? buildDeviceTagIndex(project, drawing.children) : []),
    [searchOpen, project, drawing.children]
  )
  const alarms = live.alarms.filter(alarm => alarmState(alarm) === 'active')
  const good = Object.values(live.samples).filter(sample => sample.quality === 'good').length
  const simCount = project.sources.filter(source => source.kind === 'sim').length
  const online = Object.values(live.sources).filter(state => state.state === 'online').length
  const show = useCallback((next: Tab) => {
    setTab(next)
    setSide(true)
  }, [setSide])
  const select = useCallback((item: PreviewSelection) => {
    setSelection(item)
    setKey(value => value + 1)
    show('values')
  }, [show])
  const clear = () => {
    board.current?.clearFocus()
    setSelection({ entityId: '' })
  }
  const locate = (entityId: string, pointId?: string, step = 0, intent?: 'study' | 'follow') => {
    const result = board.current?.focusEntity(entityId, pointId, step, study ? 0.92 : 0)
    if (result !== 'ready') {
      const content = result === 'hidden' ? '关联图形已隐藏，请检查图层或显隐条件'
        : result === 'empty' ? '此设备没有可定位的图形，请检查组合内容' : '此设备尚未关联可见图形'
      message.info({ key: 'dx-map-location', content })
      return
    }
    if (step) return
    followingStudy.current = !!intent
    if (intent === 'follow') {
      setSelection({ entityId, pointId })
      setKey(value => value + 1)
      return
    }
    if (tab !== 'values' || intent) select({ entityId, pointId })
    if (window.innerWidth < 850) setSide(false)
  }

  const locateFromSearch = (entry: DeviceTagEntry) => {
    const pointId = entry.bindings[0]?.pointId
    const result = board.current?.focusObjectById(entry.uuid, entry.entityId, pointId, study ? 0.92 : 0.9)
    if (result !== 'ready') {
      const content = result === 'hidden' ? '关联图形已隐藏，请检查图层或显隐条件'
        : result === 'empty' ? '此设备没有可定位的图形，请检查组合内容' : '此设备尚未关联可见图形'
      message.info({ key: 'dx-map-location', content })
      return
    }
    if (entry.entityId) {
      setSelection({ entityId: entry.entityId, pointId })
      setKey(value => value + 1)
      if (window.innerWidth >= 850) show('values')
    }
    if (window.innerWidth < 850) setSide(false)
  }

  useLayoutEffect(() => {
    const viewport = new MonitorBoard(canvas.current!, drawing, select, setZoom, setLocation, sessionRouting)
    board.current = viewport
    runtime.start()
    return () => {
      viewport.destroy()
      board.current = undefined
      runtime.stop()
    }
  }, [runtime, drawing, select, sessionRouting])
  useEffect(() => { board.current?.update(live, motion, rate) }, [live, motion, rate])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const lower = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (lower === 'k' || lower === 'f')) {
        if (occupiedKey(event) && !searchOpen) return
        event.preventDefault()
        setSearchOpen(true)
        return
      }
      if (event.key === 'Escape') {
        if (searchOpen) {
          event.preventDefault()
          event.stopPropagation()
          setSearchOpen(false)
          return
        }
        if (occupiedKey(event)) return
        onExit()
      }
    }
    // A cached page may resume without mounting a new component. End the
    // authorization now, before the browser can freeze its timers or sockets.
    const leave = () => {
      runtime.stop()
      onExit()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pagehide', leave)
    }
  }, [onExit, runtime, searchOpen])

  const panel = { project, live, runtime, locate, labels }
  return <div className="dx-run" role="dialog" aria-modal="true" aria-label="运行预览">
    <header className="dx-run-header">
      <button autoFocus aria-label={exitLabel} title={exitLabel} onClick={onExit}><ArrowLeftOutlined /><span>{exitLabel}</span></button>
      <div className="dx-run-title" title={project.name}>{project.name}</div>
      <span className="dx-run-readonly">只读预览</span>
      <div className="dx-run-header-end">
        <button
          type="button"
          className="dx-run-search"
          aria-label="设备与测点检索"
          title="设备与测点检索 (Ctrl/⌘+K)"
          onClick={() => setSearchOpen(true)}
        >
          <SearchOutlined /><span>检索</span>
        </button>
        <button onClick={() => show('sources')} className="dx-run-mode">
          <i className={online > 0 ? 'active' : ''} />{simCount && project.sources.length === simCount ? '本地模拟' : `在线源 ${online}/${project.sources.length}`}
        </button>
        <button onClick={() => show('alarms')} className={alarms.length ? 'has-alarms' : ''}>
          <BellOutlined />{alarms.length} 告警
        </button>
        <RecordExport project={project} runtime={runtime} />
        <Clock />
      </div>
    </header>
    <main className="dx-run-main">
      <div className="dx-run-map" style={{ backgroundColor: project.background }}>
        {study && <StudyBar runtime={runtime} points={project.points} live={live}
          showArea={(ids, panelId) => {
            if (!ids.length && !panelId) board.current?.fit()
            else if (!board.current?.fitArea(node => panelId ? node.uuid === panelId : ids.includes(node.userData.entityId))) {
              message.info('该分区没有可见图形')
            }
          }}
          onFocus={(id, follow) => {
            if (follow && (!followingStudy.current || !board.current?.hasPinnedTarget)) return
            const point = project.points.find(p => p.id === id)
            if (point) locate(point.entityId, point.id, 0, follow ? 'follow' : 'study')
          }} />}
        <div className="dx-run-canvas" ref={canvas} aria-label="只读单线图" />
        {!drawing.children.length && <div className="dx-empty-map">图纸为空，请返回编辑添加图元。</div>}
        <div className="dx-map-tools">
          {location && targetLabel && <nav className="dx-map-location" aria-label="关联图形">
            <span>
              <span title={targetLabel.title}>{targetLabel.title}</span>
              {targetLabel.source && <small title={targetLabel.source}>{targetLabel.source}</small>}
            </span>
            {location.total > 1 && <>
              <button aria-label="上一个关联图形" onClick={() => locate(location.entityId, location.pointId, -1)}><LeftOutlined /></button>
              <output>{location.index + 1} / {location.total}</output>
              <button aria-label="下一个关联图形" onClick={() => locate(location.entityId, location.pointId, 1)}><RightOutlined /></button>
            </>}
            <button aria-label="取消图形定位" onClick={() => board.current?.clearFocus()}><CloseOutlined /></button>
          </nav>}
          <nav className="dx-map-controls" aria-label="运行视图">
            <button title="缩小" aria-label="缩小" onClick={() => board.current?.zoomBy(0.8)}><MinusOutlined /></button>
            <output>{Math.round(zoom * 100)}%</output>
            <button title="放大" aria-label="放大" onClick={() => board.current?.zoomBy(1.25)}><PlusOutlined /></button>
            <button title="适合窗口" aria-label="适合窗口" onClick={() => board.current?.fit()}><ExpandOutlined /></button>
            <select aria-label="动效播放速度" title="仅调整动效播放速度，采样频率不变" value={rate}
              onChange={e => setRate(Number(e.target.value))}>
              {[0.25, 0.5, 1].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
            </select>
            <button title={motion ? '暂停动效' : '开启动效'} aria-label={motion ? '暂停动效' : '开启动效'} onClick={() => setMotion(!motion)}>
              {motion ? <PauseOutlined /> : <CaretRightOutlined />}{motion ? '暂停动效' : '开启动效'}
            </button>
          </nav>
        </div>
        <button className="dx-rail-toggle" title={side ? '收起监视面板' : '展开监视面板'} onClick={() => setSide(!side)}>
          {side ? <RightOutlined /> : <LeftOutlined />}
        </button>
      </div>
      {side && <aside className="dx-live">
        <nav>{(Object.keys(tabs) as Tab[]).map(id => <button key={id}
          aria-pressed={id === tab} onClick={() => show(id)}>
          {tabs[id]}{id === 'alarms' && alarms.length > 0 && <em>{alarms.length}</em>}
        </button>)}
          <button className="dx-close-panel" title="关闭面板" onClick={() => setSide(false)}><RightOutlined /></button>
        </nav>
        {tab === 'values' && <Telemetry {...panel} key={key} selected={selection.entityId} clear={clear}
          focusPoint={selection.pointId} relatedPoints={selection.relatedPoints} />}
        {tab === 'alarms' && <Alarms {...panel} />}
        {tab === 'sources' && <Sources {...panel} />}
      </aside>}
    </main>
    <footer className="dx-run-footer">
      <span><i className={good === project.points.length && good ? 'active' : ''}/> 质量正常测点 {good} / {project.points.length}</span>
      <span>{Object.keys(live.overrides).length} 项手动模拟</span>
      <span><BorderOutlined /> {objectCount} 个图形</span>
      <span>单击设备查看实时数据，拖动画布平移</span>
    </footer>
    <TagSearchDialog
      open={searchOpen}
      onClose={() => setSearchOpen(false)}
      entries={searchEntries}
      mode="viewer"
      resetKey={project.name}
      onLocate={locateFromSearch}
    />
  </div>
}
