import {
  AimOutlined,
  CheckCircleFilled,
  CloseOutlined,
  DownOutlined,
  ExclamationCircleFilled,
  ReloadOutlined,
  SafetyCertificateOutlined,
  UpOutlined,
} from '@ant-design/icons'
import { Select } from 'antd'
import { useMemo } from 'react'
import type { SwitchingTicket, SwitchingTicketState } from '#core/interlock/switchingTicket'
import './switchingTicketPanel.scss'

export type SwitchingTicketPanelProps = {
  tickets: readonly SwitchingTicket[]
  ticketState: SwitchingTicketState | null
  desktopCollapsed: boolean
  mobileExpanded: boolean
  hasPageNav: boolean
  onSelectTicket: (ticketId: string) => void
  onLocateSwitch: (targetSwitchRef: string) => void
  onRestart: () => void
  onToggleDesktopCollapse: () => void
  onToggleMobileExpand: () => void
  onClose: () => void
}

export default function SwitchingTicketPanel({
  tickets,
  ticketState,
  desktopCollapsed,
  mobileExpanded,
  hasPageNav,
  onSelectTicket,
  onLocateSwitch,
  onRestart,
  onToggleDesktopCollapse,
  onToggleMobileExpand,
  onClose,
}: SwitchingTicketPanelProps) {
  const ticketOptions = useMemo(
    () => tickets.map((t) => ({ value: t.id, label: t.name })),
    [tickets]
  )

  if (!ticketState || tickets.length === 0) {
    return (
      <section
        className={`dx-ticket-shell${hasPageNav ? ' is-below-pagenav' : ''}`}
        data-testid="switching-ticket-panel"
        aria-label="倒闸操作票演练"
      >
        <div className="dx-ticket-card is-empty">
          <div className="dx-ticket-head">
            <span className="dx-ticket-head-title">
              <SafetyCertificateOutlined aria-hidden />
              <strong>操作票演练</strong>
            </span>
            <button
              type="button"
              className="dx-ticket-icon-btn"
              data-testid="ticket-close-btn"
              aria-label="关闭操作票"
              title="关闭操作票演练"
              onClick={onClose}
            >
              <CloseOutlined aria-hidden />
            </button>
          </div>
          <p className="dx-ticket-empty-text">当前画面暂无可演练的开关设备。</p>
        </div>
      </section>
    )
  }

  const {
    ticket,
    currentStepIndex,
    interlockViolations,
    orderMistakes,
    completed,
    lastOutcome,
  } = ticketState
  const totalSteps = ticket.steps.length
  const currentStep = !completed ? ticket.steps[currentStepIndex] : undefined

  const hasErrorOutcome =
    lastOutcome?.status === 'interlock_blocked' || lastOutcome?.status === 'order_mistake'
  const hasConfirmOutcome = lastOutcome?.status === 'confirm_required'

  const renderStepList = (idPrefix: string) => (
    <ol className="dx-ticket-steps" aria-label="操作票步骤列表">
      {ticket.steps.map((step, idx) => {
        const isDone = completed || idx < currentStepIndex
        const isCurrent = !completed && idx === currentStepIndex
        return (
          <li
            key={step.id}
            data-testid={`${idPrefix}-step-${step.index}`}
            className={`dx-ticket-step${isDone ? ' is-done' : ''}${isCurrent ? ' is-current' : ''}`}
          >
            <span className="dx-ticket-step-badge" aria-hidden="true">
              {isDone ? <CheckCircleFilled /> : step.index}
            </span>
            <div className="dx-ticket-step-body">
              <div className="dx-ticket-step-title" title={step.title}>
                {step.title}
              </div>
              {isCurrent && step.note && (
                <div className="dx-ticket-step-note">{step.note}</div>
              )}
            </div>
            <button
              type="button"
              className="dx-ticket-locate-btn"
              data-testid={`${idPrefix}-locate-${step.index}`}
              aria-label={`定位开关 ${step.targetSwitchLabel ?? step.targetSwitchId}`}
              title={`在画布居中高亮：${step.targetSwitchLabel ?? step.targetSwitchId}`}
              onClick={() => onLocateSwitch(step.targetSwitchId)}
            >
              <AimOutlined aria-hidden />
              <span>定位开关</span>
            </button>
          </li>
        )
      })}
    </ol>
  )

  const renderFeedbackAndSummary = (idPrefix: string) => (
    <>
      {hasErrorOutcome && lastOutcome && (
        <div
          className="dx-ticket-feedback is-error"
          role="alert"
          data-testid={`${idPrefix}-mistake-alert`}
        >
          <ExclamationCircleFilled aria-hidden />
          <span>{lastOutcome.message}</span>
        </div>
      )}
      {hasConfirmOutcome && lastOutcome && (
        <div
          className="dx-ticket-feedback is-confirm"
          role="status"
          data-testid={`${idPrefix}-confirm-hint`}
        >
          <ExclamationCircleFilled aria-hidden />
          <span>请在画布上方确认合环条件后完成合闸</span>
        </div>
      )}
      {completed && (
        <div
          className="dx-ticket-summary"
          role="status"
          data-testid={`${idPrefix}-summary-card`}
        >
          <div className="dx-ticket-summary-main">
            <CheckCircleFilled className="dx-ticket-summary-ico" aria-hidden />
            <div>
              <strong>操作票全部执行完成</strong>
              <div className="dx-ticket-summary-metrics">
                完成 {totalSteps}/{totalSteps} 步 · 五防违规 {interlockViolations} 次 · 顺序失误{' '}
                {orderMistakes} 次
              </div>
            </div>
          </div>
          <button
            type="button"
            className="dx-ticket-restart-btn"
            data-testid={`${idPrefix}-restart-btn`}
            onClick={onRestart}
          >
            <ReloadOutlined aria-hidden />
            <span>重新演练</span>
          </button>
        </div>
      )}
    </>
  )

  const mobileBarText = completed
    ? `已完成 ${totalSteps}/${totalSteps} 步（违规 ${interlockViolations} · 失误 ${orderMistakes}）`
    : currentStep
      ? `步骤 ${currentStep.index}/${totalSteps}：${currentStep.title}`
      : ticket.name

  return (
    <section
      className={`dx-ticket-shell${hasPageNav ? ' is-below-pagenav' : ''}`}
      data-testid="switching-ticket-panel"
      aria-label="倒闸操作票演练"
    >
      {/* 桌面端（>= 768px）：左上紧凑步骤卡（宽 308px，高 <= 340px 内部滚动）或单行折叠条 */}
      <div className="dx-ticket-desktop">
        {desktopCollapsed ? (
          <div className="dx-ticket-collapsed-bar" data-testid="ticket-collapsed-bar">
            <button
              type="button"
              className="dx-ticket-collapsed-main"
              data-testid="ticket-expand-btn"
              title="展开操作票完整步骤"
              onClick={onToggleDesktopCollapse}
            >
              <SafetyCertificateOutlined aria-hidden />
              <span className="dx-ticket-collapsed-text">{mobileBarText}</span>
              <DownOutlined aria-hidden />
            </button>
            {currentStep && (
              <button
                type="button"
                className="dx-ticket-icon-btn"
                aria-label={`定位开关 ${currentStep.targetSwitchLabel ?? currentStep.targetSwitchId}`}
                title="定位当前步目标开关"
                onClick={() => onLocateSwitch(currentStep.targetSwitchId)}
              >
                <AimOutlined aria-hidden />
              </button>
            )}
            <button
              type="button"
              className="dx-ticket-icon-btn"
              data-testid="ticket-close-btn"
              aria-label="关闭操作票"
              title="退出操作票演练并还原现场"
              onClick={onClose}
            >
              <CloseOutlined aria-hidden />
            </button>
          </div>
        ) : (
          <div className="dx-ticket-card" data-testid="ticket-desktop-card">
            <div className="dx-ticket-head">
              <div className="dx-ticket-head-title">
                <SafetyCertificateOutlined aria-hidden />
                <strong>操作票演练</strong>
                <span className={`dx-ticket-progress-pill${completed ? ' is-done' : ''}`}>
                  {completed
                    ? `已完成 ${totalSteps}/${totalSteps}`
                    : `步骤 ${Math.min(currentStepIndex + 1, totalSteps)}/${totalSteps}`}
                </span>
              </div>
              <div className="dx-ticket-head-actions">
                <button
                  type="button"
                  className="dx-ticket-icon-btn"
                  data-testid="ticket-reset-btn"
                  aria-label="重置当前操作票"
                  title="复位至开票初始状态重新演练"
                  onClick={onRestart}
                >
                  <ReloadOutlined aria-hidden />
                </button>
                <button
                  type="button"
                  className="dx-ticket-icon-btn"
                  data-testid="ticket-collapse-btn"
                  aria-label="折叠操作票"
                  title="折叠为单行当前步横条"
                  onClick={onToggleDesktopCollapse}
                >
                  <UpOutlined aria-hidden />
                </button>
                <button
                  type="button"
                  className="dx-ticket-icon-btn"
                  data-testid="ticket-close-btn"
                  aria-label="关闭操作票"
                  title="关闭操作票演练并还原进入前现场"
                  onClick={onClose}
                >
                  <CloseOutlined aria-hidden />
                </button>
              </div>
            </div>

            <div className="dx-ticket-selector-row">
              <Select
                size="small"
                className="dx-ticket-select"
                data-testid="ticket-select"
                aria-label="切换示范操作票"
                popupMatchSelectWidth={false}
                value={ticket.id}
                options={ticketOptions}
                onChange={(val) => onSelectTicket(val)}
              />
            </div>

            <div className="dx-ticket-stats-row" data-testid="ticket-stats-row">
              <span className={interlockViolations > 0 ? 'is-alert' : ''}>
                五防违规 <b data-testid="ticket-violation-count">{interlockViolations}</b>
              </span>
              <span className="dx-ticket-dot-sep" aria-hidden="true">·</span>
              <span className={orderMistakes > 0 ? 'is-warn' : ''}>
                顺序失误 <b data-testid="ticket-mistake-count">{orderMistakes}</b>
              </span>
              <span className="dx-ticket-hint-right">在画布点击开关执行</span>
            </div>

            {renderFeedbackAndSummary('ticket')}
            {renderStepList('ticket')}
          </div>
        )}
      </div>

      {/* 移动端（< 768px，含 390×844）：默认收拢为顶栏下方 >= 44px 单行当前步骤条，点开才下拉全表 */}
      <div className="dx-ticket-mobile">
        <div className="dx-ticket-mobile-bar" data-testid="ticket-mobile-bar">
          <button
            type="button"
            className="dx-ticket-mobile-trigger"
            data-testid="ticket-mobile-expand-btn"
            aria-expanded={mobileExpanded}
            title={mobileBarText}
            onClick={onToggleMobileExpand}
          >
            <span className="dx-ticket-mobile-step-text">{mobileBarText}</span>
            <span className="dx-ticket-mobile-caret" aria-hidden="true">
              {mobileExpanded ? '▴' : '▾'}
            </span>
          </button>

          {currentStep ? (
            <button
              type="button"
              className="dx-ticket-mobile-action"
              data-testid="ticket-mobile-locate-current"
              aria-label={`定位开关 ${currentStep.targetSwitchLabel ?? currentStep.targetSwitchId}`}
              onClick={() => onLocateSwitch(currentStep.targetSwitchId)}
            >
              <AimOutlined aria-hidden />
              <span>定位</span>
            </button>
          ) : (
            <button
              type="button"
              className="dx-ticket-mobile-action"
              data-testid="ticket-mobile-restart"
              aria-label="重新演练"
              onClick={onRestart}
            >
              <ReloadOutlined aria-hidden />
              <span>重演</span>
            </button>
          )}

          <button
            type="button"
            className="dx-ticket-mobile-close"
            data-testid="ticket-mobile-close"
            aria-label="关闭操作票"
            onClick={onClose}
          >
            <CloseOutlined aria-hidden />
          </button>
        </div>

        {!mobileExpanded && hasErrorOutcome && lastOutcome && (
          <div
            className="dx-ticket-mobile-inline-err"
            role="alert"
            data-testid="ticket-mobile-inline-alert"
          >
            <ExclamationCircleFilled aria-hidden />
            <span>{lastOutcome.message}</span>
          </div>
        )}

        {mobileExpanded && (
          <div
            className="dx-ticket-mobile-dropdown"
            data-testid="ticket-mobile-dropdown"
            role="region"
            aria-label="移动端操作票步骤清单"
          >
            <div className="dx-ticket-mobile-drop-head">
              <Select
                size="small"
                className="dx-ticket-select"
                aria-label="移动端切换示范操作票"
                popupMatchSelectWidth={false}
                value={ticket.id}
                options={ticketOptions}
                onChange={(val) => onSelectTicket(val)}
              />
              <button
                type="button"
                className="dx-ticket-mobile-reset-btn"
                onClick={onRestart}
              >
                <ReloadOutlined aria-hidden />
                <span>复位</span>
              </button>
            </div>
            <div className="dx-ticket-stats-row">
              <span className={interlockViolations > 0 ? 'is-alert' : ''}>
                五防违规 <b>{interlockViolations}</b>
              </span>
              <span className="dx-ticket-dot-sep" aria-hidden="true">·</span>
              <span className={orderMistakes > 0 ? 'is-warn' : ''}>
                顺序失误 <b>{orderMistakes}</b>
              </span>
            </div>
            {renderFeedbackAndSummary('ticket-mobile')}
            {renderStepList('ticket-mobile')}
          </div>
        )}
      </div>
    </section>
  )
}
