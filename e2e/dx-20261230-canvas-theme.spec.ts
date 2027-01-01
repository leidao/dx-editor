import { blank, download, expect, openEditor, openEngineeringMenu, station, test, type Page } from './fixtures'

function parseRgbString(rgb: string): [number, number, number] {
  const m = rgb.match(/\d+/g)
  return m && m.length >= 3 ? [Number(m[0]), Number(m[1]), Number(m[2])] : [0, 0, 0]
}

function expectRgbNear(actual: [number, number, number], expected: [number, number, number], tolerance = 2) {
  for (let i = 0; i < 3; i++) {
    expect(
      Math.abs(actual[i] - expected[i]),
      `actual=[${actual.join(',')}] vs expected=[${expected.join(',')}]`
    ).toBeLessThanOrEqual(tolerance)
  }
}

async function sampleLayerPalette(page: Page, selector: string) {
  return page.locator(selector).evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    let paperCard = 0
    let darkInk = 0
    let cinnabar110 = 0
    let indigo10 = 0
    let jadeGreen = 0
    let darkCard = 0
    let warmWhite = 0
    let brightSky = 0
    for (let i = 0; i < data.length; i += 16) {
      const a = data[i + 3]
      if (a < 180) continue
      const r = data[i], g = data[i + 1], b = data[i + 2]
      if (Math.abs(r - 251) <= 4 && Math.abs(g - 249) <= 4 && Math.abs(b - 244) <= 4) paperCard++
      if (Math.abs(r - 22) <= 10 && Math.abs(g - 36) <= 10 && Math.abs(b - 35) <= 10) darkInk++
      if (Math.abs(r - 201) <= 10 && Math.abs(g - 54) <= 10 && Math.abs(b - 43) <= 10) cinnabar110++
      if (Math.abs(r - 14) <= 10 && Math.abs(g - 110) <= 10 && Math.abs(b - 158) <= 10) indigo10++
      if (Math.abs(r - 15) <= 10 && Math.abs(g - 118) <= 10 && Math.abs(b - 110) <= 10) jadeGreen++
      if (Math.abs(r - 21) <= 6 && Math.abs(g - 36) <= 6 && Math.abs(b - 35) <= 6) darkCard++
      if (Math.abs(r - 239) <= 10 && Math.abs(g - 236) <= 10 && Math.abs(b - 228) <= 10) warmWhite++
      if (Math.abs(r - 104) <= 12 && Math.abs(g - 168) <= 12 && Math.abs(b - 248) <= 12) brightSky++
    }
    return { paperCard, darkInk, cinnabar110, indigo10, jadeGreen, darkCard, warmWhite, brightSky }
  })
}

test('DX-20261230-HUD: 鼠标快速滑过不同位数坐标时底部居中工具岛与左下状态胶囊全程 0.0px 漂移', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)

  // 缩小画布使视口同时覆盖大幅负坐标 (-999) 到四位数正坐标 (3000+)
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: '缩小', exact: true }).click()
  }

  const stageBox = (await page.locator('#dx_container').boundingBox())!
  const dock = page.locator('.dx-floating-dock')
  const statusCapsule = page.locator('.dx-status-capsule')
  const coordOutput = page.locator('.dx-status output')

  const baselineDock = (await dock.boundingBox())!
  const baselineCapsule = (await statusCapsule.boundingBox())!
  const baselineOutput = (await coordOutput.boundingBox())!
  // 1440px 双侧栏全开时 X / Y 坐标读数必须完整落在左下状态胶囊内部，零裁切
  expect(baselineOutput.x + baselineOutput.width).toBeLessThanOrEqual(baselineCapsule.x + baselineCapsule.width)

  const ratios: Array<[number, number]> = [
    [0.04, 0.06],
    [0.18, 0.22],
    [0.35, 0.48],
    [0.50, 0.50],
    [0.67, 0.74],
    [0.84, 0.88],
    [0.96, 0.92]
  ]

  const seenTexts = new Set<string>()
  for (const [rx, ry] of ratios) {
    await page.mouse.move(stageBox.x + stageBox.width * rx, stageBox.y + stageBox.height * ry)
    const text = (await coordOutput.textContent())?.trim() ?? ''
    seenTexts.add(text)
    const curDock = (await dock.boundingBox())!
    const curCapsule = (await statusCapsule.boundingBox())!
    expect(Math.abs(curDock.x - baselineDock.x)).toBe(0)
    expect(Math.abs(curDock.width - baselineDock.width)).toBe(0)
    expect(Math.abs(curCapsule.width - baselineCapsule.width)).toBe(0)
  }

  // 移出画布变回 X — Y — 时同样 0px 漂移
  await page.mouse.move(10, 10)
  await expect(coordOutput).toHaveText('X — Y —')
  const leaveDock = (await dock.boundingBox())!
  const leaveCapsule = (await statusCapsule.boundingBox())!
  expect(Math.abs(leaveDock.x - baselineDock.x)).toBe(0)
  expect(Math.abs(leaveDock.width - baselineDock.width)).toBe(0)
  expect(Math.abs(leaveCapsule.width - baselineCapsule.width)).toBe(0)
  expect(seenTexts.size).toBeGreaterThanOrEqual(5)
})

