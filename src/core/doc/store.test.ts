import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDocStore } from '#core/doc/store'
import { makeBaseProject, makeBenchmark2500WithWires, makeFlat2500Doc } from '#core/doc/testFixtures'
import { wireEndpointSyncHook } from '#core/topology/wireData'

test('结构共享：修改 2,500 图元中的 1 个，其余 2,499 个对象引用 === 严格保持不变', () => {
  const store = createDocStore(makeFlat2500Doc())
  const beforeChildren = store.doc.children
  const beforeProject = store.doc.project
  assert.equal(beforeChildren.length, 2500)

  const commit = store.transact('移动单个图元', tx => {
    tx.update('rect-1337', { position: [888, 999], locked: true })
  })
  assert.ok(commit)
  assert.equal(store.doc.project, beforeProject)
  assert.notEqual(store.doc.children[1337], beforeChildren[1337])
  assert.deepEqual(store.doc.children[1337].position, [888, 999])

  let preservedCount = 0
  for (let i = 0; i < 2500; i++) {
    if (i === 1337) continue
    assert.equal(store.doc.children[i], beforeChildren[i])
    preservedCount++
  }
  assert.equal(preservedCount, 2499)

  // 无实际变化的事务应返回 null 且不产生多余历史记录
  const noop = store.transact('空修改', tx => tx.update('rect-1337', { position: [888, 999], locked: true }))
  assert.equal(noop, null)
  assert.equal(store.historyDepth, 1)
})

test('增量索引、多步增删改重排/多页操作与 undo -> redo 逐字节完全还原', () => {
  const initial = makeBenchmark2500WithWires()
  const initialJson = JSON.stringify(initial)
  const events: string[] = []
  const store = createDocStore(initial, { derive: wireEndpointSyncHook })
  const unsub = store.subscribe(c => events.push(c.label))

  assert.equal(store.index.byUuid.size, 2500)
  assert.deepEqual([...(store.index.wiresByDevice.get('dev-a') ?? [])].sort(), ['wire-a-b', 'wire-bus-a'])
  assert.deepEqual([...(store.index.wiresByBusbar.get('bus-main') ?? [])], ['wire-bus-a'])

  // 1. 更新设备位置 -> 自动派生同步两条关联导线
  store.transact('移动断路器A', tx => tx.update('dev-a', { position: [140, 130] }))
  const afterStep1 = JSON.stringify(store.doc)
  assert.deepEqual(store.index.byUuid.get('wire-bus-a')?.record.points, [[120, 60], [160, 130]])
  assert.deepEqual(store.index.byUuid.get('wire-a-b')?.record.points, [[160, 170], [120, 200], [120, 240]])

  // 2. 插入、跨组重排与删除节点
  store.transact('新增并换组重排', tx => {
    tx.insert({ tag: 'Rect', uuid: 'extra-1', name: '新增块', position: [10, 10], width: 12, height: 12 }, { index: 1 })
    tx.reorder('extra-1', 0, 'bay-0')
    tx.remove('cell-0-5')
  })
  assert.equal(store.index.byUuid.get('extra-1')?.parentUuid, 'bay-0')
  assert.equal(store.index.byUuid.get('extra-1')?.index, 0)
  assert.equal(store.index.byUuid.has('cell-0-5'), false)
  const afterStep2 = JSON.stringify(store.doc)

  // 3. 多页新增、切换、改名与工程配置修改
  store.transact('新增子画面并更新工程名', tx => {
    tx.insertPage({
      id: 'page-sub',
      name: '细部画面',
      children: [{ tag: 'Rect', uuid: 'sub-r1', name: '子页矩形', position: [5, 5], width: 30, height: 30 }]
    }, { activate: true })
    tx.updatePage('page-sub', { name: '1号主变细部' })
    tx.updateProject({ name: '东港站改扩建' })
  })
  assert.equal(store.doc.activePageId, 'page-sub')
  assert.equal(store.doc.children[0].uuid, 'sub-r1')
  assert.equal(store.index.byUuid.get('sub-r1')?.pageId, 'page-sub')
  const afterStep3 = JSON.stringify(store.doc)

  // 4. 事务中途抛错应完整原子回滚
  assert.throws(() => {
    store.transact('异常事务', tx => {
      tx.remove('sub-r1')
      throw new Error('模拟校验失败')
    })
  }, /模拟校验失败/)
  assert.equal(JSON.stringify(store.doc), afterStep3)
  assert.equal(store.index.byUuid.has('sub-r1'), true)

  // 逐步 undo 回起点（含单页无 pages/activePageId 键严格还原）再逐步 redo 回终态
  store.undo()
  assert.equal(JSON.stringify(store.doc), afterStep2)
  assert.equal('pages' in store.doc, false)
  assert.equal('activePageId' in store.doc, false)
  store.undo()
  assert.equal(JSON.stringify(store.doc), afterStep1)
  store.undo()
  assert.equal(JSON.stringify(store.doc), initialJson)
  assert.equal(store.canUndo, false)

  store.redo()
  assert.equal(JSON.stringify(store.doc), afterStep1)
  store.redo()
  assert.equal(JSON.stringify(store.doc), afterStep2)
  store.redo()
  assert.equal(JSON.stringify(store.doc), afterStep3)
  assert.equal(store.canRedo, false)
  assert.equal(events.length, 9)
  unsub()
})

