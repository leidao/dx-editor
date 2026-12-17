import { test, expect, blank, station, download, type Page } from './fixtures'

const menu = (page: Page, name: string) => page.locator('.dx-menu').getByRole('button', { name, exact: true })
const wire = (page: Page) => page.getByRole('toolbar', { name: '绘图工具' }).getByRole('button', { name: '导线' })

test('blocked Web Storage leaves the canvas, shortcuts and download usable', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    configurable: true, get() { throw new DOMException('Storage blocked', 'SecurityError') }
  }))
  await station(page)
  await page.keyboard.press('l')
  await expect(wire(page)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  const out = await download(page)
  expect(out.project.points).toHaveLength(15)
  await expect(page.getByText(/本地备份失败/)).toBeVisible()
})

test('a visible menu owns keyboard input and Escape without deleting or deselecting the canvas', async ({ page }) => {
  await station(page)
  await page.keyboard.press('Control+a')
  const status = page.locator('.dx-status')
  await expect(status).toContainText('已选择 67 个')
  for (const name of ['编辑', '放置', '格式', '视图', '文件', '设置']) {
    await menu(page, name).click()
    const popup = page.locator('.ant-popover:visible, .ant-dropdown:visible').last()
    await expect(popup).toBeVisible()
    await page.keyboard.press('Delete')
    await expect(status).toContainText('已选择 67 个')
    await page.keyboard.press('Escape')
    await expect(popup).toBeHidden()
    await expect(status).toContainText('已选择 67 个')
  }
  await page.keyboard.press('Backspace')
  await expect(status).toContainText('0 个图形')
  await page.keyboard.press('Control+z')
  await expect(status).toContainText('67 个图形')
})

test('saved bindings drive menu, toolbar, zoom and dispatch consistently', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dx-editor-shortcuts', JSON.stringify({
    导线: 'Q', 保存: 'Ctrl+7', '适合窗口': 'meta+8', showSelectGraph: 'ctrl+9'
  })))
  await blank(page)
  await menu(page, '放置').click()
  await expect(page.locator('.ant-popover:visible').getByRole('button').filter({hasText: '导线'})).toContainText('Q')
  await page.keyboard.press('Escape')
  await menu(page, '文件').click()
  await expect(page.getByRole('menuitem', { name: '保存', exact: true })).toContainText('7')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '缩放比例' }).click()
  await expect(page.getByRole('menuitem', { name: /适合窗口/ })).toContainText('8')
  await expect(page.getByRole('menuitem', { name: /显示选中内容/ })).toContainText('9')
  await page.keyboard.press('Escape')
  await wire(page).hover()
  await expect(page.getByRole('tooltip').filter({ hasText: '导线' })).toContainText('Q')
  await page.keyboard.press('l')
  await expect(wire(page)).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('q')
  await expect(wire(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('未保存', { exact: true })).toHaveCount(0)
})

test('IME composition and prevented Escape never close runtime preview', async ({ page }) => {
  await station(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }))
    const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    handled.preventDefault()
    window.dispatchEvent(handled)
  })
  await expect(preview).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()
})

test('editing a result found by its custom key keeps the field focused, even on failed storage', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('dx-editor-shortcuts', JSON.stringify({ 导线: 'ctrl+8' }))
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'dx-editor-shortcuts') throw new DOMException('Full', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
  await station(page)
  await menu(page, '设置').click()
  await page.getByRole('menuitem', { name: '快捷键设置' }).click()
  const dialog = page.getByRole('dialog', { name: '快捷键设置' })
  await dialog.getByRole('textbox', { name: '搜索快捷键' }).fill('ctrl+8')
  const input = dialog.getByRole('textbox', { name: '导线 快捷键' })
  await input.fill('ctrl+9')
  await expect(input).toBeFocused()
  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(page.getByText(/无法保存快捷键/)).toBeVisible()
  await expect(input).toHaveValue('ctrl+9')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.keyboard.press('Control+8')
  await expect(wire(page)).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('dx-editor-shortcuts')!))).toEqual({ 导线: 'ctrl+8' })
})
