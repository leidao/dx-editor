import { expect, expectDrawing, openEditor, test } from './fixtures'

test('智慧换热站 2D / 2.5D 远程工艺组态：支持编辑器零告警载入、管道/叶轮/波浪液位实时动画、画布直点停泵耦合联动、2D与2.5D同源切换及故障闪烁告警', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)

  // 1. 从编辑器「文件 → 打开示例」加载长洲智慧换热站案例，验证检查零告警
  await page.getByRole('button', { name: '文件', exact: true }).click()
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /长洲智慧换热站/ }).click()

  await expect(page.locator('.dx-project-title')).toContainText('长洲智慧换热站')
  await expect(page.locator('.dx-status')).toContainText('检查通过')
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 2. 进入运行预览，验证工况栏、2D/2.5D 切换栏、全部 45 个测点在线采样且画布动态帧真实变化
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('region', { name: '智慧换热站工况与视角切换' })).toBeVisible()
  await expect(preview.locator('.dx-run-footer')).toContainText('45 / 45')

  const changed2D = await page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('.dx-run-canvas canvas')!
    const ctx = c.getContext('2d')!
    const a = new Uint8ClampedArray(ctx.getImageData(0, 0, c.width, c.height).data)
    await new Promise(r => setTimeout(r, 180))
    const b = ctx.getImageData(0, 0, c.width, c.height).data
    let diff = 0
    for (let i = 0; i < a.length; i += 32) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) diff++
    }
    return diff
  })
  expect(changed2D).toBeGreaterThan(20)

  // 3. 在画布顶部 NO.1 循环泵控制卡直接点击「关」按钮（设计坐标 [1278, 174]，图纸包围盒 [12..1908, 12..1068] 自适应居中）
  const stopBtnClient = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.dx-run-canvas canvas')!
    const rect = c.getBoundingClientRect()
    const designW = 1896
    const designH = 1056
    const fitZoom = Math.min((rect.width - 60) / designW, (rect.height - 60) / designH, 2.5)
    const cx = 960
    const cy = 540
    // NO.1循环泵「关」按钮设计坐标 [1116 + 162, 174] = [1278, 174]
    return {
      x: rect.left + rect.width / 2 + (1278 - cx) * fitZoom,
      y: rect.top + rect.height / 2 + (174 - cy) * fitZoom
    }
  })
  await page.mouse.click(stopBtnClient.x, stopBtnClient.y)
  await expect(preview.locator('.dx-run-footer')).toContainText('1 项手动模拟')
  await expect(preview.locator('[data-point-id="c1-freq"] strong')).toContainText('0.0 Hz')

  // 4. 一键切换到「2.5D 轴测立体」视角，验证手动停泵状态同源保持且 2.5D 立体画布持续动态渲染
  await preview.getByRole('button', { name: '2.5D 轴测立体' }).click()
  await expect(preview.getByRole('button', { name: '2.5D 轴测立体' })).toHaveAttribute('aria-pressed', 'true')
  await expect(preview.locator('.dx-run-footer')).toContainText('1 项手动模拟')

  const changed25D = await page.evaluate(async () => {
    const c = document.querySelector<HTMLCanvasElement>('.dx-run-canvas canvas')!
    const ctx = c.getContext('2d')!
    const a = new Uint8ClampedArray(ctx.getImageData(0, 0, c.width, c.height).data)
    await new Promise(r => setTimeout(r, 180))
    const b = ctx.getImageData(0, 0, c.width, c.height).data
    let diff = 0
    for (let i = 0; i < a.length; i += 32) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) diff++
    }
    return diff
  })
  expect(changed25D).toBeGreaterThan(15)

  // 5. 切换「变频故障告警」工况，验证手动覆盖重置并触发实时越限告警
  await preview.getByRole('button', { name: '变频故障告警' }).click()
  await expect(preview.locator('.dx-run-footer')).toContainText('0 项手动模拟')
  await expect(preview.locator('.dx-run-header .has-alarms')).toBeVisible()

  // 6. 验证运行查看器 (?mode=viewer) 案例卡片与 #heatstation 书签直达，以及全局默认开启的「视野范围限制」开关与澄江枢纽站 2.5D 轴测切换
  await page.goto('./?mode=viewer')
  const cardBtn = page.getByRole('button', { name: /运行换热站示例/ })
  await expect(cardBtn).toBeVisible()
  await cardBtn.click()
  const viewerDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(viewerDialog).toBeVisible()
  await expect(viewerDialog.getByRole('region', { name: '智慧换热站工况与视角切换' })).toBeVisible()

  const boundsBtn = viewerDialog.getByRole('button', { name: '视野范围限制' })
  await expect(boundsBtn).toHaveAttribute('aria-pressed', 'true')
  await boundsBtn.click()
  await expect(boundsBtn).toHaveAttribute('aria-pressed', 'false')
  await boundsBtn.click()
  await expect(boundsBtn).toHaveAttribute('aria-pressed', 'true')

  // 返回选图打开澄江枢纽站，一键切至「2.5D 轴测变电站」验证 2.5D 立体变电站同源动态渲染与晚峰过载告警联动
  await viewerDialog.getByRole('button', { name: '返回选图' }).click()
  await page.getByRole('button', { name: /运行澄江示例/ }).click()
  await expect(viewerDialog).toBeVisible()
  await viewerDialog.getByRole('button', { name: '2.5D 轴测变电站' }).click()
  await expect(viewerDialog.getByRole('button', { name: '2.5D 轴测变电站' })).toHaveAttribute('aria-pressed', 'true')
  await viewerDialog.getByRole('button', { name: '晚峰重载' }).click()
  await expect(viewerDialog.locator('.dx-run-header .has-alarms')).toBeVisible()
})
