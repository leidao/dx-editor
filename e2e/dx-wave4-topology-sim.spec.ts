import path from 'node:path'
import type { Drawing } from '../src/monitor/model'
import {
  blank,
  download,
  expect,
  expectDrawing,
  openEditor,
  openEngineeringMenu,
  restoreAtStartup,
  station,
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

async function openMultiPageDemoFromMenu(page: Page) {
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: '东港配电示范 · 多画面下钻（2 页）' }).click()
  await expect(page.locator('.dx-project-title')).toContainText('东港变电站 · 多页分级监控示范工程')
}

async function selectAntOption(page: Page, selectAriaLabel: string, optionText: string | RegExp) {
  const selectBox = page
    .locator('.dx-property-side')
    .getByRole('combobox', { name: selectAriaLabel })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await selectBox.click()
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toBeVisible()
  await dropdown.locator('.ant-select-item-option').filter({ hasText: optionText }).first().click()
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

async function locateToCanvasCenter(page: Page, runDialog: ReturnType<Page['getByRole']>, keyword: string) {
  await runDialog.getByRole('button', { name: '设备与测点检索' }).click()
  const dlg = page.locator('.dx-tag-search-modal')
  await expect(dlg).toBeVisible()
  await dlg.getByRole('textbox', { name: '搜索设备或测点' }).fill(keyword)
  await dlg.locator('.dx-tag-search-item').filter({ hasText: keyword }).first().click()
  await expect(dlg).toBeHidden()
  const box = (await runDialog.locator('.dx-run-canvas').boundingBox())!
  return { cx: box.x + box.width / 2, cy: box.y + box.height / 2 }
}

function symbolPortPos(doc: Drawing, imgIndex: number, portIdx = 0) {
  const imgs = doc.children.filter(node => node.tag === 'Img')
  const img = imgs[imgIndex]
  const ox = Array.isArray(img.offset) ? Number(img.offset[0] ?? 0) : 0
  const oy = Array.isArray(img.offset) ? Number(img.offset[1] ?? 0) : 0
  const port = img.userData.ellipseData[portIdx]
  return {
    x: img.position[0] + ox + port.x,
    y: img.position[1] + oy + port.y
  }
}

test('AC1 & AC2: 澄江 110kV 拓扑仿真默认关闭、QF101 分闸失电停流防反灌、QF100 母联转供复电、遥测双向同步、工况切换与退出 0 污染', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  const baselineDoc = await download(page)

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  // 硬红线：进入预览时拓扑仿真默认关闭
  const simBtn = run.getByTestId('topology-sim-toggle')
  await expect(simBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(run.getByTestId('topology-energized-count')).toHaveCount(0)
  await expect(run.getByTestId('topology-sim-reset')).toHaveCount(0)

  // 开启拓扑仿真：显示初始带电计数
  await simBtn.click()
  await expect(simBtn).toHaveAttribute('aria-pressed', 'true')
  const initialCount = await parseEnergizedPair(page)
  expect(initialCount.total).toBeGreaterThan(70)
  expect(initialCount.energized).toBeGreaterThan(60)

  await disableBoundsLimitIfActive(run)

  // 定位并悬停 1 号进线断路器 QF101：验证 pointer 光标与开关提示语
  const qf101Pt = await locateToCanvasCenter(page, run, '江北线进线断路器')
  await page.mouse.move(qf101Pt.cx - 8, qf101Pt.cy - 6)
  await page.mouse.move(qf101Pt.cx, qf101Pt.cy)
  await expect
    .poll(() => run.locator('.dx-run-canvas').evaluate(el => (el as HTMLElement).style.cursor))
    .toBe('pointer')
  const tooltip = run.locator('.dx-grid-tooltip')
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('合闸')
  await expect(tooltip).toContainText('点击切换')

  // 1) 点击 QF101 分闸：Ⅰ段母线/主变/8路馈线全线失电（风光储零反灌），带电计数大幅下降，失电支路潮流停转
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  await expect(run.getByTestId('topology-sim-reset')).toBeVisible()
  await expect(run.locator('[data-point-id="q101-closed"] strong')).toHaveText('分闸')
  const afterOpen101 = await parseEnergizedPair(page)
  expect(afterOpen101.energized).toBeLessThan(initialCount.energized - 25)

  // 定位至失电的 1 号主变高压侧上引线，连续采样间隔 220ms 的两帧中心区域像素，确认失电导线潮流动画已彻底停转（先清焦点脉冲）
  await locateToCanvasCenter(page, run, '1 号主变高压侧上引线')
  await run.getByRole('button', { name: '取消图形定位' }).click()
  const centerPixelDiff = await run.locator('.dx-run-canvas canvas').first().evaluate(async (cvs: HTMLCanvasElement) => {
    const ctx = cvs.getContext('2d')!
    const cx = Math.floor(cvs.width / 2)
    const cy = Math.floor(cvs.height / 2)
    const r = 24
    await new Promise(resolve => requestAnimationFrame(resolve))
    const snap1 = ctx.getImageData(cx - r, cy - r, r * 2, r * 2).data
    await new Promise(resolve => setTimeout(resolve, 220))
    await new Promise(resolve => requestAnimationFrame(resolve))
    const snap2 = ctx.getImageData(cx - r, cy - r, r * 2, r * 2).data
    let diff = 0
    for (let i = 0; i < snap1.length; i++) {
      if (Math.abs(snap1[i] - snap2[i]) > 3) diff++
    }
    return diff
  })
  expect(centerPixelDiff).toBe(0)

  // 2) 点击 110kV 分段开关 QF100 合闸：2 号进线经母联转供，Ⅰ段全线恢复带电
  const qf100Pt = await locateToCanvasCenter(page, run, '110 kV 分段开关')
  await page.mouse.click(qf100Pt.cx, qf100Pt.cy)
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('合闸')
  const afterClose100 = await parseEnergizedPair(page)
  expect(afterClose100.energized).toBeGreaterThanOrEqual(initialCount.energized)

  // 3) 再次点击 QF100 分闸：Ⅰ段再度失电
  await page.mouse.click(qf100Pt.cx, qf100Pt.cy)
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('分闸')
  const afterReopen100 = await parseEnergizedPair(page)
  expect(afterReopen100.energized).toBe(afterOpen101.energized)

  // 3b) 切到「2.5D 轴测变电站」：自动隐藏拓扑仿真/重置按钮且绝不弹出「未检测到电源起点」横幅；切回「2D 一次接线」无缝恢复
  const studyBar = run.getByRole('region', { name: '澄江站工况' })
  await studyBar.getByRole('button', { name: '2.5D 轴测变电站' }).click()
  await expect(studyBar.getByRole('button', { name: '2.5D 轴测变电站' })).toHaveAttribute('aria-pressed', 'true')
  await expect(run.getByTestId('topology-sim-toggle')).toHaveCount(0)
  await expect(run.getByTestId('topology-sim-reset')).toHaveCount(0)
  await expect(run.getByTestId('topology-no-source-banner')).toHaveCount(0)

  await studyBar.getByRole('button', { name: '2D 一次接线' }).click()
  await expect(studyBar.getByRole('button', { name: '2D 一次接线' })).toHaveAttribute('aria-pressed', 'true')
  await expect(run.getByTestId('topology-sim-toggle')).toBeVisible()
  await expect(run.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(run.getByTestId('topology-sim-reset')).toBeVisible()
  expect((await parseEnergizedPair(page)).energized).toBe(afterOpen101.energized)
  await disableBoundsLimitIfActive(run)

  // 4) 右侧遥测抽屉手动修改布尔测点 -> 画布拓扑带电状态双向同步重算
  const q100Signal = run.locator('.dx-signal[data-point-id="q100-closed"]')
  await q100Signal.locator('.dx-signal-row').click()
  await q100Signal.getByRole('button', { name: '合闸', exact: true }).click()
  await expect.poll(async () => (await parseEnergizedPair(page)).energized).toBe(afterClose100.energized)

  // 5) 点击顶栏「重置开关」一键恢复初始分列态（拓扑仿真保持开启，重置按钮回到禁用态）
  await run.getByTestId('topology-sim-reset').click()
  await expect(run.getByTestId('topology-sim-reset')).toBeDisabled()
  await expect.poll(async () => (await parseEnergizedPair(page)).energized).toBe(initialCount.energized)

  // 6) 在手操开关后切换澄江顶栏工况（如「进线转供」）：自动清空手操 switchOverrides 并按新工况重算
  const qf101Again = await locateToCanvasCenter(page, run, '江北线进线断路器')
  await page.mouse.click(qf101Again.cx, qf101Again.cy)
  await expect(run.getByTestId('topology-sim-reset')).toBeEnabled()
  const studyRegion = run.getByRole('region', { name: '澄江站工况' })
  await studyRegion.getByRole('button', { name: '进线转供', exact: true }).click()
  await expect(run.getByTestId('topology-sim-reset')).toBeDisabled()
  await studyRegion.getByRole('button', { name: '查看重点' }).click()
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('合闸')
  expect((await parseEnergizedPair(page)).energized).toBeGreaterThanOrEqual(initialCount.energized)

  // 恢复限位并退出预览：导出 JSON 与进入前 100% 一致，0 污染
  await run.getByRole('button', { name: '视野范围限制' }).click()
  await run.getByRole('button', { name: '返回编辑' }).click()
  const afterExitDoc = await download(page)
  expect(afterExitDoc).toEqual(baselineDoc)
})

test('AC2b: 东港多页工程开关兼带下钻双钮浮卡（>=40px 触控高）、Shift+单击直切与独立查看器 (?mode=viewer) 拓扑倒闸', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await openMultiPageDemoFromMenu(page)

  // 给「1 号进线断路器」同时绑定下钻至「1号主变与馈线细节」，构造“既为开关又带 pageLink”复合图元
  await page.keyboard.press('Control+k')
  const searchModal = page.locator('.dx-tag-search-modal')
  await searchModal.getByRole('textbox', { name: '搜索设备或测点' }).fill('1 号进线断路器')
  await searchModal.locator('.dx-tag-search-item').filter({ hasText: '1 号进线断路器' }).first().click()
  await page.locator('.dx-property-side').getByRole('button', { name: '数据绑定' }).click()
  await selectAntOption(page, '目标页面', '1号主变与馈线细节')

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await run.getByTestId('topology-sim-toggle').click()
  const initPair = await parseEnergizedPair(page)
  expect(initPair.energized).toBe(20)
  expect(initPair.total).toBe(21)

  await disableBoundsLimitIfActive(run)
  const qf101Pt = await locateToCanvasCenter(page, run, '1 号进线断路器')

  // 悬停提示明确展示「点击操作开关或下钻」
  await page.mouse.move(qf101Pt.cx - 6, qf101Pt.cy - 6)
  await page.mouse.move(qf101Pt.cx, qf101Pt.cy)
  await expect(run.locator('.dx-grid-tooltip')).toContainText('点击操作开关或下钻')

  // 普通单击弹出双钮轻浮操作卡，两个按钮高度均 >= 40px
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  const popover = run.getByTestId('topology-switch-popover')
  await expect(popover).toBeVisible()
  const toggleBtn = popover.getByRole('button', { name: '分闸' })
  const drillBtn = popover.getByRole('button', { name: '进入子画面' })
  expect((await toggleBtn.boundingBox())!.height).toBeGreaterThanOrEqual(40)
  expect((await drillBtn.boundingBox())!.height).toBeGreaterThanOrEqual(40)

  // 点击浮卡「分闸」-> 10kV Ⅰ段母线失电
  await toggleBtn.click()
  await expect(popover).toHaveCount(0)
  const openPair = await parseEnergizedPair(page)
  expect(openPair.energized).toBeLessThan(initPair.energized)

  // Shift+单击直接原地翻转回「合闸」，不弹浮卡
  await page.keyboard.down('Shift')
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  await page.keyboard.up('Shift')
  await expect(popover).toHaveCount(0)
  expect((await parseEnergizedPair(page)).energized).toBe(initPair.energized)

  // 再次单击并在浮卡点「进入子画面 ↗」顺利下钻至第 2 页
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  await expect(popover).toBeVisible()
  await popover.getByRole('button', { name: '进入子画面' }).click()
  await expect(run.getByTestId('preview-page-nav')).toContainText('1号主变与馈线细节')
  const p2Pair = await parseEnergizedPair(page)
  expect(p2Pair.energized).toBe(p2Pair.total)

  // 独立查看器 (?mode=viewer) 验证东港多页主图 QF101 分闸失电 + QF100 母联合闸转供复电
  await page.goto('./?mode=viewer')
  await page.getByRole('button', { name: '运行多页下钻示范' }).click()
  const viewerRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerRun).toBeVisible()
  await expect(viewerRun.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'false')
  await viewerRun.getByTestId('topology-sim-toggle').click()
  const vInit = await parseEnergizedPair(page)

  await disableBoundsLimitIfActive(viewerRun)
  const v101 = await locateToCanvasCenter(page, viewerRun, '1 号进线断路器')
  await page.mouse.click(v101.cx, v101.cy)
  const vOpen = await parseEnergizedPair(page)
  expect(vOpen.energized).toBeLessThan(vInit.energized)

  const v100 = await locateToCanvasCenter(page, viewerRun, '10 kV 母联开关')
  await page.mouse.click(v100.cx, v100.cy)
  const vRestored = await parseEnergizedPair(page)
  expect(vRestored.energized).toBeGreaterThan(vOpen.energized)
})

