import { test, expect, blank, download, load, openEngineeringMenu, capture, type Page } from './fixtures'

async function loadLabels(page: Page) {
  await blank(page)
  const text = {
    tag: 'Text', text: '主变标签', uuid: 't', name: '主变',
    style: { fontSize: 20, textAlign: 'center', textBaseline: 'middle', fillStyle: '#183452' }
  }
  await load(page, { children: [
    { ...text, position: [100, 120] },
    { tag: 'Box', name: '温度', uuid: 'box', position: [300, 120], padding: [20, 16], cornerRadius: 4,
      style: { fillStyle: '#c3e8fe' }, hitChildren: false, children: [{ ...text, text: '温度', uuid: 'label' }] }
  ] })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await expect(page.getByRole('button', { name: '缩放比例' })).toContainText('200%')
}

test('existing text and box labels cancel with Escape and commit once on click away', async ({ page }) => {
  await loadLabels(page)
  const canvas = page.locator('#dx_container')
  const editable = canvas.locator('[contenteditable]')
  const area = (await canvas.boundingBox())!
  for (const [i, expected] of ['主变标签', '温度'].entries()) {
    const position = { x: area.width / 2 + (i ? 220 : -180), y: area.height / 2 }
    await canvas.dblclick({ position })
    await expect(editable).toBeVisible()
    await expect(editable).toContainText(expected)
    await editable.fill('取消修改')
    await page.keyboard.press('Escape')
    await expect(editable).toHaveCount(0)
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
    const data = await download(page)
    expect(i ? data.children[i].children[0].text : data.children[i].text).toBe(expected)
    await canvas.dblclick({ position })
    await expect(editable).toBeVisible()
    await editable.fill('已修改')
    await canvas.click({ position: { x: 60, y: 60 } })
    await expect(editable).toHaveCount(0)
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
    const changed = await download(page)
    expect(i ? changed.children[i].children[0].text : changed.children[i].text).toBe('已修改')
    await page.getByRole('button', { name: '撤销', exact: true }).click()
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  }
})

for (const action of ['剪切', '复制']) {
  test(`inline command ${action} restores text visibility before copying and reopening`, async ({ page }) => {
    await loadLabels(page)
    const canvas = page.locator('#dx_container')
    const box = (await canvas.boundingBox())!
    const label = action === '复制'
    await canvas.dblclick({ position: { x: box.width / 2 + (label ? 220 : -180), y: box.height / 2 } })
    const input = canvas.locator('[contenteditable]')
    await input.fill('馈线 101')
    await openEngineeringMenu(page, '编辑')
    await page.locator('.ant-popover:visible').getByRole('button', { name: action, exact: true }).click()
    await page.locator('.dx-tool-buttons').getByRole('button', { name: '粘贴', exact: true }).click()
    await canvas.click({ position: { x: 380, y: 250 } })
    await expect(input).toHaveCount(0)
    const pasted = await download(page)
    const copy = pasted.children.find(item => !['t', 'box'].includes(item.uuid))!
    expect(pasted.children).toHaveLength(label ? 3 : 2)
    expect(copy.tag).toBe(label ? 'Box' : 'Text')
    const text = label ? copy.children[0] : copy
    expect(text.text).toBe('馈线 101')
    expect(text.visible).not.toBe(false)
    await load(page, { ...pasted, project: { ...pasted.project, name: '剪贴板往返' } })
    await expect(page.locator('.dx-project-title')).toContainText('剪贴板往返')
    await page.keyboard.press('Control+a')
    await expect(page.locator('.dx-status')).toContainText('已选择 ' + pasted.children.length + ' 个')
    expect((await download(page)).children).toEqual(pasted.children)
  })
}

