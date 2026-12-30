import { test, expect, station, load, download, type Page } from './fixtures'

const text = (id: string, x: number, y: number, large = false) => ({
  tag: 'Text', uuid: id, name: id, text: '高压母线', position: [x, y],
  style: { textAlign: 'center', textBaseline: 'middle', fontFamily: 'arial',
    fontWeight: large ? 700 : 400, fontSize: large ? 20 : 16, fontStyle: 'normal', fillStyle: '#183452' }
})
const label = (id: string, x: number, y: number, large = false) => ({
  tag: 'Box', uuid: id, name: id, position: [x, y], padding: [20, 16], cornerRadius: 4,
  style: { fillStyle: '#c3e8fe' }, hitChildren: false, children: [text(id + '-inner', 0, 0, large)]
})
const initial = { children: [text('文本甲', 100, 100), text('文本乙', 340, 100, true),
  label('标签甲', 100, 240), label('标签乙', 340, 240, true)] }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const panel = (page: Page) => page.locator('.dx-appearance')
const select = (page: Page, name: string, shift = false) =>
  page.getByRole('treeitem').filter({ has: page.getByTitle(name, { exact: true }) }).last()
    .click({ modifiers: shift ? ['Shift'] : [] })
const fontSize = (page: Page) => panel(page).locator('.ant-input-number-group-wrapper input').first()

test.beforeEach(async ({ page }) => {
  await station(page)
  await load(page, initial)
  await expect(page.locator('.dx-status')).toContainText('6 个图形')
  const layerBtn = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') await layerBtn.click()
})

for (const kind of ['文本', '标签']) {
  test(kind + ' rejects out-of-format font sizes without dirtying a recoverable project', async ({ page }) => {
    await select(page, kind + '甲')
    const input = fontSize(page)
    await expect(input).toHaveValue('16')
    const original = await download(page)
    await input.fill('1000000001')
    await input.press('Enter')
    await expect(button(page, '撤销')).toBeDisabled()
    await expect(input).toHaveValue('16')
    expect(await page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))).toBeNull()
    await input.fill('1e10')
    expect(await download(page)).toEqual(original)
    await expect(button(page, '撤销')).toBeDisabled()
  })

  test(kind + ' font choices read the actual design immediately and support reverting and batch editing', async ({ page }) => {
    await select(page, kind + '甲')
    const weights = panel(page).locator('.ant-select').nth(1)
    const choose = async (name: string) => {
      await weights.click()
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option').getByText(name, { exact: true }).click()
      await expect(weights.locator('.ant-select-selection-item')).toHaveText(name)
    }
    const original = await download(page)
    await choose('700')
    await choose('400')
    expect(await download(page)).toEqual(original)
    await select(page, kind + '乙', true)
    await expect(weights.locator('.ant-select-selection-placeholder')).toHaveText('混合')
    await choose('800')
    const updated = await download(page)
    const expected = structuredClone(original)
    for (const node of expected.children.filter(node => node.name.startsWith(kind))) {
      const target = node.tag === 'Box' ? node.children[0] : node
      target.style.fontWeight = 800
    }
    expect(updated).toEqual(expected)
    await button(page, '撤销').click()
    expect(await download(page)).toEqual(original)
    await button(page, '重做').click()
    expect(await download(page)).toEqual(updated)
  })
}

// Sample actual artwork in the left column. The selection overlay lives on a separate canvas.
async function ink(page: Page, label: boolean) {
  return page.locator('#dx_container canvas').nth(1).evaluate((node: HTMLCanvasElement, bottom) => {
    const { width, height } = node
    const pixels = node.getContext('2d')!.getImageData(0, 0, width, height).data
    const ratio = node.width / node.clientWidth
    let left = width, right = -1, yAtLeft = -1, backgroundLeft = width, backgroundRight = -1
    const mid = Math.floor(height / 2)
    for (let y = bottom ? mid : 0; y < (bottom ? height : mid); y++) {
      for (let x = 0; x < width / 2; x++) {
        const i = (y * width + x) * 4
        if (pixels[i + 3] < 250) continue
        if (pixels[i] === 24 && pixels[i + 1] === 52 && pixels[i + 2] === 82) {
          if (x < left) { left = x; yAtLeft = y }
          right = Math.max(right, x)
        }
        if (pixels[i] === 195 && pixels[i + 1] === 232 && pixels[i + 2] === 254) {
          backgroundLeft = Math.min(backgroundLeft, x)
          backgroundRight = Math.max(backgroundRight, x)
        }
      }
    }
    return { left, right, width: right - left, backgroundLeft, backgroundRight,
      target: { x: left / ratio, y: yAtLeft / ratio } }
  }, label)
}

for (const kind of ['文本', '标签']) {
  test(kind + ' bounds and hit targets follow a font size preset before undo or reopening', async ({ page }) => {
    const isBox = kind === '标签'
    const target = kind + '甲'
    const stage = page.locator('#dx_container')
    await select(page, target)
    const before = await ink(page, isBox)
    expect(before.width).toBeGreaterThan(5)
    await panel(page).locator('.ant-dropdown-trigger').click()
    await page.locator('.ant-dropdown-menu-item:visible').getByText('36', { exact: true }).click()
    await expect.poll(async () => (await ink(page, isBox)).width).toBeGreaterThan(before.width * 1.8)
    const after = await ink(page, isBox)
    if (isBox) {
      expect(after.backgroundLeft).toBeLessThan(after.left)
      expect(after.backgroundRight).toBeGreaterThan(after.right)
    }
    await stage.click({ position: { x: 55, y: 54 } })
    await expect(page.locator('.dx-status')).toContainText('未选择图形')
    await stage.click({ position: after.target })
    await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue(target)
    await expect(fontSize(page)).toHaveValue('36')
    const saved = await download(page)
    await button(page, '撤销').click()
    await expect.poll(async () => (await ink(page, isBox)).width).toBe(before.width)
    await button(page, '重做').click()
    await expect.poll(async () => (await ink(page, isBox)).width).toBe(after.width)
    await load(page, saved)
    await expect(button(page, '撤销')).toBeDisabled()
    expect(await download(page)).toEqual(saved)
    await expect.poll(async () => Math.abs((await ink(page, isBox)).width - after.width)).toBeLessThan(4)
  })
}
