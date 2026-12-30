import { occupiedKey } from '@/dxEditor/keybord/focus'
import {
  getCanvasFollowTheme,
  resolveCanvasThemeProfile,
  subscribeCanvasFollowTheme
} from '@/dxEditor/canvasThemeAdapter'
import { getWorkbenchTheme, subscribeWorkbenchTheme, toggleWorkbenchTheme } from '@/dxEditor/theme'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowLeftOutlined, BellOutlined, BorderOutlined, CaretRightOutlined, CloseOutlined, DownOutlined, ExpandOutlined, GithubOutlined, LockOutlined,
  MinusOutlined, PauseOutlined, PlusOutlined, RightOutlined, LeftOutlined, SearchOutlined, StarFilled, UnlockOutlined
} from '@ant-design/icons'
import { App as AntApp } from 'antd'
import { usePanel } from '@/usePanel'
import type { PartialRoutingConfig } from '@/dxEditor/parallelLanes'
import {
  ensureGridNodeMapMeta,
  getCachedGridNodeMapMeta,
  gridNodeMapSampler,
  isGridNodeMap,
  type GridNodeMapMeta,
  type GridPresetKey
} from '@/nodemap/dxDrawingCase'
import { buildGridNodeMap25DDrawing } from '@/nodemap/iso25d'
import type { TideRegimeKey } from '@/nodemap/types'
import { GITHUB_REPO_URL, type Drawing, type PageLink } from '../model'
import { getActiveDrawingPage, getAllDrawingPages, isMultiPageDrawing } from '../pages'
import { buildMultiPageReferenceIndex } from '../references'
import { visitObjects } from '../validation'
import { MonitorRuntime } from '../runtime'
import { isChengjiang, sampler } from '../chengjiang/plant'
import { chengjiang25DDrawing } from '../chengjiang/iso25d'
import StudyBar from '../chengjiang/StudyBar'
import { heatStationSampler, isHeatStation, type HeatScenarioKey } from '../heatStation/plant'
import HeatStudyBar, { type HeatViewDimension } from '../heatStation/HeatStudyBar'
import { alarmState, sourceLabels } from '../rules'
import { MonitorBoard, type CoLocatedState, type HoverPreviewInfo, type MapLocation } from './board'
import { getPreviewBoundsLimit, setPreviewBoundsLimit } from './preferences'
import type { PreviewSelection } from './targets'
import GridStudyBar from './GridStudyBar'
import GridOverlay from './GridOverlay'
import Telemetry from './Telemetry'
import { readingLabel } from './readout'
import { Alarms, Sources } from './Events'
import RecordExport from './RecordExport'
import TagSearchDialog from '../TagSearchDialog'
import { buildDeviceTagIndex, buildDrawingDeviceTagIndex, type DeviceTagEntry } from '../tagSearch'
import './preview.scss'
import './gridPreview.scss'

const MAX_DRILLDOWN_DEPTH = 10
const DRILLDOWN_CAP_MESSAGE = '已达最大下钻深度（10 层），请返回上级画面或通过页面下拉直切'

