import path from 'node:path'
import {
  blank,
  download,
  expect,
  expectDrawing,
  openEditor,
  openEngineeringMenu,
  test,
  type Page
} from './fixtures'

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  const aRight = a.x + a.width
  const aBottom = a.y + a.height
  const bRight = b.x + b.width
  const bBottom = b.y + b.height
  return (
    Math.max(0, Math.min(aRight, bRight) - Math.max(a.x, b.x)) > 1 &&
    Math.max(0, Math.min(aBottom, bBottom) - Math.max(a.y, b.y)) > 1
  )
}

async function computeContrast(page: Page, selector: string): Promise<number> {
  return page.locator(selector).first().evaluate((el: Element) => {
    const parseRgba = (raw: string): [number, number, number, number] => {
      const nums = raw.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 1]
      return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums.length >= 4 ? (nums[3] ?? 1) : 1]
    }
    const blend = (
      fg: [number, number, number, number],
      bg: [number, number, number]
    ): [number, number, number] => {
      const a = fg[3]
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a)
      ]
    }
    const layers: Array<[number, number, number, number]> = []
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      const bg = parseRgba(getComputedStyle(cur).backgroundColor)
      if (bg[3] > 0) layers.unshift(bg)
      if (bg[3] >= 0.99) break
    }
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
    let resolvedBg: [number, number, number] = isDark ? [14, 23, 22] : [243, 239, 230]
    for (const layer of layers) {
      resolvedBg = blend(layer, resolvedBg)
    }
    const fgRaw = parseRgba(getComputedStyle(el).color)
    const resolvedFg = blend(fgRaw, resolvedBg)
    const lum = ([r, g, b]: [number, number, number]) => {
      const chan = (v: number) => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
      }
      return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b)
    }
    const l1 = lum(resolvedFg)
    const l2 = lum(resolvedBg)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  })
}

async function parseEnergizedPair(page: Page): Promise<{ energized: number; total: number }> {
  const text = (await page.getByTestId('topology-energized-count').textContent()) || ''
  const match = text.match(/(\d+)\s*\/\s*(\d+)/)
  expect(match, `无法解析带电计数: ${text}`).not.toBeNull()
  return { energized: Number(match![1]), total: Number(match![2]) }
}

async function disableBoundsLimitIfActive(runDialog: ReturnType<Page['getByRole']>) {
  const boundsBtn = runDialog.getByRole('button', { name: '视野范围限制' })
  if ((await boundsBtn.getAttribute('aria-pressed')) === 'true') {
    await boundsBtn.click()
  }
}

async function locateToCanvasCenter(
  page: Page,
  runDialog: ReturnType<Page['getByRole']>,
  keyword: string
) {
  await runDialog.getByRole('button', { name: '设备与测点检索' }).click()
  const dlg = page.locator('.dx-tag-search-modal')
  await expect(dlg).toBeVisible()
  await dlg.getByRole('textbox', { name: '搜索设备或测点' }).fill(keyword)
  await dlg.locator('.dx-tag-search-item').filter({ hasText: keyword }).first().click()
  await expect(dlg).toBeHidden()
  const box = (await runDialog.locator('.dx-run-canvas').boundingBox())!
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 }
}

