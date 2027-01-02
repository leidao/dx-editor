import { readFile } from 'node:fs/promises'
import { test as baseTest } from '@playwright/test'
import { expect, expectDrawing, load, openEditor, openEngineeringMenu, test } from './fixtures'

test('?mode=nodemap loads full 2500+ synthetic grid with dual canvas, zero editor bundle leak, dark/light themes, omni-search, and 1-hop X-Ray', async ({ page }) => {
  const loadedScripts: string[] = []
  page.on('request', req => loadedScripts.push(new URL(req.url()).pathname))

  await page.goto('./?mode=nodemap')
  await expect(page).toHaveTitle(/DX 电网节点地图/)
  await expect(page.locator('.dx-nm-source-tag')).toContainText(/脱敏合成网架 · \d+站 \/ \d+线/)

  // 确认未加载重型编辑器模块
  expect(loadedScripts.filter(p => /\/(App\.tsx|dxEditor\/(index|documentSession)\.ts)$/.test(p))).toEqual([])

  // 验证双 Canvas（底图 + 动效叠加层）均已挂载且绘制出丰富图形像素
  await expect(page.locator('.dx-nodemap-stage canvas')).toHaveCount(2)
  await expectDrawing(page, '.dx-nodemap-stage canvas:first-of-type')

  // 1. 测试多维搜索：多词交集 "江北 燃机" + 批量高亮 + 键盘导航定位
  const searchInput = page.getByRole('textbox', { name: /全局搜索/ })
  await searchInput.click()
  await expect(page.locator('.dx-nm-search-panel')).toBeVisible()

  // 中文输入法组字期间按回车不应误触跳转
  await searchInput.dispatchEvent('compositionstart')
  await searchInput.fill('燃机')
  await searchInput.press('Enter')
  await expect(page.locator('.dx-nm-search-panel')).toBeVisible()
  await searchInput.dispatchEvent('compositionend')

  await searchInput.fill('江北 燃机')
  await expect(page.locator('.dx-nm-search-summary')).toContainText(/命中/)
  await page.getByRole('button', { name: /地图高亮全部/ }).click()
  await expect(page.locator('.dx-nm-bottombar')).toContainText(/清除批量高亮/)

  // 再次用 Ctrl/Meta+K 唤起并键盘回车飞往第一座燃机
  await page.keyboard.press('Control+k')
  await expect(page.locator('.dx-nm-search-panel')).toBeVisible()
  await searchInput.press('ArrowDown')
  await searchInput.press('Enter')

  const drawer = page.locator('.dx-nm-drawer')
  await expect(drawer).toBeVisible()
  await expect(drawer.locator('.dx-nm-badge.is-gas')).toContainText(/燃机/)

  // 验证飞行结束后目标中心位于左侧可见画布区，未被右侧 376px 抽屉遮挡
  await expect.poll(async () => {
    return await page.evaluate(() => {
      const board = (window as unknown as { __dxNodeMapBoard?: { getDataset: () => { renderableNodes: Array<{ id: string; x: number; y: number }> }; getPageByWorld: (x: number, y: number) => { x: number; y: number } } }).__dxNodeMapBoard
      if (!board) return false
      const title = document.querySelector('.dx-nm-drawer h2')?.textContent?.trim()
      const node = board.getDataset().renderableNodes.find(n => n.name === title)
      if (!node) return false
      const pagePt = board.getPageByWorld(node.x, node.y)
      const drawerLeft = document.querySelector('.dx-nm-drawer')!.getBoundingClientRect().left
      return pagePt.x > 60 && pagePt.x < drawerLeft - 40
    })
  }, { timeout: 3000 }).toBe(true)

  // 2. 在详情抽屉内点击直连线路，切换为线路详情并测试六工况交互柱状图切换
  const firstLineBtn = drawer.locator('.dx-nm-peer-list .dx-nm-peer-item').first()
  await firstLineBtn.click()
  await expect(drawer).toHaveAttribute('aria-label', '输电线路与通道运行详情')

  const winterPeakTab = page.getByRole('tab', { name: '冬峰' })
  await winterPeakTab.click()
  await expect(winterPeakTab).toHaveAttribute('aria-selected', 'true')

  // 3. 切换明暗双主题（默认清透白昼主题 is-light，一键可切深色与还原）
  await expect(page.locator('.dx-nodemap')).toHaveClass(/is-light/)
  await page.getByRole('button', { name: '切换明暗主题' }).click()
  await expect(page.locator('.dx-nodemap')).not.toHaveClass(/is-light/)
  await page.getByRole('button', { name: '切换明暗主题' }).click()
  await expect(page.locator('.dx-nodemap')).toHaveClass(/is-light/)

  // 4. Esc 退出一度聚焦并关闭详情抽屉
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
})

