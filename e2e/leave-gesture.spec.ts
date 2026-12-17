import { blank, download, expect, load, openEditor, test, type Page, restoreAtStartup } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const draft = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('dx-editor-draft-v1') ?? 'null')?.document)

// Dismiss the native prompt while the mouse is still held. A normal click to
// leave the page would release the pointer, committing the gesture first.
async function stayOnPage(page: Page) {
  const dialog = page.waitForEvent('dialog', { timeout: 3500 })
  const reload = page.evaluate(() => window.location.reload())
  const question = await dialog
  expect(question.type()).toBe('beforeunload')
  await question.dismiss()
  await reload
}

async function startDrag(page: Page, gesture: 'drag' | 'resize', dirty: boolean) {
  await openEditor(page)
  await load(page, { children: [{
    tag: 'Rect', name: '测试间隔', uuid: 'rect', width: 120, height: 64,
    position: [20, 40], style: { fillStyle: '#0D7788' }
  }] })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const canvas = page.locator('#dx_container')
  const box = (await canvas.boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  // Wait for the file-loading overlay to stop intercepting the initial selection.
  await canvas.click()
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  if (dirty) {
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.dx-draft-status')).toHaveText('草稿已暂存')
  }
  const previous = await draft(page)
  const zoom = parseFloat(await button(page, '缩放比例').innerText()) / 100
  if (gesture === 'resize') {
    const delta = (previous?.children[0].position[0] ?? 20) - 20
    await page.mouse.move(x + (60 + delta) * zoom, y + 32 * zoom)
    await expect(canvas).toHaveCSS('cursor', 'nwse-resize')
  }
  await page.mouse.down()
  await page.mouse.move(x + 188, y + 109, { steps: 8 })
  return previous
}

for (const gesture of ['drag', 'resize'] as const) {
  test('cancelling a reload during ' + gesture + ' keeps the last committed edit and draft', async ({ page }) => {
    const previous = await startDrag(page, gesture, true)
    expect(previous.children[0].position[0]).toBeGreaterThan(20)
    const downloads: string[] = []
    page.on('download', file => downloads.push(file.suggestedFilename()))
    await page.keyboard.press('Control+s')
    await page.keyboard.press('Control+z')
    expect(await draft(page)).toEqual(previous)
    await stayOnPage(page)
    await page.mouse.up()
    expect(downloads).toEqual([])
    expect(await draft(page)).toEqual(previous)
    expect(await download(page)).toEqual(previous)
    await button(page, '撤销').click()
    expect((await download(page)).children[0]).toMatchObject({ width: 120, height: 64, position: [20, 40] })
  })
}

test('a clean file stays clean if a gesture is interrupted before release', async ({ page }) => {
  await startDrag(page, 'drag', false)
  // Use a cancellable event to inspect the page even when no prompt is needed.
  const allowed = await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  await page.mouse.up()
  expect(allowed).toBe(true)
  expect(await draft(page)).toBeUndefined()
  await expect(button(page, '撤销')).toBeDisabled()
  expect((await download(page)).children[0].position).toEqual([20, 40])
})

test('leaving confirms visible text exactly once and does not turn empty placeholders into drafts', async ({ page }) => {
  await blank(page)
  const input = page.getByRole('textbox', { name: '编辑图形文字' })
  const type = async (text: string) => {
    await button(page, '文本').click()
    await page.locator('#dx_container').click({ position: { x: 240, y: 180 } })
    await input.fill(text)
  }
  await type('临时送出线')
  await stayOnPage(page)
  await expect(input).toHaveCount(0, { timeout: 1200 })
  const snapshot = await draft(page)
  expect(snapshot.children[0].text).toBe('临时送出线')
  expect(snapshot.children[0].visible).not.toBe(false)
  await button(page, '撤销').click()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  expect(await draft(page)).toBeUndefined()
  await type('   ')
  expect(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true)
  await expect(input).toHaveCount(0)
  expect(await draft(page)).toBeUndefined()
  await expect(button(page, '撤销')).toBeDisabled()
})

test('accepting a reload during a wire edit recovers its committed bus connection', async ({ page }) => {
  await openEditor(page)
  const start = { targetId: 'bus', segmentIndex: 0, ratio: 0.5 }
  await load(page, { children: [
    { tag: 'Line', uuid: 'bus', name: '母线', points: [[-100, 0], [100, 0]],
      style: { strokeStyle: '#1166DD' }, userData: { role: 'busbar' } },
    { tag: 'Line', uuid: 'line', name: '出线', points: [[0, 0], [20, -80], [80, 80]],
      style: { strokeStyle: '#008879' }, userData: { role: 'wire', connections: { start } } }
  ] })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  const name = page.getByRole('textbox', { name: '工程名称' })
  await name.fill('接线刷新测试')
  await name.press('Enter')
  await expect(page.locator('.dx-draft-status')).toHaveText('草稿已暂存')
  const previous = await draft(page)
  expect(previous.children[1].userData.connections).toEqual({ start })
  await page.getByRole('tab', { name: '图层', exact: true }).click()
  await page.getByRole('tree').getByTitle('出线', { exact: true }).click()
  await expect(page.getByLabel('折点 1 X', { exact: true })).toHaveValue('0')
  const box = (await page.locator('#dx_container').boundingBox())!
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 80, y + 48, { steps: 5 })
  const dialogs: string[] = []
  page.on('dialog', async dialog => { dialogs.push(dialog.type()); await dialog.accept() })
  await page.reload()
  await page.mouse.up()
  await restoreAtStartup(page)
  await expect(page.locator('.dx-project-title')).toContainText('接线刷新测试')
  expect(dialogs).toEqual(['beforeunload'])
  expect(await draft(page)).toEqual(previous)
  expect(await download(page)).toEqual(previous)
})
