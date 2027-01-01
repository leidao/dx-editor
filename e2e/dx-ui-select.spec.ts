import path from 'node:path'
import { test, expect, blank, openEditor, openEngineeringMenu, expectDrawing, load, type Page } from './fixtures'

async function openSelectDropdown(page: Page, scope: Page | ReturnType<Page['locator']>, ariaLabel: string) {
  const selector = scope
    .getByRole('combobox', { name: ariaLabel })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await selector.click()
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toBeVisible()
  return dropdown
}

test('全仓零原生 select/datalist、图元制作器 AutoComplete/Select 焦点隔离与四视口零重叠、双主题下拉菜单一致性', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // 加载 6 个跨行业两级分类示例包，便于测试真实两级分类下拉过滤、点选与自由输入
  const personalSection = page.locator('section[aria-label="我的图元"]')
  await personalSection.getByTestId('load-starter-symbol-pack').click()
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(6)

  await personalSection.getByTestId('library-create-symbol-btn').click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()

  // 确认制作器与主工作台 DOM 中 0 原生 <select> / <datalist>
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)

  // 1) 点开「所属分类」AutoComplete：浮层层级高于 Modal (>=1050)、白日宣纸底色、列出全部已有分类
  const catInput = makerModal.getByLabel('图元分类')
  await catInput.click()
  const catDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(catDropdown).toBeVisible()

  const lightPopupMeta = await catDropdown.evaluate(el => {
    const cs = getComputedStyle(el)
    const modalWrap = document.querySelector('.ant-modal-wrap') as HTMLElement
    const modalZ = Number.parseInt(getComputedStyle(modalWrap).zIndex || '1000', 10)
    const popupZ = Number.parseInt(cs.zIndex || '0', 10)
    const rect = el.getBoundingClientRect()
    return {
      bg: cs.backgroundColor,
      popupZ,
      modalZ,
      optionCount: el.querySelectorAll('.ant-select-item-option').length,
      inViewport: rect.top >= 0 && rect.bottom <= window.innerHeight && rect.left >= 0 && rect.right <= window.innerWidth
    }
  })
  expect(lightPopupMeta.popupZ).toBeGreaterThan(lightPopupMeta.modalZ)
  expect(lightPopupMeta.optionCount).toBeGreaterThanOrEqual(7)
  expect(lightPopupMeta.inViewport).toBe(true)

  // 2) 按 Escape 优先关闭下拉菜单，不误关弹窗且不清空已填分类值
  await page.keyboard.press('Escape')
  await expect(catDropdown).toBeHidden()
  await expect(makerModal).toBeVisible()
  await expect(catInput).toHaveValue('我的图元')

  // 3) 输入过滤匹配 + 下拉点选 + 自由输入新分类 + 焦点隔离（Space / Backspace 不误删/旋转舞台端口）
  await catInput.click()
  await catInput.fill('暖通')
  await expect(catDropdown).toBeVisible()
  expect(await catDropdown.locator('.ant-select-item-option').count()).toBe(1)
  await catDropdown.locator('.ant-select-item-option').first().click()
  await expect(catInput).toHaveValue(/暖通\//)

  await catInput.fill('热控系统/气动阀 ')
  await page.keyboard.press('Backspace')
  await expect(catInput).toHaveValue('热控系统/气动阀')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(2)
  await expect(makerModal.locator('.dx-sym-port-row').nth(0).locator('.dx-sym-dir-select')).toHaveAttribute(
    'data-value',
    'left'
  )

  // 4) 端口表方向 Antd Select 切换方向 + 1440×900 / 1280×800 / 1024×800 / 390×844 四视口零重叠零溢出
  const dirDropdown = await openSelectDropdown(
    page,
    makerModal.locator('.dx-sym-port-row').first(),
    '端口 1 方向'
  )
  await dirDropdown.locator('.ant-select-item-option-content').getByText('向上 ↑', { exact: true }).click()
  await expect(makerModal.locator('.dx-sym-port-row').nth(0).locator('.dx-sym-dir-select')).toHaveAttribute(
    'data-value',
    'up'
  )
  await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')).toHaveCount(0)

  for (const [vw, vh, minGap] of [
    [1440, 900, 4],
    [1280, 800, 4],
    [1024, 800, 4],
    [390, 844, 4]
  ] as const) {
    await page.setViewportSize({ width: vw, height: vh })
    const rowMetrics = await makerModal.locator('.dx-sym-port-row').first().evaluate(row => {
      const nameRect = (row.querySelector('input.dx-sym-native-input:not(.is-num)') as HTMLElement).getBoundingClientRect()
      const dirRect = (row.querySelector('.dx-sym-dir-select') as HTMLElement).getBoundingClientRect()
      const pctRect = (row.querySelector('input.dx-sym-native-input.is-num') as HTMLElement).getBoundingClientRect()
      const delRect = (row.querySelector('button.dx-sym-port-del') as HTMLElement).getBoundingClientRect()
      return {
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        gaps: [dirRect.left - nameRect.right, pctRect.left - dirRect.right, delRect.left - pctRect.right],
        heights: [nameRect.height, dirRect.height, pctRect.height]
      }
    })
    expect(rowMetrics.docOverflow, `${vw}x${vh} zero horizontal overflow`).toBeLessThanOrEqual(1)
    for (const g of rowMetrics.gaps) {
      expect(g, `${vw}x${vh} port row zero overlap`).toBeGreaterThanOrEqual(minGap)
    }
    expect(Math.abs(rowMetrics.heights[0] - rowMetrics.heights[1])).toBeLessThanOrEqual(1)
  }

  // 关闭弹窗（有改动先确认放弃修改）
  await page.setViewportSize({ width: 1440, height: 900 })
  await makerModal.locator('.ant-modal-close').click()
  await makerModal.getByRole('button', { name: '放弃修改' }).click()
  await expect(makerModal).toHaveCount(0)

  // 5) 切换深黛玄墨暗色主题：验证 AutoComplete 下拉浮层同步切换为暗色背景（严禁白底气泡）
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await personalSection.getByTestId('library-create-symbol-btn').click()
  await expect(makerModal).toBeVisible()
  await makerModal.getByLabel('图元分类').click()
  const darkCatDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(darkCatDropdown).toBeVisible()
  const darkRgb = await darkCatDropdown.evaluate(el => {
    const m = getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) ?? [255, 255, 255]
    return m.slice(0, 3)
  })
  // 深黛暗色 colorBgElevated (#162624 -> rgb(22, 38, 36))，各通道严格 < 60
  expect(Math.max(...darkRgb)).toBeLessThan(60)
  // 第 1 次 Escape 仅收起下拉，第 2 次 Escape 关闭无脏改动的弹窗
  await page.keyboard.press('Escape')
  await expect(darkCatDropdown).toBeHidden()
  await expect(makerModal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(makerModal).toHaveCount(0)
})

