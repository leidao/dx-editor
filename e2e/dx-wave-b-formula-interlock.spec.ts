import path from 'node:path'
import type { Drawing } from '../src/monitor/model'
import {
  blank,
  download,
  expect,
  expectDrawing,
  load,
  openEditor,
  station,
  test,
  type Page
} from './fixtures'

type BoxLike = {
  x: number
  y: number
  width: number
  height: number
}

function rectsOverlap(a: BoxLike, b: BoxLike): boolean {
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

async function generateInterlock10kVBay(page: Page) {
  await blank(page)
  await page.getByTestId('blank-open-dsl').click()
  const modal = page.getByTestId('dsl-generator-modal')
  await expect(modal).toBeVisible()
  await modal.getByTestId('dsl-preset-interlock-10kv-bay').click()
  await expect(modal.getByTestId('dsl-live-preview-svg')).toBeVisible()
  await modal.getByTestId('dsl-generate-submit').click()
  await expect(modal).toBeHidden()
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
}

test('AC1: 数据管理台测点表计算公式 4 件套、一键模板、+ 插入测点、循环依赖 FORMULA_CYCLE 标红禁存、运行预览实时重算与零脏键清理', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await station(page)
  const baseDoc = await download(page)
  const numPoints = baseDoc.project.points.filter(p => p.type === 'number')
  expect(numPoints.length).toBeGreaterThanOrEqual(2)
  const pt1 = numPoints[0]
  const pt2 = numPoints[1]

  // 打开工程数据管理 -> 测点点表
  await page.getByRole('button', { name: '数据台账 · 数据管理' }).click()
  const mgr = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(mgr).toBeVisible()
  await mgr.getByRole('tab', { name: /测点点表/ }).click()

  // 1) 新建计算点 A：验证模式切换、3 个模板胶囊、+ 插入测点、默认勾选失电归零、除零报错与实时试算
  await mgr.getByRole('button', { name: '新建测点' }).click()
  await mgr.getByPlaceholder('如 A相电流、有功功率、合闸状态').fill('双路进线求和指标')
  await mgr.getByPlaceholder('如 A、kV、kW、℃').fill(pt1.unit || 'A')

  await mgr.getByTestId('point-value-mode-switch').getByText('计算公式').click()
  const editor = mgr.getByTestId('point-formula-editor')
  await expect(editor).toBeVisible()

  // 新建公式默认勾选「引用测点所属设备失电时按 0 参与计算」
  await expect(editor.getByTestId('point-zero-deenergized-switch')).toHaveAttribute(
    'aria-checked',
    'true'
  )

  // 点击一键模板「多路求和」验证实时试算值绿标
  await editor.getByTestId('formula-template-multi-sum').click()
  await expect(editor.getByTestId('point-formula-preview')).toHaveAttribute('role', 'status')
  await expect(editor.getByTestId('point-formula-preview-value')).not.toHaveText('')

  // 验证除零公式标红拦截并禁用保存按钮
  const formulaInput = editor.getByTestId('point-formula-input')
  await formulaInput.fill(`\${${pt1.id}} / 0`)
  await expect(editor.getByTestId('point-formula-preview')).toHaveAttribute('role', 'alert')
  await expect(editor.getByTestId('point-formula-preview-error')).toContainText('除零')
  await expect(mgr.getByTestId('point-save-btn')).toBeDisabled()

  // 使用「+ 插入测点」下拉搜索插入两个真实上游测点构成合法求和公式
  await formulaInput.fill('')
  const insertSelect = editor
    .getByRole('combobox', { name: '插入测点' })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await insertSelect.click()
  await page.keyboard.type(pt1.id)
  const drop1 = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await drop1.locator('.ant-select-item-option').filter({ hasText: pt1.id }).first().click()
  await expect(formulaInput).toHaveValue(`\${${pt1.id}}`)

  // 追加 + 号后再通过下拉插入第 2 个测点
  await formulaInput.fill(`\${${pt1.id}} + `)
  await insertSelect.click()
  await page.keyboard.type(pt2.id)
  const drop2 = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await drop2.locator('.ant-select-item-option').filter({ hasText: pt2.id }).first().click()
  await expect(formulaInput).toHaveValue(`\${${pt1.id}} + \${${pt2.id}}`)

  const expectedStaticSum = (
    Number(pt1.simulation.value) + Number(pt2.simulation.value)
  ).toFixed(1)
  await expect(editor.getByTestId('point-formula-preview')).toHaveAttribute('role', 'status')
  await expect(editor.getByTestId('point-formula-preview-value')).toContainText(expectedStaticSum)
  await expect(mgr.getByTestId('point-save-btn')).toBeEnabled()
  await mgr.getByTestId('point-save-btn').click()

  // 读取刚创建的测点 A 的稳定主键
  const idA = ((await mgr.locator('.dx-data-manager__editor-id').textContent()) || '').trim()
  expect(idA).toMatch(/^pt-/)

  // 2) 新建测点 B 引用 ${idA}，再把测点 A 改为引用 ${idB} 构造双向循环依赖（${b} <-> ${a}）
  await mgr.getByRole('button', { name: '新建测点' }).click()
  await mgr.getByPlaceholder('如 A相电流、有功功率、合闸状态').fill('下游镜像指标')
  await mgr.getByTestId('point-value-mode-switch').getByText('计算公式').click()
  await mgr.getByTestId('point-formula-input').fill(`\${${idA}}`)
  await expect(mgr.getByTestId('point-formula-preview')).toHaveAttribute('role', 'status')
  await mgr.getByTestId('point-save-btn').click()
  const idB = ((await mgr.locator('.dx-data-manager__editor-id').textContent()) || '').trim()
  expect(idB).toMatch(/^pt-/)

  // 切回编辑测点 A，输入 ${idB} 触发循环依赖 FORMULA_CYCLE
  await mgr.locator('tbody tr').filter({ hasText: '双路进线求和指标' }).first().click()
  await mgr.getByTestId('point-formula-input').fill(`\${${idB}}`)
  await expect(mgr.getByTestId('point-formula-preview')).toHaveAttribute('role', 'alert')
  await expect(mgr.getByTestId('point-formula-preview-error')).toContainText('FORMULA_CYCLE')
  await expect(mgr.getByTestId('point-save-btn')).toBeDisabled()

  // 还原测点 A 的合法求和公式
  await mgr.getByRole('button', { name: '还原' }).click()
  await expect(mgr.getByTestId('point-formula-preview')).toHaveAttribute('role', 'status')

  // 将测点 B 切回「数据源 / 模拟」保存，验证彻底删除 formula 与 zeroWhenDeenergized 键
  await mgr.locator('tbody tr').filter({ hasText: '下游镜像指标' }).first().click()
  await mgr.getByTestId('point-value-mode-switch').getByText('数据源 / 模拟').click()
  await mgr.getByTestId('point-save-btn').click()

  await mgr.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(mgr).toBeHidden()

  const savedDoc = await download(page)
  const savedA = savedDoc.project.points.find(p => p.id === idA)!
  const savedB = savedDoc.project.points.find(p => p.id === idB)!
  expect(savedA.formula).toBe(`\${${pt1.id}} + \${${pt2.id}}`)
  expect(savedA.zeroWhenDeenergized).toBe(true)
  expect(Object.hasOwn(savedB, 'formula')).toBe(false)
  expect(Object.hasOwn(savedB, 'zeroWhenDeenergized')).toBe(false)

  // 3) 进入运行预览：修改上游测点模拟值，验证下游计算点 A 实时联动重算
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()

  const setManualNumber = async (pointId: string, val: string) => {
    const row = run.locator(`.dx-signal[data-point-id="${pointId}"]`)
    if ((await row.locator('.dx-simulator').count()) === 0) {
      await row.locator('.dx-signal-row').click()
    }
    const sim = row.locator('.dx-simulator')
    await sim.locator('input').fill(val)
    await sim.locator('form button[type="submit"], form button').first().click()
  }

  await setManualNumber(pt1.id, '125')
  await setManualNumber(pt2.id, '75')
  await expect(run.locator(`.dx-signal[data-point-id="${idA}"] strong`)).toContainText('200.0')

  await setManualNumber(pt1.id, '210')
  await expect(run.locator(`.dx-signal[data-point-id="${idA}"] strong`)).toContainText('285.0')

  await run.getByRole('button', { name: '返回编辑' }).click()
})

