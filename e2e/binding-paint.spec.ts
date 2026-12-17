import { createBinding, createPoint, emptyProject, type Drawing, type Point } from '../src/monitor/model'
import { download, expect, load, station, test, type Page } from './fixtures'

test.use({ deviceScaleFactor: 1 })

type Rgb = readonly [number, number, number]
const COLORS = {
  blue: [23, 103, 221],
  green: [0, 170, 0],
  red: [238, 34, 34],
  magenta: [255, 0, 170],
  amber: [255, 170, 0],
  unavail: [97, 120, 149],
  white: [255, 255, 255]
} as const satisfies Record<string, Rgb>
type ColorName = keyof typeof COLORS

const canvas = (page: Page) => page.locator('.dx-run-canvas canvas')
const signal = (page: Page, id: string) => page.locator(`.dx-live [data-point-id="${id}"]`)

function makeDrawing(name: string, points: Point[], children: Drawing['children'], slow = false): Drawing {
  const project = emptyProject(name)
  if (slow) Object.assign(project.sources[0], { intervalMs: 60_000, staleMs: 120_000 })
  project.entities.push({ id: 'dev', name: '测试设备', code: 'D1', kind: '开关', location: '配电室', voltage: '10 kV' })
  project.points.push(...points)
  return { schemaVersion: 2, project, children }
}

const boolPoint = (id: string, name: string, value = true) => createPoint('dev', 'sim', {
  id, name, key: 'dev.' + id, type: 'boolean',
  simulation: { mode: 'constant', value, amplitude: 0, periodSec: 20 }
})

const numPoint = (id: string, name: string, value: number) => createPoint('dev', 'sim', {
  id, name, key: 'dev.' + id, type: 'number', unit: 'A', precision: 0,
  simulation: { mode: 'constant', value, amplitude: 0, periodSec: 20 }
})

async function openPreview(page: Page, doc: Drawing) {
  await station(page)
  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText(doc.project.name)
  const before = await download(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(canvas(page)).toBeVisible()
  return before
}

async function openSignal(page: Page, id: string) {
  const row = signal(page, id)
  await row.locator('.dx-signal-row').click()
  return row
}

// Count matching color pixels in the full canvas or a normalized sub-box [0..1].
async function colorCounts(
  page: Page,
  region: { x0: number, y0: number, x1: number, y1: number } = { x0: 0, y0: 0, x1: 1, y1: 1 }
) {
  return canvas(page).evaluate((c: HTMLCanvasElement, { palette, box }) => {
    const x0 = Math.floor(c.width * box.x0)
    const y0 = Math.floor(c.height * box.y0)
    const w = Math.max(1, Math.floor(c.width * box.x1) - x0)
    const h = Math.max(1, Math.floor(c.height * box.y1) - y0)
    const data = c.getContext('2d')!.getImageData(x0, y0, w, h).data
    const counts: Record<string, number> = { opaque: 0 }
    for (const name of Object.keys(palette)) counts[name] = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 120) continue
      counts.opaque++
      const r = data[i], g = data[i + 1], b = data[i + 2]
      for (const [name, [tr, tg, tb]] of Object.entries(palette)) {
        if (Math.abs(r - tr) <= 12 && Math.abs(g - tg) <= 12 && Math.abs(b - tb) <= 12) {
          counts[name]++
        }
      }
    }
    return counts as Record<ColorName | 'opaque', number>
  }, { palette: COLORS, box: region })
}

