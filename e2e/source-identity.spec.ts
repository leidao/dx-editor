import { once } from 'node:events'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import type { Locator } from '@playwright/test'
import { createBinding, createPoint, emptyProject } from '../src/monitor/model'
import { expect, load, station, test as base } from './fixtures'

const channels = [
  { kind: 'http', name: '北侧主通道', protocol: 'HTTP', pointId: 'pt-http' },
  { kind: 'ws', name: '南侧备用通道', protocol: 'WebSocket', pointId: 'pt-ws' }
] as const
type Channel = typeof channels[number]

function drawing(urls: Record<Channel['kind'], string>) {
  const project = emptyProject('双源母线电流')
  const entityId = 'east'
  project.entities.push({ id: entityId, code: 'QF-EAST-01', name: '进线柜', kind: '断路器', voltage: '10 kV', location: '高压室' })
  project.sources = channels.map(({ kind, name }) => ({
    id: 'src-' + kind, name, kind, url: urls[kind], intervalMs: 1000, staleMs: 60_000
  }))
  project.points = channels.map(({ kind, pointId }) => createPoint(entityId, 'src-' + kind, {
    id: pointId, name: '母线电流', key: 'bus.current', unit: 'A', high: 160
  }))
  const children = project.points.map(({ id, name }, index) => ({
    tag: 'Text', uuid: 'readout-' + id, name, position: [100 + 320 * index, 120], text: '—',
    style: { fillStyle: '#183452', fontSize: 18, textAlign: 'left', textBaseline: 'middle' },
    userData: { entityId, widget: 'readout', bindings: [createBinding(id)] }
  }))
  return { schemaVersion: 2, project, children }
}

type Gateways = { preview: Locator, prompt: Locator, hits: { http: number, ws: number } }
const test = base.extend<{ gateways: Gateways }>({
  gateways: async ({ page }, use) => {
    await station(page)
    const origin = new URL(page.url()).origin
    const hits = { http: 0, ws: 0 }
    // Identical readings keep the source as the only distinguishing part of the alarm.
    const payload = JSON.stringify({ bus: { current: 185 } })
    const http = createServer((request, response) => {
      hits.http++
      if (request.headers.origin !== origin) return response.writeHead(403).end()
      if (request.method !== 'GET' || request.url !== '/data') return response.writeHead(405).end()
      response.writeHead(200, {
        'Access-Control-Allow-Origin': origin, 'Content-Type': 'application/json', 'Cache-Control': 'no-store'
      }).end(payload)
    })
    const ws = new WebSocketServer({
      host: '127.0.0.1', port: 0, path: '/stream', maxPayload: 1024,
      verifyClient: info => info.origin === origin
    })
    ws.on('connection', client => {
      hits.ws++
      client.once('message', () => client.close(1008, 'Read only'))
      client.on('error', () => client.terminate())
      client.send(payload)
    })
    try {
      http.listen(0, '127.0.0.1')
      await Promise.all([once(http, 'listening'), once(ws, 'listening')])
      const httpAddress = http.address()
      const wsAddress = ws.address()
      if (!httpAddress || typeof httpAddress === 'string' || !wsAddress || typeof wsAddress === 'string') {
        throw new Error('Expected loopback ports')
      }
      const doc = drawing({
        http: `http://127.0.0.1:${httpAddress.port}/data`, ws: `ws://127.0.0.1:${wsAddress.port}/stream`
      })
      await load(page, doc)
      await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
      await page.getByRole('button', { name: '运行预览' }).click()
      const preview = page.getByRole('dialog', { name: '运行预览' })
      if (page.viewportSize()!.width < 850) await preview.getByTitle('展开监视面板').click()
      await preview.getByRole('button', { name: '数据源状态', exact: true }).click()
      const prompt = page.getByRole('dialog', { name: '连接外部数据源' })
      await use({ preview, prompt, hits })
    } finally {
      const closed = Promise.all([once(http, 'close'), once(ws, 'close')])
      http.close()
      http.closeAllConnections()
      ws.close()
      for (const client of ws.clients) client.terminate()
      await closed
    }
  }
})

function connection(preview: Locator, channel: Channel) {
  return preview.locator('.dx-connection-card').filter({ hasText: channel.name })
}

