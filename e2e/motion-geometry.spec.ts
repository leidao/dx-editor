import { createBinding, createPoint, emptyProject } from '../src/monitor/model'
import { download, expect, load, station, test, type Page } from './fixtures'

test.use({ deviceScaleFactor: 1, contextOptions: { reducedMotion: 'reduce' } })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dx-canvas-follow-theme', 'false')
  })
})

const canvas = (page: Page) => page.locator('.dx-run-canvas canvas')
const reading = (page: Page) => page.locator('.dx-live [data-point-id="amps"]')

function motor(nested: boolean) {
  const project = emptyProject('偏心转子')
  project.entities.push({ id: 'motor', name: '电机', code: 'M1', kind: '电机', location: '台架', voltage: '10 kV' })
  const point = (id: string, name: string) => createPoint('motor', 'sim', {
    id, name, key: 'motor.' + id, unit: 'A', precision: 0,
    simulation: { mode: 'constant', value: 42, amplitude: 0, periodSec: 20 }
  })
  project.points.push(point('amps', '电流'))
  if (nested) project.points.push(point('drive', '驱动'))
  const rotate = createBinding(nested ? 'drive' : 'amps', 'rotate', { when: 'positive', speed: 1 })
  const value = createBinding('amps')
  const blade = {
    tag: 'Rect', uuid: 'blade', position: nested ? [-130, -10] : [-96, -12],
    width: nested ? 96 : 192, height: nested ? 20 : 24,
    style: { fillStyle: '#EE3388', strokeStyle: '#EE3388' },
    userData: { entityId: 'motor', bindings: nested ? [value] : [value, rotate] }
  }
  const rotor = {
    tag: 'Group', uuid: 'rotor', position: [-8, 12], userData: { entityId: 'motor', bindings: [rotate] },
    children: [blade, { ...blade, uuid: 'balance', position: [34, -10], style: { fillStyle: '#11AA66' }, userData: {} }]
  }
  const outer = { tag: 'Group', uuid: 'outer', position: [31, -17], scale: [1.2, 0.8], children: [rotor] }
  return { schemaVersion: 2, project, children: [nested ? outer : blade] }
}

// Measure the actual ink in canvas pixels, including the dashed focus outline and the badge background.
async function geometry(page: Page) {
  return canvas(page).evaluate((c: HTMLCanvasElement) => {
    const { width, height } = c
    const pixels = c.getContext('2d')!.getImageData(0, 0, width, height).data
    const empty = () => ({ left: width, top: height, right: -1, bottom: -1 })
    const blade = empty(), focus = empty(), badge = empty()
    const focusCandidates: Array<[number, number]> = []
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 100) continue
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
      const isFocusInk =
        (Math.abs(r - 23) < 3 && Math.abs(g - 103) < 3 && Math.abs(b - 221) < 3) ||
        (r >= 48 && b >= g && g >= r && (b - r) <= 38)
      const x = (i / 4) % width, y = Math.floor(i / 4 / width)
      if (r === 238 && g === 51 && b === 136) {
        blade.left = Math.min(blade.left, x)
        blade.right = Math.max(blade.right, x)
        blade.top = Math.min(blade.top, y)
        blade.bottom = Math.max(blade.bottom, y)
      } else if (r === 23 && g === 54 && b === 83) {
        badge.left = Math.min(badge.left, x)
        badge.right = Math.max(badge.right, x)
        badge.top = Math.min(badge.top, y)
        badge.bottom = Math.max(badge.bottom, y)
      } else if (isFocusInk) {
        focusCandidates.push([x, y])
      }
    }
    for (const [x, y] of focusCandidates) {
      if (x >= badge.left && x <= badge.right && y >= badge.top && y <= badge.bottom) continue
      focus.left = Math.min(focus.left, x)
      focus.right = Math.max(focus.right, x)
      focus.top = Math.min(focus.top, y)
      focus.bottom = Math.max(focus.bottom, y)
    }
    const bounds = ({ left, right, top, bottom }: typeof blade) => ({
      x: (left + right + 1) / 2, y: (top + bottom + 1) / 2,
      w: Math.max(0, right - left + 1), h: Math.max(0, bottom - top + 1)
    })
    return { blade: bounds(blade), focus: bounds(focus), badge: bounds(badge), cx: width / 2, cy: height / 2 }
  })
}

async function preview(page: Page, nested = false) {
  await page.clock.install()
  await station(page)
  const doc = motor(nested)
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
  const before = await download(page)
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(reading(page).locator('strong')).toHaveText('42 A')
  await page.clock.fastForward(48)
  const { blade: design } = await geometry(page)
  expect(design.w).toBeGreaterThan(4 * design.h)
  await page.getByRole('button', { name: '开启动效' }).click()
  // At 2 rad/s a quarter turn takes π/4 seconds. Find the upright painted frame
  // within one revolution even on builds that started at a different phase.
  await page.clock.fastForward(785)
  for (let elapsed = 0; elapsed < 3200; elapsed += 48) {
    const { blade, cx, cy } = await geometry(page)
    if (blade.w > 0 && (nested ? Math.abs(blade.x - cx) < 16 && blade.y < cy - 100 : blade.h > 5 * blade.w)) {
      return { before, design, upright: blade }
    }
    await page.clock.fastForward(48)
  }
  throw new Error('No upright blade during a full turn')
}

