import {
  createGridNodeMapSampler,
  getRegisteredGridNodeMapPlugin,
  isGridNodeMap,
  loadGridNodeMapPlugin,
  type Grid25DBundle,
  type GridNodeMapMeta,
  type GridPresetKey,
  type TideRegimeKey
} from '#core/plugins/gridNodeMapPlugin'
import type { PartialRoutingConfig } from '#core/topology/parallelLanes'
import { occupiedKey } from '@/shared/focus'
import {
  getCanvasFollowTheme,
  getWorkbenchTheme,
  resolveCanvasThemeProfile,
  subscribeCanvasFollowTheme,
  subscribeWorkbenchTheme,
  toggleWorkbenchTheme
} from '@/shared/themeStore'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowLeftOutlined, BellOutlined, BorderOutlined, CaretRightOutlined, CloseOutlined, DeploymentUnitOutlined, DownOutlined, DownloadOutlined, EllipsisOutlined, ExclamationCircleFilled, ExpandOutlined, FileDoneOutlined, FullscreenExitOutlined, FullscreenOutlined, GithubOutlined, HistoryOutlined, LockOutlined,
  MinusOutlined, PauseOutlined, PlusOutlined, ReloadOutlined, RightOutlined, LeftOutlined, SafetyCertificateOutlined, SearchOutlined, SlidersOutlined, StarFilled, UnlockOutlined, WarningFilled
} from '@ant-design/icons'
import { App as AntApp, Button, ConfigProvider, Dropdown, Modal, Select, Switch, type MenuProps } from 'antd'
import { usePanel } from '@/usePanel'
import { GITHUB_REPO_URL, type Drawing, type PageLink, type RuntimeSnapshot } from '../model'
import { getActiveDrawingPage, getAllDrawingPages, isMultiPageDrawing } from '../pages'
import { buildMultiPageReferenceIndex } from '../references'
import {
  buildTopologyGraph,
  evaluateEnergization,
  isTopologyTargetEnergized,
  type TopologyGraph,
  type TopologySwitchMeta
} from '#core/topology/topologyEnergize'
import { evaluateSwitchInterlock, type SwitchInterlockResult } from '#core/interlock/interlockEngine'
import {
  advanceSwitchingTicket,
  createSwitchingTicketState,
  getApplicableSwitchingTickets,
  resetSwitchingTicketState,
  resolveTicketSwitchMeta,
  type SwitchingTicket,
  type SwitchingTicketState
} from '#core/interlock/switchingTicket'
import { visitObjects } from '../validation'
import { MonitorRuntime, type OverrideSpec } from '../runtime'
import {
  createRecordedScript,
  type PlaybackEvaluatedState,
  type PlaybackScript,
  type RecordedSwitchStep
} from '../playback'
import { isChengjiang, sampler } from '../chengjiang/plant'
import { chengjiang25DDrawing } from '../chengjiang/iso25d'
import StudyBar from '../chengjiang/StudyBar'
import { heatStationSampler, isHeatStation, type HeatScenarioKey } from '../heatStation/plant'
import HeatStudyBar, { type HeatViewDimension } from '../heatStation/HeatStudyBar'
import { alarmState, sourceLabels } from '../rules'
import {
  MonitorBoard,
  type CoLocatedState,
  type HoverPreviewInfo,
  type MapLocation,
  type TopologySwitchClickPayload
} from './board'
import { getPreviewBoundsLimit, setPreviewBoundsLimit } from './preferences'
import type { PreviewSelection } from './targets'
import GridStudyBar from './GridStudyBar'
import GridOverlay from './GridOverlay'
import Telemetry from './Telemetry'
import { readingLabel } from './readout'
import { Alarms, Sources, type InterlockLogEntry } from './Events'
import RecordExportModal, { captureRuntimeRecord } from './RecordExport'
import type { Recording } from '../recordCsv'
import TagSearchDialog from '../TagSearchDialog'
import { buildDeviceTagIndex, buildDrawingDeviceTagIndex, type DeviceTagEntry } from '../tagSearch'
import './preview.scss'
import './gridPreview.scss'
import PlaybackBar from './PlaybackBar'
import SwitchingTicketPanel from './SwitchingTicketPanel'

const MAX_DRILLDOWN_DEPTH = 10
const DRILLDOWN_CAP_MESSAGE = '已达最大下钻深度（10 层），请返回上级画面或通过页面下拉直切'
const INTERLOCK_BANNER_DURATION_MS = 6000
const INTERLOCK_LOG_LIMIT = 50

function resolveApplicableOrFallbackTickets(
  graph: TopologyGraph | null,
  pageTitle: string
): SwitchingTicket[] {
  if (!graph) return []
  const matched = getApplicableSwitchingTickets(graph)
  if (matched.length > 0) return matched
  const sw =
    graph._csr.switchList.find(item => item.switchKind !== 'nonElectrical') ??
    graph._csr.switchList[0]
  if (!sw) return []
  const initClosed = sw.defaultClosed
  return [
    {
      id: `auto-ticket-${sw.uuid}`,
      name: `${pageTitle || '当前画面'} · 开关倒闸巡检票`,
      scenario: 'custom',
      description: `针对开关「${sw.name}」执行一次规范分合演练。`,
      initialSwitchStates: { [sw.uuid]: initClosed },
      steps: [
        {
          id: 'auto-step-1',
          index: 1,
          title: `${initClosed ? '断开' : '合上'} ${sw.name}`,
          targetSwitchId: sw.uuid,
          targetSwitchLabel: sw.name,
          expectedClosed: !initClosed
        },
        {
          id: 'auto-step-2',
          index: 2,
          title: `${initClosed ? '恢复合上' : '恢复断开'} ${sw.name}`,
          targetSwitchId: sw.uuid,
          targetSwitchLabel: sw.name,
          expectedClosed: initClosed
        }
      ]
    }
  ]
}

function resolveEffectiveSwitchClosed(
  sw: TopologySwitchMeta,
  samples: RuntimeSnapshot['samples'],
  localOverrides: Record<string, boolean>
): boolean {
  if (sw.closedPointId) {
    const sample = samples[sw.closedPointId]
    if (sample?.quality === 'good' && typeof sample.value === 'boolean') {
      return sample.value
    }
  }
  if (Object.hasOwn(localOverrides, sw.uuid)) {
    return localOverrides[sw.uuid]
  }
  return sw.defaultClosed
}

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
  return (
    <time className="dx-run-footer-clock" data-testid="status-bar-clock">
      {new Date(now).toLocaleTimeString('zh-CN', { hour12: false })}
    </time>
  )
}

type Tab = 'values' | 'alarms' | 'sources'

