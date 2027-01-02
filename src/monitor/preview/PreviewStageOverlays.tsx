import {
  BorderOutlined,
  CaretRightOutlined,
  CloseOutlined,
  ExclamationCircleFilled,
  ExpandOutlined,
  LeftOutlined,
  LockOutlined,
  MinusOutlined,
  PauseOutlined,
  PlusOutlined,
  RightOutlined,
  UnlockOutlined,
  WarningFilled
} from '@ant-design/icons'
import type { EnergizationResult } from '#core/topology/topologyEnergize'
import { MinimapToggleButton } from '@/shared/overlays/MinimapToggleButton'
import { Button, ConfigProvider, Modal, Select, Switch } from 'antd'
import { type RefObject, useEffect, useState } from 'react'
import type { DrawingPage, PageLink } from '../model'
import type { HoverPreviewInfo, MapLocation } from './board'
import {
  computeTooltipPos,
  type GenericHoverSummary,
  type InterlockBlockBannerData,
  type LoopConfirmBannerData,
  type SwitchPopoverData
} from './previewHelpers'

export function PreviewTopologyBanners({
  topologySimActive,
  ticketActive,
  hasPageNav,
  interlockBanner,
  loopConfirmBanner,
  topologyResult,
  onTempDisableFivePrevention,
  onClearInterlockBanners,
  onCancelLoopClose,
  onConfirmLoopClose
}: {
  topologySimActive: boolean
  ticketActive: boolean
  hasPageNav: boolean
  interlockBanner: InterlockBlockBannerData | null
  loopConfirmBanner: LoopConfirmBannerData | null
  topologyResult: EnergizationResult | null
  onTempDisableFivePrevention: () => void
  onClearInterlockBanners: () => void
  onCancelLoopClose: () => void
  onConfirmLoopClose: () => void
}) {
  if (!topologySimActive) return null
  return (
    <>
      {interlockBanner && (
        <div
          className={`dx-interlock-banner is-block${ticketActive ? ' is-with-ticket' : ''}${hasPageNav ? ' is-below-pagenav' : ''}`}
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
                onClick={onTempDisableFivePrevention}
              >
                临时关闭五防
              </button>
              <button
                type="button"
                className="dx-interlock-banner__close"
                data-testid="interlock-banner-close"
                aria-label="关闭五防拦截提示"
                onClick={onClearInterlockBanners}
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
      {loopConfirmBanner && (
        <div
          className={`dx-interlock-banner is-confirm${ticketActive ? ' is-with-ticket' : ''}${hasPageNav ? ' is-below-pagenav' : ''}`}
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
                onClick={onCancelLoopClose}
              >
                取消
              </button>
              <button
                type="button"
                className="dx-interlock-btn is-accept"
                data-testid="interlock-confirm-accept"
                onClick={onConfirmLoopClose}
              >
                确认合环
              </button>
            </div>
          </div>
        </div>
      )}
      {topologyResult && !topologyResult.hasSources && (
        <div
          className="dx-topo-empty-banner"
          role="status"
          data-testid="topology-no-source-banner"
        >
          当前页未检测到电源起点，可在编辑态检查器将进线图元设为「电源起点」
        </div>
      )}
    </>
  )
}

export function PreviewFloatingCards({
  gridMap,
  hoverInfo,
  genericHoverSummary,
  genericTooltipRef,
  isDarkMap,
  topologySimActive,
  switchPopover,
  switchPopoverRef,
  topologyResult,
  pageById,
  onToggleSwitch,
  onCloseSwitchPopover,
  onDrilldown
}: {
  gridMap: boolean
  hoverInfo?: HoverPreviewInfo
  genericHoverSummary?: GenericHoverSummary
  genericTooltipRef: RefObject<HTMLDivElement>
  isDarkMap: boolean
  topologySimActive: boolean
  switchPopover: SwitchPopoverData | null
  switchPopoverRef: RefObject<HTMLDivElement>
  topologyResult: EnergizationResult | null
  pageById: ReadonlyMap<string, DrawingPage>
  onToggleSwitch: (uuid: string) => void
  onCloseSwitchPopover: () => void
  onDrilldown: (link: PageLink) => void
}) {
  return (
    <>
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
                  onToggleSwitch(switchPopover.uuid)
                  onCloseSwitchPopover()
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
                  onCloseSwitchPopover()
                  onDrilldown(link)
                }}
              >
                进入子画面 ↗
              </button>
            </div>
          </div>
        )
      })()}
    </>
  )
}