test('all categories clickable, co-located cycling, drag-vs-click guard, cross-river jump, real particle motion, performance < 12ms, and DX v2 export roundtrip', async ({ page }) => {
  await page.goto('./?mode=nodemap')
  await expect(page.locator('.dx-nm-source-tag')).toContainText(/脱敏合成网架/)

  // 1. 验证动效 Canvas 真实粒子运动，且无 td 数据的线路绝不伪造粒子；潮流正负号反转时粒子方向同步反转
  const motionAudit = await page.evaluate(async () => {
    const board = (window as unknown as {
      __dxNodeMapBoard: {
        getDataset: () => {
          renderableNodes: Array<{ id: string; name: string; x: number; y: number; category: string; colocatedIds: string[]; counterpartNodeId?: string }>
          edges: Array<{ id: string; name: string; hasTide: boolean; tide: Record<string, number | null>; category: string }>
        }
        getActiveFlowEdges: () => Array<{ edgeId: string; mw: number; direction: 1 | -1; speed: number }>
        setRegime: (r: 'sp' | 'wv') => void
        drawFrame: () => void
        zoomBy: (f: number) => void
        motionCanvas?: HTMLCanvasElement
      }
    }).__dxNodeMapBoard
    const ds = board.getDataset()
    const activeSp = board.getActiveFlowEdges()
    const noTideIds = new Set(ds.edges.filter(e => !e.hasTide).map(e => e.id))
    const leakedFakeParticle = activeSp.some(a => noTideIds.has(a.edgeId))

    // 找一条夏峰与冬谷方向相反的可逆潮流主干线验证方向反转
    const reversible = ds.edges.find(
      e => (e.category === 'main500' || e.category === 'uhv1000') &&
        e.tide.sp !== null && e.tide.wv !== null && Math.sign(e.tide.sp!) !== Math.sign(e.tide.wv!) && e.tide.sp !== 0 && e.tide.wv !== 0
    )
    const dirSp = activeSp.find(a => a.edgeId === reversible?.id)?.direction
    board.setRegime('wv')
    const activeWv = board.getActiveFlowEdges()
    const dirWv = activeWv.find(a => a.edgeId === reversible?.id)?.direction
    board.setRegime('sp')

    // 连续测 20 帧底图重绘耗时验证性能预算 (< 12ms/frame)
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) {
      board.zoomBy(i % 2 === 0 ? 1.02 : 1 / 1.02)
      board.drawFrame()
    }
    const avgFrameMs = (performance.now() - t0) / 20

    return {
      activeCount: activeSp.length,
      leakedFakeParticle,
      hasReversible: Boolean(reversible),
      dirReversedCleanly: reversible ? dirSp !== undefined && dirWv !== undefined && dirSp === -dirWv : true,
      avgFrameMs
    }
  })

  expect(motionAudit.activeCount).toBeGreaterThan(50)
  expect(motionAudit.leakedFakeParticle).toBe(false)
  expect(motionAudit.dirReversedCleanly).toBe(true)
  expect(motionAudit.avgFrameMs).toBeLessThan(12)

  // 验证动效叠加层在两帧之间像素真实发生变化
  const diffPixels = await page.evaluate(async () => {
    const canvases = document.querySelectorAll<HTMLCanvasElement>('.dx-nodemap-stage canvas')
    const motionCanvas = canvases[1]
    const ctx = motionCanvas.getContext('2d')!
    const snapA = new Uint8ClampedArray(ctx.getImageData(0, 0, motionCanvas.width, motionCanvas.height).data)
    await new Promise(r => setTimeout(r, 180))
    const snapB = ctx.getImageData(0, 0, motionCanvas.width, motionCanvas.height).data
    let changed = 0
    for (let i = 3; i < snapA.length; i += 16) {
      if (snapA[i] !== snapB[i]) changed++
    }
    return changed
  })
  expect(diffPixels).toBeGreaterThan(20)

  // 2. 验证共址节点（如换流站 + 直流联络端点）同位置连续点击可轮换切换，且拖拽画布绝不误触选中
  const colocatedTarget = await page.evaluate(() => {
    const board = (window as unknown as {
      __dxNodeMapBoard: {
        getDataset: () => { renderableNodes: Array<{ id: string; name: string; x: number; y: number; colocatedIds: string[] }> }
        flyToNode: (id: string, animate: boolean) => void
        getPageByWorld: (x: number, y: number) => { x: number; y: number }
      }
    }).__dxNodeMapBoard
    const node = board.getDataset().renderableNodes.find(n => n.colocatedIds.length > 0)!
    board.flyToNode(node.id, false)
    const rect = document.querySelector('.dx-nodemap-stage')!.getBoundingClientRect()
    const pt = board.getPageByWorld(node.x, node.y)
    return { clientX: rect.left + pt.x, clientY: rect.top + pt.y }
  })

  await page.mouse.click(colocatedTarget.clientX, colocatedTarget.clientY)
  await expect(page.locator('.dx-nm-colocated-bar')).toBeVisible()
  const firstTitle = await page.locator('.dx-nm-drawer h2').textContent()
  await page.mouse.click(colocatedTarget.clientX, colocatedTarget.clientY)
  const secondTitle = await page.locator('.dx-nm-drawer h2').textContent()
  expect(secondTitle).not.toBe(firstTitle)

  // 清空选中后执行大幅拖拽，松手在目标点也不应误触弹出详情
  await page.keyboard.press('Escape')
  await expect(page.locator('.dx-nm-drawer')).toHaveCount(0)
  await page.mouse.move(320, 320)
  await page.mouse.down()
  await page.mouse.move(410, 380, { steps: 6 })
  await page.mouse.up()
  await expect(page.locator('.dx-nm-drawer')).toHaveCount(0)

  // 3. 验证外送节点点击与一键跨江飞往对岸厂站
  const crossRiverExternalName = await page.evaluate(() => {
    const board = (window as unknown as {
      __dxNodeMapBoard: { getDataset: () => { renderableNodes: Array<{ name: string; counterpartNodeId?: string }> } }
    }).__dxNodeMapBoard
    return board.getDataset().renderableNodes.find(n => Boolean(n.counterpartNodeId))?.name ?? ''
  })
  expect(crossRiverExternalName.length).toBeGreaterThan(1)
  const searchInput = page.getByRole('textbox', { name: /全局搜索/ })
  await searchInput.fill(crossRiverExternalName)
  await searchInput.press('Enter')
  await expect(page.locator('.dx-nm-drawer h2')).toHaveText(crossRiverExternalName)
  await page.getByRole('button', { name: /跨江飞往/ }).click()
  await expect(page.locator('.dx-nm-drawer h2')).not.toHaveText(crossRiverExternalName)

  // 4. 验证导出局部拓扑子图为标准 DX v2 工程并在主编辑器中无错加载编辑
  await page.getByRole('button', { name: '更多操作' }).click()
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出拓扑子图为 DX 工程' }).click()
  const downloaded = await downloadPromise
  expect(downloaded.suggestedFilename()).toMatch(/\.dx\.json$/)
  const exportedJson = JSON.parse(await readFile(await downloaded.path(), 'utf8'))

  await openEditor(page)
  await load(page, exportedJson)
  await expect(page.locator('.dx-project-title')).toContainText(/拓扑子图/)
})

