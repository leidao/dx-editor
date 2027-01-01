import { capture, download, expect, load, openLayerPanel, station, test, type Page } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const layer = (page: Page, name: string) => page.getByRole('tree').getByTitle(name, { exact: true })
const coordinate = (page: Page, number: number, axis = 'X') => page.getByLabel(`折点 ${number} ${axis}`, { exact: true })
const coordinates = (page: Page) => page.locator('.dx-appearance .panel_input_number input[aria-label^="折点 "]')
const pager = (page: Page) => page.getByRole('navigation', { name: '折点分页' })
const connections = { start: { targetId: 'A', portIndex: 0 }, end: { targetId: 'B', portIndex: 0 } }
const device = (uuid: string, x: number, y: number) => ({
  tag: 'Img', uuid, name: '设备' + uuid, position: [x, y], size: [10, 10],
  src: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'),
  userData: { ellipseData: [{ x: 0, y: 0 }] }
})
const points = Array.from({ length: 1000 }, (_, i) => [i / 2, (i % 10) * 5])

async function openLines(page: Page, width: number) {
  await page.setViewportSize({ width, height: width === 390 ? 780 : 768 })
  await station(page)
  await load(page, { children: [
    device('A', 100, 100), device('B', 599.5, 145),
    { tag: 'Line', uuid: 'w', name: '长导线', points, position: [100, 100], userData: { role: 'wire', connections } },
    { tag: 'Line', uuid: 'b', name: '短母线', points: points.slice(0, 12), userData: { role: 'busbar' } }
  ] })
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  await openLayerPanel(page)
}

test('a thousand vertices mount twelve coordinate pairs and retain the last page through zoom, save and edit', async ({ page }) => {
  await openLines(page, 1366)
  const before = await download(page)
  await layer(page, '长导线').click()
  await expect(coordinate(page, 1)).toHaveValue('100')
  expect(await coordinates(page).count()).toBe(24)
  await expect(page.getByRole('table', { name: '折点坐标' }).getByRole('columnheader')).toHaveText(['序号', 'X', 'Y', '操作'])
  await expect(pager(page)).toContainText('1 / 84')
  await expect(page.locator('.dx-appearance')).toContainText('1●')
  await expect(button(page, '首页')).toBeDisabled()
  await button(page, '末页').click()
  await expect(pager(page)).toContainText('84 / 84')
  await expect(coordinates(page)).toHaveCount(8)
  await expect(coordinate(page, 997)).toHaveValue('598')
  await expect(coordinate(page, 1000)).toHaveValue('599.5')
  await expect(coordinate(page, 1000, 'Y')).toHaveValue('145')
  await expect(page.locator('.dx-appearance')).toContainText('1000●')
  await expect(button(page, '下一页')).toBeDisabled()
  await capture(page, 'line-vertices-end-1366')
  const zoom = button(page, '缩放比例')
  const initial = await zoom.innerText()
  await page.locator('#dx_container').hover()
  await page.mouse.wheel(0, 120)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 120)
  await page.keyboard.up('Control')
  await expect(zoom).not.toHaveText(initial)
  await expect(coordinate(page, 1000)).toHaveValue('599.5')
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(before)

  const end = coordinate(page, 1000, 'Y')
  await end.fill('-2.75')
  await end.press('Enter')
  await expect(end).toHaveValue('-2.75')
  const edited = (await download(page)).children[2]
  expect(edited.points).toEqual([...points.slice(0, -1), [499.5, -102.75]])
  expect(edited.userData.connections).toEqual({ start: connections.start })
  await expect(end).toHaveValue('-2.75')
  await expect(page.locator('.dx-appearance')).not.toContainText('1000●')
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(before)
})

