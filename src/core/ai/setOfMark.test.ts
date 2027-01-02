import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { parseEditOpsFromText } from '#core/ai/ops'
import { applyEditOps, previewEditOps } from '#core/ai/preview'
import { formatDrawingSummaryText, summarizeDrawing } from '#core/ai/reader'
import { computeBoxIoU, planSetOfMark } from '#core/ai/setOfMarkPlan'
import { anchorSyncHook, getLabelAnchor } from '#core/doc/anchor'
import { createDocStore } from '#core/doc/store'
import { makeBaseProject } from '#core/doc/testFixtures'
import { boxesOverlap, computeIndexedWorldAabb } from '#core/geometry/bounds2d'
import { wireEndpointSyncHook } from '#core/topology/wireData'
import type { Drawing, IObject } from '#core/types'

const chengjiangRaw = fs.readFileSync(
  new URL('../../../examples/chengjiang-110kV.json', import.meta.url),
  'utf8'
)

function loadChengjiangCopy(): Drawing {
  return JSON.parse(chengjiangRaw) as Drawing
}

const SAFE_SVG = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'

test('moveLabel：显式挂靠标签更新 anchor.dx/dy + summarizeDrawing 携带 { uuid, text, side } + 1 步 undo', () => {
  const doc: Drawing = {
    schemaVersion: 2,
    project: makeBaseProject(),
    children: [
      {
        tag: 'Img',
        uuid: 'dev-qf1',
        name: '进线断路器',
        position: [200, 200],
        size: [40, 60],
        src: SAFE_SVG,
        userData: { symbolId: '断路器2', portSize: [40, 60], ellipseData: [{ x: 20, y: 0 }, { x: 20, y: 60 }] }
      },
      {
        tag: 'Text',
        uuid: 'lbl-qf1',
        name: 'QF1',
        text: 'QF1',
        position: [252, 230],
        rotate: 0,
        style: { fontSize: 14, textAlign: 'left', textBaseline: 'middle' },
        userData: { anchor: { id: 'dev-qf1', dx: 32, dy: 0 } }
      }
    ]
  }
  const beforeJson = JSON.stringify(doc)
  const summary0 = summarizeDrawing(doc)
  assert.deepEqual(summary0.devices[0].anchoredLabels, [{ uuid: 'lbl-qf1', text: 'QF1', side: 'right' }])
  assert.match(formatDrawingSummaryText(summary0), /lbl-qf1:"QF1"@right/)

  const store = createDocStore(doc, { derive: [wireEndpointSyncHook, anchorSyncHook] })
  const parsed = parseEditOpsFromText('```json\n{"ops":[{"op":"moveLabel","id":"lbl-qf1","side":"left","gap":12}]}\n```')
  assert.equal(parsed.ok, true)

  const res = applyEditOps(store, parsed.ops)
  assert.equal(res.ok, true)
  const hostBox = computeIndexedWorldAabb(store.index, 'dev-qf1')!
  const lblBox = computeIndexedWorldAabb(store.index, 'lbl-qf1')!
  assert.ok(Math.abs(hostBox.minX - lblBox.maxX - 12) < 1e-2, '挂靠标签应精确贴在宿主左侧 12px 处')
  assert.equal(getLabelAnchor(store.index.byUuid.get('lbl-qf1')!.record)?.id, 'dev-qf1')
  assert.equal(summarizeDrawing(store.doc).devices[0].anchoredLabels?.[0].side, 'left')

  // 非 Text 节点与超范围 gap 严格拦截
  const badTarget = previewEditOps(store.doc, [{ op: 'moveLabel', id: 'dev-qf1', side: 'top' }])
  assert.equal(badTarget.ok, false)
  assert.equal(badTarget.issues[0]?.code, 'OP_INVALID_PAYLOAD')
  const badGap = parseEditOpsFromText(JSON.stringify([{ op: 'moveLabel', id: 'lbl-qf1', side: 'top', gap: 150 }]))
  assert.equal(badGap.ok, false)

  store.undo()
  assert.equal(JSON.stringify(store.doc), beforeJson)
})

