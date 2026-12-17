/**
 * Run against a local, immutable production build. No user profile or external
 * gateway is used. Each line of stdout is one JSON diagnostic record.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, expect } from '@playwright/test'
import { startDemoGateway } from './demo-gateway.mjs'

const base = new URL(process.env.DX_BASE_URL || 'http://127.0.0.1:8019/dx-editor/')
assert.ok(base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname), '仅允许本地测试站点')
const duration = Number(process.env.DX_SOAK_SECONDS || 600)
assert.ok(Number.isInteger(duration) && duration >= 35, 'DX_SOAK_SECONDS 至少 35 秒，覆盖一个完整演示周期')
const mode = process.env.DX_SOAK_MODE || 'editor'
assert.ok(['editor', 'viewer'].includes(mode), 'DX_SOAK_MODE 应为 editor 或 viewer')
const viewer = mode === 'viewer'

const log = (stage, detail) => console.log(JSON.stringify({ at: new Date().toISOString(), stage, ...detail }))
const browser = await chromium.launch()
let gateway
try {
  gateway = await startDemoGateway({ port: 0 })
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'zh-CN' })
  const cdp = await page.context().newCDPSession(page)
  const memory = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
    return { heapMiB: +(usedSize / 1048576).toFixed(2), nodes, jsEventListeners }
  }
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && errors.length < 10) errors.push(message.text().slice(0, 250))
  })
  let connections = 0
  let active = 0
  let peak = 0
  let frames = 0
  let lastFrame = 0
  let maxGapMs = 0
  let requests = 0, responses = 0, lastResponse = 0, maxHttpGapMs = 0
  page.on('request', request => {
    if (request.url() === gateway.httpUrl) {
      requests++
      if (request.method() !== 'GET') errors.push('HTTP 请求不是 GET')
    }
  })
  page.on('response', response => {
    if (response.url() !== gateway.httpUrl) return
    if (response.status() !== 200) return errors.push('HTTP ' + response.status())
    const now = Date.now()
    if (lastResponse) maxHttpGapMs = Math.max(maxHttpGapMs, now - lastResponse)
    lastResponse = now
    responses++
  })
  page.on('websocket', socket => {
    assert.equal(socket.url(), gateway.wsUrl)
    connections++
    peak = Math.max(peak, ++active)
    socket.on('close', () => active--)
    socket.on('framereceived', () => {
      const now = Date.now()
      if (lastFrame) maxGapMs = Math.max(maxGapMs, now - lastFrame)
      lastFrame = now
      frames++
    })
  })
  const download = async () => {
    const attachment = page.waitForEvent('download')
    await page.getByRole('button', { name: '保存工程', exact: true }).click()
    return JSON.parse(await readFile(await (await attachment).path(), 'utf8'))
  }
  await page.goto(base.href)
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /东港配电室/ }).click()
  await expect(page.locator('.dx-project-title')).toContainText('东港配电室')
  const drawing = await download()
  drawing.project.name = '只读运行耐久验证'
  const source = drawing.project.sources[0]
  if (viewer) {
    drawing.project.sources.push(
      { ...source, id: 'poll', name: '本机轮询', kind: 'http', url: gateway.httpUrl },
      { ...source, id: 'local' }
    )
    drawing.project.points.find(point => point.id === 'tr2-voltage').sourceId = 'poll'
    drawing.project.points.find(point => point.id === 'qf101-power').sourceId = 'local'
    await page.goto(new URL('?mode=viewer', base).href)
  }
  Object.assign(source, { name: '本机演示网关', kind: 'ws', url: gateway.wsUrl })
  const choose = () => page.locator('input[type=file][accept*="json"]').setInputFiles({
    name: 'station.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(drawing))
  })
  await choose()
  let before
  if (!viewer) {
    await expect(page.locator('.dx-project-title')).toContainText(drawing.project.name)
    before = await download()
    await page.getByRole('button', { name: '运行预览' }).click()
  }
  const view = page.getByRole('dialog', { name: '运行预览' })
  const online = view.locator('.dx-run-mode')
  const voltage = view.locator('[data-point-id="tr1-voltage"] strong')
  const canvas = view.locator('canvas')
  const authorize = async url => {
    await view.getByRole('button', { name: '数据源', exact: true }).click()
    const card = view.locator('.dx-connection-card', { hasText: url })
    await card.getByRole('button', { name: '连接数据源' }).click()
    const prompt = page.getByRole('dialog', { name: '连接外部数据源' })
    await expect(prompt.getByText(url, { exact: true })).toBeVisible()
    assert.equal(requests, 0)
    if (url === gateway.wsUrl) assert.equal(connections, 0)
    await prompt.getByRole('button', { name: '仅本次连接' }).click()
    await expect(prompt).toBeHidden()
    await view.getByRole('button', { name: '实时数据' }).click()
  }
  await authorize(gateway.wsUrl)
  await expect(online).toContainText(viewer ? '2/3' : '1/1')
  await expect(voltage).toHaveClass('good')
  await expect.poll(() => frames).toBeGreaterThanOrEqual(3)

  // Drop an established transport, then restore the same endpoint before retry.
  await gateway.close()
  await expect(online).toContainText(viewer ? '1/3' : '0/1')
  await expect(voltage).toContainText('离线')
  gateway = await startDemoGateway({ port: gateway.port })
  await expect(online).toContainText(viewer ? '2/3' : '1/1')
  await expect(voltage).toHaveClass('good')
  assert.equal(connections, 2)
  assert.equal(active, 1)
  assert.equal(requests, 0)
  if (viewer) {
    await authorize(gateway.httpUrl)
    await expect(online).toContainText('3/3')
    await expect.poll(() => responses).toBeGreaterThanOrEqual(2)
  }
  log('reconnected', { mode, connections, frames, responses, duration, ...await memory() })

  const start = Date.now()
  const first = frames
  const firstResponse = responses
  maxGapMs = 0
  let previous = frames
  let previousResponses = responses
  let nextSample = 0
  const values = new Set()
  const httpValues = new Set(), simulatedValues = new Set()
  const qualities = new Set()
  do {
    await delay(2200)
    assert.deepEqual(errors, [])
    assert.equal(active, 1)
    assert.equal(peak, 1)
    assert.ok(frames > previous, '界面采集停滞')
    previous = frames
    const reading = await voltage.innerText()
    assert.match(reading, /^10\.\d{2} kV$/)
    values.add(reading)
    if (viewer) {
      assert.ok(responses > previousResponses, 'HTTP 轮询停滞')
      previousResponses = responses
      const http = await view.locator('[data-point-id="tr2-voltage"] strong').innerText()
      const local = await view.locator('[data-point-id="qf101-power"] strong').innerText()
      assert.match(http, /^10\.\d{2} kV$/)
      assert.match(local, /^2\.\d{2} MW$/)
      httpValues.add(http)
      simulatedValues.add(local)
    }
    const status = await view.locator('.dx-signal-row strong').evaluateAll(rows => rows.map(row => row.className))
    for (const quality of status) qualities.add(quality)
    const seconds = (Date.now() - start) / 1000
    if (seconds >= nextSample || seconds >= duration) {
      await expect(canvas).toHaveCount(1)
      log('running', {
        seconds: Math.floor(seconds), frames: frames - first, maxGapMs, voltages: values.size,
        ...(viewer && { polls: responses - firstResponse, maxHttpGapMs, httpValues: httpValues.size, simulatedValues: simulatedValues.size }),
        qualities: [...qualities], connections, active, ...await memory()
      })
      nextSample = seconds + 60
    }
  } while (Date.now() - start < duration * 1000)
  const elapsed = (Date.now() - start) / 1000
  const observed = frames - first
  assert.ok(observed >= elapsed * 0.96, '实际收帧不足，请检查是否有休眠、阻塞或断线')
  assert.ok(maxGapMs < drawing.project.sources[0].staleMs, '帧间隔已超过数据源失效时间')
  assert.ok(values.size > 2)
  for (const state of ['good', 'alarm', 'bad', 'offline']) assert.ok(qualities.has(state), '未观察到 ' + state)
  if (observed >= 120) {
    await voltage.click()
    await expect(view.locator('[data-point-id="tr1-voltage"] figcaption')).toContainText('最近 120 次采样')
  }
  const polls = responses - firstResponse
  if (viewer) {
    assert.ok(polls >= elapsed * 0.96 && maxHttpGapMs < source.staleMs, 'HTTP 轮询次数不足或已超过失效时间')
    assert.ok(httpValues.size > 2 && simulatedValues.size > 2)
  }
  const exit = () => view.getByRole('button', { name: viewer ? '返回选图' : '返回编辑' }).click()
  await exit()
  await expect.poll(() => active).toBe(0)
  await expect(page.locator('canvas')).toHaveCount(viewer ? 0 : 3)
  const stoppedAt = requests
  if (viewer) {
    await choose()
    await expect(online).toContainText('1/3')
    await expect(voltage).toContainText('离线')
  }
  await delay(1500)
  assert.equal(connections, 2)
  assert.equal(requests, stoppedAt)
  if (viewer) await exit()
  else assert.deepEqual(await download(), before)
  assert.deepEqual(errors, [])
  log('passed', { mode, elapsed, observed, maxGapMs, polls, maxHttpGapMs, connections, active, ...await memory() })
} finally {
  await browser.close()
  await gateway?.close()
}
