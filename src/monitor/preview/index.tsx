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
import {
  getCanvasFollowTheme,
  getWorkbenchTheme,
  subscribeCanvasFollowTheme,
  subscribeWorkbenchTheme
} from '@/shared/themeStore'
import { usePanel } from '@/usePanel'
import { App as AntApp } from 'antd'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { chengjiang25DDrawing } from '../chengjiang/iso25d'
import { isChengjiang, sampler } from '../chengjiang/plant'
import type { HeatViewDimension } from '../heatStation/HeatStudyBar'
import { heatStationSampler, isHeatStation, type HeatScenarioKey } from '../heatStation/plant'
import type { Drawing } from '../model'
import { getActiveDrawingPage, getAllDrawingPages, isMultiPageDrawing } from '../pages'
import type { Recording } from '../recordCsv'
import { buildMultiPageReferenceIndex } from '../references'
import { alarmState, sourceLabels } from '../rules'
import { MonitorRuntime } from '../runtime'
import { buildDeviceTagIndex, buildDrawingDeviceTagIndex } from '../tagSearch'
import TagSearchDialog from '../TagSearchDialog'
import { visitObjects } from '../validation'
import type { CoLocatedState, HoverPreviewInfo, MapLocation, MonitorBoard } from './board'
import './gridPreview.scss'
import './preview.scss'
import PreviewHeader from './PreviewHeader'
import {
  buildGenericHoverSummary,
  type PendingPostMountTarget,
  type PreviewTab
} from './previewHelpers'
import PreviewMapStage from './PreviewMapStage'
import PreviewMonitorDrawer from './PreviewMonitorDrawer'
import { PreviewDisplaySettingsModal, PreviewFooter } from './PreviewStageOverlays'
import RecordExportModal, { captureRuntimeRecord } from './RecordExport'
import type { PreviewSelection } from './targets'
import { usePreviewBoardLifecycle } from './usePreviewBoardLifecycle'
import { usePreviewKeyboardShortcuts } from './usePreviewKeyboardShortcuts'
import { usePreviewNavigation } from './usePreviewNavigation'
import { usePreviewOverlayPlugins } from './usePreviewOverlayPlugins'
import { usePreviewSimulationDrill } from './usePreviewSimulationDrill'

type PreviewProps = {
  drawing: Drawing
  onExit?: () => void
  exitLabel?: string
  routing?: PartialRoutingConfig
}