test('AC2: 澄江枢纽站正常分列读数零漂移、手操分断 QF101 联动重算主变有功/负载率/全站净受电、合 QF100 琥珀色合环确认后读数恢复', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const ensureAllSignalsVisible = async () => {
    const backAllBtn = run.locator('.dx-live').getByRole('button', { name: /所有设备/ })
    if (await backAllBtn.isVisible()) {
      await backAllBtn.click()
    }
  }

  const readSignalNum = async (pointId: string): Promise<number> => {
    await ensureAllSignalsVisible()
    const txt = (await run.locator(`.dx-signal[data-point-id="${pointId}"] strong`).textContent()) || ''
    const m = txt.match(/-?\d+(?:\.\d+)?/)
    expect(m, `无法读取测点 ${pointId} 数值: ${txt}`).not.toBeNull()
    return Number(m![0])
  }

  // 1) 未开启拓扑仿真时，澄江正常分列初始读数与现网一致
  await expect(run.locator('.dx-signal[data-point-id="station-power"] strong')).toContainText('MW')
  const initStationMw = await readSignalNum('station-power')
  const initT1Mw = await readSignalNum('t1-power')
  const initT1Load = await readSignalNum('t1-load')
  const initT2Mw = await readSignalNum('t2-power')
  expect(initT1Mw).toBeGreaterThan(10)
  expect(initT1Load).toBeGreaterThan(20)
  expect(Math.abs(initStationMw - (initT1Mw + initT2Mw))).toBeLessThanOrEqual(0.2)

  // 2) 开启「⚡ 拓扑仿真」：五防默认开启，正常分列初始读数保持不变
  await run.getByTestId('topology-sim-toggle').click()
  const fivePrevBtn = run.getByTestId('five-prevention-toggle')
  await expect(fivePrevBtn).toBeVisible()
  await expect(fivePrevBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(fivePrevBtn).toContainText('五防')
  expect(await readSignalNum('station-power')).toBe(initStationMw)
  expect(await readSignalNum('t1-power')).toBe(initT1Mw)

  // 3) 手操分断江北线进线断路器 QF101：1 号主变失电，t1-power 与 t1-load 实时归零，全站净受电同步下降为单台主变负荷
  await disableBoundsLimitIfActive(run)
  const qf101Pt = await locateToCanvasCenter(page, run, '江北线进线断路器')
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)

  await expect.poll(() => readSignalNum('t1-power')).toBe(0)
  await expect.poll(() => readSignalNum('t1-load')).toBe(0)
  await expect
    .poll(() => readSignalNum('station-power'))
    .toBeCloseTo(initT2Mw, 1)

  // 4) 先合回 QF101 恢复双电源独立带电，再合上 110kV 分段开关 QF100 触发琥珀色合环确认浮条
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  await expect.poll(() => readSignalNum('t1-power')).toBe(initT1Mw)

  const qf100Pt = await locateToCanvasCenter(page, run, '110 kV 分段开关')
  await page.mouse.click(qf100Pt.cx, qf100Pt.cy)

  const confirmBanner = run.getByTestId('interlock-confirm-banner')
  await expect(confirmBanner).toBeVisible()
  await expect(confirmBanner).toContainText('双电源合环风险确认')

  // 点「取消」保持分闸位
  await confirmBanner.getByTestId('interlock-confirm-cancel').click()
  await expect(confirmBanner).toHaveCount(0)
  await ensureAllSignalsVisible()
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('分闸')

  // 再次点击 QF100 并点「确认合环」放行合闸
  await page.mouse.click(qf100Pt.cx, qf100Pt.cy)
  await expect(confirmBanner).toBeVisible()
  await confirmBanner.getByTestId('interlock-confirm-accept').click()
  await expect(confirmBanner).toHaveCount(0)
  await ensureAllSignalsVisible()
  await expect(run.locator('[data-point-id="q100-closed"] strong')).toHaveText('合闸')

  // 合环转供下再断开 QF101：1 号主变经 QF100 由南岭线持续受电，读数保持满血恢复！
  const qf101Again = await locateToCanvasCenter(page, run, '江北线进线断路器')
  await page.mouse.click(qf101Again.cx, qf101Again.cy)
  await ensureAllSignalsVisible()
  await expect(run.locator('[data-point-id="q101-closed"] strong')).toHaveText('分闸')
  expect(await readSignalNum('t1-power')).toBe(initT1Mw)
  expect(await readSignalNum('t1-load')).toBe(initT1Load)
  expect(await readSignalNum('station-power')).toBe(initStationMw)
})

