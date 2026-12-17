import { test, expect, blank, capture, download, fileMenu, load, openEditor, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

const draft = (page: Page) => page.locator('.dx-draft-status')
const dirty = (page: Page) => page.locator('.dx-project-title i')
const dialog = (page: Page) => page.getByRole('dialog', { name: '本地草稿与下载备份' })
const record = (page: Page, name: string) => dialog(page).getByRole('listitem').filter({ hasText: name })
async function discard(page: Page, name: string, confirm = true) {
  await record(page, name).getByRole('button', { name: '丢弃' }).click()
  const prompt = page.getByRole('dialog').filter({ hasText: '丢弃这份本地备份' })
  await expect(prompt).toContainText(name)
  await prompt.getByRole('button', { name: confirm ? '确认丢弃' : '取消', exact: true }).click()
  await expect(prompt).toBeHidden()
}
const gateway = 'http://127.0.0.1:65530/measurements'

function largeDrawing(mib = 6) {
  const project = emptyProject('含图片的配电室')
  Object.assign(project.sources[0], { kind: 'http', url: gateway })
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><desc>' +
    'X'.repeat(mib * 768 * 1024) + '</desc><rect width="20" height="20" fill="blue"/></svg>'
  const src = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
  return { schemaVersion: 2, project, children: [{ tag: 'Img', uuid: 'photo', size: [20, 20], src }] }
}

async function rename(page: Page, name: string) {
  const title = page.getByRole('textbox', { name: '工程名称' })
  await title.fill(name)
  await title.press('Enter')
  await expect(page.locator('.dx-project-title')).toContainText(name)
}

async function openLarge(page: Page, mib = 6) {
  await openEditor(page)
  const drawing = largeDrawing(mib)
  await load(page, drawing)
  await expect(page.locator('.dx-project-title')).toContainText(drawing.project.name)
  return drawing
}

async function openRecovery(page: Page) {
  await fileMenu(page, '恢复本地草稿')
  await expect(dialog(page)).toBeVisible()
}

test('a 15 MiB draft survives refresh and explicit recovery, preview, download and reopen without auto-connecting', async ({ page }) => {
  const requests: string[] = []
  await page.route(gateway, route => { requests.push(route.request().url()); return route.abort() })
  const original = await openLarge(page, 15)
  await rename(page, '大图恢复')
  await expect(draft(page)).toHaveText('草稿已暂存')
  await expect(dirty(page)).toBeAttached()
  expect(await page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))).toBeNull()
  page.on('dialog', d => d.accept())
  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  await expect(page.getByText(/发现 1 份.*草稿/)).toBeVisible()
  await openRecovery(page)
  const row = record(page, '大图恢复')
  await expect(row).toContainText('15.0 MiB')
  await expect(row).toContainText('自动草稿')
  await row.getByRole('button', { name: '恢复' }).click()
  await expect(draft(page)).toHaveText('草稿已暂存')
  await expect(page.locator('.dx-project-title')).toContainText('大图恢复')
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(page.locator('.dx-run-footer')).toContainText('1 个图形')
  await page.getByRole('button', { name: '返回编辑' }).click()
  const file = await download(page)
  expect(file.project.name).toBe('大图恢复')
  expect(file.children[0].src === original.children[0].src).toBe(true)
  await expect(dirty(page)).not.toBeAttached()
  await fileMenu(page, '新建')
  await load(page, file)
  await expect(page.locator('.dx-project-title')).toContainText('大图恢复')
  await expect(dirty(page)).not.toBeAttached()
  expect(requests).toEqual([])
})

test.describe('cancelled downloads', () => {
  test.use({ acceptDownloads: false })
  test('a rejected download stays recoverable after a clean restore and a second reload', async ({ page }) => {
    await openLarge(page)
    await rename(page, '拒绝下载后找回')
    const request = page.waitForEvent('download')
    await page.getByRole('button', { name: '保存工程', exact: true }).click()
    expect(await (await request).failure()).toBeTruthy()
    await expect(dirty(page)).not.toBeAttached()
    for (let attempt = 0; attempt < 2; attempt++) {
      await openRecovery(page)
      const row = record(page, '拒绝下载后找回').filter({ hasText: '下载备份' })
      await row.getByRole('button', { name: '恢复' }).click()
      await expect(dialog(page)).toBeHidden()
      await expect(page.locator('.dx-project-title')).toContainText('拒绝下载后找回')
      if (attempt === 0) {
        await expect(dirty(page)).not.toBeAttached()
        await page.reload()
        await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
      } else {
        await expect(dirty(page)).toBeAttached()
        await expect(draft(page)).toHaveText('草稿已暂存')
      }
    }
  })
})

