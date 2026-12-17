import { download, expect, load, station, test, type Page } from './fixtures'
import { createBinding, createPoint } from '../src/monitor/model'

async function inspectionProject(page: Page) {
  await station(page)
  const drawing = await download(page)
  const point = createPoint('tr1', 'sim', { id: 'amps', name: '进线电流', key: 'Bay01.' + 'segment'.repeat(24) + '.amps' })
  drawing.project.points.push(point)
  const symbol = drawing.children.find(node => node.tag === 'Img')!
  drawing.children.push(
    ...Array.from({ length: 300 }, (_, i) => ({
      tag: 'Line', uuid: 'open-' + i, name: '导线', position: [i + 1, 48], points: [[0, 0], [10, 0]]
    })),
    { tag: 'Group', uuid: 'outer', name: '开关室', visible: false, position: [400, 200], children: [
      { tag: 'Group', uuid: 'inner', name: '备用间隔', locked: true, children: [
        { tag: 'Ellipse', uuid: 'lamp', name: '指示灯', width: 20, height: 20, position: [-18, 24], userData: { widget: 'lamp' } }
      ] }
    ] },
    { ...symbol, name: '备用符号', uuid: 'decoration', userData: {} },
    { tag: 'Rect', uuid: 'signal', name: '进线监视', width: 32, height: 32, position: [50, 90],
      userData: { entityId: 'qf101', bindings: [createBinding(point.id, 'visible'), createBinding(point.id, 'blink')] } }
  )
  await load(page, drawing)
  await expect(page.locator('.dx-status')).toContainText('303 项待检查')
}

async function openCheck(page: Page) {
  await page.locator('.dx-status').getByRole('button').click()
  const dialog = page.getByRole('dialog', { name: '工程检查' })
  await expect(dialog).toBeVisible()
  return dialog
}

test('the sample has no findings or unnecessary filters', async ({ page }) => {
  await station(page)
  const dialog = await openCheck(page)
  await expect(dialog).toContainText('67 个图形')
  await expect(dialog).toContainText('未发现配置问题')
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
})

for (const width of [390, 1366]) {
  test(`preflight ranks, filters and jumps to the final page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 780 : 768 })
    await inspectionProject(page)
    const dialog = await openCheck(page)
    const rows = dialog.locator('.dx-findings button')
    const levels = dialog.getByRole('group', { name: '按等级筛选' })
    const search = dialog.getByRole('textbox', { name: '搜索检查结果' })
    const last = dialog.locator('.ant-pagination-item-7')
    await expect(rows).toHaveCount(50)
    await expect(rows.first()).toContainText(/配置异常.*进线监视.*越限/)
    await expect(rows.nth(1)).toContainText('局部 (1, 48)')
    await expect(rows.nth(2)).toContainText('局部 (2, 48)')
    await expect(search).toBeInViewport({ ratio: 1 })
    await expect(last).toBeInViewport({ ratio: 1 })
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(await rows.first().evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)

    await last.click()
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toContainText('局部 (300, 48)')
    await expect(rows.last()).toContainText('静态符号')
    await levels.getByRole('button', { name: /待完善/ }).click()
    await expect(dialog).toContainText('匹配 301 / 共 303 项')
    await expect(rows.first()).toContainText('局部 (1, 48)')
    await last.click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('开关室 / 备用间隔')
    await expect(rows.first()).toContainText('局部 (-18, 24)')
    await expect(rows.first()).toContainText(/开关室.*隐藏.*备用间隔.*锁定/)
    await search.fill('未连接')
    await expect(dialog).toContainText('匹配 300 / 共 303 项')
    await expect(rows.first()).toContainText('局部 (1, 48)')
    await search.fill('不存在的名称')
    await expect(dialog).toContainText('匹配 0 / 共 303 项')
    await expect(dialog).toContainText('没有匹配')
    await expect(rows).toHaveCount(0)
    await levels.getByRole('button', { name: /全部/ }).click()
    for (const keyword of ['qf101', '1 号主变', 'BAY01.segment', '进线监视', '越限']) {
      await search.fill(keyword)
      await expect(rows).toHaveCount(1)
      await expect(rows.first()).toContainText('进线监视')
    }
    await rows.first().click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
    await expect(page.getByRole('button', { name: /数据绑定/ })).toHaveAttribute('aria-pressed', 'true')
    const alert = page.locator('.dx-binding-editor__card.is-open')
    await expect(alert).toContainText('进线电流')
    await expect(alert).toContainText('闪烁提示')
    await expect(alert.getByRole('button', { name: '去点表设置限值' })).toBeInViewport()
    await alert.getByRole('button', { name: '去点表设置限值' }).click()
    const manager = page.getByRole('dialog', { name: '工程数据管理' })
    await expect(manager.locator('tr.is-selected')).toContainText('进线电流')
  })
}

test('locating a restricted nested shape preserves its ancestors and the saved drawing', async ({ page }) => {
  await inspectionProject(page)
  const before = await download(page)
  const dialog = await openCheck(page)
  await dialog.getByRole('textbox', { name: '搜索检查结果' }).fill('开关室/备用间隔')
  await dialog.locator('.dx-findings button').click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('未选择图形')
  await expect(page.getByRole('tab', { name: '图层' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('status', { name: '图层定位' })).toContainText('开关室')
  const layer = (name: string) => page.getByRole('treeitem').filter({ hasText: name }).last()
  await expect(layer('开关室')).toBeInViewport()
  await expect(layer('开关室')).toHaveAttribute('aria-current', 'true')
  expect(await download(page)).toEqual(before)
  await layer('开关室').getByRole('button', { name: '显示', exact: true }).click()
  await expect(layer('备用间隔')).toHaveAttribute('aria-current', 'true')
  await layer('备用间隔').getByRole('button', { name: '解锁', exact: true }).click()
  await page.getByRole('button', { name: '定位图形', exact: true }).click()
  await expect(page.getByRole('button', { name: /数据绑定/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect(await download(page)).toEqual(before)
})

test('narrow preflight expands the blocked layer path despite previous search and collapse', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await inspectionProject(page)
  await page.getByRole('button', { name: '图元库' }).click()
  await page.getByRole('tab', { name: '图层' }).click()
  await page.locator('.dx-library-toolbar').getByRole('button', { name: '折叠', exact: true }).click()
  await page.getByLabel('筛选图层').fill('母联')
  await page.getByRole('button', { name: '图元库' }).click()
  const dialog = await openCheck(page)
  await dialog.getByRole('textbox', { name: '搜索检查结果' }).fill('备用间隔')
  await dialog.locator('.dx-findings button').click()
  const current = page.locator('.dx-library-layer-row[aria-current=true]')
  await expect(current).toHaveCount(1)
  await expect(current).toContainText('开关室')
  await expect(current).toBeInViewport({ ratio: 0.9 })
  await expect(page.getByRole('treeitem').filter({ hasText: '指示灯' })).toBeVisible()
  await expect(page.getByLabel('筛选图层')).toHaveValue('')
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)
})
