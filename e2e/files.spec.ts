import { readFile } from 'node:fs/promises'
import { test, expect, station, download, load, fileMenu, capture, restoreAtStartup } from './fixtures'

test('long project and Save As filenames fit a 255-byte component without changing the drawing', async ({ page }, testInfo) => {
  await station(page)
  const title = '变电站支路'.repeat(18) + '⚡东区😀第九号'
  const input = page.getByRole('textbox', { name: '工程名称' })
  await input.fill(title)
  await input.press('Enter')

  const suggested = async (action: () => Promise<void>, suffix: string) => {
    const ready = page.waitForEvent('download')
    await action()
    const attachment = await ready
    const filename = attachment.suggestedFilename()
    expect(filename.endsWith(suffix)).toBe(true)
    expect(filename).not.toMatch(/[\p{Cs}\uFFFD]/u)
    expect(Buffer.byteLength(filename)).toBeLessThanOrEqual(255)
    const path = testInfo.outputPath(filename)
    await attachment.saveAs(path)
    return readFile(path)
  }
  const json = await suggested(() => page.getByRole('button', { name: '保存工程', exact: true }).click(), '第九号.json')
  expect(JSON.parse(json.toString()).project.name).toBe(title)
  const png = await suggested(() => fileMenu(page, '导出当前视图 PNG'), '第九号.png')
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  page.once('dialog', dialog => dialog.accept('甲站配电室'.repeat(80) + '复核版.JSON'))
  const copy = await suggested(() => fileMenu(page, '另存为'), '复核版.json')
  expect(JSON.parse(copy.toString())).toEqual(JSON.parse(json.toString()))
  await fileMenu(page, '新建')
  await load(page, JSON.parse(copy.toString()))
  await expect(input).toHaveValue(title)
})

test('JSON file round-trips all references, rejects malformed graphs before any picture request', async ({ page }) => {
  await station(page)
  const original = await download(page)
  expect(original.project.points).toHaveLength(15)
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('untrusted-picture.invalid')) requests.push(request.url())
  })
  await page.route('**/untrusted-picture.invalid/**', route => route.abort())
  const invalid = structuredClone(original)
  invalid.project.name = '不得载入'
  invalid.children.push({
    tag: 'Group', uuid: 'nested', children: [{
      tag: 'Img', uuid: 'remote', src: 'https://untrusted-picture.invalid/picture.svg'
    }]
  })
  await load(page, invalid)
  await expect(page.getByText(/打开失败，图片只允许/)).toBeVisible()
  await load(page, { ...original, children: [...original.children, original.children[0]] })
  await expect(page.getByText(/图形 ID 重复/)).toBeVisible()
  await load(page, { ...original, schemaVersion: 999 })
  await expect(page.getByText(/不支持此工程版本/)).toBeVisible()
  await expect(page.locator('.dx-project-title')).toContainText(original.project.name)
  expect(requests).toEqual([])
  expect(await download(page)).toEqual(original)
  await fileMenu(page, '新建')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await load(page, original)
  await expect(page.locator('.dx-project-title')).toContainText(original.project.name)
  expect(await download(page)).toEqual(original)
})

test('migrates the bundled legacy Scene with editable symbols, lines and names', async ({ page }) => {
  await station(page)
  const raw = JSON.parse(await readFile('src/dxEditor/data.json', 'utf8'))
  await load(page, raw)
  await expect(page.locator('.dx-project-title')).toContainText('未命名工程')
  const migrated = await download(page)
  expect(migrated.schemaVersion).toBe(2)
  expect(migrated.children).toHaveLength(raw.children.length)
  expect(migrated.children.filter(item => item.userData.role === 'busbar')).toHaveLength(3)
  expect(migrated.project.points).toEqual([])
  await capture(page, 'legacy')
  await load(page, migrated)
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  expect(await download(page)).toEqual(migrated)
})

test('exporting the entire drawing ignores editor pan and zoom, and encodes transparent and white PNGs', async ({ page }) => {
  await station(page)
  const stage = page.locator('#dx_container')
  await stage.hover()
  await page.mouse.wheel(0, 600)
  await page.getByRole('button', { name: '缩小', exact: true }).click()
  const sizes = []
  for (const style of ['透明背景', '白色背景']) {
    await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
    await page.getByRole('menuitem', { name: '导出全图 PNG' }).click()
    await expect(page.getByRole('menuitem', { name: style })).toBeVisible()
    const wait = page.waitForEvent('download', { timeout: 5000 })
    await page.getByRole('menuitem', { name: style }).click()
    const file = await wait
    expect(file.suggestedFilename()).toMatch(/\.png$/)
    if (process.env.DX_SCREENSHOTS) await file.saveAs(process.env.DX_SCREENSHOTS + '/' + style + '.png')
    const content = await readFile(await file.path())
    const metrics = await page.evaluate(async base64 => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + base64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const data = ctx.getImageData(0, 0, img.width, img.height).data
      let blue = 0
      let green = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 220) continue
        if (data[i + 2] > 180 && data[i] < 60) blue++
        if (data[i + 1] > 115 && data[i + 2] < 150 && data[i] < 40) green++
      }
      return { width: img.width, height: img.height, corner: Array.from(data.slice(0, 4)), blue, green }
    }, content.toString('base64'))
    sizes.push([metrics.width, metrics.height])
    expect(metrics.width).toBeGreaterThanOrEqual(1700)
    expect(metrics.height).toBeGreaterThanOrEqual(1050)
    expect(metrics.corner).toEqual(style === '透明背景' ? [0, 0, 0, 0] : [255, 255, 255, 255])
    expect(metrics.blue).toBeGreaterThan(3500)
    expect(metrics.green).toBeGreaterThan(3500)
  }
  expect(sizes[0]).toEqual(sizes[1])
})

test('draft recovery restores unsaved points and names while preview never changes the draft', async ({ page }) => {
  await station(page)
  const name = page.getByRole('textbox', { name: '工程名称' })
  await name.fill('草稿验收')
  await name.press('Enter')
  const stored = () => page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))
  await expect.poll(stored).toContain('草稿验收')
  const snapshot = await stored()
  await page.getByRole('button', { name: '运行预览' }).click()
  const voltage = page.locator('[data-point-id="tr1-voltage"]')
  await voltage.getByRole('button', { name: /线电压/ }).click()
  await voltage.getByRole('button', { name: '模拟断线' }).click()
  await expect(page.locator('.dx-run-footer')).toContainText('正常测点 14 / 15')
  expect(await stored()).toBe(snapshot)
  await page.keyboard.press('Escape')
  page.on('dialog', dialog => dialog.accept())
  await page.reload()
  await restoreAtStartup(page)
  await expect(page.locator('.dx-project-title')).toContainText('草稿验收')
  await expect(page.locator('.dx-project-title i')).toBeAttached()
  const content = await download(page)
  expect(content.project.name).toBe('草稿验收')
  expect(content.project.points).toHaveLength(15)
  await expect.poll(stored).toBeNull()
  await fileMenu(page, '新建')
  await fileMenu(page, '恢复本地草稿')
  await page.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(page.locator('.dx-project-title')).toContainText('草稿验收')
  await expect(page.locator('.dx-project-title i')).toBeAttached()
})