test('AC1 + AC2 + AC3: 文本 DSL 三处克制入口、非法语法行号拦截、3 套模板实时预览、空页单页生成 + 一步撤销重做 + 拓扑仿真转供、非空页新建子页与替换二次确认', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await blank(page)

  // 顶栏主横条绝不塞独立 DSL 大按钮，入口收敛于空画布快捷按钮、文件菜单、放置菜单
  await expect(page.locator('.dx-header').getByText('DSL')).toHaveCount(0)

  // 1) 验证「工程菜单 → 文件 → 智能出图（切文本代码分页）」入口可正常开关
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '智能出图' }).click()
  await page.getByTestId('smart-tab-dsl').click()
  await expect(page.getByTestId('dsl-generator-modal')).toBeVisible()
  await page.getByTestId('ai-drawer-close-btn').click()
  await expect(page.getByTestId('dsl-generator-modal')).toBeHidden()

  // 2) 从空白画布居中引导区「从文本 DSL 快速出图」打开弹窗，空页默认选中「生成到当前页」
  const blankBtn = page.getByTestId('blank-open-dsl')
  await expect(blankBtn).toBeVisible()
  await blankBtn.click()
  const modal = page.getByTestId('dsl-generator-modal')
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('dsl-target-current')).toHaveAttribute('aria-checked', 'true')

  // 3) 输入含未知图元与自环的非法 DSL：精准提示第 N 行错误、禁用立即生成、原画布保持 0 个图形
  const input = modal.getByTestId('dsl-source-input')
  await input.fill(['页面 "语法错误测试"', '电源 S1 "1#电源"', '量子反应堆 X1 "非法设备"', 'S1 -> S1'].join('\n'))
  const errBar = modal.getByTestId('dsl-validation-bar')
  await expect(errBar).toHaveAttribute('role', 'alert')
  await expect(errBar).toContainText('第 3 行')
  await expect(errBar).toContainText('未知图元类型')
  await expect(modal.getByTestId('dsl-generate-submit')).toBeDisabled()
  await expect(modal.getByTestId('dsl-preview-error-placeholder')).toBeVisible()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')

  // 4) 切换 3 套内置模板：验证实时矢量 SVG 预览与节点/母线/连线统计条
  await modal.getByTestId('dsl-preset-pv-ess-station').click()
  await expect(modal.getByTestId('dsl-live-preview-svg')).toBeVisible()
  await expect(modal.getByTestId('dsl-stats-summary')).toContainText('母线 2')

  await modal.getByTestId('dsl-preset-water-dual-pump-hx').click()
  await expect(modal.getByTestId('dsl-live-preview-svg')).toBeVisible()
  await expect(modal.locator('.dx-dsl-dir-tag')).toHaveText('左右工艺流')

  await modal.getByTestId('dsl-preset-dual-bus-10kv').click()
  await expect(modal.locator('.dx-dsl-dir-tag')).toHaveText('上下主接线')
  await expect(modal.getByTestId('dsl-stats-summary')).toHaveText('节点 13 · 母线 2 · 连线 14')
  await expect(modal.getByTestId('dsl-generate-submit')).toBeEnabled()

  // 5) 生成 10kV 双母线配电室到当前空白页：打开工程预检核验 0 配置异常（error）与 0 待完善（warning）、保持单页三键纯净格式
  await modal.getByTestId('dsl-generate-submit').click()
  await expect(modal).toBeHidden()
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
  await expect(page.locator('.dx-status')).toContainText('44 个图形')

  await page.getByRole('button', { name: '工程预检' }).click()
  const checkDlg = page.locator('.dx-check-dialog')
  await expect(checkDlg).toBeVisible()
  await expect(checkDlg.locator('.dx-check-levels')).toContainText('配置异常 0')
  await expect(checkDlg.locator('.dx-check-levels')).toContainText('待完善 0')
  await page.getByRole('dialog', { name: '工程检查' }).locator('.ant-modal-close').click()
  await expect(checkDlg).toBeHidden()

  const singlePageDoc = await download(page)
  expect(singlePageDoc.pages).toBeUndefined()
  expect(singlePageDoc.activePageId).toBeUndefined()
  expect(singlePageDoc.children.length).toBe(44)

  // 6) 验证 1 次 Ctrl+Z 完整撤回空白页，1 次 Ctrl+Y 完整重做恢复
  await page.keyboard.press('Control+z')
  await expect(page.locator('.dx-blank')).toBeVisible()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')

  await page.keyboard.press('Control+y')
  await expect(page.locator('.dx-blank')).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('44 个图形')

  // 7) 进运行预览开「⚡ 拓扑仿真」：手操拉 QF101 Ⅰ段失电 -> 合母联 QF100 转供全线复电！
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await run.getByTestId('topology-sim-toggle').click()
  const initPair = await parseEnergizedPair(page)
  expect(initPair.total).toBe(29)
  expect(initPair.energized).toBe(28) // 仅分闸态母联 QF100 本身未导通

  await disableBoundsLimitIfActive(run)
  const qf1Pt = await locateToCanvasCenter(page, run, 'QF101 1#进线')
  await page.mouse.click(qf1Pt.cx, qf1Pt.cy)
  const afterTripPair = await parseEnergizedPair(page)
  expect(afterTripPair.energized).toBeLessThan(initPair.energized - 8)

  const qf0Pt = await locateToCanvasCenter(page, run, 'QF100 母联分段')
  await page.mouse.click(qf0Pt.cx, qf0Pt.cy)
  const afterTransferPair = await parseEnergizedPair(page)
  expect(afterTransferPair.energized).toBe(initPair.energized)

  // 合回 QF101 1#进线：先定位使 QF101 居中，再点击合闸（此时两侧双电源独立带电触发五防 R4 合环确认），确认合环后全站 29/29 导电对象全部带电
  const qf1BackPt = await locateToCanvasCenter(page, run, 'QF101 1#进线')
  await page.mouse.click(qf1BackPt.cx, qf1BackPt.cy)
  await run.getByTestId('interlock-confirm-accept').click()
  const allClosedPair = await parseEnergizedPair(page)
  expect(allClosedPair.energized).toBe(initPair.total)

  await run.getByRole('button', { name: '返回编辑' }).click()
  await expect(run).toBeHidden()

  // 8) 非空页通过「工程菜单 → 放置 → 智能出图（切文本代码分页）」再次打开：默认选中「生成到新建子页（推荐）」
  await openEngineeringMenu(page, '放置')
  await page.locator('.dx-insert-menu').getByRole('button', { name: '智能出图' }).click()
  await page.getByTestId('smart-tab-dsl').click()
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('dsl-target-newpage')).toHaveAttribute('aria-checked', 'true')

  await modal.getByTestId('dsl-preset-water-dual-pump-hx').click()
  await modal.getByTestId('dsl-generate-submit').click()
  await expect(modal).toBeHidden()

  const multiTabs = page.locator('.dx-page-tabs.is-multi')
  await expect(multiTabs).toBeVisible()
  await expect(multiTabs.getByRole('tab', { name: '水务双泵换热站' })).toHaveAttribute(
    'aria-selected',
    'true'
  )

  // 切回「主画面」确认原页 44 个图形毫发无损，再切回第 2 页测「替换当前页」二次确认 + 1 步撤销恢复
  await multiTabs.getByRole('tab', { name: '主画面' }).click()
  const multiDocBeforeReplace = await download(page)
  expect(multiDocBeforeReplace.pages?.length).toBe(2)
  expect(multiDocBeforeReplace.pages?.[0].children.length).toBe(44)
  const page2CountBefore = multiDocBeforeReplace.pages?.[1].children.length ?? 0
  expect(page2CountBefore).toBeGreaterThan(15)

  await multiTabs.getByRole('tab', { name: '水务双泵换热站' }).click()
  await openEngineeringMenu(page, '放置')
  await page.locator('.dx-insert-menu').getByRole('button', { name: '智能出图' }).click()
  await page.getByTestId('smart-tab-dsl').click()
  await modal.getByTestId('dsl-preset-pv-ess-station').click()
  await modal.getByTestId('dsl-target-replace').click()
  await modal.getByTestId('dsl-generate-submit').click()

  const confirmModal = page.locator('.ant-modal-confirm').filter({ hasText: '确认替换当前页图形' })
  await expect(confirmModal).toBeVisible()
  await confirmModal.getByRole('button', { name: '确认替换' }).click()
  await expect(modal).toBeHidden()

  const replacedDoc = await download(page)
  expect(replacedDoc.pages?.[1].children.length).not.toBe(page2CountBefore)

  // 按 1 次 Ctrl+Z 完整恢复被替换前的「水务双泵换热站」全部图元与连线
  await page.keyboard.press('Control+z')
  const restoredDoc = await download(page)
  expect(restoredDoc.pages?.[1].children.length).toBe(page2CountBefore)
})