test('AC3: 零测点纯手绘倒闸（空白页拖入 电源 + 断路器1 + 负荷 导线连通，0 测点 0 绑定实时分合传导）', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await blank(page)
  const stage = page.locator('#dx_container')

  // 依次放置内置「电源」->「断路器1」->「负荷」（0 设备台账、0 测点、0 绑定）
  await page.getByRole('button', { name: '放置电源', exact: true }).click()
  await stage.click({ position: { x: 160, y: 240 } })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')

  await page.getByRole('button', { name: '放置断路器1', exact: true }).click()
  await stage.click({ position: { x: 360, y: 255 } })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  await page.getByRole('button', { name: '放置负荷', exact: true }).click()
  await stage.click({ position: { x: 580, y: 250 } })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')

  const placedDoc = await download(page)
  expect(placedDoc.project.entities).toHaveLength(0)
  expect(placedDoc.project.points).toHaveLength(0)

  // 用真实「导线」工具连接：电源右端口(port 1) -> 断路器1左端口(port 1)，断路器1右端口(port 0) -> 负荷端口(port 0)
  const pSrcRight = symbolPortPos(placedDoc, 0, 1)
  const pCbLeft = symbolPortPos(placedDoc, 1, 1)
  const pCbRight = symbolPortPos(placedDoc, 1, 0)
  const pLoadTop = symbolPortPos(placedDoc, 2, 0)

  await page.getByRole('button', { name: '导线', exact: true }).click()
  await stage.click({ position: pSrcRight })
  await stage.click({ position: pCbLeft })
  await expect(page.locator('.dx-status')).toContainText('4 个图形')

  await stage.click({ position: pCbRight })
  await stage.click({ position: pLoadTop })
  await expect(page.locator('.dx-status')).toContainText('5 个图形')
  await page.keyboard.press('Escape')

  // 进入运行预览并开启拓扑仿真：初始 5/5 全带电
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await run.getByTestId('topology-sim-toggle').click()
  expect(await parseEnergizedPair(page)).toEqual({ energized: 5, total: 5 })

  // 在「适合窗口」全景下（fit 自动清空焦点脉冲框），采样右侧（x >= 64%）下游导线 + 负荷相对宣纸底 (#F3EFE6) 的墨迹最大明度反差
  const measureDownstreamMaxInkDrop = async () => {
    await run.getByRole('button', { name: '适合窗口' }).click()
    return run.locator('.dx-run-canvas canvas').first().evaluate(async (cvs: HTMLCanvasElement) => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const ctx = cvs.getContext('2d')!
      const x0 = Math.floor(cvs.width * 0.64)
      const data = ctx.getImageData(x0, 0, cvs.width - x0, cvs.height).data
      let maxDrop = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 180) {
          const drop = 243 - data[i]
          if (drop > maxDrop) maxDrop = drop
        }
      }
      return maxDrop
    })
  }

  // 带电态：深墨原色 (#254F82 / #1B2E2C) 与宣纸底反差 > 150
  const liveDrop = await measureDownstreamMaxInkDrop()
  expect(liveDrop).toBeGreaterThan(150)

  // 点击零测点断路器1 分闸
  await disableBoundsLimitIfActive(run)
  const cbPt = await locateToCanvasCenter(page, run, '断路器1')
  await page.mouse.click(cbPt.cx, cbPt.cy)

  // 分闸后仅电源 + 上游导线带电（2/5），下游导线与负荷降为低饱和枯墨灰 #8C8880 @ 0.58 alpha
  await expect.poll(async () => (await parseEnergizedPair(page)).energized).toBe(2)
  await expect(run.getByTestId('topology-sim-reset')).toBeVisible()
  const deadDrop = await measureDownstreamMaxInkDrop()
  expect(deadDrop).toBeLessThan(120)
  expect(deadDrop).toBeLessThan(liveDrop - 60)

  // 再次点击断路器1 合闸：下游立即恢复 5/5 带电深墨原色
  const cbPt2 = await locateToCanvasCenter(page, run, '断路器1')
  await page.mouse.click(cbPt2.cx, cbPt2.cy)
  await expect.poll(async () => (await parseEnergizedPair(page)).energized).toBe(5)
  const restoredDrop = await measureDownstreamMaxInkDrop()
  expect(restoredDrop).toBeGreaterThan(150)
  expect(Math.abs(restoredDrop - liveDrop)).toBeLessThanOrEqual(8)
})

