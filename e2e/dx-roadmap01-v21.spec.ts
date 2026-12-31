import path from 'node:path'
import {
  blank,
  download,
  expect,
  test,
  type Page
} from './fixtures'

async function maybeShotV21(page: Page, filename: string) {
  const dir = process.env.DX_V21_SCREENSHOT_DIR
  if (!dir) return
  await page.screenshot({
    path: path.join(dir, filename),
    animations: 'disabled'
  })
}

/**
 * 浏览器端真实 DOM WCAG 2.1 文本对比度审计（断言所有可见非禁用文字 >= 4.5:1）。
 */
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

test('DX-ROADMAP-01 v2.1 AC1, AC2 & AC5: 62纯矢量图元库(33展开+29折叠)、示例图元包幂等导入、内置一键定制(Hover+右键)与跨行业画布正交连线', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // --- AC1.1: 首屏左栏恰好展开 33 个核心内置磁贴，第 1 个为断路器1，且 DOM 0 嵌套 button ---
  const tiles = page.locator('.dx-library-symbol-tile')
  await expect(tiles).toHaveCount(33)
  await expect(tiles.first()).toHaveAttribute('aria-label', '放置断路器1')
  expect(await page.evaluate(() => document.querySelectorAll('button button').length)).toBe(0)

  // 默认未 Hover 时，所有内置定制按钮均隐藏不可见（0 按钮干扰）
  await expect(page.locator('.dx-library-tile-fork:visible')).toHaveCount(0)

  // 展开后 3 个新增工业分组：14 + 9 + 6 = 29，总计 62 个内置纯矢量磁贴
  const extPowerGroup = page.getByTestId('builtin-group-ext-power-distribution')
  const waterHvacGroup = page.getByTestId('builtin-group-water-hvac-process')
  const autoGroup = page.getByTestId('builtin-group-automation-instrumentation')

  await expect(extPowerGroup.locator('.dx-library-group-header')).toHaveAttribute('aria-expanded', 'false')
  await expect(waterHvacGroup.locator('.dx-library-group-header')).toHaveAttribute('aria-expanded', 'false')
  await expect(autoGroup.locator('.dx-library-group-header')).toHaveAttribute('aria-expanded', 'false')

  await extPowerGroup.locator('.dx-library-group-header').click()
  await waterHvacGroup.locator('.dx-library-group-header').click()
  await autoGroup.locator('.dx-library-group-header').click()
  await expect(tiles).toHaveCount(62)

  // --- AC5: 一键加载 6 个跨行业复合示例图元（字号 >= 12px，两级 / 分组），再次点击跳过重复不增垃圾项 ---
  const personalSection = page.locator('section[aria-label="我的图元"]')
  const starterBtn = personalSection.getByTestId('load-starter-symbol-pack')
  await expect(starterBtn).toBeVisible()
  const starterFontSize = await starterBtn.evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize))
  expect(starterFontSize).toBeGreaterThanOrEqual(12)

  await starterBtn.click()
  await expect(page.locator('.ant-message')).toContainText('已加载 6 个多行业复合示例图元')
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(6)
  for (const topGroup of ['微网', '水务', '暖通', '自动化', '电力', '化工']) {
    await expect(personalSection.getByTestId(`custom-category-group-${topGroup}`)).toBeVisible()
  }
  await expect(personalSection.getByTestId('symbol-port-badge-starter-auto-8ch-io-module')).toHaveText('8口')

  // 重复点击示例图元包：自动跳过同名项，卡片总数保持 6 个
  await personalSection.getByTestId('load-starter-symbol-pack').click()
  await expect(page.locator('.ant-message')).toContainText('跳过')
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(6)

  // [Major-1 / Minor-1] 校验左栏「我的图元」顶部三按钮（示例包 / 导入包 / 导出包）在 1440 / 1280 / 1024 下均零截断 (scrollWidth <= clientWidth)
  for (const [vw, vh] of [
    [1440, 900],
    [1280, 800],
    [1024, 800],
    [1440, 900]
  ] as const) {
    await page.setViewportSize({ width: vw, height: vh })
    const btnStats = await personalSection
      .locator('.dx-custom-toolbar .dx-custom-mini-btn')
      .evaluateAll(els =>
        els.map(el => ({
          text: (el.textContent || '').trim(),
          scrollWidth: (el as HTMLElement).scrollWidth,
          clientWidth: (el as HTMLElement).clientWidth
        }))
      )
    expect(btnStats.map(b => b.text)).toEqual(['示例包', '导入包', '导出包'])
    for (const b of btnStats) {
      expect(
        b.scrollWidth,
        `left toolbar "${b.text}" at ${vw}x${vh} must not overflow (${b.scrollWidth} <= ${b.clientWidth})`
      ).toBeLessThanOrEqual(b.clientWidth)
    }
  }

  // --- AC2.1: Hover 内置磁贴显示单个定制角标，并实拍白日左栏 62 库 + 6 示例包全貌 ---
  const pumpTileWrap = waterHvacGroup.locator('.dx-library-tile-wrap', { hasText: '离心泵' })
  await pumpTileWrap.scrollIntoViewIfNeeded()
  await pumpTileWrap.hover()
  const forkPumpBtn = page.getByTestId('fork-builtin-离心泵')
  await expect(forkPumpBtn).toBeVisible()
  await expect(page.locator('.dx-library-tile-fork:visible')).toHaveCount(1)

  await assertContainerWcagContrast(page, '.dx-library-pane', 'light-library-62')
  if (process.env.DX_V21_SCREENSHOT_DIR) {
    // 实拍构图：scrollTop=0 完整露出顶栏「我的图元 6 + 示例包/导入包/导出包」+ 6 示例分类 + 新纯矢量分组「扩展电力与配电 14」及 Hover 定制角标
    const toggleFramingGroups = async () => {
      await page.evaluate(() => {
        for (const cat of ['微网', '水务', '暖通', '自动化', '电力', '化工']) {
          const btn = document.querySelector(
            `[data-testid="custom-category-group-${cat}"] .dx-custom-folder-head`
          ) as HTMLButtonElement | null
          btn?.click()
        }
        const groups = Array.from(document.querySelectorAll('section[data-testid^="builtin-group-"]'))
        // 折叠前 6 个核心组，让第 7 组「扩展电力与配电 14」首行磁贴在 scrollTop=0 同屏完整可见
        for (let i = 0; i < 6; i++) {
          const btn = groups[i]?.querySelector('.dx-library-group-header') as HTMLButtonElement | null
          btn?.click()
        }
      })
    }
    await toggleFramingGroups()
    await page.locator('.dx-library-scroll').evaluate(el => {
      el.scrollTop = 0
    })
    const handcartWrap = extPowerGroup.locator('.dx-library-tile-wrap', { hasText: '手车开关' })
    const handcartBox = (await handcartWrap.boundingBox())!
    await page.mouse.move(handcartBox.x + handcartBox.width / 2, handcartBox.y + 24)
    await expect(page.getByTestId('fork-builtin-手车开关')).toBeVisible()
    await maybeShotV21(page, 'v21-r2-library-62-light.png')
    await toggleFramingGroups()
  }

  // --- AC2.2: 右键内置磁贴弹出「复制并送入制作器定制」进入制作器 ---
  const ptTileWrap = waterHvacGroup.locator('.dx-library-tile-wrap', { hasText: '压力变送器' })
  await ptTileWrap.scrollIntoViewIfNeeded()
  await ptTileWrap.click({ button: 'right' })
  const builtinMenu = page.getByTestId('builtin-symbol-context-menu')
  await expect(builtinMenu).toBeVisible()
  await builtinMenu.getByRole('menuitem', { name: '复制并送入制作器定制' }).click()

  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()
  await expect(makerModal.locator('.ant-modal-title')).toContainText('定制内置图元 · 压力变送器')
  await expect(makerModal.getByLabel('图元名称')).toHaveValue('水务与暖通过程/压力变送器-定制')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(2)
  await expect(makerModal.locator('.dx-sym-kind-tile')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(makerModal).toHaveCount(0)

  // --- AC2.3: 点击 Hover 定制角标定制「离心泵」，改朱砂红 + 加位号 P-101 存入「我的图元」，原内置库 0 污染 ---
  await pumpTileWrap.hover()
  await forkPumpBtn.click()
  await expect(makerModal).toBeVisible()
  const forkNameInfo = await makerModal.getByLabel('图元名称').evaluate((el: HTMLInputElement) => ({
    value: el.value,
    allSelected: el.selectionStart === 0 && el.selectionEnd === el.value.length
  }))
  expect(forkNameInfo.value).toBe('水务与暖通过程/离心泵-定制')
  expect(forkNameInfo.allSelected).toBe(true)

  const origBuiltinPumpSrc = await pumpTileWrap.locator('img').getAttribute('src')
  await makerModal.getByRole('button', { name: '主色调 朱砂红' }).click()
  await makerModal.getByLabel('定制位号文字').fill('P-101')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(7)
  await expect(personalSection.getByRole('button', { name: '放置离心泵-定制' })).toBeVisible()
  // 原内置「离心泵」缩略图 src 未受任何污染
  expect(await pumpTileWrap.locator('img').getAttribute('src')).toBe(origBuiltinPumpSrc)

  // --- AC1.2: 拖入新增工业纯矢量图元（离心泵、调节阀、PLC 控制器）+ 定制图元（离心泵-定制）到画布并正交连线 ---
  const stage = page.locator('#dx_container')
  await waterHvacGroup.getByRole('button', { name: '放置离心泵', exact: true }).dragTo(stage, {
    targetPosition: { x: 250, y: 320 }
  })
  await waterHvacGroup.getByRole('button', { name: '放置调节阀', exact: true }).dragTo(stage, {
    targetPosition: { x: 480, y: 309 }
  })
  await autoGroup.getByRole('button', { name: '放置PLC 控制器', exact: true }).dragTo(stage, {
    targetPosition: { x: 480, y: 175 }
  })
  await personalSection.getByRole('button', { name: '放置离心泵-定制' }).dragTo(stage, {
    targetPosition: { x: 250, y: 475 }
  })
  await expect(page.locator('.dx-status')).toContainText('4 个图形')

  const placedDoc = await download(page)
  const pumpNode = placedDoc.children.find(n => n.name === '离心泵')!
  const valveNode = placedDoc.children.find(n => n.name === '调节阀')!
  const plcNode = placedDoc.children.find(n => n.name === 'PLC 控制器')!
  const forkPumpNode = placedDoc.children.find(n => n.name === '离心泵-定制')!

  const portWorld = (node: typeof pumpNode, idx: number) => ({
    x: node.position[0] + node.userData.ellipseData[idx].x,
    y: node.position[1] + node.userData.ellipseData[idx].y
  })

  // 连接 1：离心泵 OUT (port 1) -> 调节阀 IN (port 0)
  const pumpOut = portWorld(pumpNode, 1)
  const valveIn = portWorld(valveNode, 0)
  await page.getByRole('button', { name: '导线', exact: true }).click()
  await stage.click({ position: pumpOut })
  await stage.click({ position: valveIn })

  // 连接 2：PLC 控制器 BUS (port 5, down) -> 调节阀 CTRL (port 2, up)
  const plcBus = portWorld(plcNode, 5)
  const valveCtrl = portWorld(valveNode, 2)
  await stage.click({ position: plcBus })
  await stage.click({ position: valveCtrl })

  // 连接 3：离心泵-定制 OUT (port 1) -> 调节阀 OUT (port 1) 汇流示意
  const forkOut = portWorld(forkPumpNode, 1)
  const valveOut = portWorld(valveNode, 1)
  await stage.click({ position: forkOut })
  await stage.click({ position: valveOut })
  await page.keyboard.press('Escape')

  await expect(page.locator('.dx-status')).toContainText('7 个图形')
  const wiredDoc = await download(page)
  const wires = wiredDoc.children.filter(n => n.userData?.role === 'wire')
  expect(wires).toHaveLength(3)
  expect(wires[0].userData.connections).toEqual({
    start: { targetId: pumpNode.uuid, portIndex: 1 },
    end: { targetId: valveNode.uuid, portIndex: 0 }
  })

  // 切换夜间深黛玄墨主题，审计对比度并实拍工业混排正交连线图
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.evaluate(() => {
    document.querySelectorAll('.ant-message').forEach(el => el.remove())
  })
  await page.waitForTimeout(160)
  await assertContainerWcagContrast(page, '.dx-library-pane', 'dark-library-62')
  await maybeShotV21(page, 'v21-canvas-industrial-dark.png')
  await page.getByRole('button', { name: '切换亮色主题' }).click()
})