export function PreviewMapTools({
  gridMap,
  location,
  targetLabel,
  zoom,
  zoomOutputRef,
  boundsLimited,
  rate,
  motion,
  sideOpen,
  minimapOpen = false,
  onStepLocation,
  onClearBoardFocus,
  onZoomBy,
  onFitWindow,
  onToggleMinimap,
  onToggleBoundsLimit,
  onRateChange,
  onToggleMotion,
  onToggleDrawer
}: {
  gridMap: boolean
  location?: MapLocation
  targetLabel?: { title: string; source?: string }
  zoom: number
  zoomOutputRef: RefObject<HTMLOutputElement>
  boundsLimited: boolean
  rate: number
  motion: boolean
  sideOpen: boolean
  minimapOpen?: boolean
  onStepLocation: (step: -1 | 1) => void
  onClearBoardFocus: () => void
  onZoomBy: (factor: number) => void
  onFitWindow: () => void
  onToggleMinimap?: () => void
  onToggleBoundsLimit: () => void
  onRateChange: (rate: number) => void
  onToggleMotion: () => void
  onToggleDrawer: () => void
}) {
  return (
    <>
      <div className="dx-map-tools">
        {!gridMap && location && targetLabel && (
          <nav className="dx-map-location" aria-label="关联图形">
            <span>
              <span title={targetLabel.title}>{targetLabel.title}</span>
              {targetLabel.source && <small title={targetLabel.source}>{targetLabel.source}</small>}
            </span>
            {location.total > 1 && (
              <>
                <button aria-label="上一个关联图形" onClick={() => onStepLocation(-1)}>
                  <LeftOutlined />
                </button>
                <output>
                  {location.index + 1} / {location.total}
                </output>
                <button aria-label="下一个关联图形" onClick={() => onStepLocation(1)}>
                  <RightOutlined />
                </button>
              </>
            )}
            <button aria-label="取消图形定位" onClick={onClearBoardFocus}>
              <CloseOutlined />
            </button>
          </nav>
        )}
        <nav className="dx-map-controls" aria-label="运行视图">
          <button title="缩小" aria-label="缩小" onClick={() => onZoomBy(0.8)}>
            <MinusOutlined />
          </button>
          <output ref={zoomOutputRef}>{Math.round(zoom * 100)}%</output>
          <button title="放大" aria-label="放大" onClick={() => onZoomBy(1.25)}>
            <PlusOutlined />
          </button>
          <button title="适合窗口" aria-label="适合窗口" onClick={onFitWindow}>
            <ExpandOutlined />
          </button>
          {onToggleMinimap && (
            <MinimapToggleButton open={minimapOpen} onToggle={onToggleMinimap} />
          )}
          <button
            type="button"
            className={`dx-bounds-btn${boundsLimited ? ' is-active' : ''}`}
            aria-pressed={boundsLimited}
            aria-label="视野范围限制"
            title={
              boundsLimited
                ? '视野限位已开启（限制最大/最小缩放并防止拖出视口，点击可切换自由漫游）'
                : '自由漫游已开启（点击恢复缩放与平移边界限制）'
            }
            onClick={onToggleBoundsLimit}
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
            onChange={val => onRateChange(Number(val))}
          />
          <button
            title={motion ? '暂停动效' : '开启动效'}
            aria-label={motion ? '暂停动效' : '开启动效'}
            onClick={onToggleMotion}
          >
            {motion ? <PauseOutlined /> : <CaretRightOutlined />}
            {motion ? '暂停动效' : '开启动效'}
          </button>
        </nav>
      </div>
      <button
        className="dx-rail-toggle"
        aria-label={sideOpen ? '收起监视面板' : '展开监视面板'}
        title={sideOpen ? '收起监视面板' : '展开监视面板'}
        onClick={onToggleDrawer}
      >
        {sideOpen ? <RightOutlined aria-hidden /> : <LeftOutlined aria-hidden />}
      </button>
    </>
  )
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

export function PreviewFooter({
  goodCount,
  totalPoints,
  overrideCount,
  objectCount,
  gridMap
}: {
  goodCount: number
  totalPoints: number
  overrideCount: number
  objectCount: number
  gridMap: boolean
}) {
  return (
    <footer className="dx-run-footer">
      <span>
        <i className={goodCount === totalPoints && goodCount ? 'active' : ''} /> 质量正常测点 {goodCount} /{' '}
        {totalPoints}
      </span>
      <span>{overrideCount} 项手动模拟</span>
      <span className="dx-run-footer-objects">
        <BorderOutlined /> {objectCount} 个图形
      </span>
      <span className="dx-run-footer-hint">
        {gridMap
          ? '单击任意燃机、厂站或线路聚焦一度拓扑，点空白或按 Esc 恢复全景'
          : '单击设备查看实时数据，拖动画布平移'}
      </span>
      <Clock />
    </footer>
  )
}

export function PreviewDisplaySettingsModal({
  open,
  boundsLimited,
  motion,
  rate,
  onClose,
  onToggleBoundsLimit,
  onChangeMotion,
  onChangeRate
}: {
  open: boolean
  boundsLimited: boolean
  motion: boolean
  rate: number
  onClose: () => void
  onToggleBoundsLimit: () => void
  onChangeMotion: (checked: boolean) => void
  onChangeRate: (rate: number) => void
}) {
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <Modal
        title="显示设置"
        open={open}
        onCancel={onClose}
        centered
        width={420}
        className="dx-preview-settings-modal"
        footer={<Button onClick={onClose}>完成</Button>}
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
              onChange={onToggleBoundsLimit}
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
              onChange={checked => onChangeMotion(checked)}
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
              onChange={val => onChangeRate(Number(val))}
            />
          </div>
        </div>
      </Modal>
    </ConfigProvider>
  )
}
