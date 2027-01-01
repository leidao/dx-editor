import type { SwitchingTicket } from '#core/interlock/ticketTypes'

export const TICKET_CJ_110KV_TRANSFER: SwitchingTicket = Object.freeze({
  id: 'cj-110kv-loop-transfer',
  name: '110kV 进线故障母联转供票',
  scenario: 'chengjiang',
  description:
    '江北线计划检修或异常前不停电倒负荷：先合 110kV 母联分段 QF100 并列合环，再断开 110kV 江北线进线断路器 QF101 由南岭线转供全站。',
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

export const TICKET_CJ_T1_COLD_STANDBY: SwitchingTicket = Object.freeze({
  id: 'cj-t1-cold-standby',
  name: '1 号主变停电转冷备用票',
  scenario: 'chengjiang',
  description:
    '先合 10kV 分段断路器 QF900 转移低压母线负荷，再按从负荷侧到电源侧规程依次断开 1 号主变低压侧 QF901、中压侧 QF301、高压侧 QF111。',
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

export const TICKET_10KV_OUTAGE_GROUNDING: SwitchingTicket = Object.freeze({
  id: 'bay10kv-outage-grounding',
  name: '10kV 馈线停电挂地线检修票',
  scenario: 'interlock-10kv',
  description:
    '标准 10kV 馈线由运行转检修：先分断路器 QF1 切断负荷电流，再遵循“先拉负荷侧 QS2、后拉电源侧 QS1”隔离电源，验明无电后合上线路接地刀闸 QSG1。',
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

export const TICKET_10KV_RESTORE_POWER: SwitchingTicket = Object.freeze({
  id: 'bay10kv-restore-power',
  name: '10kV 馈线拆地线恢复送电票',
  scenario: 'interlock-10kv',
  description:
    '标准 10kV 馈线由检修恢复运行送电：先拉开接地刀闸 QSG1 解除接地，再遵循“先合电源侧 QS1、后合负荷侧 QS2”合好两侧刀闸，最后合上断路器 QF1 送电。',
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