test('AC4 + AC5: 澄江 110kV 运行预览与 ?mode=viewer 历史故障时间轴回放、日志联动、手操开关录制重放、0 操作防覆写与退出 0 污染', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  const baselineDoc = await download(page)

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  // 默认完全收起，0 干扰既有预览
  const drillTrigger = run.getByTestId('drill-menu-trigger')
  await expect(drillTrigger).toBeVisible()
  await expect(drillTrigger).not.toHaveClass(/is-active/)
  await expect(run.getByTestId('playback-bar')).toHaveCount(0)

  // 切入 2.5D 轴测视图时隐藏「演练」入口，切回 2D 恢复显示
  await run.getByRole('button', { name: '2.5D 轴测变电站' }).click()
  await expect(drillTrigger).toHaveCount(0)
  await run.getByRole('button', { name: '2D 一次接线' }).click()
  await expect(drillTrigger).toBeVisible()

  // 1) 点开「演练 ▾ -> 故障回放」：自动激活拓扑带电仿真，显示顶栏徽标「回放态 · T+0s」
  await drillTrigger.click()
  await page.getByTestId('playback-toggle').click()
  await expect(drillTrigger).toHaveClass(/is-active/)
  const pbBar = run.getByTestId('playback-bar')
  await expect(pbBar).toBeVisible()
  await expect(run.getByTestId('playback-header-badge')).toHaveText('回放态 · T+0s')
  await expect(run.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'true')

  const countAt0 = await parseEnergizedPair(page)
  expect(countAt0.energized).toBeGreaterThan(60)
  await expect(run.locator('[data-point-id="q101-closed"] strong')).toHaveText('合闸')
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('分闸')

  // 展开日志抽屉验证初始第 0 步高亮
  await pbBar.getByTestId('playback-log-toggle').click()
  const logDrawer = pbBar.getByTestId('playback-log-drawer')
  await expect(logDrawer).toBeVisible()
  await expect(logDrawer.getByTestId('playback-log-item-0')).toHaveAttribute('aria-current', 'step')

  // 2) 步进到下一步 T+3s：江北线故障 QF101 跳闸，Ⅰ段全线失电，日志第 1 步同步高亮
  await pbBar.getByTestId('playback-next-btn').click()
  await expect(run.getByTestId('playback-header-badge')).toHaveText('回放态 · T+3s')
  await expect(run.locator('[data-point-id="q101-closed"] strong')).toHaveText('分闸')
  const countAt3 = await parseEnergizedPair(page)
  expect(countAt3.energized).toBeLessThan(countAt0.energized - 25)
  await expect(logDrawer.getByTestId('playback-log-item-1')).toHaveAttribute('aria-current', 'step')

  // 3) 步进到下一步 T+8s：备自投合上 QF100 母联，Ⅰ段全线复电，日志第 2 步同步高亮
  await pbBar.getByTestId('playback-next-btn').click()
  await expect(run.getByTestId('playback-header-badge')).toHaveText('回放态 · T+8s')
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('合闸')
  const countAt8 = await parseEnergizedPair(page)
  expect(countAt8.energized).toBeGreaterThanOrEqual(countAt0.energized)
  await expect(logDrawer.getByTestId('playback-log-item-2')).toHaveAttribute('aria-current', 'step')

  // 4) 点击日志第 0 步（或拖回 T=0s）验证完整幂等复位
  await logDrawer.getByTestId('playback-log-item-0').click()
  await expect(run.getByTestId('playback-header-badge')).toHaveText('回放态 · T+0s')
  await expect(run.locator('[data-point-id="q101-closed"] strong')).toHaveText('合闸')
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('分闸')
  const countReset0 = await parseEnergizedPair(page)
  expect(countReset0.energized).toBe(countAt0.energized)

  // 循环倍速切换按钮 1× -> 2× -> 0.5× -> 1×
  const speedBtn = pbBar.getByTestId('playback-speed-btn')
  await expect(speedBtn).toHaveText('1×')
  await speedBtn.click()
  await expect(speedBtn).toHaveText('2×')
  await speedBtn.click()
  await expect(speedBtn).toHaveText('0.5×')
  await speedBtn.click()
  await expect(speedBtn).toHaveText('1×')

  // 5) 测 0 操作停止录制：轻提示「未记录到开关操作」且不覆写原澄江备自投剧本
  const recBtn = pbBar.getByTestId('playback-record-btn')
  await recBtn.click()
  await expect(recBtn).toHaveAttribute('aria-pressed', 'true')
  await recBtn.click()
  await expect(recBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.ant-message')).toContainText('未记录到开关操作')
  await expect(pbBar.getByTestId('playback-script-select')).toHaveAttribute(
    'data-value',
    'chengjiang-110kv-bzt-playback'
  )

  // 6) 测真实手操 2 次开关录制 -> 停止生成新剧本并完整重放
  await disableBoundsLimitIfActive(run)
  await recBtn.click()
  const qf101Pt = await locateToCanvasCenter(page, run, '江北线进线断路器')
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  const qf100Pt = await locateToCanvasCenter(page, run, '110 kV 分段开关')
  await page.mouse.click(qf100Pt.cx, qf100Pt.cy)
  await recBtn.click()

  await expect(pbBar.getByTestId('playback-script-select')).toHaveAttribute(
    'data-value',
    'recorded-switch-playback-1'
  )
  await expect(pbBar.getByTestId('playback-log-toggle')).toContainText('日志 2')

  // 新录制剧本起点 T=0s 为初始分列态，步进第 1 步失电，步进第 2 步母联复电
  const recCount0 = await parseEnergizedPair(page)
  expect(recCount0.energized).toBe(countAt0.energized)
  await pbBar.getByTestId('playback-next-btn').click()
  const recCount1 = await parseEnergizedPair(page)
  expect(recCount1.energized).toBeLessThan(recCount0.energized - 25)
  await pbBar.getByTestId('playback-next-btn').click()
  const recCount2 = await parseEnergizedPair(page)
  expect(recCount2.energized).toBeGreaterThanOrEqual(recCount0.energized)

  // 7) 关闭回放：100% 还原进入前快照（拓扑仿真恢复关闭、0 项手动模拟、导出 JSON 与进入前完全一致）
  await pbBar.getByTestId('playback-close-btn').click()
  await expect(pbBar).toHaveCount(0)
  await expect(run.getByTestId('playback-header-badge')).toHaveCount(0)
  await expect(run.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(run.locator('.dx-run-footer')).toContainText('0 项手动模拟')

  await run.getByRole('button', { name: '返回编辑' }).click()
  const afterDoc = await download(page)
  expect(afterDoc).toEqual(baselineDoc)

  // 8) 独立 ?mode=viewer 模式同样支持顶栏「回放」与里程碑跳转
  await page.goto('./?mode=viewer#chengjiang')
  const viewerRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerRun).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')
  await viewerRun.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await expect(viewerRun.getByTestId('playback-bar')).toBeVisible()
  await viewerRun.getByTestId('playback-milestone-1').click()
  await expect(viewerRun.getByTestId('playback-header-badge')).toHaveText('回放态 · T+3s')
  await expect(viewerRun.locator('[data-point-id="q101-closed"] strong')).toHaveText('分闸')
  await viewerRun.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await expect(viewerRun.getByTestId('playback-bar')).toHaveCount(0)
})

