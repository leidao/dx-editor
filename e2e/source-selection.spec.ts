import { test, expect, download, load, station, type Page } from './fixtures'
import { createPoint, emptyProject } from '../src/monitor/model'

async function sameNames(page: Page, withPoints = false) {
  await station(page)
  const hits: string[] = []
  page.on('request', request => {
    if (request.url().includes('/test-telemetry/')) hits.push(request.url())
  })
  const project = emptyProject('同名网关校对')
  const ids = withPoints ? ['east-1', 'east-2'] : Array.from({ length: 25 }, (_, i) => 'east-' + (i + 1))
  for (const id of ids) {
    project.sources.push({
      id, name: '东侧备用', kind: 'http', intervalMs: 1000, staleMs: 4000,
      url: 'http://127.0.0.1:18080/test-telemetry/' + id
    })
    if (withPoints) project.points.push(createPoint('cabinet', id, {
      id: 'amps-' + project.points.length, key: 'in.amps', name: '电流'
    }))
  }
  if (withPoints) project.entities.push({ id: 'cabinet', name: '进线', code: 'QF1', kind: '进线柜', voltage: '10 kV', location: '' })
  await load(page, { schemaVersion: 2, project, children: [] })
  await expect(page.locator('.dx-project-title')).toContainText(project.name)
  return { hits, project }
}

for (const width of [390, 1366]) {
  test('unused source finding opens the exact row and editable address at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    const { hits, project } = await sameNames(page)
    await page.locator('.dx-status').getByRole('button').click()
    const check = page.getByRole('dialog', { name: '工程检查' })
    const rows = check.locator('.dx-findings button')
    await expect(rows).toHaveCount(25)
    const last = rows.last()
    expect.soft(await last.innerText()).toContain('east-25')
    expect.soft(await last.innerText()).toContain('HTTP')
    await expect(check).not.toContainText('test-telemetry')
    await check.getByRole('textbox', { name: '搜索检查结果' }).fill('EAST-25')
    await expect(rows).toHaveCount(1)
    await last.click()
    const manager = page.getByRole('dialog', { name: '工程数据管理' })
    const id = manager.locator('.dx-data-manager__editor-id')
    await expect(id).toHaveText('east-25')
    const row = manager.locator('tr.is-selected')
    await expect(row).toContainText('east-25')
    await expect(row).toBeInViewport({ ratio: 0.8 })
    await expect(manager.getByPlaceholder('http://127.0.0.1:8080/telemetry')).toHaveValue(project.sources[25].url)
    const search = manager.getByPlaceholder('检索名称 / 类型 / 地址')
    await search.fill('east-25')
    await expect(manager.locator('tbody tr')).toHaveCount(1)
    await expect(row).toContainText('east-25')
    const name = manager.getByPlaceholder('如 本地模拟、10kV 站控网关')
    await name.fill('东侧备用二十五')
    await manager.getByRole('button', { name: '保存修改' }).click()
    await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
    await expect(manager).toHaveCount(0)
    // A transient success message must not intercept the next toolbar action.
    const save = page.getByRole('button', { name: '保存工程', exact: true })
    expect(await save.evaluate(button => {
      const { x, y, width, height } = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    })).toBe(true)
    const saved = await download(page)
    project.sources[25].name = '东侧备用二十五'
    expect(saved.project.sources).toEqual(project.sources)
    await page.keyboard.press('Control+z')
    expect((await download(page)).project.sources[25].name).toBe('东侧备用')
    expect(hits).toEqual([])
  })
}