test('拖拽停靠点生命周期：60 帧 transact -> squash 折叠为 1 条记录，rollbackToStop 零残留', () => {
  // 故意设 maxHistory: 50 (< 60 帧)，同时验证活动停靠点不会被环形历史上限截断
  const store = createDocStore(makeBenchmark2500WithWires(), { maxHistory: 50, derive: wireEndpointSyncHook })
  const startJson = JSON.stringify(store.doc)
  const stop = store.markStop()
  for (let frame = 1; frame <= 60; frame++) {
    store.transact('拖拽帧', tx => tx.update('dev-a', { position: [100 + frame * 2, 120 + frame] }))
  }
  const endJson = JSON.stringify(store.doc)
  const squashed = store.squash(stop, '移动断路器A')
  assert.ok(squashed)
  assert.equal(store.historyDepth, 1)
  // 60 帧 × 3 对象（dev-a + 2 条导线）共 180 条补丁折叠后仅剩 3 条直达补丁
  assert.equal(squashed.patches.length, 3)
  assert.equal(squashed.inverse.length, 3)

  // 1 次 undo 直回拖拽起点，1 次 redo 直达第 60 帧终点
  store.undo()
  assert.equal(JSON.stringify(store.doc), startJson)
  store.redo()
  assert.equal(JSON.stringify(store.doc), endJson)

  // Escape / pointercancel 中断回滚：即便处于 undo 后的可重做态，中断回滚也无损保留原 redo 栈
  store.undo()
  assert.equal(store.canRedo, true)
  const cancelStop = store.markStop()
  for (let frame = 1; frame <= 20; frame++) {
    store.transact('中断拖拽帧', tx => tx.update('dev-b', { position: [100 + frame * 3, 240 + frame] }))
  }
  const rolled = store.rollbackToStop(cancelStop)
  assert.ok(rolled)
  assert.equal(JSON.stringify(store.doc), startJson)
  assert.equal(store.historyDepth, 0)
  assert.equal(store.canRedo, true)
  store.redo()
  assert.equal(JSON.stringify(store.doc), endJson)

  // keepStop + releaseStop：连续 55 组独立归并步在释放旧停靠点后精准裁剪至 maxHistory=50
  let trimmedTotal = 0
  const trimStore = createDocStore(makeBenchmark2500WithWires(), { maxHistory: 50, onHistoryTrim: n => { trimmedTotal += n } })
  let prevGroupStop = trimStore.markStop()
  for (let step = 1; step <= 55; step++) {
    trimStore.releaseStop(prevGroupStop)
    prevGroupStop = trimStore.markStop()
    trimStore.transact('微调', tx => tx.update('dev-a', { position: [100 + step, 120] }))
    trimStore.squash(prevGroupStop, '微调', { keepStop: true })
  }
  trimStore.releaseStop(prevGroupStop)
  assert.equal(trimStore.historyDepth, 50)
  assert.equal(trimmedTotal, 5)
})

