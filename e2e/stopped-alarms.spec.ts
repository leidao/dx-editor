import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { WebSocketServer } from 'ws'
import type { Drawing } from '../src/monitor/model'
import { expect, load, station, test, type Page } from './fixtures'

const ISO_UTC_MS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function parseCsv(text: string): { headers: string[], rows: Record<string, string>[] } {
  expect(text.charCodeAt(0)).toBe(0xfeff)
  const body = text.slice(1)
  const records: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (quoted) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"'
          i++
        } else {
          quoted = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      quoted = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r' && body[i + 1] === '\n') {
      row.push(field)
      records.push(row)
      row = []
      field = ''
      i++
    } else if (ch === '\n') {
      row.push(field)
      records.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    records.push(row)
  }

  const [headers = [], ...data] = records
  const rows = data.map(cols => {
    const record: Record<string, string> = {}
    headers.forEach((header, idx) => {
      record[header] = cols[idx] ?? ''
    })
    return record
  })
  return { headers, rows }
}

async function exportCsv(page: Page, label: string, keyword: string) {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: label, exact: true }).click()
  const file = await downloadPromise
  expect(file.suggestedFilename()).toContain(keyword)
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  const text = await readFile(await file.path(), 'utf8')
  expect(text.charCodeAt(0)).toBe(0xfeff)
  expect(text).toContain('\r\n')
  return text
}

function buildSyntheticDrawing(wsUrl: string): Drawing {
  return {
    schemaVersion: 2,
    project: {
      name: '采集中止告警联调',
      description: '外部 WebSocket 手动断开采集中止告警独立合成工程',
      background: '#F6F9FD',
      sources: [
        { id: 'ws-src', name: 'WS主通道', kind: 'ws', url: wsUrl, intervalMs: 1000, staleMs: 60_000 },
        { id: 'sim-src', name: '本地模拟源', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }
      ],
      entities: [
        { id: 'ent-ws', name: '一号主变进线柜', code: 'QF-WS-01', kind: 'breaker', voltage: '10kV', location: '高压室A' },
        { id: 'ent-sim', name: '二号主变进线柜', code: 'QF-SIM-02', kind: 'breaker', voltage: '10kV', location: '高压室B' }
      ],
      points: [
        {
          id: 'ws-over',
          name: 'WS母线电流',
          entityId: 'ent-ws',
          sourceId: 'ws-src',
          key: 'bus.current',
          type: 'number',
          unit: 'A',
          precision: 1,
          low: 0,
          high: 160,
          trueText: '合闸',
          falseText: '分闸',
          simulation: { mode: 'constant', value: 100, amplitude: 0, periodSec: 20 }
        },
        {
          id: 'ws-ok',
          name: 'WS母线电压',
          entityId: 'ent-ws',
          sourceId: 'ws-src',
          key: 'bus.voltage',
          type: 'number',
          unit: 'kV',
          precision: 2,
          low: 9.5,
          high: 11.0,
          trueText: '合闸',
          falseText: '分闸',
          simulation: { mode: 'constant', value: 10.4, amplitude: 0, periodSec: 20 }
        },
        {
          id: 'sim-over',
          name: '模拟母线电流',
          entityId: 'ent-sim',
          sourceId: 'sim-src',
          key: 'sim.current',
          type: 'number',
          unit: 'A',
          precision: 1,
          low: 0,
          high: 150,
          trueText: '合闸',
          falseText: '分闸',
          simulation: { mode: 'constant', value: 175, amplitude: 0, periodSec: 20 }
        }
      ]
    },
    children: []
  }
}