test('DX-20261230-NARROW: 390px 极窄屏下底部悬浮工具岛与工作台无水平视口溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await openEditor(page)
  const dock = page.locator('.dx-floating-dock')
  await expect(dock).toBeVisible()
  const narrowMetrics = await page.evaluate(() => {
    const dockRect = document.querySelector('.dx-floating-dock')!.getBoundingClientRect()
    const hudRect = document.querySelector('.dx-stage-hud')!.getBoundingClientRect()
    const wb = document.querySelector('.dx-workbench')!
    return {
      vw: window.innerWidth,
      docScrollW: document.documentElement.scrollWidth,
      wbOverflow: wb.scrollWidth - wb.clientWidth,
      dockLeft: dockRect.left,
      dockRight: dockRect.right,
      hudLeft: hudRect.left,
      hudRight: hudRect.right
    }
  })
  expect(narrowMetrics.docScrollW).toBeLessThanOrEqual(narrowMetrics.vw)
  expect(narrowMetrics.wbOverflow).toBeLessThanOrEqual(0)
  expect(narrowMetrics.dockLeft).toBeGreaterThanOrEqual(0)
  expect(narrowMetrics.dockRight).toBeLessThanOrEqual(390)
  expect(narrowMetrics.hudRight).toBeLessThanOrEqual(390)
})

