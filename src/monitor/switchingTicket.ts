import { evaluateSwitchInterlock, type SwitchInterlockResult } from './interlockEngine'
import type { TopologyGraph, TopologySwitchMeta } from './topologyEnergize'

export type SwitchingTicketScenario = 'chengjiang' | 'interlock-10kv' | 'custom'

export type TicketStep = {
  readonly id: string
  /** 1-based 步骤序号 */
  readonly index: number
  /** 唱票操作标题，例如 "断开 10kV 馈线断路器 QF1" */
  readonly title: string
  /** 目标开关标识：支持图元 UUID、DSL 节点短 ID（如 QF1/QS1/QSG1）或设备编号关键字 */
  readonly targetSwitchId: string
  /** 可选显示名称（用于清晰报错提示与二级名称匹配） */
  readonly targetSwitchLabel?: string
  /** 目标动作：true = 合闸/挂地线，false = 分闸/拉刀闸 */
  readonly expectedClosed: boolean
  /** 监护核对说明 */
  readonly note?: string
  /** 是否预期触发五防合环二次确认（R4_LOOP_CLOSE） */
  readonly expectsLoopConfirm?: boolean
}

export type SwitchingTicket = {
  readonly id: string
  readonly name: string
  readonly scenario: SwitchingTicketScenario
  readonly description: string
  /** 开票/复位时的预设开关初始分合态（key 支持图元 UUID 或 DSL 节点短 ID） */
  readonly initialSwitchStates: Readonly<Record<string, boolean>>
  readonly steps: readonly TicketStep[]
}

export type SwitchOperationEvent = {
  /** 被操作的开关 UUID 或 DSL 节点短 ID */
  readonly switchId: string
  /** 请求切换到的目标分合状态（true = 合，false = 分） */
  readonly nextClosed: boolean
  /** 对五防 R4 双电源合环提示的二次确认标记 */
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
  /** 当前待执行步骤下标（0 .. ticket.steps.length） */
  readonly currentStepIndex: number
  /** 当前演练沙盒内的全图开关实时分合态（switchUuid -> closed） */
  readonly switchStates: Readonly<Record<string, boolean>>
  /** 基准开关分合态快照（供一键复位 100% 还原开票初始现场） */
  readonly baseSwitchStates: Readonly<Record<string, boolean>>
  /** 累计触发五防红牌（block）违章次数 */
  readonly interlockViolations: number
  /** 累计操作顺序/目标/方向错误次数 */
  readonly orderMistakes: number
  /** 是否已全步通关 */
  readonly completed: boolean
  /** 已通过的步骤流水 */
  readonly history: readonly TicketExecutedRecord[]
  /** 最近一次操作推进结果 */
  readonly lastOutcome?: TicketAdvanceOutcome
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 在拓扑图中解析开关引用：
 * 1) 精确匹配 switch.uuid；
 * 2) 匹配 DSL 确定性生成的 `dsl-dev-<seq>-<targetId>` 后缀（不区分大小写）；
 * 3) 按独立词边界匹配开关名称中的设备代号（如 "QS1 母线刀闸" 匹配 "QS1"）。
 */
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
    if (lowerUuid.startsWith('dsl-dev-') && lowerUuid.endsWith(dslSuffix)) {
      return sw
    }
  }

  const tokenRe = new RegExp(`(?:^|[^A-Za-z0-9])${escapeRegExp(key)}(?:$|[^A-Za-z0-9])`, 'i')
  for (const sw of graph._csr.switchList) {
    if (sw.name === key || tokenRe.test(sw.name)) {
      return sw
    }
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
    if (resolved) {
      states[resolved.uuid] = Boolean(closed)
    }
  }
  return states
}

/**
 * 初始化一张操作票的纯内存演练状态。
 */
