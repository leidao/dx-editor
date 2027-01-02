import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { parseEditOpsFromText, type EditOp } from '#core/ai/ops'
import { applyEditOps, previewEditOps } from '#core/ai/preview'
import { anchorSyncHook, getLabelAnchor } from '#core/doc/anchor'
import { createDocStore } from '#core/doc/store'
import { wireEndpointSyncHook } from '#core/topology/wireData'
import { validateDrawingWireEndpoints } from '#core/topology/wireValidation'
import type { Drawing } from '#core/types'

const chengjiangRaw = fs.readFileSync(
  new URL('../../../examples/chengjiang-110kV.json', import.meta.url),
  'utf8'
)

function loadChengjiangCopy(): Drawing {
  return JSON.parse(chengjiangRaw) as Drawing
}

test('澄江 110kV 局部新增馈线旗舰验收：新增开关与负荷并连线，247 原图元 100% 不变，1 次 undo 逐字节还原', () => {
  const originalDoc = loadChengjiangCopy()
  assert.equal(originalDoc.children.length, 247, '澄江基线应为 247 个图元')
  const originalJson = JSON.stringify(originalDoc)

  const store = createDocStore(loadChengjiangCopy(), {
    derive: [wireEndpointSyncHook, anchorSyncHook]
  })
  const beforeRefs = store.doc.children.slice()

  const ops: EditOp[] = [
    { op: 'addDevice', symbol: '断路器', id: 'q916', name: '开发区专线开关', near: 'b10-1', side: 'bottom' },
    { op: 'addDevice', symbol: '负荷', id: 'q916-load', name: '开发区负荷', near: 'q916', side: 'bottom', gap: 90 },
    { op: 'connect', from: 'b10-1', to: 'q916:1', wireId: 'q916-bus', name: '开发区母线引线' },
    { op: 'connect', from: 'q916:0', to: 'q916-load:0', wireId: 'q916-out', name: '开发区馈线' }
  ]

  const res = applyEditOps(store, ops)
  assert.equal(res.ok, true)
  assert.equal(res.issues.length, 0)
  assert.equal(store.historyDepth, 1, '整批 EditOp 必须合并为 1 条历史记录')
  assert.equal(res.added.length, 6, '应新增 2 个设备 + 2 个挂靠标签 + 2 条导线')
  assert.equal(res.modified.length, 0)
  assert.equal(res.removed.length, 0)

  // 1. 逐个核对原有 247 个图元：uuid、位置、样式、台账绑定 100% 逐字段不变（且引用级结构共享）
  const originalMap = new Map(originalDoc.children.map((c, idx) => [String(c.uuid), { c, idx }]))
  let preservedCount = 0
  for (let i = 0; i < beforeRefs.length; i++) {
    const oldUuid = String(beforeRefs[i].uuid)
    const nowEntry = store.index.byUuid.get(oldUuid)
    assert.ok(nowEntry, `原图元 ${oldUuid} 必须仍在文档中`)
    assert.equal(nowEntry.record, beforeRefs[i], `原图元 ${oldUuid} 对象引用应保持未触碰`)
    assert.deepEqual(nowEntry.record, originalMap.get(oldUuid)!.c)
    preservedCount++
  }
  assert.equal(preservedCount, 247)

  // 2. 新增设备均自带合法 userData.anchor 挂靠标签
  for (const devId of ['q916', 'q916-load']) {
    const labelIds = [...(store.index.labelsByHost.get(devId) ?? [])]
    assert.equal(labelIds.length, 1)
    const lblRec = store.index.byUuid.get(labelIds[0])!.record
    const anchor = getLabelAnchor(lblRec)
    assert.ok(anchor)
    assert.equal(anchor.id, devId)
    assert.equal(lblRec.rotate, 0)
  }

  // 3. 导线端点几何校验 0 误差
  assert.deepEqual(validateDrawingWireEndpoints(store.doc, 1e-6), [])

  // 4. 按 1 次 undo() 后与原始澄江文档深度逐字节相等
  store.undo()
  assert.equal(store.historyDepth, 0)
  assert.equal(JSON.stringify(store.doc), originalJson)
  assert.deepEqual(store.doc, originalDoc)
})