test('DX-ROADMAP-01 v2.1 AC3: 制作器外部 SVG 净化导入（脚本/事件/渐变降级/currentColor归一、零XSS执行、ENTITY与空SVG报错拦截、打口入库放置）', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  await page.locator('section[aria-label="我的图元"]').getByTestId('library-create-symbol-btn').click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()

  // 新建态顶部展示 模板新建 | 导入 SVG 分段切换
  const sourceTabs = makerModal.getByTestId('maker-source-tabs')
  await expect(sourceTabs).toBeVisible()
  await sourceTabs.getByRole('tab', { name: '导入 SVG' }).click()
  await expect(makerModal.locator('.ant-modal-title')).toContainText('导入外部 SVG 新建自定义图元')

  const svgTextarea = makerModal.getByTestId('svg-import-textarea')
  await expect(svgTextarea).toBeVisible()

  // 1) 非法 <!ENTITY> 实体炸弹明确报错拦截
  await svgTextarea.fill('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe "boom">]><svg><rect width="20" height="20"/></svg>')
  const errBox = makerModal.getByTestId('svg-import-error')
  await expect(errBox).toBeVisible()
  await expect(errBox).toContainText('DOCTYPE')

  // 2) 空壳无可见几何图元的 SVG 明确报错拦截且禁止空壳入库
  await svgTextarea.fill('<svg viewBox="0 0 64 64"><script>window.__pwn=99</script></svg>')
  await expect(errBox).toContainText('未包含任何可见的矢量几何图形')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toBeVisible()

  // 3) 粘贴含 <script>、onload、foreignObject、<linearGradient> 与 stroke="currentColor" 的真实外部工业图标
  const externalDirtySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-48 -48 96 96" onload="window.__pwn=2">
    <script>window.__pwn = 1</script>
    <foreignObject width="20" height="20"><div>bad</div></foreignObject>
    <defs>
      <linearGradient id="vfdGrad">
        <stop offset="0%" stop-color="#255E8A"/>
        <stop offset="100%" stop-color="#000000"/>
      </linearGradient>
    </defs>
    <rect x="-40" y="-40" width="80" height="80" rx="6" fill="#FBF9F4" stroke="currentColor" stroke-width="2.4"/>
    <circle cx="0" cy="-6" r="18" fill="none" stroke="url(#vfdGrad)" stroke-width="2.4"/>
    <path d="M-10 -6 Q-5 -15 0 -6 T10 -6 M-22 20 H22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
  </svg>`

  await svgTextarea.fill(externalDirtySvg)

  // 核心安全断言：任何注入脚本均未在浏览器上下文执行
  expect(await page.evaluate(() => (window as unknown as { __pwn?: unknown }).__pwn)).toBeUndefined()
  await expect(makerModal.getByTestId('svg-import-error')).toHaveCount(0)

  const warnBox = makerModal.getByTestId('svg-import-warnings')
  await expect(warnBox).toBeVisible()
  await expect(warnBox).toContainText('<script>')
  await expect(warnBox).toContainText('<foreignObject>')

  const assertWarnBoxNoClipAndFooterVisible = async (vpLabel: string, vh: number) => {
    const geom = await makerModal.evaluate(modal => {
      const msg = modal.querySelector('[data-testid="svg-import-warnings"]') as HTMLElement
      const saveBtn = modal.querySelector('button[aria-label="保存自定义图元"]') as HTMLElement
      const sRect = saveBtn.getBoundingClientRect()
      return {
        msgScrollH: msg.scrollHeight,
        msgClientH: msg.clientHeight,
        saveTop: sRect.top,
        saveBottom: sRect.bottom
      }
    })
    expect(
      geom.msgScrollH,
      `${vpLabel} warning box must have zero vertical clipping (${geom.msgScrollH} <= ${geom.msgClientH})`
    ).toBeLessThanOrEqual(geom.msgClientH)
    expect(geom.saveTop, `${vpLabel} save button top > 0`).toBeGreaterThan(0)
    expect(geom.saveBottom, `${vpLabel} save button bottom <= ${vh}`).toBeLessThanOrEqual(vh)
  }

  // 默认折叠摘要态：零垂直裁切，且附「展开全部 4 条」切换按钮
  const warnToggle = makerModal.getByTestId('svg-import-warnings-toggle')
  await expect(warnToggle).toContainText('展开全部 4 条')
  await assertWarnBoxNoClipAndFooterVisible('1440x900-collapsed', 900)

  // 点击展开全部 4 条：完整可见 <script>、<foreignObject>、渐变、onload，且在 1440/1280/1024 下均零裁切、底栏保存 100% 可见
  await warnToggle.click()
  await expect(warnToggle).toContainText('收起')
  await expect(warnBox).toContainText('渐变')
  await expect(warnBox).toContainText('onload')
  for (const [vw, vh] of [
    [1440, 900],
    [1280, 800],
    [1024, 800],
    [1440, 900]
  ] as const) {
    await page.setViewportSize({ width: vw, height: vh })
    await assertWarnBoxNoClipAndFooterVisible(`${vw}x${vh}-expanded`, vh)
  }

  // 叠加位号 VFD-01 并在上边缘打第 3 个控制端口，实拍白日导入 SVG 模式（含完整无裁切琥珀警示框）
  await makerModal.getByLabel('定制位号文字').fill('VFD-01')
  const previewBox = makerModal.getByTestId('symbol-maker-box')
  const boxRect = (await previewBox.boundingBox())!
  await previewBox.click({ position: { x: Math.round(boxRect.width * 0.5), y: 2 } })
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(3)

  await makerModal.getByLabel('图元名称').fill('工控/外部净化变频柜')
  await assertContainerWcagContrast(page, '.dx-symbol-maker-modal .ant-modal-content', 'light-maker-svg-import')
  await maybeShotV21(page, 'v21-r2-import-svg-light.png')

  // 切换暗色主题验证渐变降级 + currentColor 归一后在深黛玄墨态清晰可见
  await page.locator('.dx-theme-toggle').evaluate((btn: HTMLButtonElement) => btn.click())
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const darkPreviewImgSrc = await previewBox.locator('img.dx-sym-svg-img').getAttribute('src')
  expect(decodeURIComponent(darkPreviewImgSrc || '')).toContain('#182927')
  await page.locator('.dx-theme-toggle').evaluate((btn: HTMLButtonElement) => btn.click())

  // 保存并拖入主画布验证完整可用
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  const personalSection = page.locator('section[aria-label="我的图元"]')
  const stage = page.locator('#dx_container')
  await personalSection.getByRole('button', { name: '放置外部净化变频柜' }).dragTo(stage, {
    targetPosition: { x: 320, y: 260 }
  })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const savedDoc = await download(page)
  expect(savedDoc.children[0].name).toBe('外部净化变频柜')
  expect(savedDoc.children[0].userData.ellipseData).toHaveLength(3)
  expect(decodeURIComponent(savedDoc.children[0].src)).not.toContain('<script')
  expect(decodeURIComponent(savedDoc.children[0].src)).toContain('VFD-01')
})

test('DX-ROADMAP-01 v2.1 AC4 & AC6: 试拉连线 + 旋转 90°/180°/270° 预览沙箱（正交首段验证、保存保持 0° 基准无残留）及 1280×800 四态贴底页脚零溢出', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  await page.locator('section[aria-label="我的图元"]').getByTestId('library-create-symbol-btn').click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()

  // 选择宽体 140×80 母线/端子排 + 四向十字 4 端口，方便同时检验非正方形旋转比例与四向首段出线
  await makerModal.getByRole('button', { name: '底板 母线/端子排' }).click()
  await makerModal.getByRole('button', { name: '尺寸 宽体 140×80' }).click()
  await makerModal.getByRole('button', { name: '端口布局 四向十字' }).click()
  await makerModal.getByLabel('中心标注文字').fill('BUS-T1')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(4)

  // 开启「试拉连线」沙箱
  const wireToggle = makerModal.getByTestId('stage-wire-sandbox-toggle')
  const rotateBtn = makerModal.getByTestId('stage-rotate-90-btn')
  await wireToggle.click()
  await expect(wireToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(makerModal.getByTestId('sandbox-lock-hint')).toBeVisible()

  const stageEl = makerModal.getByTestId('symbol-maker-stage')

  // [Blocking-1 / Minor-1] 舞台工具条几何无裁切校验：scrollWidth <= clientWidth，且 ↻ / 试拉连线 / 清线 包围盒 100% 落在工具条容器内
  const assertStageToolbarUnclipped = async (stateLabel: string, requireClearBtn: boolean) => {
    const stats = await makerModal.evaluate(
      (modal, mustHaveClear) => {
        const toolbar = modal.querySelector('.dx-sym-stage-toolbar') as HTMLElement
        const tRect = toolbar.getBoundingClientRect()
        const selectors = [
          '[data-testid="stage-rotate-90-btn"]',
          '[data-testid="stage-wire-sandbox-toggle"]',
          ...(mustHaveClear ? ['[data-testid="stage-clear-test-wires"]'] : [])
        ]
        const buttons = selectors.map(sel => {
          const btn = toolbar.querySelector(sel) as HTMLElement | null
          if (!btn) return { sel, missing: true, leftDelta: -999, rightOverflow: 999, width: 0 }
          const r = btn.getBoundingClientRect()
          return {
            sel,
            missing: false,
            leftDelta: r.left - tRect.left,
            rightOverflow: r.right - tRect.right,
            width: r.width
          }
        })
        return {
          scrollWidth: toolbar.scrollWidth,
          clientWidth: toolbar.clientWidth,
          height: tRect.height,
          buttons
        }
      },
      requireClearBtn
    )
    expect(
      stats.scrollWidth,
      `${stateLabel} stage toolbar scrollWidth (${stats.scrollWidth}) <= clientWidth (${stats.clientWidth})`
    ).toBeLessThanOrEqual(stats.clientWidth)
    expect(stats.height, `${stateLabel} stage toolbar height <= 36px`).toBeLessThanOrEqual(36)
    for (const btn of stats.buttons) {
      expect(btn.missing, `${stateLabel} ${btn.sel} must exist`).toBe(false)
      expect(btn.width, `${stateLabel} ${btn.sel} visible width > 24px`).toBeGreaterThan(24)
      expect(btn.leftDelta, `${stateLabel} ${btn.sel} inside left edge`).toBeGreaterThanOrEqual(-0.5)
      expect(btn.rightOverflow, `${stateLabel} ${btn.sel} inside right edge`).toBeLessThanOrEqual(0.5)
    }
  }

  const dragTestWireFromPort = async (portIdx: number, dx: number, dy: number) => {
    const pin = stageEl.locator(`[data-port-index="${portIdx}"]`)
    const pinBox = (await pin.boundingBox())!
    const sx = pinBox.x + pinBox.width / 2
    const sy = pinBox.y + pinBox.height / 2
    await page.mouse.move(sx, sy)
    await page.mouse.down()
    await page.mouse.move(sx + dx, sy + dy, { steps: 5 })
    await page.mouse.up()
  }

  const readFirstSegmentDelta = async (wireIndex = 0) => {
    const ptsAttr = await stageEl
      .getByTestId('sandbox-test-wire')
      .nth(wireIndex)
      .getAttribute('points')
    const pairs = (ptsAttr || '')
      .trim()
      .split(/\s+/)
      .map(s => s.split(',').map(Number))
    return {
      dx: pairs[1][0] - pairs[0][0],
      dy: pairs[1][1] - pairs[0][1],
      pointCount: pairs.length
    }
  }

  // 0° 态：端口 0 朝 up，向右上拖出测试线，首段严格向上 (dx === 0, dy < 0)
  await expect(stageEl.locator('[data-port-index="0"]')).toHaveAttribute('data-port-dir', 'up')
  await dragTestWireFromPort(0, 55, -36)
  await expect(stageEl.getByTestId('sandbox-test-wire')).toHaveCount(1)
  const seg0 = await readFirstSegmentDelta(0)
  expect(Math.abs(seg0.dx)).toBeLessThan(0.5)
  expect(seg0.dy).toBeLessThan(-10)

  // 旋转至 90°：非正方形舞台框宽高互换，原端口 0 (up) 旋转为 right，首段严格向右 (dy === 0, dx > 0)
  await rotateBtn.click()
  await expect(rotateBtn).toContainText('90°')
  await expect(stageEl.getByTestId('sandbox-test-wire')).toHaveCount(0)
  await expect(stageEl.locator('[data-port-index="0"]')).toHaveAttribute('data-port-dir', 'right')
  const box90 = (await makerModal.getByTestId('symbol-maker-box').boundingBox())!
  expect(box90.height).toBeGreaterThan(box90.width)

  await dragTestWireFromPort(0, 56, 42)
  // 再从旋转后朝 down 的端口 1 拖到端口 2 附近测试终点磁吸，同时保留 2 条测试线供暗色实拍
  const pin2Box = (await stageEl.locator('[data-port-index="2"]').boundingBox())!
  const pin1Box = (await stageEl.locator('[data-port-index="1"]').boundingBox())!
  await page.mouse.move(pin1Box.x + pin1Box.width / 2, pin1Box.y + pin1Box.height / 2)
  await page.mouse.down()
  await page.mouse.move(pin2Box.x + pin2Box.width / 2 + 3, pin2Box.y + pin2Box.height / 2 - 3, { steps: 5 })
  await page.mouse.up()

  await expect(stageEl.getByTestId('sandbox-test-wire')).toHaveCount(2)
  const seg90 = await readFirstSegmentDelta(0)
  expect(Math.abs(seg90.dy)).toBeLessThan(0.5)
  expect(seg90.dx).toBeGreaterThan(10)
  await assertStageToolbarUnclipped('1440x900-90deg-with-clear', true)

  // 切入夜间深黛玄墨主题实拍 90° 旋转 + 试拉连线正交沙箱（含完整露出的 清线 按钮）
  await page.locator('.dx-theme-toggle').evaluate((btn: HTMLButtonElement) => btn.click())
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.waitForTimeout(160)
  await assertContainerWcagContrast(page, '.dx-symbol-maker-modal .ant-modal-content', 'dark-maker-wire-sandbox')
  await maybeShotV21(page, 'v21-r2-wire-sandbox-dark.png')
  await page.locator('.dx-theme-toggle').evaluate((btn: HTMLButtonElement) => btn.click())

  // 继续旋转至 180° (端口 0 -> down) 与 270° (端口 0 -> left) 验证四象限完整循环
  await rotateBtn.click()
  await expect(rotateBtn).toContainText('180°')
  await expect(stageEl.locator('[data-port-index="0"]')).toHaveAttribute('data-port-dir', 'down')
  await dragTestWireFromPort(0, 48, 36)
  const seg180 = await readFirstSegmentDelta(0)
  expect(Math.abs(seg180.dx)).toBeLessThan(0.5)
  expect(seg180.dy).toBeGreaterThan(10)

  await rotateBtn.click()
  await expect(rotateBtn).toContainText('270°')
  await expect(stageEl.locator('[data-port-index="0"]')).toHaveAttribute('data-port-dir', 'left')
  await dragTestWireFromPort(0, -52, -34)
  const seg270 = await readFirstSegmentDelta(0)
  expect(Math.abs(seg270.dy)).toBeLessThan(0.5)
  expect(seg270.dx).toBeLessThan(-10)

  // --- AC6: 1280×800 与 1024×800 视口下验证四态底栏保存取消 100% 首屏可见零溢出，且舞台工具条「↻ 270° + 试拉连线 + 清线」100% 无溢出可点击 ---
  await page.setViewportSize({ width: 1280, height: 800 })
  await assertStageToolbarUnclipped('1280x800-270deg-with-clear', true)

  await page.setViewportSize({ width: 1024, height: 800 })
  await assertStageToolbarUnclipped('1024x800-270deg-with-clear', true)
  // 真机无 force 点击「清线」，断言测试线被清空，再补拉 1 条恢复测试态
  await makerModal.getByTestId('stage-clear-test-wires').click()
  await expect(stageEl.getByTestId('sandbox-test-wire')).toHaveCount(0)
  await dragTestWireFromPort(0, -48, -28)
  await expect(stageEl.getByTestId('sandbox-test-wire')).toHaveCount(1)
  await assertStageToolbarUnclipped('1024x800-270deg-re-drawn', true)

  await page.setViewportSize({ width: 1280, height: 800 })

  const assertFooterAndLayoutAt800 = async (stateName: string) => {
    const metrics = await makerModal.evaluate(modal => {
      const toolbar = modal.querySelector('.dx-sym-stage-toolbar') as HTMLElement
      const footer = modal.querySelector('.dx-sym-footer') as HTMLElement
      const saveRect = modal
        .querySelector('button[aria-label="保存自定义图元"]')!
        .getBoundingClientRect()
      const cancelRect = Array.from(footer.querySelectorAll('button'))
        .find(b => b.textContent?.trim() === '取消')!
        .getBoundingClientRect()
      const firstRow = modal.querySelector('.dx-sym-port-row') as HTMLElement | null
      let portRowGaps = [8, 8, 8]
      if (firstRow) {
        const nameInput = firstRow.querySelector('input.dx-sym-native-input:not(.is-num)') as HTMLInputElement
        const pctInput = firstRow.querySelector('input.dx-sym-native-input.is-num') as HTMLInputElement
        const rName = nameInput.getBoundingClientRect()
        const rDir = firstRow.querySelector('.dx-sym-dir-select')!.getBoundingClientRect()
        const rPct = pctInput.getBoundingClientRect()
        const rDel = firstRow.querySelector('button.dx-sym-port-del')!.getBoundingClientRect()
        portRowGaps = [
          rDir.left - rName.right,
          rPct.left - rDir.right,
          rDel.left - rPct.right
        ]
      }
      return {
        docNoHorizOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        toolbarHeight: toolbar.getBoundingClientRect().height,
        saveTop: saveRect.top,
        saveBottom: saveRect.bottom,
        cancelBottom: cancelRect.bottom,
        portRowGaps
      }
    })
    expect(metrics.docNoHorizOverflow, `${stateName} no horizontal overflow`).toBe(true)
    expect(metrics.toolbarHeight, `${stateName} stage toolbar <= 36px`).toBeLessThanOrEqual(36)
    expect(metrics.saveTop, `${stateName} save button top > 0`).toBeGreaterThan(0)
    expect(metrics.saveBottom, `${stateName} save button bottom <= 800`).toBeLessThanOrEqual(800)
    expect(metrics.cancelBottom, `${stateName} cancel button bottom <= 800`).toBeLessThanOrEqual(800)
    for (const gap of metrics.portRowGaps) {
      expect(gap, `${stateName} port table columns zero overlap`).toBeGreaterThanOrEqual(4)
    }
  }

  // 状态 1：1280×800 试拉连线 + 270° 锁定态
  await assertFooterAndLayoutAt800('1280x800-wire-sandbox')

  // 点「回 0° 编辑」验证一键清线并恢复 0°
  await makerModal.getByTestId('sandbox-reset-edit-btn').click()
  await expect(rotateBtn).toContainText('0°')
  await expect(wireToggle).toHaveAttribute('aria-pressed', 'false')

  // 状态 2：1280×800 模板新建态
  await assertFooterAndLayoutAt800('1280x800-template')

  // 状态 3：1280×800 导入 SVG（带净化警告与调色位号行）态
  await makerModal.getByTestId('maker-source-tabs').getByRole('tab', { name: '导入 SVG' }).click()
  await makerModal
    .getByTestId('svg-import-textarea')
    .fill('<svg viewBox="0 0 80 80"><script>1</script><rect x="8" y="8" width="64" height="64" fill="#FBF9F4" stroke="currentColor" stroke-width="2"/></svg>')
  await expect(makerModal.getByTestId('svg-import-warnings')).toBeVisible()
  await assertFooterAndLayoutAt800('1280x800-svg-import')

  // 状态 4：切回模板新建 -> 单排/对称叠加 10 个端口的多端口滚动态
  await makerModal.getByTestId('maker-source-tabs').getByRole('tab', { name: '模板新建' }).click()
  await makerModal.getByRole('button', { name: '尺寸 宽体 140×80' }).click()
  await makerModal.getByRole('button', { name: '端口布局 左右对称排口' }).click()
  await makerModal.getByLabel('左侧端口数量').fill('5')
  await makerModal.getByLabel('右侧端口数量').fill('5')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(10)
  await assertFooterAndLayoutAt800('1280x800-multi-ports')

  // 同步验证 1024×800 紧凑视口下页脚保存/取消仍 100% 首屏完整可见且零水平溢出
  await page.setViewportSize({ width: 1024, height: 800 })
  await assertFooterAndLayoutAt800('1024x800-multi-ports')
  await page.setViewportSize({ width: 1280, height: 800 })

  // 恢复四向十字 4 端口，再故意旋到 90° + 拉出 1 条测试线后直接点「保存到我的图元」，验证入库 100% 保持 0° 基准且无测试线残留
  await makerModal.getByRole('button', { name: '端口布局 四向十字' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(4)
  await rotateBtn.click()
  await wireToggle.click()
  await dragTestWireFromPort(0, 50, 30)
  await expect(stageEl.getByTestId('sandbox-test-wire')).toHaveCount(1)

  await makerModal.getByLabel('图元名称').fill('电力/沙箱验证母线块')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  const stage = page.locator('#dx_container')
  await page
    .locator('section[aria-label="我的图元"]')
    .getByRole('button', { name: '放置沙箱验证母线块' })
    .dragTo(stage, { targetPosition: { x: 360, y: 260 } })
  const finalDoc = await download(page)
  const savedNode = finalDoc.children[0]
  // 宽体 140×80 的 0° 基准（若误存了 90° 会变成 [80, 140]）
  expect(savedNode.size).toEqual([140, 80])
  expect(savedNode.rotate ?? 0).toBe(0)
  expect(savedNode.userData.ellipseData).toEqual([
    { x: 70, y: 0, name: 'P1', dir: 'up' },
    { x: 140, y: 40, name: 'P2', dir: 'right' },
    { x: 70, y: 80, name: 'P3', dir: 'down' },
    { x: 0, y: 40, name: 'P4', dir: 'left' }
  ])
  expect(decodeURIComponent(savedNode.src)).not.toContain('polyline')
})
