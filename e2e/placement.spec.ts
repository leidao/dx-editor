import { test, expect, blank, station, download, fileMenu } from './fixtures'

test('opening another project clears copied equipment and its old point references', async ({ page }) => {
  await station(page)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  const paste = page.getByRole('button', { name: '粘贴', exact: true })
  await expect(paste).toBeEnabled()
  await fileMenu(page, '新建')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await expect(paste).toBeDisabled({ timeout: 1200 })
  await page.keyboard.press('Control+v')
  await page.locator('#dx_container').click({ position: { x: 150, y: 120 } })
  expect((await download(page)).children).toHaveLength(0)
})

test('switching tools before entering a label drops the empty text without recording history', async ({ page }) => {
  await blank(page)
  const canvas = page.locator('#dx_container')
  await page.getByRole('button', { name: '文本', exact: true }).click()
  await canvas.click({ position: { x: 160, y: 150 } })
  await expect(canvas.locator('[contenteditable]')).toBeVisible()
  await page.getByRole('button', { name: '母线', exact: true }).click()
  await expect(canvas.locator('[contenteditable]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '母线', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect((await download(page)).children).toHaveLength(0)
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
})

test('empty guide yields to active tools and abandoning an unfinished bus removes its pixels', async ({ page }) => {
  await blank(page)
  const canvas = page.locator('#dx_container')
  const design = canvas.locator('canvas').nth(1)
  const sky = canvas.locator('canvas').nth(2)
  const painted = (layer: typeof design) => layer.evaluate((node: HTMLCanvasElement) => {
    const data = node.getContext('2d')!.getImageData(0, 0, node.width, node.height).data
    return data.some(value => value !== 0)
  })
  const paintedAt = (layer: typeof design, x: number, y: number) => layer.evaluate(
    (node: HTMLCanvasElement, pos: { x: number; y: number }) => {
      const rect = node.getBoundingClientRect()
      const dpr = node.width / Math.max(1, rect.width)
      const cx = Math.max(0, Math.round(pos.x * dpr) - 2)
      const cy = Math.max(0, Math.round(pos.y * dpr) - 2)
      const data = node.getContext('2d')!.getImageData(cx, cy, 5, 5).data
      return data.some((value, idx) => idx % 4 === 3 && value > 80)
    },
    { x, y }
  )
  await page.getByRole('button', { name: '母线', exact: true }).click()
  await expect.soft(page.locator('.dx-blank')).toBeHidden({ timeout: 500 })
  await canvas.click({ position: { x: 200, y: 150 } })
  await canvas.hover({ position: { x: 450, y: 150 } })
  // 未完成母线草稿驻留 sky 预览层，静态 tree 内容层保持 0 像素
  await expect.poll(() => paintedAt(sky, 325, 150)).toBe(true)
  await expect.poll(() => painted(design)).toBe(false)
  await page.getByRole('button', { name: '选择', exact: true }).click()
  await expect.poll(() => paintedAt(sky, 325, 150), { timeout: 1200 }).toBe(false)
  await expect.poll(() => painted(design), { timeout: 1200 }).toBe(false)
  await expect(page.locator('.dx-blank')).toBeVisible()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
})

test('clicking the same snap location twice cannot create a zero-length bus', async ({ page }) => {
  await blank(page)
  const canvas = page.locator('#dx_container')
  await page.getByRole('button', { name: '母线', exact: true }).click()
  await canvas.click({ position: { x: 100, y: 150 } })
  await canvas.click({ position: { x: 101, y: 150 } })
  await page.keyboard.press('Escape')
  expect((await download(page)).children).toHaveLength(0)
})

test('custom SVGs are checked at placement before they can make the project unsavable', async ({ page }) => {
  await blank(page)
  const upload = page.locator('input[type=file][accept*="svg"]')
  const place = (body: string) => upload.setInputFiles({
    name: '支线.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="50">' + body + '</svg>')
  })
  const external: string[] = []
  await page.route('https://assets.invalid/**', route => {
    external.push(route.request().url())
    return route.abort()
  })
  await place('<image href="https://assets.invalid/picture.png"/>')
  await expect(page.locator('.ant-message-error').first()).toContainText('SVG', { timeout: 1500 })
  expect(external).toEqual([])
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await place('<rect width="30" height="50" fill="#123456"/>')
  await page.locator('#dx_container').click({ position: { x: 140, y: 160 } })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
  expect((await download(page)).children[0].name).toBe('支线')
})

test('consecutive downloads reuse one confirmation without obscuring a diagram', async ({ page }) => {
  await blank(page)
  await download(page)
  await download(page)
  await expect(page.locator('.ant-message-success')).toHaveCount(1, { timeout: 800 })
})

test('only a drag from the chosen library tile can place its symbol', async ({ page }) => {
  await blank(page)
  const tiles = page.locator('.dx-library-symbol-tile')
  const canvas = page.locator('#dx_container')
  const transfer = await page.evaluateHandle(() => new DataTransfer())
  // Start two fake events to copy another tile's metadata, then start the actual drag.
  await tiles.nth(1).dispatchEvent('dragstart', { dataTransfer: transfer })
  await tiles.nth(1).dispatchEvent('dragend', { dataTransfer: transfer })
  const other = await page.evaluateHandle(() => new DataTransfer())
  await tiles.nth(0).dispatchEvent('dragstart', { dataTransfer: other })
  await canvas.dispatchEvent('drop', { dataTransfer: transfer, clientX: 425, clientY: 300 })
  await tiles.nth(0).dispatchEvent('dragend', { dataTransfer: other })
  await expect(page.getByRole('button', { name: '选择', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await tiles.nth(0).dragTo(canvas, { targetPosition: { x: 255, y: 180 } })
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('断路器1')
  expect((await download(page)).children.map(node => node.name)).toEqual(['断路器1'])
})
