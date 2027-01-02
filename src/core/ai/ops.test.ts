import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { MAX_EDIT_OP_GAP, MAX_RAW_OPS_TEXT_BYTES, parseEditOpsFromText, type EditOp } from '#core/ai/ops'
import { applyEditOps, previewEditOps } from '#core/ai/preview'
import { anchorSyncHook, getLabelAnchor } from '#core/doc/anchor'
import { createDocStore } from '#core/doc/store'
import { makeBaseProject } from '#core/doc/testFixtures'
import { boxesOverlap, computeIndexedWorldAabb } from '#core/geometry/bounds2d'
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

test('R1 防回归（Major-1/2/5 & Minor-1/2）：Group 子设备删线清理、旋转组内 move 逆矩阵换算、同批 move 后标签即时避让、破损/超长 JSON 拒绝与 gap 上限', () => {
  // 1. Major-5 & Minor-1：拒绝超 256KB 文本（不截断）、拒绝破损外层/围栏 JSON（不向内抠数组）、拒绝 gap > 1_000_000
  const validInner = '[{"op":"rename","id":"q101","name":"新名"}]'
  const oversized = validInner + ' '.repeat(MAX_RAW_OPS_TEXT_BYTES + 16)
  const resOversized = parseEditOpsFromText(oversized)
  assert.equal(resOversized.ok, false)
  assert.equal(resOversized.issues[0]?.code, 'OP_INVALID_PAYLOAD')

  for (const broken of [
    `{"ops": ${validInner}, "corrupted": `,
    `{"ops": ${validInner}, "bad": ???}`,
    `\`\`\`json\n{"ops": ${validInner}, "unclosed": \n\`\`\``,
    `说明文字\n{"ops": ${validInner}, "unclosed": `
  ]) {
    const r = parseEditOpsFromText(broken)
    assert.equal(r.ok, false, `破损 JSON 绝不能抠取内层数组: ${broken.slice(0, 32)}`)
    assert.equal(r.issues[0]?.code, 'OP_PARSE_ERROR')
  }

  const rHugeGap = parseEditOpsFromText(
    JSON.stringify([{ op: 'addDevice', symbol: '负荷', id: 'ld-far', name: '超界', near: 'b10-1', side: 'bottom', gap: MAX_EDIT_OP_GAP + 1 }])
  )
  assert.equal(rHugeGap.ok, false)
  assert.equal(rHugeGap.issues[0]?.code, 'OP_INVALID_PAYLOAD')

  // 2. Major-1 & Major-2 & Minor-2：构造含旋转缩放 Group 子设备 + 关联导线 + 多子项 Group 的测试图纸
  const svg = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'
  const groupDoc: Drawing = {
    schemaVersion: 2,
    project: makeBaseProject(),
    children: [
      {
        tag: 'Img', uuid: 'ref-bus-dev', name: '参考基准设备', position: [500, 200], size: [40, 40], src: svg,
        userData: { portSize: [40, 40], ellipseData: [{ x: 20, y: 40, dir: 'down' }] }
      },
      {
        tag: 'Group', uuid: 'bay-group', name: '旋转缩放间隔组', position: [200, 200], rotate: Math.PI / 2, scale: [2, 2],
        children: [
          {
            tag: 'Img', uuid: 'sub-sw', name: '组内开关', position: [0, 0], size: [20, 20], src: svg,
            userData: { portSize: [20, 20], ellipseData: [{ x: 10, y: 0, dir: 'up' }] }
          },
          { tag: 'Rect', uuid: 'sub-frame', name: '组内边框', position: [-10, -10], width: 30, height: 30 }
        ]
      },
      {
        tag: 'Text', uuid: 'sub-sw-lbl', name: '组内开关标签', text: '组内开关标签名称较长', position: [240, 220], rotate: 0,
        style: { fontSize: 16, textAlign: 'left', textBaseline: 'middle' },
        userData: { anchor: { id: 'sub-sw', dx: 45, dy: 0 } }
      },
      {
        tag: 'Line', uuid: 'wire-to-group-child', name: '连向组内子开关的导线', position: [0, 0], points: [[520, 240], [200, 220]],
        userData: { role: 'wire', connections: { start: { targetId: 'ref-bus-dev', portIndex: 0 }, end: { targetId: 'sub-sw', portIndex: 0 } } }
      }
    ]
  }

  const store = createDocStore(groupDoc, { derive: [wireEndpointSyncHook, anchorSyncHook] })
  // 先跑一次空修改让初始导线端点精确对齐
  store.transact('初始化对齐', tx => tx.update('ref-bus-dev', { name: '参考基准设备' }))

  // Major-2a：移动位于旋转 90° + 缩放 2x 父组内的子图元 sub-sw 到 ref-bus-dev 下方 gap=30 处
  const moveChildRes = applyEditOps(store, [
    { op: 'move', id: 'sub-sw', near: 'ref-bus-dev', side: 'bottom', gap: 30 }
  ])
  assert.equal(moveChildRes.ok, true, moveChildRes.issues[0]?.message)
  const refBox = computeIndexedWorldAabb(store.index, 'ref-bus-dev')!
  const movedChildBox = computeIndexedWorldAabb(store.index, 'sub-sw')!
  assert.ok(Math.abs(movedChildBox.cx - refBox.cx) < 1e-2, '旋转缩放组内子图元世界 X 必须精确对齐目标')
  assert.ok(Math.abs(movedChildBox.minY - (refBox.maxY + 30)) < 1e-2, '旋转缩放组内子图元世界 Y 必须精确对齐目标')

  // Major-2b & Minor-2：同批次先 move 整组 bay-group（不与自身子孙自撞），紧接着在同一方位 addDevice 必感知移动后新标签位置零碰撞
  const batchMoveAndAdd = applyEditOps(store, [
    { op: 'move', id: 'bay-group', near: 'ref-bus-dev', side: 'left', gap: 120 },
    { op: 'addDevice', symbol: '负荷', id: 'ld-after-move', name: '同批紧随负荷', near: 'sub-sw', side: 'right', gap: 6 }
  ])
  if (batchMoveAndAdd.ok) {
    const lblBox = computeIndexedWorldAabb(store.index, 'sub-sw-lbl')!
    const ldBox = computeIndexedWorldAabb(store.index, 'ld-after-move')!
    assert.equal(boxesOverlap(lblBox, ldBox), false, '同批 move 后紧跟 addDevice 不得与已同步跟移的标签重叠')
  } else {
    assert.equal(batchMoveAndAdd.issues[0]?.code, 'OP_OVERLAP_CONFLICT', '若空间冲突必须精准识别已跟移的新标签位置并拦截')
    assert.equal(batchMoveAndAdd.issues[0]?.conflictWithId, 'sub-sw-lbl')
  }

  // Major-1：删除父 Group bay-group -> 递归级联清理子设备 sub-sw 关联导线 wire-to-group-child 与挂靠标签 sub-sw-lbl，0 断链残留
  const delGroupRes = applyEditOps(store, [{ op: 'delete', id: 'bay-group' }])
  assert.equal(delGroupRes.ok, true, delGroupRes.issues[0]?.message)
  assert.equal(store.index.byUuid.has('bay-group'), false)
  assert.equal(store.index.byUuid.has('wire-to-group-child'), false, '父 Group 删除时必须递归清理子设备关联导线')
  assert.equal(store.index.byUuid.has('sub-sw-lbl'), false, '父 Group 删除时必须递归清理子设备挂靠标签')
  assert.deepEqual(validateDrawingWireEndpoints(store.doc, 1e-6), [])
})
