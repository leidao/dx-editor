import { test, expect, expectDrawing } from './fixtures'

test('the original /dx-editor bookmark opens the studio and preserves the query', async ({ page, baseURL }) => {
  const base = new URL(baseURL!)
  const legacy = new URL(base)
  legacy.pathname = legacy.pathname.replace(/\/$/, '')
  legacy.search = '?entry=bookmark'
  const response = await page.goto(legacy.href)
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(base.pathname)
  expect(new URL(page.url()).search).toBe(legacy.search)
  await expect(page.locator('.dx-project-title')).toContainText('东港配电室')
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
})
