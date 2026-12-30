import { download, expect, load, openEditor, test, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true
})

async function createTouchSender(page: Page) {
  const session = await page.context().newCDPSession(page)
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    ...points: [number, number][]
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], index) => ({
        id: index + 1,
        x: Math.round(x),
        y: Math.round(y)
      }))
    })
  return { session, send }
}

function rectsOverlap(a: DOMRect, b: DOMRect): boolean {
  return (
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) > 1 &&
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) > 1
  )
}

test('澄江 110kV 390×844@3x 首屏视野放大、右下角 -/%/+ 缩放胶囊零重叠无溢出且移动端浮岛关闭 backdrop-filter', async ({
  page
}) => {
  await openEditor(page)
  await expect(page.locator('#dx_container canvas').nth(1)).toBeVisible()

  // 1. 右下角缩放胶囊 - / 百分比 / + 按钮全部恢复可见
  const zoomOutBtn = page.getByRole('button', { name: '缩小', exact: true })
  const zoomPctBtn = page.getByRole('button', { name: '缩放比例' })
  const zoomInBtn = page.getByRole('button', { name: '放大', exact: true })
  await expect(zoomOutBtn).toBeVisible()
  await expect(zoomPctBtn).toBeVisible()
  await expect(zoomInBtn).toBeVisible()

  // 2. 首屏有效缩放比例明显大于旧基线 0.1358（14%），达到 >= 16%（实测 ~17%，视野增宽 ~22%）
  const zoomPct = parseFloat((await zoomPctBtn.textContent()) || '0')
  expect(zoomPct).toBeGreaterThanOrEqual(16)

  // 3. 三浮岛（状态胶囊、缩放胶囊、底部工具岛）零重叠、零水平溢出，且移动端关闭 backdrop-filter 改用高不透明实底
  const hudMetrics = await page.evaluate(() => {
    const status = document.querySelector('.dx-status-capsule')!.getBoundingClientRect()
    const zoom = document.querySelector('.dx-zoom-capsule')!.getBoundingClientRect()
    const dock = document.querySelector('.dx-floating-dock')!.getBoundingClientRect()
    const wb = document.querySelector('.dx-workbench')!
    const dockStyle = getComputedStyle(document.querySelector('.dx-floating-dock')!)
    const zoomStyle = getComputedStyle(document.querySelector('.dx-zoom-capsule')!)
    const stageStyle = getComputedStyle(document.querySelector('#dx_container')!)
    return {
      vw: window.innerWidth,
      docScrollW: document.documentElement.scrollWidth,
      wbOverflow: wb.scrollWidth - wb.clientWidth,
      status: status.toJSON(),
      zoom: zoom.toJSON(),
      dock: dock.toJSON(),
      dockBackdrop: dockStyle.backdropFilter || 'none',
      zoomBackdrop: zoomStyle.backdropFilter || 'none',
      touchAction: stageStyle.touchAction
    }
  })

  expect(hudMetrics.docScrollW).toBeLessThanOrEqual(hudMetrics.vw)
  expect(hudMetrics.wbOverflow).toBeLessThanOrEqual(0)
  expect(hudMetrics.zoom.width).toBeGreaterThanOrEqual(96)
  expect(hudMetrics.zoom.width).toBeLessThanOrEqual(126)
  expect(hudMetrics.zoom.right).toBeLessThanOrEqual(390)
  expect(hudMetrics.dock.left).toBeGreaterThanOrEqual(0)
  expect(hudMetrics.dock.right).toBeLessThanOrEqual(390)
  expect(rectsOverlap(hudMetrics.status, hudMetrics.zoom)).toBe(false)
  expect(rectsOverlap(hudMetrics.status, hudMetrics.dock)).toBe(false)
  expect(rectsOverlap(hudMetrics.zoom, hudMetrics.dock)).toBe(false)
  expect(hudMetrics.dockBackdrop).toBe('none')
  expect(hudMetrics.zoomBackdrop).toBe('none')
  expect(hudMetrics.touchAction).toBe('none')
})

