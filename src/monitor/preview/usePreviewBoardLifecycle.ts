import type {
  Grid25DBundle,
  GridLabelLodEntry,
  GridNodeMapMeta
} from '#core/plugins/gridNodeMapPlugin'
import type { PartialRoutingConfig } from '#core/topology/parallelLanes'
import { resolveCanvasThemeProfile, type WorkbenchTheme } from '@/shared/themeStore'
import {
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { Drawing, PageLink, RuntimeSnapshot } from '../model'
import type { MonitorRuntime } from '../runtime'
import {
  MonitorBoard,
  type CoLocatedState,
  type HoverPreviewInfo,
  type MapLocation,
  type TopologySwitchClickPayload
} from './board'
import { getPreviewBoundsLimit, setPreviewBoundsLimit } from './preferences'
import { computeTooltipPos, type PendingPostMountTarget, type PreviewTab } from './previewHelpers'
import type { PreviewSelection } from './targets'
import type { usePreviewSimulationDrill } from './usePreviewSimulationDrill'

export interface UsePreviewBoardLifecycleParams {
  activeDrawing: Drawing
  runtime: MonitorRuntime
  live: RuntimeSnapshot
  heatStation: boolean
  gridMap: boolean
  gridMeta?: GridNodeMapMeta
  gridDimension: '2d' | '25d'
  gridTheme: 'dark' | 'light'
  show220Lines: boolean
  full220Flow: boolean
  showLabels: boolean
  activeGridLabelEntries?: GridLabelLodEntry[]
  grid25DBundle?: Grid25DBundle
  is25DPreview: boolean
  theme: WorkbenchTheme
  followCanvasTheme: boolean
  sessionRouting?: PartialRoutingConfig
  motion: boolean
  rate: number
  canvasRef: RefObject<HTMLDivElement>
  boardRef: MutableRefObject<MonitorBoard | undefined>
  zoomOutputRef: RefObject<HTMLOutputElement>
  genericTooltipRef: RefObject<HTMLDivElement>
  lastHoverIdentityRef: MutableRefObject<string>
  pendingPostMountRef: MutableRefObject<PendingPostMountTarget | null>
  simDrill: ReturnType<typeof usePreviewSimulationDrill>
  onDrilldown: (link: PageLink) => void
  select: (item: PreviewSelection) => void
  selection: PreviewSelection
  setSelection: Dispatch<SetStateAction<PreviewSelection>>
  batchFocus: { ids: ReadonlySet<string>; label: string } | null
  setBatchFocus: Dispatch<SetStateAction<{ ids: ReadonlySet<string>; label: string } | null>>
  setLocation: Dispatch<SetStateAction<MapLocation | undefined>>
  setHoverInfo: Dispatch<SetStateAction<HoverPreviewInfo | undefined>>
  setCoLocated: Dispatch<SetStateAction<CoLocatedState | undefined>>
  setKey: Dispatch<SetStateAction<number>>
  setTab: Dispatch<SetStateAction<PreviewTab>>
  setSide: (open: boolean) => void
  setMobileSheetExpanded: Dispatch<SetStateAction<boolean>>
}

export function usePreviewBoardLifecycle({
  activeDrawing,
  runtime,
  live,
  heatStation,
  gridMap,
  gridMeta,
  gridDimension,
  gridTheme,
  show220Lines,
  full220Flow,
  showLabels,
  activeGridLabelEntries,
  grid25DBundle,
  is25DPreview,
  theme,
  followCanvasTheme,
  sessionRouting,
  motion,
  rate,
  canvasRef,
  boardRef,
  zoomOutputRef,
  genericTooltipRef,
  lastHoverIdentityRef,
  pendingPostMountRef,
  simDrill,
  onDrilldown,
  select,
  selection,
  setSelection,
  batchFocus,
  setBatchFocus,
  setLocation,
  setHoverInfo,
  setCoLocated,
  setKey,
  setTab,
  setSide,
  setMobileSheetExpanded
}: UsePreviewBoardLifecycleParams) {
  const { project } = activeDrawing
  const [activeBoard, setActiveBoard] = useState<MonitorBoard | null>(null)
  const [zoom, setZoom] = useState(1)
  const zoomSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [boundsLimited, setBoundsLimited] = useState(() => getPreviewBoundsLimit())
  const boundsLimitedRef = useRef(boundsLimited); boundsLimitedRef.current = boundsLimited
  const motionRef = useRef(motion); motionRef.current = motion
  const rateRef = useRef(rate); rateRef.current = rate

  useEffect(() => () => {
    if (zoomSyncTimerRef.current !== null) clearTimeout(zoomSyncTimerRef.current)
  }, [])

  const handleCanvasControlAction = useCallback(
    (pointId: string, mode: 'on' | 'off' | 'toggle') => {
      const currentVal = runtime.getSnapshot().samples[pointId]?.value
      runtime.override(pointId, mode === 'on' ? true : mode === 'off' ? false : !currentVal)
    },
    [runtime]
  )

  const handleZoomChanged = useCallback((nextZoom: number) => {
    const pctText = `${Math.round(nextZoom * 100)}%`
    if (zoomOutputRef.current && zoomOutputRef.current.textContent !== pctText) {
      zoomOutputRef.current.textContent = pctText
    }
    if (zoomSyncTimerRef.current !== null) clearTimeout(zoomSyncTimerRef.current)
    zoomSyncTimerRef.current = setTimeout(() => {
      zoomSyncTimerRef.current = null
      setZoom(prev => (Math.round(prev * 100) === Math.round(nextZoom * 100) ? prev : nextZoom))
    }, 120)
  }, [zoomOutputRef])

  const handleBoardHover = useCallback(
    (info?: HoverPreviewInfo) => {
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
    },
    [gridMap, genericTooltipRef, lastHoverIdentityRef, setHoverInfo]
  )

  const handleToggleBoundsLimit = useCallback(() => {
    setBoundsLimited(prev => {
      const next = !prev
      setPreviewBoundsLimit(next)
      boardRef.current?.setBoundsLimitEnabled(next)
      return next
    })
  }, [boardRef])

  useLayoutEffect(() => {
    runtime.start()
    if (heatStation) runtime.prewarmHistory(36, 900)
    return () => runtime.stop()
  }, [runtime, heatStation])

  const boardThemeProfile = useMemo(
    () => resolveCanvasThemeProfile(project.background, theme, followCanvasTheme && !gridMap && !is25DPreview),
    [project.background, theme, followCanvasTheme, gridMap, is25DPreview]
  )
  const boardThemeProfileRef = useRef(boardThemeProfile); boardThemeProfileRef.current = boardThemeProfile

  const {
    setTicketMobileExpanded,
    handleTopologySwitchClick,
    dismissSwitchPopover,
    topologyGraph,
    topologyGraphRef,
    topologyResult,
    topologyResultRef
  } = simDrill

  const handlePinchStart = useCallback(() => {
    setMobileSheetExpanded(false)
    setTicketMobileExpanded(false)
  }, [setMobileSheetExpanded, setTicketMobileExpanded])

  useLayoutEffect(() => {
    const viewport = new MonitorBoard(
      canvasRef.current!,
      activeDrawing,
      select,
      handleZoomChanged,
      setLocation,
      sessionRouting,
      handleBoardHover,
      setCoLocated,
      handleCanvasControlAction,
      boundsLimitedRef.current,
      onDrilldown,
      handleTopologySwitchClick as (payload: TopologySwitchClickPayload) => void,
      dismissSwitchPopover,
      handlePinchStart
    )
    viewport.setCanvasThemeProfile(boardThemeProfileRef.current)
    boardRef.current = viewport
    setActiveBoard(viewport)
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
        setSide(window.innerWidth >= 850 || gridMap)
      } else {
        const entry = pending.entry
        const pointId = entry.bindings[0]?.pointId
        viewport.focusObjectById(entry.uuid, entry.entityId, pointId, 0.9, false)
        setBatchFocus(null)
        if (entry.entityId) {
          setSelection({ entityId: entry.entityId, pointId })
          setKey(value => value + 1)
          if (window.innerWidth >= 850 || gridMap) { setTab('values'); setSide(true) }
        }
        if (window.innerWidth < 850 && !gridMap) setSide(false)
      }
    }
    return () => {
      viewport.destroy()
      if (boardRef.current === viewport) boardRef.current = undefined
      setActiveBoard(prev => (prev === viewport ? null : prev))
    }
  }, [
    activeDrawing,
    runtime,
    select,
    handleZoomChanged,
    sessionRouting,
    handleBoardHover,
    handleCanvasControlAction,
    onDrilldown,
    handleTopologySwitchClick,
    dismissSwitchPopover,
    topologyGraphRef,
    topologyResultRef,
    handlePinchStart,
    gridMap,
    setSide,
    canvasRef,
    boardRef,
    pendingPostMountRef,
    setBatchFocus,
    setCoLocated,
    setKey,
    setLocation,
    setSelection,
    setTab
  ])

  useLayoutEffect(() => { boardRef.current?.setCanvasThemeProfile(boardThemeProfile) }, [boardRef, boardThemeProfile])
  useLayoutEffect(() => {
    boardRef.current?.setTopologySimulation(topologyGraph, topologyResult)
  }, [boardRef, activeDrawing, topologyGraph, topologyResult])

  const gridThemeRef = useRef(gridTheme); gridThemeRef.current = gridTheme
  const show220Ref = useRef(show220Lines); show220Ref.current = show220Lines
  const full220Ref = useRef(full220Flow); full220Ref.current = full220Flow
  const showLabelsRef = useRef(showLabels); showLabelsRef.current = showLabels
  const selectionRef = useRef(selection); selectionRef.current = selection

  const activeFocusInfo = useMemo(() => {
    if (!gridMap || !gridMeta) return { ids: null as ReadonlySet<string> | null, label: '', count: 0 }
    if (batchFocus) return { ids: batchFocus.ids, label: batchFocus.label, count: batchFocus.ids.size }
    if (selection.entityId) {
      const hop = gridMeta.oneHopByEntityId.get(selection.entityId) ?? new Set([selection.entityId])
      const entity = project.entities.find(e => e.id === selection.entityId)
      return { ids: hop, label: entity ? `${entity.name} · 一度拓扑` : '一度拓扑聚焦', count: hop.size }
    }
    return { ids: null, label: '', count: 0 }
  }, [gridMap, gridMeta, batchFocus, selection.entityId, project.entities])
  const activeFocusIdsRef = useRef(activeFocusInfo.ids); activeFocusIdsRef.current = activeFocusInfo.ids

  useEffect(() => {
    if (!gridMap || !gridMeta || !activeGridLabelEntries || !boardRef.current) return
    const currentBoard = boardRef.current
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
  }, [gridMap, gridMeta, activeDrawing, activeGridLabelEntries, grid25DBundle, boardRef])

  useEffect(() => {
    if (gridMap) boardRef.current?.setFocusEntities(activeFocusInfo.ids)
  }, [gridMap, activeFocusInfo.ids, boardRef])

  useEffect(() => { boardRef.current?.update(live, motion, rate) }, [boardRef, activeDrawing, live, motion, rate])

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
    return 0.299 * r + 0.587 * g + 0.114 * b < 110
  }, [mapBackground])

  return {
    activeBoard,
    zoom,
    boundsLimited,
    handleToggleBoundsLimit,
    activeFocusInfo,
    mapBackground,
    isDarkMap
  }
}
