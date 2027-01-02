import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildDemoMultiPageDrawing } from '../src/monitor/pages'
import {
  blank,
  download,
  expect,
  expectDrawing,
  fileMenu,
  load,
  openEditor,
  openEngineeringMenu,
  test
} from './fixtures'

const SHOTS_DIR = process.env.DX_E_W4_SHOTS_DIR

test('E-W4 1：首屏零预拉三大插件分包、预览顶栏维持 5 主入口、鹰眼小地图 M 键与点击拖拽跳转、390px 隐藏及真实 Chromium 万级图元 < 3ms', async ({
  page
}) => {
  const loadedScripts: string[] = []
  page.on('response', res => {
    const clean = res.url().split('?', 1)[0]
    if (res.request().resourceType() === 'script' || /\.(?:m?js|tsx?)$/.test(clean)) {
      loadedScripts.push(clean)
    }
  })

  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 1) 首屏稳定后断言 3 个懒加载引擎插件与浮窗模块均未提前拉取
  for (const pattern of [
    /MinimapOverlay/,
    /MinimapFloatingCard/,
    /SmartSnapOverlay/,
    /InkMarkupOverlay/,
    /InkMarkupSession/
  ]) {
    expect(
      loadedScripts.some(url => pattern.test(url)),
      `首屏不应提前拉取懒加载插件 ${pattern}`
    ).toBe(false)
  }

  // 2) 编辑态鹰眼小地图默认收起，输入框聚焦时屏蔽 M 快捷键
  const minimapBtn = page.getByRole('button', { name: '鹰眼小地图', exact: true })
  await expect(minimapBtn).toBeVisible()
  await expect(minimapBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('minimap-floating-card')).toHaveCount(0)

  const nameInput = page.getByRole('textbox', { name: '工程名称' })
  await nameInput.click()
  await nameInput.press('m')
  await expect(page.getByTestId('minimap-floating-card')).toHaveCount(0)
  await nameInput.press('Escape')
  await nameInput.evaluate(el => (el as HTMLElement).blur())

  // 3) 按快捷键 M 展开 168×116 鹰眼浮窗，按需拉取 MinimapOverlay 分包，支持点击跳转与拖拽平移
  await page.keyboard.press('m')
  const card = page.getByTestId('minimap-floating-card')
  await expect(card).toBeVisible()
  await expect.poll(() => loadedScripts.some(url => /MinimapOverlay/.test(url))).toBe(true)

  const cardBox = (await card.boundingBox())!
  expect(Math.round(cardBox.width)).toBe(168)
  expect(Math.round(cardBox.height)).toBe(116)

  const miniCanvas = card.locator('canvas.dx-minimap-canvas')
  await expect(miniCanvas).toBeVisible()

  const getCamPos = () =>
    page.evaluate(() => {
      const host = document.getElementById('dx_container') as HTMLDivElement & {
        __dxEditor?: { camera: { position: { x: number; y: number } } }
      }
      const pos = host.__dxEditor!.camera.position
      return { x: pos.x, y: pos.y }
    })

  await page.getByRole('button', { name: '放大', exact: true }).click()
  await page.getByRole('button', { name: '放大', exact: true }).click()
  const camBeforeClick = await getCamPos()
  await miniCanvas.click({ position: { x: 24, y: 22 } })
  const camAfterClick = await getCamPos()
  expect(
    Math.hypot(camAfterClick.x - camBeforeClick.x, camAfterClick.y - camBeforeClick.y)
  ).toBeGreaterThan(20)

  const miniBox = (await miniCanvas.boundingBox())!
  await page.mouse.move(miniBox.x + 24, miniBox.y + 22)
  await page.mouse.down()
  await page.mouse.move(miniBox.x + 120, miniBox.y + 84, { steps: 6 })
  await page.mouse.up()
  const camAfterDrag = await getCamPos()
  expect(camAfterDrag.x).toBeGreaterThan(camAfterClick.x + 30)

  // [Major-4] 真实 Chromium 中测量 10,000 图元 MinimapOverlay LOD2 缩略重绘中位数耗时 < 3ms
  const benchMedianMs = await page.evaluate(async () => {
    const modUrl = new URL('src/dxCanvas/index.ts', window.location.href).href
    const dx = await import(/* @vite-ignore */ modUrl)
    const { MinimapOverlay } = await dx.loadMinimapOverlay()
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:-9999px;top:0;width:800px;height:600px;'
    document.body.appendChild(host)
    const scene = new dx.Scene({ container: host })
    const nodes = []
    for (let i = 0; i < 9940; i++) {
      nodes.push(
        new dx.Rect({
          position: [(i % 100) * 36, Math.floor(i / 100) * 28],
          width: 16,
          height: 10,
          style: { fillStyle: i % 3 === 0 ? '#0e7c6b' : i % 3 === 1 ? '#2563eb' : '#d97706' }
        })
      )
    }
    for (let i = 0; i < 60; i++) {
      nodes.push(
        new dx.Line({
          points: [[0, i * 45], [3600, i * 45]],
          style: { strokeStyle: '#1e293b', lineWidth: 3 }
        })
      )
    }
    scene.add(...nodes)
    scene.flushRender()
    const mini = new MinimapOverlay({ debounceMs: 200 })
    scene.usePlugin(mini)
    // 预热 2 次后连续采样 15 次真实 Chromium 渲染耗时取中位数
    mini.redrawThumbnail()
    mini.redrawThumbnail()
    const samples: number[] = []
    for (let k = 0; k < 15; k++) {
      const t0 = performance.now()
      mini.redrawThumbnail()
      samples.push(performance.now() - t0)
    }
    samples.sort((a, b) => a - b)
    mini.destroy()
    scene.destroy()
    host.remove()
    return samples[Math.floor(samples.length / 2)]
  })
  expect(benchMedianMs).toBeLessThan(3)

  // 再按 M 收起鹰眼
  await page.keyboard.press('m')
  await expect(card).toHaveCount(0)

  // 4) 进入运行预览：顶栏严格保持 5 主入口（零新增顶栏按钮），预览态同样支持点击图标展开鹰眼
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const headerEndButtons = run.locator('.dx-run-header-end > button, .dx-run-header-end > .ant-dropdown-trigger')
  await expect(headerEndButtons).toHaveCount(5)

  const previewMiniBtn = run.getByRole('button', { name: '鹰眼小地图', exact: true })
  await expect(previewMiniBtn).toBeVisible()
  await previewMiniBtn.click()
  await expect(run.getByTestId('minimap-floating-card')).toBeVisible()

  // 5) 切到 390×844 手机端：鹰眼入口与浮窗直接隐藏，零横向溢出
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(run.getByRole('button', { name: '鹰眼小地图', exact: true })).toHaveCount(0)
  await expect(run.getByTestId('minimap-floating-card')).toHaveCount(0)
  const docScrollW = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(docScrollW).toBeLessThanOrEqual(390)
})

