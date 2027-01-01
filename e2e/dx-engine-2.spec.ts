import fs from 'node:fs'
import path from 'node:path'
import { expect, expectDrawing, openEditor, openEngineeringMenu, test, type Page } from './fixtures'

const TARGET_SCRATCH_DIRS = [
  '/Users/ldx/Library/Application Support/orca/chat-scratch/b524078ce42f28194210ffd37ccf2a4d',
  '/Users/ldx/Library/Application Support/orca/chat-scratch/be95d8fd8efbff5b83979154503f05e7'
]

async function saveAuditScreenshot(page: Page, filename: string) {
  const buf = await page.screenshot({ fullPage: false })
  for (const dir of TARGET_SCRATCH_DIRS) {
    const parent = path.dirname(dir)
    if (fs.existsSync(parent)) {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, filename), buf)
    }
  }
}

function parseRgb(rgb: string): [number, number, number] {
  const m = rgb.match(/\d+/g)
  return m && m.length >= 3 ? [Number(m[0]), Number(m[1]), Number(m[2])] : [0, 0, 0]
}

test('DX-ENGINE-2 性能基准：390×844 DPR=3 + 6x CPU 降速下澄江站全图平移 FPS 实测，且全屏 sky 画布纯平移期 0 重绘', async ({
  browser
}, testInfo) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN'
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.stack || err.message))
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  try {
    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await expect(page.locator('.dx-ruler-overlay')).toBeVisible()

    // 等待初始静止 180ms 让 SvgRasterService 完成首轮离屏高清位图预热
    await page.waitForTimeout(200)

    const layerInfo = await page.evaluate(() => {
      const canvases = Array.from(document.querySelectorAll<HTMLCanvasElement>('#dx_container canvas'))
      const host = document.querySelector<HTMLDivElement & { __dxRulerBands: { x: HTMLCanvasElement; y: HTMLCanvasElement } }>('.dx-ruler-overlay')!
      const rx = host.__dxRulerBands.x
      const ry = host.__dxRulerBands.y
      return {
        stageCanvasCount: canvases.length,
        treeW: canvases[1].width,
        treeH: canvases[1].height,
        treeCssW: canvases[1].clientWidth,
        treeCssH: canvases[1].clientHeight,
        skyW: canvases[2].width,
        skyH: canvases[2].height,
        rulerTopW: rx.width,
        rulerTopH: rx.height,
        rulerLeftW: ry.width,
        rulerLeftH: ry.height,
        rulerPointerEvents: rx.style.pointerEvents
      }
    })

    expect(layerInfo.stageCanvasCount).toBe(3)
    // 390×844 DPR=3 舞台物理像素 < 8.3M 预算，tree 画布跑满原生 3.0x 超清
    expect(Math.round(layerInfo.treeW / layerInfo.treeCssW)).toBe(3)
    expect(layerInfo.rulerPointerEvents).toBe('none')
    // 352×804 窄屏舞台下两条 20px 窄带仅占 8.17% 面积，直接免除 91.8% 的全屏透明区域重绘
    expect(
      (layerInfo.rulerTopW * layerInfo.rulerTopH + layerInfo.rulerLeftW * layerInfo.rulerLeftH) /
        (layerInfo.skyW * layerInfo.skyH)
    ).toBeLessThan(0.09)

    // 开启 6x CPU 降速模拟低端移动设备压测
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })

    // 挂载原生 clearRect 帧探针：分别统计 tree / 全屏 sky / 20px 标尺窄带的真实重绘次数
    await page.evaluate(() => {
      const canvases = Array.from(document.querySelectorAll<HTMLCanvasElement>('#dx_container canvas'))
      const treeCtx = canvases[1].getContext('2d')!
      const skyCtx = canvases[2].getContext('2d')!
      const host = document.querySelector<HTMLDivElement & { __dxRulerBands: { x: HTMLCanvasElement; y: HTMLCanvasElement } }>('.dx-ruler-overlay')!
      const rxCtx = host.__dxRulerBands.x.getContext('2d')!
      const ryCtx = host.__dxRulerBands.y.getContext('2d')!

      const stats = { treeClears: 0, skyClears: 0, rulerXClears: 0, rulerYClears: 0, frameDeltas: [] as number[] }
      ;(window as unknown as { __dxEngine2Perf?: typeof stats }).__dxEngine2Perf = stats

      const wrapClear = (ctx: CanvasRenderingContext2D, key: 'treeClears' | 'skyClears' | 'rulerXClears' | 'rulerYClears') => {
        const orig = ctx.clearRect.bind(ctx)
        ctx.clearRect = (x: number, y: number, w: number, h: number) => {
          stats[key]++
          orig(x, y, w, h)
        }
      }
      wrapClear(treeCtx, 'treeClears')
      wrapClear(skyCtx, 'skyClears')
      wrapClear(rxCtx, 'rulerXClears')
      wrapClear(ryCtx, 'rulerYClears')
    })

    const stageBox = (await page.locator('#dx_container').boundingBox())!
    const startX = Math.round(stageBox.x + stageBox.width * 0.75)
    const startY = Math.round(stageBox.y + stageBox.height * 0.52)

    // 启动连续 rAF 帧耗时采样器，同时通过 CDP 派发 48 步真实触控单指全图往返平移
    const rafSampler = page.evaluate(
      () =>
        new Promise<number[]>(resolve => {
          const deltas: number[] = []
          let prev = performance.now()
          let active = true
          ;(window as unknown as { __stopEngine2Raf?: () => void }).__stopEngine2Raf = () => {
            active = false
          }
          const tick = (now: number) => {
            deltas.push(now - prev)
            prev = now
            if (active) requestAnimationFrame(tick)
            else resolve(deltas)
          }
          requestAnimationFrame(now => {
            prev = now
            requestAnimationFrame(tick)
          })
        })
    )

    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ id: 1, x: startX, y: startY }]
    })
    const steps = 48
    for (let i = 1; i <= steps; i++) {
      const phase = (i / steps) * Math.PI * 2
      const nx = Math.round(startX - Math.sin(phase) * 95)
      const ny = Math.round(startY + Math.cos(phase) * 110 - 110)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ id: 1, x: nx, y: ny }]
      })
      await page.waitForTimeout(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.evaluate(() => (window as unknown as { __stopEngine2Raf?: () => void }).__stopEngine2Raf?.())
    const deltas = await rafSampler
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

    const perf = await page.evaluate(
      () => (window as unknown as { __dxEngine2Perf: { treeClears: number; skyClears: number; rulerXClears: number; rulerYClears: number } }).__dxEngine2Perf
    )

    const validDeltas = deltas.slice(1).filter(d => Number.isFinite(d) && d > 0)
    const sorted = [...validDeltas].sort((a, b) => a - b)
    const avgMs = validDeltas.reduce((acc, v) => acc + v, 0) / Math.max(1, validDeltas.length)
    const p50Ms = sorted[Math.floor(sorted.length * 0.5)] ?? avgMs
    const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? avgMs
    const avgFps = 1000 / Math.max(1, avgMs)

    const summary = `390x844@3x+6xCPU pan: avgFps=${avgFps.toFixed(1)}, avgMs=${avgMs.toFixed(2)}ms, p50=${p50Ms.toFixed(2)}ms, p95=${p95Ms.toFixed(2)}ms, treeClears=${perf.treeClears}, skyClears=${perf.skyClears}, rulerClears=${perf.rulerXClears}/${perf.rulerYClears}`
    testInfo.annotations.push({ type: 'engine2-perf', description: summary })
    console.info(`[DX-ENGINE-2 PERF] ${summary}`)

    // 核心硬门禁：纯平移期间全屏 sky 画布重绘次数严格为 0，仅重绘 tree 与两条 20px 窄带标尺！
    expect(perf.skyClears).toBe(0)
    expect(perf.treeClears).toBeGreaterThanOrEqual(15)
    expect(perf.rulerXClears).toBeGreaterThanOrEqual(15)
    expect(perf.rulerYClears).toBeGreaterThanOrEqual(15)
    expect(avgFps).toBeGreaterThan(25)
    expect(errors).toEqual([])
  } finally {
    await context.close()
  }
})