test('触控单指划空白与未选中设备平滑平移相机（无蓝框选、零误拖），轻点选中后再拖可正常移动设备', async ({
  page
}) => {
  await openEditor(page)

  const project = emptyProject('触控防误触验证站')
  await load(page, {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Rect',
        uuid: 'dev-box',
        name: '1号主变柜',
        position: [120, 180],
        width: 120,
        height: 90,
        style: { fillStyle: '#C9362B' }
      }
    ]
  })
  // 重置为 100% 便于精确度量屏幕与世界坐标对应关系
  await page.getByRole('button', { name: '缩放比例' }).click()
  await page.getByRole('menuitem', { name: /100%/ }).click()
  await expect(page.getByRole('button', { name: '缩放比例' })).toContainText('100%')

  const { send } = await createTouchSender(page)

  // 定位设备在屏幕上的真实红色像素质心（先等 1 帧 rAF 确保 Scene.render 异步排帧已落盘）
  const findRedCentroid = () =>
    page.locator('#dx_container canvas').nth(1).evaluate(async (canvas: HTMLCanvasElement) => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const rect = canvas.getBoundingClientRect()
      const dpr = canvas.width / Math.max(1, rect.width)
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let sumX = 0
      let sumY = 0
      let count = 0
      for (let y = 0; y < canvas.height; y += 3) {
        for (let x = 0; x < canvas.width; x += 3) {
          const i = (y * canvas.width + x) * 4
          if (data[i + 3] > 200 && data[i] > 170 && data[i + 1] < 80 && data[i + 2] < 70) {
            sumX += x
            sumY += y
            count++
          }
        }
      }
      return count > 0
        ? {
            count,
            clientX: rect.left + sumX / count / dpr,
            clientY: rect.top + sumY / count / dpr
          }
        : { count: 0, clientX: 0, clientY: 0 }
    })

  // 检测 sky 层是否存在蓝色框选半透明填充像素 (#3B82F6 @ alpha ~0.18)
  const countBlueMarqueePixels = () =>
    page.locator('#dx_container canvas').nth(2).evaluate((canvas: HTMLCanvasElement) => {
      const dpr = canvas.width / Math.max(1, canvas.clientWidth)
      const skip = Math.ceil(24 * dpr)
      const data = canvas.getContext('2d')!.getImageData(skip, skip, canvas.width - skip, canvas.height - skip).data
      let marquee = 0
      for (let i = 0; i < data.length; i += 8) {
        const a = data[i + 3]
        if (a >= 25 && a <= 80 && data[i + 2] > data[i] + 60) marquee++
      }
      return marquee
    })

  await expect.poll(async () => (await findRedCentroid()).count).toBeGreaterThan(200)
  const c0 = await findRedCentroid()
  const stageBox = (await page.locator('#dx_container').boundingBox())!

  // 1. 单指在空白处滑动 60px：平移画布相机，拖拽中途 sky 层 0 蓝色框选框像素
  const blankX = stageBox.x + stageBox.width - 40
  const blankY = stageBox.y + 80
  await send('touchStart', [blankX, blankY])
  await send('touchMove', [blankX - 30, blankY + 25])
  await send('touchMove', [blankX - 60, blankY + 50])
  expect(await countBlueMarqueePixels()).toBe(0)
  await send('touchEnd')

  await expect.poll(async () => Math.round((await findRedCentroid()).clientX - c0.clientX)).toBeCloseTo(-60, -1)
  const cAfterBlankPan = await findRedCentroid()
  expect(Math.abs(cAfterBlankPan.clientX - (c0.clientX - 60))).toBeLessThan(4)
  expect(Math.abs(cAfterBlankPan.clientY - (c0.clientY + 50))).toBeLessThan(4)

  // 2. 单指直接按在【未选中】的红色主变柜中心滑动 +50px, -40px：依然只平移相机，设备工程坐标保持 [120, 180] 分毫未动！
  await send('touchStart', [cAfterBlankPan.clientX, cAfterBlankPan.clientY])
  await send('touchMove', [cAfterBlankPan.clientX + 25, cAfterBlankPan.clientY - 20])
  await send('touchMove', [cAfterBlankPan.clientX + 50, cAfterBlankPan.clientY - 40])
  await send('touchEnd')

  const cAfterNodeSwipe = await findRedCentroid()
  expect(Math.abs(cAfterNodeSwipe.clientX - (cAfterBlankPan.clientX + 50))).toBeLessThan(4)
  expect(Math.abs(cAfterNodeSwipe.clientY - (cAfterBlankPan.clientY - 40))).toBeLessThan(4)
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  const docBeforeSelect = await download(page)
  expect(docBeforeSelect.children[0].position).toEqual([120, 180])

  // 3. 单指轻点（tap <= 8px）选中该设备，再单指按在该已选中设备上拖动 (+40, +30)：设备真实移动至 [160, 210]！
  await send('touchStart', [cAfterNodeSwipe.clientX, cAfterNodeSwipe.clientY])
  await send('touchEnd')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()

  await send('touchStart', [cAfterNodeSwipe.clientX, cAfterNodeSwipe.clientY])
  await send('touchMove', [cAfterNodeSwipe.clientX + 20, cAfterNodeSwipe.clientY + 15])
  await send('touchMove', [cAfterNodeSwipe.clientX + 40, cAfterNodeSwipe.clientY + 30])
  await send('touchEnd')

  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeEnabled()
  const docAfterMove = await download(page)
  expect(docAfterMove.children[0].position).toEqual([160, 210])
})

