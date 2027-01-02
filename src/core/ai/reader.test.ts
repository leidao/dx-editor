import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  estimateTokenCount,
  formatDrawingSummaryText,
  readNodeDetails,
  summarizeDrawing
} from '#core/ai/reader'
import type { Drawing } from '#core/types'

const chengjiangRaw = fs.readFileSync(
  new URL('../../../examples/chengjiang-110kV.json', import.meta.url),
  'utf8'
)
const chengjiangDoc = JSON.parse(chengjiangRaw) as Drawing

test('summarizeDrawing：真实澄江 110kV 第一段读图零 SVG 泄漏且 token 压缩率 > 90%', () => {
  const summary = summarizeDrawing(chengjiangDoc, { selectedUuids: ['b10-1', 'q915', 'non-existent'] })
  const summaryJson = JSON.stringify(summary)
  const summaryText = formatDrawingSummaryText(summary)

  // 1. 严格剔除内嵌 SVG 与样式噪音
  assert.equal(summaryJson.includes('data:image/'), false)
  assert.equal(summaryText.includes('data:image/'), false)
  assert.equal(summaryJson.includes('hoverStyle'), false)
  assert.equal(summaryJson.includes('selectStyle'), false)
  assert.equal(summaryJson.includes('fillStyle'), false)

  // 2. 结构完整性：6 条有效母线、46 个导电设备、52 条有效连接导线、过滤有效选区
  assert.equal(summary.busbars.length, 6)
  assert.equal(summary.devices.length, 46)
  assert.equal(summary.wires.length, 52)
  assert.deepEqual(summary.selected, ['b10-1', 'q915'])

  const bus10I = summary.busbars.find(b => b.uuid === 'b10-1')
  assert.ok(bus10I)
  assert.deepEqual(bus10I.from, [0, 806])
  assert.deepEqual(bus10I.to, [822, 806])

  const q101 = summary.devices.find(d => d.uuid === 'q101')
  assert.ok(q101)
  assert.equal(q101.role, 'switch')
  assert.equal(q101.closed, true)
  assert.deepEqual(q101.ports, [0, 1])

  // 3. 真实字节与 token 压缩率核对
  const enc = new TextEncoder()
  const rawBytes = enc.encode(chengjiangRaw).byteLength
  const jsonBytes = enc.encode(summaryJson).byteLength
  const textBytes = enc.encode(summaryText).byteLength
  const rawTokens = estimateTokenCount(chengjiangRaw)
  const jsonTokens = estimateTokenCount(summaryJson)
  const textTokens = estimateTokenCount(summaryText)

  assert.ok(textBytes < rawBytes * 0.08, `文本摘要字节 ${textBytes} 应低于原文件 ${rawBytes} 的 8%`)
  assert.ok(jsonBytes < rawBytes * 0.12, `JSON 摘要字节 ${jsonBytes} 应低于原文件 ${rawBytes} 的 12%`)
  assert.ok(textTokens < rawTokens * 0.08, `文本摘要 token ${textTokens} 应低于原文件 ${rawTokens} 的 8%`)
  assert.ok(jsonTokens < rawTokens * 0.12, `JSON 摘要 token ${jsonTokens} 应低于原文件 ${rawTokens} 的 12%`)
})

test('summarizeDrawing：假母线（hittable: false）与装饰线（role: drawing）严格剔除，显式挂靠标签自动汇总', () => {
  const doc: Drawing = {
    schemaVersion: 2,
    project: chengjiangDoc.project,
    children: [
      {
        tag: 'Line',
        uuid: 'bus-real',
        name: '真母线',
        position: [0, 100],
        points: [[0, 0], [300, 0]],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: 'bus-fake',
        name: '假母线装饰框',
        hittable: false,
        position: [0, 200],
        points: [[0, 0], [300, 0]],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Line',
        uuid: 'line-deco',
        name: '手绘分割线',
        position: [0, 300],
        points: [[0, 0], [100, 0]],
        userData: { role: 'drawing' }
      },
      {
        tag: 'Img',
        uuid: 'dev-1',
        name: '出线开关',
        position: [80, 120],
        size: [20, 70],
        src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
        userData: { symbolId: '断路器2', ellipseData: [{ x: 10, y: 65 }, { x: 10, y: 5 }] }
      },
      {
        tag: 'Text',
        uuid: 'lbl-1',
        name: 'QF201',
        text: 'QF201',
        position: [115, 155],
        userData: { anchor: { id: 'dev-1', dx: 25, dy: 0 } }
      }
    ]
  }
  const summary = summarizeDrawing(doc)
  assert.deepEqual(summary.busbars.map(b => b.uuid), ['bus-real'])
  assert.equal(summary.wires.length, 0)
  assert.equal(summary.devices.length, 1)
  assert.deepEqual(summary.devices[0].labels, ['QF201'])
})

test('readNodeDetails：第二段按需点查返回完整坐标/端口/绑定/关联导线，并默认剥离超长 SVG src', () => {
  const details = readNodeDetails(chengjiangDoc, ['t1', 'q101-lower', 'missing-id'])
  assert.equal(details.length, 2)

  const t1 = details[0]
  assert.equal(t1.uuid, 't1')
  assert.equal(t1.src, undefined, '默认剥离超长 SVG data URI')
  assert.equal(t1.hasEmbeddedSrc, true)
  assert.equal(t1.ports?.length, 3)
  assert.ok((t1.bindings?.length ?? 0) >= 1)
  assert.equal(t1.connectedWireIds?.length, 3)

  const withSrc = readNodeDetails(chengjiangDoc, ['t1'], { includeImageSrc: true })
  assert.ok(withSrc[0].src?.startsWith('data:image/svg+xml,'))
})
