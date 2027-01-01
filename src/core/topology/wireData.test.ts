import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDocStore } from '#core/doc/store'
import {
  collectAffectedWireIds,
  validateDrawingWireEndpoints,
  wireEndpointSyncHook
} from '#core/topology/wireData'
import type { Drawing } from '#core/types'

function makeTopologyFixture(): Drawing {
  return {
    schemaVersion: 2,
    project: {
      name: '导线拓扑测试',
      description: '',
      background: '#fff',
      sources: [],
      entities: [],
      points: []
    },
    children: [
      {
        tag: 'Group',
        uuid: 'bay-group',
        position: [100, 50],
        scale: [1, 1],
        rotate: 0,
        children: [
          {
            tag: 'Img',
            uuid: 'dev-in-group',
            position: [20, 30],
            size: [40, 40],
            offset: [0, 0],
            userData: { ellipseData: [{ x: 20, y: 0 }, { x: 20, y: 40 }], portSize: [40, 40] }
          }
        ]
      },
      {
        tag: 'Img',
        uuid: 'dev-unconnected',
        position: [500, 500],
        size: [40, 40],
        userData: { ellipseData: [{ x: 20, y: 20 }], portSize: [40, 40] }
      },
      {
        tag: 'Line',
        uuid: 'bus-1',
        position: [0, 20],
        points: [[0, 0], [400, 0]],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: 'wire-bound',
        position: [10, 10],
        points: [[130, 10], [130, 45], [130, 70]],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-1', segmentIndex: 0, ratio: 0.35 },
            end: { targetId: 'dev-in-group', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'wire-half-open',
        position: [0, 0],
        points: [[140, 120], [220, 300]],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-in-group', portIndex: 1 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'wire-free',
        position: [0, 0],
        points: [[10, 10], [80, 90]],
        userData: { role: 'wire' }
      }
    ]
  }
}

test('增量同步：移动父 Group 或母线仅重算关联导线首尾点，保留中间折点与悬空端且不触碰无关导线', () => {
  const store = createDocStore(makeTopologyFixture(), {
    freezeDoc: true,
    derive: wireEndpointSyncHook
  })
  assert.deepEqual(validateDrawingWireEndpoints(store.doc), [])

  const freeBefore = store.index.byUuid.get('wire-free')!.record

  // 移动父容器 bay-group：仅 wire-bound 与 wire-half-open 受影响，wire-free 引用严格 ===
  const affectedByGroup = collectAffectedWireIds(store.index, ['bay-group'])
  assert.deepEqual([...affectedByGroup].sort(), ['wire-bound', 'wire-half-open'])

  const commit = store.transact('平移间隔父组', tx => {
    tx.update('bay-group', { position: [160, 90] })
  })
  assert.ok(commit)
  assert.equal(store.index.byUuid.get('wire-free')!.record, freeBefore)

  // dev-in-group 新锚点世界坐标 (180, 120)，port0=(200,120) -> wire-bound 局部 (190,110)，中间折点 [130,45] 保留
  assert.deepEqual(store.index.byUuid.get('wire-bound')!.record.points, [
    [130, 10],
    [130, 45],
    [190, 110]
  ])
  // wire-half-open 起点跟随 port1=(200,160)，悬空终点 [220,300] 原样保留
  assert.deepEqual(store.index.byUuid.get('wire-half-open')!.record.points, [
    [200, 160],
    [220, 300]
  ])
  assert.deepEqual(validateDrawingWireEndpoints(store.doc), [])

  // 修改无关孤立设备时 0 条导线受影响
  const c2 = store.transact('移动无连线设备', tx => {
    tx.update('dev-unconnected', { position: [600, 600] })
  })
  assert.ok(c2)
  assert.deepEqual([...c2.changed], ['dev-unconnected'])
})

test('断链保护与只读校验：删除目标设备保留已存首尾点与 connections，加载校验返回稳定错误码且不篡改原存档', () => {
  const store = createDocStore(makeTopologyFixture(), { derive: wireEndpointSyncHook })

  // 删除目标设备后，关联导线已存首尾点与 connections 原样保留，不静默清空
  store.transact('删除组内设备', tx => {
    tx.remove('dev-in-group')
  })
  const brokenWire = store.index.byUuid.get('wire-half-open')!.record
  assert.deepEqual(brokenWire.points, [[140, 120], [220, 300]])
  assert.deepEqual(brokenWire.userData.connections, {
    start: { targetId: 'dev-in-group', portIndex: 1 }
  })

  // 构造含漂移端点、断链目标、假母线（hittable: false）的存档验证只读诊断
  const dirtyDoc: Drawing = {
    schemaVersion: 2,
    project: makeTopologyFixture().project,
    children: [
      {
        tag: 'Img',
        uuid: 'd1',
        position: [50, 50],
        size: [40, 40],
        userData: { ellipseData: [{ x: 20, y: 40 }], portSize: [40, 40] }
      },
      {
        tag: 'Line',
        uuid: 'fake-bus',
        position: [0, 0],
        hittable: false,
        points: [[0, 0], [100, 0]],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: 'w-drift',
        position: [0, 0],
        points: [[70.005, 90], [70, 200]],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'd1', portIndex: 0 },
            end: { targetId: 'missing-dev', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-fake-bus',
        position: [0, 0],
        points: [[50, 0], [50, 100]],
        userData: {
          role: 'wire',
          connections: { start: { targetId: 'fake-bus', segmentIndex: 0, ratio: 0.5 } }
        }
      }
    ]
  }
  const snapshotBefore = JSON.stringify(dirtyDoc)
  const diags = validateDrawingWireEndpoints(dirtyDoc, 1e-6)
  assert.equal(JSON.stringify(dirtyDoc), snapshotBefore)

  const byCode = new Map(diags.map(d => [`${d.wireId}:${d.side}`, d]))
  assert.equal(byCode.get('w-drift:start')?.code, 'WIRE_ENDPOINT_DRIFT')
  assert.ok((byCode.get('w-drift:start')?.drift ?? 0) > 1e-3)
  assert.equal(byCode.get('w-drift:end')?.code, 'WIRE_TARGET_MISSING')
  assert.equal(byCode.get('w-fake-bus:start')?.code, 'WIRE_INVALID_BUSBAR')
})
