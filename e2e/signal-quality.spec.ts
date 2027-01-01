import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import type { Locator } from '@playwright/test'
import { download, expect, load, station, test as base } from './fixtures'

const staleMs = 60_000
type Gateway = { preview: Locator, send: (first: unknown, second?: unknown) => void }

const test = base.extend<{ gateway: Gateway }>({
  gateway: async ({ page }, use) => {
    await station(page)
    const drawing = await download(page)
    const origin = new URL(page.url()).origin
    const server = new WebSocketServer({
      host: '127.0.0.1', port: 0, maxPayload: 1024,
      verifyClient: info => info.origin === origin
    })
    server.on('connection', client => {
      client.once('message', () => client.close(1008, 'Read only'))
    })
    try {
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Expected a loopback port')
      const url = 'ws://127.0.0.1:' + address.port + '/stream'
      const { project } = drawing
      project.name = '双测点质量联调'
      project.sources[0] = { ...project.sources[0], kind: 'ws', url, staleMs }
      project.points = project.points.filter(point => ['tr1-voltage', 'tr2-voltage'].includes(point.id))
      project.entities = project.entities.filter(entity => ['tr1', 'tr2'].includes(entity.id))
      drawing.children = []
      await load(page, drawing)
      await expect(page.locator('.dx-project-title')).toContainText(project.name)
      await page.getByRole('button', { name: '运行预览' }).click()
      const preview = page.getByRole('dialog', { name: '运行预览' })
      await preview.getByTestId('drawer-tab-sources').click()
      await preview.getByRole('button', { name: '连接数据源' }).click()
      const prompt = page.getByRole('dialog', { name: '连接外部数据源' })
      await expect(prompt.getByText(url, { exact: true })).toBeVisible()
      expect(server.clients.size).toBe(0)
      await prompt.getByRole('button', { name: '仅本次连接' }).click()
      await expect(preview.getByText('等待数据')).toBeVisible()
      expect(server.clients.size).toBe(1)
      const [client] = server.clients
      await use({
        preview,
        send: (first, second) => client.send(JSON.stringify({ tr1: { voltage: first }, tr2: { voltage: second } }))
      })
      await preview.getByRole('button', { name: '返回编辑' }).click()
    } finally {
      const closed = once(server, 'close')
      server.close()
      for (const client of server.clients) client.terminate()
      await closed
    }
  }
})

test('empty objects and arrays do not bring a source online or block earlier fresh readings', async ({ gateway }) => {
  const { preview, send } = gateway
  const ts = Date.now() - 1000
  send({}, [])
  await expect(preview.getByTestId('monitor-alarm-badge')).toHaveText('2')
  expect.soft(await preview.getByTestId('drawer-source-summary').innerText()).toContain('在线源 0/1')
  expect.soft(await preview.getByText(/最后采样/).innerText()).toContain('暂无采样')
  await preview.getByTestId('drawer-tab-telemetry-alarms').click()
  await expect(preview.getByRole('button', { name: '2 告警' })).toBeVisible()
  await preview.getByRole('button', { name: '实时数据' }).click()
  await expect(preview.locator('.dx-signal strong.bad')).toHaveCount(2)

  send({ value: 12.34, ts }, { value: 12.56, ts })
  await preview.getByTestId('drawer-tab-sources').click()
  await expect(preview.getByTestId('drawer-source-summary')).toContainText('在线源 1/1')
  await expect(preview.getByText('正常测点 2 / 2')).toBeVisible()
  await preview.getByTestId('drawer-tab-telemetry-alarms').click()
  await preview.getByRole('button', { name: '2 告警' }).click()
  await expect(preview.getByText('超上限')).toHaveCount(2)
  await expect(preview.locator('[data-point-id="tr1-voltage"]')).toContainText('触发值 12.34 kV')
  await expect(preview.locator('[data-point-id="tr2-voltage"]')).toContainText('触发值 12.56 kV')
})

test('invalid packets preserve an acknowledged expiry until one fresh reading clears it', async ({ gateway }) => {
  const { preview, send } = gateway
  const first = preview.locator('[data-point-id="tr1-voltage"]')
  const second = preview.locator('[data-point-id="tr2-voltage"] strong')
  await preview.getByTestId('drawer-tab-telemetry-alarms').click()
  await preview.getByRole('button', { name: '实时数据' }).click()
  // Only the first reading approaches its deadline. Wait for the actual expiry in the UI.
  send({ value: 10, ts: Date.now() - staleMs + 2000 }, 10)
  await expect(preview.getByText('正常测点 2 / 2')).toBeVisible()
  await expect(first.locator('strong')).toContainText('已过期')
  await preview.getByRole('button', { name: '1 告警' }).click()
  await expect(first).toContainText('数据过期')
  const id = await first.getAttribute('data-alarm-id')
  expect(id).toBeTruthy()
  await first.getByRole('button', { name: '确认告警' }).click()
  await expect(first).toContainText('已确认，等待恢复')

  await preview.getByRole('button', { name: '实时数据' }).click()
  const future = { value: 10, ts: Date.now() + staleMs }
  for (const [index, invalid] of [future, future, {}, []].entries()) {
    // A distinct healthy sibling proves that each frame was processed before checking the alarm.
    const marker = 10.1 + index / 10
    send(invalid, marker)
    await expect(second).toHaveText(marker.toFixed(2) + ' kV')
    expect.soft(await first.locator('strong').innerText()).toContain('已过期')
  }
  await preview.getByRole('button', { name: '1 告警' }).click()
  await expect(first).toBeVisible()
  expect.soft(await first.getAttribute('data-alarm-id')).toBe(id)
  expect.soft(await first.innerText()).toContain('已确认，等待恢复')
  await preview.getByRole('button', { name: '已恢复' }).click()
  await expect.soft(preview.locator('[data-alarm-id]')).toHaveCount(0)

  send({ value: 10.25, ts: Date.now() })
  await expect(preview.getByText('正常测点 2 / 2')).toBeVisible()
  await expect(preview.getByRole('button', { name: '0 告警' })).toBeVisible()
  await expect(preview.locator('[data-alarm-id]')).toHaveCount(1)
  await expect(first).toHaveAttribute('data-alarm-id', id!)
  await expect(first).toContainText('数据过期')
  await expect(first).toContainText('恢复于')
})

test('a long run of bad samples preserves the prior trend and separates the next segment', async ({ gateway }) => {
  const { preview, send } = gateway
  await preview.getByTestId('drawer-tab-telemetry-alarms').click()
  await preview.getByRole('button', { name: '实时数据' }).click()
  const first = preview.locator('[data-point-id="tr1-voltage"]')
  await first.locator('.dx-signal-row').click()
  const lines = first.getByRole('img', { name: '测点实时趋势' }).locator('polyline')
  const start = Date.now() - 1000
  send({ value: 9.5, ts: start }, 10)
  send({ value: 10, ts: start + 1 })
  await expect(lines).toHaveCount(1)
  // Exceed the entire 120-position history with a single continuous gap.
  for (let i = 2; i < 127; i++) {
    send({ value: null, quality: 'bad', ts: start + i }, i === 126 ? 10.5 : undefined)
  }
  await expect(preview.locator('[data-point-id="tr2-voltage"] strong')).toHaveText('10.50 kV')
  await expect(first.locator('strong')).toContainText('无效')
  await expect(lines).toHaveCount(1)
  send({ value: 10.25, ts: start + 127 })
  send({ value: 10.75, ts: start + 128 })
  await expect(first.locator('strong')).toHaveText('10.75 kV')
  await expect(lines).toHaveCount(2)
})