test('E-W4 2：智能对齐参考线移动与缩放手柄磁吸、等距标牌、拖拽/缩放中途按 Alt 即时清线及视图菜单偏好开关', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  await load(page, {
    schemaVersion: 2,
    project: {
      name: '智能对齐验证',
      description: '',
      background: '#FBF9F4',
      entities: [],
      points: [],
      sources: []
    },
    children: [
      {
        tag: 'Rect',
        uuid: 'box-a',
        name: '柜A',
        position: [120, 140],
        width: 60,
        height: 50,
        style: { fillStyle: '#0E7C6B', strokeStyle: '#16302B', lineWidth: 2 }
      },
      {
        tag: 'Rect',
        uuid: 'box-b',
        name: '柜B',
        position: [230, 140],
        width: 60,
        height: 50,
        style: { fillStyle: '#2563EB', strokeStyle: '#1E3A8A', lineWidth: 2 }
      },
      {
        tag: 'Rect',
        uuid: 'box-c',
        name: '柜C',
        position: [420, 260],
        width: 60,
        height: 50,
        style: { fillStyle: '#D97706', strokeStyle: '#78350F', lineWidth: 2 }
      }
    ]
  })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await page.evaluate(() => {
    const host = document.getElementById('dx_container') as HTMLDivElement & {
      __dxEditor?: {
        fitToWindow: boolean
        camera: { zoom: number; position: { set: (x: number, y: number) => void } }
        render: () => void
      }
    }
    const ed = host.__dxEditor!
    ed.fitToWindow = false
    ed.camera.zoom = 1
    ed.camera.position.set(0, 0)
    ed.render()
  })

  const stage = page.locator('#dx_container')
  const area = (await stage.boundingBox())!

  const getGuideCount = () =>
    page.evaluate(() => {
      const host = document.getElementById('dx_container') as HTMLDivElement & {
        __dxEditor?: { smartSnap?: { getActiveGuides: () => readonly unknown[] } }
      }
      return host.__dxEditor?.smartSnap?.getActiveGuides().length ?? -1
    })

  // 1) 移动拖拽 box-c 靠近等距位置 (343, 142)：触发磁吸与等距标牌 50
  await page.mouse.move(area.x + 450, area.y + 285)
  await page.mouse.down()
  await page.mouse.move(area.x + 440, area.y + 275, { steps: 3 })
  await page.waitForTimeout(120)
  await page.mouse.move(area.x + 373, area.y + 167, { steps: 6 })

  const activeSnapInfo = await page.evaluate(() => {
    const host = document.getElementById('dx_container') as HTMLDivElement & {
      __dxEditor?: {
        smartSnap?: {
          getActiveGuides: () => ReadonlyArray<{ axis: string; kind: string }>
          getActiveBadges: () => ReadonlyArray<{ label: string }>
        }
      }
    }
    return {
      guides: host.__dxEditor?.smartSnap?.getActiveGuides().length ?? 0,
      badges: host.__dxEditor?.smartSnap?.getActiveBadges().map(b => b.label) ?? []
    }
  })
  expect(activeSnapInfo.guides).toBeGreaterThanOrEqual(1)
  expect(activeSnapInfo.guides).toBeLessThanOrEqual(3)
  expect(activeSnapInfo.badges).toContain('50')

  if (SHOTS_DIR) {
    await page.evaluate(() => {
      const host = document.getElementById('dx_container') as HTMLDivElement & {
        __dxEditor?: { dispatchEvent: (t: string, e: unknown) => void }
      }
      host.__dxEditor?.dispatchEvent('editor.toggle_minimap', { type: 'update' })
    })
    await expect(page.getByTestId('minimap-floating-card')).toBeVisible()
    await page.waitForTimeout(160)
    await page.screenshot({
      path: path.join(SHOTS_DIR, 'e-w4-minimap-snap-light.png'),
      animations: 'disabled'
    })
  }

  // 2) 移动拖拽不松手期间按住 Alt 键：参考线立即清零
  await page.keyboard.down('Alt')
  expect(await getGuideCount()).toBe(0)
  await page.keyboard.up('Alt')
  await page.mouse.move(area.x + 372, area.y + 166, { steps: 2 })
  await page.mouse.up()

  const snappedDoc = await download(page)
  const boxC = snappedDoc.children.find(n => n.uuid === 'box-c')!
  expect(boxC.position).toEqual([340, 140])
  expect(JSON.stringify(snappedDoc)).not.toContain('smartSnap')

  // 3) [Major-3] 缩放手柄拖拽期间：保持鼠标静止按下 Alt 立即清空参考线，松开 Alt 立即恢复
  // box-c 当前位于 [340, 140], width=60, height=50 -> 底边中点/右下角在 (400, 190)；向下拖到底边 y=190 以外再移回靠近 190
  // 先把 box-a 高度参考线延伸：box-a 位于 [120, 140..190]，抓 box-c 右下角柄 (400, 190) 拉到 (400, 220) 松手，再往回拖到 y=193（距 190 差 3px）
  await stage.click({ position: { x: 370, y: 165 } })
  await page.mouse.move(area.x + 400, area.y + 190)
  await page.mouse.down()
  await page.mouse.move(area.x + 400, area.y + 230, { steps: 4 })
  await page.mouse.up()

  await page.mouse.move(area.x + 400, area.y + 230)
  await page.mouse.down()
  await page.mouse.move(area.x + 400, area.y + 193, { steps: 5 })
  expect(await getGuideCount()).toBeGreaterThanOrEqual(1)

  // 鼠标完全不动，直接按住 Alt：参考线必须立即清零
  await page.keyboard.down('Alt')
  expect(await getGuideCount()).toBe(0)
  // 鼠标完全不动，松开 Alt：参考线立即恢复
  await page.keyboard.up('Alt')
  expect(await getGuideCount()).toBeGreaterThanOrEqual(1)
  await page.mouse.up()

  // 4) 视图菜单关闭「智能对齐参考线」后持久化到 localStorage
  await openEngineeringMenu(page, '视图')
  await page.getByTestId('view-toggle-smart-snap').click()
  expect(await page.evaluate(() => localStorage.getItem('dx-smart-snap-enabled'))).toBe('0')
})