test('三大原子拒绝用例 + 重复 ID / 非法端口 / 恶意 SVG：整批原子拒绝，原文档与历史 0 改动', () => {
  const store = createDocStore(loadChengjiangCopy())
  const snapBefore = JSON.stringify(store.doc)

  // 1. 引用不存在的 ID（第 1 条合法，第 2 条引用不存在目标 -> 整批回滚，第 1 条也绝不残留）
  const r1 = applyEditOps(store, [
    { op: 'addDevice', symbol: '负荷', id: 'tmp-load-1', name: '临时负荷', near: 'q915-terminal', side: 'bottom', gap: 60 },
    { op: 'connect', from: 'non-existent-dev:0', to: 'tmp-load-1:0' }
  ])
  assert.equal(r1.ok, false)
  assert.equal(r1.issues[0]?.code, 'OP_TARGET_NOT_FOUND')
  assert.equal(r1.issues[0]?.opIndex, 2)
  assert.equal(store.index.byUuid.has('tmp-load-1'), false)
  assert.equal(store.historyDepth, 0)
  assert.equal(JSON.stringify(store.doc), snapBefore)

  // 2. 新设备与同页既有图元外框重叠（q911 x=5..41 与 q912 x=167..203 间距 126px，在 q911 右侧 gap=120 放置宽 50 负荷必撞 q912）
  const r2 = applyEditOps(store, [
    { op: 'addDevice', symbol: '负荷', id: 'clash-dev', name: '碰撞设备', near: 'q911', side: 'right', gap: 120 }
  ])
  assert.equal(r2.ok, false)
  assert.equal(r2.issues[0]?.code, 'OP_OVERLAP_CONFLICT')
  assert.equal(r2.issues[0]?.opIndex, 1)
  assert.equal(r2.issues[0]?.conflictWithId, 'q912')
  assert.equal(store.historyDepth, 0)
  assert.equal(JSON.stringify(store.doc), snapBefore)

  // 3. 单批 51 条操作超上限 -> OP_BATCH_LIMIT_EXCEEDED
  const fiftyOneOps: EditOp[] = Array.from({ length: 51 }, (_, i) => ({
    op: 'setState',
    id: 'q101',
    closed: i % 2 === 0
  }))
  const r3 = applyEditOps(store, fiftyOneOps)
  assert.equal(r3.ok, false)
  assert.equal(r3.issues[0]?.code, 'OP_BATCH_LIMIT_EXCEEDED')
  assert.equal(r3.issues[0]?.opIndex, 51)
  assert.equal(store.historyDepth, 0)
  assert.equal(JSON.stringify(store.doc), snapBefore)

  // 4. 重复 ID、越界端口与不安全自定义图元 SVG 拒绝
  const rDup = previewEditOps(store.doc, [
    { op: 'addDevice', symbol: '断路器', id: 'q101', name: '重名开关', near: 'b10-1', side: 'bottom' }
  ])
  assert.equal(rDup.issues[0]?.code, 'OP_DUPLICATE_ID')

  const rPort = previewEditOps(store.doc, [
    { op: 'connect', from: 'q101:9', to: 'b110-1' }
  ])
  assert.equal(rPort.issues[0]?.code, 'OP_INVALID_PORT')

  const rUnsafe = previewEditOps(
    store.doc,
    [{ op: 'addDevice', symbol: 'evil-sym', id: 'evil-1', name: '危险图元', near: 'b10-1', side: 'bottom' }],
    {
      customSymbols: [{
        id: 'evil-sym',
        name: 'evil-sym',
        category: 'test',
        keywords: [],
        baseSize: [40, 40],
        svgSrc: 'data:image/svg+xml,<svg><script>alert(1)</script></svg>',
        ports: [{ rx: 0.5, ry: 0, dir: 'up' }]
      }]
    }
  )
  assert.equal(rUnsafe.issues[0]?.code, 'OP_UNSAFE_SYMBOL_IMAGE')
})

test('parseEditOpsFromText 容错提取与 rename/setState/move/bindPoint/disconnect/delete 全动作联动', () => {
  const rawMd = `好的，我为您生成局部改图操作如下：\n\`\`\`json\n{"ops":[\n  {"op":"addDevice","symbol":"breaker","id":"qf-new","name":"备用开关","near":"b10-1","side":"bottom"},\n  {"op":"connect","from":"b10-1","to":"qf-new:1","wireId":"w-new"},\n  {"op":"rename","id":"qf-new","name":"备用开关B"},\n  {"op":"setState","id":"qf-new","closed":false},\n  {"op":"bindPoint","id":"qf-new","point":"q915-closed","effect":"color"}\n]}\n\`\`\`\n请确认后应用。`
  const parsed = parseEditOpsFromText(rawMd)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.ops.length, 5)

  const store = createDocStore(loadChengjiangCopy(), {
    derive: [wireEndpointSyncHook, anchorSyncHook]
  })
  const applied = applyEditOps(store, parsed.ops)
  assert.equal(applied.ok, true)
  const qf = store.index.byUuid.get('qf-new')!.record
  assert.equal(qf.name, '备用开关B')
  assert.deepEqual(qf.userData.topologyRole, { role: 'switch', defaultClosed: false })
  assert.equal(qf.userData.bindings.length, 1)
  const lblId = [...(store.index.labelsByHost.get('qf-new') ?? [])][0]
  assert.equal(store.index.byUuid.get(lblId)?.record.text, '备用开关B')

  // move 移动设备后关联导线与挂靠标签同步更新，且删除设备级联清理导线与标签
  const moved = applyEditOps(store, [
    { op: 'move', id: 'qf-new', near: 'q915-terminal', side: 'bottom', gap: 80 }
  ])
  assert.equal(moved.ok, true)
  assert.deepEqual(validateDrawingWireEndpoints(store.doc, 1e-6), [])

  const deleted = applyEditOps(store, [
    { op: 'delete', id: 'qf-new' }
  ])
  assert.equal(deleted.ok, true)
  assert.equal(store.index.byUuid.has('qf-new'), false)
  assert.equal(store.index.byUuid.has('w-new'), false)
  assert.equal(store.index.byUuid.has(lblId), false)
})