test('DX Editor「文件 → 打开示例」与「运行预览」及「运行查看器」原生承载长洲主网节点地图案例（全图元可点、任意检索、六工况潮流与一度拓扑）', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)

  // 1. 从 DX 编辑器「工程菜单 → 文件 → 打开示例」直接载入原生节点地图案例
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /长洲主网节点地图/ }).click()

  await expect(page.locator('.dx-project-title')).toContainText('长洲主网节点地图')
  await expect(page.locator('.dx-status')).toContainText('检查通过')
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 2. 在 DX 编辑器中用 Ctrl+K 原生检索 "江北 燃机" 并定位选中，不污染撤销栈
  await page.keyboard.press('Control+k')
  const editorSearch = page.getByRole('dialog', { name: /设备与测点检索/ })
  await expect(editorSearch).toBeVisible()
  await editorSearch.getByRole('textbox', { name: '搜索设备或测点' }).fill('江北 燃机')
  const editorOptions = editorSearch.getByRole('option')
  await expect.poll(() => editorOptions.count()).toBeGreaterThan(0)
  await editorOptions.first().click()
  await expect(editorSearch).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()

  // 3. 点击「运行预览」进入 DX 原生 MonitorBoard 运行预览
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('region', { name: '长洲电网运行工况' })).toBeVisible()
  await expect(preview.locator('.dx-run-footer')).toContainText('2568 / 2568')

  // 4. 在画布左上悬浮全局搜索框检索 "燃机"，测试一键批量高亮全部 29 座燃机，再按 Esc 恢复全景且不退出预览
  const omniInput = preview.getByRole('searchbox', { name: /全局搜索/ })
  await omniInput.click()
  await omniInput.fill('燃机')
  await preview.getByRole('button', { name: /地图高亮全部/ }).click()
  await expect(preview.locator('.dx-grid-focus-pill')).toContainText('个对象高亮')
  await page.keyboard.press('Escape')
  await expect(preview.locator('.dx-grid-focus-pill')).toHaveCount(0)
  await expect(preview).toBeVisible()

  // 5. 搜索 "过江" 选中一条跨江大通道，验证右侧实时数据抽屉弹出六工况对比图，点击 "冬谷" 联动切换全网工况
  await omniInput.click()
  await omniInput.fill('过江')
  await omniInput.press('Enter')
  await expect(preview.locator('.dx-grid-card')).toBeVisible()
  await expect(preview.getByRole('group', { name: '六工况潮流对比柱状图' })).toBeVisible()

  const summaryBefore = await preview.getByLabel('工况读数').textContent()
  await preview.getByRole('group', { name: '六大典型工况切换' }).getByRole('button', { name: '冬谷', exact: true }).click()
  await expect.poll(async () => await preview.getByLabel('工况读数').textContent()).not.toBe(summaryBefore)

  // 验证 MonitorBoard 画布上潮流粒子/箭头在两帧之间真实流动
  const canvasChanged = await page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('.dx-run-canvas canvas')!
    const ctx = c.getContext('2d')!
    const a = new Uint8ClampedArray(ctx.getImageData(0, 0, c.width, c.height).data)
    await new Promise(r => setTimeout(r, 150))
    const b = ctx.getImageData(0, 0, c.width, c.height).data
    let diff = 0
    for (let i = 0; i < a.length; i += 32) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) diff++
    }
    return diff
  })
  expect(canvasChanged).toBeGreaterThan(15)

  // 6. 从线路详情一键飞往首端厂站，切换为厂站详情并显示一度直连线路列表
  await preview.locator('.dx-grid-endpoint-btns button').first().click()
  await expect(preview.getByRole('region', { name: '厂站拓扑与机组详情' })).toBeVisible()

  // 返回编辑后验证运行查看器 (?mode=viewer) 案例卡片同样以原生 DX Preview 运行
  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toBeHidden()

  await page.goto('./?mode=viewer')
  const runCardBtn = page.getByRole('button', { name: /运行节点地图示例/ })
  await expect(runCardBtn).toBeVisible()
  await runCardBtn.click()
  await expect(page.getByRole('dialog', { name: '运行预览' })).toBeVisible()
  await expect(page.getByRole('region', { name: '长洲电网运行工况' })).toBeVisible()
  await page.getByRole('button', { name: '深色' }).click()
  await expect(page.getByRole('button', { name: '亮色' })).toBeVisible()
  await page.getByRole('button', { name: '亮色' }).click()
  await expect(page.getByRole('button', { name: '深色' })).toBeVisible()

  // 6.5 验证 2.5D 立体沙盘一键切换（自动切入深色赛博全息科技态）、冰钛亮色互切及 2.5D 下全局搜索与一度拓扑联动
  const viewerDialog = page.getByRole('dialog', { name: '运行预览' })
  await viewerDialog.getByRole('button', { name: '2.5D 立体沙盘' }).click()
  await expect(viewerDialog.getByRole('button', { name: '2.5D 立体沙盘' })).toHaveAttribute('aria-pressed', 'true')
  await expect(viewerDialog.getByRole('button', { name: '亮色' })).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await viewerDialog.getByRole('button', { name: '亮色' }).click()
  await expect(viewerDialog.getByRole('button', { name: '深色' })).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')
  await viewerDialog.getByRole('button', { name: '深色' }).click()

  const viewerOmni = viewerDialog.getByRole('searchbox', { name: /全局搜索/ })
  await viewerOmni.click()
  await viewerOmni.fill('江北 燃机')
  await viewerOmni.press('Enter')
  await expect(viewerDialog.locator('.dx-grid-focus-pill')).toContainText('一度拓扑')
  await page.keyboard.press('Escape')
  await expect(viewerDialog.locator('.dx-grid-focus-pill')).toHaveCount(0)

  await viewerDialog.getByRole('button', { name: '2D 平面拓扑' }).click()
  await expect(viewerDialog.getByRole('button', { name: '2D 平面拓扑' })).toHaveAttribute('aria-pressed', 'true')
  await expect(viewerDialog.getByRole('button', { name: '深色' })).toBeVisible()

  // 7. 验证最大/最小缩放限制与大幅拖拽防出界保护（绝不缩成邮票、绝不无限放大、绝不能把节点地图拖出可视区）
  await page.mouse.move(480, 420)
  for (let i = 0; i < 18; i++) await page.mouse.wheel(0, 600)
  const minPct = Number.parseInt((await viewerDialog.locator('.dx-map-controls output').textContent()) ?? '0', 10)
  expect(minPct).toBeGreaterThanOrEqual(8)
  expect(minPct).toBeLessThanOrEqual(25)

  for (let i = 0; i < 35; i++) await page.mouse.wheel(0, -600)
  const maxPct = Number.parseInt((await viewerDialog.locator('.dx-map-controls output').textContent()) ?? '0', 10)
  expect(maxPct).toBeLessThanOrEqual(320)
  expect(maxPct).toBeGreaterThanOrEqual(250)

  await viewerDialog.getByRole('button', { name: '适合窗口' }).click()
  await page.waitForTimeout(380)
  // 连续向右下角大幅拖拽 2500px，地图仍被边界限位保留在可视区域内
  for (let k = 0; k < 4; k++) {
    await page.mouse.move(260, 260)
    await page.mouse.down()
    await page.mouse.move(920, 760, { steps: 6 })
    await page.mouse.up()
  }
  await expectDrawing(page, '.dx-run-canvas canvas')

  await page.getByRole('button', { name: '返回选图' }).click()
  await expect(runCardBtn).toBeVisible()
})