test('AC4 & AC6: 无电源页零误涂灰与顶部轻提示、接地刀闸禁反送、检查器显式「拓扑角色」导出与刷新草稿恢复往返', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await blank(page)
  const stage = page.locator('#dx_container')

  // 拖入两个普通变压器图元 + 一个接地刀闸并用导线串联（全页 0 电源！）
  await page.getByRole('button', { name: '放置两卷变', exact: true }).click()
  await stage.click({ position: { x: 180, y: 200 } })
  await page.getByRole('button', { name: '放置两卷变', exact: true }).click()
  await stage.click({ position: { x: 380, y: 200 } })
  await page.getByRole('button', { name: '放置接地刀闸', exact: true }).click()
  await stage.click({ position: { x: 560, y: 200 } })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')

  const rawDoc = await download(page)
  await page.getByRole('button', { name: '导线', exact: true }).click()
  await stage.click({ position: symbolPortPos(rawDoc, 0, 1) })
  await stage.click({ position: symbolPortPos(rawDoc, 1, 0) })
  await stage.click({ position: symbolPortPos(rawDoc, 1, 1) })
  await stage.click({ position: symbolPortPos(rawDoc, 2, 0) })
  await expect(page.locator('.dx-status')).toContainText('5 个图形')
  await page.keyboard.press('Escape')

  // 1) 无电源页进入预览开启拓扑仿真：展示轻提示，且画布像素与开启前 100% 一致（绝不误涂灰！）
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const hashCanvasPixels = () =>
    run.locator('.dx-run-canvas canvas').first().evaluate(async (cvs: HTMLCanvasElement) => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const data = cvs.getContext('2d')!.getImageData(0, 0, cvs.width, cvs.height).data
      let sum = 0
      for (let i = 0; i < data.length; i += 16) sum = (sum * 31 + data[i]) >>> 0
      return sum
    })

  // 等待首帧 120ms 静止 SVG 高清离屏位图升级稳定后再采样基准哈希
  await page.waitForTimeout(180)
  const beforeSimHash = await hashCanvasPixels()
  await run.getByTestId('topology-sim-toggle').click()
  const banner = run.getByTestId('topology-no-source-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('当前页未检测到电源起点，可在编辑态检查器将进线图元设为「电源起点」')
  await expect(run.getByTestId('topology-energized-count')).toHaveCount(0)
  expect(await hashCanvasPixels()).toBe(beforeSimHash)

  await run.getByRole('button', { name: '返回编辑' }).click()

  // 2) 在编辑态右侧检查器「数据绑定」配置显式拓扑角色：1号两卷变设为「电源起点」，2号两卷变设为「开关节点 + 默认分闸」
  // 图层列表按顶到底叠放倒序排列：nth(1) 为先放置的左侧 1 号两卷变（imgs[0]），nth(0) 为中间 2 号两卷变（imgs[1]）
  const layerBtn = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') await layerBtn.click()
  const imgRows = page.locator('.dx-library-layer-row').filter({ hasText: '两卷变' })
  await imgRows.nth(1).click()

  const propSide = page.locator('.dx-property-side')
  await propSide.getByRole('button', { name: '数据绑定' }).click()
  const roleSection = propSide.getByTestId('topology-role-section')
  await expect(roleSection).toBeVisible()
  await expect(roleSection).toContainText('自动 · 普通导电')
  await selectAntOption(page, '拓扑角色', '电源起点')

  await imgRows.nth(0).click()
  await propSide.getByRole('button', { name: '数据绑定' }).click()
  await expect(propSide.getByTestId('topology-role-section')).toContainText('自动 · 普通导电')
  await selectAntOption(page, '拓扑角色', '开关节点')
  await expect(propSide.getByRole('combobox', { name: '默认初始状态' })).toBeVisible()
  await selectAntOption(page, '默认初始状态', '分闸')
  // 严格校验「拓扑角色」小节最多 2 个交互控件
  await expect(propSide.getByTestId('topology-role-section').locator('[role="combobox"]')).toHaveCount(2)
  await expect(propSide.getByTestId('topology-role-section').locator('button')).toHaveCount(0)

  // 等待本地草稿落盘后刷新页面：恢复草稿后显式配置完整还原
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('dx-editor-draft-v1') ?? ''))
    .toContain('"topologyRole"')
  page.once('dialog', dialog => dialog.accept())
  await page.reload()
  await restoreAtStartup(page)
  const layerBtnAfter = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtnAfter.getAttribute('aria-pressed')) !== 'true') await layerBtnAfter.click()
  await page.locator('.dx-library-layer-row').filter({ hasText: '两卷变' }).nth(0).click()
  await page.locator('.dx-property-side').getByRole('button', { name: '数据绑定' }).click()
  await expect(page.locator('.dx-property-side').getByTestId('topology-role-section')).toContainText('开关节点')
  await expect(page.locator('.dx-property-side').getByTestId('topology-role-section')).toContainText('分闸')

  // 导出 JSON 验证：显式配置完整保留，未配置的接地刀闸 0 脏字段
  const configuredDoc = await download(page)
  const imgs = configuredDoc.children.filter(c => c.tag === 'Img')
  expect(imgs[0].userData.topologyRole).toEqual({ role: 'source' })
  expect(imgs[1].userData.topologyRole).toEqual({ role: 'switch', defaultClosed: false })
  expect('topologyRole' in imgs[2].userData).toBe(false)

  // 3) 再次进入预览开拓扑仿真：初始 2/5 带电（显式开关默认分闸阻断），即便合上最右侧接地刀闸也绝不反向点亮下游
  await page.getByRole('button', { name: '运行预览' }).click()
  const run2 = page.getByRole('dialog', { name: '运行预览' })
  await run2.getByTestId('topology-sim-toggle').click()
  expect(await parseEnergizedPair(page)).toEqual({ energized: 2, total: 5 })
  await disableBoundsLimitIfActive(run2)
  const esPt = await locateToCanvasCenter(page, run2, '接地刀闸')
  await page.mouse.click(esPt.cx, esPt.cy)
  // 接地刀闸合闸后带电数严格保持 2/5，绝不误当电源反送！
  expect(await parseEnergizedPair(page)).toEqual({ energized: 2, total: 5 })
  await run2.getByRole('button', { name: '返回编辑' }).click()

  // 4) 切回「自动 · 普通导电」后导出 JSON：彻底清除 userData.topologyRole，绝不留脏字段
  await selectAntOption(page, '拓扑角色', '自动 · 普通导电')
  const resetDoc = await download(page)
  expect('topologyRole' in resetDoc.children.filter(c => c.tag === 'Img')[1].userData).toBe(false)
})