test('inline command rotation finishes new text before recording its own history and draft', async ({ page }) => {
  await blank(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('文本').click()
  await page.locator('#dx_container').click({ position: { x: 180, y: 160 } })
  const input = page.getByRole('textbox', { name: '编辑图形文字' })
  await input.fill('进线 A')
  await openEngineeringMenu(page, '格式')
  await button('顺时针旋转90度').click()
  await expect(input).toHaveCount(0, { timeout: 1000 })
  const draft = () => page.evaluate(() => {
    const raw = localStorage.getItem('dx-editor-draft-v1')
    return raw ? JSON.parse(raw).document.children : []
  })
  await expect.poll(draft).toMatchObject([{ text: '进线 A', rotate: Math.PI / 2 }])
  const rotated = await download(page)
  expect(rotated.children[0].visible).not.toBe(false)
  await button('撤销').click()
  const initial = await download(page)
  expect(initial.children).toMatchObject([{ text: '进线 A', uuid: rotated.children[0].uuid, rotate: 0 }])
  await button('撤销').click()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await expect(button('撤销')).toBeDisabled()
  expect((await download(page)).children).toHaveLength(0)
  await button('重做').click()
  await button('重做').click()
  expect(await download(page)).toEqual(rotated)
})

test('undo during in-place editing releases the editor and keyboard commands', async ({ page }) => {
  await loadLabels(page)
  const name = page.getByRole('textbox', { name: '工程名称' })
  await name.fill('临时名称')
  await name.press('Enter')
  const canvas = page.locator('#dx_container')
  const area = (await canvas.boundingBox())!
  await canvas.dblclick({ position: { x: area.width / 2 - 180, y: area.height / 2 } })
  const editable = canvas.locator('[contenteditable]')
  await expect(editable).toBeVisible()
  await editable.fill('临时输入')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(editable).toHaveCount(0)
  await expect(page.locator('.dx-project-title')).toContainText('未命名工程')
  await page.keyboard.press('Control+a')
  await expect(page.locator('.dx-status')).toContainText('已选择 2 个')
  await page.keyboard.press('Delete')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
})

test('blank document accepts a new text and discards a cancelled empty label', async ({ page }) => {
  await blank(page)
  const canvas = page.locator('#dx_container')
  const editable = canvas.locator('[contenteditable]')
  const place = async () => {
    await page.getByRole('button', { name: '文本', exact: true }).click()
    await canvas.click({ position: { x: 200, y: 160 } })
    await expect(editable).toBeAttached()
  }
  await place()
  await editable.fill('不保存')
  await page.keyboard.press('Escape')
  await expect(editable).toHaveCount(0)
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await place()
  await editable.fill('进线断路器')
  await capture(page, 'text-edit')
  await canvas.click({ position: { x: 90, y: 90 } })
  const drawing = await download(page)
  expect(drawing.children).toHaveLength(1)
  expect(drawing.children[0].text).toBe('进线断路器')
  expect(drawing.children[0].visible).not.toBe(false)
})

test('saving while typing commits a single undoable label and ignores empty new labels', async ({ page }) => {
  await blank(page)
  const name = page.getByRole('textbox', { name: '工程名称' })
  await name.fill('站房')
  await name.press('Enter')
  const input = page.getByRole('textbox', { name: '编辑图形文字' })
  const place = async () => {
    await page.getByRole('button', { name: '文本', exact: true }).click()
    await page.locator('#dx_container').click({ position: { x: 210, y: 200 } })
    await expect(input).toBeVisible()
  }
  await place()
  await input.fill('电容器组')
  const before = await download(page)
  expect(before.children[0].text).toBe('电容器组')
  await expect(input).toHaveCount(0, { timeout: 800 })
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await expect(page.locator('.dx-project-title')).toContainText('站房')
  await page.getByRole('button', { name: '重做', exact: true }).click()
  expect(await download(page)).toEqual(before)
  await place()
  expect(await download(page)).toEqual(before)
  await expect(input).toHaveCount(0)
})

test('starting a property edit finishes the active text before the property history step', async ({ page }) => {
  await blank(page)
  await page.getByRole('button', { name: '文本', exact: true }).click()
  await page.locator('#dx_container').click({ position: { x: 240, y: 160 } })
  const input = page.getByRole('textbox', { name: '编辑图形文字' })
  await input.fill('照明回路')
  const title = page.getByRole('textbox', { name: '图形名称', exact: true })
  await title.click()
  await expect(input).toHaveCount(0, { timeout: 800 })
  await title.fill('回路标签')
  await title.press('Enter')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  const previous = await download(page)
  expect(previous.children[0].text).toBe('照明回路')
  expect(previous.children[0].name).not.toBe('回路标签')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
})

test('the save shortcut in the label editor saves the engineering file and finishes typing', async ({ page }) => {
  await blank(page)
  await page.getByRole('button', { name: '文本', exact: true }).click()
  await page.locator('#dx_container').click({ position: { x: 175, y: 215 } })
  const input = page.getByRole('textbox', { name: '编辑图形文字' })
  await input.fill('联络柜')
  const saved = page.waitForEvent('download', { timeout: 2000 })
  await input.press('Control+s')
  expect((await saved).suggestedFilename()).toMatch(/\.json$/)
  await expect(input).toHaveCount(0)
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)
  expect((await download(page)).children[0].text).toBe('联络柜')
})

test('selecting a drawing object confirms a multiline project description before replacing its inspector', async ({ page }) => {
  await loadLabels(page)
  const original = await download(page)
  const description = page.getByRole('textbox', { name: '工程说明' })
  await description.fill('一次接线\n待校线')
  const canvas = page.locator('#dx_container')
  const area = (await canvas.boundingBox())!
  await canvas.click({ position: { x: area.width / 2 - 180, y: area.height / 2 } })
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('主变')
  expect((await download(page)).project.description).toBe('一次接线\n待校线')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect(await download(page)).toEqual(original)
})

test('Escape discards pending project or shape names and a multiline description without touching history', async ({ page }) => {
  await loadLabels(page)
  const original = await download(page)
  const cancel = async (name: string, value: string) => {
    const input = page.getByRole('textbox', { name })
    await input.fill('这部分应取消')
    await input.press('Escape')
    await expect(input).toHaveValue(value, { timeout: 800 })
    await input.blur()
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  }
  await cancel('工程名称', original.project.name)
  await cancel('工程说明', original.project.description)
  const canvas = page.locator('#dx_container')
  const area = (await canvas.boundingBox())!
  await canvas.click({ position: { x: area.width / 2 - 180, y: area.height / 2 } })
  await cancel('图形名称', '主变')
  expect(await download(page)).toEqual(original)
})
