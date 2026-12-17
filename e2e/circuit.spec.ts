import { test, expect, blank, download, load, capture, type Page } from './fixtures'
import type { Drawing } from '../src/monitor/model'

function terminal(doc: Drawing, i: number, lower = false) {
  const device = doc.children.filter(node => node.tag === 'Img')[i]
  const ports = [...device.userData.ellipseData].sort((a, b) => lower ? b.y - a.y : a.y - b.y)
  return { x: device.position[0] + ports[0].x, y: device.position[1] + ports[0].y }
}

async function pair(page: Page) {
  await blank(page)
  const canvas = page.locator('#dx_container')
  const tile = page.getByRole('button', { name: '放置断路器2', exact: true })
  await tile.dragTo(canvas, { targetPosition: { x: 200, y: 285 } })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('断路器2')
  await tile.click()
  await canvas.click({ position: { x: 420, y: 285 } })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('断路器2')
  const doc = await download(page)
  expect(doc.children[0].userData.ellipseData.length).toBeGreaterThanOrEqual(2)
  expect(doc.children[1].userData.ellipseData).toEqual(doc.children[0].userData.ellipseData)
  return { canvas, doc }
}

for (const name of ['母线', '导线']) {
  test(name + ' cannot be selected or copied before a second vertex is placed', async ({ page }) => {
    await blank(page)
    const canvas = page.locator('#dx_container')
    await page.getByRole('button', { name, exact: true }).click()
    await canvas.click({ position: { x: 300, y: 200 } })
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: '粘贴', exact: true })).toBeDisabled({ timeout: 800 })
    await page.keyboard.press('Control+v')
    await canvas.click({ position: { x: 200, y: 200 } })
    expect((await download(page)).children).toHaveLength(0)
  })
}

test('draw two breakers, busbar and port wires, move a breaker and undo', async ({ page }) => {
  const { canvas, doc } = await pair(page)
  const status = page.locator('.dx-status')
  await page.getByRole('button', { name: '母线', exact: true }).click()
  await canvas.click({ position: { x: 100, y: 130 } })
  await canvas.click({ position: { x: 540, y: 130 } })
  await expect(status).toContainText('3 个图形')
  await page.getByRole('button', { name: '导线', exact: true }).click()
  for (const i of [0, 1]) {
    const top = terminal(doc, i)
    await canvas.click({ position: top })
    await canvas.click({ position: { x: top.x, y: 132 } })
    await expect(status).toContainText((4 + i) + ' 个图形')
  }
  await page.keyboard.press('Escape')
  const connected = await download(page)
  const bus = connected.children.find(node => node.userData.role === 'busbar')!
  const wires = connected.children.filter(node => node.userData.role === 'wire')
  expect(wires).toHaveLength(2)
  for (const [i, wire] of wires.entries()) {
    expect(wire.userData.connections.start.targetId).toBe(doc.children[i].uuid)
    expect(wire.userData.connections.end).toMatchObject({ targetId: bus.uuid, segmentIndex: 0 })
  }
  await canvas.click({ position: { x: 200, y: 285 } })
  await page.keyboard.press('ArrowDown')
  const moved = await download(page)
  const shifted = moved.children.find(node => node.uuid === wires[0].uuid)!
  const port = terminal(moved, 0)
  expect(port.y - terminal(connected, 0).y).toBe(5)
  expect(shifted.position[1] + shifted.points[0][1]).toBeCloseTo(port.y)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect(await download(page)).toEqual(connected)
  await page.getByRole('button', { name: '重做', exact: true }).click()
  expect(await download(page)).toEqual(moved)
  await capture(page, 'wire-layout')
})

test('repeated paste remaps both ends of copied wires, including after a JSON round-trip', async ({ page }) => {
  const { canvas, doc } = await pair(page)
  await page.getByRole('button', { name: '导线', exact: true }).click()
  await canvas.click({ position: terminal(doc, 0, true) })
  await canvas.click({ position: terminal(doc, 1, true) })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  for (const [i, y] of [440, 560].entries()) {
    await page.keyboard.press('Control+v')
    await canvas.click({ position: { x: 320, y } })
    await expect(page.locator('.dx-status')).toContainText((i + 2) * 3 + ' 个图形')
  }
  const tripled = await download(page)
  expect(new Set(tripled.children.map(node => node.uuid)).size).toBe(9)
  const wires = tripled.children.filter(node => node.userData.role === 'wire')
  const linked = new Set(wires.flatMap(line => ['start', 'end'].map(end => line.userData.connections[end].targetId)))
  expect(linked).toEqual(new Set(tripled.children.filter(node => node.tag === 'Img').map(node => node.uuid)))
  await load(page, { ...tripled, project: { ...tripled.project, name: '接线复制验收' } })
  await expect(page.locator('.dx-project-title')).toContainText('接线复制验收')
  expect((await download(page)).children).toEqual(tripled.children)
})