test('moveLabel：澄江 110kV 老图自由文本自动关联宿主避让重叠，其余 246 原图元 0 改动且 1 步 undo 逐字节还原', () => {
  const originalDoc = loadChengjiangCopy()
  assert.equal(originalDoc.children.length, 247)
  const originalJson = JSON.stringify(originalDoc)

  const store = createDocStore(loadChengjiangCopy(), {
    derive: [wireEndpointSyncHook, anchorSyncHook]
  })
  const beforeRefs = new Map(store.doc.children.map(c => [c.uuid, c]))

  // label-cb901 ("QF901") 在原图中与 Img:q901 包围盒重叠，未传 near 时自动关联 q901 并移至右侧默认 gap=8px
  const beforeQ901Box = computeIndexedWorldAabb(store.index, 'q901')!
  const beforeLblBox = computeIndexedWorldAabb(store.index, 'label-cb901')!
  assert.equal(boxesOverlap(beforeQ901Box, beforeLblBox, 0), true, '原图 label-cb901 与 q901 存在初始重叠')

  const applied = applyEditOps(store, [{ op: 'moveLabel', id: 'label-cb901', side: 'right' }])
  assert.equal(applied.ok, true)
  assert.equal(store.historyDepth, 1)

  const afterLblBox = computeIndexedWorldAabb(store.index, 'label-cb901')!
  assert.equal(boxesOverlap(beforeQ901Box, afterLblBox, 0), false)
  assert.ok(Math.abs(afterLblBox.minX - (beforeQ901Box.maxX + 8)) < 1e-2, '默认 gap 应精确为 8px')

  // 验证除 label-cb901 外的其余 246 个原图元 100% 零改动（对象引用与内容完全不变）
  let untouchedCount = 0
  for (const [uuid, prevRef] of beforeRefs.entries()) {
    if (uuid === 'label-cb901') continue
    const curRef = store.index.byUuid.get(uuid)?.record
    assert.equal(curRef, prevRef, `无关图元 ${uuid} 必须 0 改动`)
    untouchedCount++
  }
  assert.equal(untouchedCount, 246)

  store.undo()
  assert.equal(store.historyDepth, 0)
  assert.equal(JSON.stringify(store.doc), originalJson)
})

test('EditOp.move：目标为 Text 且未显式传 gap 时默认 gap = 8px（设备目标仍保持 48px）', () => {
  const doc: Drawing = {
    schemaVersion: 2,
    project: makeBaseProject(),
    children: [
      { tag: 'Img', uuid: 'host-a', name: 'A', position: [300, 200], size: [40, 40], src: SAFE_SVG },
      { tag: 'Img', uuid: 'dev-b', name: 'B', position: [100, 100], size: [40, 40], src: SAFE_SVG },
      {
        tag: 'Text',
        uuid: 'txt-free',
        name: '说明',
        text: '测试标签',
        position: [100, 200],
        style: { fontSize: 14, textAlign: 'left', textBaseline: 'top' }
      }
    ]
  }
  const store = createDocStore(doc, { derive: [wireEndpointSyncHook, anchorSyncHook] })
  const r = applyEditOps(store, [
    { op: 'move', id: 'txt-free', near: 'host-a', side: 'bottom' },
    { op: 'move', id: 'dev-b', near: 'host-a', side: 'top' }
  ])
  assert.equal(r.ok, true)
  const hostBox = computeIndexedWorldAabb(store.index, 'host-a')!
  const txtBox = computeIndexedWorldAabb(store.index, 'txt-free')!
  const devBox = computeIndexedWorldAabb(store.index, 'dev-b')!
  assert.ok(Math.abs(txtBox.minY - (hostBox.maxY + 8)) < 1e-2, 'Text 默认 move gap 应为 8px')
  assert.ok(Math.abs(hostBox.minY - devBox.maxY - 48) < 1e-2, 'Img 默认 move gap 应保持 48px')
})