test('AC6 + AC7: 1280×800 / 1024×800 / 390×844 响应式布局零裁切零重叠、移动端 >= 40px 触控高度与宣纸/玄墨双主题 WCAG 对比度 >= 4.5:1', async ({
  page
}) => {
  // 1) 1280×800 与 1024×800 下智能出图「文本代码」分页首屏页脚 100% 可见 + 双主题对比度 >= 4.5:1
  for (const vp of [
    { width: 1280, height: 800 },
    { width: 1024, height: 800 }
  ]) {
    await page.setViewportSize(vp)
    await blank(page)
    await page.getByTestId('blank-open-dsl').click()
    const dslModal = page.getByTestId('ai-assistant-drawer')
    const footer = page.getByTestId('dsl-modal-footer')
    await expect(dslModal).toBeVisible()
    await expect(footer).toBeVisible()

    const modalBox = (await dslModal.boundingBox())!
    const footerBox = (await footer.boundingBox())!
    expect(modalBox.y).toBeGreaterThanOrEqual(0)
    expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(vp.height)
    expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(vp.height)

    expect(await computeContrast(page, '[data-testid="ai-assistant-drawer"] .dx-ai-title')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="dsl-generate-submit"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="dsl-validation-bar"]')).toBeGreaterThanOrEqual(4.5)
    await page.getByTestId('ai-drawer-close-btn').click()
  }

  // 切至玄墨暗色主题核查智能出图「文本代码」分页对比度
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await page.getByTestId('blank-open-dsl').click()
  expect(await computeContrast(page, '[data-testid="ai-assistant-drawer"] .dx-ai-title')).toBeGreaterThanOrEqual(4.5)
  expect(await computeContrast(page, '[data-testid="dsl-generate-submit"]')).toBeGreaterThanOrEqual(4.5)
  expect(await computeContrast(page, '[data-testid="dsl-validation-bar"]')).toBeGreaterThanOrEqual(4.5)
  await page.getByTestId('ai-drawer-close-btn').click()
  await page.getByRole('button', { name: '切换亮色主题' }).click()

  // 2) 1280×800 桌面端回放条尺寸（<= 48px 高、<= 780px 宽）、与底部缩放条/顶栏 0 重叠及亮暗对比度 >= 4.5:1
  await openEditor(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await run.getByTestId('playback-log-toggle').click()

  const desktopBar = run.locator('.dx-playback-bar')
  const mapControls = run.locator('.dx-map-controls')
  const header = run.locator('.dx-run-header')
  const logDrawer = run.getByTestId('playback-log-drawer')

  const barBox = (await desktopBar.boundingBox())!
  const ctrlBox = (await mapControls.boundingBox())!
  const headerBox = (await header.boundingBox())!
  const logBox = (await logDrawer.boundingBox())!

  expect(barBox.height).toBeLessThanOrEqual(48)
  expect(barBox.width).toBeLessThanOrEqual(780)
  expect(logBox.height).toBeLessThanOrEqual(180)
  expect(rectsOverlap(barBox, ctrlBox)).toBe(false)
  expect(rectsOverlap(barBox, headerBox)).toBe(false)
  expect(rectsOverlap(logBox, ctrlBox)).toBe(false)

  for (const themeToggleName of ['切换暗色主题', '切换亮色主题'] as const) {
    expect(await computeContrast(page, '[data-testid="playback-header-badge"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="playback-time-readout"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="playback-play-btn"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="playback-log-item-0"]')).toBeGreaterThanOrEqual(4.5)
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: themeToggleName }).click()
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      themeToggleName === '切换暗色主题' ? 'dark' : 'light'
    )
    await page.waitForTimeout(160)
  }

  // 3) 390×844 移动端窄屏：顶栏保留「演练」回放态徽标零溢出，双行底卡总高 <= 96px、触控高度 >= 40px、零水平溢出、零重叠
  await run.getByTestId('playback-log-toggle').click()
  await page.setViewportSize({ width: 390, height: 844 })

  const toggleBtnMobile = run.getByTestId('drill-menu-trigger')
  await expect(toggleBtnMobile).toBeVisible()
  await expect(toggleBtnMobile).toContainText('T+0s')

  const mobileMetrics = await page.evaluate(() => {
    const bar = document.querySelector('.dx-playback-bar')!.getBoundingClientRect()
    const ctrl = document.querySelector('.dx-map-controls')!.getBoundingClientRect()
    const hdr = document.querySelector('.dx-run-header')!.getBoundingClientRect()
    const barStyle = getComputedStyle(document.querySelector('.dx-playback-bar')!)
    const btnSelectors = [
      '[data-testid="playback-prev-btn"]',
      '[data-testid="playback-play-btn"]',
      '[data-testid="playback-next-btn"]',
      '[data-testid="playback-speed-btn"]',
      '[data-testid="playback-mobile-more-btn"]',
      '[data-testid="playback-mobile-log-btn"]',
      '[data-testid="playback-slider"]'
    ]
    const heights = btnSelectors.map(sel => ({
      sel,
      h: document.querySelector(sel)!.getBoundingClientRect().height
    }))
    return {
      docScrollW: document.documentElement.scrollWidth,
      headerScrollW: document.querySelector('.dx-run-header')!.scrollWidth,
      bar: bar.toJSON(),
      ctrl: ctrl.toJSON(),
      hdr: hdr.toJSON(),
      backdrop: barStyle.backdropFilter || 'none',
      heights
    }
  })

  expect(mobileMetrics.docScrollW).toBeLessThanOrEqual(390)
  expect(mobileMetrics.headerScrollW).toBeLessThanOrEqual(390)
  expect(mobileMetrics.bar.height).toBeLessThanOrEqual(96)
  expect(mobileMetrics.bar.x).toBeGreaterThanOrEqual(0)
  expect(mobileMetrics.bar.x + mobileMetrics.bar.width).toBeLessThanOrEqual(390)
  expect(mobileMetrics.backdrop).toBe('none')
  expect(rectsOverlap(mobileMetrics.bar, mobileMetrics.ctrl)).toBe(false)
  expect(rectsOverlap(mobileMetrics.bar, mobileMetrics.hdr)).toBe(false)
  for (const item of mobileMetrics.heights) {
    expect(item.h, `${item.sel} 移动端触控高度应 >= 40px`).toBeGreaterThanOrEqual(40)
  }
})