test('DX-20261230-THEME: 白日宣纸青绿与黑夜深黛玄墨非破坏性适配深底/浅底图纸，关闭跟随主题立还原色且不篡改原图 JSON', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await expect(page.locator('#dx_container canvas').nth(1)).toBeVisible()

  const readStageBg = () =>
    page.locator('#dx_container').evaluate(el => getComputedStyle(el).backgroundColor).then(parseRgbString)

  // 1. 默认白日「宣纸青绿」模式：澄江站画布背景呈现熟宣 #F3EFE6 (243, 239, 230)，文字深墨/卡片暖宣/朱红110kV/靛青10kV/翠绿符号全部高对比渲染
  expectRgbNear(await readStageBg(), [243, 239, 230], 2)
  await expect.poll(async () => (await sampleLayerPalette(page, '#dx_container canvas:nth-of-type(2)')).paperCard).toBeGreaterThan(500)
  const lightCj = await sampleLayerPalette(page, '#dx_container canvas:nth-of-type(2)')
  expect(lightCj.darkInk).toBeGreaterThan(100)
  expect(lightCj.cinnabar110).toBeGreaterThan(200)
  expect(lightCj.indigo10).toBeGreaterThan(150)
  expect(lightCj.jadeGreen).toBeGreaterThan(80)

  // 校验原图导出 JSON 数据 100% 未被篡改（仍为 #0C1D31 与原始图元 style）
  const exportedCj = await download(page)
  expect(exportedCj.project.background).toBe('#0C1D31')

  // 运行监控 2D 画布同样跟随宣纸青绿 #F3EFE6
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  const previewLightBg = parseRgbString(await preview.locator('.dx-run-map').evaluate(el => getComputedStyle(el).backgroundColor))
  expectRgbNear(previewLightBg, [243, 239, 230], 2)
  await preview.getByRole('button', { name: '返回编辑' }).click()

  // 2. 一键切换至「深黛玄墨」暗色模式：澄江站画布背景立即无缝融合为 #0E1716 (14, 23, 22)
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  expectRgbNear(await readStageBg(), [14, 23, 22], 2)
  await expect.poll(async () => (await sampleLayerPalette(page, '#dx_container canvas:nth-of-type(2)')).darkCard).toBeGreaterThan(500)
  const darkCj = await sampleLayerPalette(page, '#dx_container canvas:nth-of-type(2)')
  expect(darkCj.warmWhite).toBeGreaterThan(100)

  // 3. 关闭右侧画布面板顶部的「画布跟随主题」开关：澄江站画布立刻还原原始 #0C1D31 (12, 29, 49)
  await openEngineeringMenu(page, '设置')
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  const followSwitch = page.getByRole('switch', { name: '画布跟随主题' })
  await expect(followSwitch).toBeVisible()
  await expect(followSwitch).toHaveAttribute('aria-checked', 'true')
  await followSwitch.click()
  await expect(followSwitch).toHaveAttribute('aria-checked', 'false')
  expectRgbNear(await readStageBg(), [12, 29, 49], 2)
  expect(await page.evaluate(() => window.localStorage.getItem('dx-canvas-follow-theme'))).toBe('false')

  // 重新开启「画布跟随主题」，恢复 #0E1716 深黛玄墨
  await followSwitch.click()
  await expect(followSwitch).toHaveAttribute('aria-checked', 'true')
  expectRgbNear(await readStageBg(), [14, 23, 22], 2)

  // 4. 切换至原浅底案例（东港配电室 #F6F9FD）与空白图：暗色玄墨与白日宣纸两态均自适应融合
  await station(page)
  expectRgbNear(await readStageBg(), [14, 23, 22], 2)
  await expect.poll(async () => (await sampleLayerPalette(page, '#dx_container canvas:nth-of-type(2)')).warmWhite).toBeGreaterThan(60)
  const darkDonggang = await sampleLayerPalette(page, '#dx_container canvas:nth-of-type(2)')
  expect(darkDonggang.brightSky).toBeGreaterThan(120)

  await page.getByRole('button', { name: '切换亮色主题' }).click()
  expectRgbNear(await readStageBg(), [243, 239, 230], 2)

  await blank(page)
  expectRgbNear(await readStageBg(), [243, 239, 230], 2)
})

async function assertZeroHardClipWithoutEllipsis(page: Page, contextLabel: string) {
  const violations = await page.evaluate(() => {
    const out: string[] = []
    const isVisible = (el: Element): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false
      if (el.hidden || el.closest('[hidden]')) return false
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false
      if (el.classList.contains('ant-select-selection-search-mirror')) return false
      const r = el.getBoundingClientRect()
      return r.width > 0.5 && r.height > 0.5
    }
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (!isVisible(el)) continue
      if (['SCRIPT', 'STYLE', 'SVG', 'PATH', 'CANVAS', 'INPUT', 'TEXTAREA'].includes(el.tagName)) continue
      const cs = getComputedStyle(el)
      const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip'
      const scrollableX = cs.overflowX === 'auto' || cs.overflowX === 'scroll'
      if (!clipsX || scrollableX || el.scrollWidth <= el.clientWidth + 1) continue
      const hasOverflowChild = Array.from(el.children).some(
        c => c instanceof HTMLElement && c.scrollWidth > c.clientWidth + 1
      )
      if (hasOverflowChild || el.children.length > 3) continue
      const text = (el.textContent || '').trim().replace(/\s+/g, ' ')
      if (!text) continue
      if (cs.textOverflow !== 'ellipsis') {
        out.push(`NO_ELLIPSIS:${el.tagName}.${el.className}:${text.slice(0, 40)}`)
      } else if (!el.closest('[title]')) {
        out.push(`MISSING_TITLE:${el.tagName}.${el.className}:${text.slice(0, 40)}`)
      }
    }
    return out
  })
  expect(violations, `${contextLabel} should have 0 hard-clipped elements or missing titles`).toEqual([])
}

