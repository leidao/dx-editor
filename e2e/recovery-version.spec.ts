import { blank, expect, fileMenu, load, openEditor, test, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

const project = '甲站接线图'
const draft = (page: Page) => page.evaluate(() =>
  JSON.parse(localStorage.getItem('dx-editor-draft-v1') ?? 'null')?.document)

// A fresh viewer reads the shared draft without triggering startup recovery.
async function observedDraft(page: Page) {
  const viewer = await page.context().newPage()
  try {
    await viewer.goto('./?mode=viewer')
    return await draft(viewer)
  } finally {
    await viewer.close()
  }
}

async function moveAndSave(writer: Page, x: number) {
  await writer.bringToFront()
  await writer.keyboard.press('ArrowRight')
  // The previous save may still be shown. Check the actual geometry as well.
  await expect.poll(() => draft(writer)).toMatchObject({
    project: { name: project }, children: [{ uuid: 'rect', position: [x, 0] }]
  })
  await expect(writer.locator('.dx-draft-status')).toHaveText('草稿已暂存')
}

async function closeWriter(writer: Page) {
  await Promise.all([
    writer.waitForEvent('close'),
    writer.waitForEvent('dialog').then(async dialog => {
      await dialog.accept()
      expect(dialog.type()).toBe('beforeunload')
    }),
    writer.close({ runBeforeUnload: true })
  ])
}

for (const action of ['取消启动恢复', '确定启动恢复', '丢弃', '恢复'] as const) {
  test(`${action}确认期间另一页暂存并关闭，保留同名新版且不载入旧图`, async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL!).origin
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const writer = await context.newPage()
    await openEditor(writer)
    const startup = action === '取消启动恢复' || action === '确定启动恢复'
    if (action === '恢复') {
      // An unsaved project makes manual recovery ask before replacing it.
      await blank(page)
      const name = page.getByRole('textbox', { name: '工程名称' })
      await name.fill('乙站未保存')
      await name.press('Enter')
      await expect(page.locator('.dx-draft-status')).toHaveText('草稿已暂存')
    } else if (!startup) {
      await openEditor(page)
    }

    await load(writer, {
      schemaVersion: 2, project: emptyProject(project),
      children: [{ tag: 'Rect', uuid: 'rect', width: 120, height: 80, style: { fillStyle: 'teal' } }]
    })
    await expect(writer.locator('.dx-project-title')).toContainText(project)
    await writer.locator('#dx_container').click()
    await moveAndSave(writer, 5)

    const row = page.getByRole('dialog', { name: '本地草稿与下载备份' })
      .getByRole('listitem').filter({ hasText: project })
    if (!startup) {
      await page.bringToFront()
      await fileMenu(page, '恢复本地草稿')
      await expect(row).toContainText('自动草稿')
    }

    if (startup) await page.goto('./')
    else await row.getByRole('button', { name: action, exact: true }).click()

    const prompt = page.getByRole('dialog').filter({ hasText: startup ? '发现上次未保存的工程草稿' :
      action === '丢弃' ? '丢弃这份本地备份' : '当前工程有未保存的修改' })
    await expect(prompt).toBeVisible()
    await expect(prompt).toContainText(project)
    await moveAndSave(writer, 10)
    const latest = await draft(writer)
    await closeWriter(writer)
    expect(await observedDraft(page)).toEqual(latest)

    await page.bringToFront()
    const choice = action === '取消启动恢复' ? '稍后恢复' : action === '确定启动恢复' ? '立即恢复' :
      action === '丢弃' ? '确认丢弃' : '放弃修改并恢复'
    await prompt.getByRole('button', { name: choice, exact: true }).click()
    await expect(prompt).toBeHidden()
    await expect(page.locator('.ant-message')).toContainText(/更新|更改/)
    const title = page.locator('.dx-project-title')
    await expect(title).toBeVisible()
    expect(await observedDraft(page), '确认后第三页仍应读到 x=10 的完整草稿').toEqual(latest)
    await expect(title).toContainText(action === '恢复' ? '乙站未保存' : '澄江枢纽站')
    if (action === '恢复') await expect(title.locator('i')).toBeAttached()
  })
}

