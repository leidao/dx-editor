import { createBinding, createPoint, emptyProject } from '../src/monitor/model'
import { download, expect, load, station, test, type Page } from './fixtures'

test.use({ deviceScaleFactor: 1, contextOptions: { reducedMotion: 'reduce' } })

const canvas = (page: Page) => page.locator('.dx-run-canvas canvas')
const reading = (page: Page) => page.locator('.dx-live [data-point-id="drive"]')

function busScene() {
  const project = emptyProject('旋转母线接线')
  project.entities.push({ id: 'bus', name: '母线', code: 'B1', kind: '母线', location: '台架', voltage: '10 kV' })
  project.points.push(createPoint('bus', 'sim', {
    id: 'drive', name: '驱动', key: 'bus.drive', unit: 'A', precision: 0,
    simulation: { mode: 'constant', value: 42, amplitude: 0, periodSec: 20 }
  }))
  const rotate = createBinding('drive', 'rotate', { when: 'positive', speed: 1 })
  const busbar = {
    tag: 'Line', uuid: 'busbar', name: '母线', position: [-120, 0], index: 1,
    points: [[0, 0], [240, 0]],
    style: { strokeStyle: '#EE3388', lineWidth: 12, lineCap: 'butt' },
    userData: { role: 'busbar', entityId: 'bus', bindings: [rotate] }
  }
  const wire = {
    tag: 'Line', uuid: 'wire', name: '馈线', position: [-120, 0], index: 2,
    points: [[0, 0], [0, 140], [260, 140]],
    style: { strokeStyle: '#1188DD', lineWidth: 8, lineCap: 'butt', lineJoin: 'round' },
    userData: {
      role: 'wire', entityId: 'bus',
      connections: { start: { targetId: 'busbar', segmentIndex: 0, ratio: 0 } }
    }
  }
  return { schemaVersion: 2, project, children: [busbar, wire] }
}

function nestedPortScene() {
  const project = emptyProject('嵌套端口旋转')
  project.entities.push({ id: 'rotor', name: '转子', code: 'R1', kind: '电机', location: '台架', voltage: '10 kV' })
  project.points.push(createPoint('rotor', 'sim', {
    id: 'drive', name: '驱动', key: 'rotor.drive', unit: 'A', precision: 0,
    simulation: { mode: 'constant', value: 42, amplitude: 0, periodSec: 20 }
  }))
  const rotate = createBinding('drive', 'rotate', { when: 'positive', speed: 1 })
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40"><rect width="40" height="40" fill="#EE3388"/></svg>'
  const portDevice = {
    tag: 'Img', uuid: 'port-device', name: '端口设备', position: [-110, -20], size: [40, 40],
    src: 'data:image/svg+xml,' + encodeURIComponent(svg),
    userData: { entityId: 'rotor', portSize: [40, 40], ellipseData: [{ x: 20, y: 20 }] }
  }
  const balance = {
    tag: 'Rect', uuid: 'balance', name: '配重', position: [70, -20], width: 40, height: 40,
    style: { fillStyle: '#11AA66', strokeStyle: '#11AA66' },
    userData: {}
  }
  const hub = {
    tag: 'Group', uuid: 'hub', name: '转盘', position: [0, 0],
    userData: { entityId: 'rotor', bindings: [rotate] },
    children: [portDevice, balance]
  }
  const outer = {
    tag: 'Group', uuid: 'outer', name: '外框', position: [20, -10], scale: [1.1, 0.9], index: 1,
    children: [hub]
  }
  // World position of port-device center (20,20): outer([20,-10], scale [1.1,0.9]) * (-90, 0) = (-79, -10).
  const wire = {
    tag: 'Line', uuid: 'port-wire', name: '端口导线', position: [-79, -10], index: 2,
    points: [[0, 0], [0, 150], [200, 150]],
    style: { strokeStyle: '#1188DD', lineWidth: 8, lineCap: 'butt', lineJoin: 'round' },
    userData: {
      role: 'wire', entityId: 'rotor',
      connections: { start: { targetId: 'port-device', portIndex: 0 } }
    }
  }
  return { schemaVersion: 2, project, children: [outer, wire] }
}

