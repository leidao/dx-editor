import { test, expect, openEditor, download, load, fileMenu, expectDrawing, type Page, restoreAtStartup } from './fixtures'
import { emptyProject } from '../src/monitor/model'

const broken = 'data:image/png;base64,iVBORw0KGgo='
const svg = (id = 0) => 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><title>' + id +
  '</title><rect width="100" height="80" fill="teal"/></svg>'
).toString('base64')
const image = (src: string, extra = {}) => ({
  tag: 'Img', uuid: 'photo1', name: '断路器标识', src, size: [100, 80], ...extra
})
const file = (children: unknown[], name = '新配电柜') => ({
  schemaVersion: 2, project: emptyProject(name), children: [{ tag: 'Group', uuid: 'cab', children }]
})
const draft = (page: Page) => page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))
const openBytes = (page: Page, buffer: Buffer) => page.locator('input[type=file][accept*="json"]').setInputFiles({
  name: 'test.json', mimeType: 'application/json', buffer
})

test('a truncated nested image keeps the selection, unsaved changes, draft and undo without a discard prompt', async ({ page }) => {
  await openEditor(page)
  await load(page, { children: [{ tag: 'Rect', uuid: 'test', width: 120, height: 80, style: { fillStyle: 'teal' } }] })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await page.locator('#dx_container').click()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.dx-draft-status')).toHaveText('草稿已暂存')
  const previous = await draft(page)
  const prompts: string[] = []
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.dismiss() })
  await load(page, file([image(broken)]))
  await expect(page.locator('.ant-message-error')).toContainText(/断路器标识.*图片/)
  expect(prompts).toEqual([])
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  await expect(page.locator('.dx-project-title i')).toBeAttached()
  expect(await draft(page)).toEqual(previous)
  expect(await download(page)).toEqual(JSON.parse(previous!).document)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect((await download(page)).children[0].position).toEqual([0, 0])
})

test('viewer preflights hidden, hover and selected bitmaps and retries the same file name', async ({ page }) => {
  await page.goto('./?mode=viewer')
  const alert = page.getByRole('alert')
  for (const [label, props] of [
    ['默认', { visible: false, style: { src: broken } }],
    ['悬停', { hoverStyle: { src: broken } }],
    ['选中', { selectStyle: { src: broken } }]
  ] as const) {
    await load(page, file([image(svg(), props)]))
    await expect(alert).toContainText('断路器标识')
    await expect(alert).toContainText(label)
    await expect(alert).not.toContainText('data:image')
    await expect(page.locator('.dx-run')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('选择运行工程')
  }
  await load(page, file([image(svg(), { selectStyle: { src: svg() } })]))
  await expectDrawing(page, '.dx-run-canvas canvas')
})

for (const viewer of [false, true]) {
  test((viewer ? 'viewer' : 'editor') + ' rejects broken text encoding but accepts a BOM and Chinese labels', async ({ page }) => {
    await page.goto(viewer ? './?mode=viewer' : './')
    const data = JSON.stringify(file([image(svg())], '供电所'))
    const bad = Buffer.from(data)
    bad[bad.indexOf('供电所')] = 0xff
    await openBytes(page, bad)
    await expect(page.locator(viewer ? '[role=alert]' : '.ant-message-error')).toContainText('编码')
    if (viewer) await expect(page.locator('.dx-run')).toHaveCount(0)
    else await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
    await openBytes(page, Buffer.from('\ufeff' + data, viewer ? 'utf16le' : 'utf8'))
    await expect(page.locator(viewer ? '.dx-run' : '.dx-project-title')).toContainText('供电所')
  })
}

test('the image check deduplicates sources and limits concurrent decoding', async ({ page }) => {
  await openEditor(page)
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    let active = 0, peak = 0, count = 0
    HTMLImageElement.prototype.decode = async function() {
      count++
      peak = Math.max(peak, ++active)
      await new Promise(resolve => setTimeout(resolve, 30))
      try { await decode.call(this) } finally { active-- }
    }
    Object.assign(window, { imageCheck: () => ({ count, peak, active }) })
  })
  await load(page, file(Array.from({ length: 24 }, (_, i) => image(svg(i % 8), {
    uuid: 'photo' + i, hoverStyle: { src: svg(1) }, selectStyle: { src: svg(7) }
  }))))
  await expect(page.locator('.dx-project-title')).toContainText('新配电柜')
  const result = await page.evaluate(() => (window as unknown as { imageCheck(): {
    count: number, peak: number, active: number
  } }).imageCheck())
  expect(result.count).toBe(8)
  expect(result.peak).toBeLessThanOrEqual(4)
  expect(result.active).toBe(0)
})

