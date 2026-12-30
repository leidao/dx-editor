import { test, expect, station, blank, download, load, type Page } from './fixtures'

async function openBindingTab(page: Page) {
  const tab = page.locator('.dx-inspector-tabs').getByRole('button', { name: /数据绑定/ })
  await expect(tab).toBeEnabled()
  if ((await tab.getAttribute('aria-pressed')) !== 'true') {
    await tab.click()
  }
  await expect(page.locator('.dx-binding-editor')).toBeVisible()
}

async function openLeftTab(page: Page, name: '图元库' | '图层') {
  const railBtn = page.getByRole('button', { name, exact: true })
  if ((await railBtn.getAttribute('aria-pressed')) !== 'true') {
    await railBtn.click()
  }
}

async function selectLayer(page: Page, name: string) {
  await openLeftTab(page, '图层')
  const search = page.getByLabel('筛选图层')
  await search.fill(name)
  const item = page.locator('.dx-library-layer-row', { hasText: name }).first()
  await expect(item).toBeVisible()
  await item.click()
  await search.fill('')
}

async function pickAntOption(page: Page, text: string | RegExp) {
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toBeVisible()
  const option = dropdown.locator('.ant-select-item-option').filter({ hasText: text }).first()
  await expect(option).toBeVisible()
  await option.click()
}

test('requires explicit point selection, prioritizes widget/line presets, and filters incompatible effects and points', async ({ page }) => {
  await station(page)

  // 1. Place lamp widget -> default preset: 状态变色, excludes 线路流动 & 进度条
  await page.locator('.dx-library-widget-btn', { hasText: '指示灯' }).click()
  await openBindingTab(page)
  const editor = page.locator('.dx-binding-editor')

  // Must not have any rule before user selects a point and confirms
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(0)
  const addBar = editor.locator('.dx-binding-editor__add-bar')
  await expect(addBar).toContainText('状态变色')
  const addBtn = addBar.getByRole('button', { name: '添加' })
  await expect(addBtn).toBeDisabled()

  // Verify incompatible effects (线路流动, 进度条) are excluded for lamp
  await addBar.locator('.dx-binding-editor__effect-select').click()
  const lampEffectDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(lampEffectDropdown).toContainText('状态变色')
  await expect(lampEffectDropdown).not.toContainText('线路流动')
  await expect(lampEffectDropdown).not.toContainText('进度条')
  await page.keyboard.press('Escape')

  // Select a boolean point explicitly; verify type and source are listed
  const pointSelect = addBar.locator('.dx-binding-editor__point-select')
  await pointSelect.click()
  const pointInput = pointSelect.locator('input[type="search"]')
  await pointInput.fill('qf101.closed')
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toContainText('QF101')
  await expect(dropdown).toContainText('开关')
  await expect(dropdown).toContainText('本地模拟')
  await pickAntOption(page, 'QF101')

  // Now add button is enabled; confirm adding
  await expect(addBtn).toBeEnabled()
  await addBtn.click()
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(1)
  await expect(editor.locator('.dx-binding-editor__card').first()).toContainText('状态变色')
  await expect(editor.locator('.dx-binding-editor__card').first()).toContainText('QF101')
  await expect(editor.locator('.dx-binding-editor__card').first()).toContainText('合位 / 真')

  // 2. Place progress bar widget -> default preset: 进度条, excludes 线路流动, filters out non-numeric points
  await openLeftTab(page, '图元库')
  await page.locator('.dx-library-widget-btn', { hasText: '进度' }).click()
  await openBindingTab(page)
  await expect(addBar).toContainText('进度条')
  await expect(addBtn).toBeDisabled()

  await addBar.locator('.dx-binding-editor__effect-select').click()
  const barEffectDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(barEffectDropdown).toContainText('进度条')
  await expect(barEffectDropdown).not.toContainText('线路流动')
  await page.keyboard.press('Escape')

  await pointSelect.click()
  await pointSelect.locator('input[type="search"]').fill('开关位置')
  const barPointDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(barPointDropdown.locator('.ant-select-item-option')).toHaveCount(0)
  await pointSelect.locator('input[type="search"]').fill('tr1.voltage')
  await expect(barPointDropdown).toContainText('kV')
  await expect(barPointDropdown).toContainText('数值')
  await pickAntOption(page, '线电压')
  await addBtn.click()
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(1)
  await expect(editor.locator('.dx-binding-editor__card').first()).toContainText('进度条')

  // 3. Place trend widget -> default preset: 实时数值, excludes 进度条 & 线路流动, only numeric points for trend value
  await page.locator('.dx-library-widget-btn', { hasText: '趋势' }).click()
  await openBindingTab(page)
  await expect(addBar).toContainText('实时数值')
  await expect(addBtn).toBeDisabled()

  await addBar.locator('.dx-binding-editor__effect-select').click()
  const trendEffectDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(trendEffectDropdown).toContainText('实时数值')
  await expect(trendEffectDropdown).not.toContainText('进度条')
  await expect(trendEffectDropdown).not.toContainText('线路流动')
  await page.keyboard.press('Escape')

  await pointSelect.click()
  await pointSelect.locator('input[type="search"]').fill('开关位置')
  const trendPointDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(trendPointDropdown.locator('.ant-select-item-option')).toHaveCount(0)
  await pointSelect.locator('input[type="search"]').fill('qf101.power')
  await pickAntOption(page, '有功功率')
  await addBtn.click()
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(1)

  // 4. Select busbar (Line) -> default preset: 线路流动, excludes 进度条
  await selectLayer(page, '10 kV Ⅰ段母线')
  await openBindingTab(page)
  await expect(addBar).toContainText('线路流动')
  await addBar.locator('.dx-binding-editor__effect-select').click()
  const lineEffectDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(lineEffectDropdown).toContainText('线路流动')
  await expect(lineEffectDropdown).not.toContainText('进度条')
  await page.keyboard.press('Escape')
})