test('冻结保护与 2,500 图元单次编辑 + 导线增量同步性能基准（比 W1 基线 3.44ms 下降 >= 80%）', () => {
  const frozenStore = createDocStore(makeBenchmark2500WithWires(), { freezeDoc: true, derive: wireEndpointSyncHook })
  const isTypeError = (err: unknown) => err instanceof TypeError
  assert.throws(() => { ;(frozenStore.doc.project as { name: string }).name = '非法篡改' }, isTypeError)
  assert.throws(() => { frozenStore.doc.children.push({ tag: 'Rect', uuid: 'hack' }) }, isTypeError)
  assert.throws(() => { ;(frozenStore.doc.children[0].position as number[])[0] = 999 }, isTypeError)

  const perfStore = createDocStore(makeBenchmark2500WithWires(), { derive: wireEndpointSyncHook })
  const warmup = 10
  const runs = 51
  const samples: number[] = []
  for (let i = 0; i < warmup + runs; i++) {
    const nextX = 100 + ((i % 20) + 1) * 3
    const nextY = 120 + ((i % 15) + 1) * 2
    const t0 = performance.now()
    perfStore.transact('压测移动设备', tx => {
      tx.update('dev-a', { position: [nextX, nextY] })
    })
    const dt = performance.now() - t0
    if (i >= warmup) samples.push(dt)
  }
  samples.sort((a, b) => a - b)
  const medianMs = samples[Math.floor(samples.length / 2)]
  // W1 合成 2,500 图元基线为 3.44ms（真实节点地图 28.20ms），下降 >= 80% 要求 <= 0.688ms
  assert.ok(
    medianMs <= 3.44 * 0.2,
    `2,500 图元单次编辑 + 导线增量同步中位数耗时 ${medianMs.toFixed(4)}ms 超过 0.688ms 阈值`
  )
})

test('长拖拽（160 帧 > maxHistory=50）绝不挤占拖拽前历史，且同一停靠点内先插后删净零消除', () => {
  // 1) 已有 10 步历史 -> markStop -> 160 帧拖拽 -> squash -> 深度严格为 11，可逐级退回最初状态
  const store10 = createDocStore(makeBenchmark2500WithWires(), { maxHistory: 50, derive: wireEndpointSyncHook })
  const originJson = JSON.stringify(store10.doc)
  for (let i = 1; i <= 10; i++) {
    store10.transact(`前置步${i}`, tx => tx.update('dev-b', { position: [100 + i * 4, 240] }))
  }
  const stop10 = store10.markStop()
  for (let f = 1; f <= 160; f++) {
    store10.transact('长拖拽帧', tx => tx.update('dev-a', { position: [100 + f, 120 + (f % 10)] }))
  }
  store10.squash(stop10, '长拖拽160帧')
  assert.equal(store10.historyDepth, 11)
  for (let u = 0; u < 11; u++) assert.ok(store10.undo())
  assert.equal(store10.canUndo, false)
  assert.equal(JSON.stringify(store10.doc), originJson)

  // 2) 已有 50 步历史 -> markStop -> 160 帧拖拽 -> squash -> 深度严格为 50（保留最近 49 步 + 本次 1 步）
  let trimmed = 0
  const store50 = createDocStore(makeBenchmark2500WithWires(), {
    maxHistory: 50,
    onHistoryTrim: n => { trimmed += n }
  })
  for (let i = 1; i <= 50; i++) {
    store50.transact(`满栈步${i}`, tx => tx.update('dev-b', { position: [100 + i * 2, 240] }))
  }
  const stopAbort = store50.markStop()
  for (let f = 1; f <= 160; f++) {
    store50.transact('中断长拖拽', tx => tx.update('dev-a', { position: [100 + f, 120] }))
  }
  store50.rollbackToStop(stopAbort)
  assert.equal(store50.historyDepth, 50)
  assert.equal(trimmed, 0)

  const stop50 = store50.markStop()
  for (let f = 1; f <= 160; f++) {
    store50.transact('提交长拖拽', tx => tx.update('dev-a', { position: [100 + f, 140] }))
  }
  store50.squash(stop50, '长拖拽满栈提交')
  assert.equal(store50.historyDepth, 50)
  assert.equal(trimmed, 1)

  // 3) Minor-1：markStop -> insert A -> update A -> remove A -> squash 返回 null 且历史深度保持 0
  const zeroStore = createDocStore(makeBenchmark2500WithWires(), { maxHistory: 50 })
  const beforeZero = JSON.stringify(zeroStore.doc)
  const zeroStop = zeroStore.markStop()
  zeroStore.transact('插入临时A', tx => tx.insert({ tag: 'Rect', uuid: 'tmp-a', position: [10, 10], width: 20, height: 20 }))
  zeroStore.transact('更新临时A', tx => tx.update('tmp-a', { width: 88, position: [30, 40] }))
  zeroStore.transact('删除临时A', tx => tx.remove('tmp-a'))
  assert.equal(zeroStore.squash(zeroStop, '净零操作'), null)
  assert.equal(zeroStore.historyDepth, 0)
  assert.equal(JSON.stringify(zeroStore.doc), beforeZero)
})