test('AC5 & AC7: 1280×800 与 390×844 双视口顶栏零重叠零溢出，宣纸与深黛双主题 WCAG AA 对比度 >= 4.5:1', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await station(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()

  await run.getByTestId('topology-sim-toggle').click()
  await disableBoundsLimitIfActive(run)
  const qf101 = await locateToCanvasCenter(page, run, '1 号进线断路器')
  await page.mouse.click(qf101.cx, qf101.cy)
  await expect(run.getByTestId('topology-sim-reset')).toBeVisible()

  const assertHeaderGeometry = async (expectedVw: number) => {
    const m = await page.evaluate(() => {
      const header = document.querySelector('.dx-run-header')!
      const title = document.querySelector('.dx-run-title')!.getBoundingClientRect().toJSON()
      const modeBarEl = document.querySelector('.dx-run-mode-bar') as HTMLElement | null
      const modeBar =
        modeBarEl && getComputedStyle(modeBarEl).display !== 'none'
          ? modeBarEl.getBoundingClientRect().toJSON()
          : null
      const sim = document.querySelector('[data-testid="topology-sim-toggle"]')!.getBoundingClientRect().toJSON()
      const reset = document.querySelector('[data-testid="topology-sim-reset"]')!.getBoundingClientRect().toJSON()
      const search = document.querySelector('.dx-run-search')!.getBoundingClientRect().toJSON()
      return {
        vw: window.innerWidth,
        docScrollW: document.documentElement.scrollWidth,
        headerOverflow: header.scrollWidth - header.clientWidth,
        title,
        modeBar,
        sim,
        reset,
        search
      }
    })
    expect(m.vw).toBe(expectedVw)
    expect(m.docScrollW).toBeLessThanOrEqual(expectedVw)
    expect(m.headerOverflow).toBeLessThanOrEqual(1)
    expect(m.title.width).toBeGreaterThanOrEqual(36)
    if (m.modeBar) {
      expect(rectsOverlap(m.title, m.modeBar)).toBe(false)
      expect(rectsOverlap(m.modeBar, m.sim)).toBe(false)
    }
    expect(rectsOverlap(m.title, m.sim)).toBe(false)
    expect(rectsOverlap(m.sim, m.reset)).toBe(false)
    expect(rectsOverlap(m.reset, m.search)).toBe(false)
  }

  // 1280×800 宣纸白日主题对比度与布局
  await assertHeaderGeometry(1280)
  await assertZeroHardClipWithoutEllipsis(page, 'wave4-preview-light@1280x800')
  expect(await computeContrast(page, '[data-testid="topology-sim-toggle"]')).toBeGreaterThanOrEqual(4.5)
  expect(await computeContrast(page, '[data-testid="topology-energized-count"]')).toBeGreaterThanOrEqual(4.5)
  expect(await computeContrast(page, '[data-testid="topology-sim-reset"]')).toBeGreaterThanOrEqual(4.5)

  // 1280×800 深黛玄墨夜间主题对比度与布局
  await run.getByTestId('preview-more-menu').click()
  await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await assertHeaderGeometry(1280)
  await expect.poll(() => computeContrast(page, '[data-testid="topology-sim-toggle"]')).toBeGreaterThanOrEqual(4.5)
  await expect.poll(() => computeContrast(page, '[data-testid="topology-energized-count"]')).toBeGreaterThanOrEqual(4.5)
  await expect.poll(() => computeContrast(page, '[data-testid="topology-sim-reset"]')).toBeGreaterThanOrEqual(4.5)

  // 390×844 移动端窄屏双主题零溢出零重叠，且「拓扑」/「重置」短文案清晰可见（不只留裸图标）
  await page.setViewportSize({ width: 390, height: 844 })
  await assertHeaderGeometry(390)
  const narrowLabels = await page.evaluate(() => {
    const simLabel = document.querySelector('.dx-topo-sim-label') as HTMLElement | null
    const resetLabel = document.querySelector('.dx-topo-reset-label') as HTMLElement | null
    return {
      simText: simLabel?.innerText.trim() ?? '',
      simWidth: simLabel?.getBoundingClientRect().width ?? 0,
      resetText: resetLabel?.innerText.trim() ?? '',
      resetWidth: resetLabel?.getBoundingClientRect().width ?? 0
    }
  })
  expect(narrowLabels.simText).toBe('拓扑')
  expect(narrowLabels.simWidth).toBeGreaterThanOrEqual(20)
  expect(narrowLabels.resetText).toBe('重置')
  expect(narrowLabels.resetWidth).toBeGreaterThanOrEqual(20)
  await assertZeroHardClipWithoutEllipsis(page, 'wave4-preview-dark@390x844')
  await run.getByTestId('preview-more-menu').click()
  await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await assertHeaderGeometry(390)
  await assertZeroHardClipWithoutEllipsis(page, 'wave4-preview-light@390x844')
})