test('group color binding paints unstyled children across true, false and offline while keeping own-rule child independent', async ({ page }) => {
  const doc = makeDrawing('组合变色', [boolPoint('group-sw', '组开关', true), boolPoint('own-sw', '独立开关', true)], [
    {
      tag: 'Group', uuid: 'grp', position: [0, 0],
      userData: { entityId: 'dev', bindings: [createBinding('group-sw', 'color', { when: 'on', activeColor: '#00AA00', inactiveColor: '#EE2222' })] },
      children: [
        { tag: 'Rect', uuid: 'child-rect', position: [-160, -40], width: 90, height: 80, style: { fillStyle: '#1767DD' } },
        { tag: 'Ellipse', uuid: 'child-ellipse', position: [0, 0], width: 90, height: 80, style: { fillStyle: '#1767DD' } },
        {
          tag: 'Rect', uuid: 'own-rect', position: [80, -40], width: 90, height: 80,
          style: { fillStyle: '#1767DD' },
          userData: { entityId: 'dev', bindings: [createBinding('own-sw', 'color', { when: 'on', activeColor: '#FF00AA', inactiveColor: '#FFAA00' })] }
        }
      ]
    }
  ])
  const before = await openPreview(page, doc)
  const groupSw = await openSignal(page, 'group-sw')
  await expect(groupSw.locator('strong')).toHaveText('合闸')

  const left = { x0: 0, y0: 0, x1: 0.36, y1: 1 }
  const middle = { x0: 0.36, y0: 0, x1: 0.64, y1: 1 }
  const right = { x0: 0.64, y0: 0, x1: 1, y1: 1 }

  // True: child Rect and Ellipse turn green, own-rule child stays magenta.
  await expect.poll(async () => (await colorCounts(page, left)).green).toBeGreaterThan(1000)
  await expect.poll(async () => (await colorCounts(page, middle)).green).toBeGreaterThan(1000)
  expect((await colorCounts(page)).blue).toBe(0)
  expect((await colorCounts(page, right)).magenta).toBeGreaterThan(1000)

  // False: child Rect and Ellipse turn red, own-rule child stays magenta.
  await groupSw.getByRole('button', { name: '分闸' }).click()
  await expect(groupSw.locator('strong')).toHaveText('分闸')
  await expect.poll(async () => (await colorCounts(page, left)).red).toBeGreaterThan(1000)
  await expect.poll(async () => (await colorCounts(page, middle)).red).toBeGreaterThan(1000)
  expect((await colorCounts(page)).green).toBe(0)
  expect((await colorCounts(page)).blue).toBe(0)
  expect((await colorCounts(page, right)).magenta).toBeGreaterThan(1000)

  // Offline: child Rect and Ellipse turn unavailable gray-blue, own-rule child stays magenta.
  await groupSw.getByRole('button', { name: '模拟断线' }).click()
  await expect(groupSw.locator('strong')).toContainText('离线')
  await expect.poll(async () => (await colorCounts(page, left)).unavail).toBeGreaterThan(1000)
  await expect.poll(async () => (await colorCounts(page, middle)).unavail).toBeGreaterThan(1000)
  expect((await colorCounts(page)).red).toBe(0)
  expect((await colorCounts(page)).blue).toBe(0)
  expect((await colorCounts(page, right)).magenta).toBeGreaterThan(1000)

  await page.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(before)
})

