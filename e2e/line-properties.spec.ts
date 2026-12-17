import { test, expect, station, load, download, type Page } from './fixtures'

const x = 23.456789
const endpoint = (targetId: string) => ({ targetId, segmentIndex: 0, ratio: x / 180 })
const bus = (uuid: string, y: number) => ({
  tag: 'Line', uuid, name: '母线' + uuid, points: [[0, y], [180, y]], userData: { role: 'busbar' },
  style: { lineWidth: 7, lineDash: [0, 0], strokeStyle: '#123456' }
})
const panel = (page: Page) => page.locator('.dx-appearance')
const fields = (page: Page) => panel(page).locator('.panel_input_number input')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const select = (page: Page, name: string, shift = false) =>
  page.getByRole('treeitem').filter({ hasText: name }).last().click({ modifiers: shift ? ['Shift'] : [] })

test.beforeEach(async ({ page }) => {
  await station(page)
  await load(page, { children: [
    bus('A', 0), bus('B', 48),
    { tag: 'Line', uuid: 'w1', name: '支线甲', points: [[x, 0], [x, 48]],
      userData: { role: 'wire', connections: { start: endpoint('A'), end: endpoint('B') } },
      style: { lineDash: [], lineWidth: 1.5, strokeStyle: '#ff0000' } },
    { tag: 'Line', uuid: 'w2', name: '支线乙', points: [[92, 0], [92, 48]], userData: { role: 'wire' },
      style: { lineDash: [8, 3], lineDashOffset: 4, lineWidth: 4, strokeStyle: '#008800' } }
  ] })
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  await page.getByRole('tab', { name: '图层', exact: true }).click()
  await select(page, '支线甲')
  await expect(panel(page)).toContainText('1●')
})

test('checking precise and zero coordinates with Tab and Enter keeps both connections and history', async ({ page }) => {
  const original = await download(page)
  const values = fields(page)
  await values.nth(1).focus()
  await values.nth(1).press('Tab')
  await values.nth(2).press('Enter')
  await expect(button(page, '撤销')).toBeDisabled()
  await expect(values.nth(2)).toHaveValue('0')
  await values.nth(1).fill(String(x))
  await values.nth(1).press('Enter')
  await values.nth(1).blur()
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('typing a negative fractional coordinate detaches only the edited end, once', async ({ page }) => {
  const original = await download(page)
  const input = fields(page).nth(1)
  await input.fill('')
  await input.pressSequentially('-12.345678')
  await expect(button(page, '撤销')).toBeDisabled()
  await input.press('Enter')
  await input.blur()
  const after = await download(page)
  expect(after.children[2].points).toEqual([[-12.345678, 0], [x, 48]])
  expect(after.children[2].userData.connections).toEqual({ end: endpoint('B') })
  await button(page, '撤销').click()
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
  await button(page, '重做').click()
  expect(await download(page)).toEqual(after)
})

test('discarding or clearing a draft and typing an invalid width cannot alter a line', async ({ page }) => {
  const original = await download(page)
  const width = fields(page).first()
  await width.fill('9')
  await width.press('Escape')
  await width.blur()
  await expect(width).toHaveValue('1.5')
  for (const text of ['', '-2', '0', '0.2', '3foo', '1e600', '1000000001']) {
    await width.fill(text)
    await width.blur()
    await expect(width).toHaveValue('1.5')
  }
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('solid and dashed line styles follow selection, then undo a single batch pattern change', async ({ page }) => {
  const original = await download(page)
  const style = panel(page).locator('.ant-select-selection-item, .ant-select-selection-placeholder')
  const width = fields(page).first()
  await expect(style).toHaveText('实线')
  await select(page, '母线A')
  await expect(panel(page)).toContainText('母线')
  await expect(style).toHaveText('实线')
  await expect(width).toHaveValue('7')
  await select(page, '支线乙')
  await expect(panel(page)).toContainText('#008800')
  await expect(width).toHaveValue('4')
  await expect(style).toHaveText('虚线')
  await select(page, '支线甲', true)
  await expect(style).toHaveText('混合')
  await expect(width).toHaveValue('')
  await width.focus()
  await width.press('Tab')
  await expect(button(page, '撤销')).toBeDisabled()
  await panel(page).locator('.ant-select').click()
  await page.locator('.ant-select-item-option').getByText('实线', { exact: true }).click()
  await expect(style).toHaveText('实线')
  const after = await download(page)
  expect(after.children[3].style.lineDash).toBeUndefined()
  expect(after.children[3].style.lineDashOffset).toBe(0)
  expect(after.children[2].userData.connections).toEqual(original.children[2].userData.connections)
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(original)
})

test('editing a mixed width preserves custom dashes, then keyboard stepping produces one further edit', async ({ page }) => {
  const original = await download(page)
  await select(page, '支线乙', true)
  const width = fields(page).first()
  await width.fill('2.375')
  await width.press('Enter')
  await width.blur()
  const patched = await download(page)
  expect(patched.children.slice(2).map(line => line.style.lineWidth)).toEqual([2.375, 2.375])
  expect(patched.children[3].style).toEqual({ ...original.children[3].style, lineWidth: 2.375 })
  await width.press('ArrowUp')
  await width.blur()
  const stepped = await download(page)
  expect(stepped.children.slice(2).map(line => line.style.lineWidth)).toEqual([3.375, 3.375])
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(patched)
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(original)
  await load(page, stepped)
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(stepped)
})