test('supports dual-source device badges, preserves rules on entity change, commits prefix in one undo step, and round-trips JSON', async ({ page }) => {
  await station(page)
  await page.locator('.dx-library-widget-btn', { hasText: '数值' }).click()
  await openBindingTab(page)
  const editor = page.locator('.dx-binding-editor')
  const addBar = editor.locator('.dx-binding-editor__add-bar')

  // Associate device T01
  await editor.locator('.dx-binding-editor__entity-select').click()
  await editor.locator('.dx-binding-editor__entity-select input[type="search"]').fill('T01')
  await pickAntOption(page, 'T01')

  // Add value rule from T01 (same device)
  await addBar.locator('.dx-binding-editor__point-select').click()
  await addBar.locator('.dx-binding-editor__point-select input[type="search"]').fill('tr1.voltage')
  await pickAntOption(page, '线电压')
  await addBar.getByRole('button', { name: '添加' }).click()
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(1)

  // Edit prefix continuously, commit on Enter -> must be a single undo step
  const prefixInput = editor.getByLabel('读数前缀')
  await prefixInput.click()
  await prefixInput.type('Ua = ')
  await prefixInput.press('Enter')
  await expect(prefixInput).toHaveValue('Ua = ')

  // Undo once should revert the whole prefix in one step (not character-by-character)
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await selectLayer(page, '实时数值')
  await openBindingTab(page)
  await expect(editor.getByLabel('读数前缀')).toHaveValue('')

  // Redo once restores the prefix
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await selectLayer(page, '实时数值')
  await openBindingTab(page)
  await expect(editor.getByLabel('读数前缀')).toHaveValue('Ua = ')

  // Add second rule (状态变色) from another device QF101 -> dual source badge visible
  await addBar.locator('.dx-binding-editor__effect-select').click()
  await pickAntOption(page, '状态变色')
  await addBar.locator('.dx-binding-editor__point-select').click()
  await addBar.locator('.dx-binding-editor__point-select input[type="search"]').fill('qf101.closed')
  await pickAntOption(page, 'QF101')
  await addBar.getByRole('button', { name: '添加' }).click()
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(2)
  await expect(editor).toContainText('跨设备')
  await expect(editor).toContainText('QF101')

  // Switch associated entity to T02 -> must preserve both existing bindings
  await editor.locator('.dx-binding-editor__entity-select').click()
  await editor.locator('.dx-binding-editor__entity-select input[type="search"]').fill('T02')
  await pickAntOption(page, 'T02')
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(2)

  // Download JSON and verify IDs, widget metadata, and prefix are preserved
  const doc = await download(page)
  const widget = doc.children.find(item => item.name === '实时数值' && item.userData?.widget === 'readout')
  expect(widget).toBeTruthy()
  expect(widget?.userData.entityId).toBe('tr2')
  expect(widget?.userData.bindings).toHaveLength(2)
  expect(widget?.userData.bindings[0]).toMatchObject({ pointId: 'tr1-voltage', effect: 'value', prefix: 'Ua = ' })
  expect(widget?.userData.bindings[1]).toMatchObject({ pointId: 'qf101-closed', effect: 'color', when: 'on' })

  // Reload JSON and verify bindings remain consistent
  await load(page, doc)
  await selectLayer(page, '实时数值')
  await openBindingTab(page)
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(2)
  await expect(editor.getByLabel('读数前缀')).toHaveValue('Ua = ')
})