function resolveDrilldownPath(
  stack: readonly string[],
  targetPageId: string
): { ok: true; nextStack: string[] } | { ok: false } {
  const existingIdx = stack.indexOf(targetPageId)
  if (existingIdx >= 0) {
    return { ok: true, nextStack: stack.slice(0, existingIdx + 1) }
  }
  if (stack.length >= MAX_DRILLDOWN_DEPTH) {
    return { ok: false }
  }
  return { ok: true, nextStack: [...stack, targetPageId] }
}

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
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const followCanvasTheme = useSyncExternalStore(subscribeCanvasFollowTheme, getCanvasFollowTheme)
  const [study] = useState(() => isChengjiang(project))
  const [cjDimension, setCjDimension] = useState<'2d' | '25d'>('2d')
  const [heatStation] = useState(() => isHeatStation(project))
  const [heatScenario, setHeatScenario] = useState<HeatScenarioKey>('normal')
  const [heatDimension, setHeatDimension] = useState<HeatViewDimension>('2d')
  const [gridMap] = useState(() => isGridNodeMap(project))
  const [gridMeta, setGridMeta] = useState<GridNodeMapMeta | undefined>(() =>
    isGridNodeMap(project) ? getCachedGridNodeMapMeta() : undefined
  )
  const [gridRegime, setGridRegime] = useState<TideRegimeKey>('sp')
  const [gridPreset, setGridPreset] = useState<GridPresetKey>('all')
  const [gridDimension, setGridDimension] = useState<'2d' | '25d'>('2d')
  const [gridTheme, setGridTheme] = useState<'dark' | 'light'>('light')
  const [show220Lines, setShow220Lines] = useState(true)
  const [full220Flow, setFull220Flow] = useState(false)
  const [showLabels, setShowLabels] = useState(true)
  const [hoverInfo, setHoverInfo] = useState<HoverPreviewInfo>()
  const [coLocated, setCoLocated] = useState<CoLocatedState>()
  const [batchFocus, setBatchFocus] = useState<{ ids: ReadonlySet<string>; label: string } | null>(null)

  const multiPage = useMemo(() => isMultiPageDrawing(drawing), [drawing])
  const pages = useMemo(() => getAllDrawingPages(drawing), [drawing])
  const pageById = useMemo(() => new Map(pages.map(page => [page.id, page])), [pages])
  const [currentPageId, setCurrentPageId] = useState(() => getActiveDrawingPage(drawing).id)
  const [navStack, setNavStack] = useState<string[]>(() => [getActiveDrawingPage(drawing).id])
  const navStackRef = useRef(navStack)
  navStackRef.current = navStack
  const [pageMenuOpen, setPageMenuOpen] = useState(false)
  const pageNavRef = useRef<HTMLDivElement>(null)
  const pendingPostMountRef = useRef<
    | { kind: 'entity'; entityId: string; pointId?: string; pulseMs?: number }
    | { kind: 'object'; entry: DeviceTagEntry }
    | null
  >(null)
  const currentPage = useMemo(
    () => pageById.get(currentPageId) ?? pages[0],
    [pageById, currentPageId, pages]
  )
  const multiPageRefs = useMemo(
    () => (multiPage ? buildMultiPageReferenceIndex(project, pages) : null),
    [multiPage, project, pages]
  )

  // 预览会话启动时固化路由配置快照，防止父组件跨断点重渲染导致 MonitorBoard/runtime 意外重建与停机
  const [sessionRouting] = useState(() => routing)
  const [runtime] = useState(() => {
    const initialSampler = study
      ? sampler('split')
      : heatStation
        ? heatStationSampler('normal')
        : isGridNodeMap(project) && getCachedGridNodeMapMeta()
          ? gridNodeMapSampler('sp', getCachedGridNodeMapMeta())
          : undefined
    return new MonitorRuntime(project, {}, initialSampler)
  })
  const grid25DBundle = useMemo(
    () => (gridMap && gridDimension === '25d' && gridMeta ? buildGridNodeMap25DDrawing(gridMeta.dataset, project) : undefined),
    [gridMap, gridDimension, gridMeta, project]
  )
  const activeDrawing = useMemo(() => {
    if (gridMap && gridDimension === '25d' && grid25DBundle) return grid25DBundle.drawing
    if (study && cjDimension === '25d') return chengjiang25DDrawing(project)
    if (multiPage && currentPage) {
      return {
        ...drawing,
        children: currentPage.children,
        activePageId: currentPage.id,
      }
    }
    return drawing
  }, [gridMap, gridDimension, grid25DBundle, study, cjDimension, project, multiPage, currentPage, drawing])
  const activeGridLabelEntries = useMemo(
    () => (grid25DBundle ? grid25DBundle.labelLodEntries : gridMeta?.labelLodEntries),
    [grid25DBundle, gridMeta]
  )

  const objectCount = useMemo(() => {
    let count = 0
    visitObjects(activeDrawing.children, () => count++)
    return count
  }, [activeDrawing])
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
  const [side, setSide] = usePanel(gridMap ? 99999 : 850)
  const [motion, setMotion] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [rate, setRate] = useState(1)
  const motionRef = useRef(motion)
  motionRef.current = motion
  const rateRef = useRef(rate)
  rateRef.current = rate
  const [zoom, setZoom] = useState(1)
  const [boundsLimited, setBoundsLimited] = useState(() => getPreviewBoundsLimit())
  const boundsLimitedRef = useRef(boundsLimited)
  boundsLimitedRef.current = boundsLimited
  const genericTooltipRef = useRef<HTMLDivElement>(null)
  const lastHoverIdentityRef = useRef('')
  const [key, setKey] = useState(0)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchEntries = useMemo(
    () =>
      searchOpen || gridMap
        ? multiPage
          ? buildDrawingDeviceTagIndex(drawing)
          : buildDeviceTagIndex(project, activeDrawing.children)
        : [],
    [searchOpen, gridMap, multiPage, drawing, project, activeDrawing.children]
  )

  useEffect(() => {
    if (!pageMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!pageNavRef.current?.contains(event.target as Node | null)) {
        setPageMenuOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [pageMenuOpen])

  useEffect(() => {
    if (!gridMap || gridMeta) return
    let active = true
    void ensureGridNodeMapMeta().then(loaded => {
      if (!active) return
      setGridMeta(loaded)
      runtime.setSimulation(gridNodeMapSampler('sp', loaded))
    })
    return () => { active = false }
  }, [gridMap, gridMeta, runtime])

  const alarms = live.alarms.filter(alarm => alarmState(alarm) === 'active')
  const good = Object.values(live.samples).filter(sample => sample.quality === 'good').length
  const simCount = project.sources.filter(source => source.kind === 'sim').length
  const online = Object.values(live.sources).filter(state => state.state === 'online').length
  const show = useCallback((next: Tab) => {
    setTab(next)
    setSide(true)
  }, [setSide])

  const select = useCallback((item: PreviewSelection) => {
    setBatchFocus(null)
    setSelection(item)
    setKey(value => value + 1)
    if (item.entityId) {
      show('values')
    }
  }, [show])

  const clear = useCallback(() => {
    board.current?.clearFocus()
    setBatchFocus(null)
    setGridPreset('all')
    setSelection({ entityId: '' })
  }, [])

  const locate = useCallback((entityId: string, pointId?: string, step = 0, intent?: 'study' | 'follow' | 'grid') => {
    const smooth = Boolean(gridMap && motion)
    const minZ = study ? 0.92 : gridMap ? 0.72 : 0
    const result = board.current?.focusEntity(entityId, pointId, step, minZ, smooth)
    if (result === 'missing' && multiPage && multiPageRefs) {
      const candidateRefs =
        (pointId ? multiPageRefs.pointObjects.get(pointId)?.map(item => item.ref) : undefined) ??
        multiPageRefs.entityObjects.get(entityId) ??
        []
      const hitPageId = candidateRefs.find(ref => ref.pageId && ref.pageId !== currentPageId)?.pageId
      if (hitPageId) {
        pendingPostMountRef.current = { kind: 'entity', entityId, pointId, pulseMs: 1600 }
        setPageMenuOpen(false)
        setHoverInfo(undefined)
        lastHoverIdentityRef.current = ''
        setCoLocated(undefined)
        setLocation(undefined)
        navStackRef.current = [hitPageId]
        setNavStack([hitPageId])
        setCurrentPageId(hitPageId)
        return
      }
    }
    if (result !== 'ready') {
      const content = result === 'hidden' ? '关联图形已隐藏，请检查图层或显隐条件'
        : result === 'empty' ? '此设备没有可定位的图形，请检查组合内容' : '此设备尚未关联可见图形'
      message.info({ key: 'dx-map-location', content })
      return
    }
    if (step) return
    followingStudy.current = intent === 'study' || intent === 'follow'
    if (intent === 'follow') {
      setSelection({ entityId, pointId })
      setKey(value => value + 1)
      return
    }
    if (intent === 'grid') {
      setBatchFocus(null)
      setSelection({ entityId, pointId })
      setKey(value => value + 1)
      show('values')
      return
    }
    if (tab !== 'values' || intent) select({ entityId, pointId })
    if (window.innerWidth < 850 && !gridMap) setSide(false)
  }, [gridMap, motion, study, multiPage, multiPageRefs, currentPageId, message, tab, select, show, setSide])

  const locateFromSearch = useCallback((entry: DeviceTagEntry) => {
    if (multiPage && entry.pageId && entry.pageId !== currentPageId && pageById.has(entry.pageId)) {
      pendingPostMountRef.current = { kind: 'object', entry }
      setPageMenuOpen(false)
      setHoverInfo(undefined)
      lastHoverIdentityRef.current = ''
      setCoLocated(undefined)
      setLocation(undefined)
      navStackRef.current = [entry.pageId]
      setNavStack([entry.pageId])
      setCurrentPageId(entry.pageId)
      return
    }
    const pointId = entry.bindings[0]?.pointId
    const smooth = Boolean(gridMap && motion)
    const result = board.current?.focusObjectById(entry.uuid, entry.entityId, pointId, study ? 0.92 : gridMap ? 0.78 : 0.9, smooth)
    if (result !== 'ready') {
      const content = result === 'hidden' ? '关联图形已隐藏，请检查图层或显隐条件'
        : result === 'empty' ? '此设备没有可定位的图形，请检查组合内容' : '此设备尚未关联可见图形'
      message.info({ key: 'dx-map-location', content })
      return
    }
    setBatchFocus(null)
    if (entry.entityId) {
      setSelection({ entityId: entry.entityId, pointId })
      setKey(value => value + 1)
      if (window.innerWidth >= 850 || gridMap) show('values')
    }
    if (window.innerWidth < 850 && !gridMap) setSide(false)
  }, [multiPage, currentPageId, pageById, gridMap, motion, study, message, show, setSide])

  const handleDrilldown = useCallback((link: PageLink) => {
    const targetPage = pageById.get(link.targetPageId)
    if (!targetPage) return
    const validFocusEid =
      link.focusEntityId && project.entities.some(entity => entity.id === link.focusEntityId)
        ? link.focusEntityId
        : undefined
    if (targetPage.id === currentPageId) {
      setPageMenuOpen(false)
      setHoverInfo(undefined)
      lastHoverIdentityRef.current = ''
      setCoLocated(undefined)
      setLocation(undefined)
      if (validFocusEid) {
        board.current?.focusEntity(validFocusEid, undefined, 0, 0.95, false, 2000)
        select({ entityId: validFocusEid })
      }
      return
    }
    const decision = resolveDrilldownPath(navStackRef.current, targetPage.id)
    if (!decision.ok) {
      message.warning({ key: 'dx-drilldown-cap', content: DRILLDOWN_CAP_MESSAGE })
      return
    }
    setPageMenuOpen(false)
    setHoverInfo(undefined)
    lastHoverIdentityRef.current = ''
    setCoLocated(undefined)
    setLocation(undefined)
    if (validFocusEid) {
      pendingPostMountRef.current = { kind: 'entity', entityId: validFocusEid, pulseMs: 2000 }
    } else {
      pendingPostMountRef.current = null
      setSelection({ entityId: '' })
    }
    navStackRef.current = decision.nextStack
    setNavStack(decision.nextStack)
    setCurrentPageId(targetPage.id)
  }, [pageById, project.entities, currentPageId, select, message])

  const handleDirectPageSelect = useCallback((pageId: string) => {
    setPageMenuOpen(false)
    if (!pageById.has(pageId)) return
    navStackRef.current = [pageId]
    setNavStack([pageId])
    if (pageId === currentPageId) return
    pendingPostMountRef.current = null
    setHoverInfo(undefined)
    lastHoverIdentityRef.current = ''
    setCoLocated(undefined)
    setLocation(undefined)
    setSelection({ entityId: '' })
    setCurrentPageId(pageId)
  }, [pageById, currentPageId])

  const handleNavigateToCrumb = useCallback((index: number) => {
    setPageMenuOpen(false)
    const currentStack = navStackRef.current
    const targetId = currentStack[index]
    if (!targetId || index === currentStack.length - 1 || !pageById.has(targetId)) return
    pendingPostMountRef.current = null
    setHoverInfo(undefined)
    lastHoverIdentityRef.current = ''
    setCoLocated(undefined)
    setLocation(undefined)
    setSelection({ entityId: '' })
    const truncated = currentStack.slice(0, index + 1)
    navStackRef.current = truncated
    setNavStack(truncated)
    setCurrentPageId(targetId)
  }, [pageById])

  const handleNavigateBack = useCallback(() => {
    if (navStack.length > 1) {
      handleNavigateToCrumb(navStack.length - 2)
    }
  }, [navStack.length, handleNavigateToCrumb])

  const handleGridDimensionChange = useCallback((next: '2d' | '25d') => {
    setGridDimension(next)
    // 切入 2.5D 立体沙盘自动启用深色赛博全息主题以呈现最佳光柱与飞线辉光对比；切回 2D 恢复清透白昼制图
    setGridTheme(next === '25d' ? 'dark' : 'light')
  }, [])

  const handleRegimeChange = useCallback((next: TideRegimeKey) => {
    setGridRegime(next)
    if (gridMeta) {
      runtime.setSimulation(gridNodeMapSampler(next, gridMeta))
    }
  }, [gridMeta, runtime])

  const handlePresetChange = useCallback((nextPreset: GridPresetKey) => {
    setGridPreset(nextPreset)
    if (!gridMeta || !board.current) return
    if (nextPreset === 'all') {
      setBatchFocus(null)
      setSelection({ entityId: '' })
      board.current.fit(motion)
      return
    }
    const targetSet = gridMeta.presetEntityIds[nextPreset]
    const labelMap: Record<GridPresetKey, string> = {
      all: '全网全景',
      north: '江北电网分区',
      south: '江南电网分区',
      gasTurbine: '全网燃机集群',
      converter: '换流站与特高压通道',
      river: '长江跨江大通道',
      offshore: '沿海海上风电群'
    }
    setSelection({ entityId: '' })
    if (nextPreset === 'north' || nextPreset === 'south') {
      setBatchFocus(null)
    } else {
      setBatchFocus({ ids: targetSet, label: labelMap[nextPreset] })
    }
    board.current.fitArea(node => Boolean(node.userData?.entityId && targetSet.has(node.userData.entityId)), motion)
  }, [gridMeta, motion])

  const handleBatchHighlight = useCallback((entityIds: string[], label: string) => {
    const idSet = new Set(entityIds)
    setSelection({ entityId: '' })
    setBatchFocus({ ids: idSet, label })
    board.current?.fitArea(node => Boolean(node.userData?.entityId && idSet.has(node.userData.entityId)), motion)
  }, [motion])

  const handleHeatScenarioChange = useCallback((next: HeatScenarioKey) => {
    setHeatScenario(next)
    runtime.setSimulation(heatStationSampler(next), true)
    runtime.prewarmHistory(36, 900)
  }, [runtime])

  const handleHeatDimensionChange = useCallback((next: HeatViewDimension) => {
    setHeatDimension(next)
    board.current?.setLayerVisible('heat-view-2d', next === '2d')
    board.current?.setLayerVisible('heat-view-25d', next === '25d')
  }, [])

  const handleCanvasControlAction = useCallback((pointId: string, mode: 'on' | 'off' | 'toggle') => {
    const currentVal = runtime.getSnapshot().samples[pointId]?.value
    const nextBool = mode === 'on' ? true : mode === 'off' ? false : !currentVal
    runtime.override(pointId, nextBool)
  }, [runtime])

  const handleZoomChanged = useCallback((nextZoom: number) => {
    setZoom(prev => (Math.round(prev * 100) === Math.round(nextZoom * 100) ? prev : nextZoom))
  }, [])

  const computeTooltipPos = (info: HoverPreviewInfo, tooltipW = 224) => {
    const rightBound = info.mapRight ?? window.innerWidth
    const bottomBound = info.mapBottom ?? window.innerHeight
    const preferLeft = info.clientX + 16 + tooltipW > rightBound - 12
    const left = preferLeft
      ? Math.max(12, info.clientX - tooltipW - 14)
      : Math.max(12, info.clientX + 14)
    const top = Math.min(bottomBound - 92, Math.max(66, info.clientY - 14))
    return { left, top }
  }

  const handleBoardHover = useCallback((info?: HoverPreviewInfo) => {
    if (!info) {
      if (lastHoverIdentityRef.current) {
        lastHoverIdentityRef.current = ''
        setHoverInfo(undefined)
      }
      return
    }
    const identity = `${info.entityId}|${info.pointId ?? ''}|${info.pageLink?.targetPageId ?? ''}|${info.objectName}|${info.candidateCount}`
    if (!gridMap && identity === lastHoverIdentityRef.current && genericTooltipRef.current) {
      const { left, top } = computeTooltipPos(info)
      genericTooltipRef.current.style.left = `${left}px`
      genericTooltipRef.current.style.top = `${top}px`
      return
    }
    lastHoverIdentityRef.current = identity
    setHoverInfo(info)
  }, [gridMap])

  const handleToggleBoundsLimit = useCallback(() => {
    setBoundsLimited(prev => {
      const next = !prev
      setPreviewBoundsLimit(next)
      board.current?.setBoundsLimitEnabled(next)
      return next
    })
  }, [])

  useLayoutEffect(() => {
    runtime.start()
    if (heatStation) runtime.prewarmHistory(36, 900)
    return () => {
      runtime.stop()
    }
  }, [runtime, heatStation])

  const is25DPreview =
    (gridMap && gridDimension === '25d') ||
    (study && cjDimension === '25d') ||
    (heatStation && heatDimension === '25d')
  const boardThemeProfile = useMemo(
    () => resolveCanvasThemeProfile(project.background, theme, followCanvasTheme && !gridMap && !is25DPreview),
    [project.background, theme, followCanvasTheme, gridMap, is25DPreview]
  )
  const boardThemeProfileRef = useRef(boardThemeProfile)
  boardThemeProfileRef.current = boardThemeProfile

  useLayoutEffect(() => {
    const viewport = new MonitorBoard(
      canvas.current!,
      activeDrawing,
      select,
      handleZoomChanged,
      setLocation,
      sessionRouting,
      handleBoardHover,
      setCoLocated,
      handleCanvasControlAction,
      boundsLimitedRef.current,
      handleDrilldown
    )
    viewport.setCanvasThemeProfile(boardThemeProfileRef.current)
    board.current = viewport
    viewport.update(runtime.getSnapshot(), motionRef.current, rateRef.current)
    const pending = pendingPostMountRef.current
    if (pending) {
      pendingPostMountRef.current = null
      if (pending.kind === 'entity') {
        viewport.focusEntity(pending.entityId, pending.pointId, 0, 0.95, false, pending.pulseMs ?? 2000)
        setBatchFocus(null)
        setSelection({ entityId: pending.entityId, pointId: pending.pointId })
        setKey(value => value + 1)
        setTab('values')
        setSide(true)
      } else {
        const entry = pending.entry
        const pointId = entry.bindings[0]?.pointId
        viewport.focusObjectById(entry.uuid, entry.entityId, pointId, 0.9, false)
        setBatchFocus(null)
        if (entry.entityId) {
          setSelection({ entityId: entry.entityId, pointId })
          setKey(value => value + 1)
          if (window.innerWidth >= 850 || gridMap) {
            setTab('values')
            setSide(true)
          }
        }
        if (window.innerWidth < 850 && !gridMap) setSide(false)
      }
    }
    return () => {
      viewport.destroy()
      board.current = undefined
    }
  }, [activeDrawing, runtime, select, handleZoomChanged, sessionRouting, handleBoardHover, handleCanvasControlAction, handleDrilldown, gridMap, setSide])

  useLayoutEffect(() => {
    board.current?.setCanvasThemeProfile(boardThemeProfile)
  }, [boardThemeProfile])

  const gridThemeRef = useRef(gridTheme)
  gridThemeRef.current = gridTheme
  const show220Ref = useRef(show220Lines)
  show220Ref.current = show220Lines
  const full220Ref = useRef(full220Flow)
  full220Ref.current = full220Flow
  const showLabelsRef = useRef(showLabels)
  showLabelsRef.current = showLabels
  const selectionRef = useRef(selection)
  selectionRef.current = selection

  const activeFocusInfo = useMemo(() => {
    if (!gridMap || !gridMeta) return { ids: null as ReadonlySet<string> | null, label: '', count: 0 }
    if (batchFocus) {
      return { ids: batchFocus.ids, label: batchFocus.label, count: batchFocus.ids.size }
    }
    if (selection.entityId) {
      const hop = gridMeta.oneHopByEntityId.get(selection.entityId) ?? new Set([selection.entityId])
      const entity = project.entities.find(e => e.id === selection.entityId)
      return {
        ids: hop,
        label: entity ? `${entity.name} · 一度拓扑` : '一度拓扑聚焦',
        count: hop.size
      }
    }
    return { ids: null, label: '', count: 0 }
  }, [gridMap, gridMeta, batchFocus, selection.entityId, project.entities])
  const activeFocusIdsRef = useRef(activeFocusInfo.ids)
  activeFocusIdsRef.current = activeFocusInfo.ids

  useEffect(() => {
    if (!gridMap || !gridMeta || !activeGridLabelEntries || !board.current) return
    const currentBoard = board.current
    currentBoard.configureGridMap({
      labelEntries: activeGridLabelEntries,
      sub220EdgeIds: gridMeta.sub220EdgeIds,
      vfx25d: grid25DBundle?.vfx25d
    })
    currentBoard.setGridTheme(gridThemeRef.current)
    if (!show220Ref.current) currentBoard.setLayerVisible('layer-220kv-lines', false)
    if (full220Ref.current) currentBoard.setFull220Flow(true)
    if (!showLabelsRef.current) currentBoard.setLayerVisible('station-labels', false)
    if (activeFocusIdsRef.current) currentBoard.setFocusEntities(activeFocusIdsRef.current)
    if (selectionRef.current.entityId) {
      currentBoard.syncSelectedEntity(selectionRef.current.entityId, selectionRef.current.pointId)
    }
  }, [gridMap, gridMeta, activeDrawing, activeGridLabelEntries, grid25DBundle])

  useEffect(() => {
    if (!gridMap) return
    board.current?.setFocusEntities(activeFocusInfo.ids)
  }, [gridMap, activeFocusInfo.ids])

  useEffect(() => { board.current?.update(live, motion, rate) }, [activeDrawing, live, motion, rate])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const lower = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (lower === 'k' || lower === 'f')) {
        if (occupiedKey(event) && !searchOpen) return
        event.preventDefault()
        setSearchOpen(true)
        return
      }
      if (multiPage && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === 'ArrowLeft') {
        if (occupiedKey(event) || searchOpen) return
        if (navStack.length > 1) {
          event.preventDefault()
          handleNavigateBack()
        }
        return
      }
      if (event.key === 'Escape') {
        if (pageMenuOpen) {
          event.preventDefault()
          event.stopPropagation()
          setPageMenuOpen(false)
          return
        }
        if (searchOpen) {
          event.preventDefault()
          event.stopPropagation()
          setSearchOpen(false)
          return
        }
        if (occupiedKey(event)) return
        if (gridMap && (batchFocus || selection.entityId)) {
          event.preventDefault()
          clear()
          return
        }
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
  }, [onExit, runtime, searchOpen, pageMenuOpen, multiPage, navStack.length, handleNavigateBack, gridMap, batchFocus, selection.entityId, clear])

  const mapBackground = gridMap
    ? gridDimension === '25d'
      ? gridTheme === 'light' ? '#CFDCEB' : '#0E1716'
      : gridTheme === 'light' ? '#EDF2F7' : '#0E1716'
    : is25DPreview
      ? '#0E1716'
      : boardThemeProfile.canvasBg
  const isDarkMap = useMemo(() => {
    const hex = (mapBackground || '').trim().replace(/^#/, '')
    const full = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex
    if (!/^[0-9a-fA-F]{6}$/.test(full)) return false
    const r = parseInt(full.slice(0, 2), 16)
    const g = parseInt(full.slice(2, 4), 16)
    const b = parseInt(full.slice(4, 6), 16)
    return (0.299 * r + 0.587 * g + 0.114 * b) < 110
  }, [mapBackground])
  const isLightFramedDarkStage = theme === 'light' && is25DPreview && isDarkMap

  const genericHoverSummary = useMemo(() => {
    if (gridMap || !hoverInfo) return undefined
    const entity = hoverInfo.entityId ? project.entities.find(e => e.id === hoverInfo.entityId) : undefined
    const entityPoints = hoverInfo.entityId ? project.points.filter(p => p.entityId === hoverInfo.entityId) : []
    const primaryPoint = hoverInfo.pointId
      ? project.points.find(p => p.id === hoverInfo.pointId)
      : entityPoints[0]
    const secondaryPoint = entityPoints.find(p => p.id !== primaryPoint?.id)
    const read = (pt?: typeof primaryPoint) => {
      if (!pt) return undefined
      const val = readingLabel(pt, live.samples[pt.id])
      return val ? { name: pt.name, val } : undefined
    }
    const r1 = read(primaryPoint)
    const r2 = read(secondaryPoint)
    const targetPage = hoverInfo.pageLink ? pageById.get(hoverInfo.pageLink.targetPageId) : undefined
    const focusEntity = hoverInfo.pageLink?.focusEntityId
      ? project.entities.find(e => e.id === hoverInfo.pageLink?.focusEntityId)
      : undefined
    return {
      title: entity?.name || hoverInfo.objectName,
      badge: entity?.code || entity?.kind || (targetPage ? '页面下钻' : hoverInfo.kind),
      sub: [entity?.location, entity?.voltage && entity.voltage !== '—' ? entity.voltage : ''].filter(Boolean).join(' · '),
      readings: [r1, r2].filter((x): x is { name: string; val: string } => Boolean(x)),
      drilldownTarget: targetPage?.name,
      drilldownFocus: focusEntity ? `${focusEntity.name} (${focusEntity.code})` : undefined,
    }
  }, [gridMap, hoverInfo, project.entities, project.points, live.samples, pageById])

  const selectedDrilldown = useMemo(() => {
    if (!multiPage || !selection.pageLink) return undefined
    const targetPage = pageById.get(selection.pageLink.targetPageId)
    if (!targetPage || targetPage.id === currentPageId) return undefined
    const link = selection.pageLink
    return {
      targetPageName: targetPage.name,
      onEnter: () => handleDrilldown(link),
    }
  }, [multiPage, selection.pageLink, pageById, currentPageId, handleDrilldown])

  const panel = { project, live, runtime, locate, labels }
  return <div className="dx-run" role="dialog" aria-modal="true" aria-label="运行预览">
    <header className="dx-run-header">
      <div className="dx-run-header-left">
        <span className="dx-run-seal" aria-hidden="true">
          <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
        </span>
        <button type="button" className="dx-run-back" autoFocus aria-label={exitLabel} title={exitLabel} onClick={onExit}>
          <ArrowLeftOutlined /><span>{exitLabel}</span>
        </button>
        <span className="dx-run-sep" aria-hidden="true" />
        <div className="dx-run-title" title={project.name}>{project.name}</div>
      </div>

      <div className="dx-run-mode-bar" aria-hidden="true">
        <span className="dx-run-mode-step" onClick={onExit}>
          {exitLabel === '返回选图' ? '选图台' : '编辑'}
        </span>
        <span className="dx-run-readonly">监控 · 只读</span>
      </div>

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
        <button type="button" onClick={() => show('sources')} className="dx-run-mode">
          <i className={online > 0 ? 'active' : ''} />{simCount && project.sources.length === simCount ? '本地模拟' : `在线源 ${online}/${project.sources.length}`}
        </button>
        <button type="button" onClick={() => show('alarms')} className={alarms.length ? 'has-alarms' : ''}>
          <BellOutlined />{alarms.length} 告警
        </button>
        <RecordExport project={project} runtime={runtime} />
        <button
          type="button"
          className="dx-run-theme-toggle"
          aria-label={theme === 'light' ? '切换暗色主题' : '切换亮色主题'}
          title={theme === 'light' ? '切换至深黛玄墨夜间主题' : '切换至宣纸青绿白日主题'}
          onClick={() => toggleWorkbenchTheme()}
        >
          {theme === 'light' ? (
            <svg className="dx-run-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          ) : (
            <svg className="dx-run-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
          )}
          <span className="dx-run-theme-label">{theme === 'light' ? '宣纸' : '玄墨'}</span>
        </button>
        <a
          className="dx-run-github"
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="前往 GitHub 仓库点 Star"
          title="前往 GitHub 查看源码并点 Star"
        >
          <GithubOutlined aria-hidden />
          <StarFilled className="dx-star-icon" aria-hidden />
          <span>Star</span>
        </a>
        <Clock />
      </div>
    </header>
    <main className="dx-run-main">
      <div
        className={`dx-run-map${gridMap && gridDimension === '25d' ? ' is-grid-25d' : ''}${gridMap && gridTheme === 'dark' ? ' is-grid-dark' : ''}${isLightFramedDarkStage ? ' is-light-framed-dark' : ''}`}
        style={{ backgroundColor: isLightFramedDarkStage ? undefined : mapBackground }}
      >
        {study && <StudyBar runtime={runtime} points={project.points} live={live}
          dimension={cjDimension}
          onDimensionChange={next => {
            setCjDimension(next)
            if (next === '25d') runtime.prewarmHistory(28, 1000)
          }}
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
        {heatStation && (
          <HeatStudyBar
            scenario={heatScenario}
            dimension={heatDimension}
            hasOverrides={Object.keys(live.overrides).length > 0}
            onScenarioChange={handleHeatScenarioChange}
            onDimensionChange={handleHeatDimensionChange}
            onResetOverrides={() => runtime.setSimulation(heatStationSampler(heatScenario), true)}
          />
        )}
        {gridMap && gridMeta && (
          <GridStudyBar
            meta={gridMeta}
            regime={gridRegime}
            preset={gridPreset}
            dimension={gridDimension}
            theme={gridTheme}
            show220Lines={show220Lines}
            full220Flow={full220Flow}
            showLabels={showLabels}
            live={live}
            runtime={runtime}
            onRegimeChange={handleRegimeChange}
            onPresetChange={handlePresetChange}
            onDimensionChange={handleGridDimensionChange}
            onToggle220Lines={() => {
              const next = !show220Lines
              setShow220Lines(next)
              board.current?.setLayerVisible('layer-220kv-lines', next)
            }}
            onToggleFull220Flow={() => {
              const next = !full220Flow
              setFull220Flow(next)
              board.current?.setFull220Flow(next)
            }}
            onToggleLabels={() => {
              const next = !showLabels
              setShowLabels(next)
              board.current?.setLayerVisible('station-labels', next)
            }}
            onToggleTheme={() => {
              const next = gridTheme === 'dark' ? 'light' : 'dark'
              setGridTheme(next)
              board.current?.setGridTheme(next)
            }}
            onLocateEntity={eid => locate(eid, undefined, 0, 'grid')}
          />
        )}
        <div className="dx-run-stage">
          {multiPage && currentPage && (
            <div className="dx-run-page-nav" ref={pageNavRef} data-testid="preview-page-nav">
              {navStack.length <= 1 ? (
                <button
                  type="button"
                  className="dx-run-page-switcher"
                  aria-label="切换运行页面"
                  aria-haspopup="listbox"
                  aria-expanded={pageMenuOpen}
                  title={`当前页面：${currentPage.name}（点击切换页面）`}
                  onClick={() => setPageMenuOpen(open => !open)}
                >
                  <span className="dx-run-page-current">{currentPage.name}</span>
                  <span className="dx-run-page-count">
                    ({Math.max(1, pages.findIndex(p => p.id === currentPage.id) + 1)}/{pages.length})
                  </span>
                  <DownOutlined aria-hidden />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="dx-run-page-back"
                    aria-label="返回上一页"
                    title="返回上一级画面 (Alt+←)"
                    onClick={handleNavigateBack}
                  >
                    <span aria-hidden="true">←</span>
                    <span>返回</span>
                  </button>
                  <nav className="dx-run-breadcrumbs" aria-label="画面路径面包屑">
                    {navStack.map((pid, idx) => {
                      const pageItem = pageById.get(pid)
                      const label = pageItem?.name ?? pid
                      const isLast = idx === navStack.length - 1
                      return (
                        <span key={`${pid}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', minWidth: 0 }}>
                          {idx > 0 && <span className="dx-run-crumb-sep" aria-hidden="true">/</span>}
                          {isLast ? (
                            <span className="dx-run-crumb is-current" aria-current="page" title={label}>
                              {label}
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="dx-run-crumb"
                              title={`返回至：${label}`}
                              onClick={() => handleNavigateToCrumb(idx)}
                            >
                              <span>{label}</span>
                            </button>
                          )}
                        </span>
                      )
                    })}
                  </nav>
                  <button
                    type="button"
                    className="dx-run-page-menu-btn"
                    aria-label="切换运行页面"
                    aria-haspopup="listbox"
                    aria-expanded={pageMenuOpen}
                    title="直接切换页面（清空返回路径）"
                    onClick={() => setPageMenuOpen(open => !open)}
                  >
                    <DownOutlined aria-hidden />
                  </button>
                </>
              )}
              {pageMenuOpen && (
                <div className="dx-run-page-popover" role="listbox" aria-label="运行页面列表">
                  {pages.map((p, idx) => {
                    const active = p.id === currentPage.id
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`dx-run-page-option${active ? ' is-active' : ''}`}
                        title={p.name}
                        onClick={() => handleDirectPageSelect(p.id)}
                      >
                        <span className="dx-run-page-option-idx">{String(idx + 1).padStart(2, '0')}</span>
                        <span className="dx-run-page-option-name">{p.name}</span>
                        {idx === 0 && <span className="dx-run-page-option-home">首页</span>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}
          {gridMap && (
            <GridOverlay
              project={project}
              meta={gridMeta}
              regime={gridRegime}
              live={live}
              entries={searchEntries}
              hoverInfo={hoverInfo}
              coLocated={coLocated}
              focusLabel={activeFocusInfo.label}
              focusCount={activeFocusInfo.count}
              onSelectEntry={locateFromSearch}
              onBatchHighlight={handleBatchHighlight}
              onClearFocus={clear}
              onSelectCoLocated={idx => {
                if (coLocated) board.current?.selectCandidateAt(idx, coLocated.entities)
              }}
            />
          )}
          <div className="dx-run-canvas" ref={canvas} aria-label="只读单线图" />
          {gridMap && gridDimension === '25d' && (
            <div className="dx-grid-25d-legend" aria-hidden="true">
              <span className="dx-25d-chip is-flyline"><i />高空光弧飞线 (特高压/直流/跨江)</span>
              <span className="dx-25d-chip is-gas"><i />29座燃机动态功率光柱</span>
              <span className="dx-25d-chip is-conv"><i />换流站全息信标</span>
              <span className="dx-25d-chip is-wind"><i />海上风电旋转集群</span>
            </div>
          )}
        </div>
        {!gridMap && hoverInfo && genericHoverSummary && (() => {
          const { left, top } = computeTooltipPos(hoverInfo)
          return (
            <div
              ref={genericTooltipRef}
              className={`dx-grid-tooltip${isDarkMap ? ' is-dark' : ''}`}
              aria-hidden="true"
              style={{ left, top }}
            >
              <div className="dx-grid-tooltip-head">
                <strong>{genericHoverSummary.title}</strong>
                <span>{genericHoverSummary.badge}</span>
              </div>
              {genericHoverSummary.sub && (
                <div className="dx-grid-tooltip-meta">
                  <span>{genericHoverSummary.sub}</span>
                </div>
              )}
              {genericHoverSummary.readings.map(item => (
                <div key={item.name} className="dx-grid-tooltip-meta">
                  <span>{item.name}</span>
                  <b>{item.val}</b>
                </div>
              ))}
              {genericHoverSummary.drilldownTarget && (
                <div className="dx-grid-tooltip-drilldown">
                  <span>点击进入：{genericHoverSummary.drilldownTarget}</span>
                  {genericHoverSummary.drilldownFocus && (
                    <small>自动聚焦：{genericHoverSummary.drilldownFocus}</small>
                  )}
                </div>
              )}
            </div>
          )
        })()}
        {!activeDrawing.children.length && <div className="dx-empty-map">图纸为空，请返回编辑添加图元。</div>}
        <div className="dx-map-tools">
          {!gridMap && location && targetLabel && <nav className="dx-map-location" aria-label="关联图形">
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
            <button title="适合窗口" aria-label="适合窗口" onClick={() => {
              setBatchFocus(null)
              setGridPreset('all')
              board.current?.fit(gridMap && motion)
            }}><ExpandOutlined /></button>
            <button
              type="button"
              className={`dx-bounds-btn${boundsLimited ? ' is-active' : ''}`}
              aria-pressed={boundsLimited}
              aria-label="视野范围限制"
              title={boundsLimited ? '视野限位已开启（限制最大/最小缩放并防止拖出视口，点击可切换自由漫游）' : '自由漫游已开启（点击恢复缩放与平移边界限制）'}
              onClick={handleToggleBoundsLimit}
            >
              {boundsLimited ? <LockOutlined /> : <UnlockOutlined />}
              <span className="dx-bounds-label">限位</span>
            </button>
            <select aria-label="动效播放速度" title="仅调整动效播放速度，采样频率不变" value={rate}
              onChange={e => setRate(Number(e.target.value))}>
              {[0.25, 0.5, 1].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
            </select>
            <button title={motion ? '暂停动效' : '开启动效'} aria-label={motion ? '暂停动效' : '开启动效'} onClick={() => setMotion(!motion)}>
              {motion ? <PauseOutlined /> : <CaretRightOutlined />}{motion ? '暂停动效' : '开启动效'}
            </button>
          </nav>
        </div>
        <button
          className="dx-rail-toggle"
          aria-label={side ? '收起监视面板' : '展开监视面板'}
          title={side ? '收起监视面板' : '展开监视面板'}
          onClick={() => setSide(!side)}
        >
          {side ? <RightOutlined aria-hidden /> : <LeftOutlined aria-hidden />}
        </button>
      </div>
      {side && <aside className="dx-live">
        <nav>{(Object.keys(tabs) as Tab[]).map(id => <button key={id}
          aria-pressed={id === tab} onClick={() => show(id)}>
          {tabs[id]}{id === 'alarms' && alarms.length > 0 && <em>{alarms.length}</em>}
        </button>)}
          <button className="dx-close-panel" aria-label="关闭面板" title="关闭面板" onClick={() => setSide(false)}><RightOutlined aria-hidden /></button>
        </nav>
        {tab === 'values' && (
          <Telemetry
            {...panel}
            key={key}
            selected={selection.entityId}
            clear={clear}
            focusPoint={selection.pointId}
            relatedPoints={selection.relatedPoints}
            gridMeta={gridMap ? gridMeta : undefined}
            gridRegime={gridMap ? gridRegime : undefined}
            onGridRegimeChange={gridMap ? handleRegimeChange : undefined}
            onGridFlyTo={gridMap ? eid => locate(eid, undefined, 0, 'grid') : undefined}
            drilldown={selectedDrilldown}
          />
        )}
        {tab === 'alarms' && <Alarms {...panel} />}
        {tab === 'sources' && <Sources {...panel} />}
      </aside>}
    </main>
    <footer className="dx-run-footer">
      <span><i className={good === project.points.length && good ? 'active' : ''}/> 质量正常测点 {good} / {project.points.length}</span>
      <span>{Object.keys(live.overrides).length} 项手动模拟</span>
      <span><BorderOutlined /> {objectCount} 个图形</span>
      <span>{gridMap ? '单击任意燃机、厂站或线路聚焦一度拓扑，点空白或按 Esc 恢复全景' : '单击设备查看实时数据，拖动画布平移'}</span>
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
