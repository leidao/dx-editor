import {
  ArrowLeftOutlined,
  BellOutlined,
  DeploymentUnitOutlined,
  DownOutlined,
  DownloadOutlined,
  EditOutlined,
  EllipsisOutlined,
  FileDoneOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  GithubOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SlidersOutlined,
  StarFilled
} from '@ant-design/icons'
import type { EnergizationResult } from '#core/topology/topologyEnergize'
import { toggleWorkbenchTheme, type WorkbenchTheme } from '@/shared/themeStore'
import { Dropdown, type MenuProps } from 'antd'
import { type RefObject, useMemo } from 'react'
import { GITHUB_REPO_URL } from '../model'

export interface PreviewHeaderProps {
  projectName: string
  onExit?: () => void
  exitLabel: string
  theme: WorkbenchTheme
  topologySimSupported: boolean
  topologySimActive: boolean
  topologyResult: EnergizationResult | null
  fivePreventionEnabled: boolean
  hasManualSwitchOps: boolean
  playbackActive: boolean
  ticketActive: boolean
  inkActive?: boolean
  isDesktopOverlay?: boolean
  playbackSec: number
  alarmCount: number
  sideOpen: boolean
  isFullscreen: boolean
  supports25D: boolean
  is25DPreview: boolean
  moreMenuBtnRef: RefObject<HTMLButtonElement>
  onToggleTopologySim: () => void
  onToggleFivePrevention: () => void
  onResetTopologySwitches: () => void
  onTogglePlayback: () => void
  onToggleTicket: () => void
  onToggleInkMarkup?: () => void
  onOpenSearch: () => void
  onToggleDrawer: () => void
  onOpenRecordExport: () => void
  onOpenDisplaySettings: () => void
  onToggleFullscreen: () => void
  onToggle25DView: () => void
}

export default function PreviewHeader({
  projectName,
  onExit,
  exitLabel,
  theme,
  topologySimSupported,
  topologySimActive,
  topologyResult,
  fivePreventionEnabled,
  hasManualSwitchOps,
  playbackActive,
  ticketActive,
  inkActive = false,
  isDesktopOverlay = true,
  playbackSec,
  alarmCount,
  sideOpen,
  isFullscreen,
  supports25D,
  is25DPreview,
  moreMenuBtnRef,
  onToggleTopologySim,
  onToggleFivePrevention,
  onResetTopologySwitches,
  onTogglePlayback,
  onToggleTicket,
  onToggleInkMarkup,
  onOpenSearch,
  onToggleDrawer,
  onOpenRecordExport,
  onOpenDisplaySettings,
  onToggleFullscreen,
  onToggle25DView
}: PreviewHeaderProps) {
  const playbackTimeText = `T+${
    Number.isInteger(Math.round(playbackSec * 10) / 10)
      ? Math.round(playbackSec)
      : playbackSec.toFixed(1)
  }s`

  const drillMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'playback',
        onClick: () => onTogglePlayback(),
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
        onClick: () => onToggleTicket(),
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
      },
      ...(isDesktopOverlay && onToggleInkMarkup
        ? [
            {
              key: 'ink-markup',
              onClick: () => onToggleInkMarkup(),
              label: (
                <span
                  className={`dx-drill-menu-option${inkActive ? ' is-active' : ''}`}
                  data-testid="ink-markup-toggle"
                  aria-pressed={inkActive}
                >
                  <span className="dx-drill-menu-option__main">
                    <EditOutlined aria-hidden />
                    <span>临时批注</span>
                  </span>
                  <span className="dx-drill-menu-option__state">
                    {inkActive ? '批注中 · 点击退出' : '纯内存手写圈画'}
                  </span>
                </span>
              )
            }
          ]
        : [])
    ],
    [onTogglePlayback, playbackActive, onToggleTicket, ticketActive, isDesktopOverlay, onToggleInkMarkup, inkActive]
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
        onClick: () => onOpenRecordExport(),
        label: <span data-testid="more-export-records">导出运行记录</span>
      },
      {
        key: 'display-settings',
        icon: <SlidersOutlined aria-hidden />,
        onClick: () => onOpenDisplaySettings(),
        label: <span data-testid="more-display-settings">显示设置</span>
      },
      {
        key: 'fullscreen',
        icon: isFullscreen ? <FullscreenExitOutlined aria-hidden /> : <FullscreenOutlined aria-hidden />,
        onClick: () => onToggleFullscreen(),
        label: <span data-testid="more-fullscreen">{isFullscreen ? '退出全屏' : '全屏'}</span>
      }
    ]

    if (supports25D) {
      items.push({
        key: 'view-25d',
        icon: <DeploymentUnitOutlined aria-hidden />,
        onClick: () => onToggle25DView(),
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
    onOpenRecordExport,
    onOpenDisplaySettings,
    isFullscreen,
    onToggleFullscreen,
    supports25D,
    is25DPreview,
    onToggle25DView
  ])

  return (
    <header
      className={`dx-run-header${playbackActive ? ' is-playback-open' : ''}${ticketActive ? ' is-ticket-open' : ''}`}
    >
      <div className="dx-run-header-left">
        <span className="dx-run-seal" aria-hidden="true">
          <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
        </span>
        {onExit && exitLabel && (
          <>
            <button
              type="button"
              className="dx-run-back"
              autoFocus
              aria-label={exitLabel}
              title={exitLabel}
              onClick={onExit}
            >
              <ArrowLeftOutlined />
              <span>{exitLabel}</span>
            </button>
            <span className="dx-run-sep" aria-hidden="true" />
          </>
        )}
        <div className="dx-run-title" title={projectName}>
          {projectName}
        </div>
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
            onClick={onToggleTopologySim}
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
            onClick={onToggleFivePrevention}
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
            onClick={onResetTopologySwitches}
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
          onClick={onOpenSearch}
        >
          <SearchOutlined />
          <span>检索</span>
        </button>
        <button
          type="button"
          data-testid="monitor-drawer-toggle"
          aria-label="监控抽屉"
          aria-pressed={sideOpen}
          title={
            alarmCount > 0
              ? `监控抽屉（${alarmCount} 条活动告警）`
              : '监控抽屉（实时测点与告警 / 数据源状态）'
          }
          onClick={onToggleDrawer}
          className={`dx-run-monitor-btn${sideOpen ? ' is-active' : ''}${alarmCount ? ' has-alarms' : ''}`}
        >
          <BellOutlined aria-hidden />
          <span className="dx-monitor-btn-label">
            监控<span className="dx-topo-label-tail">抽屉</span>
          </span>
          {alarmCount > 0 && (
            <em className="dx-run-alarm-dot" data-testid="monitor-alarm-badge">
              {alarmCount}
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
  )
}
