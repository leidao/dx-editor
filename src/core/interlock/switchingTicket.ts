import { evaluateSwitchInterlock } from '#core/interlock/interlockEngine'
import {
  BUILTIN_SWITCHING_TICKETS,
  CHENGJIANG_SWITCHING_TICKETS,
  INTERLOCK_10KV_SWITCHING_TICKETS,
  TICKET_10KV_OUTAGE_GROUNDING,
  TICKET_10KV_RESTORE_POWER,
  TICKET_CJ_110KV_TRANSFER,
  TICKET_CJ_T1_COLD_STANDBY
} from '#core/interlock/ticketPresets'
import type {
  SwitchingTicket,
  SwitchingTicketScenario,
  SwitchingTicketState,
  SwitchOperationEvent,
  TicketAdvanceOutcome,
  TicketAdvanceStatus,
  TicketExecutedRecord,
  TicketStep
} from '#core/interlock/ticketTypes'
import type { TopologyGraph, TopologySwitchMeta } from '#core/topology/energizeTypes'

export {
  BUILTIN_SWITCHING_TICKETS,
  CHENGJIANG_SWITCHING_TICKETS,
  INTERLOCK_10KV_SWITCHING_TICKETS,
  TICKET_10KV_OUTAGE_GROUNDING,
  TICKET_10KV_RESTORE_POWER,
  TICKET_CJ_110KV_TRANSFER,
  TICKET_CJ_T1_COLD_STANDBY,
  type SwitchingTicket,
  type SwitchingTicketScenario,
  type SwitchingTicketState,
  type SwitchOperationEvent,
  type TicketAdvanceOutcome,
  type TicketAdvanceStatus,
  type TicketExecutedRecord,
  type TicketStep
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function resolveTicketSwitchMeta(
  graph: TopologyGraph,
  targetRef: string
): TopologySwitchMeta | undefined {
  const key = typeof targetRef === 'string' ? targetRef.trim() : ''
  if (!key) return undefined

  const exact = graph.switches.get(key)
  if (exact) return exact

  const lowerKey = key.toLowerCase()
  const dslSuffix = `-${lowerKey}`

  for (const sw of graph._csr.switchList) {
    const lowerUuid = sw.uuid.toLowerCase()
    if (lowerUuid === lowerKey) return sw
    if (lowerUuid.startsWith('dsl-dev-') && lowerUuid.endsWith(dslSuffix)) return sw
  }

  const tokenRe = new RegExp(`(?:^|[^A-Za-z0-9])${escapeRegExp(key)}(?:$|[^A-Za-z0-9])`, 'i')
  for (const sw of graph._csr.switchList) {
    if (sw.name === key || tokenRe.test(sw.name)) return sw
  }

  return undefined
}

function buildInitialTicketSwitchStates(
  ticket: SwitchingTicket,
  graph: TopologyGraph,
  resolveBaseClosed?: (sw: TopologySwitchMeta) => boolean
): Record<string, boolean> {
  const states: Record<string, boolean> = {}
  for (const sw of graph._csr.switchList) {
    states[sw.uuid] = resolveBaseClosed ? Boolean(resolveBaseClosed(sw)) : sw.defaultClosed
  }
  for (const [rawKey, closed] of Object.entries(ticket.initialSwitchStates)) {
    const resolved = resolveTicketSwitchMeta(graph, rawKey)
    if (resolved) states[resolved.uuid] = Boolean(closed)
  }
  return states
}

export function createSwitchingTicketState(
  ticket: SwitchingTicket,
  graph: TopologyGraph,
  resolveBaseClosed?: (sw: TopologySwitchMeta) => boolean
): SwitchingTicketState {
  const initialStates = Object.freeze(buildInitialTicketSwitchStates(ticket, graph, resolveBaseClosed))
  return {
    ticket,
    graph,
    currentStepIndex: 0,
    switchStates: initialStates,
    baseSwitchStates: initialStates,
    interlockViolations: 0,
    orderMistakes: 0,
    completed: ticket.steps.length === 0,
    history: Object.freeze([])
  }
}

export function resetSwitchingTicketState(state: SwitchingTicketState): SwitchingTicketState {
  const restored = Object.freeze({ ...state.baseSwitchStates })
  return {
    ticket: state.ticket,
    graph: state.graph,
    currentStepIndex: 0,
    switchStates: restored,
    baseSwitchStates: restored,
    interlockViolations: 0,
    orderMistakes: 0,
    completed: state.ticket.steps.length === 0,
    history: Object.freeze([])
  }
}

function actionLabel(closed: boolean, switchKind: TopologySwitchMeta['switchKind']): string {
  if (switchKind === 'isolator') return closed ? '合上' : '拉开'
  if (switchKind === 'grounding') return closed ? '合上（挂接地）' : '拉开（拆接地）'
  return closed ? '合上' : '断开'
}

export function advanceSwitchingTicket(
  state: SwitchingTicketState,
  switchEvent: SwitchOperationEvent
): SwitchingTicketState {
  const { graph, ticket } = state

  if (state.completed || state.currentStepIndex >= ticket.steps.length) {
    return {
      ...state,
      completed: true,
      lastOutcome: {
        status: 'already_completed',
        stepIndex: state.currentStepIndex,
        message: `操作票《${ticket.name}》已全部执行完毕。`
      }
    }
  }

  const operated = resolveTicketSwitchMeta(graph, switchEvent.switchId)
  const expectedStep = ticket.steps[state.currentStepIndex]

  if (!operated) {
    return {
      ...state,
      lastOutcome: {
        status: 'unknown_switch',
        stepIndex: state.currentStepIndex,
        expectedStep,
        message: `未在当前拓扑图中找到开关「${switchEvent.switchId}」。`
      }
    }
  }

  const interlock = evaluateSwitchInterlock(
    graph,
    operated.uuid,
    switchEvent.nextClosed,
    sw => state.switchStates[sw.uuid] ?? sw.defaultClosed
  )

  if (interlock.verdict === 'block') {
    return {
      ...state,
      interlockViolations: state.interlockViolations + 1,
      lastOutcome: {
        status: 'interlock_blocked',
        stepIndex: state.currentStepIndex,
        interlock,
        expectedStep,
        operatedSwitch: operated,
        message: interlock.message ?? `触发电气五防闭锁，禁止操作「${operated.name}」！`
      }
    }
  }

  const expectedSwitch = resolveTicketSwitchMeta(graph, expectedStep.targetSwitchId)
  const isTargetMatch = expectedSwitch
    ? expectedSwitch.uuid === operated.uuid
    : operated.uuid === expectedStep.targetSwitchId

  if (!isTargetMatch || switchEvent.nextClosed !== expectedStep.expectedClosed) {
    const expLabel = expectedSwitch?.name ?? expectedStep.targetSwitchLabel ?? expectedStep.targetSwitchId
    const expAction = expectedSwitch
      ? actionLabel(expectedStep.expectedClosed, expectedSwitch.switchKind)
      : expectedStep.expectedClosed
        ? '合上'
        : '断开'
    const gotAction = actionLabel(switchEvent.nextClosed, operated.switchKind)

    const reason = !isTargetMatch
      ? `操作顺序错误：第 ${expectedStep.index} 步应${expAction}「${expLabel}」，实际尝试${gotAction}「${operated.name}」。`
      : `分合方向错误：第 ${expectedStep.index} 步应${expAction}「${expLabel}」，实际尝试${gotAction}。`

    return {
      ...state,
      orderMistakes: state.orderMistakes + 1,
      lastOutcome: {
        status: 'order_mistake',
        stepIndex: state.currentStepIndex,
        interlock,
        expectedStep,
        operatedSwitch: operated,
        message: reason
      }
    }
  }

  if (interlock.verdict === 'confirm' && !switchEvent.confirmed) {
    return {
      ...state,
      lastOutcome: {
        status: 'confirm_required',
        stepIndex: state.currentStepIndex,
        interlock,
        expectedStep,
        operatedSwitch: operated,
        message:
          interlock.message ??
          `合上「${operated.name}」将形成双电源合环运行，请确认同期条件后继续执行。`
      }
    }
  }

  const nextSwitchStates = Object.freeze({
    ...state.switchStates,
    [operated.uuid]: switchEvent.nextClosed
  })
  const nextIndex = state.currentStepIndex + 1
  const isDone = nextIndex >= ticket.steps.length
  const record: TicketExecutedRecord = Object.freeze({
    stepIndex: state.currentStepIndex,
    stepId: expectedStep.id,
    switchUuid: operated.uuid,
    switchName: operated.name,
    closed: switchEvent.nextClosed,
    confirmedLoop: interlock.verdict === 'confirm' && Boolean(switchEvent.confirmed),
    ...(switchEvent.timestampMs !== undefined ? { timestampMs: switchEvent.timestampMs } : {})
  })

  return {
    ...state,
    currentStepIndex: nextIndex,
    switchStates: nextSwitchStates,
    completed: isDone,
    history: Object.freeze([...state.history, record]),
    lastOutcome: {
      status: isDone ? 'ticket_completed' : 'step_passed',
      stepIndex: state.currentStepIndex,
      interlock,
      expectedStep,
      operatedSwitch: operated,
      message: isDone
        ? `第 ${expectedStep.index} 步「${expectedStep.title}」执行完成，操作票《${ticket.name}》全部步骤顺利通关！`
        : `第 ${expectedStep.index} 步「${expectedStep.title}」执行正确，请继续第 ${nextIndex + 1} 步。`
    }
  }
}

export function getSwitchingTicketById(id: string): SwitchingTicket | undefined {
  return BUILTIN_SWITCHING_TICKETS.find(item => item.id === id)
}

export function getApplicableSwitchingTickets(graph: TopologyGraph): SwitchingTicket[] {
  return BUILTIN_SWITCHING_TICKETS.filter(
    ticket =>
      ticket.steps.length > 0 &&
      ticket.steps.every(step => resolveTicketSwitchMeta(graph, step.targetSwitchId) !== undefined)
  )
}
