import { test, expect, capture, download, load, station, type Page } from './fixtures'
import { createBinding, createPoint, emptyProject } from '../src/monitor/model'

function crossDevice() {
  const project = emptyProject('跨设备核验')
  for (const [id, name] of [['A', '宿主柜'], ['B', '变压器'], ['C', '计量柜']]) {
    project.entities.push({ id, name, code: 'DEV-' + id, kind: '设备', voltage: '10 kV', location: '南区' })
  }
  project.points.push(
    createPoint('A', 'sim', { id: 'state', name: '柜门状态', type: 'boolean', key: 'a.state' }),
    createPoint('B', 'sim', { id: 'temp', name: '绕组温度', key: 'b.temp', unit: '℃', high: 80,
      simulation: { mode: 'constant', value: 97, amplitude: 0, periodSec: 1 } }),
    createPoint('B', 'sim', { id: 'unrelated', name: '另一温度', key: 'b.other' }),
    createPoint('C', 'sim', { id: 'power', name: '功率', key: 'c.power', unit: 'MW' })
  )
  return { schemaVersion: 2, project, children: [
    { tag: 'Rect', uuid: 'screen', name: '本柜测温', width: 64, height: 42, style: { fillStyle: '#32679A' },
      userData: { entityId: 'A', bindings: [
        createBinding('power', 'color', { activeColor: '#32679A', when: 'always' }), createBinding('temp', 'value'),
        createBinding('temp', 'blink', { when: 'below', threshold: -10 })
      ] } },
    { tag: 'Rect', uuid: 'aux', name: '远端标注', width: 25, height: 25, position: [240, 60], style: { fillStyle: '#F0C060' } }
  ] }
}

async function locateAlarm(page: Page) {
  const drawerToggle = page.getByTestId('monitor-drawer-toggle')
  await expect(drawerToggle).toBeVisible()
  if ((await drawerToggle.getAttribute('aria-pressed')) !== 'true') {
    await drawerToggle.click()
  }
  await page.getByRole('button', { name: '1 告警' }).click()
  await page.locator('.dx-incident').getByRole('button', { name: '定位', exact: true }).click()
}

async function centerColor(page: Page) {
  return page.locator('.dx-run-canvas canvas').evaluate((canvas: HTMLCanvasElement) =>
    [...canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data])
}

for (const width of [1366, 390]) {
  test('cross-device alarm finds the actual display and a click shows host and external readings at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    await station(page)
    await load(page, crossDevice())
    await expect(page.locator('.dx-project-title')).toContainText('跨设备核验')
    const before = await download(page)
    await page.getByRole('button', { name: '运行预览' }).click()
    await locateAlarm(page)
    const side = page.locator('.dx-live')
    if (width < 850) await expect(side).toBeHidden()
    await expect.poll(() => centerColor(page)).toEqual([50, 103, 154, 255])
    const navigation = page.getByRole('navigation', { name: '关联图形' })
    await expect(navigation).toBeInViewport()
    await expect.poll(() => navigation.evaluate(nav => {
      const canvas = document.querySelector('.dx-run-canvas canvas')!.getBoundingClientRect()
      return nav.getBoundingClientRect().top >= canvas.bottom
    }), { timeout: 1000 }).toBe(true)
    await page.setViewportSize({ width, height: 640 })
    await expect.poll(() => centerColor(page)).toEqual([50, 103, 154, 255])
    await page.setViewportSize({ width, height: 780 })
    if (width < 850) await page.getByTitle('展开监视面板').click()
    const temp = side.locator('[data-point-id="temp"]')
    await expect(temp).toHaveClass(/is-located/)
    await expect(temp).toContainText('b.temp')
    await expect(temp).toContainText('97.0 ℃')
    if (width < 850) await page.getByTitle('关闭面板', { exact: true }).click()
    await page.locator('.dx-run-canvas canvas').click()
    await expect(side).toContainText('跨设备')
    await expect(side).toContainText('宿主柜')
    await expect(side).toContainText('DEV-B')
    await expect(side).toContainText('DEV-C')
    await expect(temp).toHaveCount(1)
    await expect(side.locator('[data-point-id="power"]')).toHaveCount(1)
    await expect(side.locator('[data-point-id="state"]')).toHaveCount(1)
    await expect(side.locator('[data-point-id="unrelated"]')).toHaveCount(0)
    await capture(page, 'preview-cross-' + width)
    await side.getByRole('button', { name: /所有设备/ }).click()
    await expect(side.locator('[data-point-id="unrelated"]')).toHaveCount(1)
    await page.getByRole('button', { name: '返回编辑' }).click()
    expect(await download(page)).toEqual(before)
  })
}

test('a feeder alarm centers the readout and steps through the other visible bindings without changing the design', async ({ page }) => {
  await station(page)
  const before = await download(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const row = page.locator('.dx-live [data-point-id="qf111-current"]')
  await row.locator('.dx-signal-row').click()
  await row.getByLabel('模拟值 电流').fill('181')
  await row.getByRole('button', { name: '应用' }).click()
  await locateAlarm(page)
  const nav = page.getByRole('navigation', { name: '关联图形' })
  await expect(nav).toContainText('数值框')
  await expect(nav).toContainText('1 / 2')
  await expect(row).toContainText('qf111.current')
  await capture(page, 'preview-alarm-location')
  await nav.getByRole('button', { name: '下一个关联图形' }).click()
  await expect(nav).toContainText('进度条')
  await expect(nav).toContainText('2 / 2')
  await expect.poll(async () => (await centerColor(page))[3]).toBeGreaterThan(200)
  await nav.getByRole('button', { name: '上一个关联图形' }).click()
  await expect(nav).toContainText('数值框')
  await row.locator('.dx-signal-row').click()
  await row.getByRole('button', { name: '定位测点' }).click()
  await expect(row.getByLabel('模拟值 电流')).toBeVisible()
  await page.locator('.dx-run').getByRole('button', { name: '适合窗口', exact: true }).click()
  await expect(nav).toBeHidden()
  await page.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(before)
})