test('planSetOfMark：澄江 110kV 视口碰撞预检 T1..Tk、总数 <= 60 截断与结构化映射表', () => {
  const doc = loadChengjiangCopy()
  const plan = planSetOfMark(doc, { maxImageSide: 1280 })
  assert.ok(plan.imageWidth <= 1280 && plan.imageHeight <= 1280)
  assert.ok(plan.marks.length <= 60, `总角标数 ${plan.marks.length} 必须 <= 60`)
  assert.ok(plan.primaryCount <= 45)
  assert.ok(plan.collidingLabelCount > 0 && plan.collidingLabelCount <= 15, '应自动检出澄江重叠标签 T1..Tk')
  assert.equal(plan.extraLabelCount, 0, '未开启 includeAllLabels 且大视口对象 > 25 时普通不重叠文字不打标')
  assert.match(plan.promptMappingText, /\[1\] -> uuid="/)
  assert.match(plan.promptMappingText, /T1 -> uuid="/)
  assert.match(plan.promptMappingText, /overlapWith=/)

  // 开启 includeAllLabels 补标时总标记数仍严格封顶 <= 60 并记录 truncatedCount
  const fullPlan = planSetOfMark(doc, { includeAllLabels: true })
  assert.ok(fullPlan.marks.length <= 60)
  assert.ok(fullPlan.truncatedCount > 0)
  for (let i = 0; i < fullPlan.marks.length; i++) {
    for (let j = i + 1; j < fullPlan.marks.length; j++) {
      assert.equal(computeBoxIoU(fullPlan.marks[i].badgeWorldBox, fullPlan.marks[j].badgeWorldBox), 0)
    }
  }
})

test('planSetOfMark：宿主中心距 >= 28px 密集阵列全部角标 IoU = 0，极密贴死区安全退让不叠压', () => {
  const spacedChildren: IObject[] = []
  // 构造 6x6 = 36 个宿主中心距恰好 32px (>= 28px) 的紧凑阵列
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 6; col++) {
      const idx = row * 6 + col + 1
      spacedChildren.push({
        tag: 'Img',
        uuid: `dev-${idx}`,
        name: `设备${idx}`,
        position: [120 + col * 32, 120 + row * 32],
        size: [16, 16],
        src: SAFE_SVG
      })
    }
  }
  const spacedDoc: Drawing = { schemaVersion: 2, project: makeBaseProject(), children: spacedChildren }
  const plan = planSetOfMark(spacedDoc, {
    viewportWorld: { minX: 0, minY: 0, maxX: 640, maxY: 480 },
    viewportWidth: 640,
    viewportHeight: 480
  })
  assert.ok(plan.marks.length >= 20)
  for (let i = 0; i < plan.marks.length; i++) {
    for (let j = i + 1; j < plan.marks.length; j++) {
      assert.equal(
        computeBoxIoU(plan.marks[i].badgeWorldBox, plan.marks[j].badgeWorldBox),
        0,
        `角标 ${plan.marks[i].token} 与 ${plan.marks[j].token} 严禁重叠`
      )
    }
  }

  // 构造 40 个完全同坐标贴死的对象：无安全空位时必须舍弃低优先角标记录 truncatedCount，保留角标仍 100% IoU = 0
  const stacked: IObject[] = Array.from({ length: 40 }, (_, i) => ({
    tag: 'Img',
    uuid: `stack-${i}`,
    name: `叠放${i}`,
    position: [200, 200],
    size: [14, 14],
    src: SAFE_SVG
  }))
  const stackedPlan = planSetOfMark({ schemaVersion: 2, project: makeBaseProject(), children: stacked })
  assert.ok(stackedPlan.truncatedCount > 0, '极密贴死区无空位时应安全舍弃并计入 truncatedCount')
  for (let i = 0; i < stackedPlan.marks.length; i++) {
    for (let j = i + 1; j < stackedPlan.marks.length; j++) {
      assert.equal(computeBoxIoU(stackedPlan.marks[i].badgeWorldBox, stackedPlan.marks[j].badgeWorldBox), 0)
    }
  }
})