test('DX-20261230-UI-SWEEP: 数据管理台 110/35/10 kV 完整无截断、顶栏省略号与右侧留白合规，且全站 1440/1280 扫描 0 硬裁切', async ({
  page
}) => {
  for (const vp of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
    { width: 1280, height: 800 }
  ]) {
    await page.setViewportSize(vp)
    await openEditor(page)
    await assertZeroHardClipWithoutEllipsis(page, `editor@${vp.width}x${vp.height}`)

    // 验证左侧图元库截断图元名具备完整原生 title
    const symbolLabel = page.locator('.dx-library-symbol-label', { hasText: '双绕组变压器' }).first()
    await expect(symbolLabel).toHaveAttribute('title', '双绕组变压器')

    // 验证底部三浮岛零重叠
    const hudOverlap = await page.evaluate(() => {
      const a = document.querySelector('.dx-status-capsule')!.getBoundingClientRect()
      const b = document.querySelector('.dx-floating-dock')!.getBoundingClientRect()
      const c = document.querySelector('.dx-zoom-capsule')!.getBoundingClientRect()
      const ov = (r1: DOMRect, r2: DOMRect) =>
        Math.max(0, Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left)) > 1 &&
        Math.max(0, Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top)) > 1
      return ov(a, b) || ov(b, c) || ov(a, c)
    })
    expect(hudOverlap, `HUD capsules should not overlap at ${vp.width}x${vp.height}`).toBe(false)

    // 打开工程数据管理台，核查 3 处必修项 + 3 页签全量 DOM 零硬裁切
    await page.getByRole('button', { name: '数据台账 · 数据管理' }).click()
    const dm = page.getByRole('dialog', { name: '工程数据管理' })
    await expect(dm).toBeVisible()

    // 1) 顶栏工程名胶囊：块级容器使 text-overflow: ellipsis 真正生效且带完整 title
    const metaMetrics = await dm.locator('.dx-data-manager__project-meta').evaluate(el => {
      const cs = getComputedStyle(el)
      return {
        display: cs.display,
        textOverflow: cs.textOverflow,
        overflowX: cs.overflowX,
        title: el.getAttribute('title')
      }
    })
    expect(metaMetrics.display).toBe('block')
    expect(metaMetrics.textOverflow).toBe('ellipsis')
    expect(metaMetrics.overflowX).toBe('hidden')
    expect(metaMetrics.title).toContain('澄江枢纽站 · 110 / 35 / 10 kV 一次接线图')

    // 2) 设备台账 CJ / T1 / T2 行「110 / 35 / 10 kV」完整显示无硬裁，且所有徽标均带 title
    const voltageChecks = await dm.evaluate(root => {
      const targetCodes = new Set(['CJ', 'T1', 'T2'])
      const results: Array<{ code: string; text: string; sw: number; cw: number; clipped: boolean; title: string | null }> = []
      for (const tr of Array.from(root.querySelectorAll('.dx-data-manager__table tbody tr'))) {
        const code = tr.querySelector('td:nth-child(1)')?.textContent?.trim() || ''
        if (!targetCodes.has(code)) continue
        const td = tr.querySelector('td:nth-child(3)')!
        const tdRect = td.getBoundingClientRect()
        const vBadge = Array.from(td.querySelectorAll('.dx-data-manager__badge')).find(b =>
          (b.textContent || '').includes('110 / 35 / 10 kV')
        ) as HTMLElement | undefined
        if (vBadge) {
          const bRect = vBadge.getBoundingClientRect()
          results.push({
            code,
            text: (vBadge.textContent || '').trim(),
            sw: vBadge.scrollWidth,
            cw: vBadge.clientWidth,
            clipped: vBadge.scrollWidth > vBadge.clientWidth + 1 || bRect.right > tdRect.right - 2,
            title: vBadge.getAttribute('title')
          })
        }
      }
      return results
    })
    expect(voltageChecks).toHaveLength(3)
    for (const row of voltageChecks) {
      expect(row.text).toBe('110 / 35 / 10 kV')
      expect(row.clipped, `${row.code} at ${vp.width} should not clip 110 / 35 / 10 kV`).toBe(false)
      expect(row.title).toBe('110 / 35 / 10 kV')
    }

    // 3) 右侧编辑头顶部主键（station）与右边缘保持充足呼吸空间（>= 18px）
    const rightGap = await dm.evaluate(root => {
      const pane = root.querySelector('.dx-data-manager__editor-pane')!.getBoundingClientRect()
      const idEl = root.querySelector('.dx-data-manager__editor-id')!.getBoundingClientRect()
      return pane.right - idEl.right
    })
    expect(rightGap).toBeGreaterThanOrEqual(18)

    await assertZeroHardClipWithoutEllipsis(page, `manager-entities@${vp.width}x${vp.height}`)

    // 测点点表与数据源页签零浮点长尾且零无省略号硬裁切
    await dm.getByRole('tab', { name: /测点点表/ }).click()
    await assertZeroHardClipWithoutEllipsis(page, `manager-points@${vp.width}x${vp.height}`)
    const tableText = await dm.locator('.dx-data-manager__table').innerText()
    expect(tableText).not.toContain('0000000')

    await dm.getByRole('tab', { name: /数据源/ }).click()
    await assertZeroHardClipWithoutEllipsis(page, `manager-sources@${vp.width}x${vp.height}`)
    await dm.getByRole('button', { name: '关闭工程数据管理' }).click()
  }
})

