import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeBomCsv, extractDrawingBom } from '#core/delivery/bom'
import {
  buildSafeDeliveryFilename,
  decodeCsvText,
  encodeCsvCell,
  encodeCsvWithBom,
  escapeCsvCell,
  sanitizeCsvFormula,
  UTF8_BOM
} from '#core/delivery/csvSafe'
import {
  encodeWirelistCsv,
  extractDrawingWirelist,
  OPEN_ENDED_TERMINAL_LABEL
} from '#core/delivery/wirelist'
import type { Drawing } from '#core/types'

test('csvSafe：防公式注入（含前导空白）、保留纯负数、RFC4180 转义与安全文件名', () => {
  assert.equal(sanitizeCsvFormula('=CMD()'), "'=CMD()")
  assert.equal(sanitizeCsvFormula('  @SUM(A1)'), "'  @SUM(A1)")
  assert.equal(sanitizeCsvFormula('-18.5'), '-18.5')
  assert.equal(escapeCsvCell('主变,"1#"'), '"主变,""1#"""')

  const csv = encodeCsvWithBom(['列A', '列B'], [['=1+1', '-20']])
  assert.equal(csv.startsWith(UTF8_BOM), true)
  assert.equal(decodeCsvText(encodeCsvCell('=A1').replace(/^"|"$/g, '')), '=A1')

  const fname = buildSafeDeliveryFilename('测试站'.repeat(80) + ':*?', '-接线表.csv')
  assert.ok(new TextEncoder().encode(fname).length <= 255)
})

test('BOM 与端子接线表纯内核提取：同母线分支隔离、T接共享网络号且假母线（hittable=false）自动过滤', () => {
  const doc: Drawing = {
    schemaVersion: 2,
    project: {
      name: '内核交付测试站',
      description: '',
      background: '#F6F9FD',
      sources: [{ id: 'sim', name: '模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }],
      entities: [
        { id: 'ent-bus', code: 'B10', name: '10kV母线', kind: '母线', voltage: '10 kV', location: '' },
        { id: 'ent-qf1', code: 'QF1', name: '1#断路器', kind: '断路器', voltage: '10 kV', location: '' },
        { id: 'ent-qf2', code: 'QF2', name: '2#断路器', kind: '断路器', voltage: '10 kV', location: '' }
      ],
      points: []
    },
    children: [
      {
        tag: 'Line',
        uuid: 'bus-1',
        name: '10kV母线',
        hittable: true,
        points: [
          [0, 40],
          [200, 40]
        ],
        userData: { role: 'busbar', entityId: 'ent-bus' }
      },
      {
        tag: 'Line',
        uuid: 'fake-bus-deco',
        name: '背景装饰线',
        hittable: false,
        points: [
          [0, 10],
          [200, 10]
        ],
        userData: { role: 'busbar' }
      },
      {
        tag: 'Img',
        uuid: 'dev-1',
        name: '1#断路器',
        userData: {
          entityId: 'ent-qf1',
          ellipseData: [{ x: 10, y: 0, name: 'IN' }]
        }
      },
      {
        tag: 'Img',
        uuid: 'dev-2',
        name: '2#断路器',
        userData: {
          entityId: 'ent-qf2',
          ellipseData: [{ x: 10, y: 0 }]
        }
      },
      {
        tag: 'Line',
        uuid: 'w-1',
        points: [
          [20, 40],
          [20, 80]
        ],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-1', segmentIndex: 0, ratio: 0.1 },
            end: { targetId: 'dev-1', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-2',
        points: [
          [120, 40],
          [120, 80]
        ],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'bus-1', segmentIndex: 0, ratio: 0.6 },
            end: { targetId: 'dev-2', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Line',
        uuid: 'w-fake',
        points: [
          [50, 10],
          [50, 30]
        ],
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'fake-bus-deco', segmentIndex: 0, ratio: 0.25 }
          }
        }
      }
    ]
  }

  const bom = extractDrawingBom(doc, { mode: 'detailed', alreadyNormalized: true })
  // fake-bus-deco 作为非命中装饰线被跳过，绝不虚增为「母线（未命名）」
  assert.equal(bom.rows.length, 3)
  assert.equal(bom.skippedCount, 1)
  assert.ok(encodeBomCsv(bom).startsWith(UTF8_BOM))

  const wl = extractDrawingWirelist(doc, { alreadyNormalized: true })
  // w-1 与 w-2 分别独立挂接真母线，不互连；w-fake 指向假母线被判为两端悬空
  assert.equal(wl.netCount, 3)
  const fakeRow = wl.rows.find(r => r.openEnded)
  assert.ok(fakeRow)
  assert.equal(fakeRow.fromDevice, OPEN_ENDED_TERMINAL_LABEL)
  assert.ok(encodeWirelistCsv(wl).startsWith(UTF8_BOM))
})
