import { test, expect, load, station, download, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })

async function open(page: Page, viewer: boolean) {
  const project = emptyProject('触控测试配电室')
  project.entities.push({ id: 'test', code: 'QF01', name: '触控测试柜', kind: '进线', voltage: '', location: '' })
  const input = { schemaVersion: 2, project, children: [{
    tag: 'Rect', uuid: 'cab', width: 32, height: 32, position: [0, 0],
    style: { fillStyle: '#FF00AA' }, userData: { entityId: 'test' }
  }] }
  if (viewer) await page.goto('./?mode=viewer')
  else await station(page)
  await load(page, input)
  if (!viewer) {
    await expect(page.locator('.dx-project-title')).toContainText(project.name)
    await page.getByRole('button', { name: '运行预览' }).click()
  }
  await expect(page.locator('.dx-map-controls output')).toHaveText('250%')
  await expect(page.locator('.dx-live')).toHaveCount(0)
  const canvas = page.locator('.dx-run-canvas canvas')
  const box = (await canvas.boundingBox())!
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
  const session = await page.context().newCDPSession(page)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...points: [number, number][]) =>
    session.send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map(([x, y], index) => ({ id: index + 1, x, y }))
    })
  const bounds = () => canvas.evaluate(async (node: HTMLCanvasElement) => {
    await new Promise(resolve => requestAnimationFrame(resolve))
    const { width, height } = node
    const rect = node.getBoundingClientRect()
    const pixels = node.getContext('2d')!.getImageData(0, 0, width, height).data
    let left = width, right = 0, top = height, bottom = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 245 || pixels[i + 1] > 10 || pixels[i + 2] !== 170 || pixels[i + 3] < 240) continue
      const x = i / 4 % width, y = Math.floor(i / 4 / width)
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y + 1)
    }
    return {
      x: rect.left + (left + right) * rect.width / width / 2,
      y: rect.top + (top + bottom) * rect.height / height / 2,
      width: (right - left) * rect.width / width
    }
  })
  const original = await bounds()
  expect(original.width).toBeCloseTo(80, 0)
  return { send, bounds, x, y, original }
}

test('a stationary first finger anchors viewer zoom without tapping the device on release', async ({ page }) => {
  const { send, bounds, x, y, original } = await open(page, true)
  await send('touchStart', [x, y], [x + 60, y])
  await send('touchMove', [x, y], [x + 120, y])
  await send('touchEnd')
  await expect.soft(page.locator('.dx-map-controls output')).toHaveText('500%', { timeout: 1200 })
  await expect(page.locator('.dx-live')).toHaveCount(0)
  const next = await bounds()
  expect(Math.abs(next.x - original.x)).toBeLessThan(2)
  expect(Math.abs(next.y - original.y)).toBeLessThan(2)
  expect(next.width).toBeCloseTo(160, 0)
  await page.touchscreen.tap(x, y)
  await expect(page.locator('.dx-live')).toContainText('触控测试柜')
  await page.getByRole('button', { name: '返回选图' }).tap()
  await expect(page.locator('.dx-viewer-drop')).toBeVisible()
})

test('a moving midpoint scales and translates the read-only scene, then single touch can pan and fit', async ({ page }) => {
  const { send, bounds, x, y, original } = await open(page, false)
  await send('touchStart', [x - 50, y], [x + 50, y])
  await send('touchMove', [x - 65, y - 20], [x + 135, y - 20])
  await send('touchEnd')
  const next = await bounds()
  expect(next.width).toBeCloseTo(160, 0)
  expect(Math.abs(next.x - original.x - 35)).toBeLessThan(2)
  expect(Math.abs(next.y - original.y + 20)).toBeLessThan(2)
  await send('touchStart', [x, y])
  await send('touchMove', [x - 40, y + 45])
  await send('touchEnd')
  const moved = await bounds()
  expect(Math.abs(moved.x - next.x + 40)).toBeLessThan(2)
  expect(Math.abs(moved.y - next.y - 45)).toBeLessThan(2)
  await expect(page.locator('.dx-live')).toHaveCount(0)
  await page.locator('.dx-map-controls').getByRole('button', { name: '适合窗口' }).tap()
  expect(await bounds()).toEqual(original)
  await page.getByRole('button', { name: '返回编辑' }).tap()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)
  const saved = await download(page)
  expect(saved.children[0]).toMatchObject({ uuid: 'cab', width: 32, height: 32, position: [0, 0] })
})

test('pinch limits and cancellation leave the next gesture usable', async ({ page }) => {
  const { send, x, y } = await open(page, true)
  const zoom = page.locator('.dx-map-controls output')
  await send('touchStart', [x - 12, y], [x + 12, y])
  await send('touchMove', [x - 140, y], [x + 140, y])
  await send('touchCancel')
  await expect(zoom).toHaveText('1600%')
  await expect(page.locator('.dx-live')).toHaveCount(0)
  await send('touchStart', [x - 150, y], [x + 150, y])
  await send('touchMove', [x - 1, y], [x + 1, y])
  await send('touchEnd')
  await expect(zoom).toHaveText('11%')
  await send('touchStart', [x - 100, y], [x + 100, y])
  await send('touchMove', [x - 12, y], [x + 12, y])
  await send('touchEnd')
  await expect(zoom).toHaveText('4%')
  await page.locator('.dx-map-controls').getByRole('button', { name: '适合窗口' }).tap()
  await expect(zoom).toHaveText('250%')
  await page.touchscreen.tap(x, y)
  await expect(page.locator('.dx-live')).toContainText('触控测试柜')
})