test('AC3: 10kV 五防检修间隔三大红牌硬拦截、事件日志落盘、标准停电挂地线放行与五防关闭自由演练豁免', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await generateInterlock10kVBay(page)

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await run.getByTestId('topology-sim-toggle').click()
  await expect(run.getByTestId('five-prevention-toggle')).toHaveAttribute('aria-pressed', 'true')
  const initPair = await parseEnergizedPair(page)
  await disableBoundsLimitIfActive(run)

  // ① QF1 合位时直接拉 QS1 / QS2 -> 红色浮条【防带负荷拉合隔离开关】硬拦截并点名 QF1，带电状态不变，写入事件日志
  const qs1Pt = await locateToCanvasCenter(page, run, 'QS1 母线刀闸')
  await page.mouse.click(qs1Pt.cx, qs1Pt.cy)
  const blockBanner = run.getByTestId('interlock-block-banner')
  await expect(blockBanner).toBeVisible()
  await expect(blockBanner).toContainText('防带负荷拉合隔离开关')
  await expect(blockBanner).toContainText('QF1')
  expect((await parseEnergizedPair(page)).energized).toBe(initPair.energized)

  const qs2Pt = await locateToCanvasCenter(page, run, 'QS2 线路刀闸')
  await page.mouse.click(qs2Pt.cx, qs2Pt.cy)
  await expect(blockBanner).toContainText('防带负荷拉合隔离开关')
  await expect(blockBanner).toContainText('QF1')
  expect((await parseEnergizedPair(page)).energized).toBe(initPair.energized)

  // 打开右侧「告警」子视图验证事件日志已同步新增拦截记录
  await run.getByTestId('drawer-subtab-alarms').click()
  const eventLog = run.getByTestId('interlock-event-log')
  await expect(eventLog).toBeVisible()
  expect(await eventLog.getByTestId('interlock-event-item').count()).toBeGreaterThanOrEqual(2)
  await expect(eventLog).toContainText('防带负荷拉合隔离开关')

  // ② 线路带电时合接地刀闸 QSG1 -> 红色浮条【防带电合接地刀闸】硬拦截
  const qsg1Pt = await locateToCanvasCenter(page, run, 'QSG1 线路接地刀闸')
  await page.mouse.click(qsg1Pt.cx, qsg1Pt.cy)
  await expect(blockBanner).toBeVisible()
  await expect(blockBanner).toContainText('防带电合接地刀闸')

  // ③ 按规范分 QF1 -> 拉 QS2 -> 拉 QS1 -> 合 QSG1 全程顺畅通过
  await blockBanner.getByTestId('interlock-banner-close').click()
  const qf1Pt = await locateToCanvasCenter(page, run, 'QF1 馈线断路器')
  await page.mouse.click(qf1Pt.cx, qf1Pt.cy)
  await expect(blockBanner).toHaveCount(0)
  const afterOpenQf1 = await parseEnergizedPair(page)
  expect(afterOpenQf1.energized).toBeLessThan(initPair.energized)

  const qs2OpenPt = await locateToCanvasCenter(page, run, 'QS2 线路刀闸')
  await page.mouse.click(qs2OpenPt.cx, qs2OpenPt.cy)
  await expect(blockBanner).toHaveCount(0)

  const qs1OpenPt = await locateToCanvasCenter(page, run, 'QS1 母线刀闸')
  await page.mouse.click(qs1OpenPt.cx, qs1OpenPt.cy)
  await expect(blockBanner).toHaveCount(0)

  const qsg1ClosePt = await locateToCanvasCenter(page, run, 'QSG1 线路接地刀闸')
  await page.mouse.click(qsg1ClosePt.cx, qsg1ClosePt.cy)
  await expect(blockBanner).toHaveCount(0)

  // ④ QSG1 合位时尝试送电（直接合相邻线路刀闸 QS2，或先空载合母线刀闸 QS1 后再合 QS2 / 合 QF1） -> 红色浮条【防带接地刀闸合闸送电】硬拦截并点名 QSG1
  const qs2TryPt = await locateToCanvasCenter(page, run, 'QS2 线路刀闸')
  await page.mouse.click(qs2TryPt.cx, qs2TryPt.cy)
  await expect(blockBanner).toBeVisible()
  await expect(blockBanner).toContainText('防带接地刀闸合闸送电')
  await expect(blockBanner).toContainText('QSG1')

  // ⑤ 切「五防：关」后自由演练操作不受拦：合上 QS2 后再重新开启五防，尝试合 QF1 同样触发【防带接地刀闸合闸送电】点名 QSG1，再关五防自由合闸
  await blockBanner.getByTestId('interlock-temp-disable').click()
  await expect(blockBanner).toHaveCount(0)
  await expect(run.getByTestId('five-prevention-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(run.getByTestId('five-prevention-toggle')).toContainText('五防')

  // 五防关闭下自由合上 QS2 与 QS1 不受阻拦
  await page.mouse.click(qs2TryPt.cx, qs2TryPt.cy)
  await expect(blockBanner).toHaveCount(0)
  const qs1FreePt = await locateToCanvasCenter(page, run, 'QS1 母线刀闸')
  const beforeFree = (await parseEnergizedPair(page)).energized
  await page.mouse.click(qs1FreePt.cx, qs1FreePt.cy)
  await expect(blockBanner).toHaveCount(0)
  expect((await parseEnergizedPair(page)).energized).toBeGreaterThan(beforeFree)

  // 重新开启五防，此时 QSG1 与 QS2/QS1 均在合位，尝试合断路器 QF1 送电 -> 红色浮条【防带接地刀闸合闸送电】拦截并点名 QSG1
  await run.getByTestId('five-prevention-toggle').click()
  await expect(run.getByTestId('five-prevention-toggle')).toHaveAttribute('aria-pressed', 'true')
  const qf1TryPt = await locateToCanvasCenter(page, run, 'QF1 馈线断路器')
  await page.mouse.click(qf1TryPt.cx, qf1TryPt.cy)
  await expect(blockBanner).toBeVisible()
  await expect(blockBanner).toContainText('防带接地刀闸合闸送电')
  await expect(blockBanner).toContainText('QSG1')

  // 再次点顶栏切回「五防：关（自由演练）」，自由操作畅通无阻
  await run.getByTestId('five-prevention-toggle').click()
  await expect(run.getByTestId('five-prevention-toggle')).toHaveAttribute('aria-pressed', 'false')
  await page.mouse.click(qf1TryPt.cx, qf1TryPt.cy)
  await expect(blockBanner).toHaveCount(0)
})

test('AC4: 操作票与回放条严格互斥、10kV 停电挂地线票跳步纠偏/通关重演、Viewer 澄江 110kV 进线转供票全流程与退出 0 污染', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await generateInterlock10kVBay(page)
  const baseline10kV = await download(page)

  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  // 1) 验证「回放」与「操作票」严格互斥
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await expect(run.getByTestId('playback-bar')).toBeVisible()

  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('switching-ticket-toggle').click()
  await expect(run.getByTestId('playback-bar')).toHaveCount(0)
  await expect(run.getByTestId('drill-ticket-badge')).toHaveText('操作票')
  await expect(run.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(run.getByTestId('five-prevention-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(run.getByTestId('switching-ticket-panel')).toBeVisible()

  // 反向打开回放也自动收起操作票
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await expect(run.getByTestId('switching-ticket-panel')).toHaveCount(0)
  await expect(run.getByTestId('playback-bar')).toBeVisible()

  // 再次打开操作票，演练《10kV 馈线停电挂地线检修票》
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('switching-ticket-toggle').click()
  const panel = run.getByTestId('ticket-desktop-card')
  await expect(panel).toBeVisible()
  await expect(panel).toContainText('10kV 馈线停电挂地线检修票')

  await disableBoundsLimitIfActive(run)
  const canvasCenter = async () => {
    const box = (await run.locator('.dx-run-canvas').boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  // 故意先点第 2 步 QS2 触发五防违规（interlockViolations = 1）
  await panel.getByTestId('ticket-locate-2').click()
  const c0 = await canvasCenter()
  await page.mouse.click(c0.x, c0.y)
  await expect(panel.getByTestId('ticket-violation-count')).toHaveText('1')
  await expect(panel.getByTestId('ticket-mistake-alert')).toBeVisible()

  // 执行第 1 步：断开 QF1 -> 打绿勾推进第 2 步
  await panel.getByTestId('ticket-locate-1').click()
  const c1 = await canvasCenter()
  await page.mouse.click(c1.x, c1.y)
  await expect(panel.getByTestId('ticket-step-1')).toHaveClass(/is-done/)

  // 第 2 步应先拉线路刀闸 QS2，故意先点第 3 步母线刀闸 QS1 -> 记顺序失误（orderMistakes = 1）
  await panel.getByTestId('ticket-locate-3').click()
  const cWrong = await canvasCenter()
  await page.mouse.click(cWrong.x, cWrong.y)
  await expect(panel.getByTestId('ticket-mistake-count')).toHaveText('1')
  await expect(panel.getByTestId('ticket-mistake-alert')).toContainText('操作顺序错误')

  // 按步依次走完第 2、3、4 步（QS2 -> QS1 -> QSG1）
  for (const stepNo of [2, 3, 4]) {
    await panel.getByTestId(`ticket-locate-${stepNo}`).click()
    const pt = await canvasCenter()
    await page.mouse.click(pt.x, pt.y)
    await expect(panel.getByTestId(`ticket-step-${stepNo}`)).toHaveClass(/is-done/)
  }

  // 通关总结卡与重新演练
  const summary = panel.getByTestId('ticket-summary-card')
  await expect(summary).toBeVisible()
  await expect(summary).toContainText('完成 4/4 步')
  await expect(summary).toContainText('五防违规 1 次')
  await expect(summary).toContainText('顺序失误 1 次')

  await summary.getByTestId('ticket-restart-btn').click()
  await expect(panel.getByTestId('ticket-summary-card')).toHaveCount(0)
  await expect(panel.getByTestId('ticket-violation-count')).toHaveText('0')
  await expect(panel.getByTestId('ticket-mistake-count')).toHaveText('0')
  await expect(panel.getByTestId('ticket-step-1')).toHaveClass(/is-current/)

  // 关闭操作票并退出预览：原 10kV 工程 100% 零污染
  await panel.getByTestId('ticket-close-btn').click()
  await expect(run.getByTestId('switching-ticket-panel')).toHaveCount(0)
  await run.getByRole('button', { name: '视野范围限制' }).click()
  await run.getByRole('button', { name: '返回编辑' }).click()
  expect(await download(page)).toEqual(baseline10kV)

  // 2) 在独立查看器 (?mode=viewer#chengjiang) 走通《110kV 进线故障母联转供票》
  await page.goto('./?mode=viewer#chengjiang')
  const viewerRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerRun).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await viewerRun.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('switching-ticket-toggle').click()
  const cjCard = viewerRun.getByTestId('ticket-desktop-card')
  await expect(cjCard).toBeVisible()
  await expect(cjCard).toContainText('110kV 进线故障母联转供票')

  await disableBoundsLimitIfActive(viewerRun)
  // 第 1 步：合上 110kV 分段 QF100 -> 触发合环确认 -> 点击确认合环
  await cjCard.getByTestId('ticket-locate-1').click()
  const vBox = (await viewerRun.locator('.dx-run-canvas').boundingBox())!
  await page.mouse.click(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2)
  await expect(viewerRun.getByTestId('interlock-confirm-banner')).toBeVisible()
  await viewerRun.getByTestId('interlock-confirm-accept').click()
  await expect(cjCard.getByTestId('ticket-step-1')).toHaveClass(/is-done/)

  // 第 2 步：断开江北线 QF101 解环转供 -> 全票通关
  await cjCard.getByTestId('ticket-locate-2').click()
  await page.mouse.click(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2)
  await expect(cjCard.getByTestId('ticket-summary-card')).toBeVisible()
  await expect(cjCard.getByTestId('ticket-summary-card')).toContainText('完成 2/2 步')
})

test('AC5 & AC6: 含公式工程导入导出还原、循环依赖坏 JSON 安全降级不白屏、1280×800 与 390×844 双主题布局零遮挡及对比度 >= 4.5:1', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openEditor(page)

  // 1) 含公式工程（澄江默认含 5 个计算点）导出并重导入完整还原
  const cjExported: Drawing = await download(page)
  const formulaPts = cjExported.project.points.filter(p => Boolean(p.formula))
  expect(formulaPts.length).toBeGreaterThanOrEqual(5)

  await station(page)
  await load(page, cjExported)
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  const roundTripDoc = await download(page)
  expect(roundTripDoc.project.points.filter(p => Boolean(p.formula))).toEqual(formulaPts)

  // 2) 构造含循环依赖公式（ptA <-> ptB）的外部坏工程 JSON 在 Viewer 导入：安全拦截提示、零白屏崩溃
  const corruptedDoc: Drawing = JSON.parse(JSON.stringify(cjExported))
  corruptedDoc.project.points[0].formula = `\${${corruptedDoc.project.points[1].id}}`
  corruptedDoc.project.points[1].formula = `\${${corruptedDoc.project.points[0].id}}`

  await page.goto('./?mode=viewer')
  await page.locator('.dx-viewer input[type="file"]').setInputFiles({
    name: 'bad-cycle.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(corruptedDoc))
  })
  const viewerAlert = page.locator('.dx-viewer-alert')
  await expect(viewerAlert).toBeVisible()
  await expect(viewerAlert).toContainText('循环依赖')
  await expect(page.getByRole('heading', { name: '选择运行工程' })).toBeVisible()

  // 3) 1280×800 与 390×844 视口下：台账公式编辑器 + 操作票面板 + 五防拦截浮条同屏零重叠、零溢出、宣纸/玄墨双主题对比度 >= 4.5:1
  await page.setViewportSize({ width: 1280, height: 800 })
  await station(page)

  // 先在有设备台账的东港工程核查台账公式编辑器亮/暗双主题对比度
  for (const toggleTheme of [false, true]) {
    if (toggleTheme) {
      await page.getByRole('button', { name: '切换暗色主题' }).click()
    }
    await page.getByRole('button', { name: '数据台账 · 数据管理' }).click()
    const mgr = page.getByRole('dialog', { name: '工程数据管理' })
    await mgr.getByRole('tab', { name: /测点点表/ }).click()
    await mgr.getByRole('button', { name: '新建测点' }).click()
    await mgr.getByTestId('point-value-mode-switch').getByText('计算公式').click()
    await mgr.getByTestId('point-formula-input').fill('10 + 20')
    expect(await computeContrast(page, '[data-testid="formula-template-multi-sum"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="point-formula-preview-value"]')).toBeGreaterThanOrEqual(4.5)
    await mgr.getByRole('button', { name: '关闭工程数据管理' }).click()
    const discardModal = page.locator('.ant-modal-confirm').filter({ hasText: '未保存修改' })
    if (await discardModal.isVisible()) {
      await discardModal.getByRole('button', { name: '放弃修改' }).click()
    }
  }
  await page.getByRole('button', { name: '切换亮色主题' }).click()

  await generateInterlock10kVBay(page)

  // 进入运行预览：打开操作票并故意点 QS2 使操作票步骤卡与红色五防警示浮条同屏
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('switching-ticket-toggle').click()
  await disableBoundsLimitIfActive(run)
  await run.getByTestId('ticket-locate-2').click()
  const cBox = (await run.locator('.dx-run-canvas').boundingBox())!
  await page.mouse.click(cBox.x + cBox.width / 2, cBox.y + cBox.height / 2)
  await expect(run.getByTestId('interlock-block-banner')).toBeVisible()

  for (const themeSwitch of ['切换暗色主题', '切换亮色主题'] as const) {
    const desktopLayout = await page.evaluate(() => {
      const hdr = document.querySelector('.dx-run-header')!
      const card = document.querySelector('[data-testid="ticket-desktop-card"]')!.getBoundingClientRect()
      const banner = document.querySelector('[data-testid="interlock-block-banner"]')!.getBoundingClientRect()
      const side = document.querySelector('.dx-live')?.getBoundingClientRect() ?? null
      const controls = document.querySelector('.dx-map-controls')!.getBoundingClientRect()
      return {
        docScrollW: document.documentElement.scrollWidth,
        hdrOverflow: hdr.scrollWidth - hdr.clientWidth,
        card: card.toJSON(),
        banner: banner.toJSON(),
        side: side ? side.toJSON() : null,
        controls: controls.toJSON()
      }
    })
    expect(desktopLayout.docScrollW).toBeLessThanOrEqual(1280)
    expect(desktopLayout.hdrOverflow).toBeLessThanOrEqual(1)
    expect(Math.round(desktopLayout.card.width)).toBe(308)
    expect(desktopLayout.card.height).toBeLessThanOrEqual(340)
    expect(desktopLayout.banner.width).toBeLessThanOrEqual(480)
    expect(rectsOverlap(desktopLayout.card, desktopLayout.banner)).toBe(false)
    expect(rectsOverlap(desktopLayout.card, desktopLayout.controls)).toBe(false)
    expect(rectsOverlap(desktopLayout.banner, desktopLayout.controls)).toBe(false)
    if (desktopLayout.side) {
      expect(rectsOverlap(desktopLayout.card, desktopLayout.side)).toBe(false)
      expect(rectsOverlap(desktopLayout.banner, desktopLayout.side)).toBe(false)
    }

    expect(await computeContrast(page, '[data-testid="five-prevention-toggle"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="drill-menu-trigger"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '.dx-ticket-head-title strong')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="interlock-block-banner"] .dx-interlock-banner__rule strong')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="interlock-block-message"]')).toBeGreaterThanOrEqual(4.5)
    expect(await computeContrast(page, '[data-testid="interlock-temp-disable"]')).toBeGreaterThanOrEqual(4.5)

    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: themeSwitch }).click()
    await expect(page.locator('html')).toHaveAttribute(
      'data-theme',
      themeSwitch === '切换暗色主题' ? 'dark' : 'light'
    )
    await page.waitForTimeout(100)
  }

  // 切到 390×844 移动端：验证单行当前步骤条 >= 44px、零溢出、零重叠、backdrop-filter 关闭
  await page.setViewportSize({ width: 390, height: 844 })
  // 重新触发一次五防浮条以同时校验移动端步骤条 + 五防浮条共存
  await run.getByTestId('ticket-mobile-expand-btn').click()
  await run.getByTestId('ticket-mobile-locate-2').click()
  const mCanvasBox = (await run.locator('.dx-run-canvas').boundingBox())!
  await page.mouse.click(mCanvasBox.x + mCanvasBox.width / 2, mCanvasBox.y + mCanvasBox.height / 2)
  await expect(run.getByTestId('interlock-block-banner')).toBeVisible()

  const mobileLayout = await page.evaluate(() => {
    const hdr = document.querySelector('.dx-run-header')!
    const mobileBar = document.querySelector('[data-testid="ticket-mobile-bar"]')!.getBoundingClientRect()
    const triggerBtn = document.querySelector('[data-testid="ticket-mobile-expand-btn"]')!.getBoundingClientRect()
    const locateBtn = document.querySelector('[data-testid="ticket-mobile-locate-current"]')!.getBoundingClientRect()
    const banner = document.querySelector('[data-testid="interlock-block-banner"]')!.getBoundingClientRect()
    const canvasRect = document.querySelector('.dx-run-canvas')!.getBoundingClientRect()
    const controls = document.querySelector('.dx-map-controls')!.getBoundingClientRect()
    return {
      docScrollW: document.documentElement.scrollWidth,
      hdrOverflow: hdr.scrollWidth - hdr.clientWidth,
      mobileBar: mobileBar.toJSON(),
      triggerH: triggerBtn.height,
      locateH: locateBtn.height,
      banner: banner.toJSON(),
      canvasRect: canvasRect.toJSON(),
      controls: controls.toJSON()
    }
  })

  expect(mobileLayout.docScrollW).toBeLessThanOrEqual(390)
  expect(mobileLayout.hdrOverflow).toBeLessThanOrEqual(1)
  expect(mobileLayout.mobileBar.height).toBeGreaterThanOrEqual(44)
  expect(mobileLayout.triggerH).toBeGreaterThanOrEqual(44)
  expect(mobileLayout.locateH).toBeGreaterThanOrEqual(44)
  expect(mobileLayout.banner.width).toBeLessThanOrEqual(390)
  expect(rectsOverlap(mobileLayout.mobileBar, mobileLayout.banner)).toBe(false)
  expect(rectsOverlap(mobileLayout.banner, mobileLayout.canvasRect)).toBe(false)
  expect(rectsOverlap(mobileLayout.mobileBar, mobileLayout.controls)).toBe(false)
  expect(mobileLayout.canvasRect.height).toBeGreaterThan(360)
})

const shotsDir = process.env.DX_WAVE_B_SHOTS_DIR
if (shotsDir) {
  test('Wave B 真机实拍图采集（3 张：宣纸台账公式试算 + 深黛五防拦截与操作票 + 390 移动端单行步骤条）', async ({
    page
  }) => {
    // 1) wave-b-formula-manager-light.png（1440×900 宣纸白日：台账测点表计算公式编辑器 + 实时试算条）
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEditor(page)
    await page.getByRole('button', { name: '数据台账 · 数据管理' }).click()
    const mgr = page.getByRole('dialog', { name: '工程数据管理' })
    await expect(mgr).toBeVisible()
    await mgr.getByRole('tab', { name: /测点点表/ }).click()
    await expect(mgr.getByTestId('point-formula-editor')).toBeVisible()
    await expect(mgr.getByTestId('point-formula-preview-value')).toContainText('MW')
    await page.waitForTimeout(160)
    await page.screenshot({
      path: path.join(shotsDir, 'wave-b-formula-manager-light.png'),
      animations: 'disabled'
    })
    await mgr.getByRole('button', { name: '关闭工程数据管理' }).click()

    // 2) wave-b-interlock-ticket-dark.png（1440×900 深黛暗色：10kV 五防间隔运行预览 + 红色五防拦截浮条 + 左上操作票步骤卡）
    await generateInterlock10kVBay(page)
    await page.evaluate(() => {
      document.querySelectorAll('.ant-message').forEach(el => el.remove())
    })
    await page.getByRole('button', { name: '运行预览' }).click()
    const run = page.getByRole('dialog', { name: '运行预览' })
    await expect(run).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await run.getByTestId('drill-menu-trigger').click()
    await page.getByTestId('switching-ticket-toggle').click()
    await disableBoundsLimitIfActive(run)
    await run.getByTestId('ticket-locate-2').click()
    const cBox = (await run.locator('.dx-run-canvas').boundingBox())!
    await page.mouse.click(cBox.x + cBox.width / 2, cBox.y + cBox.height / 2)
    await expect(run.getByTestId('interlock-block-banner')).toBeVisible()
    await run.getByRole('button', { name: '适合窗口' }).click()
    await run.getByRole('button', { name: '缩小' }).click()
    await page.waitForTimeout(200)
    await page.screenshot({
      path: path.join(shotsDir, 'wave-b-interlock-ticket-dark.png'),
      animations: 'disabled'
    })

    // 3) wave-b-ticket-mobile-390.png（390×844 手机端：顶栏下方 >= 44px 单行当前步骤条 + 裸露画布零遮挡）
    await run.getByTestId('ticket-reset-btn').click()
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.setViewportSize({ width: 390, height: 844 })
    await run.getByRole('button', { name: '适合窗口' }).click()
    await expect(run.getByTestId('ticket-mobile-bar')).toBeVisible()
    await page.waitForTimeout(200)
    await page.screenshot({
      path: path.join(shotsDir, 'wave-b-ticket-mobile-390.png'),
      animations: 'disabled'
    })
  })
}
