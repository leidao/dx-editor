import path from 'node:path'
import { stationExample } from '../src/monitor/example'
import { emptyProject, type Drawing, type DrawingPage } from '../src/monitor/model'
import { buildDemoMultiPageDrawing } from '../src/monitor/pages'
import {
  blank,
  download,
  expect,
  expectDrawing,
  load,
  openEditor,
  openEngineeringMenu,
  restoreAtStartup,
  test,
  type Page
} from './fixtures'

function rectsOverlap(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number }
): boolean {
  return (
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) > 1 &&
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) > 1
  )
}

async function assertZeroHardClipWithoutEllipsis(page: Page, contextLabel: string) {
  const offenders = await page.evaluate(() => {
    const bad: string[] = []
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      const rect = el.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue
      if (el.closest('.ant-select-selection-search, [aria-hidden="true"]')) continue
      if ((cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.children.length === 0) {
        const text = (el.textContent || '').trim()
        if (!text) continue
        if (el.scrollWidth > el.clientWidth + 2) {
          const hasEllipsis = cs.textOverflow === 'ellipsis'
          const hasTitle = Boolean(el.closest('[title]')?.getAttribute('title'))
          if (!hasEllipsis || !hasTitle) {
            bad.push(`${el.tagName.toLowerCase()}.${el.className}("${text.slice(0, 24)}")`)
          }
        }
      }
    }
    return bad
  })
  expect(offenders, `Hard clip without ellipsis/title in ${contextLabel}`).toEqual([])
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

async function drawRectOnStage(page: Page, offsetX: number, offsetY: number) {
  await page.locator('.dx-floating-dock').getByRole('button', { name: '矩形' }).click()
  const box = (await page.locator('#dx_container').boundingBox())!
  const sx = box.x + offsetX
  const sy = box.y + offsetY
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move(sx + 84, sy + 56, { steps: 4 })
  await page.mouse.up()
}

async function openMultiPageDemoFromMenu(page: Page) {
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: '东港配电示范 · 多画面下钻（2 页）' }).click()
  await expect(page.locator('.dx-project-title')).toContainText('东港变电站 · 多页分级监控示范工程')
}

async function openAntSelect(page: Page, selectAriaLabel: string) {
  const selectBox = page
    .locator('.dx-property-side')
    .getByRole('combobox', { name: selectAriaLabel })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await selectBox.click()
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toBeVisible()
  return dropdown
}

async function selectAntOption(page: Page, selectAriaLabel: string, optionText: string | RegExp) {
  const dropdown = await openAntSelect(page, selectAriaLabel)
  await dropdown.locator('.ant-select-item-option').filter({ hasText: optionText }).first().click()
}

async function loadReplacingDirty(page: Page, doc: unknown) {
  const wasDirty = (await page.locator('.dx-project-title i').count()) > 0
  await load(page, doc)
  if (wasDirty) {
    const discardModal = page.locator('.ant-modal-confirm').filter({ hasText: '当前工程有未保存的修改' })
    await expect(discardModal).toBeVisible()
    await discardModal.getByRole('button', { name: '放弃修改' }).click()
    await expect(discardModal).toBeHidden()
  }
}