test('warns on imported incompatible numeric condition and allows fixing it', async ({ page }) => {
  await station(page)
  const doc = await download(page)
  doc.children.push({
    tag: 'Ellipse',
    uuid: 'imported-bad-cond',
    name: '导入异常灯',
    position: [450, 120],
    width: 24,
    height: 24,
    index: 5,
    style: { fillStyle: '#008879', strokeStyle: '#B9E4DE', lineWidth: 4 },
    userData: {
      widget: 'lamp',
      entityId: 'qf101',
      bindings: [
        {
          pointId: 'qf101-closed',
          effect: 'color',
          when: 'above',
          threshold: 5,
          activeColor: '#008879',
          inactiveColor: '#8193A7',
          speed: 1,
          prefix: '',
          reverse: false,
        },
      ],
    },
  })

  await load(page, doc)
  await selectLayer(page, '导入异常灯')
  await openBindingTab(page)

  const editor = page.locator('.dx-binding-editor')
  await expect(editor.locator('.dx-binding-editor__card')).toHaveCount(1)
  // Explicit warning about numeric condition on boolean point
  await expect(editor.locator('.dx-binding-editor__warning')).toContainText('数值测点')

  // Fix condition to 合位 / 真
  await editor.locator('.dx-binding-editor__condition-select').click()
  await pickAntOption(page, '合位 / 真')
  await expect(editor.locator('.dx-binding-editor__warning')).toHaveCount(0)
})

test('blank project can create first device and point from binding panel while preserving selection and tab', async ({ page }) => {
  await blank(page)
  await page.locator('.dx-library-widget-btn', { hasText: '数值' }).click()
  await openBindingTab(page)

  const editor = page.locator('.dx-binding-editor')
  await expect(editor.getByRole('button', { name: '新建设备' })).toBeVisible()
  await editor.getByRole('button', { name: '新建设备' }).click()

  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(manager).toBeVisible()
  // Close manager and verify selection and binding tab are preserved
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(manager).toHaveCount(0)
  await expect(page.locator('.dx-binding-editor')).toBeVisible()
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
})

test('repeated Enter commits prefixes and color codes while IME composition and Escape never commit a draft', async ({ page }) => {
  await station(page)
  await selectLayer(page, '10.46')
  await openBindingTab(page)
  const editor = page.locator('.dx-binding-editor')
  const prefix = editor.getByLabel('读数前缀')
  const color = editor.getByLabel('读数颜色色值')
  await prefix.fill('首版')
  await prefix.press('Enter')
  await expect(prefix).not.toBeFocused()
  await prefix.fill('主变 U = ')
  await prefix.press('Enter')
  await expect(prefix).not.toBeFocused({ timeout: 900 })
  for (const value of ['#0A9A66', '#1767DD']) {
    await color.fill(value)
    await color.press('Enter')
    await expect(color).not.toBeFocused({ timeout: 900 })
  }
  await prefix.fill('不要提交')
  await prefix.evaluate(target => target.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, isComposing: true
  })))
  await expect(prefix).toBeFocused()
  await prefix.press('Escape')
  await expect(prefix).toHaveValue('主变 U = ')
  const doc = await download(page)
  const label = doc.children.find(item => item.uuid === 'label-tr1-voltage')!
  expect(label.userData.bindings[0]).toMatchObject({ prefix: '主变 U = ', activeColor: '#1767DD' })
})

test('editing a bound switch into a number keeps the rule and opens the exact condition from preflight', async ({ page }) => {
  await station(page)
  const doc = await download(page)
  doc.project.entities = doc.project.entities.filter(entity => entity.id === 'qf101')
  doc.project.points = doc.project.points.filter(point => point.id === 'qf101-closed')
  doc.children = [{
    tag: 'Ellipse', uuid: 'lamp', name: '负载指示灯', position: [320, 160], width: 36, height: 36,
    style: { fillStyle: '#008879' }, userData: { widget: 'lamp', entityId: 'qf101', bindings: [{
      pointId: 'qf101-closed', effect: 'color', when: 'on', threshold: 0,
      activeColor: '#008879', inactiveColor: '#8193A7', speed: 1, prefix: '', reverse: false
    }] }
  }]
  await load(page, doc)
  await selectLayer(page, '负载指示灯')
  await openBindingTab(page)
  const editor = page.locator('.dx-binding-editor')
  await editor.getByRole('button', { name: /查看测点 .*开关位置/ }).click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await manager.getByText('数值（遥测）', { exact: true }).click()
  await manager.getByRole('button', { name: '保存修改' }).click()
  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(manager).toBeHidden()
  const modified = await download(page)
  expect(modified.project.points[0]).toMatchObject({ id: 'qf101-closed', type: 'number' })
  expect(modified.children[0].userData.bindings[0].when).toBe('on')
  await expect(editor.locator('.dx-binding-editor__warning')).toContainText('数值测点')
  await page.locator('.dx-status').getByRole('button').click()
  const dialog = page.getByRole('dialog', { name: '工程检查' })
  const finding = dialog.locator('.dx-findings button').filter({ hasText: '开关条件' })
  await expect(finding).toContainText(/配置异常.*数值测点/)
  await finding.click()
  await expect(dialog).toBeHidden()
  await editor.locator('.dx-binding-editor__condition-select').click()
  await pickAntOption(page, '正值')
  await expect(editor.locator('.dx-binding-editor__warning')).toHaveCount(0)
  await expect(page.locator('.dx-status')).toContainText('检查通过')
  expect((await download(page)).children[0].userData.bindings[0].when).toBe('positive')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  expect(await download(page)).toEqual(modified)
})