test('reselecting a file cancels pending image checks and prevents a late replacement', async ({ page }) => {
  await openEditor(page)
  await page.evaluate(() => {
    HTMLImageElement.prototype.decode = function() {
      return new Promise<void>(resolve => {
        Object.assign(window, { releaseDecode: resolve, pendingImage: this })
      })
    }
  })
  await load(page, file([image(svg())], '迟到工程'))
  await page.waitForFunction(() => 'pendingImage' in window, undefined, { timeout: 2000 })
  await load(page, { schemaVersion: 2, project: emptyProject('最新工程'), children: [] })
  await expect(page.locator('.dx-project-title')).toContainText('最新工程')
  const cancelled = await page.evaluate(async () => {
    const { releaseDecode, pendingImage } = window as unknown as {
      releaseDecode(): void, pendingImage: HTMLImageElement
    }
    releaseDecode()
    await new Promise(resolve => requestAnimationFrame(resolve))
    return !pendingImage.hasAttribute('src')
  })
  expect(cancelled).toBe(true)
  await expect(page.locator('.dx-project-title')).toContainText('最新工程')
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
})

test('a stalled image check times out and releases the chooser for a new file', async ({ page }) => {
  await page.clock.install()
  await page.goto('./?mode=viewer')
  await page.evaluate(() => {
    HTMLImageElement.prototype.decode = () => new Promise<void>(() => {})
  })
  await load(page, file([image(svg())]))
  await expect(page.locator('.dx-viewer-drop')).toHaveAttribute('aria-busy', 'true')
  await page.clock.fastForward(16_000)
  await expect(page.getByRole('alert')).toContainText(/图片.*超时/)
  await expect(page.locator('.dx-viewer-drop')).toHaveAttribute('aria-busy', 'false')
  await load(page, { children: [] })
  await expect(page.locator('.dx-run')).toBeVisible()
})

test('an undecodable startup draft stays available without replacing the current drawing', async ({ page }) => {
  await page.goto('./?mode=viewer')
  const source = JSON.stringify({ version: 1, document: file([image(broken)], '不能加载的草稿') })
  await page.evaluate(raw => localStorage.setItem('dx-editor-draft-v1', raw), source)
  await page.goto('./')
  await restoreAtStartup(page)
  await expect(page.locator('.ant-message-error')).toContainText(/断路器标识.*图片/)
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  expect(await draft(page)).toBe(source)
  await fileMenu(page, '恢复本地草稿')
  await expect(page.getByRole('listitem').filter({ hasText: '不能加载的草稿' })).toBeVisible()
})

test('image checks run before the manual backup discard prompt and preserve the source and active history', async ({ page }) => {
  await openEditor(page)
  const source = JSON.stringify([{
    id: 'previous', kind: 'deferred', savedAt: Date.now(),
    document: file([image(svg(), { hoverStyle: { src: broken } })], '受损的备份')
  }])
  await page.evaluate(raw => localStorage.setItem('dx-editor-recovery-v1', raw), source)
  const name = page.getByRole('textbox', { name: '工程名称' })
  await name.fill('需保留的原图')
  await name.press('Enter')
  await expect(page.locator('.dx-draft-status')).toHaveText('草稿已暂存')
  const before = await draft(page)
  const prompts: string[] = []
  page.on('dialog', async dialog => { prompts.push(dialog.message()); await dialog.accept() })
  await fileMenu(page, '恢复本地草稿')
  const row = page.getByRole('listitem').filter({ hasText: '受损的备份' })
  await row.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(page.locator('.ant-message-error')).toContainText(/断路器标识.*悬停图片/)
  await expect(row).toBeVisible()
  await expect(page.getByText('当前工程有未保存的修改')).toHaveCount(0)
  expect(prompts).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('dx-editor-recovery-v1'))).toEqual(source)
  expect(await draft(page)).toBe(before)
  await page.getByRole('dialog').locator('.ant-modal-close').click()
  await expect(page.locator('.dx-project-title')).toContainText('需保留的原图')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
})

test('a newer draft arriving during image decoding is not replaced by the earlier drawing', async ({ page, context }) => {
  const writer = await context.newPage()
  await writer.goto('./?mode=viewer')
  const write = (name: string) => writer.evaluate(data => {
    const raw = JSON.stringify({ version: 1, document: data })
    localStorage.setItem('dx-editor-draft-v1', raw)
    return raw
  }, file([image(svg())], name))
  await write('首份草稿')
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      await new Promise<void>(resolve => { Object.assign(window, { completeImage: resolve }) })
    }
  })
  await page.goto('./')
  await restoreAtStartup(page)
  await page.waitForFunction(() => 'completeImage' in window)
  const latest = await write('另一页的新草稿')
  await expect.poll(() => draft(page)).toBe(latest)
  await page.evaluate(() => (window as unknown as { completeImage(): void }).completeImage())
  await expect(page.locator('.ant-message-error')).toContainText('其他页面更新')
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  expect(await draft(writer)).toBe(latest)
  await writer.close()
})
