import { test, expect, blank, download, capture, type Page } from './fixtures'

async function drawRect(page: Page) {
  await blank(page)
  const canvas = page.locator('#dx_container')
  const area = (await canvas.boundingBox())!
  await page.getByRole('button', { name: '矩形', exact: true }).click()
  await page.mouse.move(area.x + 150, area.y + 150)
  await page.mouse.down()
  await page.mouse.move(area.x + 310, area.y + 230)
  await page.mouse.up()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await canvas.click({ position: { x: 230, y: 190 } })
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  return { canvas, area }
}

test('selection handles exist in the overlay alone and a complete drag is one transaction', async ({ page }) => {
  const { canvas, area } = await drawRect(page)
  const before = await download(page)
  const hasHandle = () => canvas.locator('canvas').last().evaluate((node: HTMLCanvasElement) => {
    const ratio = node.width / node.clientWidth
    const pixels = node.getContext('2d')!.getImageData(303 * ratio, 223 * ratio, 14 * ratio, 14 * ratio).data
    let opaque = 0
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 128) opaque++
    return opaque > 18 * ratio * ratio
  })
  await expect.poll(hasHandle, { timeout: 1000 }).toBe(true)
  await page.mouse.move(area.x + 310, area.y + 230)
  await expect(canvas).toHaveCSS('cursor', 'nwse-resize')
  await page.mouse.down()
  await page.mouse.move(area.x + 395, area.y + 250, { steps: 8 })
  await page.mouse.up()
  const after = await download(page)
  expect(after.children).toHaveLength(1)
  expect(after.children[0]).toMatchObject({ width: 245, height: 100, position: [150, 150] })
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect(await download(page)).toEqual(before)
  await page.getByRole('button', { name: '重做', exact: true }).click()
  expect(await download(page)).toEqual(after)
  await canvas.click({ position: { x: 210, y: 195 } })
  await capture(page, 'resize')
})

test('resize honors Shift, cancellation and zoomed hit areas', async ({ page }) => {
  const { area, canvas } = await drawRect(page)
  const before = await download(page)
  await page.mouse.move(area.x + 150, area.y + 150)
  await page.mouse.down()
  await page.mouse.move(area.x + 65, area.y + 90)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await download(page)).toEqual(before)
  await page.mouse.move(area.x + 310, area.y + 230)
  await page.mouse.down()
  await page.mouse.move(area.x + 460, area.y + 245)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  expect(await download(page)).toEqual(before)
  await page.getByRole('button', { name: '适合窗口', exact: true }).click()
  await expect(page.getByRole('button', { name: '缩放比例' })).toContainText('200%')
  await canvas.click({ position: { x: area.width / 2, y: area.height / 2 } })
  const x = area.x + area.width / 2 + 160
  const y = area.y + area.height / 2 + 80
  await page.mouse.move(x, y)
  await expect(canvas).toHaveCSS('cursor', 'nwse-resize', { timeout: 1000 })
  await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move(x + 120, y + 8)
  await page.mouse.up()
  await page.keyboard.up('Shift')
  const result = (await download(page)).children[0]
  expect(result).toMatchObject({ width: 220, height: 110, position: [150, 150] })
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect(await download(page)).toEqual(before)
})

test('resizing an SVG updates attached terminals without overwriting its native port size', async ({ page }) => {
  await blank(page)
  const canvas = page.locator('#dx_container')
  const area = (await canvas.boundingBox())!
  await page.getByRole('button', { name: '放置断路器2', exact: true }).dragTo(canvas, { targetPosition: { x: 250, y: 220 } })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const component = (await download(page)).children[0]
  const [x, y] = component.position
  const [width, height] = component.size
  const bottom = [...component.userData.ellipseData].sort((a, b) => b.y - a.y)[0]
  await page.getByRole('button', { name: '导线', exact: true }).click()
  await canvas.click({ position: { x: x + bottom.x, y: y + bottom.y } })
  await canvas.click({ position: { x: x + bottom.x, y: 485 } })
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await canvas.click({ position: { x: 250, y: 220 } })
  const before = await download(page)
  await page.mouse.move(area.x + x + width, area.y + y + height)
  await page.mouse.down()
  await page.mouse.move(area.x + x + width + 50, area.y + y + height + 60, { steps: 4 })
  await page.mouse.up()
  const after = await download(page)
  expect(after.children[0].size).toEqual([width + 50, height + 60])
  expect(after.children[0].userData.portSize).toEqual([width, height])
  const wire = after.children[1]
  expect(wire.userData.connections.start.targetId).toBe(component.uuid)
  expect(wire.position[0] + wire.points[0][0]).toBeCloseTo(x + bottom.x * (width + 50) / width)
  expect(wire.position[1] + wire.points[0][1]).toBeCloseTo(y + bottom.y * (height + 60) / height)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect(await download(page)).toEqual(before)
})

test('moving a shape can be cancelled and a lost pointer cannot keep moving objects', async ({ page }) => {
  const { area } = await drawRect(page)
  const original = await download(page)
  for (const cancel of ['Escape', 'pointercancel', 'blur']) {
    await page.mouse.move(area.x + 230, area.y + 190)
    await page.mouse.down()
    await page.mouse.move(area.x + 350, area.y + 250, { steps: 4 })
    if (cancel === 'Escape') await page.keyboard.press('Escape')
    else await page.evaluate(type => window.dispatchEvent(new Event(type)), cancel)
    await page.mouse.move(area.x + 351, area.y + 270)
    await page.mouse.up()
    expect(await download(page)).toEqual(original)
  }
  await page.keyboard.press('Control+z')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
})

test('Escape leaves text placement and pan modes even before the first pointer down', async ({ page }) => {
  await blank(page)
  for (const name of ['文本', '拖拽', '导线', '母线', '矩形']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.locator('.dx-status-hint')).toContainText('Esc')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '选择', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 700 })
  }
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
})