test('R2 防回归：同深度嵌套 markStop 结算内层不误删外层，且临时组复用旧节点 UUID 时保留旧节点反向还原补丁', () => {
  // 1) Minor-1：同深度嵌套 markStop()，内层 rollback 与 squash 均不得误删外层停靠点
  const nestedStore = createDocStore({ schemaVersion: 2, project: makeBaseProject(), children: [{ tag: 'Rect', uuid: 'r-1', position: [0, 0], width: 20, height: 20 }] })
  const baseSnap = JSON.stringify(nestedStore.doc)
  nestedStore.transact('前置提交', tx => tx.update('r-1', { position: [10, 0] }))
  const outerStop = nestedStore.markStop()
  const innerRollbackStop = nestedStore.markStop()
  nestedStore.transact('内层回滚修改', tx => tx.update('r-1', { position: [50, 0] }))
  nestedStore.rollbackToStop(innerRollbackStop)
  assert.equal(nestedStore.hasStop(innerRollbackStop), false)
  assert.equal(nestedStore.hasStop(outerStop), true)

  const innerSquashStop = nestedStore.markStop()
  nestedStore.transact('内层折叠修改1', tx => tx.update('r-1', { position: [80, 0] }))
  nestedStore.transact('内层折叠修改2', tx => tx.update('r-1', { width: 60 }))
  assert.ok(nestedStore.squash(innerSquashStop, '内层折叠'))
  assert.equal(nestedStore.hasStop(innerSquashStop), false)
  assert.equal(nestedStore.hasStop(outerStop), true)

  nestedStore.transact('外层补充修改', tx => tx.update('r-1', { height: 45 }))
  assert.ok(nestedStore.squash(outerStop, '外层总结算'))
  assert.equal(nestedStore.historyDepth, 2)
  nestedStore.undo()
  nestedStore.undo()
  assert.equal(JSON.stringify(nestedStore.doc), baseSnap)

  // 2) Minor-2：同停靠点内先修改并删除已存节点 X，再把同名 UUID 插进临时组 G 修改后删掉 G -> undo 必须完整还原 X 原始属性
  const reuseStore = createDocStore({ schemaVersion: 2, project: makeBaseProject(), children: [{ tag: 'Rect', uuid: 'reuse-x', position: [12, 18], width: 20, height: 30 }] })
  const beforeReuseJson = JSON.stringify(reuseStore.doc)
  const reuseStop = reuseStore.markStop()
  reuseStore.transact('改旧X', tx => tx.update('reuse-x', { width: 99 }))
  reuseStore.transact('删旧X', tx => tx.remove('reuse-x'))
  reuseStore.transact('建临时组G', tx => tx.insert({ tag: 'Group', uuid: 'tmp-g', position: [0, 0], children: [] }))
  reuseStore.transact('复用UUID插进G', tx => tx.insert({ tag: 'Rect', uuid: 'reuse-x', position: [4, 4], width: 50, height: 30 }, { parentUuid: 'tmp-g' }))
  reuseStore.transact('改G内X', tx => tx.update('reuse-x', { width: 77 }))
  reuseStore.transact('删临时组G', tx => tx.remove('tmp-g'))
  assert.ok(reuseStore.squash(reuseStop, '复用UUID删除'))
  assert.equal(reuseStore.index.byUuid.has('reuse-x'), false)
  assert.equal(reuseStore.index.byUuid.has('tmp-g'), false)
  reuseStore.undo()
  assert.equal(reuseStore.index.byUuid.get('reuse-x')?.record.width, 20)
  assert.equal(JSON.stringify(reuseStore.doc), beforeReuseJson)
})
