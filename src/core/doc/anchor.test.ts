import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  anchorSyncHook,
  computeAnchorOffsetForSide,
  duplicateNodesWithAnchoredLabelsInTx,
  getLabelAnchor,
  removeNodesWithAnchoredLabelsInTx,
  withLabelAnchor
} from '#core/doc/anchor'
import { createDocStore } from '#core/doc/store'
import { makeBaseProject } from '#core/doc/testFixtures'
import { boxesOverlap, computeIndexedWorldAabb, computeRecordWorldAabb } from '#core/geometry/bounds2d'
import { getAnchorWorldMatrix } from '#core/geometry/transform2d'
import { wireEndpointSyncHook } from '#core/topology/wireData'
import type { Drawing, IObject } from '#core/types'

function makeAnchoredDoc(): Drawing {
  const host: IObject = {
    tag: 'Img',
    uuid: 'dev-qf1',
    name: '断路器1',
    position: [100, 200],
    size: [40, 80],
    rotate: 0,
    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
    userData: { ellipseData: [{ x: 20, y: 0 }, { x: 20, y: 80 }], portSize: [40, 80] }
  }
  const label: IObject = {
    tag: 'Text',
    uuid: 'lbl-qf1',
    name: 'QF1',
    text: 'QF1',
    position: [155, 240],
    rotate: 0,
    style: { fontSize: 16, textAlign: 'left', textBaseline: 'middle' },
    userData: { anchor: { id: 'dev-qf1', dx: 35, dy: 0 } }
  }
  return { schemaVersion: 2, project: makeBaseProject(), children: [host, label] }
}

test('anchorSyncHook：移动、缩放、旋转 90°/180° 宿主联动挂靠标签，且强制 rotate === 0 旋转不倒字', () => {
  const store = createDocStore(makeAnchoredDoc(), { derive: [wireEndpointSyncHook, anchorSyncHook] })

  // 初始索引 O(1) 命中
  assert.deepEqual([...(store.index.labelsByHost.get('dev-qf1') ?? [])], ['lbl-qf1'])

  // 1. 平移宿主 (+60, -30)：宿主中心由 (120, 240) 变为 (180, 210)，标签应同步到 (215, 210)
  store.transact('移动宿主', tx => {
    tx.update('dev-qf1', { position: [160, 170] })
  })
  assert.deepEqual(store.index.byUuid.get('lbl-qf1')?.record.position, [215, 210])
  assert.equal(store.index.byUuid.get('lbl-qf1')?.record.rotate, 0)

  // 2. 绕宿主中心 (180, 210) 旋转 90°（宽 40 高 80 旋转 90° 后 position=[220, 190]），同时故意给标签写入倾斜角度
  store.transact('旋转宿主90度', tx => {
    tx.update('dev-qf1', { position: [220, 190], rotate: Math.PI / 2 })
    tx.update('lbl-qf1', { rotate: Math.PI / 2 })
  })
  const lblAfter90 = store.index.byUuid.get('lbl-qf1')!.record
  assert.deepEqual(lblAfter90.position, [215, 210], '绕中心旋转 90° 后外框中心不变，标签精确跟随')
  assert.equal(lblAfter90.rotate, 0, '宿主旋转 90° 后标签必须保持 rotate === 0 不倒字')

  // 3. 绕宿主中心 (180, 210) 旋转 180°（position=[200, 250]）
  store.transact('旋转宿主180度', tx => {
    tx.update('dev-qf1', { position: [200, 250], rotate: Math.PI })
  })
  const lblAfter180 = store.index.byUuid.get('lbl-qf1')!.record
  assert.deepEqual(lblAfter180.position, [215, 210])
  assert.equal(lblAfter180.rotate, 0, '宿主旋转 180° 后标签依然 rotate === 0 正立可读')

  // 4. 缩放宿主 size -> [80, 120]（position=[160, 170], rotate=0 => 新中心 (200, 230)）
  store.transact('缩放宿主', tx => {
    tx.update('dev-qf1', { position: [160, 170], rotate: 0, size: [80, 120] })
  })
  assert.deepEqual(store.index.byUuid.get('lbl-qf1')?.record.position, [235, 230])
})