test('all built-in symbols can be placed then reopened with intact SVGs and ports', async ({ page }) => {
  await blank(page)
  const tiles = page.locator('.dx-library-symbol-tile')
  const addedPorts = {
    光伏阵列: 1, 风电机组: 1, 储能变流器: 2, 储能电池簇: 1, 并网逆变器: 2,
    充电桩: 1, 站用变: 2, 消弧线圈: 2, 电缆分支箱: 4
  }
  const count = 24 + Object.keys(addedPorts).length
  await expect(tiles).toHaveCount(count)
  const canvas = page.locator('#dx_container')
  const { width, height } = (await canvas.boundingBox())!
  for (let i = 0; i < count; i++) {
    const x = width * (i % 6 + 0.5) / 6
    const y = height * (Math.floor(i / 6) + 0.5) / Math.ceil(count / 6)
    await tiles.nth(i).click()
    await canvas.click({ position: { x, y } })
    await expect(page.locator('.dx-status')).toContainText((i + 1) + ' 个图形')
  }
  const drawing = await download(page)
  expect(drawing.children).toHaveLength(count)
  expect(new Set(drawing.children.map(node => node.name)).size).toBe(count)
  for (const [name, ports] of Object.entries(addedPorts)) {
    const symbol = drawing.children.find(node => node.name === name)
    expect(symbol?.userData.ellipseData, name).toHaveLength(ports)
  }
  expect(drawing.children.map(node => node.name)).toContain('三卷变')
  for (const name of ['电流互感器','电压互感器','发电机','电动机','负荷','出线箭头','电缆终端','光伏电源']) {
    const symbol = drawing.children.find(node => node.name === name)!
    expect(symbol.userData.ellipseData).toHaveLength(['电流互感器','电缆终端'].includes(name) ? 2 : 1)
  }
  expect(drawing.children.every(node => node.src.startsWith('data:image/svg+xml'))).toBe(true)
  await load(page, { ...drawing, project: { ...drawing.project, name: '图元库验收' } })
  await expect(page.locator('.dx-project-title')).toContainText('图元库验收')
  await capture(page, 'symbols')
  expect((await download(page)).children).toEqual(drawing.children)
})

async function feeder(page: Page) {
  await blank(page)
  const canvas = page.locator('#dx_container')
  await page.getByRole('button', { name: '母线', exact: true }).click()
  await canvas.click({ position: { x: 100, y: 150 } })
  await canvas.click({ position: { x: 500, y: 150 } })
  await page.getByRole('button', { name: '导线', exact: true }).click()
  await canvas.click({ position: { x: 400, y: 400 } })
  await canvas.click({ position: { x: 400, y: 150 } })
  await page.keyboard.press('Escape')
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  return { canvas, area: (await canvas.boundingBox())!, before: await download(page) }
}

test('splitting and rejoining a bus keeps a feeder in place and one step undoes both ends', async ({ page }) => {
  const { canvas, before } = await feeder(page)
  await canvas.click({ position: { x: 200, y: 150 } })
  const insert = page.getByTitle('在后面插入折点')
  await insert.click()
  const segmented = await download(page)
  expect(segmented.children[0].points).toHaveLength(3)
  expect(segmented.children[1].points).toEqual(before.children[1].points)
  expect(segmented.children[1].userData.connections.end).toMatchObject({ segmentIndex: 1, ratio: 0.5 })
  await page.getByTitle('删除折点').click()
  expect(await download(page)).toEqual(before)
  await page.keyboard.press('Control+z')
  expect(await download(page)).toEqual(segmented)
  await page.keyboard.press('Control+z')
  expect(await download(page)).toEqual(before)
})

test('cancelled vertex drags restore the port reference, and a click cannot leak into another tool', async ({ page }) => {
  const { canvas, area, before } = await feeder(page)
  await canvas.click({ position: { x: 400, y: 305 } })
  await page.mouse.move(area.x + 400, area.y + 150)
  await page.mouse.down()
  await page.mouse.move(area.x + 270, area.y + 205, { steps: 3 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await download(page)).toEqual(before)
  await canvas.click({ position: { x: 400, y: 150 } })
  await page.getByRole('button', { name: '矩形', exact: true }).click()
  await page.mouse.move(area.x + 270, area.y + 240)
  await page.mouse.down()
  await page.mouse.move(area.x + 350, area.y + 300, { steps: 3 })
  await page.mouse.up()
  const result = await download(page)
  expect(result.children).toHaveLength(3)
  expect(result.children.slice(0, 2)).toEqual(before.children)
  await page.keyboard.press('Control+z')
  expect(await download(page)).toEqual(before)
})

test('serialized wire geometry omits live pointer caches and uses distinct bus and feeder weights', async ({ page }) => {
  const { before } = await feeder(page)
  const [bus, wire] = before.children
  expect(bus.style.lineWidth).toBeGreaterThan(wire.style.lineWidth)
  for (const item of [bus, wire]) {
    expect(item.userData).not.toHaveProperty('_points')
    expect(item.userData).not.toHaveProperty('_movePoints')
  }
})
