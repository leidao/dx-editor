import { test, blank, download, expect, load, restoreAtStartup } from './fixtures'

test('a full project keeps its usable draft and blocks the next text or widget before editing', async ({ page }) => {
  await blank(page)
  const count = 10000
  await load(page, { children: Array.from({ length: count }, (_, i) => ({
    tag: 'Rect', uuid: 'r' + i, width: 3, height: 3, position: [(i % 100) * 4, Math.floor(i / 100) * 4]
  })) })
  await expect(page.locator('.dx-status')).toContainText('10000 个图形')
  const title = page.getByRole('textbox', { name: '工程名称' })
  await title.fill('满载配电房')
  await title.press('Enter')
  const draftCount = () => page.evaluate(() => {
    const raw = localStorage.getItem('dx-editor-draft-v1')
    return raw ? JSON.parse(raw).document.children.length : -1
  })
  await expect.poll(draftCount).toBe(count)
  await page.getByRole('button', { name: '文本', exact: true }).click()
  await page.locator('#dx_container').click({ position: { x: 120, y: 220 } })
  await expect(page.getByRole('textbox', { name: '编辑图形文字' })).toHaveCount(0, { timeout: 900 })
  await expect(page.locator('.ant-message-error').first()).toContainText('10000')
  await page.getByRole('button', { name: '指示灯', exact: true }).click()
  await expect(page.locator('.dx-status')).toContainText('10000 个图形')
  await page.getByRole('button', { name: '典型间隔', exact: true }).click()
  await page.getByRole('button', { name: '开始放置' }).click()
  await page.locator('#dx_container').click({ position: { x: 220, y: 230 } })
  await expect(page.locator('.ant-message-error').filter({ hasText: '未放置间隔' })).toContainText('10000')
  await expect(page.locator('.dx-status')).toContainText('10000 个图形')
  await expect(title).toHaveValue('满载配电房')
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(page.locator('.dx-run-footer')).toContainText('10000 个图形')
  await expect(page.locator('.dx-run-footer')).toContainText('正常测点 0 / 0')
  await page.getByRole('button', { name: '返回编辑' }).click()
  expect(await draftCount()).toBe(count)
  page.on('dialog', dialog => dialog.accept())
  await page.reload()
  await restoreAtStartup(page)
  await expect(page.locator('.dx-project-title')).toContainText('满载配电房')
  const opened = await download(page)
  expect(opened.children).toHaveLength(count)
  expect(opened.project.entities).toHaveLength(0)
  expect(opened.project.points).toHaveLength(0)
})
