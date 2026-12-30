import { test, expect, station, load, download, type Page } from './fixtures'

const rectA = {
  tag: 'Rect', uuid: 'rect-a', name: '矩形甲', position: [100, 100], width: 120, height: 80,
  style: { fillStyle: '#ff0000', strokeStyle: '#0000ff', lineWidth: 4 }
}
const ellipseA = {
  tag: 'Ellipse', uuid: 'ellipse-a', name: '椭圆甲', position: [300, 140], width: 100, height: 60,
  style: { fillStyle: '#ffcc00', strokeStyle: '#9900cc', lineWidth: 2 }
}
const emptyRect = {
  tag: 'Rect', uuid: 'rect-empty', name: '无样式矩形', position: [440, 100], width: 80, height: 60,
  style: {}
}
const initial = { children: [rectA, ellipseA, emptyRect] }

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const styleSection = (page: Page) => page.locator('.dx-property-section', { hasText: '形状样式' })
const styleRow = (page: Page, label: string) => styleSection(page).locator('.dx-prop-row', { hasText: label })
const lineWidthInput = (page: Page) => styleSection(page).locator('input[aria-label="形状线宽"]')
const geometryInput = (page: Page, label: string) =>
  page.locator('.dx-appearance .ant-collapse-content-box > div > div', { hasText: label }).locator('input')
const select = (page: Page, name: string, shift = false) =>
  page.getByRole('treeitem').filter({ has: page.getByTitle(name, { exact: true }) }).last()
    .click({ modifiers: shift ? ['Shift'] : [] })

test.beforeEach(async ({ page }) => {
  await station(page)
  await load(page, initial)
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  const layerBtn = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') await layerBtn.click()
})

test('mixed rectangle and ellipse selection shows mixed styles and only updates stroked shapes', async ({ page }) => {
  const original = await download(page)
  await select(page, '矩形甲')
  await select(page, '椭圆甲', true)
  await expect(styleRow(page, '填充')).toContainText('混合')
  await expect(styleRow(page, '描边')).toContainText('混合')
  const width = lineWidthInput(page)
  await expect(width).toHaveValue('')
  await expect(width).toHaveAttribute('placeholder', '混合')

  await select(page, '无样式矩形', true)
  await expect(width).toBeEnabled()
  await width.fill('9')
  await width.press('Enter')
  await width.blur()

  const updated = await download(page)
  expect(updated.children[0].style).toEqual({ ...original.children[0].style, lineWidth: 9 })
  expect(updated.children[1].style).toEqual({ ...original.children[1].style, lineWidth: 9 })
  expect(updated.children[2].style).toEqual(original.children[2].style)

  await button(page, '撤销').click()
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('typing a multi-digit shape line width commits on confirm and undoes in one step', async ({ page }) => {
  const original = await download(page)
  await select(page, '矩形甲')
  const width = lineWidthInput(page)
  await expect(width).toHaveValue('4')

  await width.fill('')
  await width.pressSequentially('12')
  await expect(button(page, '撤销')).toBeDisabled()
  await width.press('Enter')
  await width.blur()

  const updated = await download(page)
  expect(updated.children[0].style.lineWidth).toBe(12)

  await button(page, '撤销').click()
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('unset fill and stroke display empty labels and disable line width', async ({ page }) => {
  await select(page, '无样式矩形')
  await expect(styleRow(page, '填充')).toContainText('无填充')
  await expect(styleRow(page, '描边')).toContainText('无描边')
  await expect(lineWidthInput(page)).toBeDisabled()
  await expect(button(page, '撤销')).toBeDisabled()
})

test('locking aspect ratio clamps 120x80 width 1 to 1.5x1', async ({ page }) => {
  const original = await download(page)
  await select(page, '矩形甲')
  await page.getByRole('checkbox', { name: '保持宽高比' }).check()
  const width = geometryInput(page, '宽度')
  const height = geometryInput(page, '高度')

  await width.fill('1')
  await width.press('Enter')
  await width.blur()

  const updated = await download(page)
  expect(updated.children[0].width).toBeCloseTo(1.5, 6)
  expect(updated.children[0].height).toBeCloseTo(1, 6)
  await expect(width).toHaveValue('1.5')
  await expect(height).toHaveValue('1')

  await button(page, '撤销').click()
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('default draw order paints full stroke width over fill on canvas', async ({ page }) => {
  const strokeWidth = 12
  await load(page, { children: [{ ...rectA, style: { fillStyle: '#ff0000', strokeStyle: '#0000ff', lineWidth: strokeWidth } }] })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')

  const measure = () => page.locator('#dx_container canvas').nth(1).evaluate((node: HTMLCanvasElement) => {
    const { width, height } = node
    const data = node.getContext('2d')!.getImageData(0, 0, width, height).data
    const dpr = width / node.clientWidth
    const redRows: number[] = []
    for (let y = 0; y < height; y++) {
      let red = 0
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        if (data[i + 3] > 200 && data[i] > 200 && data[i + 1] < 50 && data[i + 2] < 50) red++
      }
      if (red > 20) redRows.push(y)
    }
    if (!redRows.length) return { bluePx: 0, dpr }
    const midY = redRows[Math.floor(redRows.length / 2)]
    let blueStart = -1, blueEnd = -1
    for (let x = 0; x < width; x++) {
      const i = (midY * width + x) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3]
      if (a > 100 && b > 200 && r < 50 && g < 50) {
        if (blueStart === -1) blueStart = x
        blueEnd = x
      } else if (a > 100 && r > 200 && g < 50 && b < 50) {
        break
      }
    }
    return { bluePx: blueStart === -1 ? 0 : blueEnd - blueStart + 1, dpr }
  })

  await expect.poll(async () => (await measure()).bluePx).toBeGreaterThan(0)
  const { bluePx, dpr } = await measure()
  const zoomText = await page.getByRole('button', { name: '缩放比例' }).innerText()
  const zoom = parseFloat(zoomText) / 100
  expect(zoom).toBeGreaterThan(0)
  const expectedPx = strokeWidth * zoom * dpr
  expect(bluePx).toBeGreaterThanOrEqual(expectedPx * 0.8)
  expect(bluePx).toBeLessThanOrEqual(expectedPx * 1.2)
})

test('locked batch resize respects each shape’s ratio and preserves an imported sub-unit edge', async ({ page }) => {
  await load(page, { children: [
    { ...rectA, width: 3, height: 9 }, { ...ellipseA, width: 0.5, height: 6 }
  ] })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  const original = await download(page)
  await select(page, '矩形甲')
  await select(page, '椭圆甲', true)
  await page.getByRole('checkbox', { name: '保持宽高比' }).check()
  const height = geometryInput(page, '高度')
  await height.fill('1')
  await height.press('Enter')
  await height.blur()
  const changed = await download(page)
  expect(changed.children[0]).toMatchObject({ width: 1, height: 3 })
  expect(changed.children[1]).toEqual(original.children[1])
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(original)
})
