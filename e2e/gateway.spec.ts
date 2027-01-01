import { startDemoGateway } from '../scripts/demo-gateway.mjs'
import { test, expect, station, download, load, type Page } from './fixtures'

async function configureHttp(page: Page, url: string) {
  await page.getByRole('button', { name: '数据管理' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await manager.getByRole('tab', { name: /数据源/ }).click()
  await manager.getByText('HTTP 轮询', { exact: true }).click()
  await manager.getByPlaceholder(/站控网关/).fill('HTTP 演示网关')
  await manager.getByPlaceholder(/^http:\/\//).fill(url)
  await manager.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByText('已保存数据源「HTTP 演示网关」')).toBeVisible()
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
}

async function importStream(page: Page, url: string) {
  const doc = await download(page)
  doc.project.name = 'WebSocket 联调'
  doc.project.sources[0] = { ...doc.project.sources[0], name: 'WS 演示网关', kind: 'ws', url }
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
}

for (const kind of ['HTTP', 'WebSocket']) {
  test(`${kind} requires consent, refreshes readings and stops on disconnect or exit`, async ({ page }) => {
    const gateway = await startDemoGateway({ port: 0 })
    try {
      const http = kind === 'HTTP'
      const url = http ? gateway.httpUrl : gateway.wsUrl
      const attempts: string[] = []
      let samples = 0
      let streams = 0
      page.on('request', request => {
        if (request.url() === gateway.httpUrl) attempts.push(request.url())
      })
      page.on('response', response => {
        if (response.url() === gateway.httpUrl && response.request().method() === 'GET' && response.ok()) samples++
      })
      page.on('websocket', socket => {
        if (socket.url() !== gateway.wsUrl) return
        attempts.push(socket.url())
        streams++
        socket.on('framereceived', () => samples++)
        socket.on('close', () => streams--)
      })

      const preview = page.getByRole('dialog', { name: '运行预览' })
      const prompt = page.getByRole('dialog', { name: '连接外部数据源' })
      const voltage = preview.locator('[data-point-id="tr1-voltage"] strong')
      const sources = preview.getByRole('button', { name: '数据源状态', exact: true })
      const enter = async () => {
        await page.getByRole('button', { name: '运行预览' }).click()
        await expect(voltage).toContainText('离线')
        await sources.click()
        await expect(preview.getByText('未连接', { exact: true })).toBeVisible()
        await expect(preview.getByText(url, { exact: true })).toBeVisible()
      }
      const requestConsent = async () => {
        await preview.getByRole('button', { name: '连接数据源' }).click()
        await expect(prompt.getByText(url, { exact: true })).toBeVisible()
      }
      const connect = async (prior: number) => {
        await requestConsent()
        expect(attempts).toHaveLength(prior)
        await prompt.getByRole('button', { name: '仅本次连接' }).click()
        await expect(preview.getByText('采集中')).toBeVisible()
        await expect(preview.getByTestId('drawer-source-summary')).toContainText('在线源 1/1')
        expect(attempts[prior]).toBe(url)
        expect(streams).toBe(http ? 0 : 1)
      }
      const expectIdle = async (prior: number) => {
        await expect.poll(() => streams).toBe(0)
        // Observe a full 1 s HTTP poll or first WebSocket retry interval.
        await page.waitForTimeout(1250)
        expect(attempts).toHaveLength(prior)
      }

      await station(page)
      if (http) await configureHttp(page, url)
      else await importStream(page, url)
      await enter()
      await requestConsent()
      await prompt.getByRole('button', { name: /取\s*消/ }).click()
      await expect(prompt).toBeHidden()
      await expectIdle(0)

      await connect(0)
      await preview.getByTestId('drawer-tab-telemetry-alarms').click()
      await preview.getByRole('button', { name: '实时数据' }).click()
      await expect(voltage).toHaveClass('good')
      const displayed = new Set<string>()
      await expect.poll(async () => {
        const value = await voltage.innerText()
        if (/^10\.\d{2} kV$/.test(value)) displayed.add(value)
        return displayed.size
      }, { message: 'Two distinct valid voltages reach the readout' }).toBe(2)
      expect(samples).toBeGreaterThanOrEqual(2)
      if (!http) expect(attempts).toEqual([url])
      await sources.click()
      await preview.getByRole('button', { name: '断开连接' }).click()
      const disconnected = attempts.length
      await expect(preview.getByText('已断开')).toBeVisible()
      await preview.getByTestId('drawer-tab-telemetry-alarms').click()
      await preview.getByRole('button', { name: '实时数据' }).click()
      await expect(voltage).toContainText('离线')
      await expectIdle(disconnected)

      await sources.click()
      await connect(disconnected)
      await preview.getByRole('button', { name: '返回编辑' }).click()
      const exited = attempts.length
      await expect(preview).toHaveCount(0)
      await expectIdle(exited)
      await enter()
      await expectIdle(exited)
      await preview.getByRole('button', { name: '返回编辑' }).click()
    } finally {
      await gateway.close()
    }
  })
}