test('长洲地理节点地图（2D + 2.5D）隐藏电气拓扑仿真且零误报横幅，澄江 390×844 极小缩放（zoom < 0.35）微标自适应瘦身', async ({
  page
}) => {
  // 1) 澄江 390×844 窄屏全站适配（zoom < 0.35）：开启拓扑仿真 + 拉开 QF101，验证小圆点微标正常绘制且放大 >= 35% 无缝切换胶囊徽标
  await page.setViewportSize({ width: 390, height: 844 })
  await openEditor(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const cjRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(cjRun).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const zoomText = await cjRun.getByRole('navigation', { name: '运行视图' }).locator('output').textContent()
  expect(parseInt(zoomText || '100', 10)).toBeLessThan(35)

  await cjRun.getByTestId('topology-sim-toggle').click()
  expect((await parseEnergizedPair(page)).total).toBeGreaterThan(70)
  await expect(cjRun.locator('.dx-topo-sim-label')).toHaveText('拓扑', { useInnerText: true })
  await cjRun.getByRole('button', { name: '返回编辑' }).click()

  // 2) 从工程菜单载入长洲主网节点地图：进入运行预览验证 2D 与 2.5D 均隐藏拓扑仿真按钮且绝不弹出「未检测到电源起点」横幅
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /长洲主网节点地图/ }).click()
  await expect(page.locator('.dx-project-title')).toContainText('长洲主网节点地图')

  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const gridRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(gridRun).toBeVisible()
  const gridStudy = gridRun.getByRole('region', { name: '长洲电网运行工况' })
  await expect(gridStudy).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await expect(gridRun.getByTestId('topology-sim-toggle')).toHaveCount(0)
  await expect(gridRun.getByTestId('topology-sim-reset')).toHaveCount(0)
  await expect(gridRun.getByTestId('topology-no-source-banner')).toHaveCount(0)

  await gridStudy.getByRole('button', { name: '2.5D 立体沙盘' }).click()
  await expect(gridStudy.getByRole('button', { name: '2.5D 立体沙盘' })).toHaveAttribute('aria-pressed', 'true')
  await expect(gridRun.getByTestId('topology-sim-toggle')).toHaveCount(0)
  await expect(gridRun.getByTestId('topology-sim-reset')).toHaveCount(0)
  await expect(gridRun.getByTestId('topology-no-source-banner')).toHaveCount(0)
})

