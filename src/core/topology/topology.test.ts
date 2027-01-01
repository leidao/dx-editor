import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  resolveRoutingConfig,
  separateParallelWireLanes
} from '#core/topology/parallelLanes'
import { analyzeDrawingTopology } from '#core/topology/topologyCore'

test('analyzeDrawingTopology：同网不生成跳弧、异网交叉生成跳弧、假母线（hittable=false）不计入母线网', () => {
  const realBus = {
    tag: 'Line',
    uuid: 'bus-real',
    name: '10kV母线',
    hittable: true,
    points: [
      [0, 100],
      [300, 100]
    ],
    userData: { role: 'busbar' }
  }
  const fakeDecorativeBus = {
    tag: 'Line',
    uuid: 'bus-fake-deco',
    name: '装饰流光线',
    hittable: false,
    points: [
      [0, 150],
      [300, 150]
    ],
    userData: { role: 'busbar' }
  }
  const wireA = {
    tag: 'Line',
    uuid: 'wire-a',
    name: '支路A',
    points: [
      [50, 100],
      [50, 220]
    ],
    userData: {
      role: 'wire',
      connections: {
        start: { targetId: 'bus-real', segmentIndex: 0, ratio: 0.2 }
      }
    }
  }
  const wireB = {
    tag: 'Line',
    uuid: 'wire-b',
    name: '异网横线',
    points: [
      [10, 180],
      [120, 180]
    ],
    userData: { role: 'wire' }
  }

  const report = analyzeDrawingTopology([realBus, fakeDecorativeBus, wireA, wireB])
  assert.equal(report.busbarNetById.has('bus-real'), true)
  assert.equal(report.busbarNetById.has('bus-fake-deco'), false)
  assert.equal(report.wireNetById.has('bus-fake-deco'), false)
  assert.equal(report.wireNetById.get('wire-a'), report.busbarNetById.get('bus-real'))
  assert.notEqual(report.wireNetById.get('wire-a'), report.wireNetById.get('wire-b'))
  assert.equal(report.crossings.length, 1)
  assert.deepEqual(report.crossings[0].worldPoint, [50, 180])
})

test('separateParallelWireLanes：分离异网共线走廊、保留首尾端口并保护共享锚点合并分支', () => {
  const cfg = resolveRoutingConfig({ parallelLaneSpacing: 12 })
  assert.equal(cfg.parallelLaneSpacing, 12)

  const res = separateParallelWireLanes(
    [
      {
        id: 'w1',
        netId: 1,
        order: 0,
        points: [
          [0, 20],
          [40, 20],
          [40, 100],
          [160, 100],
          [160, 20],
          [200, 20]
        ],
        startAnchorKey: 'img:a:0',
        endAnchorKey: 'img:b:0'
      },
      {
        id: 'w2',
        netId: 2,
        order: 1,
        points: [
          [0, 60],
          [40, 60],
          [40, 100],
          [160, 100],
          [160, 60],
          [200, 60]
        ],
        startAnchorKey: 'img:c:0',
        endAnchorKey: 'img:d:0'
      }
    ],
    { parallelLaneSpacing: 10 }
  )

  assert.equal(res.degraded, false)
  assert.equal(res.shiftedWireCount, 2)
  const p1 = res.routedPointsById.get('w1')!
  const p2 = res.routedPointsById.get('w2')!
  assert.deepEqual(p1[0], [0, 20])
  assert.deepEqual(p1[p1.length - 1], [200, 20])
  assert.notEqual(p1[2][1], p2[2][1])

  // 共享同一显式连接点的同网分支绝不误拆
  const merged = separateParallelWireLanes([
    {
      id: 'm1',
      netId: 5,
      order: 0,
      points: [
        [0, 50],
        [100, 50]
      ],
      endAnchorKey: 'img:junc:0'
    },
    {
      id: 'm2',
      netId: 5,
      order: 1,
      points: [
        [20, 50],
        [100, 50]
      ],
      endAnchorKey: 'img:junc:0'
    }
  ])
  assert.equal(merged.shiftedWireCount, 0)
})