test('独立 ?mode=viewer 三大示范工程暗色主题下拉菜单一致性、分区查看动作复位与回放条响应式高度', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('./?mode=viewer#chengjiang')
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  // 确保切至暗色主题
  if ((await page.locator('html').getAttribute('data-theme')) !== 'dark') {
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)

  // 1) 「分区查看」暗色下拉背景校验 + 选完触发视野定位并自动复位「分区查看」占位文案
  const areaDropdown = await openSelectDropdown(page, run, '分区查看')
  const viewerDarkRgb = await areaDropdown.evaluate(el => {
    const m = getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) ?? [255, 255, 255]
    return m.slice(0, 3)
  })
  expect(Math.max(...viewerDarkRgb)).toBeLessThan(60)
  await areaDropdown.locator('.ant-select-item-option-content').getByText('全站统计', { exact: true }).click()
  await expect(run.locator('.dx-study-select .ant-select-selection-placeholder')).toHaveText('分区查看')

  // 2) 开启故障回放：验证桌面回放条高度 <= 48px、暗色剧本下拉菜单一致，且 390×844 双行不挤爆
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  const pbBar = run.getByTestId('playback-bar')
  await expect(pbBar).toBeVisible()
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)
  const desktopPbBox = (await pbBar.locator('.dx-playback-bar').boundingBox())!
  expect(desktopPbBox.height).toBeLessThanOrEqual(48)

  const scriptDropdown = await openSelectDropdown(page, pbBar, '切换回放剧本')
  const pbDarkRgb = await scriptDropdown.evaluate(el => {
    const m = getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) ?? [255, 255, 255]
    return m.slice(0, 3)
  })
  expect(Math.max(...pbDarkRgb)).toBeLessThan(60)
  await page.keyboard.press('Escape')
  await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  const mobilePbMetrics = await page.evaluate(() => ({
    docScrollW: document.documentElement.scrollWidth,
    barHeight: document.querySelector('.dx-playback-bar')!.getBoundingClientRect().height
  }))
  expect(mobilePbMetrics.docScrollW).toBeLessThanOrEqual(390)
  expect(mobilePbMetrics.barHeight).toBeLessThanOrEqual(96)

  // 3) 智慧换热站与长洲节点地图预览工况栏同样 0 原生 <select>
  await page.setViewportSize({ width: 760, height: 800 })
  await page.goto('about:blank')
  await page.goto('./?mode=viewer#heatstation')
  await expect(page.getByRole('region', { name: '智慧换热站工况与视角切换' })).toBeVisible()
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)
  const heatDropdown = await openSelectDropdown(page, page, '选择换热站工况')
  await heatDropdown.locator('.ant-select-item-option-content').getByText('极寒满负荷', { exact: true }).click()

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('about:blank')
  await page.goto('./?mode=viewer#nodemap')
  await expect(page.getByRole('region', { name: '长洲电网运行工况' })).toBeVisible()
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)
})

