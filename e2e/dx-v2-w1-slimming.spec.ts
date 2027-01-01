import path from 'node:path'
import { blank, expect, expectDrawing, openEditor, station, test } from './fixtures'

test('编辑态左侧「我的图元」空态压缩至 ~36px 单行（<= 44px）并支持一键导入示例', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  const personalSection = page.locator('section[aria-label="我的图元"]')
  const emptyGuide = personalSection.getByTestId('custom-symbol-empty-guide')
  await expect(emptyGuide).toBeVisible()
  await expect(emptyGuide).toContainText('暂无自造图元')

  const box = (await emptyGuide.boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(30)
  expect(box.height).toBeLessThanOrEqual(44)

  const importStarterBtn = emptyGuide.getByTestId('load-starter-symbol-pack')
  await expect(importStarterBtn).toHaveText('导入示例')
  await importStarterBtn.click()

  await expect(emptyGuide).toHaveCount(0)
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(6)
  await expect(personalSection.getByRole('button', { name: '导出图元包' })).toBeEnabled()
})

test('运行预览顶栏 5 主入口瘦身：拓扑仿真动态显隐、演练互斥切换、监控抽屉双分页、更多菜单条件 2.5D、状态栏灰字时钟与 390 窄屏零溢出', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const header = run.locator('.dx-run-header')
  // 顶栏移除旧居中模式槽与常驻时钟胶囊，仅保留 5 主入口 + 右侧更多菜单
  await expect(header.locator('.dx-run-mode-bar')).toHaveCount(0)
  await expect(header.locator('time')).toHaveCount(0)
  await expect(header.getByRole('button', { name: '返回编辑' })).toBeVisible()
  await expect(header.getByTestId('topology-sim-toggle')).toBeVisible()
  await expect(header.getByTestId('drill-menu-trigger')).toBeVisible()
  await expect(header.getByTestId('preview-search-btn')).toBeVisible()
  await expect(header.getByTestId('monitor-drawer-toggle')).toBeVisible()
  await expect(header.getByTestId('preview-more-menu')).toBeVisible()

  // 常驻时钟降级至底部状态栏末尾灰字显示
  const footerClock = run.locator('.dx-run-footer').getByTestId('status-bar-clock')
  await expect(footerClock).toBeVisible()
  await expect(footerClock).toHaveText(/^\d{2}:\d{2}:\d{2}$/)

  // 1) 拓扑仿真关闭态：五防与重置完全隐藏；开启后动态露出五防与重置；再次关闭完全隐藏
  await expect(header.getByTestId('five-prevention-toggle')).toHaveCount(0)
  await expect(header.getByTestId('topology-sim-reset')).toHaveCount(0)

  await header.getByTestId('topology-sim-toggle').click()
  await expect(header.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(header.getByTestId('five-prevention-toggle')).toBeVisible()
  await expect(header.getByTestId('topology-sim-reset')).toBeVisible()
  await expect(header.getByTestId('topology-sim-reset')).toBeDisabled()

  await header.getByTestId('topology-sim-toggle').click()
  await expect(header.getByTestId('five-prevention-toggle')).toHaveCount(0)
  await expect(header.getByTestId('topology-sim-reset')).toHaveCount(0)

  // 2) 「演练 ▾」合并下拉：故障回放与操作票互斥切换并在按钮上标示激活态
  const drillTrigger = header.getByTestId('drill-menu-trigger')
  await drillTrigger.click()
  await page.getByTestId('playback-toggle').click()
  await expect(run.getByTestId('playback-bar')).toBeVisible()
  await expect(drillTrigger).toHaveClass(/is-active/)
  await expect(drillTrigger.getByTestId('playback-header-badge')).toContainText('T+0s')

  // 演练中切到「操作票」：自动关闭故障回放，开启操作票面板并标示「操作票」激活态
  await drillTrigger.click()
  await page.getByTestId('switching-ticket-toggle').click()
  await expect(run.getByTestId('playback-bar')).toHaveCount(0)
  await expect(drillTrigger.getByTestId('drill-ticket-badge')).toHaveText('操作票')
  await expect(run.getByTestId('switching-ticket-panel')).toBeVisible()

  // 再次点选「操作票」关闭演练并恢复初始状态
  await drillTrigger.click()
  await page.getByTestId('switching-ticket-toggle').click()
  await expect(run.getByTestId('switching-ticket-panel')).toHaveCount(0)
  await expect(drillTrigger).not.toHaveClass(/is-active/)

  // 3) 「监控抽屉」双分页（实时测点与告警 / 数据源状态）与顶栏告警红点计数
  const drawer = run.locator('aside.dx-live')
  await expect(drawer).toBeVisible()
  await expect(drawer.getByTestId('drawer-tab-telemetry-alarms')).toHaveAttribute('aria-pressed', 'true')
  await expect(drawer.getByTestId('drawer-tab-sources')).toHaveAttribute('aria-pressed', 'false')

  await drawer.getByTestId('drawer-tab-sources').click()
  await expect(drawer.getByTestId('drawer-tab-sources')).toHaveAttribute('aria-pressed', 'true')
  await expect(drawer.getByTestId('drawer-source-summary')).toContainText('本地模拟')

  // 切到东港配电室模拟一次越限告警，核对顶栏监控抽屉红点计数与无 2.5D 工程隐藏 2.5D 菜单项
  // 先在澄江站核实「⋯」菜单包含 2.5D 视图、主题切换、导出运行记录、显示设置、全屏
  await header.getByTestId('preview-more-menu').click()
  await expect(page.getByRole('menuitem', { name: '切换暗色主题' })).toBeVisible()
  await expect(page.getByTestId('more-export-records')).toBeVisible()
  await expect(page.getByTestId('more-display-settings')).toBeVisible()
  await expect(page.getByTestId('more-fullscreen')).toBeVisible()
  await expect(page.getByTestId('more-toggle-25d')).toHaveText('2.5D 视图')

  // 点击显示设置弹窗并关闭
  await page.getByTestId('more-display-settings').click()
  const settingsDialog = page.getByRole('dialog', { name: '显示设置' })
  await expect(settingsDialog).toBeVisible()
  await settingsDialog.getByRole('button', { name: '完成' }).click()
  await expect(settingsDialog).toBeHidden()

  // 点击 ⋯ -> 2.5D 视图切换至 2.5D 轴测视图
  await header.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-toggle-25d').click()
  await expect(run.getByRole('button', { name: '2.5D 轴测变电站' })).toHaveAttribute('aria-pressed', 'true')
  await header.getByTestId('preview-more-menu').click()
  await expect(page.getByTestId('more-toggle-25d')).toHaveText('切回 2D 视图')
  await page.getByTestId('more-toggle-25d').click()
  await expect(run.getByRole('button', { name: '2D 一次接线' })).toHaveAttribute('aria-pressed', 'true')

  // 4) 手机 390×844 视口（含开启拓扑仿真露出五防+重置的高密度态）零换行、零横向溢出
  await header.getByTestId('topology-sim-toggle').click()
  await page.setViewportSize({ width: 390, height: 844 })
  const mobileLayout = await page.evaluate(() => {
    const hdr = document.querySelector('.dx-run-header') as HTMLElement
    const ftr = document.querySelector('.dx-run-footer') as HTMLElement
    const clk = document.querySelector('[data-testid="status-bar-clock"]') as HTMLElement
    return {
      docScrollW: document.documentElement.scrollWidth,
      hdrClientW: hdr.clientWidth,
      hdrScrollW: hdr.scrollWidth,
      hdrHeight: hdr.getBoundingClientRect().height,
      ftrClientW: ftr.clientWidth,
      ftrScrollW: ftr.scrollWidth,
      clockVisible: Boolean(clk && clk.getBoundingClientRect().width > 30)
    }
  })
  expect(mobileLayout.docScrollW).toBeLessThanOrEqual(390)
  expect(mobileLayout.hdrScrollW).toBeLessThanOrEqual(mobileLayout.hdrClientW + 1)
  expect(mobileLayout.hdrHeight).toBeLessThanOrEqual(42)
  expect(mobileLayout.ftrScrollW).toBeLessThanOrEqual(mobileLayout.ftrClientW + 1)
  expect(mobileLayout.clockVisible).toBe(true)

  // 5) 东港配电室（无 2.5D 视图）验证隐藏 2.5D 菜单项 + 告警红点联动
  await page.setViewportSize({ width: 1440, height: 900 })
  await header.getByRole('button', { name: '返回编辑' }).click()
  await station(page)
  await page.getByRole('button', { name: '运行预览' }).click()

  await run.locator('.dx-run-header').getByTestId('preview-more-menu').click()
  await expect(page.getByTestId('more-export-records')).toBeVisible()
  await expect(page.getByTestId('more-toggle-25d')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await expect(run.getByTestId('monitor-alarm-badge')).toHaveCount(0)
  const voltage = run.locator('[data-point-id="tr1-voltage"]')
  await voltage.locator('.dx-signal-row').click()
  await voltage.getByLabel('模拟值 线电压').fill('11.5')
  await voltage.getByRole('button', { name: '应用' }).click()
  await expect(run.getByTestId('monitor-alarm-badge')).toHaveText('1')

  // 6) 独立查看器 ?mode=viewer 模式：显示工程名，不渲染无效「返回编辑」按钮
  await page.goto('./?mode=viewer#chengjiang')
  const viewerRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerRun.locator('.dx-run-title')).toContainText('澄江枢纽站')
  await expect(viewerRun.getByRole('button', { name: '返回编辑' })).toHaveCount(0)
})