test('单独拖拽标签自动反算 dx/dy 不断开归属关系，且 4 方位快选精确无重叠', () => {
  const store = createDocStore(makeAnchoredDoc(), { derive: anchorSyncHook })
  // 宿主中心为 (120, 240)，单独将标签移至 (120, 180)
  store.transact('单拖标签', tx => {
    tx.update('lbl-qf1', { position: [120, 180], rotate: 0.5 })
  })
  const movedLabel = store.index.byUuid.get('lbl-qf1')!.record
  assert.deepEqual(getLabelAnchor(movedLabel), { id: 'dev-qf1', dx: 0, dy: -60 })
  assert.equal(movedLabel.rotate, 0)

  // 再移动宿主 (+25, +15)，标签按新偏移 (0, -60) 自动跟到 (145, 195)
  store.transact('再移宿主', tx => {
    tx.update('dev-qf1', { position: [125, 215] })
  })
  assert.deepEqual(store.index.byUuid.get('lbl-qf1')?.record.position, [145, 195])

  // 4 方位快选计算：top / bottom / left / right 均不与宿主外框重叠且间距等于 gap=10
  const host = store.index.byUuid.get('dev-qf1')!.record
  const hostBox = computeRecordWorldAabb(host)!
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    const { dx, dy } = computeAnchorOffsetForSide(host, movedLabel, side, 10)
    store.transact(`快选-${side}`, tx => {
      tx.update('lbl-qf1', { userData: withLabelAnchor(movedLabel.userData, { id: 'dev-qf1', dx, dy }) })
    })
    const lblBox = computeIndexedWorldAabb(store.index, 'lbl-qf1')!
    assert.equal(boxesOverlap(hostBox, lblBox), false, `方位 ${side} 标签不应与宿主重叠`)
    if (side === 'top') assert.ok(Math.abs(hostBox.minY - lblBox.maxY - 10) < 1e-2)
    if (side === 'bottom') assert.ok(Math.abs(lblBox.minY - hostBox.maxY - 10) < 1e-2)
    if (side === 'left') assert.ok(Math.abs(hostBox.minX - lblBox.maxX - 10) < 1e-2)
    if (side === 'right') assert.ok(Math.abs(lblBox.minX - hostBox.maxX - 10) < 1e-2)
  }
})

test('宿主复制重映射 anchor.id 与宿主级联删除 + 1 次 undo 完整恢复', () => {
  const initial = makeAnchoredDoc()
  const store = createDocStore(initial, { derive: anchorSyncHook })

  // 1. 复制宿主：自动克隆挂靠标签并将新标签 anchor.id 指向新宿主 UUID
  let clonedHostId = ''
  let clonedLabelId = ''
  store.transact('复制宿主', tx => {
    const { uuidMap } = duplicateNodesWithAnchoredLabelsInTx(tx, ['dev-qf1'], { offset: [200, 0] })
    clonedHostId = uuidMap.get('dev-qf1')!
    clonedLabelId = uuidMap.get('lbl-qf1')!
  })
  assert.ok(clonedHostId && clonedLabelId)
  const clonedLabel = store.index.byUuid.get(clonedLabelId)!.record
  assert.deepEqual(getLabelAnchor(clonedLabel), { id: clonedHostId, dx: 35, dy: 0 })
  assert.deepEqual([...(store.index.labelsByHost.get(clonedHostId) ?? [])], [clonedLabelId])

  // 2. 删除原宿主：在同一事务中级联删除挂靠标签，按 1 次 undo 完整恢复宿主与标签
  const snapshotBeforeDelete = JSON.stringify(store.doc)
  store.transact('删除原宿主', tx => {
    removeNodesWithAnchoredLabelsInTx(tx, ['dev-qf1'])
  })
  assert.equal(store.index.byUuid.has('dev-qf1'), false)
  assert.equal(store.index.byUuid.has('lbl-qf1'), false)
  assert.equal(store.index.labelsByHost.has('dev-qf1'), false)

  store.undo()
  assert.equal(JSON.stringify(store.doc), snapshotBeforeDelete)
  assert.deepEqual([...(store.index.labelsByHost.get('dev-qf1') ?? [])], ['lbl-qf1'])
})