const shotsDir = process.env.DX_WAVE4_SHOTS_DIR
if (shotsDir) {
  test('Wave 4 真机实拍图采集（4 张 1440×900 夜间失电/母联转供/白日东港/检查器拓扑角色实拍）', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)

    // 进入澄江 110kV 运行预览并切至深黛夜间主题
    await page.getByRole('button', { name: '运行预览' }).click()
    const run = page.getByRole('dialog', { name: '运行预览' })
    await expect(run).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await run.getByTestId('topology-sim-toggle').click()

    await disableBoundsLimitIfActive(run)

    // 1. wave4-chengjiang-deenergized-dark.png：拉开 QF101 后 I 段失电变灰停流、II 段带电发光 + 合/分开关徽标
    const qf101 = await locateToCanvasCenter(page, run, '江北线进线断路器')
    await page.mouse.click(qf101.cx, qf101.cy)
    await run.getByRole('button', { name: '适合窗口' }).click()
    await run.getByRole('button', { name: '收起监视面板' }).click()
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(shotsDir, 'wave4-chengjiang-deenergized-dark.png'),
      animations: 'disabled'
    })

    // 2. wave4-chengjiang-bustie-restored-dark.png：合上 QF100 母联后，I 段全线转供重新带电亮起 + 顶栏「手操仿真中·重置开关」
    const qf100 = await locateToCanvasCenter(page, run, '110 kV 分段开关')
    await page.mouse.click(qf100.cx, qf100.cy)
    await run.getByRole('button', { name: '适合窗口' }).click()
    await expect(run.getByTestId('topology-sim-reset')).toContainText('重置开关')
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(shotsDir, 'wave4-chengjiang-bustie-restored-dark.png'),
      animations: 'disabled'
    })

    // 切回亮色宣纸主题并返回编辑，打开东港配电室示例
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await run.getByRole('button', { name: '视野范围限制' }).click()
    await run.getByRole('button', { name: '返回编辑' }).click()

    await station(page)

    // 3. wave4-donggang-sim-light.png：东港变电站白日宣纸拉开 QF101 后的清晰亮/灰对比与 合/分 徽标
    await page.getByRole('button', { name: '运行预览' }).click()
    const dgRun = page.getByRole('dialog', { name: '运行预览' })
    await expect(dgRun).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    await dgRun.getByTestId('topology-sim-toggle').click()
    await disableBoundsLimitIfActive(dgRun)
    const dgQf101 = await locateToCanvasCenter(page, dgRun, '1 号进线断路器')
    await page.mouse.click(dgQf101.cx, dgQf101.cy)
    await dgRun.getByRole('button', { name: '适合窗口' }).click()
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(shotsDir, 'wave4-donggang-sim-light.png'),
      animations: 'disabled'
    })
    await dgRun.getByRole('button', { name: '视野范围限制' }).click()
    await dgRun.getByRole('button', { name: '返回编辑' }).click()

    // 4. wave4-inspector-role-light.png：编辑态白日宣纸右侧检查器「数据绑定」Tab 下的「拓扑角色」配置小节
    await page.keyboard.press('Control+k')
    const searchDlg = page.locator('.dx-tag-search-modal')
    await searchDlg.getByRole('textbox', { name: '搜索设备或测点' }).fill('1 号进线断路器')
    await searchDlg.locator('.dx-tag-search-item').filter({ hasText: '1 号进线断路器' }).first().click()
    await page.getByRole('button', { name: '缩放比例' }).click()
    await page.getByRole('menuitem', { name: /适合窗口/ }).click()
    await page.locator('.dx-property-side').getByRole('button', { name: '数据绑定' }).click()
    await expect(page.locator('.dx-property-side').getByTestId('topology-role-section')).toBeVisible()
    await page.screenshot({
      path: path.join(shotsDir, 'wave4-inspector-role-light.png'),
      animations: 'disabled'
    })
  })
}