const shotsDir = process.env.DX_V2_W1_SHOTS_DIR
if (shotsDir) {
  test('DX-V2-W1 四张界面瘦身实拍截图留档', async ({ page }) => {
    // 1. v2-w1-editor-empty-symbols-light.png（1440×900 亮色编辑态，展示左侧「我的图元」~36px 单行空态）
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await expect(page.getByTestId('custom-symbol-empty-guide')).toBeVisible()
    await page.waitForTimeout(200)
    await page.screenshot({
      path: path.join(shotsDir, 'v2-w1-editor-empty-symbols-light.png'),
      animations: 'disabled'
    })

    // 2. v2-w1-preview-topbar-light.png（1440×900 亮色，展示清爽 5 入口顶栏与底部状态栏时钟）
    await page.getByRole('button', { name: '运行预览' }).click()
    const run = page.getByRole('dialog', { name: '运行预览' })
    await expect(run).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    await expect(run.getByTestId('status-bar-clock')).toBeVisible()
    await page.waitForTimeout(220)
    await page.screenshot({
      path: path.join(shotsDir, 'v2-w1-preview-topbar-light.png'),
      animations: 'disabled'
    })

    // 3. v2-w1-preview-topbar-sim-dark.png（1440×900 暗色，开启拓扑仿真露出五防/重置 + 展开「演练 ▾」与右侧监控抽屉）
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await run.getByTestId('topology-sim-toggle').click()
    await expect(run.getByTestId('five-prevention-toggle')).toBeVisible()
    await expect(run.getByTestId('topology-sim-reset')).toBeVisible()
    await run.getByTestId('drill-menu-trigger').click()
    await expect(page.getByTestId('playback-toggle')).toBeVisible()
    await page.waitForTimeout(220)
    await page.screenshot({
      path: path.join(shotsDir, 'v2-w1-preview-topbar-sim-dark.png'),
      animations: 'disabled'
    })

    // 切回亮色，关闭下拉与拓扑仿真，实拍 390×844 移动端预览顶栏与状态栏
    await page.keyboard.press('Escape')
    await run.getByTestId('topology-sim-toggle').click()
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    // 4. v2-w1-preview-mobile-390.png（390×844 移动端预览顶栏与状态栏）
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(run.locator('aside.dx-live')).toHaveCount(0)
    await run.getByRole('button', { name: '适合窗口' }).click()
    await page.waitForTimeout(220)
    await page.screenshot({
      path: path.join(shotsDir, 'v2-w1-preview-mobile-390.png'),
      animations: 'disabled'
    })
  })
}
