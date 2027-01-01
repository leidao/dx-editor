import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateSwitchInterlock } from '#core/interlock/interlockEngine'
import {
  advanceSwitchingTicket,
  createSwitchingTicketState,
  resetSwitchingTicketState,
  TICKET_10KV_OUTAGE_GROUNDING
} from '#core/interlock/switchingTicket'
import { buildTopologyGraph } from '#core/topology/topologyEnergize'

function build10KvFeederBay() {
  const mkSwitch = (uuid: string, name: string, symbolId: string) => ({
    tag: 'Img',
    uuid,
    name,
    userData: {
      symbolId,
      ellipseData: [
        { x: 10, y: 0 },
        { x: 10, y: 40 }
      ]
    }
  })
  const mkWire = (uuid: string, start: Record<string, unknown>, end: Record<string, unknown>) => ({
    tag: 'Line',
    uuid,
    points: [
      [0, 0],
      [0, 20]
    ],
    userData: { role: 'wire', connections: { start, end } }
  })

  return buildTopologyGraph([
    {
      tag: 'Img',
      uuid: 'src',
      name: '10kV主电源',
      userData: { symbolId: '电源', ellipseData: [{ x: 10, y: 20 }] }
    },
    {
      tag: 'Line',
      uuid: 'bus-10kv',
      name: '10kV母线',
      points: [
        [0, 50],
        [200, 50]
      ],
      userData: { role: 'busbar' }
    },
    mkSwitch('QS1', 'QS1 母线刀闸', '刀闸'),
    mkSwitch('QF1', 'QF1 馈线断路器', '断路器1'),
    mkSwitch('QS2', 'QS2 线路刀闸', '刀闸'),
    {
      tag: 'Img',
      uuid: 'QSG1',
      name: 'QSG1 线路接地刀闸',
      userData: { symbolId: '接地刀闸', ellipseData: [{ x: 10, y: 0 }] }
    },
    {
      tag: 'Img',
      uuid: 'load-1',
      name: '10kV馈线负荷',
      userData: { symbolId: '负荷', ellipseData: [{ x: 10, y: 0 }] }
    },
    mkWire('w-src-bus', { targetId: 'src', portIndex: 0 }, { targetId: 'bus-10kv', segmentIndex: 0, ratio: 0.1 }),
    mkWire('w-bus-qs1', { targetId: 'bus-10kv', segmentIndex: 0, ratio: 0.5 }, { targetId: 'QS1', portIndex: 0 }),
    mkWire('w-qs1-qf1', { targetId: 'QS1', portIndex: 1 }, { targetId: 'QF1', portIndex: 0 }),
    mkWire('w-qf1-qs2', { targetId: 'QF1', portIndex: 1 }, { targetId: 'QS2', portIndex: 0 }),
    mkWire('w-qs2-load', { targetId: 'QS2', portIndex: 1 }, { targetId: 'load-1', portIndex: 0 }),
    mkWire('w-qs2-qsg1', { targetId: 'QS2', portIndex: 1 }, { targetId: 'QSG1', portIndex: 0 })
  ])
}

test('电气五防闭锁与倒闸操作票：拦截带负荷拉刀闸/带电合地刀，校验标准停电票全步通关', () => {
  const graph = build10KvFeederBay()

  // QF1 在合位时直接拉 QS1 -> R1 带负荷拉刀闸拦截
  const r1 = evaluateSwitchInterlock(graph, 'QS1', false, sw => sw.uuid !== 'QSG1')
  assert.equal(r1.verdict, 'block')
  assert.equal(r1.ruleId, 'R1_LOAD_ISOLATOR')

  // 线路带电时直接合接地刀闸 QSG1 -> R2 带电合地刀拦截
  const r2 = evaluateSwitchInterlock(graph, 'QSG1', true, sw => sw.uuid !== 'QSG1')
  assert.equal(r2.verdict, 'block')
  assert.equal(r2.ruleId, 'R2_LIVE_GROUNDING')

  // 执行标准停电挂地线票：先测违章与跳步计数，再复位并全步通关
  let state = createSwitchingTicketState(TICKET_10KV_OUTAGE_GROUNDING, graph)
  state = advanceSwitchingTicket(state, { switchId: 'QS2', nextClosed: false })
  assert.equal(state.interlockViolations, 1)
  assert.equal(state.currentStepIndex, 0)

  state = resetSwitchingTicketState(state)
  assert.equal(state.interlockViolations, 0)

  // 按 QF1 分 -> 先跳步拉 QS1（记 orderMistakes）-> 正确拉 QS2 -> 拉 QS1 -> 合 QSG1
  state = advanceSwitchingTicket(state, { switchId: 'QF1', nextClosed: false })
  assert.equal(state.currentStepIndex, 1)

  state = advanceSwitchingTicket(state, { switchId: 'QS1', nextClosed: false })
  assert.equal(state.orderMistakes, 1)
  assert.equal(state.currentStepIndex, 1)

  state = advanceSwitchingTicket(state, { switchId: 'QS2', nextClosed: false })
  state = advanceSwitchingTicket(state, { switchId: 'QS1', nextClosed: false })
  state = advanceSwitchingTicket(state, { switchId: 'QSG1', nextClosed: true })
  assert.equal(state.completed, true)
  assert.equal(state.lastOutcome?.status, 'ticket_completed')
})
