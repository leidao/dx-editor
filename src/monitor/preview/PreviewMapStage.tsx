import type {
  GridNodeMapMeta,
  GridPresetKey,
  TideRegimeKey
} from '#core/plugins/gridNodeMapPlugin'
import LazyChunkBoundary, { lazyRecoverable } from '@/shared/components/LazyChunkBoundary'
import type { InkMarkupHandle } from '@/shared/overlays/InkMarkupSession'
import type { MessageInstance } from 'antd/es/message/interface'
import type { MutableRefObject, RefObject } from 'react'

const MinimapFloatingCard = lazyRecoverable(() => import('@/shared/overlays/MinimapFloatingCard'))
const InkMarkupSession = lazyRecoverable(() => import('@/shared/overlays/InkMarkupSession'))
import StudyBar from '../chengjiang/StudyBar'
import HeatStudyBar, { type HeatViewDimension } from '../heatStation/HeatStudyBar'
import { heatStationSampler, type HeatScenarioKey } from '../heatStation/plant'
import type { Drawing, DrawingPage, RuntimeSnapshot } from '../model'
import type { MonitorRuntime } from '../runtime'
import type { DeviceTagEntry } from '../tagSearch'
import type { CoLocatedState, HoverPreviewInfo, MapLocation, MonitorBoard } from './board'
import GridOverlay from './GridOverlay'
import GridStudyBar from './GridStudyBar'
import PlaybackBar from './PlaybackBar'
import type { GenericHoverSummary } from './previewHelpers'
import PreviewPageNav from './PreviewPageNav'
import {
  PreviewFloatingCards,
  PreviewMapTools,
  PreviewTopologyBanners
} from './PreviewStageOverlays'
import SwitchingTicketPanel from './SwitchingTicketPanel'
import type { usePreviewNavigation } from './usePreviewNavigation'
import type { usePreviewSimulationDrill } from './usePreviewSimulationDrill'

export interface PreviewMapStageProps {
  activeDrawing: Drawing
  runtime: MonitorRuntime
  live: RuntimeSnapshot
  message: MessageInstance
  activeBoard: MonitorBoard | null
  boardRef: MutableRefObject<MonitorBoard | undefined>
  canvasRef: RefObject<HTMLDivElement>
  zoomOutputRef: RefObject<HTMLOutputElement>
  genericTooltipRef: RefObject<HTMLDivElement>
  pageNavRef: RefObject<HTMLDivElement>
  followingStudyRef: MutableRefObject<boolean>
  simDrill: ReturnType<typeof usePreviewSimulationDrill>
  nav: ReturnType<typeof usePreviewNavigation>
  study: boolean
  cjDimension: '2d' | '25d'
  onCjDimensionChange: (next: '2d' | '25d') => void
  heatStation: boolean
  heatScenario: HeatScenarioKey
  heatDimension: HeatViewDimension
  onHeatScenarioChange: (next: HeatScenarioKey) => void
  onHeatDimensionChange: (next: HeatViewDimension) => void
  gridMap: boolean
  gridMeta?: GridNodeMapMeta
  gridRegime: TideRegimeKey
  gridPreset: GridPresetKey
  gridDimension: '2d' | '25d'
  gridTheme: 'dark' | 'light'
  show220Lines: boolean
  full220Flow: boolean
  showLabels: boolean
  onRegimeChange: (next: TideRegimeKey) => void
  onPresetChange: (next: GridPresetKey) => void
  onToggle220Lines: () => void
  onToggleFull220Flow: () => void
  onToggleLabels: () => void
  onToggleGridTheme: () => void
  multiPage: boolean
  pages: DrawingPage[]
  pageById: ReadonlyMap<string, DrawingPage>
  currentPage?: DrawingPage
  currentPageId: string
  navStack: string[]
  pageMenuOpen: boolean
  onTogglePageMenu: () => void
  searchEntries: DeviceTagEntry[]
  hoverInfo?: HoverPreviewInfo
  genericHoverSummary?: GenericHoverSummary
  coLocated?: CoLocatedState
  activeFocusInfo: { ids: ReadonlySet<string> | null; label: string; count: number }
  onBatchHighlight: (entityIds: string[], label: string) => void
  onClearFocus: () => void
  onFitWindow: () => void
  mapBackground: string
  isDarkMap: boolean
  isLightFramedDarkStage: boolean
  location?: MapLocation
  targetLabel?: { title: string; source?: string }
  zoom: number
  boundsLimited: boolean
  onToggleBoundsLimit: () => void
  rate: number
  onRateChange: (rate: number) => void
  motion: boolean
  onToggleMotion: () => void
  sideOpen: boolean
  onToggleDrawer: () => void
  isDesktopOverlay: boolean
  minimapOpen: boolean
  onToggleMinimap: () => void
  onCloseMinimap: () => void
  inkMounted: boolean
  inkActive: boolean
  inkHandleRef: MutableRefObject<InkMarkupHandle | null>
  onInkStrokeCountChange: (count: number) => void
  onExitInkActive: () => void
}