async function connectBoth({ preview, prompt }: Gateways) {
  for (const channel of channels) {
    const card = connection(preview, channel)
    await card.getByRole('button', { name: '连接数据源' }).click()
    await prompt.getByRole('button', { name: '仅本次连接' }).click()
    await expect(card).toContainText('采集中')
  }
  await preview.getByTestId('drawer-tab-telemetry-alarms').click()
  await expect(preview.getByRole('button', { name: '2 告警' })).toBeVisible()
}

async function checkIdentity(item: Locator, channel: Channel) {
  await expect(item).toBeVisible()
  const text = await item.innerText()
  expect.soft(text, channel.pointId).toContain(channel.name)
  const other = channel === channels[0] ? channels[1] : channels[0]
  expect.soft(text, channel.pointId).not.toContain(other.name)
  expect.soft(text, channel.pointId).toContain(channel.protocol)
  expect.soft(text, channel.pointId).not.toContain('127.0.0.1')
}

for (const [width, height] of [[1366, 768], [390, 780]]) {
  test.describe(`two identical readings at ${width}px`, () => {
    test.use({ viewport: { width, height } })

    async function locate(preview: Locator, card: Locator, channel: Channel) {
      await card.getByRole('button', { name: '定位', exact: true }).click()
      await checkIdentity(preview.locator('.dx-map-location'), channel)
      if (width < 850) await preview.getByTitle('展开监视面板').click()
      const located = preview.locator('.dx-signal.is-located')
      await expect(located).toHaveAttribute('data-point-id', channel.pointId)
      await expect(located.locator('.dx-signal-row')).toHaveAttribute('aria-expanded', 'false')
      await checkIdentity(located, channel)
    }

    test('alarm cards, collapsed rows and both location indicators identify the source', async ({ gateways }) => {
      const { preview } = gateways
      await connectBoth(gateways)
      await preview.getByRole('button', { name: '实时数据' }).click()
      for (const channel of channels) {
        const row = preview.locator(`.dx-signal[data-point-id="${channel.pointId}"]`)
        await expect(row.locator('.dx-signal-row')).toHaveAttribute('aria-expanded', 'false')
        await expect(row).toContainText('185.0 A')
        await checkIdentity(row, channel)
      }
      for (const channel of channels) {
        await preview.getByRole('button', { name: '2 告警' }).click()
        const card = preview.locator(`.dx-incident[data-point-id="${channel.pointId}"]`)
        await expect(card).toContainText('超上限')
        await expect(card).toContainText('185.0 A')
        await checkIdentity(card, channel)
        await locate(preview, card, channel)
      }
    })

    test('source searches isolate readings, acknowledgement and location', async ({ gateways }) => {
      const { preview } = gateways
      await connectBoth(gateways)
      const search = preview.locator('.dx-live-filter input')
      await preview.getByRole('button', { name: '实时数据' }).click()
      for (const channel of channels) {
        await search.fill(channel.name)
        await expect.soft(preview.locator('.dx-signal'), channel.name)
          .toHaveAttribute('data-point-id', channel.pointId, { timeout: 1000 })
      }
      await preview.getByRole('button', { name: '2 告警' }).click()
      const cards = preview.locator('.dx-incident')
      const [primary, backup] = channels
      await search.fill(primary.name)
      await expect(cards).toHaveCount(1)
      await expect(cards).toHaveAttribute('data-point-id', primary.pointId)
      await cards.getByRole('button', { name: '确认告警' }).click()
      await search.fill('')
      await expect(cards).toHaveCount(2)
      await expect(preview.locator(`.dx-incident[data-point-id="${primary.pointId}"]`)).toContainText('已确认')
      await search.fill(backup.name)
      await expect(cards).toHaveCount(1)
      await expect(cards).toHaveAttribute('data-point-id', backup.pointId)
      await expect(cards.getByRole('button', { name: '确认告警' })).toBeVisible()
      await locate(preview, cards, backup)
    })
  })
}

test('immediate Escape cancels connection consent without requests or leaving preview', async ({ page, gateways }) => {
  const { preview, prompt, hits } = gateways
  for (const channel of channels) {
    const trigger = connection(preview, channel).getByRole('button', { name: '连接数据源' })
    await trigger.click()
    await prompt.waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await expect(prompt).toBeHidden({ timeout: 1500 })
    await expect(trigger).toBeFocused()
  }
  await expect(preview).toBeVisible()
  expect(hits).toEqual({ http: 0, ws: 0 })
})
