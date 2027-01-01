import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildTopologyGraph,
  evaluateEnergization,
  isTopologyTargetEnergized
} from '#core/topology/topologyEnergize'
import {
  buildFormulaExecutionPlan,
  evaluateCompiledFormula,
  parseFormula
} from '#core/formula/formulaEngine'
import type { Point } from '#core/types'

test('buildTopologyGraph & evaluateEnergization：开关分合带电传导与假母线（hittable=false）自动剔除', () => {
  const children = [
    {
      tag: 'Img',
      uuid: 'src-1',
      name: '10kV进线电源',
      userData: { symbolId: '电源', ellipseData: [{ x: 10, y: 20 }] }
    },
    {
      tag: 'Img',
      uuid: 'qf-1',
      name: '进线断路器 QF1',
      userData: {
        symbolId: '断路器1',
        widget: 'breaker',
        ellipseData: [
          { x: 10, y: 0 },
          { x: 10, y: 40 }
        ]
      }
    },
    {
      tag: 'Line',
      uuid: 'bus-1',
      name: '10kV母线',
      hittable: true,
      points: [
        [0, 100],
        [200, 100]
      ],
      userData: { role: 'busbar', entityId: 'ent-bus' }
    },
    {
      tag: 'Line',
      uuid: 'fake-bus-deco',
      name: '面板装饰线',
      hittable: false,
      points: [
        [0, 10],
        [200, 10]
      ],
      userData: { role: 'busbar' }
    },
    {
      tag: 'Line',
      uuid: 'w-src-qf',
      points: [
        [10, 20],
        [10, 40]
      ],
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'src-1', portIndex: 0 },
          end: { targetId: 'qf-1', portIndex: 0 }
        }
      }
    },
    {
      tag: 'Line',
      uuid: 'w-qf-bus',
      points: [
        [10, 80],
        [10, 100]
      ],
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'qf-1', portIndex: 1 },
          end: { targetId: 'bus-1', segmentIndex: 0, ratio: 0.05 }
        }
      }
    }
  ]

  const graph = buildTopologyGraph(children)
  assert.equal(graph.conductiveUuids.has('fake-bus-deco'), false)
  assert.equal(graph.conductiveUuids.has('bus-1'), true)

  const closedRes = evaluateEnergization(graph, () => true)
  assert.equal(isTopologyTargetEnergized(graph, closedRes, 'ent-bus'), true)

  const openRes = evaluateEnergization(graph, () => false)
  assert.equal(isTopologyTargetEnergized(graph, openRes, 'ent-bus'), false)
})

test('formulaEngine：安全解析、短路求值、Kahn 环检测与 zeroWhenDeenergized 联动', () => {
  const mkPt = (id: string, formula?: string, entityId = 'e1'): Point => ({
    id,
    name: id,
    entityId,
    sourceId: 'sim',
    key: id,
    type: 'number',
    unit: 'MW',
    precision: 2,
    trueText: '合',
    falseText: '分',
    simulation: { mode: 'constant', value: 10, amplitude: 0, periodSec: 10 },
    ...(formula ? { formula } : {})
  })

  const parsed = parseFormula('if(${a} > 0, round(${a} + P("b"), 1), 1 / 0)')
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    const sample = evaluateCompiledFormula(parsed, 'number', 1000, {
      getSample: id =>
        id === 'a'
          ? { value: 12.34, quality: 'good', ts: 1000 }
          : { value: 5.22, quality: 'good', ts: 1000 },
      getPoint: id => mkPt(id, undefined, id === 'b' ? 'de-ent' : 'live-ent'),
      zeroWhenDeenergized: true,
      isEnergized: entId => entId !== 'de-ent'
    })
    assert.deepEqual(sample, { value: 12.3, quality: 'good', ts: 1000 })
  }

  // 循环依赖 A -> B -> A 被精确识别，独立 C 正常保留
  const plan = buildFormulaExecutionPlan([
    mkPt('raw'),
    mkPt('c', '${raw} * 2'),
    mkPt('cyc1', '${cyc2} + 1'),
    mkPt('cyc2', '${cyc1} + 1')
  ])
  assert.deepEqual(
    plan.ordered.map(x => x.point.id),
    ['c']
  )
  assert.deepEqual(plan.cyclePointIds, ['cyc1', 'cyc2'])
})