test('AC1 & AC6: 单页极简胶囊、多页增删改复制设首页、20 页上限、每页独立撤销栈与视角，以及 1280×800 / 390×844 双主题布局对比度', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openEditor(page)

  // 1. 单页默认态：只露极简轻胶囊「主画面 · + 加页」，仅剩 1 页时右键菜单禁用「删除页面」
  const singleBar = page.locator('.dx-page-tabs.is-single')
  await expect(singleBar).toBeVisible()
  await expect(singleBar).toContainText('主画面')
  await expect(singleBar.getByRole('button', { name: '新建页面' })).toHaveText('+ 加页')

  await singleBar.locator('.dx-page-tabs__single-name').click({ button: 'right' })
  const singleDeleteItem = page.getByRole('menuitem', { name: '删除页面' })
  await expect(singleDeleteItem).toHaveAttribute('aria-disabled', 'true')
  await page.keyboard.press('Escape')

  // 2. 新建空白工程验证：各页独立撤销栈 + 独立缩放视角
  await blank(page)
  await expect(page.locator('.dx-blank')).toBeVisible()
  await drawRectOnStage(page, 180, 180)
  await expect(page.locator('.dx-blank')).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await page.getByRole('button', { name: '放大', exact: true }).click()
  const page1ZoomText = (await page.getByRole('button', { name: '缩放比例' }).textContent())?.trim()
  expect(parseFloat(page1ZoomText || '100')).toBeGreaterThan(105)

  // 新建第 2 页并双击原地重命名（第 2 页画布为空，全工程累计仍为 1 个图形，且缩放重置为独立 100%）
  await page.locator('.dx-page-tabs').getByRole('button', { name: '新建页面' }).click()
  const multiBar = page.locator('.dx-page-tabs.is-multi')
  await expect(multiBar).toBeVisible()
  await expect(page.locator('.dx-blank')).toBeVisible()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await expect(page.getByRole('button', { name: '缩放比例' })).toContainText('100%')

  const secondTab = multiBar.getByRole('tab', { name: '页面 2' })
  await secondTab.dblclick()
  const renameInput = multiBar.getByRole('textbox', { name: '重命名页面' })
  await expect(renameInput).toBeVisible()
  await renameInput.fill('10kV馈线细部')
  await renameInput.press('Enter')
  await expect(multiBar.getByRole('tab', { name: '10kV馈线细部' })).toHaveAttribute('aria-selected', 'true')

  // 在第 2 页绘制 2 个图元（全工程累计 1 + 2 = 3 个图形）
  await drawRectOnStage(page, 160, 180)
  await drawRectOnStage(page, 300, 220)
  await expect(page.locator('.dx-blank')).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('3 个图形')

  // 切回第 1 页：独立缩放比例与图元无损；在页 1 撤销只撤页 1（页 1 变空，全工程剩页 2 的 2 个图形）
  await multiBar.getByRole('tab', { name: '主画面' }).click()
  await expect(page.locator('.dx-blank')).toBeHidden()
  await expect(page.getByRole('button', { name: '缩放比例' })).toHaveText(page1ZoomText!)

  await page.locator('.dx-topbar-history').getByRole('button', { name: '撤销', exact: true }).click()
  await expect(page.locator('.dx-blank')).toBeVisible()
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  await multiBar.getByRole('tab', { name: '10kV馈线细部' }).click()
  await expect(page.locator('.dx-blank')).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  // 3. 复制页面（2 + 2 = 4 个图形）、设为首页、删除非空页（取消 -> 确认，回到 2 个图形）
  await multiBar.getByRole('button', { name: '页面操作 10kV馈线细部' }).click()
  await page.getByRole('menuitem', { name: '复制页面' }).click()
  await expect(multiBar.getByRole('tab', { name: '10kV馈线细部 副本' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.dx-status')).toContainText('4 个图形')

  await multiBar.getByRole('button', { name: '页面操作 10kV馈线细部 副本' }).click()
  await page.getByRole('menuitem', { name: '设为首页' }).click()
  await expect(multiBar.getByRole('tab').first()).toContainText('10kV馈线细部 副本')

  await multiBar.getByRole('button', { name: '页面操作 10kV馈线细部 副本' }).click()
  await page.getByRole('menuitem', { name: '删除页面' }).click()
  const confirmModal = page.locator('.ant-modal-confirm').filter({ hasText: '确认删除页面' })
  await expect(confirmModal).toBeVisible()
  await confirmModal.getByRole('button', { name: '取消' }).click()
  await expect(multiBar.getByRole('tab')).toHaveCount(3)

  await multiBar.getByRole('button', { name: '页面操作 10kV馈线细部 副本' }).click()
  await page.getByRole('menuitem', { name: '删除页面' }).click()
  await expect(confirmModal).toBeVisible()
  await confirmModal.getByRole('button', { name: '确认删除' }).click()
  await expect(multiBar.getByRole('tab')).toHaveCount(2)

  // 4. 20 页上限禁增与提示
  const addBtn = multiBar.getByRole('button', { name: '新建页面' })
  for (let i = 2; i < 20; i++) {
    await addBtn.click()
  }
  await expect(multiBar.getByRole('tab')).toHaveCount(20)
  await expect(addBtn).toBeDisabled()
  await expect(multiBar.locator('.dx-page-tabs__add-wrap')).toHaveAttribute('title', '单工程最多支持 20 个页面')

  // 5. AC6 布局避障与宣纸/玄墨双主题 WCAG AA >= 4.5:1（1280×800 与 390×844）
  const checkStageLayout = async (expectedWidth: number) => {
    const metrics = await page.evaluate(() => {
      const tabs = document.querySelector('.dx-page-tabs')!.getBoundingClientRect().toJSON()
      const status = document.querySelector('.dx-status-capsule')!.getBoundingClientRect().toJSON()
      const dock = document.querySelector('.dx-floating-dock')!.getBoundingClientRect().toJSON()
      const zoom = document.querySelector('.dx-zoom-capsule')!.getBoundingClientRect().toJSON()
      const wb = document.querySelector('.dx-workbench')!
      return {
        vw: window.innerWidth,
        docScrollW: document.documentElement.scrollWidth,
        wbOverflow: wb.scrollWidth - wb.clientWidth,
        tabs,
        status,
        dock,
        zoom
      }
    })
    expect(metrics.vw).toBe(expectedWidth)
    expect(metrics.docScrollW).toBeLessThanOrEqual(expectedWidth)
    expect(metrics.wbOverflow).toBeLessThanOrEqual(0)
    expect(rectsOverlap(metrics.tabs, metrics.status)).toBe(false)
    expect(rectsOverlap(metrics.tabs, metrics.dock)).toBe(false)
    expect(rectsOverlap(metrics.tabs, metrics.zoom)).toBe(false)
    expect(rectsOverlap(metrics.status, metrics.dock)).toBe(false)
    expect(rectsOverlap(metrics.dock, metrics.zoom)).toBe(false)
  }

  await checkStageLayout(1280)
  await assertZeroHardClipWithoutEllipsis(page, 'multipage-desktop-light@1280x800')
  expect(await computeContrast(page, '.dx-page-tabs__item.is-active .dx-page-tabs__tab-btn')).toBeGreaterThanOrEqual(4.5)
  expect(await computeContrast(page, '.dx-page-tabs__item:not(.is-active) .dx-page-tabs__tab-btn')).toBeGreaterThanOrEqual(4.5)

  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await expect.poll(() => computeContrast(page, '.dx-page-tabs__item.is-active .dx-page-tabs__tab-btn')).toBeGreaterThanOrEqual(4.5)
  await expect.poll(() => computeContrast(page, '.dx-page-tabs__item:not(.is-active) .dx-page-tabs__tab-btn')).toBeGreaterThanOrEqual(4.5)
  await page.getByRole('button', { name: '切换亮色主题' }).click()

  await page.setViewportSize({ width: 390, height: 844 })
  const mobileBar = page.locator('.dx-page-tabs.is-mobile')
  await expect(mobileBar).toBeVisible()
  const mobileTrigger = mobileBar.getByRole('button', { name: '切换或管理页面' })
  await expect(mobileTrigger).toContainText('(20/20)')
  const triggerBox = (await mobileTrigger.boundingBox())!
  expect(triggerBox.height).toBeGreaterThanOrEqual(36)
  await checkStageLayout(390)
  await assertZeroHardClipWithoutEllipsis(page, 'multipage-mobile-light@390x844')
  expect(await computeContrast(page, '.dx-page-tabs__mobile-trigger')).toBeGreaterThanOrEqual(4.5)
})

test('AC2 & AC3: 跨页共享台账删点拦截、台账与 Ctrl+K 自动切页定位、检查器下钻配置与失效断链清理', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await openMultiPageDemoFromMenu(page)

  const multiBar = page.locator('.dx-page-tabs.is-multi')
  // 切到第 2 页「1号主变与馈线细节」（该页不含 2 号主变 tr2）
  await multiBar.getByRole('tab', { name: '1号主变与馈线细节' }).click()
  await expect(multiBar.getByRole('tab', { name: '1号主变与馈线细节' })).toHaveAttribute('aria-selected', 'true')

  // 1. 在第 2 页打开工程数据管理，试图删除仅在第 1 页绑定的 tr2.voltage 被准确锁定拦截，且点击定位自动切回第 1 页
  await page.getByRole('button', { name: '数据台账 · 数据管理' }).click()
  const dm = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(dm).toBeVisible()
  await dm.getByRole('tab', { name: /测点点表/ }).click()
  await dm.getByPlaceholder('检索点名 / 路径 / 单位').fill('tr2.voltage')

  const tr2Row = dm.locator('.dx-data-manager__table tbody tr').first()
  await expect(tr2Row).toContainText('tr2.voltage')
  await expect(tr2Row.getByRole('button', { name: /受 2 个画布图形绑定引用/ })).toBeDisabled()

  // 1b. 在第 2 页通过「导入点表」上传篡改第 1 页在用测点（qf121-current 改为 string 破坏第 1 页 bar 进度条）的 CSV：必须在预检阶段立即报错并带页名，绝不弹出确认导入框
  const badCsv = [
    '测点ID,设备编码,数据源名称,字段路径,测点名称,类型',
    'qf121-current,QF121,本地模拟,qf121.current,负荷电流,string'
  ].join('\r\n')
  await dm.locator('input[type=file][accept*=".csv"]').setInputFiles({
    name: 'bad-points.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(badCsv, 'utf8')
  })
  await expect(page.locator('.ant-message-error').last()).toContainText('页面「主接线总图」')
  await expect(page.locator('.dx-exchange-modal')).toHaveCount(0)

  await tr2Row.click()
  const refSection = dm.locator('.dx-data-manager__ref-list')
  await expect(refSection).toContainText('主接线总图')
  await refSection.getByRole('button', { name: '定位' }).first().click()

  await expect(dm).toBeHidden()
  await expect(multiBar.getByRole('tab', { name: '主接线总图' })).toHaveAttribute('aria-selected', 'true')

  // 2. 再次切到第 2 页，用 Ctrl+K 全局检索第 1 页的 T02（2 号主变）自动切页居中聚焦
  await multiBar.getByRole('tab', { name: '1号主变与馈线细节' }).click()
  await page.keyboard.press('Control+k')
  const searchDialog = page.locator('.dx-tag-search-modal')
  await expect(searchDialog).toBeVisible()
  await searchDialog.getByRole('textbox', { name: '搜索设备或测点' }).fill('2 号主变')
  const searchHit = searchDialog.locator('.dx-tag-search-item').filter({ hasText: '2 号主变' }).first()
  await expect(searchHit.locator('.dx-tag-search-page')).toHaveText('主接线总图')
  await searchHit.click()

  await expect(multiBar.getByRole('tab', { name: '主接线总图' })).toHaveAttribute('aria-selected', 'true')

  // 3. AC3：在右侧检查器「数据绑定」配置 pageLink（自动排除当前页）与聚焦设备，编辑态点击画布不误跳
  const propSide = page.locator('.dx-property-side')
  await propSide.getByRole('button', { name: '数据绑定' }).click()
  await expect(propSide.locator('.dx-page-link-section')).toBeVisible()

  // 打开目标页面下拉：断言包含「1号主变与馈线细节」且排除当前页「主接线总图」
  const pageDropdown = await openAntSelect(page, '目标页面')
  await expect(pageDropdown).toContainText('1号主变与馈线细节')
  await expect(pageDropdown).not.toContainText('主接线总图')
  await pageDropdown.locator('.ant-select-item-option').filter({ hasText: '1号主变与馈线细节' }).click()

  await selectAntOption(page, '可选聚焦设备', 'T01 · 1 号主变')
  await expect(propSide.locator('.dx-page-link-section__badge')).toContainText('跳转 → 1号主变与馈线细节')
  await expect(propSide.getByRole('button', { name: '前往 1号主变与馈线细节' })).toBeVisible()

  // 编辑态点击画布中心（已聚焦的 2 号主变）保持在当前页选中，绝不误跳子页
  const stageBox = (await page.locator('#dx_container').boundingBox())!
  await page.mouse.click(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2)
  await expect(multiBar.getByRole('tab', { name: '主接线总图' })).toHaveAttribute('aria-selected', 'true')

  // 4. 导入带外部断链 pageLink 的多页文档：预检报告带页名 warning，定位至检查器可一键清除
  const brokenDoc = buildDemoMultiPageDrawing()
  const navCard = brokenDoc.pages![0].children.find(c => c.uuid === 'p1-nav-tr1-detail')!
  navCard.userData = { ...navCard.userData, pageLink: { targetPageId: 'page-deleted-ghost' } }
  brokenDoc.children = JSON.parse(JSON.stringify(brokenDoc.pages![0].children))
  await loadReplacingDirty(page, brokenDoc)

  await page.getByRole('button', { name: '工程预检' }).click()
  const checkModal = page.getByRole('dialog', { name: '工程检查' })
  await expect(checkModal).toBeVisible()
  const brokenFinding = checkModal.locator('.dx-findings button').filter({ hasText: '子画面下钻目标页' })
  await expect(brokenFinding).toBeVisible()
  await expect(brokenFinding.locator('.dx-check-page-badge')).toHaveText('主接线总图')
  await brokenFinding.click()

  await expect(checkModal).toBeHidden()
  await expect(propSide.locator('.dx-page-link-section__broken')).toContainText('失效跳转目标')
  await propSide.getByRole('button', { name: '清除失效跳转' }).click()
  await expect(propSide.locator('.dx-page-link-section__broken')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '工程预检' })).toContainText('预检通过')
})