test('右侧检查器「动效触发条件」与「追踪起始端口」Antd Select 交互及零原生 select 校验', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /10 kV 馈线/ }).click()
  await expect(page.locator('.dx-project-title')).toContainText('馈线')

  // 1) 选中多端口电流互感器并开启接线追踪，切换「追踪起始端口」到端口 2
  const layerBtn = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') {
    await layerBtn.click()
  }
  await page.getByLabel('筛选图层').fill('TA112 · 电流互感器')
  await page.locator('.dx-library-layer-row', { hasText: 'TA112 · 电流互感器' }).first().click()
  await page.getByRole('button', { name: '追踪接线', exact: true }).click()
  const traceInfo = page.getByRole('region', { name: '接线追踪结果' })
  await expect(traceInfo).toContainText('1 条导线')
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)

  const tracePortDropdown = await openSelectDropdown(page, page, '追踪起始端口')
  await tracePortDropdown.locator('.ant-select-item-option-content').getByText('端口 2', { exact: true }).click()
  await expect(traceInfo).toContainText('3 条导线')
  await expect(traceInfo).toContainText('熔断器')

  // 2) 切到「动效」面板，验证「动效触发条件」Antd Select 切换为「大于阈值」后自动展示阈值输入框
  await load(page, {
    children: [
      {
        name: '储能支路',
        tag: 'Line',
        uuid: 'wire-motion-select',
        points: [[0, 0], [180, 0]],
        position: [0, 0],
        style: { strokeStyle: '#254f82', lineWidth: 3.5 },
        userData: { role: 'wire' }
      }
    ]
  })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await page.keyboard.press('Control+a')
  await page.getByRole('button', { name: '动效', exact: true }).click()
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)

  const whenDropdown = await openSelectDropdown(page, page, '动效触发条件')
  await whenDropdown.locator('.ant-select-item-option-content').getByText('大于阈值', { exact: true }).click()
  await expect(page.getByLabel('动效阈值')).toBeVisible()
})

const shotsDir = process.env.DX_UI_SELECT_SHOTS_DIR
if (shotsDir) {
  test('采集 3 张亮/暗双主题 Antd AutoComplete & Select 实拍验收截图', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await blank(page)

    const personalSection = page.locator('section[aria-label="我的图元"]')
    await personalSection.getByTestId('load-starter-symbol-pack').click()
    await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(6)
    // 等待顶部轻提示消退以保持截图干净
    await page.waitForTimeout(2400)

    await personalSection.getByTestId('library-create-symbol-btn').click()
    const makerModal = page.locator('.dx-symbol-maker-modal')
    await expect(makerModal).toBeVisible()
    await makerModal.getByRole('button', { name: '底板 工业阀门' }).click()
    await makerModal.getByLabel('图元分类').click()
    await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()).toBeVisible()
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(shotsDir, 'ui-select-maker-light.png'),
      animations: 'disabled'
    })

    // 切至深黛玄墨暗色主题拍摄图元制作器下拉菜单
    await page.keyboard.press('Escape')
    await makerModal.locator('.ant-modal-close').click()
    const discardBtn = makerModal.getByRole('button', { name: '放弃修改' })
    if ((await discardBtn.count()) > 0) {
      await discardBtn.click()
    }
    await expect(makerModal).toHaveCount(0)

    await page.getByRole('button', { name: '切换暗色主题' }).click()
    await personalSection.getByTestId('library-create-symbol-btn').click()
    await expect(makerModal).toBeVisible()
    await makerModal.getByRole('button', { name: '底板 工业阀门' }).click()
    await makerModal.getByLabel('图元分类').click()
    await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()).toBeVisible()
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(shotsDir, 'ui-select-maker-dark.png'),
      animations: 'disabled'
    })

    // 暗色运行预览（澄江站）：开启故障回放条并点开顶栏「分区查看」下拉菜单确认深色主题完全一致且不遮挡
    await page.keyboard.press('Escape')
    await makerModal.locator('.ant-modal-close').click()
    if ((await makerModal.getByRole('button', { name: '放弃修改' }).count()) > 0) {
      await makerModal.getByRole('button', { name: '放弃修改' }).click()
    }
    await openEditor(page)
    await page.getByRole('button', { name: '运行预览' }).click()
    const run = page.getByRole('dialog', { name: '运行预览' })
    await expect(run).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    if ((await page.locator('html').getAttribute('data-theme')) !== 'dark') {
      await run.getByTestId('preview-more-menu').click()
      await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
    await expect(run.getByTestId('playback-bar')).toBeVisible()
    await openSelectDropdown(page, run, '分区查看')
    await page.waitForTimeout(200)
    await page.screenshot({
      path: path.join(shotsDir, 'ui-select-preview-studybar-dark.png'),
      animations: 'disabled'
    })
  })
}
