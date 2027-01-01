import type { SwitchInterlockResult } from '#core/interlock/interlockBfs'
import type { TopologyGraph, TopologySwitchMeta } from '#core/topology/energizeTypes'

export type SwitchingTicketScenario = 'chengjiang' | 'interlock-10kv' | 'custom'

export type TicketStep = {
  readonly id: string
  readonly index: number
  readonly title: string
  readonly targetSwitchId: string
  readonly targetSwitchLabel?: string
  readonly expectedClosed: boolean
  readonly note?: string
  readonly expectsLoopConfirm?: boolean
}

export type SwitchingTicket = {
  readonly id: string
  readonly name: string
  readonly scenario: SwitchingTicketScenario
  readonly description: string
  readonly initialSwitchStates: Readonly<Record<string, boolean>>
  readonly steps: readonly TicketStep[]
}

export type SwitchOperationEvent = {
  readonly switchId: string
  readonly nextClosed: boolean
  readonly confirmed?: boolean
  readonly timestampMs?: number
}

export type TicketAdvanceStatus =
  | 'step_passed'
  | 'ticket_completed'
  | 'interlock_blocked'
  | 'confirm_required'
  | 'order_mistake'
  | 'already_completed'
  | 'unknown_switch'

export type TicketAdvanceOutcome = {
  readonly status: TicketAdvanceStatus
  readonly message: string
  readonly stepIndex: number
  readonly interlock?: SwitchInterlockResult
  readonly expectedStep?: TicketStep
  readonly operatedSwitch?: TopologySwitchMeta
}

export type TicketExecutedRecord = {
  readonly stepIndex: number
  readonly stepId: string
  readonly switchUuid: string
  readonly switchName: string
  readonly closed: boolean
  readonly confirmedLoop: boolean
  readonly timestampMs?: number
}

export type SwitchingTicketState = {
  readonly ticket: SwitchingTicket
  readonly graph: TopologyGraph
  readonly currentStepIndex: number
  readonly switchStates: Readonly<Record<string, boolean>>
  readonly baseSwitchStates: Readonly<Record<string, boolean>>
  readonly interlockViolations: number
  readonly orderMistakes: number
  readonly completed: boolean
  readonly history: readonly TicketExecutedRecord[]
  readonly lastOutcome?: TicketAdvanceOutcome
}