test('manual disconnect moves external alarm to stopped collection, preserves ack in UI/CSV, isolates other sources, and creates a new unack alarm on reconnect', async ({ page }) => {
  await station(page)
  const origin = new URL(page.url()).origin

  let connections = 0
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port: 0,
    maxPayload: 1024,
    verifyClient: info => info.origin === origin
  })
  server.on('connection', client => {
    connections++
    client.on('error', () => client.terminate())
    client.once('message', () => client.close(1008, 'Read only'))
    const now = Date.now()
    client.send(JSON.stringify({
      bus: {
        current: { value: 185, ts: now },
        voltage: { value: 10.4, ts: now }
      }
    }))
  })

  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a loopback port')
    const wsUrl = `ws://127.0.0.1:${address.port}/stream`

    const doc = buildSyntheticDrawing(wsUrl)
    await load(page, doc)
    await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)

    await page.getByRole('button', { name: '运行预览' }).click()
    const preview = page.getByRole('dialog', { name: '运行预览' })
    await expect(preview).toBeVisible()

    const wsOverReadout = preview.locator('[data-point-id="ws-over"] strong')
    const wsOkReadout = preview.locator('[data-point-id="ws-ok"] strong')
    const simOverReadout = preview.locator('[data-point-id="sim-over"] strong')

    // Before consent: WS is offline with 0 connections, local sim source is already over-limit.
    await expect(wsOverReadout).toContainText('离线')
    await expect(simOverReadout).toHaveText('175.0 A')
    expect(connections).toBe(0)

    const sourcesTab = preview.getByRole('button', { name: '数据源状态', exact: true })
    const openLiveTab = async () => {
      await preview.getByTestId('drawer-tab-telemetry-alarms').click()
      await preview.getByRole('button', { name: '实时数据', exact: true }).click()
    }
    const wsCard = preview.locator('.dx-connection-card', { hasText: 'WS主通道' })
    const consentDialog = page.getByRole('dialog', { name: '连接外部数据源' })

    const authorizeAndConnect = async (expectedConnections: number) => {
      await sourcesTab.click()
      await wsCard.getByRole('button', { name: '连接数据源' }).click()
      await expect(consentDialog.getByText(wsUrl, { exact: true })).toBeVisible()
      await consentDialog.getByRole('button', { name: '仅本次连接' }).click()
      await expect.poll(() => connections).toBe(expectedConnections)
      await expect.poll(() => server.clients.size).toBe(1)
      await expect(wsCard).toContainText('采集中')
    }

    // 1. First authorization & fixed-value over-limit push
    await authorizeAndConnect(1)
    await openLiveTab()
    await expect(wsOverReadout).toHaveText('185.0 A')
    await expect(wsOkReadout).toHaveText('10.40 kV')
    await expect(simOverReadout).toHaveText('175.0 A')

    // 2. Verify both active alarms and acknowledge both
    await preview.getByRole('button', { name: '2 告警' }).click()
    const wsIncident = preview.locator('.dx-incident[data-point-id="ws-over"]')
    const simIncident = preview.locator('.dx-incident[data-point-id="sim-over"]')
    await expect(wsIncident).toBeVisible()
    await expect(simIncident).toBeVisible()

    const wsAlarmId = await wsIncident.getAttribute('data-alarm-id')
    const simAlarmId = await simIncident.getAttribute('data-alarm-id')
    expect(wsAlarmId).toBeTruthy()
    expect(simAlarmId).toBeTruthy()

    await wsIncident.getByRole('button', { name: '确认告警' }).click()
    await expect(wsIncident).toContainText('已确认，等待恢复')
    const wsAckTime = await wsIncident.locator('time[aria-label="确认时间"]').getAttribute('datetime')
    expect(wsAckTime).toMatch(ISO_UTC_MS)

    await simIncident.getByRole('button', { name: '确认告警' }).click()
    await expect(simIncident).toContainText('已确认，等待恢复')
    const simAckTime = await simIncident.locator('time[aria-label="确认时间"]').getAttribute('datetime')
    expect(simAckTime).toMatch(ISO_UTC_MS)

    // 3. Manual disconnect WS source -> gateway socket released, WS data offline, sim unaffected
    await sourcesTab.click()
    await wsCard.getByRole('button', { name: '断开连接' }).click()
    await expect(wsCard).toContainText('已断开')
    await expect.poll(() => server.clients.size).toBe(0)

    await openLiveTab()
    await expect(wsOverReadout).toContainText('离线')
    await expect(wsOkReadout).toContainText('离线')
    await expect(simOverReadout).toHaveText('175.0 A')

    // 4. Verify alarm tabs: not in Active, not in Recovered, present in 采集中止 with 手动断开 & original ack time
    await preview.getByRole('button', { name: '1 告警' }).click()
    await expect(preview.locator('.dx-incident[data-point-id="ws-over"]')).toHaveCount(0)
    await expect(preview.locator('.dx-incident[data-point-id="ws-ok"]')).toHaveCount(0)
    await expect(simIncident).toHaveCount(1)
    await expect(simIncident).toHaveAttribute('data-alarm-id', simAlarmId!)
    await expect(simIncident).toContainText('已确认，等待恢复')
    await expect(simIncident.locator('time[aria-label="确认时间"]')).toHaveAttribute('datetime', simAckTime!)

    await preview.getByRole('button', { name: '已恢复', exact: true }).click()
    await expect(preview.locator('.dx-incident[data-point-id="ws-over"]')).toHaveCount(0)
    await expect(preview.locator('.dx-incident')).toHaveCount(0)

    await preview.getByRole('button', { name: '采集中止', exact: true }).click()
    const stoppedCards = preview.locator('.dx-incident')
    await expect(stoppedCards).toHaveCount(1)
    const wsStopped = preview.locator('.dx-incident[data-point-id="ws-over"]')
    await expect(wsStopped).toHaveAttribute('data-alarm-id', wsAlarmId!)
    await expect(wsStopped).toContainText('手动断开')
    await expect(wsStopped.locator('time[aria-label="确认时间"]')).toHaveAttribute('datetime', wsAckTime!)

    // 5. Export samples & alarms CSV from the same frozen snapshot and verify by column
    await preview.getByTestId('preview-more-menu').click()
    await page.getByTestId('more-export-records').click()
    const exportDialog = page.getByRole('dialog', { name: '导出运行记录' })
    await expect(exportDialog).toBeVisible()
    const capturedAt = await exportDialog.locator('time').getAttribute('datetime')
    expect(capturedAt).toMatch(ISO_UTC_MS)

    const sampleCsvText = await exportCsv(page, '下载测点快照 CSV', '测点快照')
    const alarmCsvText = await exportCsv(page, '下载告警记录 CSV', '告警记录')
    expect(sampleCsvText).not.toContain('127.0.0.1')
    expect(alarmCsvText).not.toContain('127.0.0.1')

    const sampleCsv = parseCsv(sampleCsvText)
    const wsSampleRow = sampleCsv.rows.find(r => r['测点ID'] === 'ws-over')
    const simSampleRow = sampleCsv.rows.find(r => r['测点ID'] === 'sim-over')
    expect(wsSampleRow).toBeTruthy()
    expect(wsSampleRow!['快照时间']).toBe(capturedAt)
    expect(wsSampleRow!['质量']).toBe('离线')
    expect(wsSampleRow!['原始值']).toBe('')
    expect(wsSampleRow!['状态']).toBe('通信中断')
    expect(simSampleRow).toBeTruthy()
    expect(simSampleRow!['快照时间']).toBe(capturedAt)
    expect(simSampleRow!['质量']).toBe('正常')
    expect(simSampleRow!['原始值']).toBe('175')
    expect(simSampleRow!['状态']).toBe('超上限')

    const alarmCsv = parseCsv(alarmCsvText)
    expect(alarmCsv.headers).toContain('当前状态')
    expect(alarmCsv.headers).toContain('恢复时间')
    expect(alarmCsv.headers).toContain('停止采集时间')
    expect(alarmCsv.rows.find(r => r['测点ID'] === 'ws-ok')).toBeUndefined()

    const wsAlarmRow = alarmCsv.rows.find(r => r['测点ID'] === 'ws-over')
    expect(wsAlarmRow).toBeTruthy()
    expect(wsAlarmRow!['快照时间']).toBe(capturedAt)
    expect(wsAlarmRow!['告警ID']).toBe(wsAlarmId)
    expect(wsAlarmRow!['告警类型']).toBe('超上限')
    expect(wsAlarmRow!['是否确认']).toBe('是')
    expect(wsAlarmRow!['确认时间']).toBe(wsAckTime)
    expect(wsAlarmRow!['当前状态']).toBe('手动断开')
    expect(wsAlarmRow!['恢复时间']).toBe('')
    expect(wsAlarmRow!['停止采集时间']).toMatch(ISO_UTC_MS)

    const simAlarmRow = alarmCsv.rows.find(r => r['测点ID'] === 'sim-over')
    expect(simAlarmRow).toBeTruthy()
    expect(simAlarmRow!['快照时间']).toBe(capturedAt)
    expect(simAlarmRow!['告警ID']).toBe(simAlarmId)
    expect(simAlarmRow!['当前状态']).toBe('活动')
    expect(simAlarmRow!['是否确认']).toBe('是')
    expect(simAlarmRow!['确认时间']).toBe(simAckTime)
    expect(simAlarmRow!['恢复时间']).toBe('')
    expect(simAlarmRow!['停止采集时间']).toBe('')

    await exportDialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(exportDialog).toBeHidden()

    // 6. Re-authorize WS source -> new over-limit alarm must NOT inherit previous acknowledgement
    await authorizeAndConnect(2)
    await openLiveTab()
    await expect(wsOverReadout).toHaveText('185.0 A')

    await preview.getByRole('button', { name: '2 告警' }).click()
    await preview.getByRole('button', { name: '活动告警', exact: true }).click()
    const wsNewIncident = preview.locator('.dx-incident[data-point-id="ws-over"]')
    await expect(wsNewIncident).toBeVisible()
    const newWsAlarmId = await wsNewIncident.getAttribute('data-alarm-id')
    expect(newWsAlarmId).toBeTruthy()
    expect(newWsAlarmId).not.toBe(wsAlarmId)
    await expect(wsNewIncident.getByRole('button', { name: '确认告警' })).toBeVisible()
    await expect(wsNewIncident).not.toContainText('已确认，等待恢复')
    await expect(wsNewIncident.locator('time[aria-label="确认时间"]')).toHaveCount(0)

    // Other source remains unaffected
    await expect(simIncident).toHaveAttribute('data-alarm-id', simAlarmId!)
    await expect(simIncident).toContainText('已确认，等待恢复')

    // Previous stopped record remains in 采集中止
    await preview.getByRole('button', { name: '采集中止', exact: true }).click()
    await expect(wsStopped).toHaveAttribute('data-alarm-id', wsAlarmId!)
    await expect(wsStopped).toContainText('手动断开')
    await expect(wsStopped.locator('time[aria-label="确认时间"]')).toHaveAttribute('datetime', wsAckTime!)

    // Exit preview and confirm second WS connection is released
    await preview.getByRole('button', { name: '返回编辑' }).click()
    await expect(preview).toHaveCount(0)
    await expect.poll(() => server.clients.size).toBe(0)
  } finally {
    const closed = once(server, 'close')
    server.close()
    for (const client of server.clients) client.terminate()
    await closed
  }
})