export function createSwitchingTicketState(
  ticket: SwitchingTicket,
  graph: TopologyGraph,
  resolveBaseClosed?: (sw: TopologySwitchMeta) => boolean
): SwitchingTicketState {
  const initialStates = Object.freeze(
    buildInitialTicketSwitchStates(ticket, graph, resolveBaseClosed)
  )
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

/**
 * 纯函数复位操作票演练状态（清零违章/跳步计数与历史，还原开票初始开关状态）。
 */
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

/**
 * 纯状态推进函数：
 * 1) 先跑电气五防 `evaluateSwitchInterlock`（若触发红牌 block，立即拦截并累计 `interlockViolations + 1`）；
 * 2) 再校对当前待执行步的目标开关与期望分合方向（不符则拒绝推进并累计 `orderMistakes + 1`）；
 * 3) 若命中双电源合环 `confirm` 且尚未传 `confirmed: true`，返回 `confirm_required` 等待操作员二次确认；
 * 4) 通过后原子更新演练开关状态并推进步序，末步完成后标记 `completed: true`。
 */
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

  // 1) 先跑五防闭锁校验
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

  // 2) 校对当前步目标开关与分合方向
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

  // 3) 双电源合环二次确认门控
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

  // 4) 当前步通过，推进状态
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

/**
 * 澄江票 1：《110kV 进线故障母联转供票》
 * 正常双电源分列运行下不停电倒负荷转供：先合 110kV 分段 QF100（确认合环），再断开江北线进线 QF101 解环。
 */
export const TICKET_CJ_110KV_TRANSFER: SwitchingTicket = Object.freeze({
  id: 'cj-110kv-loop-transfer',
  name: '110kV 进线故障母联转供票',
  scenario: 'chengjiang',
  description: '江北线计划检修或异常前不停电倒负荷：先合 110kV 母联分段 QF100 并列合环，再断开 110kV 江北线进线断路器 QF101 由南岭线转供全站。',
  initialSwitchStates: Object.freeze({
    q101: true,
    q102: true,
    q100: false,
    q900: false,
    q111: true,
    q301: true,
    q901: true,
    q112: true,
    q302: true,
    q902: true
  }),
  steps: Object.freeze([
    Object.freeze({
      id: 'cj-transfer-s1',
      index: 1,
      title: '合上 110kV 分段断路器 QF100（核对同期合环）',
      targetSwitchId: 'q100',
      targetSwitchLabel: '110 kV 分段开关 (QF100)',
      expectedClosed: true,
      expectsLoopConfirm: true,
      note: '110kV Ⅰ、Ⅱ段母线均带电，需确认合环同期条件后合上 QF100'
    }),
    Object.freeze({
      id: 'cj-transfer-s2',
      index: 2,
      title: '断开江北线 110kV 进线断路器 QF101（解环转供）',
      targetSwitchId: 'q101',
      targetSwitchLabel: '江北线进线断路器 (QF101)',
      expectedClosed: false,
      note: '断开 QF101 解除电磁合环，Ⅰ段负荷由南岭线经 QF100 持续供电'
    })
  ])
})

/**
 * 澄江票 2：《1 号主变停电转冷备用票》
 * 先合 10kV 母联 QF900 不停电转移 10kV Ⅰ段负荷，再按“先低压、中压，后高压”顺序依次断开 QF901、QF301、QF111。
 */
export const TICKET_CJ_T1_COLD_STANDBY: SwitchingTicket = Object.freeze({
  id: 'cj-t1-cold-standby',
  name: '1 号主变停电转冷备用票',
  scenario: 'chengjiang',
  description: '先合 10kV 分段断路器 QF900 转移低压母线负荷，再按从负荷侧到电源侧规程依次断开 1 号主变低压侧 QF901、中压侧 QF301、高压侧 QF111。',
  initialSwitchStates: Object.freeze({
    q101: true,
    q102: true,
    q100: false,
    q900: false,
    q111: true,
    q301: true,
    q901: true,
    q112: true,
    q302: true,
    q902: true
  }),
  steps: Object.freeze([
    Object.freeze({
      id: 'cj-t1-stop-s1',
      index: 1,
      title: '合上 10kV 分段断路器 QF900（转移 10kV Ⅰ段负荷）',
      targetSwitchId: 'q900',
      targetSwitchLabel: '10 kV 分段开关 (QF900)',
      expectedClosed: true,
      expectsLoopConfirm: true,
      note: '10kV 两段母线并列合环，准备由 2 号主变接带全部 10kV 负荷'
    }),
    Object.freeze({
      id: 'cj-t1-stop-s2',
      index: 2,
      title: '断开 1 号主变 10kV 低压侧断路器 QF901',
      targetSwitchId: 'q901',
      targetSwitchLabel: '1 号主变低压侧断路器 (QF901)',
      expectedClosed: false,
      note: '先断低压负荷侧开关解环，10kV Ⅰ段改由 QF900 转供'
    }),
    Object.freeze({
      id: 'cj-t1-stop-s3',
      index: 3,
      title: '断开 1 号主变 35kV 中压侧断路器 QF301',
      targetSwitchId: 'q301',
      targetSwitchLabel: '1 号主变中压侧断路器 (QF301)',
      expectedClosed: false,
      note: '切断 1 号主变 35kV 中压侧连接'
    }),
    Object.freeze({
      id: 'cj-t1-stop-s4',
      index: 4,
      title: '断开 1 号主变 110kV 高压侧断路器 QF111',
      targetSwitchId: 'q111',
      targetSwitchLabel: '1 号主变高压侧断路器 (QF111)',
      expectedClosed: false,
      note: '最后断开高压电源侧断路器，1 号主变本体完全退出运行转冷备用'
    })
  ])
})

/**
 * 10kV 间隔票 1：《10kV 馈线停电挂地线检修票》
 * 严格遵循“断路器 → 线路侧刀闸 → 母线侧刀闸 → 验电合线路接地刀闸”标准停电规程。
 */
export const TICKET_10KV_OUTAGE_GROUNDING: SwitchingTicket = Object.freeze({
  id: 'bay10kv-outage-grounding',
  name: '10kV 馈线停电挂地线检修票',
  scenario: 'interlock-10kv',
  description: '标准 10kV 馈线由运行转检修：先分断路器 QF1 切断负荷电流，再遵循“先拉负荷侧 QS2、后拉电源侧 QS1”隔离电源，验明无电后合上线路接地刀闸 QSG1。',
  initialSwitchStates: Object.freeze({
    QS1: true,
    QF1: true,
    QS2: true,
    QSG1: false
  }),
  steps: Object.freeze([
    Object.freeze({
      id: 'bay-stop-s1',
      index: 1,
      title: '断开 10kV 馈线断路器 QF1',
      targetSwitchId: 'QF1',
      targetSwitchLabel: 'QF1 馈线断路器',
      expectedClosed: false,
      note: '必须先由具备灭弧能力的断路器切断负荷电流'
    }),
    Object.freeze({
      id: 'bay-stop-s2',
      index: 2,
      title: '拉开线路侧隔离开关 QS2',
      targetSwitchId: 'QS2',
      targetSwitchLabel: 'QS2 线路刀闸',
      expectedClosed: false,
      note: '停电拉闸必须先拉负荷（线路）侧隔离开关'
    }),
    Object.freeze({
      id: 'bay-stop-s3',
      index: 3,
      title: '拉开母线侧隔离开关 QS1',
      targetSwitchId: 'QS1',
      targetSwitchLabel: 'QS1 母线刀闸',
      expectedClosed: false,
      note: '再拉电源（母线）侧隔离开关，形成明显可见断开点'
    }),
    Object.freeze({
      id: 'bay-stop-s4',
      index: 4,
      title: '验明线路侧无电压后，合上线路接地刀闸 QSG1',
      targetSwitchId: 'QSG1',
      targetSwitchLabel: 'QSG1 线路接地刀闸',
      expectedClosed: true,
      note: '确认两侧隔离开关均在分闸位且线路无残余电压后合接地刀闸转检修'
    })
  ])
})

/**
 * 10kV 间隔票 2：《10kV 馈线拆地线恢复送电票》
 * 严格遵循“拆接地刀闸 QSG1 → 合母线侧刀闸 QS1 → 合线路侧刀闸 QS2 → 合断路器 QF1”标准送电规程。
 */
export const TICKET_10KV_RESTORE_POWER: SwitchingTicket = Object.freeze({
  id: 'bay10kv-restore-power',
  name: '10kV 馈线拆地线恢复送电票',
  scenario: 'interlock-10kv',
  description: '标准 10kV 馈线由检修恢复运行送电：先拉开接地刀闸 QSG1 解除接地，再遵循“先合电源侧 QS1、后合负荷侧 QS2”合好两侧刀闸，最后合上断路器 QF1 送电。',
  initialSwitchStates: Object.freeze({
    QS1: false,
    QF1: false,
    QS2: false,
    QSG1: true
  }),
  steps: Object.freeze([
    Object.freeze({
      id: 'bay-start-s1',
      index: 1,
      title: '拉开线路接地刀闸 QSG1',
      targetSwitchId: 'QSG1',
      targetSwitchLabel: 'QSG1 线路接地刀闸',
      expectedClosed: false,
      note: '送电前必须首先拆除全部接地线、拉开接地刀闸'
    }),
    Object.freeze({
      id: 'bay-start-s2',
      index: 2,
      title: '合上母线侧隔离开关 QS1',
      targetSwitchId: 'QS1',
      targetSwitchLabel: 'QS1 母线刀闸',
      expectedClosed: true,
      note: '送电合闸必须先合电源（母线）侧隔离开关'
    }),
    Object.freeze({
      id: 'bay-start-s3',
      index: 3,
      title: '合上线路侧隔离开关 QS2',
      targetSwitchId: 'QS2',
      targetSwitchLabel: 'QS2 线路刀闸',
      expectedClosed: true,
      note: '再合负荷（线路）侧隔离开关（此时断路器 QF1 仍在分位，空载合闸）'
    }),
    Object.freeze({
      id: 'bay-start-s4',
      index: 4,
      title: '合上 10kV 馈线断路器 QF1 恢复送电',
      targetSwitchId: 'QF1',
      targetSwitchLabel: 'QF1 馈线断路器',
      expectedClosed: true,
      note: '最后由断路器合闸接通负荷电流，完成送电'
    })
  ])
})

export const CHENGJIANG_SWITCHING_TICKETS: readonly SwitchingTicket[] = Object.freeze([
  TICKET_CJ_110KV_TRANSFER,
  TICKET_CJ_T1_COLD_STANDBY
])

export const INTERLOCK_10KV_SWITCHING_TICKETS: readonly SwitchingTicket[] = Object.freeze([
  TICKET_10KV_OUTAGE_GROUNDING,
  TICKET_10KV_RESTORE_POWER
])

export const BUILTIN_SWITCHING_TICKETS: readonly SwitchingTicket[] = Object.freeze([
  ...CHENGJIANG_SWITCHING_TICKETS,
  ...INTERLOCK_10KV_SWITCHING_TICKETS
])

export function getSwitchingTicketById(id: string): SwitchingTicket | undefined {
  return BUILTIN_SWITCHING_TICKETS.find(item => item.id === id)
}

/**
 * 自动筛选当前页面拓扑图中所有步骤目标开关均可命中的内置示范操作票（供 T2 抽屉零配置匹配）。
 */
export function getApplicableSwitchingTickets(graph: TopologyGraph): SwitchingTicket[] {
  return BUILTIN_SWITCHING_TICKETS.filter(
    ticket =>
      ticket.steps.length > 0 &&
      ticket.steps.every(step => resolveTicketSwitchMeta(graph, step.targetSwitchId) !== undefined)
  )
}