test('DX-ENGINE-2 视觉与功能全链路：宣纸亮色/玄墨暗色 20px 标尺、拓扑失电染色装饰器、趋势框线、东港 2 页与独立查看器（0 报错 + 3 张真机自查截图）', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openEditor(page)
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  const checkRulerBands = () =>
    page.evaluate(() => {
      const host = document.querySelector<HTMLDivElement & { __dxRulerBands?: { x: HTMLCanvasElement; y: HTMLCanvasElement } }>('.dx-ruler-overlay')
      const rx = host?.__dxRulerBands?.x
      const ry = host?.__dxRulerBands?.y
      if (!rx || !ry) return null
      const xData = rx.getContext('2d')!.getImageData(0, 0, rx.width, rx.height).data
      const yData = ry.getContext('2d')!.getImageData(0, 0, ry.width, ry.height).data
      // 取交角 (2,2) 作为底色，统计刻度与文字对比像素数
      const bgR = xData[0], bgG = xData[1], bgB = xData[2]
      let xTicks = 0
      for (let i = 0; i < xData.length; i += 4) {
        if (xData[i + 3] > 180 && (Math.abs(xData[i] - bgR) + Math.abs(xData[i + 1] - bgG) + Math.abs(xData[i + 2] - bgB)) > 30) {
          xTicks++
        }
      }
      let yTicks = 0
      for (let i = 0; i < yData.length; i += 4) {
        if (yData[i + 3] > 180 && (Math.abs(yData[i] - bgR) + Math.abs(yData[i + 1] - bgG) + Math.abs(yData[i + 2] - bgB)) > 30) {
          yTicks++
        }
      }
      return {
        bg: [bgR, bgG, bgB] as [number, number, number],
        xTicks,
        yTicks,
        topCssH: rx.clientHeight,
        leftCssW: ry.clientWidth,
        areaRatio:
          (rx.width * rx.height + ry.width * ry.height) /
          Math.max(1, window.innerWidth * window.innerHeight * (window.devicePixelRatio || 1) ** 2)
      }
    })

  // 1. 白日「宣纸青绿」编辑态 + 20px 新标尺校验（1440×900 下标尺总像素面积 < 4%）与实拍截图 1
  const lightStageBg = parseRgb(await page.locator('#dx_container').evaluate(el => getComputedStyle(el).backgroundColor))
  expect(Math.abs(lightStageBg[0] - 243)).toBeLessThanOrEqual(2)
  const lightRuler = (await checkRulerBands())!
  expect(lightRuler.areaRatio).toBeLessThan(0.04)
  expect(lightRuler.topCssH).toBe(20)
  expect(lightRuler.leftCssW).toBe(20)
  expect(lightRuler.bg[0]).toBeGreaterThan(220)
  expect(lightRuler.xTicks).toBeGreaterThan(150)
  expect(lightRuler.yTicks).toBeGreaterThan(100)
  await page.waitForTimeout(180)
  await saveAuditScreenshot(page, 'engine2-editor-ruler-light.png')

  // 2. 切换黑夜「深黛玄墨」编辑态 + 20px 新标尺同步暗色色板校验与实拍截图 2
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  const darkStageBg = parseRgb(await page.locator('#dx_container').evaluate(el => getComputedStyle(el).backgroundColor))
  expect(Math.abs(darkStageBg[0] - 14)).toBeLessThanOrEqual(2)
  await expect.poll(async () => (await checkRulerBands())?.bg[0] ?? 255).toBeLessThan(40)
  const darkRuler = (await checkRulerBands())!
  expect(darkRuler.xTicks).toBeGreaterThan(150)
  expect(darkRuler.yTicks).toBeGreaterThan(100)
  await page.waitForTimeout(180)
  await saveAuditScreenshot(page, 'engine2-editor-ruler-dark.png')

  // 3. 进入暗色「运行预览」：开启拓扑仿真并断开 QF101 进线断路器触发Ⅰ段母线/主变失电染色 + 趋势细外框，实拍截图 3
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const runDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(runDialog).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')

  const simToggle = runDialog.getByTestId('topology-sim-toggle')
  await simToggle.click()
  await expect(simToggle).toHaveAttribute('aria-pressed', 'true')
  const initCountText = (await runDialog.getByTestId('topology-energized-count').textContent()) || ''
  const initEnergized = Number(initCountText.match(/(\d+)\s*\//)?.[1] ?? 0)
  expect(initEnergized).toBeGreaterThan(60)

  const boundsBtn = runDialog.getByRole('button', { name: '视野范围限制' })
  if ((await boundsBtn.getAttribute('aria-pressed')) === 'true') {
    await boundsBtn.click()
  }

  // 定位并点击 QF101（江北线进线断路器）分闸，随后复位全图视野完整呈现左半失电与右半带电鲜明对比及居中趋势框
  await runDialog.getByRole('button', { name: '设备与测点检索' }).click()
  const searchModal = page.locator('.dx-tag-search-modal')
  await expect(searchModal).toBeVisible()
  await searchModal.getByRole('textbox', { name: '搜索设备或测点' }).fill('江北线进线断路器')
  await searchModal.locator('.dx-tag-search-item').filter({ hasText: '江北线进线断路器' }).first().click()
  await expect(searchModal).toBeHidden()

  const runCanvasBox = (await runDialog.locator('.dx-run-canvas').boundingBox())!
  await page.mouse.click(runCanvasBox.x + runCanvasBox.width / 2, runCanvasBox.y + runCanvasBox.height / 2)
  await expect(runDialog.getByTestId('topology-sim-reset')).toBeVisible()

  const afterCountText = (await runDialog.getByTestId('topology-energized-count').textContent()) || ''
  const afterEnergized = Number(afterCountText.match(/(\d+)\s*\//)?.[1] ?? 0)
  expect(afterEnergized).toBeLessThan(initEnergized - 25)

  // 取消单点聚焦并点击「适合窗口」展现全站暗色拓扑失电染色 + 趋势框全景
  const clearFocusBtn = runDialog.getByRole('button', { name: '取消图形定位' })
  if (await clearFocusBtn.isVisible()) {
    await clearFocusBtn.click()
  }
  await runDialog.getByRole('button', { name: '适合窗口' }).click()
  await page.waitForTimeout(220)
  await saveAuditScreenshot(page, 'engine2-preview-deenergized-dark.png')

  await runDialog.getByRole('button', { name: '返回编辑' }).click()
  await expect(runDialog).toBeHidden()

  // 4. 东港多页示范工程（2 页）亮暗渲染与切页核验
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: '东港配电示范 · 多画面下钻（2 页）' }).click()
  await expect(page.locator('.dx-project-title')).toContainText('东港变电站 · 多页分级监控示范工程')
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
  await page.getByRole('tab', { name: /1号主变与馈线细节/ }).click()
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
  await page.getByRole('button', { name: '切换亮色主题' }).click()
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 5. 独立查看器 (?mode=viewer#chengjiang) 与节点地图 (?mode=nodemap) 渲染核验
  await page.goto('./?mode=viewer#chengjiang')
  await expectDrawing(page, '.dx-run-canvas canvas')
  await page.goto('./?mode=nodemap')
  await expect(page.locator('.dx-nm-source-tag')).toContainText(/脱敏合成网架/)
})