test('DX-20261230-VIEWER-25D: 查看器 6 张封面随亮暗双主题实时切换配色，2.5D 变电站深黛玄墨底色融合且宣纸态带细边画框', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('./?mode=viewer')
  await expect(page.getByRole('heading', { name: '选择运行工程' })).toBeVisible()

  const readViewerCoverPalette = () =>
    page.evaluate(() => {
      const covers = Array.from(document.querySelectorAll('.dx-viewer-example svg.dx-viewer-cover'))
      const bgFills = covers.map(svg => {
        const firstRect = svg.querySelector('rect')
        return firstRect ? getComputedStyle(firstRect).fill : ''
      })
      const dropBg = getComputedStyle(document.querySelector('.dx-viewer-drop')!).backgroundColor
      const coverVar = getComputedStyle(document.querySelector('.dx-viewer')!).getPropertyValue('--dx-cover-bg').trim()
      return { count: covers.length, bgFills, dropBg, coverVar }
    })

  // 1) 白日「宣纸青绿」态：5 张案例 SVG 封面 + 1 张上传卡统一呈现温润宣纸层次
  const lightCovers = await readViewerCoverPalette()
  expect(lightCovers.count).toBe(5)
  expect(lightCovers.coverVar.toUpperCase()).toBe('#F3EFE6')
  expectRgbNear(parseRgbString(lightCovers.dropBg), [251, 249, 244], 3)
  for (let i = 0; i < 4; i++) {
    expectRgbNear(parseRgbString(lightCovers.bgFills[i]), [243, 239, 230], 3)
  }
  await assertZeroHardClipWithoutEllipsis(page, 'viewer-light@1440x900')

  // 2) 黑夜「深黛玄墨」态：封面立即联动切换为深黛青墨 #0E1716 / #152423
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await expect.poll(async () => parseRgbString((await readViewerCoverPalette()).dropBg)[0]).toBeLessThanOrEqual(24)
  const darkCovers = await readViewerCoverPalette()
  expect(darkCovers.coverVar.toUpperCase()).toBe('#0E1716')
  expectRgbNear(parseRgbString(darkCovers.dropBg), [21, 36, 35], 3)
  for (let i = 0; i < 4; i++) {
    expectRgbNear(parseRgbString(darkCovers.bgFills[i]), [14, 23, 22], 3)
  }
  await assertZeroHardClipWithoutEllipsis(page, 'viewer-dark@1440x900')

  // 3) 进入澄江枢纽站 -> 切换 2.5D 立体变电站：黑夜态下底色为 #0E1716 无框融合，白日宣纸态下呈现精致画框过渡
  await page.getByRole('button', { name: '运行澄江示例' }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await run.getByRole('button', { name: /2\.5D/ }).click()

  const dark25dMapBg = parseRgbString(await run.locator('.dx-run-map').evaluate(el => getComputedStyle(el).backgroundColor))
  expectRgbNear(dark25dMapBg, [14, 23, 22], 2)
  await expect(run.locator('.dx-run-map')).not.toHaveClass(/is-light-framed-dark/)

  await run.getByTestId('preview-more-menu').click()
  await page.getByRole('menuitem', { name: '切换亮色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(run.locator('.dx-run-map')).toHaveClass(/is-light-framed-dark/)
  const lightFramedOuterBg = parseRgbString(await run.locator('.dx-run-map').evaluate(el => getComputedStyle(el).backgroundColor))
  const lightFramedStageBg = parseRgbString(await run.locator('.dx-run-stage').evaluate(el => getComputedStyle(el).backgroundColor))
  expectRgbNear(lightFramedOuterBg, [243, 239, 230], 2)
  expectRgbNear(lightFramedStageBg, [14, 23, 22], 2)
})
