import { test, expect, station, load, download, type Page } from './fixtures'
import type { Drawing } from '../src/monitor/model'

test.use({ viewport: { width: 1600, height: 980 }, deviceScaleFactor: 1 })

function bus(uuid: string, x: number, y: number, length: number) {
  return {
    tag: 'Line', uuid, name: uuid, position: [x, y], points: [[0, 0], [length, 0]],
    style: { strokeStyle: '#B21F55', lineWidth: 6, lineCap: 'round' }, userData: { role: 'busbar' }
  }
}

async function fittedCenter(page: Page) {
  const canvas = page.locator('#dx_container')
  const { x, y } = await canvas.evaluate((dom: HTMLElement) => {
    const stageRect = dom.getBoundingClientRect()
    const workArea = dom.closest('.dx-work-area')
    let leftOverlay = 0
    let measuredBottom = 0
    if (workArea) {
      const leftSide = workArea.querySelector<HTMLElement>('.dx-library-side')
      if (leftSide && !leftSide.hidden) {
        const st = getComputedStyle(leftSide)
        if (st.display !== 'none' && st.position === 'absolute') {
          const r = leftSide.getBoundingClientRect()
          if (r.width > 0) leftOverlay = Math.max(0, r.right - stageRect.left)
        }
      }
      const dock = workArea.querySelector<HTMLElement>('.dx-floating-dock')
      if (dock && !dock.hidden && getComputedStyle(dock).display !== 'none') {
        const r = dock.getBoundingClientRect()
        if (r.height > 0) measuredBottom = Math.max(0, stageRect.bottom - r.top)
      }
    }
    const safeBase = 48
    const top = safeBase
    const right = safeBase
    const left = leftOverlay > 0 ? Math.max(20, leftOverlay) + safeBase : safeBase
    const bottom = measuredBottom > 0 ? Math.max(safeBase, measuredBottom + 16) : safeBase
    return {
      x: (left + stageRect.width - right) / 2,
      y: (top + stageRect.height - bottom) / 2
    }
  })
  return { canvas, x, y }
}

async function startFeeder(page: Page, children: Drawing['children']) {
  await station(page)
  await load(page, { children })
  await expect(page.locator('.dx-status')).toContainText(children.length + ' 个图形')
  await expect(page.getByRole('button', { name: '缩放比例' })).toContainText('200%')
  await page.getByRole('button', { name: '典型间隔' }).click()
  const dialog = page.getByRole('dialog', { name: '典型间隔' })
  await dialog.getByRole('radio', { name: /馈线间隔/ }).click()
  await dialog.getByRole('button', { name: '开始放置' }).click()
  await expect(dialog).toHaveCount(0)
  return fittedCenter(page)
}

function hasInk(page: Page, kind: 'bus' | 'marker' | 'wire', x: number, y: number) {
  const rgb = kind === 'bus' ? [178, 31, 85] : kind === 'wire' ? [255, 5, 5] : [0, 136, 121]
  return page.locator('#dx_container canvas').nth(kind === 'bus' ? 1 : 2)
    .evaluate(async (node: HTMLCanvasElement, { x, y, rgb }) => {
      // Let the queued canvas render run before checking even an absent marker.
      await new Promise(resolve => requestAnimationFrame(resolve))
      // The blue guide can cross the centre of the green marker.
      const pixels = node.getContext('2d')!.getImageData(x - 5, y - 5, 10, 10).data
      let hits = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] === rgb[0] && pixels[i + 1] === rgb[1] && pixels[i + 2] === rgb[2]) hits++
      }
      return hits > 10
    }, { x, y, rgb })
}

async function commit(page: Page) {
  // A locator click would move the pointer and refresh a stale preview.
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  const group = (await download(page)).children.at(-1)!
  const nodes: Drawing['children'] = group.children
  const ownBus = nodes.find(node => node.userData.role === 'busbar')
  const start = nodes.map(node => node.userData.connections?.start).find(ref => ref?.segmentIndex !== undefined)
  return { position: group.position, ownBus, start }
}

async function expectShortBus(page: Page) {
  const { ownBus, start } = await commit(page)
  expect(ownBus).toBeDefined()
  expect(start).toEqual({ targetId: ownBus!.uuid, segmentIndex: 0, ratio: 0.5 })
}