async function clickAt(page: Page, x: number, y: number, hit: boolean) {
  const position = { x: Math.floor(x), y: Math.floor(y) }
  const pixel = await canvas(page).evaluate((c: HTMLCanvasElement, p) =>
    [...c.getContext('2d')!.getImageData(p.x, p.y, 1, 1).data], position)
  expect(pixel).toEqual(hit ? [238, 51, 136, 255] : [0, 0, 0, 0])
  await canvas(page).click({ position })
  const clear = page.getByRole('button', { name: /所有设备/ })
  const selected = page.locator('.dx-live .is-located')
  if (hit) await expect.soft(selected, 'solid end selects the reading').toHaveAttribute('data-point-id', 'amps', { timeout: 500 })
  else await expect.soft(clear, 'vacated position selects nothing').toBeHidden({ timeout: 500 })
  if (await clear.isVisible()) await clear.click()
}

test('the rotated end is clickable and its former position is empty after zoom and pan', async ({ page }) => {
  const { upright } = await preview(page)
  const check = async ({ x, y, h }: typeof upright) => {
    await clickAt(page, x, y - h / 3, true)
    await clickAt(page, x - h / 3, y, false)
  }
  await check(upright)
  await page.locator('.dx-run').getByRole('button', { name: '缩小', exact: true }).click()
  const box = (await canvas(page).boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(box.x + 193, box.y + 88, { steps: 5 })
  await page.mouse.up()
  await page.clock.fastForward(20)
  const { blade } = await geometry(page)
  expect(blade.h).toBeLessThan(upright.h * 0.9)
  expect(Math.abs(blade.x - upright.x - 93)).toBeLessThan(2)
  expect(Math.abs(blade.y - upright.y + 62)).toBeLessThan(2)
  await check(blade)
})

test('pause freezes only motion, resume continues it and invalid or zero input restores the design', async ({ page }) => {
  const { before, design, upright } = await preview(page)
  const row = reading(page)
  await row.locator('.dx-signal-row').click()
  const sampled = await row.locator('time').innerText()
  const advance = async (ms: number) => {
    await page.clock.fastForward(ms)
    return (await geometry(page)).blade
  }
  await page.getByRole('button', { name: '暂停动效' }).click()
  expect.soft(await advance(48)).toEqual(upright)
  await page.clock.runFor(2300) // Include the frame that publishes each automatic sample.
  expect.soft((await geometry(page)).blade).toEqual(upright)
  await expect(row.locator('time')).not.toHaveText(sampled)
  await page.getByRole('button', { name: '开启动效' }).click()
  const resumed = await advance(40)
  expect.soft(resumed.h).toBeGreaterThan(3 * resumed.w)
  const diagonal = await advance(350)
  expect.soft(Math.min(diagonal.w, diagonal.h)).toBeGreaterThan(0.65 * Math.max(diagonal.w, diagonal.h))
  await row.getByLabel('模拟值 电流').fill('0')
  await row.getByRole('button', { name: '应用' }).click()
  await expect(row.locator('strong')).toHaveText('0 A')
  expect(await advance(320)).toEqual(design)
  await row.getByRole('button', { name: '恢复自动' }).click()
  await expect(row.locator('strong')).toHaveText('42 A')
  expect.soft(await advance(48)).not.toEqual(design)
  await row.getByRole('button', { name: '模拟坏值' }).click()
  await expect(row.locator('strong')).toContainText('无效')
  expect(await advance(320)).toEqual(design)
  await page.getByRole('button', { name: '返回编辑' }).click()
  await page.clock.resume()
  expect(await download(page)).toEqual(before)
})

test('location, outline and badge track the off-center child of a rotating nested group', async ({ page }) => {
  const { design, upright } = await preview(page, true)
  await clickAt(page, upright.x, upright.y, true)
  await clickAt(page, design.x, design.y, false)
  const row = reading(page)
  await row.locator('.dx-signal-row').click()
  await row.getByRole('button', { name: '定位测点' }).click()
  for (const ms of [16, 200]) {
    await page.clock.fastForward(ms)
    const { blade, focus, badge, cx, cy } = await geometry(page)
    if (ms === 16) expect.soft(Math.hypot(blade.x - cx, blade.y - cy), 'located child').toBeLessThan(16)
    expect.soft(Math.hypot(focus.x - blade.x, focus.y - blade.y), 'outline center').toBeLessThan(3)
    expect.soft(Math.abs(focus.w - blade.w - 14), 'outline width').toBeLessThan(6)
    expect.soft(Math.abs(focus.h - blade.h - 14), 'outline height').toBeLessThan(6)
    expect.soft(Math.abs(badge.x - blade.x), 'badge center').toBeLessThan(3)
    expect.soft(Math.abs(badge.y - blade.y - blade.h / 2 - 14), 'badge below child').toBeLessThan(5)
  }
})