export default function PreviewMapStage({
  activeDrawing,
  runtime,
  live,
  message,
  activeBoard,
  boardRef,
  canvasRef,
  zoomOutputRef,
  genericTooltipRef,
  pageNavRef,
  followingStudyRef,
  simDrill,
  nav,
  study,
  cjDimension,
  onCjDimensionChange,
  heatStation,
  heatScenario,
  heatDimension,
  onHeatScenarioChange,
  onHeatDimensionChange,
  gridMap,
  gridMeta,
  gridRegime,
  gridPreset,
  gridDimension,
  gridTheme,
  show220Lines,
  full220Flow,
  showLabels,
  onRegimeChange,
  onPresetChange,
  onToggle220Lines,
  onToggleFull220Flow,
  onToggleLabels,
  onToggleGridTheme,
  multiPage,
  pages,
  pageById,
  currentPage,
  currentPageId,
  navStack,
  pageMenuOpen,
  onTogglePageMenu,
  searchEntries,
  hoverInfo,
  genericHoverSummary,
  coLocated,
  activeFocusInfo,
  onBatchHighlight,
  onClearFocus,
  onFitWindow,
  mapBackground,
  isDarkMap,
  isLightFramedDarkStage,
  location,
  targetLabel,
  zoom,
  boundsLimited,
  onToggleBoundsLimit,
  rate,
  onRateChange,
  motion,
  onToggleMotion,
  sideOpen,
  onToggleDrawer,
  isDesktopOverlay,
  minimapOpen,
  onToggleMinimap,
  onCloseMinimap,
  inkMounted,
  inkActive,
  inkHandleRef,
  onInkStrokeCountChange,
  onExitInkActive
}: PreviewMapStageProps) {
  const { project } = activeDrawing
  return (
    <div
      className={`dx-run-map${gridMap && gridDimension === '25d' ? ' is-grid-25d' : ''}${gridMap && gridTheme === 'dark' ? ' is-grid-dark' : ''}${isLightFramedDarkStage ? ' is-light-framed-dark' : ''}`}
      style={{ backgroundColor: isLightFramedDarkStage ? undefined : mapBackground }}
    >
      {study && (
        <StudyBar
          runtime={runtime}
          points={project.points}
          live={live}
          dimension={cjDimension}
          onModeChange={simDrill.handleStudyModeChange}
          onDimensionChange={onCjDimensionChange}
          showArea={(ids, panelId) => {
            if (!ids.length && !panelId) boardRef.current?.fit()
            else if (
              !boardRef.current?.fitArea(node =>
                panelId
                  ? node.uuid === panelId
                  : Boolean(node.userData.entityId && ids.includes(node.userData.entityId))
              )
            ) {
              message.info('该分区没有可见图形')
            }
          }}
          onFocus={(id, follow) => {
            if (follow && (!followingStudyRef.current || !boardRef.current?.hasPinnedTarget)) return
            const point = project.points.find(p => p.id === id)
            if (point) nav.locate(point.entityId, point.id, 0, follow ? 'follow' : 'study')
          }}
        />
      )}
      {heatStation && (
        <HeatStudyBar
          scenario={heatScenario}
          dimension={heatDimension}
          hasOverrides={Object.keys(live.overrides).length > 0}
          onScenarioChange={onHeatScenarioChange}
          onDimensionChange={onHeatDimensionChange}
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
          onRegimeChange={onRegimeChange}
          onPresetChange={onPresetChange}
          onDimensionChange={nav.handleGridDimensionChange}
          onToggle220Lines={onToggle220Lines}
          onToggleFull220Flow={onToggleFull220Flow}
          onToggleLabels={onToggleLabels}
          onToggleTheme={onToggleGridTheme}
          onLocateEntity={eid => nav.locate(eid, undefined, 0, 'grid')}
        />
      )}
      <div className="dx-run-stage">
        {multiPage && currentPage && (
          <PreviewPageNav
            pages={pages}
            pageById={pageById}
            currentPage={currentPage}
            navStack={navStack}
            pageMenuOpen={pageMenuOpen}
            pageNavRef={pageNavRef}
            onToggleMenu={onTogglePageMenu}
            onNavigateBack={nav.handleNavigateBack}
            onNavigateToCrumb={nav.handleNavigateToCrumb}
            onDirectPageSelect={nav.handleDirectPageSelect}
          />
        )}
        {simDrill.ticketActive && (
          <SwitchingTicketPanel
            tickets={simDrill.applicableTickets}
            ticketState={simDrill.ticketState}
            desktopCollapsed={simDrill.ticketDesktopCollapsed}
            mobileExpanded={simDrill.ticketMobileExpanded}
            hasPageNav={Boolean(multiPage && currentPage)}
            onSelectTicket={simDrill.handleSelectTicket}
            onLocateSwitch={simDrill.handleLocateTicketSwitch}
            onRestart={simDrill.handleRestartTicket}
            onToggleDesktopCollapse={() => simDrill.setTicketDesktopCollapsed(prev => !prev)}
            onToggleMobileExpand={() => simDrill.setTicketMobileExpanded(prev => !prev)}
            onClose={simDrill.handleCloseTicket}
          />
        )}
        <PreviewTopologyBanners
          topologySimActive={simDrill.topologySimActive}
          ticketActive={simDrill.ticketActive}
          hasPageNav={Boolean(multiPage && currentPage)}
          interlockBanner={simDrill.interlockBanner}
          loopConfirmBanner={simDrill.loopConfirmBanner}
          topologyResult={simDrill.topologyResult}
          onTempDisableFivePrevention={simDrill.handleTempDisableFivePrevention}
          onClearInterlockBanners={simDrill.clearInterlockBanners}
          onCancelLoopClose={simDrill.handleCancelLoopClose}
          onConfirmLoopClose={simDrill.handleConfirmLoopClose}
        />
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
            onSelectEntry={nav.locateFromSearch}
            onBatchHighlight={onBatchHighlight}
            onClearFocus={onClearFocus}
            onSelectCoLocated={idx => {
              if (coLocated) boardRef.current?.selectCandidateAt(idx, coLocated.entities)
            }}
          />
        )}
        <div className="dx-run-canvas" ref={canvasRef} aria-label="只读单线图" />
        {isDesktopOverlay && (inkMounted || inkActive) && (
          <LazyChunkBoundary onError={onExitInkActive}>
            <InkMarkupSession
              scene={activeBoard}
              active={inkActive}
              handleRef={inkHandleRef}
              onStrokeCountChange={onInkStrokeCountChange}
              onExitActive={onExitInkActive}
            />
          </LazyChunkBoundary>
        )}
        {isDesktopOverlay && minimapOpen && (
          <LazyChunkBoundary onError={onCloseMinimap}>
            <MinimapFloatingCard
              scene={activeBoard}
              viewportController={activeBoard?.controls}
              isDarkSurface={isDarkMap}
              onNavigate={() => {
                if (activeBoard) {
                  activeBoard.fitToWindow = false
                  activeBoard.pinned = false
                }
              }}
              onClose={onCloseMinimap}
            />
          </LazyChunkBoundary>
        )}
        {gridMap && gridDimension === '25d' && (
          <div className="dx-grid-25d-legend" aria-hidden="true">
            <span className="dx-25d-chip is-flyline">
              <i />高空光弧飞线 (特高压/直流/跨江)
            </span>
            <span className="dx-25d-chip is-gas">
              <i />29座燃机动态功率光柱
            </span>
            <span className="dx-25d-chip is-conv">
              <i />换流站全息信标
            </span>
            <span className="dx-25d-chip is-wind">
              <i />海上风电旋转集群
            </span>
          </div>
        )}
      </div>
      <PreviewFloatingCards
        gridMap={gridMap}
        hoverInfo={hoverInfo}
        genericHoverSummary={genericHoverSummary}
        genericTooltipRef={genericTooltipRef}
        isDarkMap={isDarkMap}
        topologySimActive={simDrill.topologySimActive}
        switchPopover={simDrill.switchPopover}
        switchPopoverRef={simDrill.switchPopoverRef}
        topologyResult={simDrill.topologyResult}
        pageById={pageById}
        onToggleSwitch={simDrill.toggleTopologySwitch}
        onCloseSwitchPopover={() => simDrill.setSwitchPopover(null)}
        onDrilldown={nav.handleDrilldown}
      />
      {!activeDrawing.children.length && (
        <div className="dx-empty-map">图纸为空，请返回编辑添加图元。</div>
      )}
      {simDrill.playbackActive && (
        <PlaybackBar
          key={currentPageId}
          drawing={activeDrawing}
          isRecording={simDrill.playbackRecording}
          recordedScripts={simDrill.currentRecordedScripts}
          latestRecordedId={simDrill.latestRecordedId}
          onApplyFrame={simDrill.handleApplyPlaybackFrame}
          onTimeChange={simDrill.setPlaybackSec}
          onStartRecording={simDrill.handleStartPlaybackRecording}
          onStopRecording={simDrill.handleStopPlaybackRecording}
          onClose={simDrill.handleClosePlayback}
        />
      )}
      <PreviewMapTools
        gridMap={gridMap}
        location={location}
        targetLabel={targetLabel}
        zoom={zoom}
        zoomOutputRef={zoomOutputRef}
        boundsLimited={boundsLimited}
        rate={rate}
        motion={motion}
        sideOpen={sideOpen}
        minimapOpen={isDesktopOverlay && minimapOpen}
        onStepLocation={step => location && nav.locate(location.entityId, location.pointId, step)}
        onClearBoardFocus={() => boardRef.current?.clearFocus()}
        onZoomBy={factor => boardRef.current?.zoomBy(factor)}
        onFitWindow={onFitWindow}
        onToggleMinimap={onToggleMinimap}
        onToggleBoundsLimit={onToggleBoundsLimit}
        onRateChange={onRateChange}
        onToggleMotion={onToggleMotion}
        onToggleDrawer={onToggleDrawer}
      />
    </div>
  )
}