const GRID_PRESET_LABELS: Record<GridPresetKey, string> = {
  all: '全网全景',
  north: '江北电网分区',
  south: '江南电网分区',
  gasTurbine: '全网燃机集群',
  converter: '换流站与特高压通道',
  river: '长江跨江大通道',
  offshore: '沿海海上风电群'
}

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
  const gridRegimeRef = useRef<TideRegimeKey>(gridRegime); gridRegimeRef.current = gridRegime
  const [gridPreset, setGridPreset] = useState<GridPresetKey>('all')
  const [gridDimension, setGridDimension] = useState<'2d' | '25d'>('2d')
  const [gridTheme, setGridTheme] = useState<'dark' | 'light'>('light')
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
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
  const navStackRef = useRef(navStack); navStackRef.current = navStack
  const [pageMenuOpen, setPageMenuOpen] = useState(false)
  const pageNavRef = useRef<HTMLDivElement>(null)
  const pendingPostMountRef = useRef<PendingPostMountTarget | null>(null)
  const currentPage = useMemo(() => pageById.get(currentPageId) ?? pages[0], [pageById, currentPageId, pages])
  const multiPageRefs = useMemo(
    () => (multiPage ? buildMultiPageReferenceIndex(project, pages) : null),
    [multiPage, project, pages]
  )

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
      return { ...drawing, children: currentPage.children, activePageId: currentPage.id }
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
  const genericTooltipRef = useRef<HTMLDivElement>(null)
  const lastHoverIdentityRef = useRef('')

  const is25DPreview =
    (gridMap && gridDimension === '25d') ||
    (study && cjDimension === '25d') ||
    (heatStation && heatDimension === '25d')
  const topologySimSupported = !gridMap && !is25DPreview

  const clearHoverOnPopover = useCallback(() => {
    setHoverInfo(undefined)
    lastHoverIdentityRef.current = ''
  }, [])

  const simDrill = usePreviewSimulationDrill({
    activeDrawing,
    pages,
    currentPageId,
    currentPageName: currentPage?.name || project.name,
    runtime,
    live,
    boardRef: board,
    topologySimSupported,
    study,
    message,
    clearHoverOnPopover
  })

  const followingStudy = useRef(false)
  const [tab, setTab] = useState<PreviewTab>('values')
  const lastTelemetrySubTabRef = useRef<'values' | 'alarms'>('values')
  const moreMenuBtnRef = useRef<HTMLButtonElement>(null)
  const [recordSnapshot, setRecordSnapshot] = useState<Recording | undefined>()
  const recordSnapshotRef = useRef<Recording | undefined>(); recordSnapshotRef.current = recordSnapshot
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false)
  const displaySettingsOpenRef = useRef(false); displaySettingsOpenRef.current = displaySettingsOpen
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

  const show = useCallback(
    (next: PreviewTab, expandSheet = false) => {
      if (next === 'values' || next === 'alarms') lastTelemetrySubTabRef.current = next
      setTab(next)
      if (expandSheet) setMobileSheetExpanded(true)
      setSide(true)
    },
    [setSide]
  )

  const select = useCallback(
    (item: PreviewSelection) => {
      setBatchFocus(null)
      setSelection(item)
      setKey(value => value + 1)
      if (item.entityId) {
        setMobileSheetExpanded(false)
        show('values', false)
      }
    },
    [show]
  )

  const clear = useCallback(() => {
    board.current?.clearFocus()
    setBatchFocus(null)
    setGridPreset('all')
    setSelection({ entityId: '' })
  }, [])

  const nav = usePreviewNavigation({
    project, multiPage, multiPageRefs, pageById, currentPageId, setCurrentPageId,
    navStack, setNavStack, navStackRef, pageMenuOpen, setPageMenuOpen, pageNavRef,
    pendingPostMountRef, boardRef: board, gridMap, study, motion, tab, message, mountedRef,
    grid25DBuilder, setGrid25DBuilder, setGridDimension, setGridTheme, setHoverInfo,
    lastHoverIdentityRef, setCoLocated, setLocation, setBatchFocus, setSelection,
    setKey, setSide, show, select, followingStudyRef: followingStudy,
    settlePlaybackBeforePageSwitch: simDrill.settlePlaybackBeforePageSwitch
  })

  const {
    activeBoard, zoom, boundsLimited, handleToggleBoundsLimit, activeFocusInfo, mapBackground, isDarkMap
  } = usePreviewBoardLifecycle({
    activeDrawing, runtime, live, heatStation, gridMap, gridMeta, gridDimension, gridTheme,
    show220Lines, full220Flow, showLabels, activeGridLabelEntries, grid25DBundle, is25DPreview,
    theme, followCanvasTheme, sessionRouting, motion, rate, canvasRef: canvas, boardRef: board,
    zoomOutputRef, genericTooltipRef, lastHoverIdentityRef, pendingPostMountRef, simDrill,
    onDrilldown: nav.handleDrilldown, select, selection, setSelection, batchFocus, setBatchFocus,
    setLocation, setHoverInfo, setCoLocated, setKey, setTab, setSide, setMobileSheetExpanded
  })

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

  const openRecordExportModal = useCallback(() => {
    const snap = captureRuntimeRecord(runtime)
    recordSnapshotRef.current = snap
    setRecordSnapshot(snap)
  }, [runtime])

  const closeRecordExportModal = useCallback(() => {
    recordSnapshotRef.current = undefined
    setRecordSnapshot(undefined)
    moreMenuBtnRef.current?.focus()
    requestAnimationFrame(() => moreMenuBtnRef.current?.focus())
  }, [])

  const closeDisplaySettingsModal = useCallback(() => {
    displaySettingsOpenRef.current = false
    setDisplaySettingsOpen(false)
    moreMenuBtnRef.current?.focus()
    requestAnimationFrame(() => moreMenuBtnRef.current?.focus())
  }, [])

  const overlayPlugins = usePreviewOverlayPlugins({
    currentPageId,
    is25DPreview,
    message,
    onExit,
    onOpenRecordExport: openRecordExportModal
  })

  const { isFullscreen, handleToggleFullscreen } = usePreviewKeyboardShortcuts({
    onExit: overlayPlugins.handleExitPreview, runtime, message, searchOpen, setSearchOpen, pageMenuOpen, setPageMenuOpen,
    switchPopover: simDrill.switchPopover, setSwitchPopover: simDrill.setSwitchPopover,
    recordSnapshotRef, displaySettingsOpenRef, closeRecordExportModal, closeDisplaySettingsModal,
    multiPage, navStackLength: navStack.length, onNavigateBack: nav.handleNavigateBack,
    gridMap, hasGridFocus: Boolean(batchFocus || selection.entityId), onClearFocus: clear,
    inkActiveRef: overlayPlugins.inkActiveRef,
    onExitInkActive: overlayPlugins.handleExitInkActive,
    onToggleMinimap: overlayPlugins.handleToggleMinimap
  })

  const handleRegimeChange = useCallback(
    (next: TideRegimeKey) => {
      setGridRegime(next)
      if (gridMeta) runtime.setSimulation(createGridNodeMapSampler(next, gridMeta))
    },
    [gridMeta, runtime]
  )

  const handlePresetChange = useCallback(
    (nextPreset: GridPresetKey) => {
      setGridPreset(nextPreset)
      if (!gridMeta || !board.current) return
      if (nextPreset === 'all') {
        setBatchFocus(null); setSelection({ entityId: '' }); board.current.fit(motion); return
      }
      const targetSet = gridMeta.presetEntityIds[nextPreset]
      setSelection({ entityId: '' })
      if (nextPreset === 'north' || nextPreset === 'south') setBatchFocus(null)
      else setBatchFocus({ ids: targetSet, label: GRID_PRESET_LABELS[nextPreset] })
      board.current.fitArea(
        node => Boolean(node.userData?.entityId && targetSet.has(node.userData.entityId)),
        motion
      )
    },
    [gridMeta, motion]
  )

  const handleBatchHighlight = useCallback(
    (entityIds: string[], label: string) => {
      const idSet = new Set(entityIds)
      setSelection({ entityId: '' })
      setBatchFocus({ ids: idSet, label })
      board.current?.fitArea(
        node => Boolean(node.userData?.entityId && idSet.has(node.userData.entityId)),
        motion
      )
    },
    [motion]
  )

  const handleHeatScenarioChange = useCallback(
    (next: HeatScenarioKey) => {
      setHeatScenario(next)
      runtime.setSimulation(heatStationSampler(next), true)
      runtime.prewarmHistory(36, 900)
    },
    [runtime]
  )

  const handleHeatDimensionChange = useCallback((next: HeatViewDimension) => {
    setHeatDimension(next)
    board.current?.setLayerVisible('heat-view-2d', next === '2d')
    board.current?.setLayerVisible('heat-view-25d', next === '25d')
  }, [])

  const { handleDrilldown, handleGridDimensionChange } = nav
  const isLightFramedDarkStage = theme === 'light' && is25DPreview && isDarkMap
  const genericHoverSummary = useMemo(
    () => (gridMap ? undefined : buildGenericHoverSummary(hoverInfo, project, live.samples, pageById)),
    [gridMap, hoverInfo, project, live.samples, pageById]
  )
  const selectedDrilldown = useMemo(() => {
    if (!multiPage || !selection.pageLink) return undefined
    const targetPage = pageById.get(selection.pageLink.targetPageId)
    if (!targetPage || targetPage.id === currentPageId) return undefined
    const link = selection.pageLink
    return { targetPageName: targetPage.name, onEnter: () => handleDrilldown(link) }
  }, [multiPage, selection.pageLink, pageById, currentPageId, handleDrilldown])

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
  }, [study, cjDimension, runtime, heatStation, heatDimension, handleHeatDimensionChange, gridMap, gridDimension, handleGridDimensionChange])

  const handleToggleDrawer = useCallback(() => {
    if (!side) setMobileSheetExpanded(true)
    setSide(!side)
  }, [side, setSide])

  const alarms = live.alarms.filter(alarm => alarmState(alarm) === 'active')
  const good = Object.values(live.samples).filter(sample => sample.quality === 'good').length
  const simCount = project.sources.filter(source => source.kind === 'sim').length
  const online = Object.values(live.sources).filter(state => state.state === 'online').length
  const sourceSummaryLabel =
    simCount && project.sources.length === simCount
      ? '本地模拟'
      : `在线源 ${online}/${project.sources.length}`

  return (
    <div className="dx-run" role="dialog" aria-modal="true" aria-label="运行预览">
      <PreviewHeader
        projectName={project.name}
        onExit={overlayPlugins.handleExitPreview}
        exitLabel={exitLabel}
        theme={theme}
        topologySimSupported={topologySimSupported}
        topologySimActive={simDrill.topologySimActive}
        topologyResult={simDrill.topologyResult}
        fivePreventionEnabled={simDrill.fivePreventionEnabled}
        hasManualSwitchOps={simDrill.hasManualSwitchOps}
        playbackActive={simDrill.playbackActive}
        ticketActive={simDrill.ticketActive}
        inkActive={overlayPlugins.inkActive}
        isDesktopOverlay={overlayPlugins.isDesktopOverlay}
        playbackSec={simDrill.playbackSec}
        alarmCount={alarms.length}
        sideOpen={side}
        isFullscreen={isFullscreen}
        supports25D={supports25D}
        is25DPreview={is25DPreview}
        moreMenuBtnRef={moreMenuBtnRef}
        onToggleTopologySim={simDrill.handleToggleTopologySim}
        onToggleFivePrevention={simDrill.handleToggleFivePrevention}
        onResetTopologySwitches={simDrill.handleResetTopologySwitches}
        onTogglePlayback={simDrill.handleTogglePlayback}
        onToggleTicket={simDrill.handleToggleTicket}
        onToggleInkMarkup={overlayPlugins.handleToggleInkMarkup}
        onOpenSearch={() => setSearchOpen(true)}
        onToggleDrawer={handleToggleDrawer}
        onOpenRecordExport={overlayPlugins.handleOpenRecordExportWithCleanInk}
        onOpenDisplaySettings={() => {
          displaySettingsOpenRef.current = true
          setDisplaySettingsOpen(true)
        }}
        onToggleFullscreen={handleToggleFullscreen}
        onToggle25DView={handleToggle25DView}
      />
      <main className="dx-run-main">
        <PreviewMapStage
          activeDrawing={activeDrawing}
          runtime={runtime}
          live={live}
          message={message}
          activeBoard={activeBoard}
          boardRef={board}
          canvasRef={canvas}
          zoomOutputRef={zoomOutputRef}
          genericTooltipRef={genericTooltipRef}
          pageNavRef={pageNavRef}
          followingStudyRef={followingStudy}
          simDrill={simDrill}
          nav={nav}
          study={study}
          cjDimension={cjDimension}
          onCjDimensionChange={next => {
            setCjDimension(next)
            if (next === '25d') runtime.prewarmHistory(28, 1000)
          }}
          heatStation={heatStation}
          heatScenario={heatScenario}
          heatDimension={heatDimension}
          onHeatScenarioChange={handleHeatScenarioChange}
          onHeatDimensionChange={handleHeatDimensionChange}
          gridMap={gridMap}
          gridMeta={gridMeta}
          gridRegime={gridRegime}
          gridPreset={gridPreset}
          gridDimension={gridDimension}
          gridTheme={gridTheme}
          show220Lines={show220Lines}
          full220Flow={full220Flow}
          showLabels={showLabels}
          onRegimeChange={handleRegimeChange}
          onPresetChange={handlePresetChange}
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
          onToggleGridTheme={() => {
            const next = gridTheme === 'dark' ? 'light' : 'dark'
            setGridTheme(next)
            board.current?.setGridTheme(next)
          }}
          multiPage={multiPage}
          pages={pages}
          pageById={pageById}
          currentPage={currentPage}
          currentPageId={currentPageId}
          navStack={navStack}
          pageMenuOpen={pageMenuOpen}
          onTogglePageMenu={() => setPageMenuOpen(open => !open)}
          searchEntries={searchEntries}
          hoverInfo={hoverInfo}
          genericHoverSummary={genericHoverSummary}
          coLocated={coLocated}
          activeFocusInfo={activeFocusInfo}
          onBatchHighlight={handleBatchHighlight}
          onClearFocus={clear}
          onFitWindow={() => {
            setBatchFocus(null)
            setGridPreset('all')
            board.current?.fit(gridMap && motion)
          }}
          mapBackground={mapBackground}
          isDarkMap={isDarkMap}
          isLightFramedDarkStage={isLightFramedDarkStage}
          location={location}
          targetLabel={targetLabel}
          zoom={zoom}
          boundsLimited={boundsLimited}
          onToggleBoundsLimit={handleToggleBoundsLimit}
          rate={rate}
          onRateChange={setRate}
          motion={motion}
          onToggleMotion={() => setMotion(!motion)}
          sideOpen={side}
          onToggleDrawer={handleToggleDrawer}
          isDesktopOverlay={overlayPlugins.isDesktopOverlay}
          minimapOpen={overlayPlugins.minimapOpen}
          onToggleMinimap={overlayPlugins.handleToggleMinimap}
          onCloseMinimap={() => overlayPlugins.setMinimapOpen(false)}
          inkMounted={overlayPlugins.inkMounted}
          inkActive={overlayPlugins.inkActive}
          inkHandleRef={overlayPlugins.inkHandleRef}
          onInkStrokeCountChange={c => { overlayPlugins.inkStrokeCountRef.current = c }}
          onExitInkActive={overlayPlugins.handleExitInkActive}
        />
        {side && (
          <PreviewMonitorDrawer
            project={project}
            live={live}
            runtime={runtime}
            labels={labels}
            locate={nav.locate}
            tab={tab}
            lastTelemetrySubTab={lastTelemetrySubTabRef.current}
            mobileSheetExpanded={mobileSheetExpanded}
            alarmCount={alarms.length}
            onlineCount={online}
            sourceSummaryLabel={sourceSummaryLabel}
            interlockLogs={simDrill.interlockLogs}
            telemetryKey={key}
            selection={selection}
            gridMap={gridMap}
            gridMeta={gridMeta}
            gridRegime={gridRegime}
            selectedDrilldown={selectedDrilldown}
            onShowTab={show}
            onToggleMobileSheet={() => setMobileSheetExpanded(v => !v)}
            onCloseDrawer={() => setSide(false)}
            onClearSelection={clear}
            onRegimeChange={handleRegimeChange}
            onLocateTicketSwitch={simDrill.handleLocateTicketSwitch}
            onClearInterlockLogs={() => simDrill.setInterlockLogs([])}
          />
        )}
      </main>
      <PreviewFooter
        goodCount={good}
        totalPoints={project.points.length}
        overrideCount={Object.keys(live.overrides).length}
        objectCount={objectCount}
        gridMap={gridMap}
      />
      <RecordExportModal
        project={project}
        record={recordSnapshot}
        onRefresh={openRecordExportModal}
        onClose={closeRecordExportModal}
      />
      <PreviewDisplaySettingsModal
        open={displaySettingsOpen}
        boundsLimited={boundsLimited}
        motion={motion}
        rate={rate}
        onClose={closeDisplaySettingsModal}
        onToggleBoundsLimit={handleToggleBoundsLimit}
        onChangeMotion={setMotion}
        onChangeRate={setRate}
      />
      <TagSearchDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        entries={searchEntries}
        mode="viewer"
        resetKey={project.name}
        onLocate={nav.locateFromSearch}
      />
    </div>
  )
}