test('stroke-only rect and ellipse keep hollow interior while changing stroke color', async ({ page }) => {
  const binding = createBinding('sw', 'color', { when: 'on', activeColor: '#00AA00', inactiveColor: '#EE2222' })
  const doc = makeDrawing('仅描边变色', [boolPoint('sw', '状态', true)], [
    {
      tag: 'Rect', uuid: 'stroke-rect', position: [-140, -50], width: 110, height: 100,
      style: { strokeStyle: '#1767DD', lineWidth: 8 },
      userData: { entityId: 'dev', bindings: [binding] }
    },
    {
      tag: 'Ellipse', uuid: 'stroke-ellipse', position: [85, 0], width: 110, height: 100,
      style: { strokeStyle: '#1767DD', lineWidth: 8 },
      userData: { entityId: 'dev', bindings: [{ ...binding }] }
    }
  ])
  const before = await openPreview(page, doc)
  const sw = await openSignal(page, 'sw')
  await expect(sw.locator('strong')).toHaveText('合闸')

  const inspectHalf = async (x0: number, x1: number) => {
    return canvas(page).evaluate((c: HTMLCanvasElement, box) => {
      const startX = Math.floor(c.width * box.x0)
      const endX = Math.floor(c.width * box.x1)
      const data = c.getContext('2d')!.getImageData(startX, 0, endX - startX, c.height).data
      const w = endX - startX
      let minX = w, minY = c.height, maxX = -1, maxY = -1
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < w; x++) {
          if (data[(y * w + x) * 4 + 3] < 120) continue
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
      const bw = Math.max(0, maxX - minX + 1), bh = Math.max(0, maxY - minY + 1)
      let centerOpaque = 0
      const ix0 = Math.floor(minX + bw * 0.3), ix1 = Math.ceil(minX + bw * 0.7)
      const iy0 = Math.floor(minY + bh * 0.3), iy1 = Math.ceil(minY + bh * 0.7)
      for (let y = iy0; y < iy1; y++) {
        for (let x = ix0; x < ix1; x++) {
          if (data[(y * w + x) * 4 + 3] > 20) centerOpaque++
        }
      }
      return { bw, bh, centerOpaque }
    }, { x0, x1 })
  }

  // Active (true): stroke turns green, original blue disappears, interiors remain transparent.
  await expect.poll(async () => (await colorCounts(page, { x0: 0, y0: 0, x1: 0.5, y1: 1 })).green).toBeGreaterThan(500)
  await expect.poll(async () => (await colorCounts(page, { x0: 0.5, y0: 0, x1: 1, y1: 1 })).green).toBeGreaterThan(500)
  expect((await colorCounts(page)).blue).toBe(0)
  expect((await inspectHalf(0, 0.5)).centerOpaque).toBe(0)
  expect((await inspectHalf(0.5, 1)).centerOpaque).toBe(0)

  // Inactive (false): stroke turns red, interiors still transparent.
  await sw.getByRole('button', { name: '分闸' }).click()
  await expect(sw.locator('strong')).toHaveText('分闸')
  await expect.poll(async () => (await colorCounts(page, { x0: 0, y0: 0, x1: 0.5, y1: 1 })).red).toBeGreaterThan(500)
  await expect.poll(async () => (await colorCounts(page, { x0: 0.5, y0: 0, x1: 1, y1: 1 })).red).toBeGreaterThan(500)
  expect((await colorCounts(page)).blue).toBe(0)
  expect((await colorCounts(page)).green).toBe(0)
  expect((await inspectHalf(0, 0.5)).centerOpaque).toBe(0)
  expect((await inspectHalf(0.5, 1)).centerOpaque).toBe(0)

  await page.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(before)
})

test('conditional trend hides curve until condition holds and shows unavailable history on bad quality', async ({ page }) => {
  const doc = makeDrawing('条件趋势', [numPoint('amps', '电流', 40)], [
    {
      tag: 'Rect', uuid: 'trend', position: [-110, -45], width: 220, height: 90,
      style: { fillStyle: '#FFFFFF', strokeStyle: '#1767DD', lineWidth: 2 },
      userData: {
        entityId: 'dev', widget: 'trend',
        bindings: [createBinding('amps', 'value', { when: 'above', threshold: 60, activeColor: '#00AA00' })]
      }
    }
  ], true)
  await openPreview(page, doc)
  const amps = await openSignal(page, 'amps')
  await expect(amps.locator('strong')).toHaveText('40 A')

  const setAmps = async (val: string) => {
    await amps.getByLabel('模拟值 电流').fill(val)
    await amps.getByRole('button', { name: '应用' }).click()
    await expect(amps.locator('strong')).toHaveText(`${val} A`)
  }

  // Below threshold (40 and 50): only design frame is drawn, no green curve.
  await expect.poll(async () => (await colorCounts(page)).white).toBeGreaterThan(5000)
  expect((await colorCounts(page)).green).toBe(0)
  expect((await colorCounts(page)).unavail).toBe(0)

  await setAmps('50')
  expect((await colorCounts(page)).white).toBeGreaterThan(5000)
  expect((await colorCounts(page)).green).toBe(0)

  // Above threshold (75): collected history curve is drawn in active green.
  await setAmps('75')
  await expect.poll(async () => (await colorCounts(page)).green).toBeGreaterThan(100)
  expect((await colorCounts(page)).unavail).toBe(0)

  // Bad quality: curve switches to unavailable color while retaining history.
  await amps.getByRole('button', { name: '模拟坏值' }).click()
  await expect(amps.locator('strong')).toContainText('无效')
  await expect.poll(async () => (await colorCounts(page)).unavail).toBeGreaterThan(100)
  expect((await colorCounts(page)).green).toBe(0)
})