test('AC4, AC5 & AC7: 2 页示范工程运行预览与 Viewer 下钻导航、悬停提示、开关点击优先级、环路折叠、JSON 导出与草稿恢复', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await openMultiPageDemoFromMenu(page)

  // 给 QF101 进线断路器（breaker）也配置下钻，用于同时验证遥控开关点击优先级（单击不误跳、右侧抽屉提供进入子画面入口）
  await page.keyboard.press('Control+k')
  const editorSearch = page.locator('.dx-tag-search-modal')
  await editorSearch.getByRole('textbox', { name: '搜索设备或测点' }).fill('1 号进线断路器')
  await editorSearch.locator('.dx-tag-search-item').filter({ hasText: '1 号进线断路器' }).first().click()
  await page.locator('.dx-property-side').getByRole('button', { name: '数据绑定' }).click()
  await selectAntOption(page, '目标页面', '1号主变与馈线细节')

  // 进入运行预览
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const pageNav = run.getByTestId('preview-page-nav')
  await expect(pageNav).toBeVisible()
  await expect(pageNav).toContainText('主接线总图')
  await expect(pageNav).toContainText('(1/2)')
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toHaveCount(0)

  // 关闭视野限位以便通过检索将目标图元精确置于 .dx-run-canvas 几何中心进行真实鼠标悬停与点击测试
  const boundsBtn = run.getByRole('button', { name: '视野范围限制' })
  if ((await boundsBtn.getAttribute('aria-pressed')) === 'true') {
    await boundsBtn.click()
  }

  const locateOnRunCanvasCenter = async (keyword: string) => {
    await run.getByRole('button', { name: '设备与测点检索' }).click()
    const dlg = page.locator('.dx-tag-search-modal')
    await expect(dlg).toBeVisible()
    await dlg.getByRole('textbox', { name: '搜索设备或测点' }).fill(keyword)
    await dlg.locator('.dx-tag-search-item').filter({ hasText: keyword }).first().click()
    await expect(dlg).toBeHidden()
    const box = (await run.locator('.dx-run-canvas').boundingBox())!
    return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 }
  }

  // 1. 点击优先级：点击带 pageLink 的 breaker 开关，保持在当前页选中并在右侧遥测面板显示「进入子画面」按钮
  const breakerPt = await locateOnRunCanvasCenter('1 号进线断路器')
  await page.mouse.click(breakerPt.cx, breakerPt.cy)
  await expect(pageNav).toContainText('主接线总图')
  await expect(run.locator('.dx-telemetry-drilldown-btn')).toContainText('进入子画面：1号主变与馈线细节')

  // 2. 悬停暗示与单击下钻：悬停「下钻：1号主变与馈线细节」卡片，光标切 pointer 且 Tooltip 展示目标页与聚焦设备
  const drillPt = await locateOnRunCanvasCenter('下钻：1号主变与馈线细节')
  await page.mouse.move(drillPt.cx - 8, drillPt.cy - 4)
  await page.mouse.move(drillPt.cx, drillPt.cy)
  await expect.poll(() => run.locator('.dx-run-canvas').evaluate(el => (el as HTMLElement).style.cursor)).toBe('pointer')
  const tooltip = run.locator('.dx-grid-tooltip')
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('点击进入：1号主变与馈线细节')
  await expect(tooltip).toContainText('自动聚焦：1 号主变 (T01)')

  // 单击下钻进入第 2 页：自动聚焦 1 号主变 T01 + 展开实时遥测 + 左上切换为「← 返回 + 面包屑」
  await page.mouse.click(drillPt.cx, drillPt.cy)
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toBeVisible()
  await expect(pageNav.getByRole('navigation', { name: '画面路径面包屑' })).toContainText('主接线总图')
  await expect(pageNav.getByRole('navigation', { name: '画面路径面包屑' })).toContainText('1号主变与馈线细节')

  const liveDrawer = run.locator('.dx-live')
  await expect(liveDrawer.locator('.dx-asset-heading')).toContainText('1 号主变')
  await expect(liveDrawer.locator('.dx-asset-heading')).toContainText('T01')
  const tempRow = liveDrawer.locator('.dx-signal[data-point-id="tr1-temp"]')
  await expect(tempRow).toBeVisible()
  await tempRow.locator('.dx-signal-row').click()
  // 验证 runtime 全程零断档持续采样，趋势历史折线持续在线
  await expect(tempRow.locator('svg[aria-label="测点实时趋势"]')).toBeVisible()

  // 3. Alt+← 快捷键返回上一页
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toHaveCount(0)
  await expect(pageNav).toContainText('主接线总图')

  // 4. A -> B -> A 环路折叠防死循环：下钻到第 2 页后点击画布上的「返回主接线总图」，返回栈自动折叠回 [主接线总图]，无死循环返回按钮
  const drillAgainPt = await locateOnRunCanvasCenter('下钻：1号主变与馈线细节')
  await page.mouse.click(drillAgainPt.cx, drillAgainPt.cy)
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toBeVisible()

  const backCardPt = await locateOnRunCanvasCenter('返回主接线总图')
  await page.mouse.click(backCardPt.cx, backCardPt.cy)
  await expect(pageNav).toContainText('主接线总图')
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toHaveCount(0)

  // 恢复限位偏好并退出运行预览
  await boundsBtn.click()
  await run.getByRole('button', { name: '返回编辑' }).click()

  // 5. AC5：多页工程 JSON 导出、刷新草稿完整恢复，以及旧单页 JSON 打开零多页导航污染
  const exported = await download(page)
  expect(exported.pages).toHaveLength(2)
  expect(exported.activePageId).toBe('page-overview')
  expect(exported.pages![0].name).toBe('主接线总图')
  expect(exported.pages![1].name).toBe('1号主变与馈线细节')

  // 切到第 2 页新增一个图元以触发未保存草稿，刷新后验证多页草稿完整恢复
  await page.locator('.dx-page-tabs.is-multi').getByRole('tab', { name: '1号主变与馈线细节' }).click()
  await drawRectOnStage(page, 120, 120)
  await expect(page.locator('.dx-save-pill')).toContainText(/未保存|已暂存/)
  await page.reload()
  await restoreAtStartup(page)
  await expect(page.locator('.dx-page-tabs.is-multi').getByRole('tab')).toHaveCount(2)
  await expect(page.locator('.dx-page-tabs.is-multi').getByRole('tab', { name: '1号主变与馈线细节' })).toHaveAttribute(
    'aria-selected',
    'true'
  )

  // 打开旧单页 JSON：回到单页极简胶囊，且运行预览 100% 隐藏多页导航条
  await loadReplacingDirty(page, stationExample())
  await expect(page.locator('.dx-page-tabs.is-single')).toBeVisible()
  await page.getByRole('button', { name: '运行预览' }).click()
  await expect(page.getByTestId('preview-page-nav')).toHaveCount(0)
  await page.getByRole('button', { name: '返回编辑' }).click()

  // 6. 独立查看器 (?mode=viewer) 运行多页下钻示范
  await page.goto('./?mode=viewer')
  await page.getByRole('button', { name: '运行多页下钻示范' }).click()
  const viewerRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerRun).toBeVisible()
  const viewerNav = viewerRun.getByTestId('preview-page-nav')
  await expect(viewerNav).toContainText('主接线总图')

  const viewerBoundsBtn = viewerRun.getByRole('button', { name: '视野范围限制' })
  if ((await viewerBoundsBtn.getAttribute('aria-pressed')) === 'true') {
    await viewerBoundsBtn.click()
  }
  await viewerRun.getByRole('button', { name: '设备与测点检索' }).click()
  const vSearch = page.locator('.dx-tag-search-modal')
  await expect(vSearch).toBeVisible()
  await vSearch.getByRole('textbox', { name: '搜索设备或测点' }).fill('下钻：1号主变与馈线细节')
  await vSearch.locator('.dx-tag-search-item').first().click()
  await expect(vSearch).toBeHidden()
  const vBox = (await viewerRun.locator('.dx-run-canvas').boundingBox())!
  await page.mouse.click(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2)

  await expect(viewerNav.getByRole('button', { name: '返回上一页' })).toBeVisible()
  await expect(viewerRun.locator('.dx-live .dx-asset-heading')).toContainText('1 号主变')
  await viewerNav.getByRole('button', { name: '返回上一页' }).click()
  await expect(viewerNav.getByRole('button', { name: '返回上一页' })).toHaveCount(0)
})