test('wheel pan moves the feeder marker and saved connection to the lower bus without pointer movement', async ({ page }) => {
  const { canvas, x, y } = await startFeeder(page, [bus('upper', 100, 100, 420), bus('lower', 100, 160, 420)])
  // At 200% the buses are 120 CSS pixels apart, centred around the viewport.
  const top = y - 60
  await canvas.hover({ position: { x, y: top + 5 } })
  await expect.poll(() => hasInk(page, 'marker', x, top)).toBe(true)
  await page.mouse.wheel(0, 120)
  await expect.poll(() => hasInk(page, 'bus', x, top - 120)).toBe(true)
  expect.soft(await hasInk(page, 'marker', x, top - 120)).toBe(false)
  expect.soft(await hasInk(page, 'marker', x, top)).toBe(true)
  expect(await commit(page)).toEqual({
    position: [310, 160], ownBus: undefined, start: { targetId: 'lower', segmentIndex: 0, ratio: 0.5 }
  })
})

test('a screen-fixed bus cannot attract a feeder in empty world space', async ({ page }) => {
  const { canvas, x, y } = await startFeeder(page, [{ ...bus('fixed', 100, 130, 420), enableCamera: false }])
  expect(await hasInk(page, 'bus', 310, 130)).toBe(true)
  expect(await hasInk(page, 'bus', x, y)).toBe(false)
  await canvas.hover({ position: { x, y: y + 5 } })
  expect.soft(await hasInk(page, 'marker', x, y)).toBe(false)
  await expectShortBus(page)
})

for (const dx of [-10, 10, -11, 11]) {
  test(`feeder at a ${dx}px offset from the lower endpoint of a 90° bus`, async ({ page }) => {
    const vertical = { ...bus('vertical', 155, 30, 270), rotate: Math.PI / 2 }
    const { canvas, x, y } = await startFeeder(page, [vertical])
    const end = y + 270 // Half the length at 200%.
    await canvas.hover({ position: { x: x + dx, y: end } })
    const marked = await hasInk(page, 'marker', x, end)
    if (Math.abs(dx) === 11) {
      expect.soft(marked).toBe(false)
      await expectShortBus(page)
    } else {
      expect.soft(marked).toBe(true)
      const { position, start, ownBus } = await commit(page)
      expect(start).toEqual({ targetId: 'vertical', segmentIndex: 0, ratio: 1 })
      expect(ownBus).toBeUndefined()
      expect(position[0]).toBeCloseTo(155)
      expect(position[1]).toBeCloseTo(300)
    }
  })
}

test('a wire snap indicator follows a wheel pan before the first click', async ({ page }) => {
  await station(page)
  await load(page, { children: [bus('upper', 100, 100, 420), bus('lower', 100, 160, 420)] })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  await page.getByRole('button', { name: '导线', exact: true }).click()
  const { canvas, x, y: cy } = await fittedCenter(page)
  const y = cy - 60
  await canvas.hover({ position: { x, y: y + 4 } })
  await expect.poll(() => hasInk(page, 'wire', x, y)).toBe(true)
  await page.mouse.wheel(0, 120)
  await expect.poll(() => hasInk(page, 'bus', x, y - 120)).toBe(true)
  expect.soft(await hasInk(page, 'wire', x, y - 120)).toBe(false)
  expect.soft(await hasInk(page, 'wire', x, y)).toBe(true)
  await page.mouse.down()
  await page.mouse.up()
  await canvas.click({ position: { x, y: y + 150 } })
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  const saved = await download(page)
  expect(saved.children[2].userData.connections.start).toEqual({ targetId: 'lower', segmentIndex: 0, ratio: 0.5 })
})

test('leaving the work area hides the whole template until the pointer comes back', async ({ page }) => {
  const { canvas, x, y } = await startFeeder(page, [bus('target', 100, 130, 420)])
  await canvas.hover({ position: { x, y } })
  expect(await hasInk(page, 'marker', x, y)).toBe(true)
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + x, box.y - 2)
  const foreground = page.locator('#dx_container canvas').last()
  const templatePixels = () => foreground.evaluate((node: HTMLCanvasElement) => {
    const data = node.getContext('2d')!.getImageData(35, 35, node.width - 35, node.height - 35).data
    let count = 0
    for (let k = 0; k < data.length; k += 4) {
      if (data[k + 3] > 180 && data[k] < 100 && data[k + 1] < 160 && data[k + 2] > 100) count++
    }
    return count
  })
  await expect.poll(templatePixels).toBeLessThan(10)
  await canvas.hover({ position: { x, y } })
  expect(await hasInk(page, 'marker', x, y)).toBe(true)
  await page.keyboard.press('Escape')
  await page.mouse.wheel(0, 60)
  expect(await hasInk(page, 'marker', x, y - 60)).toBe(false)
})