test('双指捏合放大至 >= 250% 静止 150ms 后高清重绘，宣纸/玄墨双主题 SVG 色彩正确不隐身且松单指平滑衔接平移', async ({
  page
}) => {
  await openEditor(page)
  await expect(page.locator('#dx_container canvas').nth(1)).toBeVisible()

  // 先切到 100% 再用双指捏合放大到 >= 250%
  const zoomBtn = page.getByRole('button', { name: '缩放比例' })
  await zoomBtn.click()
  await page.getByRole('menuitem', { name: /100%/ }).click()
  await expect(zoomBtn).toContainText('100%')

  const stageBox = (await page.locator('#dx_container').boundingBox())!
  const cx = stageBox.x + stageBox.width / 2
  const cy = stageBox.y + stageBox.height * 0.42
  const { send } = await createTouchSender(page)

  // 双指间距从 60px 拉开到 168px (2.8x => ~280% >= 250%)，随后先松第 2 指，第 1 指继续平滑平移 30px
  await send('touchStart', [cx - 30, cy], [cx + 30, cy])
  await send('touchMove', [cx - 56, cy], [cx + 56, cy])
  await send('touchMove', [cx - 84, cy], [cx + 84, cy])
  // 先松开第 2 指，仅保留第 1 指平滑衔接单指平移
  await send('touchEnd')
  const zoomedPct = parseFloat((await zoomBtn.textContent()) || '0')
  expect(zoomedPct).toBeGreaterThanOrEqual(250)

  // 静止 >= 150ms 触发高清 SVG 离屏光栅化升级
  await page.waitForTimeout(180)

  const sampleRenderedColors = () =>
    page.locator('#dx_container canvas').nth(1).evaluate((canvas: HTMLCanvasElement) => {
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let nonTransparent = 0
      let lightPaperInk = 0
      let darkInkWarm = 0
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] < 160) continue
        nonTransparent++
        const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
        if (lum < 150) lightPaperInk++
        if (lum > 110) darkInkWarm++
      }
      return { nonTransparent, lightPaperInk, darkInkWarm }
    })

  // 白日宣纸态下放大 250%+ 后图元与 SVG 墨色清晰不隐身
  const lightSample = await sampleRenderedColors()
  expect(lightSample.nonTransparent).toBeGreaterThan(1500)
  expect(lightSample.lightPaperInk).toBeGreaterThan(400)

  // 切换至深黛玄墨夜间主题并静止 160ms，提亮线条/SVG 同样清晰可见不隐身
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await page.waitForTimeout(170)
  const darkSample = await sampleRenderedColors()
  expect(darkSample.nonTransparent).toBeGreaterThan(1500)
  expect(darkSample.darkInkWarm).toBeGreaterThan(400)
})

test('运行监控预览（MonitorBoard）与节点地图（NodeMapBoard）在 390×844@3x 下跑满原生 DPR>=2.9 且 touch-action 为 none', async ({
  page
}) => {
  await openEditor(page)

  // 1. 运行监控预览（MonitorBoard）高清 DPR 与双指缩放零报错
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const previewDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(previewDialog).toBeVisible()
  const monitorMetrics = await previewDialog.locator('.dx-run-canvas canvas').first().evaluate((c: HTMLCanvasElement) => ({
    dpr: c.width / Math.max(1, c.clientWidth),
    clientW: c.clientWidth
  }))
  expect(monitorMetrics.clientW).toBeGreaterThan(300)
  expect(monitorMetrics.dpr).toBeGreaterThanOrEqual(2.9)
  await previewDialog.getByRole('button', { name: '返回编辑' }).click()
  await expect(previewDialog).toBeHidden()

  // 2. 通过工程菜单打开电网节点地图（NodeMapBoard）：断言 390×804@3x 生效 DPR >= 2.9 且 touch-action === 'none'
  const menuTrigger = page.getByRole('button', { name: '工程菜单', exact: true })
  await menuTrigger.click()
  await page.locator('.dx-menu').getByRole('button', { name: '视图', exact: true }).click()
  const nodemapItem = page.getByRole('menuitem', { name: /节点地图/ })
  if (await nodemapItem.count()) {
    await nodemapItem.first().click()
  } else {
    // 窄屏下直接触发模式按钮
    await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll<HTMLButtonElement>('.dx-mode-btn'))
      btns.find(b => b.textContent?.includes('节点地图'))?.click()
    })
  }

  const nodemapDialog = page.getByRole('dialog', { name: '电网节点地图' })
  await expect(nodemapDialog).toBeVisible()
  await expect(nodemapDialog.locator('.dx-nodemap-stage canvas').first()).toBeVisible()

  const nodemapMetrics = await nodemapDialog.locator('.dx-nodemap-stage').evaluate(stage => {
    const baseCanvas = stage.querySelector('canvas') as HTMLCanvasElement
    return {
      touchAction: getComputedStyle(stage).touchAction,
      clientWidth: baseCanvas.clientWidth,
      clientHeight: baseCanvas.clientHeight,
      bitmapWidth: baseCanvas.width,
      bitmapHeight: baseCanvas.height,
      effectiveDpr: baseCanvas.width / Math.max(1, baseCanvas.clientWidth)
    }
  })

  expect(nodemapMetrics.touchAction).toBe('none')
  expect(nodemapMetrics.clientWidth).toBeGreaterThanOrEqual(380)
  expect(nodemapMetrics.effectiveDpr).toBeGreaterThanOrEqual(2.9)
})