test('AC4 深度边界: 11 页链式下钻在第 10 页硬封顶拦截并保留入口页面包屑，且环路跳回入口页正常折叠', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)

  const project = emptyProject('十一页下钻封顶验证')
  const pages: DrawingPage[] = []
  for (let i = 1; i <= 11; i++) {
    const pageId = `page-${i}`
    const pageName = i === 1 ? '第1页入口' : `第${i}页`
    const children: DrawingPage['children'] = []
    if (i <= 10) {
      children.push({
        tag: 'Box',
        uuid: `next-box-${i}`,
        name: `下钻至第${i + 1}页`,
        position: [360, 220],
        padding: [12, 8],
        cornerRadius: 6,
        style: { fillStyle: '#EBF3FF', strokeStyle: '#1B68D7', lineWidth: 1.5 },
        userData: { pageLink: { targetPageId: `page-${i + 1}` } },
        children: [
          {
            tag: 'Text',
            uuid: `next-txt-${i}`,
            name: '下钻文字',
            position: [0, 0],
            text: `进入第${i + 1}页 →`,
            style: { fontSize: 15, fontWeight: 600, fillStyle: '#1B68D7', fontFamily: 'Arial, PingFang SC, sans-serif' }
          }
        ]
      } as unknown as DrawingPage['children'][number])
    }
    if (i === 10) {
      children.push({
        tag: 'Box',
        uuid: 'loop-back-home',
        name: '环路返回首页',
        position: [360, 340],
        padding: [12, 8],
        cornerRadius: 6,
        style: { fillStyle: '#F0F5FF', strokeStyle: '#0F766E', lineWidth: 1.5 },
        userData: { pageLink: { targetPageId: 'page-1' } },
        children: [
          {
            tag: 'Text',
            uuid: 'loop-back-home-txt',
            name: '环路文字',
            position: [0, 0],
            text: '← 环路跳回第1页入口',
            style: { fontSize: 15, fontWeight: 600, fillStyle: '#0F766E', fontFamily: 'Arial, PingFang SC, sans-serif' }
          }
        ]
      } as unknown as DrawingPage['children'][number])
    }
    if (i === 11) {
      children.push({
        tag: 'Rect',
        uuid: 'leaf-11-rect',
        name: '第11页终点框',
        position: [360, 220],
        width: 140,
        height: 60,
        style: { fillStyle: '#C9362B' }
      } as unknown as DrawingPage['children'][number])
    }
    pages.push({ id: pageId, name: pageName, children })
  }

  const chainDoc: Drawing = {
    schemaVersion: 2,
    project,
    children: JSON.parse(JSON.stringify(pages[0].children)),
    pages,
    activePageId: 'page-1'
  }
  await load(page, chainDoc)
  await expect(page.locator('.dx-project-title')).toContainText('十一页下钻封顶验证')

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  const pageNav = run.getByTestId('preview-page-nav')
  await expect(pageNav).toContainText('第1页入口')

  const boundsBtn = run.getByRole('button', { name: '视野范围限制' })
  if ((await boundsBtn.getAttribute('aria-pressed')) === 'true') {
    await boundsBtn.click()
  }

  const clickTargetOnCurrentPage = async (searchName: string) => {
    await run.getByRole('button', { name: '设备与测点检索' }).click()
    const dlg = page.locator('.dx-tag-search-modal')
    await expect(dlg).toBeVisible()
    await dlg.getByRole('textbox', { name: '搜索设备或测点' }).fill(searchName)
    await dlg.locator('.dx-tag-search-item').filter({ hasText: searchName }).first().click()
    await expect(dlg).toBeHidden()
    const box = (await run.locator('.dx-run-canvas').boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }

  // 连续下钻 9 次到达第 10 页（面包屑栈深度达到上限 10：第1页入口 .. 第10页）
  for (let i = 1; i <= 9; i++) {
    await clickTargetOnCurrentPage(`下钻至第${i + 1}页`)
    await expect(pageNav.locator('.dx-run-crumb.is-current')).toHaveText(`第${i + 1}页`)
    await expect(pageNav.locator('.dx-run-crumb').first()).toHaveText('第1页入口')
  }
  await expect(pageNav.locator('.dx-run-crumb')).toHaveCount(10)

  // 在第 10 页继续点击下钻至第 11 页（含连续第 10、11 次下钻尝试）：必须硬拦截停留在第 10 页、保留入口页在面包屑首位并弹出上限提示
  await clickTargetOnCurrentPage('下钻至第11页')
  await expect(page.locator('.ant-message-warning').last()).toContainText(
    '已达最大下钻深度（10 层），请返回上级画面或通过页面下拉直切'
  )
  await expect(pageNav.locator('.dx-run-crumb.is-current')).toHaveText('第10页')
  await expect(pageNav.locator('.dx-run-crumb')).toHaveCount(10)
  await expect(pageNav.locator('.dx-run-crumb').first()).toHaveText('第1页入口')

  await clickTargetOnCurrentPage('下钻至第11页')
  await expect(pageNav.locator('.dx-run-crumb.is-current')).toHaveText('第10页')
  await expect(pageNav.locator('.dx-run-crumb').first()).toHaveText('第1页入口')

  // 在满 10 层状态下点击环路跳回入口页：依然正常折叠返回 [第1页入口]，不误拦环路折叠
  await clickTargetOnCurrentPage('环路返回首页')
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toHaveCount(0)
  await expect(pageNav).toContainText('第1页入口')
  await expect(pageNav).toContainText('(1/11)')
})