test('point mapping and the source filter identify equal names by id', async ({ page }) => {
  const { hits } = await sameNames(page, true)
  await page.getByRole('button', { name: '数据管理' }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await manager.getByRole('tab', { name: /测点/ }).click()
  const rows = manager.locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('east-1')
  await expect(rows.last()).toContainText('east-2')
  const label = rows.last().locator('td').nth(2)
  await expect(label).toContainText('east-2')
  expect(await label.evaluate(cell => cell.scrollWidth <= cell.clientWidth + 1)).toBe(true)
  await manager.locator('.dx-data-manager__filter-select--source').click()
  await manager.locator('.dx-data-manager__filter-select--source input').fill('east-2')
  await expect(page.locator('.ant-select-item-option')).toHaveCount(1)
  await page.locator('.ant-select-item-option').filter({ hasText: 'east-2' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('east-2')
  await expect(manager.locator('.dx-data-manager__editor-body')).toContainText('east-2')
  expect(hits).toEqual([])
})

test('the bay preview and the chosen source option agree for equal names', async ({ page }) => {
  const { hits } = await sameNames(page, true)
  await page.getByRole('button', { name: '典型间隔', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '典型间隔' })
  await dialog.getByRole('combobox', { name: '数据源' }).press('ArrowDown')
  const choices = page.locator('.ant-select-item-option')
  await expect(choices.filter({ hasText: 'east-1' })).toHaveCount(1)
  await choices.filter({ hasText: 'east-2' }).click()
  await expect(dialog.locator('.dx-bay-preview-meta')).toContainText('east-2')
  expect(hits).toEqual([])
})

for (const width of [390, 1366]) {
  test('long channel labels stay compact and the selected origin is readable at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 })
    const { project, hits } = await sameNames(page, true)
    project.name = '长网关名称及编号'
    const name = '东侧备用电力网关'.repeat(12)
    const prefix = 'gateway.' + 'Q'.repeat(116)
    for (const [i, point] of project.points.entries()) {
      const src = project.sources[i + 1]
      point.sourceId = src.id = prefix + '-0' + i
      src.name = name
    }
    await load(page, { schemaVersion: 2, project, children: [] })
    await expect(page.locator('.dx-project-title')).toContainText(project.name)
    await page.getByRole('button', { name: '数据管理' }).click()
    const manager = page.getByRole('dialog', { name: '工程数据管理' })
    await manager.getByRole('tab', { name: /测点/ }).click()
    const rows = manager.locator('tbody tr')
    await expect(rows).toHaveCount(2)
    for (const i of [0, 1]) {
      const row = rows.nth(i)
      expect(await row.evaluate(tr => tr.clientHeight)).toBeLessThan(125)
      expect(await row.innerText()).toContain('-0' + i)
      await row.click()
      const full = manager.locator('.dx-data-manager__source-full')
      await expect(full).toContainText(name)
      await expect(full).toContainText(prefix + '-0' + i)
      expect(await full.evaluate(el => el.clientWidth >= el.scrollWidth - 1)).toBe(true)
    }
    expect(hits).toEqual([])
  })
}

test('the binding picker can distinguish the same name and key and keeps the selected origin', async ({ page }) => {
  const { hits } = await sameNames(page, true)
  await page.locator('.dx-library-widget-btn', { hasText: '指示灯' }).click()
  await page.locator('.dx-inspector-tabs').getByRole('button', { name: /数据绑定/ }).click()
  const add = page.locator('.dx-binding-editor__add-bar')
  const select = add.locator('.dx-binding-editor__point-select')
  await select.click()
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown.locator('.ant-select-item-option').filter({ hasText: 'east-1' })).toHaveCount(1)
  await expect(dropdown.locator('.ant-select-item-option').filter({ hasText: 'east-2' })).toHaveCount(1)
  await select.locator('input[type="search"]').fill('east-2')
  await expect(dropdown.locator('.ant-select-item-option')).toHaveCount(1)
  await dropdown.locator('.ant-select-item-option').click()
  await add.getByRole('button', { name: '添加' }).click()
  await expect(page.locator('.dx-binding-editor__point-meta')).toContainText('east-2')
  const saved = await download(page)
  expect(saved.children[0].userData?.bindings[0].pointId).toBe('amps-1')
  expect(hits).toEqual([])
})

test('equal-name channels can be checked on the connection cards before authorizing', async ({ page }) => {
  const { hits } = await sameNames(page, true)
  await page.getByRole('button', { name: '运行预览' }).click()
  await page.getByRole('button', { name: '数据源状态', exact: true }).click()
  const external = page.locator('.dx-connection-card').filter({ hasText: '东侧备用' })
  await expect(external).toHaveCount(2)
  for (const [index, id] of ['east-1', 'east-2'].entries()) {
    const card = external.nth(index)
    await expect(card.locator('header, .dx-connection-meta').filter({ hasText: id })).toHaveCount(1)
    await card.getByRole('button', { name: '连接数据源' }).click()
    const dialog = page.getByRole('dialog', { name: '连接外部数据源' })
    await expect(dialog.locator('strong')).toContainText(id)
    await dialog.getByRole('button', { name: '取消' }).click()
  }
  expect(hits).toEqual([])
})