type PreviewProps = { drawing: Drawing, onExit?: () => void, exitLabel?: string, routing?: PartialRoutingConfig }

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
    isGridNodeMap(project) ? getRegisteredGridNodeMapPlugin()?.getCachedMeta() : undefined
  )
  const [grid25DBuilder, setGrid25DBuilder] = useState<
    ((dataset: GridNodeMapMeta['dataset'], proj: Drawing['project']) => Grid25DBundle) | null
  >(null)
  const [gridRegime, setGridRegime] = useState<TideRegimeKey>('sp')
  const gridRegimeRef = useRef<TideRegimeKey>(gridRegime)
  gridRegimeRef.current = gridRegime
  const [gridPreset, setGridPreset] = useState<GridPresetKey>('all')
  const [gridDimension, setGridDimension] = useState<'2d' | '25d'>('2d')
  const [gridTheme, setGridTheme] = useState<'dark' | 'light'>('light')
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const gridDimensionIntentRef = useRef<{ dim: '2d' | '25d'; seq: number }>({
    dim: '2d',
    seq: 0
  })
  const pending25DLoadRef = useRef<Promise<
    ((dataset: GridNodeMapMeta['dataset'], proj: Drawing['project']) => Grid25DBundle) | undefined
  > | null>(null)
  const [show220Lines, setShow220Lines] = useState(true)
  const [full220Flow, setFull220Flow] = useState(false)
  const [showLabels, setShowLabels] = useState(true)
  const [hoverInfo, setHoverInfo] = useState<HoverPreviewInfo>()
  const [coLocated, setCoLocated] = useState<CoLocatedState>()
  const [batchFocus, setBatchFocus] = useState<{ ids: ReadonlySet<string>; label: string } | null>(null)

  // 拓扑带电推导与手操倒闸仿真瞬态内存状态（默认严格关闭，退出即销毁，0 篡改原工程）
  const [topologySimEnabled, setTopologySimEnabled] = useState(false)
  const topologySimEnabledRef = useRef(false)
  topologySimEnabledRef.current = topologySimEnabled
  const [fivePreventionEnabled, setFivePreventionEnabled] = useState(true)
  const fivePreventionEnabledRef = useRef(true)
  fivePreventionEnabledRef.current = fivePreventionEnabled
  const [switchOverrides, setSwitchOverrides] = useState<Record<string, boolean>>({})
  const switchOverridesRef = useRef(switchOverrides)
  switchOverridesRef.current = switchOverrides
  const syncedSwitchPointIdsRef = useRef<Set<string>>(new Set())
  const [interlockBanner, setInterlockBanner] = useState<{
    ruleName: string
    message: string
    suggestion: string
    switchUuid: string
    switchName: string
  } | null>(null)
  const interlockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [loopConfirmBanner, setLoopConfirmBanner] = useState<{
    switchUuid: string
    switchName: string
    nextClosed: boolean
    ruleName: string
    message: string
    suggestion: string
    fromTicket: boolean
  } | null>(null)
  const [interlockLogs, setInterlockLogs] = useState<InterlockLogEntry[]>([])
  const interlockLogSeqRef = useRef(0)

  // 倒闸操作票演练瞬态状态（默认完全收起，与回放条严格互斥，退出/关闭 100% 还原进入前快照）
  const [ticketOpen, setTicketOpen] = useState(false)
  const ticketOpenRef = useRef(false)
  ticketOpenRef.current = ticketOpen
  const [ticketState, setTicketState] = useState<SwitchingTicketState | null>(null)
  const ticketStateRef = useRef<SwitchingTicketState | null>(null)
  ticketStateRef.current = ticketState
  const [ticketDesktopCollapsed, setTicketDesktopCollapsed] = useState(false)
  const [ticketMobileExpanded, setTicketMobileExpanded] = useState(false)
  const ticketEntrySnapshotRef = useRef<{
    prevTopologyEnabled: boolean
    prevFivePreventionEnabled: boolean
    prevSwitchOverrides: Record<string, boolean>
    prevSyncedSwitchPointIds: Set<string>
    prevRuntimeOverrides: Record<string, OverrideSpec>
  } | null>(null)
  const [switchPopover, setSwitchPopover] = useState<{
    uuid: string
    name: string
    anchorLeft: number
    anchorTop: number
    anchorRight: number
    anchorBottom: number
    pageLink: PageLink
  } | null>(null)
  const switchPopoverRef = useRef<HTMLDivElement>(null)

  // 历史故障时间轴回放与手操开关录制瞬态（默认完全收起，关闭/卸载 100% 还原进入前现场快照）
  const [playbackOpen, setPlaybackOpen] = useState(false)
  const playbackOpenRef = useRef(false)
  playbackOpenRef.current = playbackOpen
  const [playbackSec, setPlaybackSec] = useState(0)
  const [playbackRecording, setPlaybackRecording] = useState(false)
  const playbackRecordingRef = useRef(false)
  playbackRecordingRef.current = playbackRecording
  const [recordedScriptsByPage, setRecordedScriptsByPage] = useState<Record<string, PlaybackScript[]>>({})
  const [latestRecordedId, setLatestRecordedId] = useState<string | undefined>()
  const recordedSeqRef = useRef(0)
  const recordingStartMsRef = useRef(0)
  const recordingInitialSwitchesRef = useRef<Record<string, boolean>>({})
  const recordedStepsRef = useRef<RecordedSwitchStep[]>([])
  const playbackEntrySnapshotRef = useRef<{
    prevTopologyEnabled: boolean
    prevSwitchOverrides: Record<string, boolean>
    prevSyncedSwitchPointIds: Set<string>
    prevRuntimeOverrides: Record<string, OverrideSpec>
  } | null>(null)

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
  const currentRecordedScripts = useMemo(
    () => recordedScriptsByPage[currentPageId] ?? [],
    [recordedScriptsByPage, currentPageId]
  )
  const multiPageRefs = useMemo(
    () => (multiPage ? buildMultiPageReferenceIndex(project, pages) : null),
    [multiPage, project, pages]
  )

  // 预览会话启动时固化路由配置快照，防止父组件跨断点重渲染导致 MonitorBoard/runtime 意外重建与停机
  const [sessionRouting] = useState(() => routing)
  const [runtime] = useState(() => {
    const cachedGridMeta = getRegisteredGridNodeMapPlugin()?.getCachedMeta()
    const initialSampler = study
      ? sampler('split')
      : heatStation
        ? heatStationSampler('normal')
        : isGridNodeMap(project) && cachedGridMeta
          ? createGridNodeMapSampler('sp', cachedGridMeta)
          : undefined
    return new MonitorRuntime(project, {}, initialSampler)
  })
  const grid25DBundle = useMemo(
    () =>
      gridMap && gridDimension === '25d' && gridMeta && grid25DBuilder
        ? grid25DBuilder(gridMeta.dataset, project)
        : undefined,
    [gridMap, gridDimension, gridMeta, grid25DBuilder, project]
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
  const zoomOutputRef = useRef<HTMLOutputElement>(null)
  const zoomSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (zoomSyncTimerRef.current !== null) {
      clearTimeout(zoomSyncTimerRef.current)
      zoomSyncTimerRef.current = null
    }
    if (interlockTimerRef.current !== null) {
      clearTimeout(interlockTimerRef.current)
      interlockTimerRef.current = null
    }
  }, [])

  const is25DPreview =
    (gridMap && gridDimension === '25d') ||
    (study && cjDimension === '25d') ||
    (heatStation && heatDimension === '25d')
  // 仅 2D 电气一次图开放电气拓扑带电仿真；地理节点地图与 2.5D 轴测立体沙盘自动隐藏按钮并暂挂拓扑建图
  const topologySimSupported = !gridMap && !is25DPreview
  const topologySimActive = topologySimSupported && topologySimEnabled

  // 预建当前页拓扑图（仅在 2D 一次图开启仿真或切页时建图 1 次，2.5D/节点地图与 rAF 循环内 0 调用）
  const topologyGraph = useMemo(
    () => (topologySimActive ? buildTopologyGraph(activeDrawing.children, project) : null),
    [topologySimActive, activeDrawing.children, project]
  )
  const topologyGraphRef = useRef(topologyGraph)
  topologyGraphRef.current = topologyGraph

  // 仅提取当前页开关分合位签名，模拟量正弦采样刷新时签名不变、0 重复 BFS
  const topologySwitchSig = useMemo(() => {
    if (!topologyGraph) return ''
    const list = topologyGraph._csr.switchList
    let sig = ''
    for (let i = 0; i < list.length; i++) {
      sig += resolveEffectiveSwitchClosed(list[i], live.samples, switchOverrides) ? '1' : '0'
    }
    return sig
  }, [topologyGraph, live.samples, switchOverrides])

  const topologyResult = useMemo(() => {
    if (!topologyGraph) return null
    void topologySwitchSig
    const currentSamples = runtime.getSnapshot().samples
    const currentLocal = switchOverridesRef.current
    return evaluateEnergization(topologyGraph, sw =>
      resolveEffectiveSwitchClosed(sw, currentSamples, currentLocal)
    )
  }, [topologyGraph, topologySwitchSig, runtime])
  const topologyResultRef = useRef(topologyResult)
  topologyResultRef.current = topologyResult

  useEffect(() => {
    if (!topologySimActive || !topologyGraph || !topologyResult) {
      runtime.setTopologyEvaluator(undefined)
      return
    }
    runtime.setTopologyEvaluator(id =>
      isTopologyTargetEnergized(topologyGraph, topologyResult, id)
    )
  }, [topologySimActive, topologyGraph, topologyResult, runtime])

  const hasManualSwitchOps = useMemo(() => {
    if (!topologySimActive || !topologyGraph) return false
    if (Object.keys(switchOverrides).length > 0) return true
    for (const sw of topologyGraph.switches.values()) {
      if (sw.closedPointId && Object.hasOwn(live.overrides, sw.closedPointId)) {
        return true
      }
    }
    return false
  }, [topologySimActive, topologyGraph, switchOverrides, live.overrides])

  const clearSyncedSwitchPointOverrides = useCallback(
    (includeAllGraphSwitchOverrides: boolean) => {
      const toClear = new Set<string>(syncedSwitchPointIdsRef.current)
      if (includeAllGraphSwitchOverrides && topologyGraphRef.current) {
        const snapOverrides = runtime.getSnapshot().overrides
        for (const sw of topologyGraphRef.current.switches.values()) {
          if (sw.closedPointId && Object.hasOwn(snapOverrides, sw.closedPointId)) {
            toClear.add(sw.closedPointId)
          }
        }
      }
      syncedSwitchPointIdsRef.current.clear()
      for (const ptId of toClear) {
        runtime.clearOverride(ptId)
      }
    },
    [runtime]
  )

  const clearInterlockBanners = useCallback(() => {
    if (interlockTimerRef.current !== null) {
      clearTimeout(interlockTimerRef.current)
      interlockTimerRef.current = null
    }
    setInterlockBanner(null)
    setLoopConfirmBanner(null)
  }, [])

  const showInterlockBlockBanner = useCallback(
    (result: SwitchInterlockResult, sw: TopologySwitchMeta) => {
      if (interlockTimerRef.current !== null) {
        clearTimeout(interlockTimerRef.current)
      }
      setLoopConfirmBanner(null)
      setInterlockBanner({
        ruleName: result.ruleName ?? '电气五防闭锁',
        message: result.message ?? `触发电气五防闭锁，禁止操作「${sw.name}」！`,
        suggestion: result.suggestion ?? '请先核对关联断路器与接地刀闸状态后再操作。',
        switchUuid: sw.uuid,
        switchName: sw.name
      })
      interlockTimerRef.current = setTimeout(() => {
        interlockTimerRef.current = null
        setInterlockBanner(null)
      }, INTERLOCK_BANNER_DURATION_MS)
    },
    []
  )

  const appendInterlockLog = useCallback(
    (entry: Omit<InterlockLogEntry, 'id' | 'at'>) => {
      const nextEntry: InterlockLogEntry = {
        ...entry,
        id: `ilog-${++interlockLogSeqRef.current}`,
        at: Date.now()
      }
      setInterlockLogs(prev => [nextEntry, ...prev].slice(0, INTERLOCK_LOG_LIMIT))
    },
    []
  )

  const applyTicketSwitchStates = useCallback(
    (graph: TopologyGraph, nextStates: Readonly<Record<string, boolean>>) => {
      const nextLocal = { ...nextStates }
      switchOverridesRef.current = nextLocal
      setSwitchOverrides(nextLocal)
      const batchPointOverrides: Record<string, OverrideSpec | undefined> = {}
      let hasPointUpdates = false
      for (const sw of graph._csr.switchList) {
        if (sw.closedPointId && Object.hasOwn(nextStates, sw.uuid)) {
          syncedSwitchPointIdsRef.current.add(sw.closedPointId)
          batchPointOverrides[sw.closedPointId] = {
            value: Boolean(nextStates[sw.uuid]),
            quality: 'good'
          }
          hasPointUpdates = true
        }
      }
      if (hasPointUpdates) {
        runtime.setBatchOverrides(batchPointOverrides, { merge: true })
      }
    },
    [runtime]
  )

  const restoreTicketEntrySnapshot = useCallback(() => {
    clearInterlockBanners()
    ticketStateRef.current = null
    setTicketState(null)
    setTicketDesktopCollapsed(false)
    setTicketMobileExpanded(false)
    const snap = ticketEntrySnapshotRef.current
    if (!snap) return
    ticketEntrySnapshotRef.current = null
    topologySimEnabledRef.current = snap.prevTopologyEnabled
    setTopologySimEnabled(snap.prevTopologyEnabled)
    fivePreventionEnabledRef.current = snap.prevFivePreventionEnabled
    setFivePreventionEnabled(snap.prevFivePreventionEnabled)
    switchOverridesRef.current = { ...snap.prevSwitchOverrides }
    setSwitchOverrides({ ...snap.prevSwitchOverrides })
    syncedSwitchPointIdsRef.current = new Set(snap.prevSyncedSwitchPointIds)
    runtime.setBatchOverrides(snap.prevRuntimeOverrides)
  }, [clearInterlockBanners, runtime])

  const handleCloseTicket = useCallback(() => {
    if (!ticketOpenRef.current) return
    ticketOpenRef.current = false
    setTicketOpen(false)
    restoreTicketEntrySnapshot()
  }, [restoreTicketEntrySnapshot])

  const handleResetTopologySwitches = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (ticketOpenRef.current && ticketStateRef.current) {
      const resetState = resetSwitchingTicketState(ticketStateRef.current)
      ticketStateRef.current = resetState
      setTicketState(resetState)
      applyTicketSwitchStates(resetState.graph, resetState.switchStates)
      return
    }
    switchOverridesRef.current = {}
    setSwitchOverrides({})
    clearSyncedSwitchPointOverrides(true)
  }, [clearInterlockBanners, applyTicketSwitchStates, clearSyncedSwitchPointOverrides])

  const handleToggleTopologySim = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (topologySimEnabledRef.current && ticketOpenRef.current) {
      ticketOpenRef.current = false
      setTicketOpen(false)
      ticketEntrySnapshotRef.current = null
      ticketStateRef.current = null
      setTicketState(null)
      setTicketDesktopCollapsed(false)
      setTicketMobileExpanded(false)
    }
    setTopologySimEnabled(prev => {
      const next = !prev
      if (next) {
        // 开启拓扑仿真时，五防闭锁默认开启
        fivePreventionEnabledRef.current = true
        setFivePreventionEnabled(true)
      } else {
        switchOverridesRef.current = {}
        setSwitchOverrides({})
        clearSyncedSwitchPointOverrides(false)
      }
      return next
    })
  }, [clearInterlockBanners, clearSyncedSwitchPointOverrides])

  const handleToggleFivePrevention = useCallback(() => {
    setFivePreventionEnabled(prev => {
      const next = !prev
      fivePreventionEnabledRef.current = next
      if (!next) {
        clearInterlockBanners()
      }
      return next
    })
  }, [clearInterlockBanners])

  const executeRawSwitchToggle = useCallback(
    (sw: TopologySwitchMeta, nextClosed: boolean) => {
      const nextLocal = { ...switchOverridesRef.current, [sw.uuid]: nextClosed }
      switchOverridesRef.current = nextLocal
      setSwitchOverrides(nextLocal)
      if (sw.closedPointId) {
        syncedSwitchPointIdsRef.current.add(sw.closedPointId)
        runtime.override(sw.closedPointId, nextClosed)
      }
      if (playbackRecordingRef.current) {
        const rawSec = Math.max(
          0.1,
          Math.round(((performance.now() - recordingStartMsRef.current) / 1000) * 10) / 10
        )
        const prevStep = recordedStepsRef.current[recordedStepsRef.current.length - 1]
        const monotonicSec = prevStep
          ? Math.max(rawSec, Math.round((prevStep.tSec + 0.2) * 10) / 10)
          : rawSec
        recordedStepsRef.current.push({
          tSec: monotonicSec,
          switchId: sw.uuid,
          closed: nextClosed,
          switchName: sw.name,
          pointId: sw.closedPointId
        })
      }
    },
    [runtime]
  )

  const toggleTopologySwitch = useCallback(
    (uuid: string) => {
      const graph = topologyGraphRef.current
      const sw = graph?.switches.get(uuid)
      if (!graph || !sw) return

      // 1) 操作票演练激活且尚未全部通关时，由操作票状态机统一仲裁五防与步序
      if (
        ticketOpenRef.current &&
        ticketStateRef.current &&
        !ticketStateRef.current.completed
      ) {
        const curTicket = ticketStateRef.current
        const currentClosed = curTicket.switchStates[uuid] ?? sw.defaultClosed
        const nextClosed = !currentClosed
        const nextTicketState = advanceSwitchingTicket(curTicket, {
          switchId: uuid,
          nextClosed,
          // 若用户在演练中显式临时关闭了五防，跳过 R4 二次确认；红牌规则在操作票模式下仍由状态机校验（除非开启自由演练）
          confirmed: !fivePreventionEnabledRef.current,
          timestampMs: Date.now()
        })
        const outcome = nextTicketState.lastOutcome

        if (outcome?.status === 'interlock_blocked') {
          if (fivePreventionEnabledRef.current) {
            ticketStateRef.current = nextTicketState
            setTicketState(nextTicketState)
            if (outcome.interlock) {
              showInterlockBlockBanner(outcome.interlock, sw)
              appendInterlockLog({
                kind: 'block',
                ruleId: outcome.interlock.ruleId,
                ruleName: outcome.interlock.ruleName ?? '电气五防闭锁',
                switchUuid: sw.uuid,
                switchName: sw.name,
                message: outcome.interlock.message ?? outcome.message,
                suggestion: outcome.interlock.suggestion
              })
            }
            return
          }
        } else if (outcome?.status === 'order_mistake') {
          clearInterlockBanners()
          ticketStateRef.current = nextTicketState
          setTicketState(nextTicketState)
          appendInterlockLog({
            kind: 'order_mistake',
            ruleName: '操作票步序不符',
            switchUuid: sw.uuid,
            switchName: sw.name,
            message: outcome.message
          })
          return
        } else if (outcome?.status === 'confirm_required') {
          if (interlockTimerRef.current !== null) {
            clearTimeout(interlockTimerRef.current)
            interlockTimerRef.current = null
          }
          setInterlockBanner(null)
          ticketStateRef.current = nextTicketState
          setTicketState(nextTicketState)
          setLoopConfirmBanner({
            switchUuid: sw.uuid,
            switchName: sw.name,
            nextClosed,
            ruleName: outcome.interlock?.ruleName ?? '双电源合环风险确认',
            message: outcome.interlock?.message ?? outcome.message,
            suggestion:
              outcome.interlock?.suggestion ??
              '请确认两侧电源电压幅值、相角差与频率一致后再确认合环。',
            fromTicket: true
          })
          return
        } else if (
          outcome?.status === 'step_passed' ||
          outcome?.status === 'ticket_completed'
        ) {
          clearInterlockBanners()
          ticketStateRef.current = nextTicketState
          setTicketState(nextTicketState)
          applyTicketSwitchStates(curTicket.graph, nextTicketState.switchStates)
          return
        }
      }

      // 2) 常规手操倒闸仿真模式：若五防闭锁开启，先执行五防校验
      const currentSamples = runtime.getSnapshot().samples
      const currentClosed = resolveEffectiveSwitchClosed(
        sw,
        currentSamples,
        switchOverridesRef.current
      )
      const nextClosed = !currentClosed

      if (fivePreventionEnabledRef.current) {
        const interlock = evaluateSwitchInterlock(graph, uuid, nextClosed, item =>
          resolveEffectiveSwitchClosed(item, currentSamples, switchOverridesRef.current)
        )
        if (interlock.verdict === 'block') {
          showInterlockBlockBanner(interlock, sw)
          appendInterlockLog({
            kind: 'block',
            ruleId: interlock.ruleId,
            ruleName: interlock.ruleName ?? '电气五防闭锁',
            switchUuid: sw.uuid,
            switchName: sw.name,
            message:
              interlock.message ?? `触发电气五防闭锁，禁止操作「${sw.name}」！`,
            suggestion: interlock.suggestion
          })
          return
        }
        if (interlock.verdict === 'confirm') {
          if (interlockTimerRef.current !== null) {
            clearTimeout(interlockTimerRef.current)
            interlockTimerRef.current = null
          }
          setInterlockBanner(null)
          setLoopConfirmBanner({
            switchUuid: sw.uuid,
            switchName: sw.name,
            nextClosed,
            ruleName: interlock.ruleName ?? '双电源合环风险确认',
            message:
              interlock.message ??
              `断路器「${sw.name}」两侧均独立带电，合闸将形成双电源合环运行。`,
            suggestion:
              interlock.suggestion ??
              '请确认两侧电源满足同期合环条件后再执行合闸。',
            fromTicket: false
          })
          return
        }
      }

      clearInterlockBanners()
      executeRawSwitchToggle(sw, nextClosed)
    },
    [
      runtime,
      showInterlockBlockBanner,
      appendInterlockLog,
      clearInterlockBanners,
      applyTicketSwitchStates,
      executeRawSwitchToggle
    ]
  )

  const handleConfirmLoopClose = useCallback(() => {
    const pending = loopConfirmBanner
    if (!pending) return
    setLoopConfirmBanner(null)

    appendInterlockLog({
      kind: 'confirm',
      ruleId: 'R4_LOOP_CLOSE',
      ruleName: pending.ruleName,
      switchUuid: pending.switchUuid,
      switchName: pending.switchName,
      message: `已核对同期条件并确认合环操作「${pending.switchName}」。`
    })

    if (
      pending.fromTicket &&
      ticketOpenRef.current &&
      ticketStateRef.current &&
      !ticketStateRef.current.completed
    ) {
      const nextTicketState = advanceSwitchingTicket(ticketStateRef.current, {
        switchId: pending.switchUuid,
        nextClosed: pending.nextClosed,
        confirmed: true,
        timestampMs: Date.now()
      })
      ticketStateRef.current = nextTicketState
      setTicketState(nextTicketState)
      applyTicketSwitchStates(nextTicketState.graph, nextTicketState.switchStates)
      return
    }

    const sw = topologyGraphRef.current?.switches.get(pending.switchUuid)
    if (sw) {
      executeRawSwitchToggle(sw, pending.nextClosed)
    }
  }, [loopConfirmBanner, appendInterlockLog, applyTicketSwitchStates, executeRawSwitchToggle])

  const handleCancelLoopClose = useCallback(() => {
    setLoopConfirmBanner(null)
    if (
      ticketOpenRef.current &&
      ticketStateRef.current?.lastOutcome?.status === 'confirm_required'
    ) {
      const cleaned: SwitchingTicketState = {
        ...ticketStateRef.current,
        lastOutcome: undefined
      }
      ticketStateRef.current = cleaned
      setTicketState(cleaned)
    }
  }, [])

  const playbackSwitchPointMap = useMemo(() => {
    if (!playbackOpen) return new Map<string, string>()
    const validPtIds = new Set(project.points.map(p => p.id))
    const map = new Map<string, string>()
    for (const p of pages) {
      const g = buildTopologyGraph(p.children, project)
      for (const sw of g.switches.values()) {
        if (sw.closedPointId && validPtIds.has(sw.closedPointId)) {
          map.set(sw.uuid, sw.closedPointId)
        }
      }
    }
    return map
  }, [playbackOpen, pages, project])

  const clearRecordingBuffers = useCallback(() => {
    playbackRecordingRef.current = false
    setPlaybackRecording(false)
    recordingStartMsRef.current = 0
    recordingInitialSwitchesRef.current = {}
    recordedStepsRef.current = []
  }, [])

  const restorePlaybackEntrySnapshot = useCallback(() => {
    clearRecordingBuffers()
    setLatestRecordedId(undefined)
    const snap = playbackEntrySnapshotRef.current
    if (!snap) return
    playbackEntrySnapshotRef.current = null
    setPlaybackSec(0)
    topologySimEnabledRef.current = snap.prevTopologyEnabled
    setTopologySimEnabled(snap.prevTopologyEnabled)
    switchOverridesRef.current = { ...snap.prevSwitchOverrides }
    setSwitchOverrides({ ...snap.prevSwitchOverrides })
    syncedSwitchPointIdsRef.current = new Set(snap.prevSyncedSwitchPointIds)
    runtime.setBatchOverrides(snap.prevRuntimeOverrides)
  }, [clearRecordingBuffers, runtime])

  const handleClosePlayback = useCallback(() => {
    if (!playbackOpenRef.current) {
      if (playbackRecordingRef.current) clearRecordingBuffers()
      return
    }
    playbackOpenRef.current = false
    setPlaybackOpen(false)
    restorePlaybackEntrySnapshot()
  }, [clearRecordingBuffers, restorePlaybackEntrySnapshot])

  const settlePlaybackBeforePageSwitch = useCallback(() => {
    clearInterlockBanners()
    if (ticketOpenRef.current) {
      handleCloseTicket()
    }
    if (playbackOpenRef.current) {
      handleClosePlayback()
    } else if (playbackRecordingRef.current) {
      clearRecordingBuffers()
    }
    setLatestRecordedId(undefined)
  }, [clearInterlockBanners, handleCloseTicket, handleClosePlayback, clearRecordingBuffers])

  const handleTogglePlayback = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (playbackOpenRef.current) {
      handleClosePlayback()
      return
    }
    // 严格互斥：打开回放时自动收起操作票并还原快照
    if (ticketOpenRef.current) {
      handleCloseTicket()
    }
    const currentRuntimeOverrides = runtime.getSnapshot().overrides
    const prevRuntimeOverrides: Record<string, OverrideSpec> = {}
    for (const [k, sampleVal] of Object.entries(currentRuntimeOverrides)) {
      prevRuntimeOverrides[k] = { value: sampleVal.value, quality: sampleVal.quality }
    }
    playbackEntrySnapshotRef.current = {
      prevTopologyEnabled: topologySimEnabledRef.current,
      prevSwitchOverrides: { ...switchOverridesRef.current },
      prevSyncedSwitchPointIds: new Set(syncedSwitchPointIdsRef.current),
      prevRuntimeOverrides
    }
    setPlaybackSec(0)
    playbackOpenRef.current = true
    setPlaybackOpen(true)
  }, [clearInterlockBanners, handleClosePlayback, handleCloseTicket, runtime])

  const applicableTickets = useMemo(
    () =>
      ticketOpen && topologyGraph
        ? resolveApplicableOrFallbackTickets(topologyGraph, currentPage?.name || project.name)
        : [],
    [ticketOpen, topologyGraph, currentPage?.name, project.name]
  )

  const handleToggleTicket = useCallback(() => {
    setSwitchPopover(null)
    clearInterlockBanners()
    if (ticketOpenRef.current) {
      handleCloseTicket()
      return
    }
    // 严格互斥：打开操作票时自动收起底部回放条并还原回放前状态
    if (playbackOpenRef.current) {
      handleClosePlayback()
    }

    const currentRuntimeOverrides = runtime.getSnapshot().overrides
    const prevRuntimeOverrides: Record<string, OverrideSpec> = {}
    for (const [k, sampleVal] of Object.entries(currentRuntimeOverrides)) {
      prevRuntimeOverrides[k] = { value: sampleVal.value, quality: sampleVal.quality }
    }
    ticketEntrySnapshotRef.current = {
      prevTopologyEnabled: topologySimEnabledRef.current,
      prevFivePreventionEnabled: fivePreventionEnabledRef.current,
      prevSwitchOverrides: { ...switchOverridesRef.current },
      prevSyncedSwitchPointIds: new Set(syncedSwitchPointIdsRef.current),
      prevRuntimeOverrides
    }

    // 自动开启「⚡ 拓扑仿真」与「五防：开」
    topologySimEnabledRef.current = true
    setTopologySimEnabled(true)
    fivePreventionEnabledRef.current = true
    setFivePreventionEnabled(true)

    const graph =
      topologyGraphRef.current ?? buildTopologyGraph(activeDrawing.children, project)
    const candidateTickets = resolveApplicableOrFallbackTickets(
      graph,
      currentPage?.name || project.name
    )
    const currentSamples = runtime.getSnapshot().samples
    if (candidateTickets.length > 0) {
      const initState = createSwitchingTicketState(candidateTickets[0], graph, sw =>
        resolveEffectiveSwitchClosed(sw, currentSamples, switchOverridesRef.current)
      )
      ticketStateRef.current = initState
      setTicketState(initState)
      applyTicketSwitchStates(graph, initState.switchStates)
    } else {
      ticketStateRef.current = null
      setTicketState(null)
    }

    setTicketDesktopCollapsed(false)
    setTicketMobileExpanded(false)
    ticketOpenRef.current = true
    setTicketOpen(true)
  }, [
    clearInterlockBanners,
    handleCloseTicket,
    handleClosePlayback,
    runtime,
    activeDrawing.children,
    project,
    currentPage?.name,
    applyTicketSwitchStates
  ])

  const handleSelectTicket = useCallback(
    (nextTicketId: string) => {
      clearInterlockBanners()
      const graph =
        topologyGraphRef.current ?? buildTopologyGraph(activeDrawing.children, project)
      const candidates = resolveApplicableOrFallbackTickets(
        graph,
        currentPage?.name || project.name
      )
      const nextTicket = candidates.find(t => t.id === nextTicketId)
      if (!nextTicket) return
      fivePreventionEnabledRef.current = true
      setFivePreventionEnabled(true)
      const baseSnap = ticketEntrySnapshotRef.current?.prevSwitchOverrides ?? {}
      const currentSamples = runtime.getSnapshot().samples
      const nextState = createSwitchingTicketState(nextTicket, graph, sw =>
        resolveEffectiveSwitchClosed(sw, currentSamples, baseSnap)
      )
      ticketStateRef.current = nextState
      setTicketState(nextState)
      applyTicketSwitchStates(graph, nextState.switchStates)
    },
    [
      clearInterlockBanners,
      activeDrawing.children,
      project,
      currentPage?.name,
      runtime,
      applyTicketSwitchStates
    ]
  )

  const handleRestartTicket = useCallback(() => {
    clearInterlockBanners()
    if (!ticketStateRef.current) return
    fivePreventionEnabledRef.current = true
    setFivePreventionEnabled(true)
    const reset = resetSwitchingTicketState(ticketStateRef.current)
    ticketStateRef.current = reset
    setTicketState(reset)
    applyTicketSwitchStates(reset.graph, reset.switchStates)
  }, [clearInterlockBanners, applyTicketSwitchStates])

  const handleLocateTicketSwitch = useCallback(
    (targetRef: string) => {
      const graph =
        ticketStateRef.current?.graph ??
        topologyGraphRef.current ??
        buildTopologyGraph(activeDrawing.children, project)
      const sw = resolveTicketSwitchMeta(graph, targetRef) ?? graph.switches.get(targetRef)
      if (!sw) {
        message.info({ key: 'dx-ticket-locate', content: `未找到开关「${targetRef}」` })
        return
      }
      const res = board.current?.focusObjectById(
        sw.uuid,
        undefined,
        sw.closedPointId,
        study ? 0.94 : 0.96,
        false
      )
      if (res && res !== 'ready') {
        message.info({ key: 'dx-ticket-locate', content: '目标开关当前不可见' })
      }
      setTicketMobileExpanded(false)
    },
    [activeDrawing.children, project, study, message]
  )

  const handleApplyPlaybackFrame = useCallback(
    (evaluated: PlaybackEvaluatedState, requiresTopologySim: boolean) => {
      if (requiresTopologySim && !topologySimEnabledRef.current) {
        topologySimEnabledRef.current = true
        setTopologySimEnabled(true)
      }
      const nextSwitches = { ...evaluated.switches }
      switchOverridesRef.current = nextSwitches
      setSwitchOverrides(nextSwitches)

      const nextPoints: Record<string, OverrideSpec> = { ...evaluated.points }
      for (const [swId, closed] of Object.entries(nextSwitches)) {
        const ptId = playbackSwitchPointMap.get(swId)
        if (ptId && !Object.hasOwn(nextPoints, ptId)) {
          nextPoints[ptId] = { value: closed, quality: 'good' }
        }
      }
      runtime.setBatchOverrides(nextPoints)
    },
    [playbackSwitchPointMap, runtime]
  )

  const handleStartPlaybackRecording = useCallback(() => {
    setSwitchPopover(null)
    if (!topologySimEnabledRef.current) {
      topologySimEnabledRef.current = true
      setTopologySimEnabled(true)
    }
    const currentGraph =
      topologyGraphRef.current ?? buildTopologyGraph(activeDrawing.children, project)
    const currentSamples = runtime.getSnapshot().samples
    const initSwitches: Record<string, boolean> = {}
    for (const sw of currentGraph.switches.values()) {
      initSwitches[sw.uuid] = resolveEffectiveSwitchClosed(
        sw,
        currentSamples,
        switchOverridesRef.current
      )
    }
    recordingInitialSwitchesRef.current = initSwitches
    recordedStepsRef.current = []
    recordingStartMsRef.current = performance.now()
    playbackRecordingRef.current = true
    setPlaybackRecording(true)
    message.info({ key: 'dx-pb-rec', content: '已开始录制，请在画布上点击开关执行分合操作', duration: 1.8 })
  }, [activeDrawing.children, project, runtime, message])

  const handleStopPlaybackRecording = useCallback(() => {
    playbackRecordingRef.current = false
    setPlaybackRecording(false)
    const seqNum = recordedSeqRef.current + 1
    const result = createRecordedScript(
      `手操录制剧本 #${seqNum}`,
      recordingInitialSwitchesRef.current,
      recordedStepsRef.current
    )
    recordedStepsRef.current = []
    if (!result.ok) {
      message.info({ key: 'dx-pb-rec', content: '未记录到开关操作', duration: 2 })
      return
    }
    recordedSeqRef.current = seqNum
    const customId = `recorded-switch-playback-${seqNum}`
    const createdScript: PlaybackScript = {
      ...result.script,
      id: customId
    }
    setRecordedScriptsByPage(prev => ({
      ...prev,
      [currentPageId]: [...(prev[currentPageId] ?? []), createdScript]
    }))
    setLatestRecordedId(customId)
    message.success({
      key: 'dx-pb-rec',
      content: `已生成录制剧本（${result.stepCount} 步开关操作）`,
      duration: 2
    })
  }, [currentPageId, message])

  useEffect(() => {
    if (!topologySimSupported) {
      clearInterlockBanners()
      if (playbackOpenRef.current) {
        handleClosePlayback()
      }
      if (ticketOpenRef.current) {
        handleCloseTicket()
      }
    }
  }, [topologySimSupported, clearInterlockBanners, handleClosePlayback, handleCloseTicket])

  useEffect(() => {
    return () => {
      clearInterlockBanners()
      clearRecordingBuffers()
      if (ticketEntrySnapshotRef.current) {
        restoreTicketEntrySnapshot()
      }
      if (playbackEntrySnapshotRef.current) {
        restorePlaybackEntrySnapshot()
      }
    }
  }, [
    clearInterlockBanners,
    clearRecordingBuffers,
    restoreTicketEntrySnapshot,
    restorePlaybackEntrySnapshot
  ])

  const handleStudyModeChange = useCallback(() => {
    clearInterlockBanners()
    if (ticketOpenRef.current) {
      ticketOpenRef.current = false
      setTicketOpen(false)
      ticketEntrySnapshotRef.current = null
      ticketStateRef.current = null
      setTicketState(null)
    }
    if (!topologySimEnabledRef.current) return
    setSwitchPopover(null)
    switchOverridesRef.current = {}
    setSwitchOverrides({})
    clearSyncedSwitchPointOverrides(false)
  }, [clearInterlockBanners, clearSyncedSwitchPointOverrides])

  const dismissSwitchPopover = useCallback(() => {
    setSwitchPopover(prev => (prev ? null : prev))
  }, [])
  const followingStudy = useRef(false)
  const [tab, setTab] = useState<Tab>('values')
  const lastTelemetrySubTabRef = useRef<'values' | 'alarms'>('values')
  const moreMenuBtnRef = useRef<HTMLButtonElement>(null)
  const [recordSnapshot, setRecordSnapshot] = useState<Recording | undefined>()
  const recordSnapshotRef = useRef<Recording | undefined>()
  recordSnapshotRef.current = recordSnapshot
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false)
  const displaySettingsOpenRef = useRef(false)
  displaySettingsOpenRef.current = displaySettingsOpen
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  )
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
  const [mobileSheetExpanded, setMobileSheetExpanded] = useState(false)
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
    if (!switchPopover) return
    const onPointerDown = (event: PointerEvent) => {
      if (!switchPopoverRef.current?.contains(event.target as Node | null)) {
        setSwitchPopover(null)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [switchPopover])

  useEffect(() => {
    setSwitchPopover(null)
  }, [currentPageId, topologySimSupported])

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

  const requestGrid25DBuilder = useCallback(() => {
    if (!pending25DLoadRef.current) {
      pending25DLoadRef.current = loadGridNodeMapPlugin()
        .then(plugin => plugin?.load25DBuilder())
        .finally(() => {
          pending25DLoadRef.current = null
        })
    }
    return pending25DLoadRef.current
  }, [])

  useEffect(() => {
    if (!gridMap || gridMeta) return
    let active = true
    void loadGridNodeMapPlugin()
      .then(plugin => plugin?.ensureMeta())
      .then(loaded => {
        if (!active || !mountedRef.current || !loaded) return
        setGridMeta(loaded)
        runtime.setSimulation(createGridNodeMapSampler(gridRegimeRef.current, loaded))
      })
      .catch(() => {
        if (!active || !mountedRef.current) return
        message.error('加载节点地图扩展失败，请检查网络后重试')
      })
    return () => { active = false }
  }, [gridMap, gridMeta, runtime, message])

  const alarms = live.alarms.filter(alarm => alarmState(alarm) === 'active')
  const good = Object.values(live.samples).filter(sample => sample.quality === 'good').length
  const simCount = project.sources.filter(source => source.kind === 'sim').length
  const online = Object.values(live.sources).filter(state => state.state === 'online').length
  const show = useCallback((next: Tab, expandSheet = false) => {
    if (next === 'values' || next === 'alarms') {
      lastTelemetrySubTabRef.current = next
    }
    setTab(next)
    if (expandSheet) setMobileSheetExpanded(true)
    setSide(true)
  }, [setSide])

  const openRecordExportModal = useCallback(() => {
    const snap = captureRuntimeRecord(runtime)
    recordSnapshotRef.current = snap
    setRecordSnapshot(snap)
  }, [runtime])

  const closeRecordExportModal = useCallback(() => {
    recordSnapshotRef.current = undefined
    setRecordSnapshot(undefined)
    moreMenuBtnRef.current?.focus()
    requestAnimationFrame(() => {
      moreMenuBtnRef.current?.focus()
    })
  }, [])

  const closeDisplaySettingsModal = useCallback(() => {
    displaySettingsOpenRef.current = false
    setDisplaySettingsOpen(false)
    moreMenuBtnRef.current?.focus()
    requestAnimationFrame(() => {
      moreMenuBtnRef.current?.focus()
    })
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', syncFs)
    return () => document.removeEventListener('fullscreenchange', syncFs)
  }, [])

  const handleToggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return
    const action = document.fullscreenElement
      ? document.exitFullscreen?.()
      : document.documentElement.requestFullscreen?.()
    if (action && typeof action.catch === 'function') {
      action.catch(() => {
        message.info({ key: 'dx-fullscreen', content: '当前浏览器环境不支持全屏切换' })
      })
    }
  }, [message])

  const select = useCallback((item: PreviewSelection) => {
    setBatchFocus(null)
    setSelection(item)
    setKey(value => value + 1)
    if (item.entityId) {
      setMobileSheetExpanded(false)
      show('values', false)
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
        settlePlaybackBeforePageSwitch()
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
  }, [gridMap, motion, study, multiPage, multiPageRefs, currentPageId, settlePlaybackBeforePageSwitch, message, tab, select, show, setSide])

  const locateFromSearch = useCallback((entry: DeviceTagEntry) => {
    if (multiPage && entry.pageId && entry.pageId !== currentPageId && pageById.has(entry.pageId)) {
      settlePlaybackBeforePageSwitch()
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
  }, [multiPage, currentPageId, pageById, settlePlaybackBeforePageSwitch, gridMap, motion, study, message, show, setSide])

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
    settlePlaybackBeforePageSwitch()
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
  }, [pageById, project.entities, currentPageId, select, message, settlePlaybackBeforePageSwitch])

  const handleDirectPageSelect = useCallback((pageId: string) => {
    setPageMenuOpen(false)
    if (!pageById.has(pageId)) return
    navStackRef.current = [pageId]
    setNavStack([pageId])
    if (pageId === currentPageId) return
    settlePlaybackBeforePageSwitch()
    pendingPostMountRef.current = null
    setHoverInfo(undefined)
    lastHoverIdentityRef.current = ''
    setCoLocated(undefined)
    setLocation(undefined)
    setSelection({ entityId: '' })
    setCurrentPageId(pageId)
  }, [pageById, currentPageId, settlePlaybackBeforePageSwitch])

  const handleNavigateToCrumb = useCallback((index: number) => {
    setPageMenuOpen(false)
    const currentStack = navStackRef.current
    const targetId = currentStack[index]
    if (!targetId || index === currentStack.length - 1 || !pageById.has(targetId)) return
    settlePlaybackBeforePageSwitch()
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
  }, [pageById, settlePlaybackBeforePageSwitch])

  const handleNavigateBack = useCallback(() => {
    if (navStack.length > 1) {
      handleNavigateToCrumb(navStack.length - 2)
    }
  }, [navStack.length, handleNavigateToCrumb])

  const handleGridDimensionChange = useCallback((next: '2d' | '25d') => {
    const nextSeq = gridDimensionIntentRef.current.seq + 1
    gridDimensionIntentRef.current = { dim: next, seq: nextSeq }
    if (next === '2d') {
      setGridDimension('2d')
      setGridTheme('light')
      return
    }
    if (grid25DBuilder) {
      setGridDimension('25d')
      // 切入 2.5D 立体沙盘自动启用深色赛博全息主题以呈现最佳光柱与飞线辉光对比；切回 2D 恢复清透白昼制图
      setGridTheme('dark')
      return
    }
    void requestGrid25DBuilder()
      .then(builder => {
        if (!mountedRef.current || !builder) return
        setGrid25DBuilder(() => builder)
        if (
          gridDimensionIntentRef.current.dim === '25d' &&
          gridDimensionIntentRef.current.seq === nextSeq
        ) {
          setGridDimension('25d')
          setGridTheme('dark')
        }
      })
      .catch(() => {
        if (!mountedRef.current) return
        if (
          gridDimensionIntentRef.current.dim === '25d' &&
          gridDimensionIntentRef.current.seq === nextSeq
        ) {
          gridDimensionIntentRef.current = {
            dim: '2d',
            seq: gridDimensionIntentRef.current.seq + 1
          }
        }
        message.error('加载节点地图扩展失败，请检查网络后重试')
      })
  }, [grid25DBuilder, message, requestGrid25DBuilder])

  const handleRegimeChange = useCallback((next: TideRegimeKey) => {
    setGridRegime(next)
    if (gridMeta) {
      runtime.setSimulation(createGridNodeMapSampler(next, gridMeta))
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
    const pctText = `${Math.round(nextZoom * 100)}%`
    if (zoomOutputRef.current && zoomOutputRef.current.textContent !== pctText) {
      zoomOutputRef.current.textContent = pctText
    }
    if (zoomSyncTimerRef.current !== null) {
      clearTimeout(zoomSyncTimerRef.current)
    }
    zoomSyncTimerRef.current = setTimeout(() => {
      zoomSyncTimerRef.current = null
      setZoom(prev => (Math.round(prev * 100) === Math.round(nextZoom * 100) ? prev : nextZoom))
    }, 120)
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
    const swKey = info.topologySwitch
      ? `${info.topologySwitch.uuid}:${info.topologySwitch.closed ? 1 : 0}:${info.topologySwitch.hasPageLink ? 1 : 0}`
      : ''
    const identity = `${info.entityId}|${info.pointId ?? ''}|${info.pageLink?.targetPageId ?? ''}|${swKey}|${info.objectName}|${info.candidateCount}`
    if (!gridMap && identity === lastHoverIdentityRef.current && genericTooltipRef.current) {
      const { left, top } = computeTooltipPos(info)
      genericTooltipRef.current.style.left = `${left}px`
      genericTooltipRef.current.style.top = `${top}px`
      return
    }
    lastHoverIdentityRef.current = identity
    setHoverInfo(info)
  }, [gridMap])

  const handleTopologySwitchClick = useCallback(
    (payload: TopologySwitchClickPayload) => {
      if (!payload.pageLink || payload.shiftKey) {
        setSwitchPopover(null)
        toggleTopologySwitch(payload.uuid)
        return
      }
      setHoverInfo(undefined)
      lastHoverIdentityRef.current = ''
      setSwitchPopover({
        uuid: payload.uuid,
        name: payload.name,
        anchorLeft: payload.anchorLeft,
        anchorTop: payload.anchorTop,
        anchorRight: payload.anchorRight,
        anchorBottom: payload.anchorBottom,
        pageLink: payload.pageLink
      })
    },
    [toggleTopologySwitch]
  )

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

  const boardThemeProfile = useMemo(
    () => resolveCanvasThemeProfile(project.background, theme, followCanvasTheme && !gridMap && !is25DPreview),
    [project.background, theme, followCanvasTheme, gridMap, is25DPreview]
  )
  const boardThemeProfileRef = useRef(boardThemeProfile)
  boardThemeProfileRef.current = boardThemeProfile

  const handlePinchStart = useCallback(() => {
    setMobileSheetExpanded(false)
    setTicketMobileExpanded(false)
  }, [])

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
      handleDrilldown,
      handleTopologySwitchClick,
      dismissSwitchPopover,
      handlePinchStart
    )
    viewport.setCanvasThemeProfile(boardThemeProfileRef.current)
    board.current = viewport
    viewport.update(runtime.getSnapshot(), motionRef.current, rateRef.current)
    viewport.setTopologySimulation(topologyGraphRef.current, topologyResultRef.current)
    const pending = pendingPostMountRef.current
    if (pending) {
      pendingPostMountRef.current = null
      if (pending.kind === 'entity') {
        viewport.focusEntity(pending.entityId, pending.pointId, 0, 0.95, false, pending.pulseMs ?? 2000)
        setBatchFocus(null)
        setSelection({ entityId: pending.entityId, pointId: pending.pointId })
        setKey(value => value + 1)
        setTab('values')
        if (window.innerWidth >= 850 || gridMap) {
          setSide(true)
        } else {
          setSide(false)
        }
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
  }, [activeDrawing, runtime, select, handleZoomChanged, sessionRouting, handleBoardHover, handleCanvasControlAction, handleDrilldown, handleTopologySwitchClick, dismissSwitchPopover, handlePinchStart, gridMap, setSide])

  useLayoutEffect(() => {
    board.current?.setCanvasThemeProfile(boardThemeProfile)
  }, [boardThemeProfile])

  useLayoutEffect(() => {
    board.current?.setTopologySimulation(topologyGraph, topologyResult)
  }, [activeDrawing, topologyGraph, topologyResult])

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
        if (recordSnapshotRef.current) {
          event.preventDefault()
          event.stopPropagation()
          closeRecordExportModal()
          return
        }
        if (displaySettingsOpenRef.current) {
          event.preventDefault()
          event.stopPropagation()
          closeDisplaySettingsModal()
          return
        }
        if (switchPopover) {
          event.preventDefault()
          event.stopPropagation()
          setSwitchPopover(null)
          return
        }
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
        onExit?.()
      }
    }
    // A cached page may resume without mounting a new component. End the
    // authorization now, before the browser can freeze its timers or sockets.
    const leave = () => {
      runtime.stop()
      onExit?.()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pagehide', leave)
    }
  }, [onExit, runtime, searchOpen, pageMenuOpen, switchPopover, multiPage, navStack.length, handleNavigateBack, gridMap, batchFocus, selection.entityId, clear, closeRecordExportModal, closeDisplaySettingsModal])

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
    const sw = hoverInfo.topologySwitch
    const switchHint = sw
      ? `${sw.name} · ${sw.closed ? '合闸' : '分闸'} · ${sw.hasPageLink ? '点击操作开关或下钻' : '点击切换'}`
      : undefined
    return {
      title: entity?.name || hoverInfo.objectName,
      badge: entity?.code || entity?.kind || (sw ? (sw.closed ? '合闸' : '分闸') : targetPage ? '页面下钻' : hoverInfo.kind),
      sub: [entity?.location, entity?.voltage && entity.voltage !== '—' ? entity.voltage : ''].filter(Boolean).join(' · '),
      readings: [r1, r2].filter((x): x is { name: string; val: string } => Boolean(x)),
      switchHint,
      switchClosed: sw?.closed,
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
  const playbackActive = topologySimSupported && playbackOpen
  const ticketActive = topologySimSupported && ticketOpen
  const supports25D = study || heatStation || gridMap

  const handleToggle25DView = useCallback(() => {
    if (study) {
      const next = cjDimension === '25d' ? '2d' : '25d'
      setCjDimension(next)
      if (next === '25d') runtime.prewarmHistory(28, 1000)
    } else if (heatStation) {
      handleHeatDimensionChange(heatDimension === '25d' ? '2d' : '25d')
    } else if (gridMap) {
      handleGridDimensionChange(gridDimension === '25d' ? '2d' : '25d')
    }
  }, [
    study,
    cjDimension,
    runtime,
    heatStation,
    heatDimension,
    handleHeatDimensionChange,
    gridMap,
    gridDimension,
    handleGridDimensionChange
  ])

  const drillMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'playback',
        onClick: () => handleTogglePlayback(),
        label: (
          <span
            className={`dx-drill-menu-option${playbackActive ? ' is-active' : ''}`}
            data-testid="playback-toggle"
            aria-pressed={playbackActive}
          >
            <span className="dx-drill-menu-option__main">
              <HistoryOutlined aria-hidden />
              <span>故障回放</span>
            </span>
            <span className="dx-drill-menu-option__state">
              {playbackActive ? '运行中 · 点击退出' : '时间轴与录制'}
            </span>
          </span>
        )
      },
      {
        key: 'ticket',
        onClick: () => handleToggleTicket(),
        label: (
          <span
            className={`dx-drill-menu-option${ticketActive ? ' is-active' : ''}`}
            data-testid="switching-ticket-toggle"
            aria-pressed={ticketActive}
          >
            <span className="dx-drill-menu-option__main">
              <FileDoneOutlined aria-hidden />
              <span>操作票</span>
            </span>
            <span className="dx-drill-menu-option__state">
              {ticketActive ? '演练中 · 点击退出' : '五防步序演练'}
            </span>
          </span>
        )
      }
    ],
    [handleTogglePlayback, playbackActive, handleToggleTicket, ticketActive]
  )

  const moreMenuItems = useMemo<MenuProps['items']>(() => {
    const items: NonNullable<MenuProps['items']> = [
      {
        key: 'theme',
        icon:
          theme === 'light' ? (
            <svg className="dx-more-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          ) : (
            <svg className="dx-more-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
          ),
        onClick: () => toggleWorkbenchTheme(),
        label: (
          <span data-testid="more-theme-toggle">
            {theme === 'light' ? '切换暗色主题' : '切换亮色主题'}
          </span>
        )
      },
      {
        key: 'export-records',
        icon: <DownloadOutlined aria-hidden />,
        onClick: () => openRecordExportModal(),
        label: <span data-testid="more-export-records">导出运行记录</span>
      },
      {
        key: 'display-settings',
        icon: <SlidersOutlined aria-hidden />,
        onClick: () => {
          displaySettingsOpenRef.current = true
          setDisplaySettingsOpen(true)
        },
        label: <span data-testid="more-display-settings">显示设置</span>
      },
      {
        key: 'fullscreen',
        icon: isFullscreen ? <FullscreenExitOutlined aria-hidden /> : <FullscreenOutlined aria-hidden />,
        onClick: () => handleToggleFullscreen(),
        label: <span data-testid="more-fullscreen">{isFullscreen ? '退出全屏' : '全屏'}</span>
      }
    ]

    if (supports25D) {
      items.push({
        key: 'view-25d',
        icon: <DeploymentUnitOutlined aria-hidden />,
        onClick: () => handleToggle25DView(),
        label: (
          <span data-testid="more-toggle-25d">
            {is25DPreview ? '切回 2D 视图' : '2.5D 视图'}
          </span>
        )
      })
    }

    items.push(
      { type: 'divider' },
      {
        key: 'github',
        icon: <GithubOutlined aria-hidden />,
        label: (
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="前往 GitHub 仓库点 Star"
            data-testid="more-github-link"
            className="dx-more-github-link"
            onClick={event => event.stopPropagation()}
          >
            <span>GitHub 源码仓库</span>
            <span className="dx-more-github-star">
              <StarFilled aria-hidden /> Star
            </span>
          </a>
        )
      }
    )

    return items
  }, [
    theme,
    openRecordExportModal,
    isFullscreen,
    handleToggleFullscreen,
    supports25D,
    is25DPreview,
    handleToggle25DView
  ])

  const playbackTimeText = `T+${
    Number.isInteger(Math.round(playbackSec * 10) / 10)
      ? Math.round(playbackSec)
      : playbackSec.toFixed(1)
  }s`
  const sourceSummaryLabel =
    simCount && project.sources.length === simCount
      ? '本地模拟'
      : `在线源 ${online}/${project.sources.length}`

  return <div className="dx-run" role="dialog" aria-modal="true" aria-label="运行预览">
    <header className={`dx-run-header${playbackActive ? ' is-playback-open' : ''}${ticketActive ? ' is-ticket-open' : ''}`}>
      <div className="dx-run-header-left">
        <span className="dx-run-seal" aria-hidden="true">
          <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
        </span>
        {onExit && exitLabel && (
          <>
            <button type="button" className="dx-run-back" autoFocus aria-label={exitLabel} title={exitLabel} onClick={onExit}>
              <ArrowLeftOutlined /><span>{exitLabel}</span>
            </button>
            <span className="dx-run-sep" aria-hidden="true" />
          </>
        )}
        <div className="dx-run-title" title={project.name}>{project.name}</div>
      </div>

      <div className="dx-run-header-end">
        {topologySimSupported && (
          <button
            type="button"
            className={`dx-topo-sim-btn${topologySimActive ? ' is-active' : ''}`}
            data-testid="topology-sim-toggle"
            aria-pressed={topologySimActive}
            aria-label="拓扑仿真"
            title={
              topologySimActive
                ? '拓扑带电仿真已开启（手操仿真中·不改原图，点击退出仿真恢复原图）'
                : '开启拓扑带电推导与手操倒闸仿真（纯内存推演，不改原工程）'
            }
            onClick={handleToggleTopologySim}
          >
            <svg className="dx-run-svg-ico dx-topo-bolt-ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
            </svg>
            <span className="dx-topo-sim-label">
              拓扑<span className="dx-topo-label-tail">仿真</span>
            </span>
            {topologySimActive && topologyResult?.hasSources && (
              <span className="dx-topo-sim-count" data-testid="topology-energized-count">
                <span className="dx-topo-count-prefix">带电 </span>
                {topologyResult.energizedCount}/{topologyResult.totalConductiveCount}
              </span>
            )}
          </button>
        )}
        {topologySimActive && (
          <button
            type="button"
            className={`dx-five-prev-btn${fivePreventionEnabled ? ' is-active' : ' is-free'}`}
            data-testid="five-prevention-toggle"
            aria-pressed={fivePreventionEnabled}
            aria-label={fivePreventionEnabled ? '五防：开' : '五防：关（自由演练）'}
            title={
              fivePreventionEnabled
                ? '电气五防闭锁已开启（拦截带负荷拉刀闸、带电合地刀、带地刀送电，合环需确认；点击可切为自由演练）'
                : '五防闭锁已关闭（自由演练模式，点击重新开启电气五防校验）'
            }
            onClick={handleToggleFivePrevention}
          >
            <SafetyCertificateOutlined aria-hidden />
            <span className="dx-five-prev-label">
              {fivePreventionEnabled ? (
                <>
                  五防<span className="dx-five-prev-colon">：</span>
                  <span className="dx-five-prev-state">开</span>
                </>
              ) : (
                <>
                  五防<span className="dx-five-prev-colon">：</span>
                  <span className="dx-five-prev-state">关</span>
                  <span className="dx-topo-label-tail">（自由演练）</span>
                </>
              )}
            </span>
          </button>
        )}
        {topologySimActive && !playbackActive && (
          <button
            type="button"
            className="dx-topo-reset-btn"
            data-testid="topology-sim-reset"
            aria-label="重置开关"
            disabled={!hasManualSwitchOps && !ticketActive}
            title={
              hasManualSwitchOps || ticketActive
                ? '手操仿真中·不改原图（点击一键重置全部手操开关）'
                : '尚未执行手动开关操作'
            }
            onClick={handleResetTopologySwitches}
          >
            <ReloadOutlined aria-hidden />
            {hasManualSwitchOps && <span className="dx-topo-reset-hint">手操仿真中·</span>}
            <span className="dx-topo-reset-label">
              重置<span className="dx-topo-label-tail">开关</span>
            </span>
          </button>
        )}
        {topologySimSupported && (
          <Dropdown
            menu={{ items: drillMenuItems }}
            trigger={['click']}
            placement="bottomRight"
            overlayClassName="dx-preview-dropdown"
          >
            <button
              type="button"
              className={`dx-drill-menu-btn${playbackActive || ticketActive ? ' is-active' : ''}`}
              data-testid="drill-menu-trigger"
              aria-label="演练"
              title={
                playbackActive
                  ? `当前演练：故障回放（${playbackTimeText}）`
                  : ticketActive
                    ? '当前演练：倒闸操作票'
                    : '演练菜单（故障回放 / 操作票）'
              }
            >
              <span className="dx-drill-btn-text">
                {playbackActive ? (
                  <>
                    <span className="dx-drill-prefix">演练</span>
                    <span
                      className="dx-playback-header-badge"
                      data-testid="playback-header-badge"
                      role="status"
                    >
                      <span className="dx-pb-badge-prefix">回放态 · </span>
                      {playbackTimeText}
                    </span>
                  </>
                ) : ticketActive ? (
                  <>
                    <span className="dx-drill-prefix">演练</span>
                    <span className="dx-drill-active-badge" data-testid="drill-ticket-badge">
                      操作票
                    </span>
                  </>
                ) : (
                  <span>演练</span>
                )}
              </span>
              <DownOutlined className="dx-drill-caret" aria-hidden />
            </button>
          </Dropdown>
        )}
        <button
          type="button"
          className="dx-run-search"
          data-testid="preview-search-btn"
          aria-label="设备与测点检索"
          title="设备与测点检索 (Ctrl/⌘+K)"
          onClick={() => setSearchOpen(true)}
        >
          <SearchOutlined /><span>检索</span>
        </button>
        <button
          type="button"
          data-testid="monitor-drawer-toggle"
          aria-label="监控抽屉"
          aria-pressed={side}
          title={
            alarms.length > 0
              ? `监控抽屉（${alarms.length} 条活动告警）`
              : '监控抽屉（实时测点与告警 / 数据源状态）'
          }
          onClick={() => {
            if (!side) setMobileSheetExpanded(true)
            setSide(!side)
          }}
          className={`dx-run-monitor-btn${side ? ' is-active' : ''}${alarms.length ? ' has-alarms' : ''}`}
        >
          <BellOutlined aria-hidden />
          <span className="dx-monitor-btn-label">
            监控<span className="dx-topo-label-tail">抽屉</span>
          </span>
          {alarms.length > 0 && (
            <em className="dx-run-alarm-dot" data-testid="monitor-alarm-badge">
              {alarms.length}
            </em>
          )}
        </button>
        <Dropdown
          menu={{ items: moreMenuItems }}
          trigger={['click']}
          placement="bottomRight"
          overlayClassName="dx-preview-dropdown"
        >
          <button
            ref={moreMenuBtnRef}
            type="button"
            className="dx-run-more-btn"
            data-testid="preview-more-menu"
            aria-label="更多操作"
            title="更多操作（主题切换、导出记录、显示设置、全屏）"
          >
            <EllipsisOutlined aria-hidden />
          </button>
        </Dropdown>
      </div>
    </header>
    <main className="dx-run-main">
      <div
        className={`dx-run-map${gridMap && gridDimension === '25d' ? ' is-grid-25d' : ''}${gridMap && gridTheme === 'dark' ? ' is-grid-dark' : ''}${isLightFramedDarkStage ? ' is-light-framed-dark' : ''}`}
        style={{ backgroundColor: isLightFramedDarkStage ? undefined : mapBackground }}
      >
        {study && <StudyBar runtime={runtime} points={project.points} live={live}
          dimension={cjDimension}
          onModeChange={handleStudyModeChange}
          onDimensionChange={next => {
            setCjDimension(next)
            if (next === '25d') runtime.prewarmHistory(28, 1000)
          }}
          showArea={(ids, panelId) => {
            if (!ids.length && !panelId) board.current?.fit()
            else if (!board.current?.fitArea(node => panelId ? node.uuid === panelId : Boolean(node.userData.entityId && ids.includes(node.userData.entityId)))) {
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
          {ticketActive && (
            <SwitchingTicketPanel
              tickets={applicableTickets}
              ticketState={ticketState}
              desktopCollapsed={ticketDesktopCollapsed}
              mobileExpanded={ticketMobileExpanded}
              hasPageNav={Boolean(multiPage && currentPage)}
              onSelectTicket={handleSelectTicket}
              onLocateSwitch={handleLocateTicketSwitch}
              onRestart={handleRestartTicket}
              onToggleDesktopCollapse={() => setTicketDesktopCollapsed(prev => !prev)}
              onToggleMobileExpand={() => setTicketMobileExpanded(prev => !prev)}
              onClose={handleCloseTicket}
            />
          )}
          {topologySimActive && interlockBanner && (
            <div
              className={`dx-interlock-banner is-block${ticketActive ? ' is-with-ticket' : ''}${multiPage && currentPage ? ' is-below-pagenav' : ''}`}
              role="alert"
              data-testid="interlock-block-banner"
            >
              <div className="dx-interlock-banner__top">
                <span className="dx-interlock-banner__rule">
                  <ExclamationCircleFilled aria-hidden />
                  <strong>五防闭锁拦截 · 【{interlockBanner.ruleName}】</strong>
                </span>
                <div className="dx-interlock-banner__actions">
                  <button
                    type="button"
                    className="dx-interlock-banner__link"
                    data-testid="interlock-temp-disable"
                    onClick={() => {
                      fivePreventionEnabledRef.current = false
                      setFivePreventionEnabled(false)
                      clearInterlockBanners()
                    }}
                  >
                    临时关闭五防
                  </button>
                  <button
                    type="button"
                    className="dx-interlock-banner__close"
                    data-testid="interlock-banner-close"
                    aria-label="关闭五防拦截提示"
                    onClick={() => clearInterlockBanners()}
                  >
                    <CloseOutlined aria-hidden />
                  </button>
                </div>
              </div>
              <div className="dx-interlock-banner__msg" data-testid="interlock-block-message">
                {interlockBanner.message}
              </div>
              <div className="dx-interlock-banner__sug" data-testid="interlock-block-suggestion">
                {interlockBanner.suggestion}
              </div>
            </div>
          )}
          {topologySimActive && loopConfirmBanner && (
            <div
              className={`dx-interlock-banner is-confirm${ticketActive ? ' is-with-ticket' : ''}${multiPage && currentPage ? ' is-below-pagenav' : ''}`}
              role="alertdialog"
              aria-label="双电源合环风险确认"
              data-testid="interlock-confirm-banner"
            >
              <div className="dx-interlock-banner__top">
                <span className="dx-interlock-banner__rule">
                  <WarningFilled aria-hidden />
                  <strong>【{loopConfirmBanner.ruleName}】</strong>
                </span>
              </div>
              <div className="dx-interlock-banner__msg" data-testid="interlock-confirm-message">
                {loopConfirmBanner.message}
              </div>
              <div className="dx-interlock-banner__confirm-foot">
                <span className="dx-interlock-banner__sug">{loopConfirmBanner.suggestion}</span>
                <div className="dx-interlock-banner__confirm-btns">
                  <button
                    type="button"
                    className="dx-interlock-btn is-cancel"
                    data-testid="interlock-confirm-cancel"
                    onClick={handleCancelLoopClose}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="dx-interlock-btn is-accept"
                    data-testid="interlock-confirm-accept"
                    onClick={handleConfirmLoopClose}
                  >
                    确认合环
                  </button>
                </div>
              </div>
            </div>
          )}
          {topologySimActive && topologyResult && !topologyResult.hasSources && (
            <div
              className="dx-topo-empty-banner"
              role="status"
              data-testid="topology-no-source-banner"
            >
              当前页未检测到电源起点，可在编辑态检查器将进线图元设为「电源起点」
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
              {genericHoverSummary.switchHint && (
                <div
                  className={`dx-grid-tooltip-switch${genericHoverSummary.switchClosed ? ' is-closed' : ' is-open'}`}
                >
                  <span>{genericHoverSummary.switchHint}</span>
                </div>
              )}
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
        {topologySimActive && switchPopover && (() => {
          const popClosed = topologyResult?.switchStates.get(switchPopover.uuid) ?? true
          const targetPage = pageById.get(switchPopover.pageLink.targetPageId)
          const popW = 248
          const popH = 78
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
          const vh = typeof window !== 'undefined' ? window.innerHeight : 800
          const rawLeft =
            switchPopover.anchorRight + 10 + popW <= vw - 12
              ? switchPopover.anchorRight + 10
              : Math.max(12, switchPopover.anchorLeft - popW - 10)
          const left = Math.max(12, Math.min(vw - popW - 12, rawLeft))
          const midY = (switchPopover.anchorTop + switchPopover.anchorBottom) / 2 - popH / 2
          const top = Math.max(54, Math.min(vh - popH - 44, Math.round(midY)))
          return (
            <div
              ref={switchPopoverRef}
              className="dx-topo-switch-popover"
              data-testid="topology-switch-popover"
              role="group"
              aria-label="开关操作与下钻"
              style={{ left, top }}
              onPointerDown={e => e.stopPropagation()}
            >
              <div className="dx-topo-switch-popover__head">
                <span className="dx-topo-switch-popover__title" title={switchPopover.name}>
                  {switchPopover.name}
                </span>
                <span className={`dx-topo-switch-popover__state${popClosed ? ' is-closed' : ''}`}>
                  当前{popClosed ? '合闸' : '分闸'}
                </span>
              </div>
              <div className="dx-topo-switch-popover__actions">
                <button
                  type="button"
                  className="dx-topo-pop-btn is-toggle"
                  aria-label={popClosed ? '分闸' : '合闸'}
                  onClick={() => {
                    toggleTopologySwitch(switchPopover.uuid)
                    setSwitchPopover(null)
                  }}
                >
                  {popClosed ? '分闸' : '合闸'}
                </button>
                <button
                  type="button"
                  className="dx-topo-pop-btn is-drill"
                  aria-label="进入子画面"
                  title={targetPage ? `进入子画面：${targetPage.name}` : '进入子画面'}
                  onClick={() => {
                    const link = switchPopover.pageLink
                    setSwitchPopover(null)
                    handleDrilldown(link)
                  }}
                >
                  进入子画面 ↗
                </button>
              </div>
            </div>
          )
        })()}
        {!activeDrawing.children.length && <div className="dx-empty-map">图纸为空，请返回编辑添加图元。</div>}
        {playbackActive && (
          <PlaybackBar
            key={currentPageId}
            drawing={activeDrawing}
            isRecording={playbackRecording}
            recordedScripts={currentRecordedScripts}
            latestRecordedId={latestRecordedId}
            onApplyFrame={handleApplyPlaybackFrame}
            onTimeChange={setPlaybackSec}
            onStartRecording={handleStartPlaybackRecording}
            onStopRecording={handleStopPlaybackRecording}
            onClose={handleClosePlayback}
          />
        )}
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
            <output ref={zoomOutputRef}>{Math.round(zoom * 100)}%</output>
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
            <Select
              size="small"
              variant="borderless"
              className="dx-map-speed-select"
              aria-label="动效播放速度"
              title="仅调整动效播放速度，采样频率不变"
              placement="topLeft"
              popupMatchSelectWidth={false}
              value={rate}
              options={[0.25, 0.5, 1].map(speed => ({ value: speed, label: `${speed}×` }))}
              onChange={val => setRate(Number(val))}
            />
            <button title={motion ? '暂停动效' : '开启动效'} aria-label={motion ? '暂停动效' : '开启动效'} onClick={() => setMotion(!motion)}>
              {motion ? <PauseOutlined /> : <CaretRightOutlined />}{motion ? '暂停动效' : '开启动效'}
            </button>
          </nav>
        </div>
        <button
          className="dx-rail-toggle"
          aria-label={side ? '收起监视面板' : '展开监视面板'}
          title={side ? '收起监视面板' : '展开监视面板'}
          onClick={() => {
            if (!side) setMobileSheetExpanded(true)
            setSide(!side)
          }}
        >
          {side ? <RightOutlined aria-hidden /> : <LeftOutlined aria-hidden />}
        </button>
      </div>
      {side && <aside className={`dx-live ${mobileSheetExpanded ? 'is-sheet-expanded' : 'is-sheet-peek'}`}>
        <nav aria-label="监控抽屉分页">
          <button
            type="button"
            data-testid="drawer-tab-telemetry-alarms"
            aria-pressed={tab !== 'sources'}
            onClick={() => show(lastTelemetrySubTabRef.current, true)}
          >
            实时测点与告警
            {alarms.length > 0 && <em>{alarms.length}</em>}
            {alarms.length === 0 && interlockLogs.length > 0 && (
              <span className="dx-live-interlock-badge" data-testid="interlock-log-badge">
                {interlockLogs.length}
              </span>
            )}
          </button>
          <button
            type="button"
            data-testid="drawer-tab-sources"
            aria-pressed={tab === 'sources'}
            onClick={() => show('sources', true)}
          >
            <i className={online > 0 ? 'active' : ''} aria-hidden="true" />
            数据源状态
          </button>
          <button
            type="button"
            className="dx-sheet-expand-btn"
            aria-label={mobileSheetExpanded ? '收起' : '详情'}
            title={mobileSheetExpanded ? '收起为底部紧凑矮栏' : '展开完整监视详情'}
            data-testid="live-sheet-toggle"
            onClick={() => setMobileSheetExpanded(v => !v)}
          >
            {mobileSheetExpanded ? '收起 ▼' : '详情 ▲'}
          </button>
          <button className="dx-close-panel" aria-label="关闭面板" title="关闭面板" onClick={() => setSide(false)}><RightOutlined aria-hidden /></button>
        </nav>
        {tab !== 'sources' && (
          <div className="dx-live-subtabs" role="group" aria-label="测点与告警切换">
            <button
              type="button"
              data-testid="drawer-subtab-values"
              aria-pressed={tab === 'values'}
              onClick={() => show('values', true)}
            >
              实时数据
            </button>
            <button
              type="button"
              data-testid="drawer-subtab-alarms"
              aria-label={`${alarms.length} 告警`}
              aria-pressed={tab === 'alarms'}
              onClick={() => show('alarms', true)}
            >
              <span>{alarms.length} 告警</span>
              {alarms.length === 0 && interlockLogs.length > 0 && (
                <span className="dx-live-interlock-badge">{interlockLogs.length}</span>
              )}
            </button>
          </div>
        )}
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
        {tab === 'alarms' && (
          <Alarms
            {...panel}
            interlockLogs={interlockLogs}
            onLocateSwitch={handleLocateTicketSwitch}
            onClearInterlockLogs={() => setInterlockLogs([])}
          />
        )}
        {tab === 'sources' && (
          <>
            <div className="dx-live-source-summary" data-testid="drawer-source-summary">
              <i className={online > 0 ? 'active' : ''} aria-hidden="true" />
              <span>{sourceSummaryLabel}</span>
            </div>
            <Sources {...panel} />
          </>
        )}
      </aside>}
    </main>
    <footer className="dx-run-footer">
      <span><i className={good === project.points.length && good ? 'active' : ''}/> 质量正常测点 {good} / {project.points.length}</span>
      <span>{Object.keys(live.overrides).length} 项手动模拟</span>
      <span className="dx-run-footer-objects"><BorderOutlined /> {objectCount} 个图形</span>
      <span className="dx-run-footer-hint">{gridMap ? '单击任意燃机、厂站或线路聚焦一度拓扑，点空白或按 Esc 恢复全景' : '单击设备查看实时数据，拖动画布平移'}</span>
      <Clock />
    </footer>
    <RecordExportModal
      project={project}
      record={recordSnapshot}
      onRefresh={openRecordExportModal}
      onClose={closeRecordExportModal}
    />
    <ConfigProvider theme={{ token: { motion: false } }}>
      <Modal
        title="显示设置"
        open={displaySettingsOpen}
        onCancel={closeDisplaySettingsModal}
        centered
        width={420}
        className="dx-preview-settings-modal"
        footer={<Button onClick={closeDisplaySettingsModal}>完成</Button>}
      >
        <div className="dx-preview-settings-list" data-testid="preview-display-settings-panel">
          <div className="dx-preview-settings-row">
            <div>
              <strong>视野范围限制</strong>
              <p>限制最大与最小缩放比例，避免画面拖出视口丢失。</p>
            </div>
            <Switch
              checked={boundsLimited}
              aria-label="弹窗视野范围限制"
              onChange={() => handleToggleBoundsLimit()}
            />
          </div>
          <div className="dx-preview-settings-row">
            <div>
              <strong>运行动效播放</strong>
              <p>控制潮流虚线、叶轮旋转与液位波浪动画开关。</p>
            </div>
            <Switch
              checked={motion}
              aria-label="弹窗运行动效播放"
              onChange={checked => setMotion(checked)}
            />
          </div>
          <div className="dx-preview-settings-row">
            <div>
              <strong>动效播放速度</strong>
              <p>仅调整视觉动效速率，不影响实时采样周期。</p>
            </div>
            <Select
              size="small"
              aria-label="弹窗动效播放速度"
              value={rate}
              style={{ width: 92 }}
              options={[0.25, 0.5, 1].map(speed => ({ value: speed, label: `${speed}×` }))}
              onChange={val => setRate(Number(val))}
            />
          </div>
        </div>
      </Modal>
    </ConfigProvider>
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
