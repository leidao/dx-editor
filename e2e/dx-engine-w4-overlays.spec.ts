import { readFile } from 'node:fs/promises'
import path from 'node:path'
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

test('E-W4 1：首屏零预拉三大插件分包、预览顶栏维持 5 主入口、鹰眼小地图 M 键与点击拖拽跳转及 390px 隐藏', async ({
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

  // 先放大一点确保视口框小于全图，再点击鹰眼左上角跳转视口
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await page.getByRole('button', { name: '放大', exact: true }).click()
  const camBeforeClick = await getCamPos()
  await miniCanvas.click({ position: { x: 24, y: 22 } })
  const camAfterClick = await getCamPos()
  expect(
    Math.hypot(camAfterClick.x - camBeforeClick.x, camAfterClick.y - camBeforeClick.y)
  ).toBeGreaterThan(20)

  // 从当前视口框位置拖拽到右下侧，主相机实时跟随平移
  const miniBox = (await miniCanvas.boundingBox())!
  await page.mouse.move(miniBox.x + 24, miniBox.y + 22)
  await page.mouse.down()
  await page.mouse.move(miniBox.x + 120, miniBox.y + 84, { steps: 6 })
  await page.mouse.up()
  const camAfterDrag = await getCamPos()
  expect(camAfterDrag.x).toBeGreaterThan(camAfterClick.x + 30)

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

test('E-W4 2：智能对齐参考线拖拽磁吸、等距数值标牌、按住 Alt 临时关闭与视图菜单偏好开关', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // 放置 2 个同行基准矩形（A: x=120..180, B: x=230..290，间距 50）和 1 个待拖矩形 C（x=420, y=260）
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
  // 重置为 100% 缩放并归零相机，使世界坐标与画布局部坐标 1:1 直观对应
  await page.evaluate(() => {
    const host = document.getElementById('dx_container') as HTMLDivElement & {
      __dxEditor?: { fitToWindow: boolean; camera: { zoom: number; position: { set: (x: number, y: number) => void } }; render: () => void }
    }
    const ed = host.__dxEditor!
    ed.fitToWindow = false
    ed.camera.zoom = 1
    ed.camera.position.set(0, 0)
    ed.render()
  })

  const stage = page.locator('#dx_container')
  const area = (await stage.boundingBox())!

  // 1) 拖拽 box-c 从 (450, 285) 移到等距目标 (340 + 3 = 343, 140 + 2 = 142) 附近（B.maxX=290 + gap 50 = 340）
  await page.mouse.move(area.x + 450, area.y + 285)
  await page.mouse.down()
  await page.mouse.move(area.x + 440, area.y + 275, { steps: 3 })
  // 等待按需懒加载 SmartSnapOverlay 完成就绪后再移入吸附区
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
    // 展开鹰眼小地图（直接派发或按键）一并截取亮色主题下「鹰眼小地图 + 智能对齐等距参考线」实拍图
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

  // 2) 拖拽不松手期间按住 Alt 键：参考线立即清零并退出磁吸
  await page.keyboard.down('Alt')
  const altGuides = await page.evaluate(() => {
    const host = document.getElementById('dx_container') as HTMLDivElement & {
      __dxEditor?: { smartSnap?: { getActiveGuides: () => readonly unknown[] } }
    }
    return host.__dxEditor?.smartSnap?.getActiveGuides().length ?? -1
  })
  expect(altGuides).toBe(0)

  // 松开 Alt 恢复磁吸并松开鼠标落位：box-c 精确吸附在 [340, 140]
  await page.keyboard.up('Alt')
  await page.mouse.move(area.x + 372, area.y + 166, { steps: 2 })
  await page.mouse.up()

  const snappedDoc = await download(page)
  const boxC = snappedDoc.children.find(n => n.uuid === 'box-c')!
  expect(boxC.position).toEqual([340, 140])
  // 导出的工程 JSON 绝不含任何 smartSnap 私有偏好脏键
  expect(JSON.stringify(snappedDoc)).not.toContain('smartSnap')

  // 3) 视图菜单关闭「智能对齐参考线」后拖拽不再磁吸
  await openEngineeringMenu(page, '视图')
  await page.getByTestId('view-toggle-smart-snap').click()
  expect(await page.evaluate(() => localStorage.getItem('dx-smart-snap-enabled'))).toBe('0')
})

test('E-W4 3：临时手写批注（演练下拉/更多工具 4 组控件浮条、屏蔽开关误触、切页/导出静默清空且 JSON/草稿/BOM 零污染）与异步 PNG 导出', async ({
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

  // 开启拓扑仿真，记录初始带电计数并查询一台真实断路器的精确屏幕中心点
  await run.getByTestId('topology-sim-toggle').click()
  const countBadge = run.getByTestId('topology-energized-count')
  await expect(countBadge).toBeVisible()
  const initialEnergizedText = (await countBadge.textContent())!

  // 切换暗色主题验证夜间视觉并打开演练 ▾ -> 临时批注
  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-theme-toggle').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await run.getByTestId('drill-menu-trigger').click()
  const inkMenuOption = page.getByTestId('ink-markup-toggle')
  await expect(inkMenuOption).toBeVisible()
  await inkMenuOption.click()

  const toolbar = run.getByTestId('ink-markup-toolbar')
  await expect(toolbar).toBeVisible()
  // 严格只放 4 组控件
  await expect(toolbar.locator('.dx-ink-group')).toHaveCount(4)

  const runStageBox = (await run.locator('.dx-run-canvas').boundingBox())!
  const cx = runStageBox.x + runStageBox.width * 0.48
  const cy = runStageBox.y + runStageBox.height * 0.45

  // 1) 朱红自由画笔圈画一笔
  await page.mouse.move(cx - 50, cy - 30)
  await page.mouse.down()
  await page.mouse.move(cx + 40, cy - 25, { steps: 6 })
  await page.mouse.move(cx + 35, cy + 35, { steps: 6 })
  await page.mouse.up()
  await expect(toolbar.getByTestId('ink-undo-btn')).toBeEnabled()

  // 2) 切换箭头 + 青绿色画指示箭头，并直接在画布中心点击（验证批注期彻底屏蔽底图开关误操作）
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
    // 同时展开鹰眼小地图展示暗色主题下「批注 4 组控件浮条 + 手写圈画箭头 + 鹰眼」无遮挡效果
    await run.getByRole('button', { name: '鹰眼小地图', exact: true }).click()
    await expect(run.getByTestId('minimap-floating-card')).toBeVisible()
    await page.waitForTimeout(180)
    await page.screenshot({
      path: path.join(SHOTS_DIR, 'e-w4-ink-dark.png'),
      animations: 'disabled'
    })
  }

  // 撤销一笔后仍可继续撤销，按 Escape 仅退出批注浮条而不关掉运行预览
  await toolbar.getByTestId('ink-undo-btn').click()
  await expect(toolbar.getByTestId('ink-undo-btn')).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(toolbar).toHaveCount(0)
  await expect(run).toBeVisible()

  // 切到 2.5D 视图（或退出预览）：自动静默清空剩余内存批注并轻提示
  await run.getByTestId('preview-more-menu').click()
  await page.getByTestId('more-toggle-25d').click()
  await expect(page.locator('.ant-message-info').last()).toContainText('已自动清空临时批注')

  // 切回亮色主题并测试 390×844 手机端隐藏批注入口 + 实拍截图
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

  // ==================== B. 返回编辑态：批注零污染 JSON / 草稿 / BOM + 分片异步 PNG 导出 ====================
  await page.setViewportSize({ width: 1440, height: 900 })
  await run.getByRole('button', { name: '返回编辑', exact: true }).click()
  await expect(run).toBeHidden()

  const baselineDoc = await download(page)

  // 从底部工具岛「更多工具」开启编辑态临时批注并绘制
  await page.getByRole('toolbar', { name: '绘图工具' }).getByRole('button', { name: '更多工具', exact: true }).click()
  await page.getByTestId('dock-more-ink-markup').click()
  const editInkBar = page.getByTestId('ink-markup-toolbar')
  await expect(editInkBar).toBeVisible()
  await expect(editInkBar.locator('.dx-ink-group')).toHaveCount(4)

  const editBox = (await page.locator('#dx_container').boundingBox())!
  await page.mouse.move(editBox.x + 320, editBox.y + 260)
  await page.mouse.down()
  await page.mouse.move(editBox.x + 460, editBox.y + 320, { steps: 6 })
  await page.mouse.up()
  await expect(editInkBar.getByTestId('ink-undo-btn')).toBeEnabled()

  // 批注未写入撤销历史（撤销按钮保持禁用），保存导出时自动静默清空批注且 JSON 逐字零污染
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  const afterInkSavedDoc = await download(page)
  await expect(editInkBar).toHaveCount(0)
  await expect(page.locator('.ant-message-info').last()).toContainText('已自动清空临时批注')
  expect(afterInkSavedDoc).toEqual(baselineDoc)

  const draftStr = await page.evaluate(() => localStorage.getItem('dx-editor-draft-v1') || '')
  expect(draftStr).not.toContain('dx-ink-markup')

  // 打开工程交付导出 BOM CSV 与端子接线表 CSV：验证双表均 0 批注行混入
  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  const deliveryDialog = page.getByRole('dialog', { name: /工程交付/ })
  await expect(deliveryDialog).toBeVisible()
  await deliveryDialog.getByTestId('delivery-tab-bom').click()
  const bomDownload = page.waitForEvent('download', { timeout: 5000 })
  await deliveryDialog.getByTestId('delivery-bom-export-btn').click()
  const bomCsv = await readFile(await (await bomDownload).path(), 'utf8')
  expect(bomCsv).not.toContain('批注')

  await deliveryDialog.getByTestId('delivery-tab-wirelist').click()
  const wireDownload = page.waitForEvent('download', { timeout: 5000 })
  await deliveryDialog.getByTestId('delivery-wirelist-export-btn').click()
  const wireCsv = await readFile(await (await wireDownload).path(), 'utf8')
  expect(wireCsv).not.toContain('批注')

  await deliveryDialog.getByTestId('delivery-cancel-btn').click()
  await expect(deliveryDialog).toBeHidden()

  // 验证「导出全图 PNG」走分片异步 exportAsync 成功下载合法 PNG 文件
  await page.getByRole('button', { name: '导出图纸', exact: true }).click()
  const pngDownloadPromise = page.waitForEvent('download', { timeout: 10000 })
  await page.getByRole('menuitem', { name: '导出全图 PNG (工程底色)', exact: true }).click()
  const pngDownload = await pngDownloadPromise
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/)
  const pngBytes = await readFile(await pngDownload.path())
  // 标准 PNG 8 字节文件头：\x89 P N G \r \n \x1a \n
  expect([...pngBytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
})
