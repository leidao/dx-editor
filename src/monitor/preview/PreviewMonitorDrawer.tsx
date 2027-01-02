import type { GridNodeMapMeta, TideRegimeKey } from '#core/plugins/gridNodeMapPlugin'
import { RightOutlined } from '@ant-design/icons'
import type { Project, RuntimeSnapshot } from '../model'
import type { MonitorRuntime } from '../runtime'
import { Alarms, type InterlockLogEntry, Sources } from './Events'
import type { PreviewTab } from './previewHelpers'
import type { PreviewSelection } from './targets'
import Telemetry from './Telemetry'

export interface PreviewMonitorDrawerProps {
  project: Project
  live: RuntimeSnapshot
  runtime: MonitorRuntime
  labels: Map<string, string>
  locate: (
    entityId: string,
    pointId?: string,
    step?: number,
    intent?: 'study' | 'follow' | 'grid'
  ) => void
  tab: PreviewTab
  lastTelemetrySubTab: 'values' | 'alarms'
  mobileSheetExpanded: boolean
  alarmCount: number
  onlineCount: number
  sourceSummaryLabel: string
  interlockLogs: InterlockLogEntry[]
  telemetryKey: number
  selection: PreviewSelection
  gridMap: boolean
  gridMeta?: GridNodeMapMeta
  gridRegime: TideRegimeKey
  selectedDrilldown?: { targetPageName: string; onEnter: () => void }
  onShowTab: (next: PreviewTab, expandSheet?: boolean) => void
  onToggleMobileSheet: () => void
  onCloseDrawer: () => void
  onClearSelection: () => void
  onRegimeChange: (next: TideRegimeKey) => void
  onLocateTicketSwitch: (targetRef: string) => void
  onClearInterlockLogs: () => void
}

export default function PreviewMonitorDrawer({
  project,
  live,
  runtime,
  labels,
  locate,
  tab,
  lastTelemetrySubTab,
  mobileSheetExpanded,
  alarmCount,
  onlineCount,
  sourceSummaryLabel,
  interlockLogs,
  telemetryKey,
  selection,
  gridMap,
  gridMeta,
  gridRegime,
  selectedDrilldown,
  onShowTab,
  onToggleMobileSheet,
  onCloseDrawer,
  onClearSelection,
  onRegimeChange,
  onLocateTicketSwitch,
  onClearInterlockLogs
}: PreviewMonitorDrawerProps) {
  const panel = { project, live, runtime, locate, labels }

  return (
    <aside className={`dx-live ${mobileSheetExpanded ? 'is-sheet-expanded' : 'is-sheet-peek'}`}>
      <nav aria-label="监控抽屉分页">
        <button
          type="button"
          data-testid="drawer-tab-telemetry-alarms"
          aria-pressed={tab !== 'sources'}
          onClick={() => onShowTab(lastTelemetrySubTab, true)}
        >
          实时测点与告警
          {alarmCount > 0 && <em>{alarmCount}</em>}
          {alarmCount === 0 && interlockLogs.length > 0 && (
            <span className="dx-live-interlock-badge" data-testid="interlock-log-badge">
              {interlockLogs.length}
            </span>
          )}
        </button>
        <button
          type="button"
          data-testid="drawer-tab-sources"
          aria-pressed={tab === 'sources'}
          onClick={() => onShowTab('sources', true)}
        >
          <i className={onlineCount > 0 ? 'active' : ''} aria-hidden="true" />
          数据源状态
        </button>
        <button
          type="button"
          className="dx-sheet-expand-btn"
          aria-label={mobileSheetExpanded ? '收起' : '详情'}
          title={mobileSheetExpanded ? '收起为底部紧凑矮栏' : '展开完整监视详情'}
          data-testid="live-sheet-toggle"
          onClick={onToggleMobileSheet}
        >
          {mobileSheetExpanded ? '收起 ▼' : '详情 ▲'}
        </button>
        <button
          className="dx-close-panel"
          aria-label="关闭面板"
          title="关闭面板"
          onClick={onCloseDrawer}
        >
          <RightOutlined aria-hidden />
        </button>
      </nav>
      {tab !== 'sources' && (
        <div className="dx-live-subtabs" role="group" aria-label="测点与告警切换">
          <button
            type="button"
            data-testid="drawer-subtab-values"
            aria-pressed={tab === 'values'}
            onClick={() => onShowTab('values', true)}
          >
            实时数据
          </button>
          <button
            type="button"
            data-testid="drawer-subtab-alarms"
            aria-label={`${alarmCount} 告警`}
            aria-pressed={tab === 'alarms'}
            onClick={() => onShowTab('alarms', true)}
          >
            <span>{alarmCount} 告警</span>
            {alarmCount === 0 && interlockLogs.length > 0 && (
              <span className="dx-live-interlock-badge">{interlockLogs.length}</span>
            )}
          </button>
        </div>
      )}
      {tab === 'values' && (
        <Telemetry
          {...panel}
          key={telemetryKey}
          selected={selection.entityId}
          clear={onClearSelection}
          focusPoint={selection.pointId}
          relatedPoints={selection.relatedPoints}
          gridMeta={gridMap ? gridMeta : undefined}
          gridRegime={gridMap ? gridRegime : undefined}
          onGridRegimeChange={gridMap ? onRegimeChange : undefined}
          onGridFlyTo={gridMap ? eid => locate(eid, undefined, 0, 'grid') : undefined}
          drilldown={selectedDrilldown}
        />
      )}
      {tab === 'alarms' && (
        <Alarms
          {...panel}
          interlockLogs={interlockLogs}
          onLocateSwitch={onLocateTicketSwitch}
          onClearInterlockLogs={onClearInterlockLogs}
        />
      )}
      {tab === 'sources' && (
        <>
          <div className="dx-live-source-summary" data-testid="drawer-source-summary">
            <i className={onlineCount > 0 ? 'active' : ''} aria-hidden="true" />
            <span>{sourceSummaryLabel}</span>
          </div>
          <Sources {...panel} />
        </>
      )}
    </aside>
  )
}