async function geometry(page: Page) {
  return canvas(page).evaluate((c: HTMLCanvasElement) => {
    const { width, height } = c
    const pixels = c.getContext('2d')!.getImageData(0, 0, width, height).data
    const empty = () => ({ left: width, top: height, right: -1, bottom: -1 })
    const target = empty(), wire = empty(), balance = empty()
    const isTarget = (r: number, g: number, b: number) => Math.abs(r - 238) <= 6 && Math.abs(g - 51) <= 6 && Math.abs(b - 136) <= 6
    const isWire = (r: number, g: number, b: number) => Math.abs(r - 17) <= 6 && Math.abs(g - 136) <= 6 && Math.abs(b - 221) <= 6
    const isBalance = (r: number, g: number, b: number) => Math.abs(r - 17) <= 6 && Math.abs(g - 170) <= 6 && Math.abs(b - 102) <= 6
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 100) continue
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
      const box = isTarget(r, g, b) ? target : isWire(r, g, b) ? wire : isBalance(r, g, b) ? balance : null
      if (!box) continue
      const x = (i / 4) % width, y = Math.floor(i / 4 / width)
      box.left = Math.min(box.left, x)
      box.right = Math.max(box.right, x)
      box.top = Math.min(box.top, y)
      box.bottom = Math.max(box.bottom, y)
    }
    let topSum = 0, topCount = 0
    if (wire.right >= wire.left) {
      const yMax = Math.min(height - 1, wire.top + 4)
      for (let y = wire.top; y <= yMax; y++) {
        for (let x = wire.left; x <= wire.right; x++) {
          const i = (y * width + x) * 4
          if (pixels[i + 3] >= 100 && isWire(pixels[i], pixels[i + 1], pixels[i + 2])) {
            topSum += x
            topCount++
          }
        }
      }
    }
    const bounds = ({ left, right, top, bottom }: typeof target) => ({
      left, top, right, bottom,
      x: (left + right + 1) / 2, y: (top + bottom + 1) / 2,
      w: Math.max(0, right - left + 1), h: Math.max(0, bottom - top + 1)
    })
    return {
      target: bounds(target),
      wire: { ...bounds(wire), topX: topCount ? topSum / topCount : -1 },
      balance: bounds(balance)
    }
  })
}

async function wireInkNear(page: Page, x: number, y: number, radius = 4) {
  return canvas(page).evaluate((c: HTMLCanvasElement, p) => {
    const { width, height } = c
    const x0 = Math.max(0, Math.floor(p.x - p.radius)), x1 = Math.min(width - 1, Math.ceil(p.x + p.radius))
    const y0 = Math.max(0, Math.floor(p.y - p.radius)), y1 = Math.min(height - 1, Math.ceil(p.y + p.radius))
    const data = c.getContext('2d')!.getImageData(x0, y0, x1 - x0 + 1, y1 - y0 + 1).data
    let hits = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] >= 100 && Math.abs(data[i] - 17) <= 6 && Math.abs(data[i + 1] - 136) <= 6 && Math.abs(data[i + 2] - 221) <= 6) {
        hits++
      }
    }
    return hits
  }, { x, y, radius })
}

async function enterPreview(page: Page, doc: ReturnType<typeof busScene>) {
  await page.clock.install()
  await station(page)
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
  const before = await download(page)
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(reading(page).locator('strong')).toHaveText('42 A')
  await expect.poll(async () => {
    await page.clock.fastForward(48)
    const g = await geometry(page)
    return g.target.w > 0 && g.wire.w > 0
  }).toBe(true)
  const design = await geometry(page)
  return { before, design }
}