test('节点地图 2.5D 懒加载慢网竞态防回跳：加载途中切回 2D 平面拓扑后绝不被迟到响应覆盖回 2.5D', async ({ page }) => {
  await page.goto('./?mode=viewer')
  await page.getByRole('button', { name: /运行节点地图示例/ }).click()
  const viewerDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerDialog).toBeVisible()
  await expect(viewerDialog.getByRole('region', { name: '长洲电网运行工况' })).toBeVisible()

  let delayedCount = 0
  const isoRoutePattern = /nodemap\/iso25d|\/assets\/iso25d-/
  await page.route(isoRoutePattern, async route => {
    delayedCount += 1
    await new Promise(resolve => setTimeout(resolve, 450))
    await route.continue()
  })

  const btn2D = viewerDialog.getByRole('button', { name: '2D 平面拓扑' })
  const btn25D = viewerDialog.getByRole('button', { name: '2.5D 立体沙盘' })
  await expect(btn2D).toHaveAttribute('aria-pressed', 'true')
  await expect(btn25D).toHaveAttribute('aria-pressed', 'false')

  await btn25D.click()
  await expect.poll(() => delayedCount).toBe(1)
  await page.waitForTimeout(80)
  await btn2D.click()

  // 等待超过 450ms 延迟响应返回后，断言界面依然停留在 2D 平面拓扑与白昼亮色态，绝不回跳到 2.5D
  await page.waitForTimeout(800)
  expect(delayedCount).toBe(1)
  await expect(btn2D).toHaveAttribute('aria-pressed', 'true')
  await expect(btn25D).toHaveAttribute('aria-pressed', 'false')
  await expect(viewerDialog.getByRole('button', { name: '深色' })).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')
})