const shotsDir = process.env.DX_WAVE5_SHOTS_DIR
if (shotsDir) {
  test('Wave 5 真机实拍图采集（1~2：白日宣纸 DSL 双栏弹窗 + 一键生成双母线画布）', async ({ page }) => {
    // 1. wave5-dsl-modal-light.png（1440×900 白日宣纸：文本 DSL 出图弹窗左右双栏）
    await page.setViewportSize({ width: 1440, height: 900 })
    await blank(page)
    await page.getByTestId('blank-open-dsl').click()
    await expect(page.getByTestId('dsl-live-preview-svg')).toBeVisible()
    await page.waitForTimeout(160)
    await page.screenshot({
      path: path.join(shotsDir, 'wave5-dsl-modal-light.png'),
      animations: 'disabled'
    })

    // 2. wave5-dsl-generated-canvas-light.png（1440×900 白日宣纸：一键生成的 10kV 双母线配电室真画布）
    await page.getByTestId('dsl-generate-submit').click()
    await expect(page.getByTestId('dsl-generator-modal')).toBeHidden()
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await expect(page.locator('.dx-status')).toContainText('44 个图形')
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(shotsDir, 'wave5-dsl-generated-canvas-light.png'),
      animations: 'disabled'
    })
  })

  test('Wave 5 真机实拍图采集（3~4：夜间澄江 T+3s 故障回放日志抽屉 + 390×844 手机端回放底卡）', async ({
    page
  }) => {
    // 3. wave5-playback-fault-dark.png（1440×900 夜间深黛：澄江 110kV 预览开启故障回放停在 T+3s 跳闸失电 + 展开事件日志抽屉）
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await page.getByRole('button', { name: '运行预览' }).click()
    const run = page.getByRole('dialog', { name: '运行预览' })
    await expect(run).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await run.getByTestId('drill-menu-trigger').click()
    await page.getByTestId('playback-toggle').click()
    await run.getByTestId('playback-next-btn').click()
    await expect(run.getByTestId('playback-header-badge')).toHaveText('回放态 · T+3s')
    await run.getByTestId('playback-log-toggle').click()
    await expect(run.getByTestId('playback-log-drawer')).toBeVisible()
    await page.waitForTimeout(220)
    await page.screenshot({
      path: path.join(shotsDir, 'wave5-playback-fault-dark.png'),
      animations: 'disabled'
    })

    // 4. wave5-playback-mobile-390.png（390×844 手机端：双行紧凑故障回放底卡零溢出、触控按钮 >= 40px）
    await run.getByTestId('playback-log-toggle').click()
    await page.setViewportSize({ width: 390, height: 844 })
    await run.getByRole('button', { name: '适合窗口' }).click()
    await page.waitForTimeout(220)
    await page.screenshot({
      path: path.join(shotsDir, 'wave5-playback-mobile-390.png'),
      animations: 'disabled'
    })
  })
}