test('rotating busbar syncs connected wire endpoint, keeps bend vertex, pauses and restores design JSON', async ({ page }) => {
  const { before, design } = await enterPreview(page, busScene())
  expect(design.target.w).toBeGreaterThan(6 * design.target.h)
  expect(Math.abs(design.wire.top - design.target.y)).toBeLessThan(12)
  expect(Math.abs(design.wire.topX - design.target.left)).toBeLessThan(12)

  await page.getByRole('button', { name: '开启动效' }).click()
  await page.clock.fastForward(785)
  let upright = await geometry(page)
  for (let elapsed = 0; elapsed < 3200; elapsed += 48) {
    if (upright.target.h > 6 * upright.target.w) break
    await page.clock.fastForward(48)
    upright = await geometry(page)
  }
  expect(upright.target.h).toBeGreaterThan(6 * upright.target.w)

  // Connected endpoint moves to the top end of the upright busbar; vacated vertical leg is empty.
  expect.soft(Math.abs(upright.wire.top - upright.target.top), 'wire top tracks rotated busbar end').toBeLessThan(12)
  expect.soft(Math.abs(upright.wire.topX - upright.target.x), 'wire top X tracks rotated busbar end').toBeLessThan(12)
  expect.soft(
    await wireInkNear(page, design.wire.left + 3, (design.target.y + design.wire.bottom) / 2, 3),
    'vacated vertical leg has no wire ink'
  ).toBe(0)

  // Intermediate bend vertex and unbound end stay fixed.
  expect.soft(Math.abs(upright.wire.left - design.wire.left), 'bend X unchanged').toBeLessThan(3)
  expect.soft(Math.abs(upright.wire.bottom - design.wire.bottom), 'bend Y unchanged').toBeLessThan(3)
  expect.soft(Math.abs(upright.wire.right - design.wire.right), 'unbound end X unchanged').toBeLessThan(3)
  expect.soft(await wireInkNear(page, design.wire.left + 4, design.wire.bottom - 4, 4), 'bend vertex still inked').toBeGreaterThan(0)
  expect.soft(await wireInkNear(page, (design.wire.left + design.wire.right) / 2, design.wire.bottom - 4, 4), 'bottom leg still inked').toBeGreaterThan(0)

  // Pause freezes busbar and wire while sampling continues; resume continues rotation.
  const row = reading(page)
  await row.locator('.dx-signal-row').click()
  const sampled = await row.locator('time').innerText()
  await page.getByRole('button', { name: '暂停动效' }).click()
  await page.clock.fastForward(48)
  expect.soft(await geometry(page), 'paused frame frozen').toEqual(upright)
  await page.clock.runFor(2300)
  expect.soft(await geometry(page), 'paused frame stays frozen during sampling').toEqual(upright)
  await expect(row.locator('time')).not.toHaveText(sampled)

  await page.getByRole('button', { name: '开启动效' }).click()
  await page.clock.fastForward(380)
  const moved = await geometry(page)
  expect.soft(Math.min(moved.target.w, moved.target.h), 'busbar resumes rotating').toBeGreaterThan(0.55 * Math.max(moved.target.w, moved.target.h))
  expect.soft(Math.hypot(moved.wire.topX - upright.wire.topX, moved.wire.top - upright.wire.top), 'wire endpoint resumes moving').toBeGreaterThan(15)

  // Condition off (0) and bad quality both restore busbar and wire to design pose.
  await row.getByLabel('模拟值 驱动').fill('0')
  await row.getByRole('button', { name: '应用' }).click()
  await expect(row.locator('strong')).toHaveText('0 A')
  await page.clock.fastForward(320)
  expect(await geometry(page)).toEqual(design)

  await row.getByRole('button', { name: '恢复自动' }).click()
  await expect(row.locator('strong')).toHaveText('42 A')
  await page.clock.fastForward(160)
  expect.soft((await geometry(page)).target).not.toEqual(design.target)

  await row.getByRole('button', { name: '模拟坏值' }).click()
  await expect(row.locator('strong')).toContainText('无效')
  await page.clock.fastForward(320)
  expect(await geometry(page)).toEqual(design)

  // Returning to editor preserves the exact design JSON.
  await page.getByRole('button', { name: '返回编辑' }).click()
  await page.clock.resume()
  expect(await download(page)).toEqual(before)
})

test('wire endpoint follows an image port inside a rotating nested group', async ({ page }) => {
  const { before, design } = await enterPreview(page, nestedPortScene())
  expect(design.balance.w).toBeGreaterThan(0)
  expect(Math.abs(design.wire.top - design.target.y)).toBeLessThan(12)
  expect(Math.abs(design.wire.topX - design.target.x)).toBeLessThan(12)

  const hubCenterX = (design.target.x + design.balance.x) / 2
  await page.getByRole('button', { name: '开启动效' }).click()
  await page.clock.fastForward(785)
  let upright = await geometry(page)
  for (let elapsed = 0; elapsed < 3200; elapsed += 48) {
    if (upright.target.y < design.target.y - 50 && Math.abs(upright.target.x - hubCenterX) < 20) break
    await page.clock.fastForward(48)
    upright = await geometry(page)
  }
  expect(upright.target.y).toBeLessThan(design.target.y - 50)
  expect(Math.abs(upright.target.x - hubCenterX)).toBeLessThan(20)

  // Wire endpoint tracks the rotated image port while bend and unbound end remain stationary.
  expect.soft(Math.abs(upright.wire.top - upright.target.y), 'wire top tracks rotated image port').toBeLessThan(12)
  expect.soft(Math.abs(upright.wire.topX - upright.target.x), 'wire top X tracks rotated image port').toBeLessThan(12)
  expect.soft(
    await wireInkNear(page, design.wire.left + 3, (design.target.y + design.wire.bottom) / 2, 3),
    'vacated vertical leg has no wire ink'
  ).toBe(0)
  expect.soft(Math.abs(upright.wire.left - design.wire.left), 'bend X unchanged').toBeLessThan(3)
  expect.soft(Math.abs(upright.wire.bottom - design.wire.bottom), 'bend Y unchanged').toBeLessThan(3)
  expect.soft(Math.abs(upright.wire.right - design.wire.right), 'unbound end X unchanged').toBeLessThan(3)

  // Pause freezes pose; bad quality restores design pose; returning to editor keeps design JSON.
  await page.getByRole('button', { name: '暂停动效' }).click()
  await page.clock.fastForward(160)
  expect.soft(await geometry(page), 'paused nested port frame frozen').toEqual(upright)

  const row = reading(page)
  await row.locator('.dx-signal-row').click()
  await row.getByRole('button', { name: '模拟坏值' }).click()
  await expect(row.locator('strong')).toContainText('无效')
  await page.clock.fastForward(320)
  expect(await geometry(page)).toEqual(design)

  await page.getByRole('button', { name: '返回编辑' }).click()
  await page.clock.resume()
  expect(await download(page)).toEqual(before)
})