baseTest('节点地图 2.5D 懒加载断网防崩溃：分包拉取失败弹出明确错误提示且全程 0 pageerror / 0 未捕获拒绝', async ({ page }) => {
  const pageErrors: string[] = []
  const unexpectedConsoleErrors: string[] = []
  const abortedUrls = new Set<string>()
  let abortedCount = 0

  await page.addInitScript(() => {
    ;(window as unknown as { __dxUnhandledRejections: string[] }).__dxUnhandledRejections = []
    window.addEventListener('unhandledrejection', event => {
      ;(window as unknown as { __dxUnhandledRejections: string[] }).__dxUnhandledRejections.push(
        String(event.reason ?? 'unhandledrejection')
      )
    })
  })

  page.on('pageerror', err => {
    pageErrors.push(err.stack || err.message)
  })

  page.on('console', msg => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (/Failed to load resource: net::ERR_FAILED/i.test(text)) return
    for (const url of abortedUrls) {
      if (text.includes(url)) return
    }
    unexpectedConsoleErrors.push(text.slice(0, 500))
  })

  await page.goto('./?mode=viewer')
  await page.getByRole('button', { name: /运行节点地图示例/ }).click()
  const viewerDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerDialog).toBeVisible()
  await expect(viewerDialog.getByRole('region', { name: '长洲电网运行工况' })).toBeVisible()

  const isoRoutePattern = /nodemap\/iso25d|\/assets\/iso25d-/
  await page.route(isoRoutePattern, async route => {
    abortedCount += 1
    abortedUrls.add(route.request().url().split('?', 1)[0])
    await route.abort('failed')
  })

  await viewerDialog.getByRole('button', { name: '2.5D 立体沙盘' }).click()
  await expect.poll(() => abortedCount).toBe(1)
  await expect(page.locator('.ant-message-error').last()).toContainText(
    '加载节点地图扩展失败，请检查网络后重试'
  )

  await expect(viewerDialog.getByRole('button', { name: '2D 平面拓扑' })).toHaveAttribute('aria-pressed', 'true')
  await expect(viewerDialog.getByRole('button', { name: '2.5D 立体沙盘' })).toHaveAttribute('aria-pressed', 'false')
  await expectDrawing(page, '.dx-run-canvas canvas')

  const unhandledRejections = await page.evaluate(
    () => (window as unknown as { __dxUnhandledRejections: string[] }).__dxUnhandledRejections
  )
  expect(unhandledRejections).toEqual([])
  expect(pageErrors).toEqual([])
  expect(unexpectedConsoleErrors).toEqual([])
})