test('same-origin tabs own separate drafts and stale rows cannot restore or remove a newer revision', async ({ page, context }) => {
  const other = await context.newPage()
  await openLarge(page)
  await openLarge(other)
  await rename(page, '甲站未完成')
  await rename(other, '乙站第一版')
  await expect(draft(page)).toHaveText('草稿已暂存')
  await expect(draft(other)).toHaveText('草稿已暂存')
  await openRecovery(page)
  await expect(record(page, '乙站第一版')).toHaveCount(1)
  await expect(record(page, '甲站未完成')).toHaveCount(0)
  await rename(other, '乙站第二版')
  await expect(draft(other)).toHaveText('草稿已暂存')
  await record(page, '乙站第一版').getByRole('button', { name: '恢复' }).click()
  await expect(page.getByText(/备份已更改或不存在/)).toBeVisible()
  await expect(page.locator('.dx-project-title')).toContainText('甲站未完成')
  await expect(record(page, '乙站第二版')).toHaveCount(1)
  await rename(other, '乙站第三版')
  await expect(draft(other)).toHaveText('草稿已暂存')
  await discard(page, '乙站第二版')
  await expect(record(page, '乙站第三版')).toBeVisible()
  await openRecovery(other)
  await expect(record(other, '甲站未完成')).toBeVisible()
  await other.close()
  await page.setViewportSize({ width: 390, height: 780 })
  await capture(page, 'large-recovery-390')
  await discard(page, '乙站第三版')
  await expect(dialog(page)).toContainText('暂无可恢复的工程')
})

test('local quota overflow retains three downloads and an older local copy alongside them', async ({ page }) => {
  await blank(page)
  await rename(page, '小工程备份')
  await download(page)
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError') }
  })
  for (let i = 1; i <= 4; i++) {
    await rename(page, '下载版本 ' + i)
    await download(page)
    await expect(dirty(page)).not.toBeAttached()
  }
  await openRecovery(page)
  await expect(dialog(page).getByRole('listitem')).toHaveCount(4)
  await expect(record(page, '小工程备份')).toBeVisible()
  await expect(record(page, '下载版本 1')).toHaveCount(0)
  await expect(record(page, '下载版本 4')).toBeVisible()
  await capture(page, 'large-recovery-desktop')
  await discard(page, '小工程备份', false)
  await expect(record(page, '小工程备份')).toBeVisible()
  await discard(page, '下载版本 2')
  await expect(dialog(page).getByRole('listitem')).toHaveCount(3)
})

test('database transaction failure keeps the previous copy, a visible warning and an available download', async ({ page }) => {
  await openLarge(page)
  await rename(page, '允许恢复')
  await expect(draft(page)).toHaveText('草稿已暂存')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'snapshots') throw new DOMException('容量不足', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await rename(page, '超配额')
  await expect(draft(page)).toHaveText('草稿暂存失败')
  await expect(page.getByText(/无法自动保存草稿/)).toBeVisible()
  const attempt = page.waitForEvent('download')
  await page.getByRole('button', { name: '保存工程', exact: true }).click()
  expect((await attempt).suggestedFilename()).toBe('超配额.json')
  await expect(page.getByText(/本地备份失败/)).toBeVisible()
  await expect(dirty(page)).toBeAttached()
  page.on('dialog', d => d.accept())
  await page.reload()
  await openRecovery(page)
  await expect(record(page, '超配额')).toHaveCount(0)
  await record(page, '允许恢复').getByRole('button', { name: '恢复' }).click()
  await expect(page.locator('.dx-project-title')).toContainText('允许恢复')
})