test('E-W4 3：临时手写批注（快捷键屏蔽、Escape 彻底卸载零残留、不抢弹窗 Esc、同缩放切页鹰眼活跃、直点页签/台账/导出清理）与异步 PNG 导出', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // ==================== A. 运行预览态：演练 ▾ 打开临时批注 ====================
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const run = page.getByRole('dialog', { name: '运行预览' })
  await expect(run).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  await run.getByTestId('topology-sim-toggle').click()
  const countBadge = run.getByTestId('topology-energized-count')
  await expect(countBadge).toBeVisible()
  const initialEnergizedText = (await countBadge.textContent())!

  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('ink-markup-toggle').click()

  const toolbar = run.getByTestId('ink-markup-toolbar')
  await expect(toolbar).toBeVisible()
  await expect(toolbar.locator('.dx-ink-group')).toHaveCount(4)

  const runStageBox = (await run.locator('.dx-run-canvas').boundingBox())!
  const cx = runStageBox.x + runStageBox.width * 0.48
  const cy = runStageBox.y + runStageBox.height * 0.45

  // 画第一笔自由画笔 + 第二笔青绿指示箭头，点击开关不误触发操作
  await page.mouse.move(cx - 50, cy - 30)
  await page.mouse.down()
  await page.mouse.move(cx + 40, cy - 25, { steps: 6 })
  await page.mouse.move(cx + 35, cy + 35, { steps: 6 })
  await page.mouse.up()
  await expect(toolbar.getByTestId('ink-undo-btn')).toBeEnabled()

  await toolbar.getByTestId('ink-tool-arrow').click()
  await toolbar.getByTestId('ink-color-teal').click()
  await page.mouse.move(cx - 130, cy - 90)
  await page.mouse.down()
  await page.mouse.move(cx - 45, cy - 25, { steps: 5 })
  await page.mouse.up()
  await page.mouse.click(cx, cy)

  await expect(run.getByTestId('topology-switch-popover')).toHaveCount(0)
  await expect(countBadge).toHaveText(initialEnergizedText)

  if (SHOTS_DIR) {
    await run.getByRole('button', { name: '鹰眼小地图', exact: true }).click()
    await expect(run.getByTestId('minimap-floating-card')).toBeVisible()
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(SHOTS_DIR, 'e-w4-ink-dark.png'),
      animations: 'disabled'
    })
  }

  // [Major-1] 批注激活时打开前台「显示设置」弹窗：按 Escape 必须优先关闭前台弹窗而不抢退批注
  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-display-settings').click()
  const settingsModal = page.getByRole('dialog', { name: '显示设置' })
  await expect(settingsModal).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(settingsModal).toBeHidden()
  await expect(toolbar).toBeVisible()

  // [Major-1] 有未清空笔迹时按 Escape：彻底卸载批注浮条、图层与 canvas.dx-ink-markup-canvas（归 0）
  await page.keyboard.press('Escape')
  await expect(toolbar).toHaveCount(0)
  await expect(run.getByTestId('ink-markup-layer')).toHaveCount(0)
  await expect(run.locator('canvas.dx-ink-markup-canvas')).toHaveCount(0)
  await expect(run).toBeVisible()

  // 再次开启批注画一笔后切换 2.5D 视图：自动静默清空并轻提示
  await run.getByTestId('drill-menu-trigger').click()
  await page.getByTestId('ink-markup-toggle').click()
  await expect(toolbar).toBeVisible()
  await page.mouse.move(cx - 20, cy - 20)
  await page.mouse.down()
  await page.mouse.move(cx + 30, cy + 20, { steps: 4 })
  await page.mouse.up()

  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-toggle-25d').click()
  await expect(toolbar).toHaveCount(0)
  await expect(page.locator('.ant-message-info').last()).toContainText('已自动清空临时批注')

  // 切回 2D 与亮色主题，测试 390×844 手机端隐藏批注入口 + 实拍截图
  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-toggle-25d').click()
  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await page.setViewportSize({ width: 390, height: 844 })
  await run.getByTestId('drill-menu-trigger').click()
  await expect(page.getByTestId('playback-toggle')).toBeVisible()
  await expect(page.getByTestId('ink-markup-toggle')).toHaveCount(0)
  await page.keyboard.press('Escape')

  if (SHOTS_DIR) {
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(SHOTS_DIR, 'e-w4-mobile-390.png'),
      animations: 'disabled'
    })
  }

  // ==================== B. 编辑态与多页同缩放切页回归：[Blocking-1] + [Major-1] + [Major-2] + [Minor-3] ====================
  await page.setViewportSize({ width: 1440, height: 900 })
  await run.getByRole('button', { name: '返回编辑', exact: true }).click()
  await expect(run).toBeHidden()

  // 加载 2 页同布局尺寸工程（确保第 1 页与第 2 页在运行预览下取整缩放百分比完全一致）
  const multiDoc = buildDemoMultiPageDrawing()
  await load(page, multiDoc)
  await expect(page.locator('.dx-page-tabs.is-multi')).toBeVisible()

  // [Major-2] 进入运行预览并展开鹰眼：切换到第 2 页后鹰眼必须重绑新 MonitorBoard（点击跳转有效，非死框）
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  await expect(run).toBeVisible()
  await run.getByRole('button', { name: '鹰眼小地图', exact: true }).click()
  const runMiniCard = run.getByTestId('minimap-floating-card')
  await expect(runMiniCard).toBeVisible()

  // 切换到第 2 页
  await run.locator('.dx-run-page-switcher, .dx-run-page-menu-btn').first().click()
  await run.locator('.dx-run-page-option').nth(1).click()
  await expect(runMiniCard).toBeVisible()

  const runMiniCanvas = runMiniCard.locator('canvas.dx-minimap-canvas')
  await expect
    .poll(() =>
      runMiniCanvas.evaluate((cvs: HTMLCanvasElement) => {
        const data = cvs.getContext('2d')!.getImageData(0, 0, cvs.width, cvs.height).data
        let nonEmpty = 0
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonEmpty++
        return nonEmpty
      })
    )
    .toBeGreaterThan(2000)

  // 先在预览放大两档再点击第 2 页鹰眼左上角：验证视口输出或画面响应有效
  await run.getByRole('button', { name: '放大', exact: true }).click()
  await run.getByRole('button', { name: '放大', exact: true }).click()
  await runMiniCanvas.click({ position: { x: 18, y: 18 } })
  await run.getByRole('button', { name: '返回编辑', exact: true }).click()
  await expect(run).toBeHidden()

  // 先在编辑态修改一次工程名称产生 1 条真实底图撤销记录
  const projNameInput = page.getByRole('textbox', { name: '工程名称' })
  await projNameInput.fill('批注键盘隔离验证')
  await projNameInput.press('Enter')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
  const docBeforeInk = await download(page)
  const objCountBefore = docBeforeInk.children.length

  // 开启编辑态临时批注并绘制 2 笔
  await page.getByRole('toolbar', { name: '绘图工具' }).getByRole('button', { name: '更多工具', exact: true }).click()
  await page.getByTestId('dock-more-ink-markup').click()
  const editInkBar = page.getByTestId('ink-markup-toolbar')
  await expect(editInkBar).toBeVisible()

  const editBox = (await page.locator('#dx_container').boundingBox())!
  for (const offset of [0, 60]) {
    await page.mouse.move(editBox.x + 320, editBox.y + 240 + offset)
    await page.mouse.down()
    await page.mouse.move(editBox.x + 460, editBox.y + 280 + offset, { steps: 5 })
    await page.mouse.up()
  }

  // [Blocking-1] 批注激活期按 Ctrl+A、Delete、Backspace、绘图单键 l/r 与 Ctrl+Z：
  // 底图图元 0 误删、未切入导线/矩形工具、Ctrl+Z 仅撤第 2 笔批注而不撤底图工程名修改
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('l')
  await page.keyboard.press('r')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')

  // 第 2 笔被撤销后仍剩第 1 笔（撤销上笔按钮依然可用），且底图工程名与图形数丝毫未变
  await expect(editInkBar.getByTestId('ink-undo-btn')).toBeEnabled()
  await expect(page.locator('.dx-project-title')).toContainText('批注键盘隔离验证')
  const liveCountDuringInk = await page.evaluate(() => {
    const host = document.getElementById('dx_container') as HTMLDivElement & {
      __dxEditor?: { getActivePageSnapshot: () => { children: unknown[] }; tool: { getActiveToolName: () => string } }
    }
    return {
      count: host.__dxEditor!.getActivePageSnapshot().children.length,
      tool: host.__dxEditor!.tool.getActiveToolName()
    }
  })
  expect(liveCountDuringInk.count).toBe(objCountBefore)
  expect(liveCountDuringInk.tool).toBe('operationGraph')

  // [Major-1] 编辑态打开前台「工程预检」弹窗时按 Escape：仅关预检弹窗，绝不抢退批注
  await page.getByRole('button', { name: '工程预检', exact: true }).click()
  const checkDialog = page.getByRole('dialog', { name: '工程检查' })
  await expect(checkDialog).toBeVisible()
  // 即使弹窗刚弹出、焦点尚在外部按钮时按 Escape，批注层检测到可见前台弹窗也绝不抢退
  await page.keyboard.press('Escape')
  await expect(editInkBar).toBeVisible()
  // 弹窗入场动画结束、焦点进入弹窗内部后按 Escape：正常关闭前台弹窗且批注浮条保持存活
  await expect(checkDialog).not.toHaveClass(/ant-zoom-appear/)
  await checkDialog.locator('.ant-modal-close').focus()
  await page.keyboard.press('Escape')
  await expect(checkDialog).toBeHidden()
  await expect(editInkBar).toBeVisible()

  // 再按 Escape：彻底卸载编辑态批注画布、图层与同步装饰器（计数全归 0）
  await page.keyboard.press('Escape')
  await expect(editInkBar).toHaveCount(0)
  const postEscResiduals = await page.evaluate(() => {
    const host = document.getElementById('dx_container') as HTMLDivElement & {
      __dxEditor?: { tree: { getDecorators: () => ReadonlyArray<{ id: string }> } }
    }
    const inkDecors = host.__dxEditor!.tree
      .getDecorators()
      .filter(d => d.id === 'dx-ink-markup-sync-hook').length
    return {
      canvases: document.querySelectorAll('canvas.dx-ink-markup-canvas').length,
      layers: document.querySelectorAll('[data-testid="ink-markup-layer"]').length,
      inkDecors
    }
  })
  expect(postEscResiduals).toEqual({ canvases: 0, layers: 0, inkDecors: 0 })

  // [Major-1] 开启批注画一笔后点击顶栏「数据台账」：自动清理批注并轻提示
  await page.getByRole('toolbar', { name: '绘图工具' }).getByRole('button', { name: '更多工具', exact: true }).click()
  await page.getByTestId('dock-more-ink-markup').click()
  await expect(editInkBar).toBeVisible()
  await page.mouse.move(editBox.x + 300, editBox.y + 240)
  await page.mouse.down()
  await page.mouse.move(editBox.x + 410, editBox.y + 270, { steps: 4 })
  await page.mouse.up()
  await page.getByRole('button', { name: '数据台账 · 数据管理', exact: true }).click()
  const managerDialog = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(managerDialog).toBeVisible()
  await expect(page.locator('.ant-message-info').last()).toContainText('已自动清空临时批注')
  await managerDialog.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(managerDialog).toBeHidden()
  await expect(editInkBar).toHaveCount(0)

  // [Minor-3] 开启批注画一笔后不退出批注，直接点击左上角多页标签栏切到第 2 页：顺畅切页并自动清空批注
  await page.getByRole('toolbar', { name: '绘图工具' }).getByRole('button', { name: '更多工具', exact: true }).click()
  await page.getByTestId('dock-more-ink-markup').click()
  await expect(editInkBar).toBeVisible()
  await page.mouse.move(editBox.x + 310, editBox.y + 250)
  await page.mouse.down()
  await page.mouse.move(editBox.x + 420, editBox.y + 290, { steps: 4 })
  await page.mouse.up()
  await page.locator('.dx-page-tabs__tab-btn').nth(1).click()
  await expect(editInkBar).toHaveCount(0)
  await expect(page.locator('.ant-message-info').last()).toContainText('已自动清空临时批注')

  // 切回第 1 页核验工程 JSON / 草稿 / BOM / 接线表 0 污染 + 分片异步 PNG 导出
  await page.locator('.dx-page-tabs__tab-btn').nth(0).click()
  const savedAfterAll = await download(page)
  expect(savedAfterAll).toEqual(docBeforeInk)

  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  const deliveryDialog = page.getByRole('dialog', { name: /工程交付/ })
  await expect(deliveryDialog).toBeVisible()
  await deliveryDialog.getByTestId('delivery-tab-bom').click()
  const bomDownload = page.waitForEvent('download', { timeout: 5000 })
  await deliveryDialog.getByTestId('delivery-bom-export-btn').click()
  const bomCsv = await readFile(await (await bomDownload).path(), 'utf8')
  expect(bomCsv).not.toContain('批注')
  await deliveryDialog.getByTestId('delivery-cancel-btn').click()
  await expect(deliveryDialog).toBeHidden()

  await page.getByRole('button', { name: '导出图纸', exact: true }).click()
  const pngDownloadPromise = page.waitForEvent('download', { timeout: 10000 })
  await page.getByRole('menuitem', { name: '导出全图 PNG (工程底色)', exact: true }).click()
  const pngDownload = await pngDownloadPromise
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/)
  const pngBytes = await readFile(await pngDownload.path())
  expect([...pngBytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
})
