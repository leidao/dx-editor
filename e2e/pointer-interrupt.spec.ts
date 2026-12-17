import { test, expect, blank, station, load, download, type Page } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function expectClean(page: Page) {
  // Check before downloading, since saving clears the dirty flag and the draft.
  await expect.soft(button(page, '撤销')).toBeDisabled({ timeout: 1000 })
  await expect.soft(page.getByLabel('未保存', { exact: true })).toHaveCount(0, { timeout: 1000 })
  await expect.soft(page.locator('.dx-draft-status')).toHaveCount(0, { timeout: 1000 })
  expect.soft(await page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))).toBeNull()
}

for (const selected of [false, true]) {
  test(`Escape during a marquee restores ${selected ? 'the original shape' : 'an empty selection'} before Delete`, async ({ page }) => {
    await station(page)
    await load(page, { children: ['left', 'right'].map((uuid, i) => ({
      tag: 'Rect', uuid, name: uuid, position: [100 + 110 * i, 100], width: 60, height: 30, style: { fillStyle: '#316897' }
    })) })
    const status = page.locator('.dx-status')
    await expect(status).toContainText('2 个图形')
    const before = await download(page)
    const canvas = page.locator('#dx_container')
    const { x, y, width, height } = (await canvas.boundingBox())!
    if (selected) await canvas.click({ position: { x: width / 2 + 110, y: height / 2 } })
    const selection = selected ? '已选择 1 个' : '未选择图形'
    await expect(status).toContainText(selection)

    await page.mouse.move(x + 60, y + 60)
    await page.mouse.down()
    await page.mouse.move(x + width - 60, y + height - 60, { steps: 5 })
    await expect(status).toContainText('已选择 2 个')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.soft(status).toContainText(selection, { timeout: 1000 })
    if (selected) {
      await expectClean(page)
      await page.keyboard.press('Delete')
      expect((await download(page)).children).toEqual([before.children[0]])
    } else {
      await page.keyboard.press('Delete')
      await expectClean(page)
      expect(await download(page)).toEqual(before)
    }
  })
}

test('blur between busbar clicks prevents the next click from completing the old segment', async ({ page }) => {
  await blank(page)
  const before = await download(page)
  const canvas = page.locator('#dx_container')
  await button(page, '母线').click()
  await canvas.click({ position: { x: 110, y: 120 } })
  await canvas.hover({ position: { x: 320, y: 120 } })
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await canvas.click({ position: { x: 440, y: 300 } })
  // Discard a fresh first point if the tool is still active.
  await page.keyboard.press('Escape')
  await expectClean(page)
  expect(await download(page)).toEqual(before)
})

test('pointercancel between wire clicks prevents Enter from committing old vertices', async ({ page }) => {
  await blank(page)
  const before = await download(page)
  const canvas = page.locator('#dx_container')
  await button(page, '导线').click()
  await canvas.click({ position: { x: 150, y: 140 } })
  await canvas.click({ position: { x: 150, y: 260 } })
  await canvas.click({ position: { x: 360, y: 260 } })
  await canvas.hover({ position: { x: 420, y: 310 } })
  await page.evaluate(() => window.dispatchEvent(new Event('pointercancel')))
  await page.keyboard.press('Enter')
  await expectClean(page)
  expect(await download(page)).toEqual(before)
})
