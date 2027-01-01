import { test, expect, capture, expectDrawing, download } from './fixtures'

test('the original /dx-editor bookmark opens the studio and preserves the query', async ({ page, baseURL }) => {
  const base = new URL(baseURL!)
  const legacy = new URL(base)
  legacy.pathname = legacy.pathname.replace(/\/$/, '')
  legacy.search = '?entry=bookmark'
  const response = await page.goto(legacy.href)
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).pathname).toBe(base.pathname)
  expect(new URL(page.url()).search).toBe(legacy.search)
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
})

for (const [width, height] of [[1440, 900], [390, 780]]) {
  test('the default editor opens a clean, fully framed Chengjiang station at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('./')
    await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
    await expect(page.locator('.dx-status')).toContainText('247 个图形')
    await expect(page.locator('.dx-status')).toContainText('检查通过')
    await expect(page.locator('.dx-project-title i')).toHaveCount(0)
    const editorGithub = page.locator('.dx-header').getByRole('link', { name: '前往 GitHub 仓库点 Star' })
    await expect(editorGithub).toBeVisible()
    await expect(editorGithub).toHaveAttribute('href', 'https://github.com/leidao/dx-editor')
    await expect(editorGithub).toHaveAttribute('target', '_blank')
    await expect(editorGithub).toHaveAttribute('rel', /noopener/)
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
    await expect(page.locator('.dx-run')).toHaveCount(0)
    const design = page.locator('#dx_container canvas').nth(1)
    // Both ends of the high-voltage bus must fit between the ruler and the right margin.
    const margins = () => design.evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
      let left = width, right = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] > 180 && pixels[i] - pixels[i + 1] > 100 && pixels[i] - pixels[i + 2] > 100 && pixels[i + 3] > 90) {
          left = Math.min(left, i / 4 % width)
          right = Math.max(right, i / 4 % width)
        }
      }
      return [left, width - right, right - left].map(value => value * canvas.clientWidth / width)
    })
    await expect.poll(async () => Math.min(...await margins())).toBeGreaterThan(20)
    await capture(page, 'default-' + width)
    const original = await download(page)
    expect(original.project.points).toHaveLength(91)
    await page.getByRole('button', { name: '运行预览' }).click()
    await page.locator('.dx-run-header').getByTestId('preview-more-menu').click()
    await expect(page.getByRole('link', { name: '前往 GitHub 仓库点 Star' })).toBeVisible()
    await page.locator('.dx-run-header').getByTestId('preview-more-menu').click()
    await expect(page.locator('.dx-run-footer')).toContainText('91 / 91')
    await expect(page.locator('.dx-study-tabs button')).toHaveCount(7)
    await page.getByRole('button', { name: '返回编辑' }).click()
    expect(await download(page)).toEqual(original)
  })
}