test('inserting after vertex 996 reveals the new midpoint and deleting it preserves both ports', async ({ page }) => {
  await openLines(page, 390)
  await layer(page, '长导线').click()
  await button(page, '属性面板').click()
  await expect(button(page, '末页')).toBeInViewport()
  await button(page, '末页').click()
  await button(page, '上一页').click()
  await expect(coordinate(page, 996)).toHaveValue('597.5')
  await capture(page, 'line-vertices-390')
  await page.getByTitle('在后面插入折点').last().click()
  await expect(coordinate(page, 997)).toBeInViewport()
  await expect(coordinate(page, 997)).toHaveValue('597.75')
  await expect(coordinate(page, 997, 'Y')).toHaveValue('127.5')
  await expect(coordinate(page, 1001)).toHaveValue('599.5')
  const inserted = (await download(page)).children[2]
  expect(inserted.points).toEqual([...points.slice(0, 996), [497.75, 27.5], ...points.slice(996)])
  expect(inserted.userData.connections).toEqual(connections)
  await page.getByTitle('删除折点').first().click()
  await expect(coordinate(page, 997)).toHaveValue('598')
  await expect(coordinates(page)).toHaveCount(8)
  const restored = (await download(page)).children[2]
  expect(restored.points).toEqual(points)
  expect(restored.userData.connections).toEqual(connections)
  await button(page, '首页').click()
  await expect(coordinate(page, 1)).toHaveValue('100')
  await button(page, '下一页').click()
  await expect(coordinate(page, 13)).toHaveValue('106')
  await expect(page.locator('.dx-inspector-scroll').evaluate(el => el.scrollWidth - el.clientWidth)).resolves.toBe(0)
})

test('switching lines starts on page one and short lines hide navigation at the twelve-point boundary', async ({ page }) => {
  await openLines(page, 1366)
  await expect(pager(page)).toHaveCount(0)
  await layer(page, '长导线').click()
  await button(page, '末页').click()
  await layer(page, '短母线').click()
  await expect(coordinate(page, 12)).toHaveValue('5.5')
  await expect(pager(page)).toHaveCount(0)
  await page.getByTitle('在后面插入折点').last().click()
  await expect(coordinate(page, 12)).toHaveValue('5.25')
  await page.getByTitle('在后面插入折点').last().click()
  await expect(coordinate(page, 13)).toHaveValue('5.375')
  await page.getByTitle('删除折点').click()
  await expect(coordinate(page, 13)).toHaveValue('5.5')
  await expect(coordinates(page)).toHaveCount(2)
  await expect(page.getByTitle('删除折点')).toHaveCount(0)
  await button(page, '上一页').click()
  await page.getByTitle('删除折点').last().click()
  await expect(pager(page)).toHaveCount(0)
  await expect(coordinate(page, 12)).toHaveValue('5.5')
  await layer(page, '长导线').click()
  await expect(coordinate(page, 1)).toHaveValue('100')
  await expect(button(page, '上一页')).toBeDisabled()
})

test('the off-page endpoint is drawn, draggable and can snap to a port while the inspector stays on page one', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await station(page)
  // Symmetric bounds put vertex 1000 at the center of the fitted canvas.
  const route = [...Array.from({ length: 998 }, (_, i) => [i / 5 - 100, -80]), [100, 80], [0, 0]]
  await load(page, { children: [
    device('A', 0, 40),
    { tag: 'Line', uuid: 'w', name: '长导线', points: route, userData: { role: 'wire' } }
  ] })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  const original = await download(page)
  await openLayerPanel(page)
  await layer(page, '长导线').click()
  await expect(coordinate(page, 1000)).toHaveCount(0)
  const stage = page.locator('#dx_container')
  const originPagePt = await stage.evaluate((el: HTMLElement) => {
    const ed = (el as HTMLElement & { __dxEditor?: { tree: { getPageByWorld: (x: number, y: number) => { x: number; y: number } } } }).__dxEditor!
    const pt = ed.tree.getPageByWorld(0, 0)
    return { x: pt.x, y: pt.y, dpr: window.devicePixelRatio || 1 }
  })
  await expect.poll(() => stage.locator('canvas').last().evaluate((canvas: HTMLCanvasElement, pt) =>
    canvas.getContext('2d')!.getImageData(Math.round(pt.x * pt.dpr), Math.round(pt.y * pt.dpr), 1, 1).data[3],
    originPagePt
  )).toBeGreaterThan(128)
  const area = (await stage.boundingBox())!
  const x = area.x + originPagePt.x
  const y = area.y + originPagePt.y
  const zoom = parseFloat(await button(page, '缩放比例').innerText()) / 100
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 2, y + 40 * zoom, { steps: 4 })
  await page.mouse.up()
  await expect(coordinate(page, 1)).toHaveValue('-100')
  await button(page, '末页').click()
  await expect(coordinate(page, 1000, 'Y')).toHaveValue('40')
  const wire = (await download(page)).children[1]
  expect(wire.points).toEqual([...route.slice(0, -1), [0, 40]])
  expect(wire.userData.connections).toEqual({ end: { targetId: 'A', portIndex: 0 } })
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(original)
})