const shotsDir = process.env.DX_WAVE3_SHOTS_DIR
if (shotsDir) {
  test('Wave 3 真机实拍图采集（4 张桌面/夜间/台账/移动端实拍）', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await openMultiPageDemoFromMenu(page)

    // 1. wave3-editor-multipage-light.png（1440×900 白日宣纸：编辑态多页签条 + 右侧检查器「页面跳转（下钻）」配置）
    await page.keyboard.press('Control+k')
    const searchModal = page.locator('.dx-tag-search-modal')
    await searchModal.getByRole('textbox', { name: '搜索设备或测点' }).fill('p1-coil-tr1')
    await searchModal.locator('.dx-tag-search-item').first().click()
    await page.getByRole('button', { name: '缩放比例' }).click()
    await page.getByRole('menuitem', { name: /适合窗口/ }).click()
    await page.locator('.dx-property-side').getByRole('button', { name: '数据绑定' }).click()
    await expect(page.locator('.dx-page-link-section__badge')).toContainText('跳转 → 1号主变与馈线细节')
    await page.screenshot({
      path: path.join(shotsDir, 'wave3-editor-multipage-light.png'),
      animations: 'disabled'
    })

    // 2. wave3-manager-crosspage-light.png（1440×900 白日宣纸：数据台账跨页统计与带页名定位按钮）
    await page.getByRole('button', { name: '数据台账 · 数据管理' }).click()
    const dm = page.getByRole('dialog', { name: '工程数据管理' })
    await expect(dm).toBeVisible()
    await dm.locator('.dx-data-manager__table tbody tr').filter({ hasText: 'T01' }).first().click()
    await expect(dm.locator('.dx-data-manager__ref-list')).toContainText('主接线总图')
    await expect(dm.locator('.dx-data-manager__ref-list')).toContainText('1号主变与馈线细节')
    await page.screenshot({
      path: path.join(shotsDir, 'wave3-manager-crosspage-light.png'),
      animations: 'disabled'
    })
    await dm.getByRole('button', { name: '关闭工程数据管理' }).click()

    // 3. wave3-preview-drilldown-dark.png（1440×900 夜间深黛玄墨：运行预览下钻至子画面 + 左上 ← 返回 面包屑 + 聚焦主变实时遥测抽屉）
    await page.getByRole('button', { name: '运行预览' }).click()
    const run = page.getByRole('dialog', { name: '运行预览' })
    await expect(run).toBeVisible()
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    const boundsBtn = run.getByRole('button', { name: '视野范围限制' })
    const wasLimited = (await boundsBtn.getAttribute('aria-pressed')) === 'true'
    if (wasLimited) await boundsBtn.click()
    await run.getByRole('button', { name: '设备与测点检索' }).click()
    const runSearch = page.locator('.dx-tag-search-modal')
    await expect(runSearch).toBeVisible()
    await runSearch.getByRole('textbox', { name: '搜索设备或测点' }).fill('下钻：1号主变与馈线细节')
    await runSearch.locator('.dx-tag-search-item').first().click()
    await expect(runSearch).toBeHidden()
    const cBox = (await run.locator('.dx-run-canvas').boundingBox())!
    await page.mouse.click(cBox.x + cBox.width / 2, cBox.y + cBox.height / 2)
    if (wasLimited) await boundsBtn.click()

    await expect(run.getByTestId('preview-page-nav').getByRole('button', { name: '返回上一页' })).toBeVisible()
    const tempRow = run.locator('.dx-live .dx-signal[data-point-id="tr1-temp"]')
    await tempRow.locator('.dx-signal-row').click()
    await expect(tempRow.locator('svg[aria-label="测点实时趋势"]')).toBeVisible()
    await page.screenshot({
      path: path.join(shotsDir, 'wave3-preview-drilldown-dark.png'),
      animations: 'disabled'
    })

    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await run.getByRole('button', { name: '返回编辑' }).click()

    // 4. wave3-mobile-390-pages.png（390×844 手机端：多页折叠下拉胶囊 + 底部三浮岛零重叠）
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.dx-page-tabs.is-mobile')).toBeVisible()
    await expect(page.locator('.dx-page-tabs__mobile-trigger')).toContainText('主接线总图')
    await expect(page.locator('.dx-page-tabs__mobile-trigger')).toContainText('(1/2)')
    await page.screenshot({
      path: path.join(shotsDir, 'wave3-mobile-390-pages.png'),
      animations: 'disabled'
    })
  })
}