test('independent color binding does not override unavailable readout color', async ({ page }) => {
  const doc = makeDrawing('读数失效色优先', [numPoint('amps', '电流', 42), boolPoint('sw', '开关', true)], [
    {
      tag: 'Text', uuid: 'readout', position: [0, 0], text: '设计文本',
      style: { fillStyle: '#1767DD', fontSize: 32, fontFamily: 'Arial' },
      userData: {
        entityId: 'dev',
        bindings: [
          createBinding('amps', 'value', { when: 'always', activeColor: '#00AA00' }),
          createBinding('sw', 'color', { when: 'on', activeColor: '#FF00AA', inactiveColor: '#EE2222' })
        ]
      }
    }
  ])
  await openPreview(page, doc)
  const amps = await openSignal(page, 'amps')
  await expect(amps.locator('strong')).toHaveText('42 A')

  // Both good: text takes independent color rule (magenta).
  await expect.poll(async () => (await colorCounts(page)).magenta).toBeGreaterThan(200)
  expect((await colorCounts(page)).unavail).toBe(0)

  // Reading offline while switch is still on: unavailable color takes priority over magenta.
  await amps.getByRole('button', { name: '模拟断线' }).click()
  await expect(amps.locator('strong')).toContainText('离线')
  await expect.poll(async () => (await colorCounts(page)).unavail).toBeGreaterThan(200)
  expect((await colorCounts(page)).magenta).toBe(0)

  // Reading bad while switch is still on: unavailable color still takes priority.
  await amps.getByRole('button', { name: '模拟坏值' }).click()
  await expect(amps.locator('strong')).toContainText('无效')
  await expect.poll(async () => (await colorCounts(page)).unavail).toBeGreaterThan(200)
  expect((await colorCounts(page)).magenta).toBe(0)

  // Recovery: returns to magenta.
  await amps.getByRole('button', { name: '恢复自动' }).click()
  await expect(amps.locator('strong')).toHaveText('42 A')
  await expect.poll(async () => (await colorCounts(page)).magenta).toBeGreaterThan(200)
  expect((await colorCounts(page)).unavail).toBe(0)
})

test('hidden group stops redrawing blinking child', async ({ page }) => {
  const doc = makeDrawing('隐藏组停止重绘', [boolPoint('sw', '显示开关', true), numPoint('amps', '电流', 42)], [
    {
      tag: 'Group', uuid: 'grp', position: [0, 0],
      userData: { entityId: 'dev', bindings: [createBinding('sw', 'visible', { when: 'on' })] },
      children: [
        {
          tag: 'Rect', uuid: 'blinker', position: [-50, -30], width: 100, height: 60,
          style: { fillStyle: '#00AA00' },
          userData: { entityId: 'dev', bindings: [createBinding('amps', 'blink', { when: 'always', activeColor: '#FFAA00', speed: 1 })] }
        }
      ]
    }
  ], true)
  await openPreview(page, doc)
  const play = page.getByRole('button', { name: '开启动效' })
  if (await play.isVisible()) await play.click()
  await expect(page.getByRole('button', { name: '暂停动效' })).toBeVisible()

  const measureClearRects = (ms: number) => canvas(page).evaluate((c: HTMLCanvasElement, duration) => new Promise<number>(resolve => {
    const ctx = c.getContext('2d')!
    const original = ctx.clearRect.bind(ctx)
    let calls = 0
    ctx.clearRect = (...args: Parameters<CanvasRenderingContext2D['clearRect']>) => {
      calls++
      return original(...args)
    }
    setTimeout(() => {
      ctx.clearRect = original
      resolve(calls)
    }, duration)
  }), ms)

  // Visible blinking child actively redraws.
  expect(await measureClearRects(400)).toBeGreaterThan(2)

  // Hide parent group: canvas becomes empty and stops redrawing.
  const sw = await openSignal(page, 'sw')
  await sw.getByRole('button', { name: '分闸' }).click()
  await expect(sw.locator('strong')).toHaveText('分闸')
  await expect.poll(async () => (await colorCounts(page)).opaque).toBe(0)
  await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  expect(await measureClearRects(450)).toBe(0)
})
