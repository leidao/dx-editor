import { createBinding } from '../src/monitor/model'
import { download, expect, load, station, test, type Page } from './fixtures'

const signal = (page: Page, id: string) => page.locator('[data-point-id="' + id + '"]')

// Device location centers the selected switch. Inspect its neighborhood in
// drawing coordinates, without depending on sidebar width or pixel density.
async function region(page: Page, x: number, y: number, width: number, height: number) {
  return page.locator('.dx-run-canvas canvas').evaluate((canvas: HTMLCanvasElement, box) => {
    const zoom = parseFloat(document.querySelector('.dx-map-controls output')!.textContent!) / 100
    const scale = zoom * canvas.width / canvas.clientWidth
    const data = canvas.getContext('2d')!.getImageData(
      Math.round(canvas.width / 2 + box.x * scale), Math.round(canvas.height / 2 + box.y * scale),
      Math.round(box.width * scale), Math.round(box.height * scale)
    ).data
    let ink = 0, white = 0, hash = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 80) ink++
      if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) white++
      hash = (hash * 31 + data[i] * 65536 + data[i + 1] * 256 + data[i + 2] + data[i + 3]) | 0
    }
    return { ink, white, hash }
  }, { x, y, width, height })
}

async function locate(page: Page, id: string) {
  await page.locator('.dx-asset').filter({ has: signal(page, id) }).locator('.dx-asset-heading').click()
  await signal(page, id).locator('.dx-signal-row').click()
}

test('station switches have an unknown position, flow pauses independently of readings and the design survives', async ({ page }) => {
  await station(page)
  const before = await download(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(page.locator('.dx-run-footer')).toContainText('正常测点 15 / 15')
  await locate(page, 'qf100-closed')
  // QF100 is the only image on its device. QF111 is 368 left and 105 below it.
  const feeder = (x: number, y: number, w: number, h: number) => region(page, x - 368, y + 105, w, h)
  const breaker = signal(page, 'qf111-closed')
  await breaker.locator('.dx-signal-row').click()
  const inside = () => feeder(-7, -12, 14, 24)
  const wire = () => feeder(-4, 44, 8, 60)
  await expect.poll(async () => (await inside()).ink).toBeGreaterThan(30)
  const closed = await inside()
  const playing = await wire()
  await expect.poll(wire).not.toEqual(playing)
  await page.getByRole('button', { name: '暂停动效' }).click()
  const current = signal(page, 'qf111-current')
  await current.locator('.dx-signal-row').click()
  const still = await wire()
  const reading = () => feeder(33, 2, 92, 24)
  const force = async (value: string) => {
    await current.getByLabel('模拟值 电流').fill(value)
    await current.getByRole('button', { name: '应用' }).click()
    await expect(current.locator('strong')).toHaveText(value + '.0 A')
  }
  const automatic = await reading()
  await force('0')
  await expect.poll(reading).not.toEqual(automatic)
  const zero = await reading()
  await force('180')
  await expect.poll(reading).not.toEqual(zero)
  await expect(page.getByRole('button', { name: '1 告警' })).toBeVisible()
  expect(await wire()).toEqual(still)
  await page.getByRole('button', { name: '开启动效' }).click()
  await expect.poll(wire).not.toEqual(still)

  await breaker.getByRole('button', { name: '分闸' }).click()
  await expect.poll(async () => (await inside()).ink).toBe(0)
  await breaker.getByRole('button', { name: '模拟断线' }).click()
  await expect(breaker.locator('strong')).toContainText('离线')
  await expect.poll(async () => (await inside()).ink).toBeGreaterThan(5)
  expect(await inside()).not.toEqual(closed)
  const stopped = await wire()
  await breaker.getByRole('button', { name: '模拟坏值' }).click()
  await expect(breaker.locator('strong')).toContainText('无效')
  expect(await wire()).toEqual(stopped)
  await breaker.getByRole('button', { name: '恢复自动' }).click()
  await expect.poll(inside).toEqual(closed)

  const tie = signal(page, 'qf100-closed')
  const blade = () => region(page, 7, -16, 6, 7)
  await expect.poll(async () => (await blade()).ink).toBeGreaterThan(2)
  await tie.getByRole('button', { name: '模拟断线' }).click()
  await expect.poll(async () => (await blade()).ink).toBe(0)
  expect((await region(page, -6, -10, 12, 20)).ink).toBeGreaterThan(5)
  await tie.getByRole('button', { name: '恢复自动' }).click()
  await expect.poll(async () => (await blade()).ink).toBeGreaterThan(2)
  await page.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(before)
})

test('independent lamp and bar inputs plus a trend with a missing interval on a static canvas', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await station(page)
  const drawing = await download(page)
  const amps = 'qf111-current', status = 'qf111-closed'
  const anchor = drawing.children.find(node => node.uuid === 'qf111')!
  const { project } = drawing
  project.name = '负荷与状态'
  project.entities = project.entities.filter(e => e.id === 'qf111')
  project.points = project.points.filter(p => p.entityId === 'qf111')
  Object.assign(project.sources[0], { intervalMs: 60000, staleMs: 120000 })
  const point = project.points.find(p => p.id === amps)!
  point.high = 40
  point.simulation = { ...point.simulation, mode: 'constant', value: 0 }
  drawing.children = [
    { ...anchor, position: [-18, -29] },
    { tag: 'Ellipse', uuid: 'lamp', width: 24, height: 24, position: [60, 0],
      userData: { widget: 'lamp', bindings: [createBinding(status, 'color')] } },
    { tag: 'Rect', uuid: 'bar', width: 100, height: 20, position: [40, -50],
      userData: { widget: 'bar', bindings: [createBinding(amps, 'bar'), createBinding(status, 'rotate', { when: 'off' })] } },
    { tag: 'Rect', uuid: 'trend', width: 172, height: 72, position: [-86, 50], style: { fillStyle: '#FFFFFF' },
      userData: { widget: 'trend', bindings: [createBinding(amps)] } }
  ]
  await load(page, drawing)
  await expect(page.locator('.dx-project-title')).toContainText(project.name)
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(page.getByRole('button', { name: '开启动效' })).toBeVisible()
  await locate(page, status)
  const current = signal(page, amps)
  await current.locator('.dx-signal-row').click()
  const set = async (value: string) => {
    await current.getByLabel('模拟值 电流').fill(value)
    await current.getByRole('button', { name: '应用' }).click()
  }
  const fill = () => region(page, 45, -47, 38, 14)
  const lamp = () => region(page, 55, -5, 10, 10)
  const on = await lamp()
  const zero = await fill()
  await set('20')
  await expect.poll(fill).not.toEqual(zero)
  const half = await fill()
  await signal(page, status).getByRole('button', { name: '模拟断线' }).click()
  await expect.poll(lamp).not.toEqual(on)
  expect(await fill()).toEqual(half)
  await current.getByRole('button', { name: '模拟坏值' }).click()
  await expect.poll(fill).not.toEqual(half)
  expect(await fill()).not.toEqual(zero)
  const trace = async (x: number) => {
    const { ink, white } = await region(page, x, 54, 20, 64)
    return ink - white
  }
  await expect.poll(() => trace(-70)).toBeGreaterThan(0)
  expect(await trace(20)).toBe(0)
  await set('40')
  await set('40')
  await expect.poll(() => trace(50)).toBeGreaterThan(0)
  expect(await trace(-70)).toBeGreaterThan(0)
  expect(await trace(-10)).toBe(0)
})