test('deferring with Escape preserves the draft, cancelling replacement preserves edits, then a retry restores', async ({ page }) => {
  await page.goto('./?mode=viewer')
  const saved = { schemaVersion: 2, project: emptyProject(project), children: [] }
  await page.evaluate(document => localStorage.setItem('dx-editor-draft-v1',
    JSON.stringify({ version: 1, document })), saved)
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto('./')
  const startup = page.getByRole('dialog').filter({ hasText: '发现上次未保存的工程草稿' })
  await expect(startup).toContainText(project)
  await page.keyboard.press('Escape')
  await expect(startup).toBeHidden()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  await expect.poll(() => draft(page)).toBeUndefined()

  await page.setViewportSize({ width: 1366, height: 768 })
  const title = page.getByRole('textbox', { name: '工程名称' })
  await title.fill('乙站未保存')
  await title.press('Enter')
  await expect(page.locator('.dx-draft-status')).toHaveText('草稿已暂存')
  const current = await draft(page)
  await fileMenu(page, '恢复本地草稿')
  const row = page.getByRole('listitem').filter({ hasText: project })
  await expect(row).toContainText('稍后恢复的草稿')
  const replace = page.getByRole('dialog').filter({ hasText: '当前工程有未保存的修改' })
  await row.getByRole('button', { name: '恢复' }).click()
  await expect(replace.getByRole('button', { name: '继续编辑' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(replace).toBeHidden()
  await expect(row).toBeVisible()
  expect(await draft(page)).toEqual(current)
  await expect(page.locator('.dx-project-title')).toContainText('乙站未保存')
  await row.getByRole('button', { name: '恢复' }).click()
  await replace.getByRole('button', { name: '放弃修改并恢复' }).click()
  await expect(page.locator('.dx-project-title')).toContainText(project)
  await expect(page.locator('.dx-project-title i')).toBeAttached()
  expect(await draft(page)).toEqual(saved)
})

for (const action of ['菜单新建', '旧版接线图', '打开工程', '打开示例'] as const) {
  test(action + '只清理本页版本，保留确认期间另一页新写的草稿', async ({ page, context }) => {
    const writer = await context.newPage()
    await blank(page)
    await openEditor(writer)
    const edit = async (target: Page, name: string) => {
      const input = target.getByRole('textbox', { name: '工程名称' })
      await input.fill(name)
      await input.press('Enter')
      await expect(target.locator('.dx-draft-status')).toHaveText('草稿已暂存')
    }
    await edit(page, '本页旧图')
    const change = async () => {
      if (action === '菜单新建') await fileMenu(page, '新建')
      if (action === '打开工程') await load(page, {
        schemaVersion: 2, project: emptyProject('乙站接线图'), children: []
      })
      if (action === '打开示例' || action === '旧版接线图') {
        await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
        await page.getByRole('menuitem', { name: '打开示例' }).click()
        await page.getByRole('menuitem', { name: action === '打开示例' ? /东港配电室/ : '旧版接线图' }).click()
      }
    }
    const prompt = page.getByRole('dialog').filter({ hasText: '当前工程有未保存的修改' })
    await change()
    await prompt.getByRole('button', { name: '继续编辑' }).click()
    await expect(prompt).toBeHidden()
    const title = page.locator('.dx-project-title')
    await expect(title).toContainText('本页旧图')
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
    expect((await draft(page)).project.name).toBe('本页旧图')

    await change()
    await expect(prompt).toBeVisible()
    await writer.bringToFront()
    await edit(writer, '其他页面最新版')
    const latest = await draft(writer)
    await closeWriter(writer)
    expect(await observedDraft(page)).toEqual(latest)
    await page.bringToFront()
    await prompt.getByRole('button', { name: '放弃修改', exact: true }).click()
    await expect(title).toContainText(action === '打开工程' ? '乙站接线图' :
      action === '打开示例' ? '东港配电室' : '未命名工程')
    await expect(title.locator('i')).not.toBeAttached()
    expect(await observedDraft(page)).toEqual(latest)
  })
}
