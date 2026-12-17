import { test, expect, blank, fileMenu, restoreAtStartup } from './fixtures'

test.use({ acceptDownloads: false })

test('a rejected download is still recoverable after restoring the saved version and reloading', async ({ page }) => {
  await blank(page)
  const name = page.getByRole('textbox', { name: '工程名称' })
  await name.fill('唯一副本')
  await name.press('Enter')
  const attempt = page.waitForEvent('download')
  await page.getByRole('button', { name: '保存工程', exact: true }).click()
  const download = await attempt
  expect(await download.failure()).toBeTruthy()

  const restore = page.getByRole('button', { name: '恢复', exact: true })
  await fileMenu(page, '恢复本地草稿')
  await restore.click()
  await expect(page.getByText('已恢复工程，请保存新的 JSON 文件')).toBeVisible()
  await expect(page.locator('.dx-project-title i')).not.toBeAttached()

  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('东港配电室')
  await fileMenu(page, '恢复本地草稿')
  await expect(restore).toBeVisible()
  await restore.click()
  await expect(page.locator('.dx-project-title')).toContainText('唯一副本')
  await expect(page.locator('.dx-project-title i')).toBeAttached()

  page.on('dialog', dialog => dialog.accept())
  await page.reload()
  await restoreAtStartup(page)
  await expect(page.locator('.dx-project-title')).toContainText('唯一副本')
})
