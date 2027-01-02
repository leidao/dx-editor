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

type RectLike = {
  x: number
  y: number
  width: number
  height: number
  left: number
  right: number
  top: number
  bottom: number
}

function rectsOverlap(a: RectLike, b: RectLike): boolean {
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

async function assertContainerWcagContrast(page: Page, rootSelector: string, label: string) {
  const violations = await page.evaluate(selector => {
    type Rgba = [number, number, number, number]
    const parseColor = (raw: string): Rgba | null => {
      const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/)
      if (!m) return null
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
    }
    const composite = (fg: Rgba, bg: Rgba): Rgba => {
      const a = fg[3] + bg[3] * (1 - fg[3])
      if (a <= 0) return [0, 0, 0, 0]
      return [
        (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
        (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
        (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
        a
      ]
    }
    const resolveEffectiveBg = (el: Element): Rgba => {
      const chain: Rgba[] = []
      let cur: Element | null = el
      while (cur) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor)
        if (bg && bg[3] > 0) {
          chain.push(bg)
          if (bg[3] >= 0.999) break
        }
        cur = cur.parentElement
      }
      const isDark = document.documentElement.dataset.theme === 'dark'
      let acc: Rgba = isDark ? [19, 32, 31, 1] : [251, 249, 244, 1]
      for (let i = chain.length - 1; i >= 0; i--) {
        acc = composite(chain[i], acc)
      }
      return acc
    }
    const lum = ([r, g, b]: Rgba) => {
      const lin = (c: number) => {
        const s = c / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }
    const contrast = (a: Rgba, b: Rgba) => {
      const l1 = lum(a)
      const l2 = lum(b)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const root = document.querySelector(selector)
    if (!root) return [`MISSING_ROOT:${selector}`]
    const out: string[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    let node: Node | null = root
    while (node) {
      if (node instanceof HTMLElement) {
        const cs = getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        const visible =
          !node.hidden &&
          !node.closest('[hidden]') &&
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          Number(cs.opacity) > 0.85 &&
          rect.width > 1 &&
          rect.height > 1 &&
          !node.hasAttribute('disabled') &&
          !node.closest(':disabled')
        if (visible) {
          const directText = Array.from(node.childNodes)
            .filter(n => n.nodeType === Node.TEXT_NODE)
            .map(n => (n.textContent || '').trim())
            .join('')
          if (directText.length > 0) {
            const fgRaw = parseColor(cs.color)
            if (fgRaw) {
              const bg = resolveEffectiveBg(node)
              const fg = fgRaw[3] < 1 ? composite(fgRaw, bg) : fgRaw
              const cr = contrast(fg, bg)
              if (cr < 4.5) {
                out.push(`${node.tagName}.${node.className}("${directText.slice(0, 20)}")=${cr.toFixed(2)}`)
              }
            }
          }
        }
      }
      node = walker.nextNode()
    }
    return out
  }, rootSelector)

  expect(violations, `${label} WCAG AA contrast must be >= 4.5:1`).toEqual([])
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

async function restoreBoundsLimitIfInactive(runDialog: ReturnType<Page['getByRole']>) {
  const boundsBtn = runDialog.getByRole('button', { name: '视野范围限制' })
  if ((await boundsBtn.getAttribute('aria-pressed')) !== 'true') {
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

test('五波全链路串联：Wave 5 文本 DSL 出图(核验 0 error / 0 warning / 13 info) → Wave 1 v2.1 自造图元落第 2 页 → Wave 3 pageLink 下钻 → Wave 4 拓扑仿真 + Wave 5 手操录制与进度条回放 → 跨页下钻/切页安全结算不串页 → 退出预览原文档 0 污染', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // 1) Wave 5: 从空白页打开文本 DSL 弹窗，一键生成 10kV 双母线配电室到当前页
  await page.getByTestId('blank-open-dsl').click()
  const dslModal = page.getByTestId('dsl-generator-modal')
  await expect(dslModal).toBeVisible()
  await dslModal.getByTestId('dsl-preset-dual-bus-10kv').click()
  await expect(dslModal.getByTestId('dsl-target-current')).toHaveAttribute('aria-checked', 'true')
  await dslModal.getByTestId('dsl-generate-submit').click()
  await expect(dslModal).toBeHidden()
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
  await expect(page.locator('.dx-status')).toContainText('44 个图形')

  // 核验顶栏「13 项待检」确切构成：配置异常 0、待完善 0、提示 13（全部为未绑实体 info 提示）
  await expect(page.getByRole('button', { name: '工程预检' })).toContainText('13 项待检')
  await page.getByRole('button', { name: '工程预检' }).click()
  const checkModal = page.getByRole('dialog', { name: '工程检查' })
  await expect(checkModal).toBeVisible()
  await expect(checkModal.locator('.dx-check-levels')).toContainText('配置异常 0')
  await expect(checkModal.locator('.dx-check-levels')).toContainText('待完善 0')
  await expect(checkModal.locator('.dx-check-levels')).toContainText('提示 13')
  await checkModal.locator('.dx-check-levels').getByRole('button', { name: /提示 13/ }).click()
  await expect(checkModal.locator('.dx-findings > button')).toHaveCount(13)
  await expect(checkModal.locator('.dx-findings > button').first()).toContainText(
    '图元未关联实体，可作为静态符号保留'
  )
  await checkModal.locator('.ant-modal-close').click()
  await expect(checkModal).toBeHidden()

  // 2) Wave 3 + Wave 1 v2.1: 新建第 2 页并用自定义图元制作器新建 1 个图元放上画布
  await page.locator('.dx-page-tabs').getByRole('button', { name: '新建页面' }).click()
  const multiTabs = page.locator('.dx-page-tabs.is-multi')
  await expect(multiTabs).toBeVisible()
  await multiTabs.getByRole('tab', { name: '页面 2' }).dblclick()
  const renameInput = multiTabs.getByRole('textbox', { name: '重命名页面' })
  await renameInput.fill('1#动力终端子画面')
  await renameInput.press('Enter')
  await expect(multiTabs.getByRole('tab', { name: '1#动力终端子画面' })).toHaveAttribute(
    'aria-selected',
    'true'
  )

  const railElemBtn = page.getByRole('button', { name: '图元库', exact: true })
  if ((await railElemBtn.getAttribute('aria-pressed')) !== 'true') {
    await railElemBtn.click()
  }
  await page
    .locator('section[aria-label="我的图元"]')
    .getByTestId('library-create-symbol-btn')
    .click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()
  await makerModal.getByLabel('图元名称').fill('配电/智能终端柜')
  await makerModal.getByRole('button', { name: '底板 断路器' }).click()
  await makerModal.getByLabel('中心标注文字').fill('STU-01')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  const stage = page.locator('#dx_container')
  await page
    .locator('section[aria-label="我的图元"]')
    .getByRole('button', { name: '放置智能终端柜' })
    .dragTo(stage, { targetPosition: { x: 420, y: 280 } })
  await expect(page.locator('.dx-status')).toContainText('45 个图形')

  // 3) Wave 3: 回到第 1 页，选中「1#动力负荷」配置 pageLink 下钻至第 2 页「1#动力终端子画面」
  await multiTabs.getByRole('tab', { name: '主画面' }).click()
  await expect(multiTabs.getByRole('tab', { name: '主画面' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Control+k')
  const searchDlg = page.locator('.dx-tag-search-modal')
  await expect(searchDlg).toBeVisible()
  await searchDlg.getByRole('textbox', { name: '搜索设备或测点' }).fill('1#动力负荷')
  await searchDlg.locator('.dx-tag-search-item').filter({ hasText: '1#动力负荷' }).first().click()
  await expect(searchDlg).toBeHidden()

  const rightToggle = page.getByRole('button', { name: '属性面板' })
  if ((await rightToggle.getAttribute('aria-pressed')) !== 'true') {
    await rightToggle.click()
  }
  await page.locator('.dx-property-side').getByRole('button', { name: '数据绑定' }).click()
  await selectAntOption(page, '目标页面', '1#动力终端子画面')
  await expect(page.locator('.dx-page-link-section__badge')).toContainText(
    '跳转 → 1#动力终端子画面'
  )

  const baselineDoc = await download(page)
  expect(baselineDoc.pages).toHaveLength(2)

  // 4) 进入运行预览：开启 Wave 4 拓扑仿真 + Wave 5 录制，手操 QF101 分闸失电 -> 合 QF100 母联转供复电
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await run.getByTestId('topology-sim-toggle').click()
  const initPair = await parseEnergizedPair(page)
  expect(initPair).toEqual({ energized: 28, total: 29 })

  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  const pbBar = run.getByTestId('playback-bar')
  await expect(pbBar).toBeVisible()

  await disableBoundsLimitIfActive(run)
  const recBtn = pbBar.getByTestId('playback-record-btn')
  await recBtn.click()
  await expect(recBtn).toHaveAttribute('aria-pressed', 'true')

  const qf101Pt = await locateToCanvasCenter(page, run, 'QF101 1#进线')
  await page.mouse.click(qf101Pt.cx, qf101Pt.cy)
  const deenergizedPair = await parseEnergizedPair(page)
  expect(deenergizedPair.energized).toBeLessThan(initPair.energized - 8)

  const qf100Pt = await locateToCanvasCenter(page, run, 'QF100 母联分段')
  await page.mouse.click(qf100Pt.cx, qf100Pt.cy)
  const transferredPair = await parseEnergizedPair(page)
  expect(transferredPair.energized).toBe(initPair.energized)

  // 停止录制并拖动回放时间轴验证
  await recBtn.click()
  await expect(recBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(pbBar.getByTestId('playback-script-select')).toHaveAttribute(
    'data-value',
    'recorded-switch-playback-1'
  )
  await expect(pbBar.getByTestId('playback-log-toggle')).toContainText('日志 2')
  expect(await parseEnergizedPair(page)).toEqual(initPair)

  // 步进至第 1 个录制事件（QF101 分闸失电态），并拖动 slider 到末尾验证母联复电，再拖回失电区间
  await pbBar.getByTestId('playback-next-btn').click()
  const step1Sec = parseFloat(
    (await pbBar.getByTestId('playback-slider').inputValue()) || '0.2'
  )
  expect((await parseEnergizedPair(page)).energized).toBe(deenergizedPair.energized)

  const maxSec = await pbBar.getByTestId('playback-slider').getAttribute('max')
  await pbBar.getByTestId('playback-slider').fill(String(maxSec))
  await pbBar.getByTestId('playback-slider').dispatchEvent('change')
  expect((await parseEnergizedPair(page)).energized).toBe(initPair.energized)

  // 拖回故障失电时刻并下钻切至第 2 页：验证回放干净停表退出、快照还原且绝不串页
  await pbBar.getByTestId('playback-slider').fill(String(step1Sec))
  await pbBar.getByTestId('playback-slider').dispatchEvent('change')
  expect((await parseEnergizedPair(page)).energized).toBe(deenergizedPair.energized)

  const load1Pt = await locateToCanvasCenter(page, run, '1#动力负荷')
  await page.mouse.click(load1Pt.cx, load1Pt.cy)

  const pageNav = run.getByTestId('preview-page-nav')
  await expect(pageNav.getByRole('button', { name: '返回上一页' })).toBeVisible()
  await expect(pageNav).toContainText('1#动力终端子画面')
  await expect(run.getByTestId('playback-bar')).toHaveCount(0)
  await expect(run.getByTestId('playback-header-badge')).toHaveCount(0)
  await expect(run.getByTestId('drill-menu-trigger')).not.toHaveClass(/is-active/)
  // 进入回放前已开启拓扑仿真，切页退出回放后还原该进入前状态且 0 手操残留覆盖（重置开关回到禁用态）
  await expect(run.getByTestId('topology-sim-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(run.getByTestId('topology-sim-reset')).toBeDisabled()
  await expect(run.locator('.dx-run-footer')).toContainText('0 项手动模拟')

  // 场景 B：返回第 1 页开启「● 录制」并在未停止录制时直接通过左上页面下拉切页，验证无悬挂录制态
  await pageNav.getByRole('button', { name: '返回上一页' }).click()
  await expect(pageNav).toContainText('主画面')
  await expect(parseEnergizedPair(page)).resolves.toEqual(initPair)

  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await run.getByTestId('playback-record-btn').click()
  await expect(run.getByTestId('playback-record-btn')).toHaveAttribute('aria-pressed', 'true')
  const qf101Again = await locateToCanvasCenter(page, run, 'QF101 1#进线')
  await page.mouse.click(qf101Again.cx, qf101Again.cy)
  await pageNav.getByRole('button', { name: '切换运行页面' }).click()
  await pageNav.getByRole('option', { name: /1#动力终端子画面/ }).click()
  await expect(run.getByTestId('playback-bar')).toHaveCount(0)
  await expect(run.getByTestId('drill-menu-trigger')).not.toHaveClass(/is-active/)
  await expect(run.locator('.dx-run-footer')).toContainText('0 项手动模拟')

  // 退出预览验证原文档 100% 零污染
  await restoreBoundsLimitIfInactive(run)
  await run.getByRole('button', { name: '返回编辑' }).click()
  await expect(run).toBeHidden()
  const afterDoc = await download(page)
  expect(afterDoc).toEqual(baselineDoc)
})

test('东港多页预览与 ?mode=viewer 跨页回放零串染 + 面包屑/拓扑仿真/重置开关/故障回放/日志抽屉全并发视口压测（1440×900 / 1280×800 / 390×844 亮暗双态）', async ({
  page
}) => {
  const assertAllConcurrentHudClean = async (expectedVw: number, expectedVh: number, tag: string) => {
    await assertZeroHardClipWithoutEllipsis(page, tag)
    const report = await page.evaluate(() => {
      const visibleRect = (el: Element | null): RectLike | null => {
        if (!el || !(el instanceof HTMLElement)) return null
        const cs = getComputedStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) {
          return null
        }
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1) return null
        return {
          x: r.x,
          y: r.y,
          width: r.width,
          height: r.height,
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom
        }
      }

      const header = document.querySelector('.dx-run-header') as HTMLElement
      const headerItems: Array<{ name: string; rect: RectLike }> = []
      const pushIfVisible = (name: string, el: Element | null) => {
        const rect = visibleRect(el)
        if (rect) headerItems.push({ name, rect })
      }

      pushIfVisible('seal', header.querySelector('.dx-run-seal'))
      pushIfVisible('back', header.querySelector('.dx-run-back'))
      pushIfVisible('title', header.querySelector('.dx-run-title'))
      pushIfVisible('modeBar', header.querySelector('.dx-run-mode-bar'))
      pushIfVisible('simToggle', header.querySelector('[data-testid="topology-sim-toggle"]'))
      pushIfVisible('fivePrev', header.querySelector('[data-testid="five-prevention-toggle"]'))
      pushIfVisible('simReset', header.querySelector('[data-testid="topology-sim-reset"]'))
      pushIfVisible('drillTrigger', header.querySelector('[data-testid="drill-menu-trigger"]'))
      pushIfVisible('search', header.querySelector('.dx-run-search'))
      pushIfVisible('monitorBtn', header.querySelector('[data-testid="monitor-drawer-toggle"]'))
      pushIfVisible('moreMenu', header.querySelector('[data-testid="preview-more-menu"]'))

      return {
        vw: window.innerWidth,
        vh: window.innerHeight,
        docScrollW: document.documentElement.scrollWidth,
        headerOverflow: header.scrollWidth - header.clientWidth,
        headerRect: visibleRect(header)!,
        headerItems,
        pageNav: visibleRect(document.querySelector('[data-testid="preview-page-nav"]')),
        railToggle: visibleRect(document.querySelector('.dx-run .dx-rail-toggle')),
        playbackBar: visibleRect(document.querySelector('.dx-playback-bar')),
        logDrawer: visibleRect(document.querySelector('[data-testid="playback-log-drawer"]')),
        mapLocation: visibleRect(document.querySelector('.dx-map-location')),
        mapControls: visibleRect(document.querySelector('.dx-map-controls'))
      }
    })

    expect(report.vw).toBe(expectedVw)
    expect(report.vh).toBe(expectedVh)
    expect(report.docScrollW, `${tag} docScrollW`).toBeLessThanOrEqual(expectedVw)
    expect(report.headerOverflow, `${tag} headerOverflow`).toBeLessThanOrEqual(1)

    const titleItem = report.headerItems.find(i => i.name === 'title')
    expect(titleItem, `${tag} title visible`).toBeDefined()
    expect(titleItem!.rect.width, `${tag} title width`).toBeGreaterThanOrEqual(36)

    for (let i = 0; i < report.headerItems.length; i++) {
      const a = report.headerItems[i]
      expect(a.rect.left, `${tag} ${a.name} left`).toBeGreaterThanOrEqual(-0.5)
      expect(a.rect.right, `${tag} ${a.name} right`).toBeLessThanOrEqual(expectedVw + 0.5)
      for (let j = i + 1; j < report.headerItems.length; j++) {
        const b = report.headerItems[j]
        expect(rectsOverlap(a.rect, b.rect), `${tag} header overlap: ${a.name} vs ${b.name}`).toBe(
          false
        )
      }
    }

    if (report.pageNav) {
      expect(report.pageNav.left).toBeGreaterThanOrEqual(0)
      expect(report.pageNav.right).toBeLessThanOrEqual(expectedVw)
      expect(rectsOverlap(report.headerRect, report.pageNav), `${tag} header vs pageNav`).toBe(false)
      if (report.railToggle) {
        expect(
          rectsOverlap(report.pageNav, report.railToggle),
          `${tag} pageNav vs railToggle`
        ).toBe(false)
      }
    }

    if (report.playbackBar && report.mapControls) {
      expect(report.playbackBar.left).toBeGreaterThanOrEqual(0)
      expect(report.playbackBar.right).toBeLessThanOrEqual(expectedVw)
      expect(
        rectsOverlap(report.playbackBar, report.mapControls),
        `${tag} playbackBar vs mapControls`
      ).toBe(false)
      if (report.mapLocation) {
        expect(
          rectsOverlap(report.playbackBar, report.mapLocation),
          `${tag} playbackBar vs mapLocation`
        ).toBe(false)
      }
    }

    if (report.logDrawer) {
      expect(report.logDrawer.left).toBeGreaterThanOrEqual(0)
      expect(report.logDrawer.right).toBeLessThanOrEqual(expectedVw)
      expect(
        rectsOverlap(report.headerRect, report.logDrawer),
        `${tag} header vs logDrawer`
      ).toBe(false)
      if (report.pageNav) {
        expect(
          rectsOverlap(report.pageNav, report.logDrawer),
          `${tag} pageNav vs logDrawer`
        ).toBe(false)
      }
      if (report.railToggle) {
        expect(
          rectsOverlap(report.railToggle, report.logDrawer),
          `${tag} railToggle vs logDrawer`
        ).toBe(false)
      }
      if (report.mapControls) {
        expect(
          rectsOverlap(report.logDrawer, report.mapControls),
          `${tag} logDrawer vs mapControls`
        ).toBe(false)
      }
    }

    expect(await computeContrast(page, '[data-testid="topology-sim-toggle"]')).toBeGreaterThanOrEqual(
      4.5
    )
    expect(await computeContrast(page, '[data-testid="drill-menu-trigger"]')).toBeGreaterThanOrEqual(
      4.5
    )
    if (report.pageNav) {
      expect(await computeContrast(page, '.dx-run-page-back')).toBeGreaterThanOrEqual(4.5)
      expect(await computeContrast(page, '.dx-run-crumb.is-current')).toBeGreaterThanOrEqual(4.5)
    }
    if (report.playbackBar) {
      expect(
        await computeContrast(page, '[data-testid="playback-time-readout"]')
      ).toBeGreaterThanOrEqual(4.5)
      expect(
        await computeContrast(page, '[data-testid="playback-header-badge"]')
      ).toBeGreaterThanOrEqual(4.5)
    }
  }

  // 1) 独立运行查看器 ?mode=viewer#multipage 实证：页 1 播放/停在 T+3s 故障帧时下钻至页 2，共享测点零串染
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('./?mode=viewer#multipage')
  const viewerRun = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerRun).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await viewerRun.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await viewerRun.getByTestId('playback-next-btn').click()
  await expect(viewerRun.getByTestId('playback-header-badge')).toHaveText('回放态 · T+3s')
  await expect(viewerRun.locator('[data-point-id="qf101-closed"] strong')).toHaveText('分闸')
  await expect(viewerRun.locator('[data-point-id="qf111-current"] strong')).toContainText('0.0')
  // 开启自动播放（rAF 运行中）随即触发画布下钻
  await viewerRun.getByTestId('playback-play-btn').click()

  await disableBoundsLimitIfActive(viewerRun)
  const viewerDrillPt = await locateToCanvasCenter(page, viewerRun, '下钻：1号主变与馈线细节')
  await page.mouse.click(viewerDrillPt.cx, viewerDrillPt.cy)

  // 切入第 2 页后：回放已干净结算关闭、0 项手动模拟、共享测点恢复正常实时供电值（零页 1 故障覆盖残留）
  await expect(viewerRun.getByTestId('preview-page-nav').getByRole('button', { name: '返回上一页' })).toBeVisible()
  await expect(viewerRun.getByTestId('playback-bar')).toHaveCount(0)
  await expect(viewerRun.locator('.dx-run-footer')).toContainText('0 项手动模拟')
  await viewerRun.locator('.dx-live-filter button').click()
  await expect(viewerRun.locator('[data-point-id="qf101-closed"] strong')).toHaveText('合闸')
  const liveCurrentText =
    (await viewerRun.locator('[data-point-id="qf111-current"] strong').textContent()) || '0'
  expect(parseFloat(liveCurrentText)).toBeGreaterThan(100)

  // 2) 编辑器运行预览全并发压测：同时激活「面包屑下钻 + 拓扑仿真 + 重置开关」与「面包屑下钻 + 拓扑仿真 + 回放态 + 底栏回放条 + 事件日志」
  await openEditor(page)
  await openMultiPageDemoFromMenu(page)
  await page.getByRole('button', { name: '运行预览' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await disableBoundsLimitIfActive(run)
  const drillPt = await locateToCanvasCenter(page, run, '下钻：1号主变与馈线细节')
  await page.mouse.click(drillPt.cx, drillPt.cy)
  await expect(run.getByTestId('preview-page-nav').getByRole('button', { name: '返回上一页' })).toBeVisible()

  // 先测并发态 A：面包屑 + 拓扑仿真 + 手操开关触发「重置开关」+「回放」入口同屏
  await run.getByTestId('topology-sim-toggle').click()
  const p2BreakerPt = await locateToCanvasCenter(page, run, '1 号进线断路器（细部）')
  await page.mouse.click(p2BreakerPt.cx, p2BreakerPt.cy)
  await expect(run.getByTestId('topology-sim-reset')).toBeVisible()

  for (const vp of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 390, height: 844 }
  ]) {
    await page.setViewportSize(vp)
    if (vp.width < 850) {
      await expect(run.locator('.dx-live')).toHaveCount(0)
    }
    await assertAllConcurrentHudClean(vp.width, vp.height, `modeA-light@${vp.width}x${vp.height}`)
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.waitForTimeout(80)
    await assertAllConcurrentHudClean(vp.width, vp.height, `modeA-dark@${vp.width}x${vp.height}`)
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.waitForTimeout(80)
  }

  // 再测并发态 B：面包屑 + 拓扑仿真 + 回放态徽标 + 底部回放条 + 展开事件日志抽屉 + 缩放控制条全并发
  await page.setViewportSize({ width: 1440, height: 900 })
  await run.getByTestId('topology-sim-reset').click()
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('playback-toggle').click()
  await run.getByTestId('playback-next-btn').click()
  await run.getByTestId('playback-log-toggle').click()
  await expect(run.getByTestId('playback-log-drawer')).toBeVisible()

  for (const vp of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 390, height: 844 }
  ]) {
    await page.setViewportSize(vp)
    if (vp.width < 850) {
      await expect(run.locator('.dx-live')).toHaveCount(0)
    }
    if ((await run.getByTestId('playback-log-drawer').count()) === 0) {
      if (vp.width <= 767) {
        await run.getByTestId('playback-mobile-log-btn').click()
      } else {
        await run.getByTestId('playback-log-toggle').click()
      }
    }
    await expect(run.getByTestId('playback-log-drawer')).toBeVisible()
    await assertAllConcurrentHudClean(vp.width, vp.height, `modeB-light@${vp.width}x${vp.height}`)
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换暗色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.waitForTimeout(80)
    await assertAllConcurrentHudClean(vp.width, vp.height, `modeB-dark@${vp.width}x${vp.height}`)
    await run.getByTestId('preview-more-menu').click()
    await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.waitForTimeout(80)
  }

  await restoreBoundsLimitIfInactive(run)
})

test.describe('手机端 390×844 @ DPR=3 两大核心弹窗响应式精修实测', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true
  })

  test('390×844 @ DPR=3 亮/暗双主题：SymbolMakerModal（模板新建 + 导入 SVG）与 DslGeneratorModal 零溢出、单列纵向堆叠、贴底主按钮首屏 100% 可见可点', async ({
    page
  }) => {
    const shotsDir = process.env.DX_WAVE6_SHOTS_DIR
    await blank(page)

    // ==================== 1. SymbolMakerModal 移动端实测 ====================
    await page.getByRole('button', { name: '图元库', exact: true }).click()
    await page
      .locator('section[aria-label="我的图元"]')
      .getByTestId('library-create-symbol-btn')
      .click()
    const makerModal = page.locator('.dx-symbol-maker-modal')
    await expect(makerModal).toBeVisible()

    const assertMakerMobileGeometry = async (modeTag: string) => {
      const m = await page.evaluate(() => {
        const content = document.querySelector(
          '.dx-symbol-maker-modal .ant-modal-content'
        ) as HTMLElement
        const previewCol = content.querySelector('.dx-sym-preview-col')!.getBoundingClientRect()
        const configCol = content.querySelector('.dx-sym-config-col')!.getBoundingClientRect()
        const footer = content.querySelector('.dx-sym-footer')!.getBoundingClientRect()
        const btns = Array.from(
          content.querySelectorAll<HTMLButtonElement>('.dx-sym-footer-btns button')
        ).map(b => b.getBoundingClientRect().toJSON())
        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          docScrollW: document.documentElement.scrollWidth,
          contentOverflowX: content.scrollWidth - content.clientWidth,
          contentRect: content.getBoundingClientRect().toJSON(),
          previewCol: previewCol.toJSON(),
          configCol: configCol.toJSON(),
          footer: footer.toJSON(),
          btns
        }
      })

      expect(m.vw).toBe(390)
      expect(m.vh).toBe(844)
      expect(m.docScrollW, `${modeTag} docScrollW`).toBeLessThanOrEqual(390)
      expect(m.contentOverflowX, `${modeTag} contentOverflowX`).toBeLessThanOrEqual(0)
      expect(m.contentRect.left).toBeGreaterThanOrEqual(0)
      expect(m.contentRect.right).toBeLessThanOrEqual(390)
      expect(m.contentRect.width).toBeGreaterThanOrEqual(370)
      // 单列纵向堆叠断言：配置列严格位于预览舞台列下方，绝非左右并排压扁
      expect(m.configCol.top, `${modeTag} single-column stack`).toBeGreaterThanOrEqual(
        m.previewCol.bottom - 1
      )
      // 贴底页脚与取消/保存按钮 100% 首屏可见且 >= 40px 触控高
      expect(m.footer.top).toBeGreaterThanOrEqual(0)
      expect(m.footer.bottom).toBeLessThanOrEqual(844)
      expect(m.btns).toHaveLength(2)
      for (const b of m.btns) {
        expect(b.left).toBeGreaterThanOrEqual(0)
        expect(b.right).toBeLessThanOrEqual(390)
        expect(b.top).toBeGreaterThanOrEqual(0)
        expect(b.bottom).toBeLessThanOrEqual(844)
        expect(b.height).toBeGreaterThanOrEqual(40)
        expect(b.width).toBeGreaterThanOrEqual(110)
      }
      expect(rectsOverlap(m.btns[0], m.btns[1])).toBe(false)
    }

    // 1a) 模板新建态（亮色）+ 手机端实拍图 1
    await makerModal.getByRole('button', { name: '底板 断路器' }).click()
    await makerModal.getByLabel('中心标注文字').fill('QF-M1')
    await assertMakerMobileGeometry('maker-template-light')
    await assertContainerWcagContrast(
      page,
      '.dx-symbol-maker-modal .ant-modal-content',
      'maker-template-light@390'
    )
    if (shotsDir) {
      await page.waitForTimeout(140)
      await page.screenshot({
        path: path.join(shotsDir, 'wave6-mobile-maker-390.png'),
        animations: 'disabled'
      })
    }

    // 1b) 导入 SVG 态（亮色 + 暗色）
    await makerModal.getByTestId('maker-source-tabs').getByRole('tab', { name: '导入 SVG' }).click()
    await makerModal
      .getByTestId('svg-import-textarea')
      .fill(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>1</script><rect x="8" y="8" width="48" height="48" rx="6" fill="#FBF9F4" stroke="#254F82" stroke-width="2.2"/><circle cx="32" cy="32" r="12" fill="none" stroke="#254F82" stroke-width="2.2"/></svg>'
      )
    await expect(makerModal.getByTestId('svg-import-warnings')).toBeVisible()
    await assertMakerMobileGeometry('maker-svg-light')
    await assertContainerWcagContrast(
      page,
      '.dx-symbol-maker-modal .ant-modal-content',
      'maker-svg-light@390'
    )

    // 切换暗色主题复核对比度与首屏可点保存
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('.dx-theme-toggle')?.click()
    })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.waitForTimeout(160)
    await assertMakerMobileGeometry('maker-svg-dark')
    await assertContainerWcagContrast(
      page,
      '.dx-symbol-maker-modal .ant-modal-content',
      'maker-svg-dark@390'
    )

    await makerModal.getByLabel('图元名称').fill('移动实测图元')
    await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
    await expect(makerModal).toHaveCount(0)

    // 切回亮色主题并收起左侧图元抽屉，准备实测 DslGeneratorModal
    await page.getByRole('button', { name: '切换亮色主题' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    if ((await page.getByRole('button', { name: '图元库', exact: true }).getAttribute('aria-pressed')) === 'true') {
      await page.getByRole('button', { name: '图元库', exact: true }).click()
    }
    await page.evaluate(() => {
      document.querySelectorAll('.ant-message').forEach(el => el.remove())
    })

    // ==================== 2. 智能出图「文本代码」分页移动端实测 ====================
    await page.getByTestId('blank-open-dsl').click()
    const dslModal = page.getByTestId('ai-assistant-drawer')
    await expect(dslModal).toBeVisible()
    await expect(dslModal.getByTestId('dsl-live-preview-svg')).toBeVisible()

    const assertDslMobileGeometry = async (modeTag: string) => {
      const m = await page.evaluate(() => {
        const content = document.querySelector('[data-testid="ai-assistant-drawer"]') as HTMLElement
        const editorCol = content.querySelector('.dx-smart-dsl-tools')!.getBoundingClientRect()
        const previewCol = content.querySelector('.dx-smart-dsl-preview-card')!.getBoundingClientRect()
        const previewSvg = content
          .querySelector('[data-testid="dsl-live-preview-svg"]')!
          .getBoundingClientRect()
        const footer = content
          .querySelector('[data-testid="dsl-modal-footer"]')!
          .getBoundingClientRect()
        const radios = Array.from(
          content.querySelectorAll<HTMLButtonElement>('.dx-ai-target-opt')
        ).map(b => ({
          text: (b.textContent || '').trim(),
          scrollW: b.scrollWidth,
          clientW: b.clientWidth,
          rect: b.getBoundingClientRect().toJSON()
        }))
        const btns = Array.from(
          content.querySelectorAll<HTMLButtonElement>('.dx-smart-dsl-footer-btns .ant-btn')
        ).map(b => b.getBoundingClientRect().toJSON())
        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          docScrollW: document.documentElement.scrollWidth,
          contentOverflowX: content.scrollWidth - content.clientWidth,
          contentRect: content.getBoundingClientRect().toJSON(),
          editorCol: editorCol.toJSON(),
          previewCol: previewCol.toJSON(),
          previewSvg: previewSvg.toJSON(),
          footer: footer.toJSON(),
          radios,
          btns
        }
      })

      expect(m.vw).toBe(390)
      expect(m.vh).toBe(844)
      expect(m.docScrollW, `${modeTag} docScrollW`).toBeLessThanOrEqual(390)
      expect(m.contentOverflowX, `${modeTag} contentOverflowX`).toBeLessThanOrEqual(0)
      expect(m.contentRect.left).toBeGreaterThanOrEqual(0)
      expect(m.contentRect.right).toBeLessThanOrEqual(390)
      expect(m.contentRect.width).toBeGreaterThanOrEqual(370)
      // 单列纵向堆叠断言：预览列严格位于代码编辑列正下方
      expect(m.previewCol.top, `${modeTag} single-column stack`).toBeGreaterThanOrEqual(
        m.editorCol.bottom - 1
      )
      expect(m.previewSvg.height).toBeGreaterThanOrEqual(150)
      // 生成位置单选胶囊零截断
      for (const r of m.radios) {
        expect(r.scrollW, `${modeTag} radio ${r.text} no clip`).toBeLessThanOrEqual(r.clientW + 1)
        expect(r.rect.left).toBeGreaterThanOrEqual(0)
        expect(r.rect.right).toBeLessThanOrEqual(390)
      }
      // 贴底页脚与取消/立即生成按钮 100% 首屏可见且 >= 40px 触控高
      expect(m.footer.top).toBeGreaterThanOrEqual(0)
      expect(m.footer.bottom).toBeLessThanOrEqual(844)
      expect(m.btns).toHaveLength(2)
      for (const b of m.btns) {
        expect(b.left).toBeGreaterThanOrEqual(0)
        expect(b.right).toBeLessThanOrEqual(390)
        expect(b.top).toBeGreaterThanOrEqual(0)
        expect(b.bottom).toBeLessThanOrEqual(844)
        expect(b.height).toBeGreaterThanOrEqual(40)
        expect(b.width).toBeGreaterThanOrEqual(110)
      }
      expect(rectsOverlap(m.btns[0], m.btns[1])).toBe(false)
    }

    // 2a) 空页智能出图「文本代码」分页（亮色）+ 手机端实拍图 2
    await assertDslMobileGeometry('dsl-empty-light')
    await assertContainerWcagContrast(
      page,
      '[data-testid="ai-assistant-drawer"]',
      'dsl-empty-light@390'
    )
    if (shotsDir) {
      await page.waitForTimeout(140)
      await page.screenshot({
        path: path.join(shotsDir, 'wave6-mobile-dsl-390.png'),
        animations: 'disabled'
      })
    }

    // 切换暗色主题核验对比度并真实点击「立即生成」落图
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('.dx-theme-toggle')?.click()
    })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.waitForTimeout(160)
    await assertDslMobileGeometry('dsl-empty-dark')
    await assertContainerWcagContrast(
      page,
      '[data-testid="ai-assistant-drawer"]',
      'dsl-empty-dark@390'
    )

    await dslModal.getByTestId('dsl-generate-submit').click()
    await expect(dslModal).toHaveCount(0)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    // 2b) 非空页再次打开智能出图「文本代码」分页：核验较长文案「生成到新建子页（推荐）」在 390×844 下同样零截断零溢出
    await openEngineeringMenu(page, '文件')
    await page.getByRole('menuitem', { name: '智能出图' }).click()
    await page.getByTestId('smart-tab-dsl').click()
    await expect(dslModal).toBeVisible()
    await assertDslMobileGeometry('dsl-nonempty-dark')
    await dslModal.getByTestId('ai-drawer-close-btn').click()
    await expect(dslModal).toHaveCount(0)
  })
})
