import { once } from 'node:events'
import { WebSocketServer, type WebSocket } from 'ws'
import { stationExample } from '../src/monitor/example'
import { expect, load, test as base, type Page } from './fixtures'

type Gateway = {
  url: string
  drawing: ReturnType<typeof stationExample>
  check: (total: number, active: number) => void
  client: () => WebSocket
}

const test = base.extend<{ gateway: Gateway }>({
  gateway: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL!).origin
    const server = new WebSocketServer({
      host: '127.0.0.1', port: 0, path: '/stream', maxPayload: 1024,
      verifyClient: info => info.origin === origin
    })
    try {
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Expected a loopback port')
      const url = `ws://127.0.0.1:${address.port}/stream`
      const drawing = stationExample()
      drawing.project.name = '查看器网关联调'
      drawing.project.sources[0] = { ...drawing.project.sources[0], name: '只读网关', kind: 'ws', url, staleMs: 60_000 }

      // Count attempts as well as accepted connections, including short-lived ones.
      let attempts = 0, accepted = 0
      page.on('websocket', socket => { if (socket.url() === url) attempts++ })
      server.on('connection', client => {
        accepted++
        client.on('error', () => client.terminate())
        client.once('message', () => client.close(1008, 'Read only'))
      })
      await use({
        drawing, url,
        check(total, active) {
          expect({ attempts, accepted, active: server.clients.size }).toEqual({ attempts: total, accepted: total, active })
        },
        client: () => [...server.clients][0]
      })
    } finally {
      const closed = once(server, 'close')
      server.close()
      for (const client of server.clients) client.terminate()
      await closed
    }
  }
})

const home = (page: Page) => page.getByRole('heading', { level: 1, name: '选择运行工程', exact: true })
const preview = (page: Page) => page.getByRole('dialog', { name: '运行预览' })
const prompt = (page: Page) => page.getByRole('dialog', { name: '连接外部数据源' })
const voltage = (page: Page) => preview(page).locator('[data-point-id="tr1-voltage"] strong')

async function choose(page: Page, gateway: Gateway, prior: number) {
  await expect(home(page)).toBeVisible()
  const input = page.locator('input[type=file]')
  await expect(input).toHaveCount(1)
  await expect(input).toHaveAttribute('accept', /json/)
  await load(page, gateway.drawing)
  const run = preview(page)
  await expect(run.getByText(gateway.drawing.project.name, { exact: true })).toBeVisible()
  await expect(voltage(page)).toContainText('离线')
  await run.getByRole('button', { name: '数据源状态', exact: true }).click()
  await expect(run.getByText('未连接', { exact: true })).toBeVisible()
  await expect(run.getByText(gateway.url, { exact: true })).toBeVisible()
  gateway.check(prior, 0)
}

async function requestConsent(page: Page, gateway: Gateway, prior: number) {
  await preview(page).getByRole('button', { name: '连接数据源' }).click()
  await expect(prompt(page).getByText(gateway.url, { exact: true })).toBeVisible()
  gateway.check(prior, 0)
}

async function connect(page: Page, gateway: Gateway, prior: number) {
  await requestConsent(page, gateway, prior)
  await prompt(page).getByRole('button', { name: '仅本次连接' }).click()
  await expect(prompt(page)).toBeHidden()
  await expect(preview(page).getByText('等待数据')).toBeVisible()
  gateway.check(prior + 1, 1)
  return gateway.client()
}

test('viewer ignores project URLs, requires consent per run and cancels pending retries on exit', async ({ page, baseURL, gateway }) => {
  const projectUrl = new URL('ignored-project.json', baseURL).href
  const requests: string[] = []
  await page.route(projectUrl, route => {
    requests.push(route.request().url())
    return route.fulfill({ json: gateway.drawing })
  })
  const extra = new URLSearchParams({ project: projectUrl, projectUrl, url: projectUrl, gateway: gateway.url, connect: '1' })
  await page.clock.install()
  await page.goto('./?mode=viewer&' + extra)
  await expect(home(page)).toBeVisible()
  await expect(preview(page)).toHaveCount(0)
  expect(requests).toEqual([])
  gateway.check(0, 0)

  await choose(page, gateway, 0)
  await requestConsent(page, gateway, 0)
  await prompt(page).getByRole('button', { name: /取\s*消/ }).click()
  await expect(prompt(page)).toBeHidden()
  await page.clock.fastForward(2000)
  gateway.check(0, 0)

  const client = await connect(page, gateway, 0)
  await preview(page).getByTestId('drawer-tab-telemetry-alarms').click()
  await preview(page).getByRole('button', { name: '实时数据' }).click()
  for (const value of [10.21, 10.78]) {
    client.send(JSON.stringify({ tr1: { voltage: value } }))
    await expect(voltage(page)).toHaveText(value + ' kV')
  }
  await preview(page).getByTestId('drawer-tab-sources').click()
  await expect(preview(page).getByTestId('drawer-source-summary')).toContainText('在线源 1/1')
  await Promise.all([
    once(client, 'close'),
    preview(page).getByRole('button', { name: '返回选图' }).click()
  ])
  await expect(home(page)).toBeVisible()
  await page.clock.fastForward(2000)
  gateway.check(1, 0)

  await choose(page, gateway, 1)
  const next = await connect(page, gateway, 1)
  // Hold the first retry until Escape has had a chance to cancel it.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000))
  const closed = once(next, 'close')
  next.close()
  await expect(preview(page).getByText(/连接中断.*重试/)).toBeVisible()
  await closed
  await page.keyboard.press('Escape')
  await expect(home(page)).toBeVisible()
  await page.clock.fastForward(2000)
  await expect(preview(page)).toHaveCount(0)
  gateway.check(2, 0)
  expect(requests).toEqual([])
})

for (const leave of ['pagehide', 'navigation', 'tab close']) {
  test(`viewer releases its authorized WebSocket on ${leave}`, async ({ page, gateway }) => {
    await page.goto('./?mode=viewer')
    await choose(page, gateway, 0)
    const client = await connect(page, gateway, 0)
    const closed = once(client, 'close')
    if (leave === 'pagehide') {
      // Keep the document alive so browser teardown cannot hide a missed cleanup.
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
      await expect(home(page)).toBeVisible()
    } else if (leave === 'navigation') await page.goto('about:blank')
    else await page.close()
    await closed
    gateway.check(1, 0)
  })
}
