import { test, expect, blank, load, openEditor, type Page } from './fixtures'

async function openShortcuts(page: Page) {
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('menuitem', { name: '快捷键设置' }).click()
  const dialog = page.getByRole('dialog', { name: '快捷键设置' })
  await expect(dialog).toBeVisible()
  return dialog
}

test('preserves dual delete shortcuts without writing on blur', async ({ page }) => {
  await blank(page)
  await load(page, {
    children: [{
      tag: 'Text', text: '测试节点', uuid: 'n1', name: '测试节点', position: [160, 140],
      style: { fontSize: 20, textAlign: 'center', textBaseline: 'middle', fillStyle: '#183452' }
    }]
  })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')

  const dialog = await openShortcuts(page)
  const delInput = dialog.getByRole('textbox', { name: '删除 快捷键' })
  await expect(delInput).toHaveValue('delete, backspace')

  await delInput.focus()
  await dialog.getByRole('textbox', { name: '搜索快捷键' }).focus()
  expect(await page.evaluate(() => localStorage.getItem('dx-editor-shortcuts'))).toBeNull()

  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(dialog).toBeHidden()

  const reopened = await openShortcuts(page)
  await expect(reopened.getByRole('textbox', { name: '删除 快捷键' })).toHaveValue('delete, backspace')
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await expect(reopened).toBeHidden()

  await page.keyboard.press('Control+a')
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  await page.keyboard.press('Backspace')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')

  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')

  await page.keyboard.press('Control+a')
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  await page.keyboard.press('Delete')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
})

test('rejects conflicting shortcuts with inline errors, preserves draft, and saves after fix', async ({ page }) => {
  await openEditor(page)
  const dialog = await openShortcuts(page)

  const search = dialog.getByRole('textbox', { name: '搜索快捷键' })
  await search.fill('showSelectGraph')
  await expect(dialog.getByRole('textbox', { name: '显示选中内容 快捷键' })).toBeVisible()

  await search.fill('导线')
  const wireInput = dialog.getByRole('textbox', { name: '导线 快捷键' })
  await expect(wireInput).toBeVisible()
  await wireInput.fill('t')

  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(dialog).toBeVisible()
  await expect(wireInput).toHaveValue('t')
  await expect(wireInput).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByRole('textbox', { name: '文本 快捷键' })).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.locator('[data-shortcut-name="导线"] [role="alert"]')).toBeVisible()
  await expect(dialog.locator('[data-shortcut-name="文本"] [role="alert"]')).toBeVisible()

  await wireInput.fill('k')
  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(dialog).toBeHidden()
})

test('rebound shortcut takes effect immediately and persists after reload', async ({ page }) => {
  await openEditor(page)
  const dialog = await openShortcuts(page)
  await dialog.getByRole('textbox', { name: '导线 快捷键' }).fill('k')
  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(dialog).toBeHidden()

  const wireBtn = page.getByRole('button', { name: '导线', exact: true })
  const selectBtn = page.getByRole('button', { name: '选择', exact: true })

  await page.keyboard.press('k')
  await expect(wireBtn).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('a')
  await expect(selectBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(wireBtn).toHaveAttribute('aria-pressed', 'false')

  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')

  const reopened = await openShortcuts(page)
  await expect(reopened.getByRole('textbox', { name: '导线 快捷键' })).toHaveValue('k')
  await reopened.getByRole('button', { name: '取消', exact: true }).click()
  await expect(reopened).toBeHidden()

  await page.keyboard.press('k')
  await expect(wireBtn).toHaveAttribute('aria-pressed', 'true')
})

test('supports single-item reset, cancel without writing, and reset-all defaults', async ({ page }) => {
  await openEditor(page)
  const dialog = await openShortcuts(page)
  await dialog.getByRole('textbox', { name: '导线 快捷键' }).fill('k')
  await dialog.getByRole('textbox', { name: '母线 快捷键' }).fill('u')
  await dialog.getByRole('button', { name: '保存设置' }).click()
  await expect(dialog).toBeHidden()

  const second = await openShortcuts(page)
  await second.locator('[data-shortcut-name="导线"]').getByRole('button', { name: /恢复.*默认/ }).click()
  await expect(second.getByRole('textbox', { name: '导线 快捷键' })).toHaveValue('l')
  await expect(second.getByRole('textbox', { name: '母线 快捷键' })).toHaveValue('u')
  await second.getByRole('button', { name: '取消', exact: true }).click()
  await expect(second).toBeHidden()

  const third = await openShortcuts(page)
  await expect(third.getByRole('textbox', { name: '导线 快捷键' })).toHaveValue('k')
  await third.locator('[data-shortcut-name="导线"]').getByRole('button', { name: /恢复.*默认/ }).click()
  await expect(third.getByRole('textbox', { name: '导线 快捷键' })).toHaveValue('l')
  await third.getByRole('button', { name: '保存设置' }).click()
  await expect(third).toBeHidden()

  const fourth = await openShortcuts(page)
  await expect(fourth.getByRole('textbox', { name: '导线 快捷键' })).toHaveValue('l')
  await expect(fourth.getByRole('textbox', { name: '母线 快捷键' })).toHaveValue('u')
  await fourth.getByRole('button', { name: '恢复全部默认' }).click()
  await expect(fourth.getByRole('textbox', { name: '母线 快捷键' })).toHaveValue('m')
  await fourth.getByRole('button', { name: '保存设置' }).click()
  await expect(fourth).toBeHidden()

  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  const fifth = await openShortcuts(page)
  await expect(fifth.getByRole('textbox', { name: '导线 快捷键' })).toHaveValue('l')
  await expect(fifth.getByRole('textbox', { name: '母线 快捷键' })).toHaveValue('m')
  await fifth.getByRole('button', { name: '取消', exact: true }).click()
})

test('remains operable and scrollable at 390px and 1366px viewports', async ({ page }) => {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport)
    await openEditor(page)
    const dialog = await openShortcuts(page)

    const box = (await dialog.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1)

    const list = dialog.locator('.dx-shortcuts-list')
    await expect(list).toBeVisible()
    const scrollInfo = await list.evaluate(node => {
      node.scrollTop = 120
      return {
        scrollHeight: node.scrollHeight,
        clientHeight: node.clientHeight,
        scrollTop: node.scrollTop
      }
    })
    expect(scrollInfo.scrollHeight).toBeGreaterThan(scrollInfo.clientHeight)
    expect(scrollInfo.scrollTop).toBeGreaterThan(0)

    const search = dialog.getByRole('textbox', { name: '搜索快捷键' })
    await expect(search).toBeInViewport()
    await expect(dialog.getByRole('button', { name: '恢复全部默认' })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeInViewport()
    await expect(dialog.getByRole('button', { name: '保存设置' })).toBeInViewport()

    await search.fill('导线')
    const wireInput = dialog.getByRole('textbox', { name: '导线 快捷键' })
    await expect(wireInput).toBeInViewport()
    await wireInput.fill('k')
    await expect(wireInput).toHaveValue('k')

    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dialog).toBeHidden()
  }
})