test('无 anchor 历史工程（澄江 110kV）零自动迁移、往返逐字节一致', () => {
  const rawJson = fs.readFileSync(
    new URL('../../../examples/chengjiang-110kV.json', import.meta.url),
    'utf8'
  )
  const rawDoc = JSON.parse(rawJson) as Drawing
  const store = createDocStore(rawDoc, { derive: [wireEndpointSyncHook, anchorSyncHook] })
  assert.equal(store.index.labelsByHost.size, 0, '旧工程不得自动生成任何隐式挂靠关系')
  assert.equal(JSON.stringify(store.doc), JSON.stringify(rawDoc))
})

test('R1 防回归（Major-3 & Major-4）：嵌套旋转/缩放 Group 下 4 方位无重叠、组内标签反向补偿正立、仅含标签组移动反算 dx/dy 与复制含宿主 Group 连带顶层标签', () => {
  const doc: Drawing = {
    schemaVersion: 2,
    project: makeBaseProject(),
    children: [
      {
        tag: 'Group',
        uuid: 'grp-host',
        name: '旋转缩放宿主组',
        position: [300, 300],
        rotate: Math.PI / 2,
        scale: [2, 2],
        children: [
          {
            tag: 'Img',
            uuid: 'child-dev',
            name: '组内断路器',
            position: [20, 10],
            size: [40, 60],
            src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
            userData: { portSize: [40, 60], ellipseData: [{ x: 20, y: 0 }] }
          },
          {
            tag: 'Text',
            uuid: 'lbl-in-group',
            name: '组内挂靠标签',
            text: '组内正立文字',
            position: [60, 20],
            rotate: 0,
            style: { fontSize: 14, textAlign: 'center', textBaseline: 'middle' },
            userData: { anchor: { id: 'child-dev', dx: 80, dy: 0 } }
          }
        ]
      },
      {
        tag: 'Text',
        uuid: 'lbl-top-for-child',
        name: '顶层挂靠组内宿主',
        text: 'QF-GROUP-CHILD',
        position: [380, 300],
        rotate: 0,
        style: { fontSize: 14, textAlign: 'left', textBaseline: 'middle' },
        userData: { anchor: { id: 'child-dev', dx: 110, dy: 0 } }
      },
      {
        tag: 'Group',
        uuid: 'grp-label-only',
        name: '仅含标签的外层组',
        position: [100, 100],
        rotate: 0,
        children: [
          {
            tag: 'Text',
            uuid: 'lbl-wrapped',
            name: '被包在组里的标签',
            text: '外组标签',
            position: [20, 30],
            rotate: 0,
            style: { fontSize: 14, textAlign: 'left', textBaseline: 'middle' },
            userData: { anchor: { id: 'child-dev', dx: -140, dy: -210 } }
          }
        ]
      }
    ]
  }

  const store = createDocStore(doc, { derive: anchorSyncHook })

  // 1. Major-4a：移动旋转 90° 的父组后，位于该旋转组内的挂靠标签自动反向补偿局部 rotate = -PI/2，世界基线保持水平正立
  store.transact('移动旋转组', tx => {
    tx.update('grp-host', { position: [320, 310] })
  })
  const inGrpLbl = store.index.byUuid.get('lbl-in-group')!.record
  assert.ok(Math.abs(Number(inGrpLbl.rotate) + Math.PI / 2) < 1e-5, '组内标签局部角度应补偿父组 90° 旋转')
  const worldMat = getAnchorWorldMatrix(store.index, 'lbl-in-group')!
  assert.ok(Math.abs(worldMat[1]) < 1e-5 && worldMat[0] > 0, '组内标签世界基线向量必须严格水平正向')

  // 2. Major-3：传入 DocIndex 时，对缩放/旋转组内宿主及对 Group 本身作为宿主的 4 方位快选均零重叠且间距精确等于 gap=12
  for (const hostUuid of ['child-dev', 'grp-host'] as const) {
    const hostRec = store.index.byUuid.get(hostUuid)!.record
    const hostWorldBox = computeIndexedWorldAabb(store.index, hostUuid)!
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      const lblRec = store.index.byUuid.get('lbl-top-for-child')!.record
      const { dx, dy } = computeAnchorOffsetForSide(hostRec, lblRec, side, 12, store.index)
      store.transact(`组方位-${hostUuid}-${side}`, tx => {
        tx.update('lbl-top-for-child', {
          userData: withLabelAnchor(lblRec.userData, { id: hostUuid, dx, dy })
        })
      })
      const lblWorldBox = computeIndexedWorldAabb(store.index, 'lbl-top-for-child')!
      assert.equal(boxesOverlap(hostWorldBox, lblWorldBox), false, `${hostUuid} 方位 ${side} 不得重叠`)
      if (side === 'top') assert.ok(Math.abs(hostWorldBox.minY - lblWorldBox.maxY - 12) < 1e-1)
      if (side === 'bottom') assert.ok(Math.abs(lblWorldBox.minY - hostWorldBox.maxY - 12) < 1e-1)
      if (side === 'left') assert.ok(Math.abs(hostWorldBox.minX - lblWorldBox.maxX - 12) < 1e-1)
      if (side === 'right') assert.ok(Math.abs(lblWorldBox.minX - hostWorldBox.maxX - 12) < 1e-1)
    }
  }
  // 将顶层标签挂回 child-dev 供后续复制组合测试
  store.transact('挂回组内子宿主', tx => {
    const lblRec = tx.get('lbl-top-for-child')!
    tx.update('lbl-top-for-child', {
      userData: withLabelAnchor(lblRec.userData, { id: 'child-dev', dx: 110, dy: 0 })
    })
  })

  // 3. Major-4b：移动仅含挂靠标签的父组 grp-label-only（宿主 child-dev 未动），自动反算更新 lbl-wrapped 的 dx/dy
  const beforeWrapAnchor = getLabelAnchor(store.index.byUuid.get('lbl-wrapped')!.record)!
  store.transact('平移仅含标签的组', tx => {
    tx.update('grp-label-only', { position: [150, 135] })
  })
  const afterWrapAnchor = getLabelAnchor(store.index.byUuid.get('lbl-wrapped')!.record)!
  assert.equal(afterWrapAnchor.id, 'child-dev')
  assert.ok(Math.abs(afterWrapAnchor.dx - (beforeWrapAnchor.dx + 50)) < 1e-2)
  assert.ok(Math.abs(afterWrapAnchor.dy - (beforeWrapAnchor.dy + 35)) < 1e-2)

  // 4. Major-4c：复制含子宿主的 grp-host，自动连带复制顶层挂靠标签 lbl-top-for-child 并重映射到新克隆子宿主 UUID
  let clonedChildHostId = ''
  let clonedTopLblId = ''
  store.transact('复制含宿主的组合', tx => {
    const { uuidMap } = duplicateNodesWithAnchoredLabelsInTx(tx, ['grp-host'], { offset: [300, 0] })
    clonedChildHostId = uuidMap.get('child-dev')!
    clonedTopLblId = uuidMap.get('lbl-top-for-child')!
  })
  assert.ok(clonedChildHostId && clonedTopLblId, '顶层挂靠标签必须随含宿主的组合一并克隆')
  assert.equal(
    getLabelAnchor(store.index.byUuid.get(clonedTopLblId)!.record)?.id,
    clonedChildHostId,
    '克隆顶层标签的 anchor.id 必须重映射到新克隆组内子宿主 UUID'
  )
})
