import { expect, load, openEditor, test, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true
})

type TouchPt = { id: number; x: number; y: number }

async function createCdpTouchController(page: Page) {
  const session = await page.context().newCDPSession(page)
  let nextFingerId = 10

  const dispatch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    points: TouchPt[]
  ) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(p => ({
        id: p.id,
        x: Math.round(p.x),
        y: Math.round(p.y)
      }))
    })

  /**
   * 在保持可选固定触点（如左手虎口占住顶栏 id=1, isPrimary=true）不松手的前提下，
   * 用另外两根手指（分配全新递增 id, isPrimary=false）在画布上执行真实多步双指张开或捏合。
   */
  const pinchWithHeldTouches = async (opts: {
    held?: TouchPt[]
    cx: number
    cy: number
    startHalfSpan: number
    endHalfSpan: number
    steps?: number
    vertical?: boolean
  }) => {
    const held = opts.held ?? []
    const steps = opts.steps ?? 6
    const idA = nextFingerId++
    const idB = nextFingerId++
    const makePair = (halfSpan: number): TouchPt[] =>
      opts.vertical
        ? [
            { id: idA, x: opts.cx, y: opts.cy - halfSpan },
            { id: idB, x: opts.cx, y: opts.cy + halfSpan }
          ]
        : [
            { id: idA, x: opts.cx - halfSpan, y: opts.cy },
            { id: idB, x: opts.cx + halfSpan, y: opts.cy }
          ]

    await dispatch('touchStart', [...held, ...makePair(opts.startHalfSpan)])
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const span = opts.startHalfSpan + (opts.endHalfSpan - opts.startHalfSpan) * t
      await dispatch('touchMove', [...held, ...makePair(span)])
    }
    // CDP Input.dispatchTouchEvent 的 touchEnd 非空数组表示「本次抬起释放的触点列表」，不在列表中的 held 触点自动保留在屏幕上
    const endPair = makePair(opts.endHalfSpan)
    await dispatch('touchEnd', held.length > 0 ? endPair : [])
  }

  return { session, dispatch, pinchWithHeldTouches }
}

function attachZeroErrorGuard(page: Page) {
  const errors: string[] = []
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  page.on('pageerror', err => {
    errors.push(`pageerror: ${err.message || String(err)}`)
  })
  return errors
}

function parsePercentText(raw: string | null): number {
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(raw ?? '')
  return m ? Number(m[1]) : Number.NaN
}

test('场景 A & D：左手虎口按住顶栏占走 isPrimary=true 后，右手在预览态、Viewer 态与节点地图双指张开/捏合均 100% 生效（预览/Viewer 放大 >2.5x、缩小 <0.12x，0 报错）', async ({
  page
}) => {
  const errors = attachZeroErrorGuard(page)
  const touch = await createCdpTouchController(page)

  // --- 1. 编辑态进入运行预览（澄江 110kV 枢纽站 247 图元） ---
  await openEditor(page)
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const previewDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(previewDialog).toBeVisible()
  const previewCanvas = previewDialog.locator('.dx-run-canvas canvas')
  await expect(previewCanvas).toBeVisible()

  const previewZoomOut = previewDialog.locator('.dx-map-controls output')
  const initialPreviewPct = parsePercentText(await previewZoomOut.textContent())
  expect(initialPreviewPct).toBeGreaterThanOrEqual(12)
  expect(initialPreviewPct).toBeLessThanOrEqual(30)

  // 记录画布实际收到的 touch pointerdown 是否均为非 primary (isPrimary === false)
  await previewCanvas.evaluate(el => {
    ;(window as unknown as { __nonPrimaryTouchCount?: number }).__nonPrimaryTouchCount = 0
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !e.isPrimary) {
        ;(window as unknown as { __nonPrimaryTouchCount: number }).__nonPrimaryTouchCount++
      }
    })
  })

  // 左手虎口 id=1 落在顶栏左上角 (16, 16)（非画布区），占走全局 isPrimary=true
  const palm: TouchPt = { id: 1, x: 16, y: 16 }
  const hitOnCanvas = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.dx-run-canvas')),
    [palm.x, palm.y]
  )
  expect(hitOnCanvas).toBe(false)
  await touch.dispatch('touchStart', [palm])

  const pBox = (await previewCanvas.boundingBox())!
  const pcx = pBox.x + pBox.width / 2
  const pcy = pBox.y + pBox.height / 2

  // 右手竖向双指张开（间距 20px -> 400px，20x 放大），打破旧 0.80x (80%) 上限放大至 > 250% (> 2.5x)
  for (let round = 0; round < 2; round++) {
    await touch.pinchWithHeldTouches({
      held: [palm],
      cx: pcx,
      cy: pcy,
      startHalfSpan: 10,
      endHalfSpan: Math.min(200, Math.floor(pBox.height * 0.44)),
      steps: 8,
      vertical: true
    })
  }
  const nonPrimaryCount = await page.evaluate(
    () => (window as unknown as { __nonPrimaryTouchCount?: number }).__nonPrimaryTouchCount ?? 0
  )
  expect(nonPrimaryCount).toBeGreaterThanOrEqual(2)

  const expandedPreviewPct = parsePercentText(await previewZoomOut.textContent())
  expect(expandedPreviewPct).toBeGreaterThan(250)

  // 保持左手仍按在顶栏，右手竖向双指捏合缩小至 < 12% (< 0.12x)
  const shrinkStartSpan = Math.min(220, Math.floor(pBox.height * 0.45))
  for (let round = 0; round < 2; round++) {
    await touch.pinchWithHeldTouches({
      held: [palm],
      cx: pcx,
      cy: pcy,
      startHalfSpan: shrinkStartSpan,
      endHalfSpan: 5,
      steps: 8,
      vertical: true
    })
  }
  const shrunkPreviewPct = parsePercentText(await previewZoomOut.textContent())
  expect(shrunkPreviewPct).toBeLessThan(12)
  await touch.dispatch('touchEnd', [])

  // --- 2. 独立监控态 Viewer (?mode=viewer#chengjiang) ---
  await page.goto('./?mode=viewer#chengjiang')
  const viewerCanvas = page.locator('.dx-run-canvas canvas')
  await expect(viewerCanvas).toBeVisible()
  const viewerZoomOut = page.locator('.dx-map-controls output')
  await expect(viewerZoomOut).toHaveText(/\d+%/)

  await touch.dispatch('touchStart', [palm])
  const vBox = (await viewerCanvas.boundingBox())!
  const vcx = vBox.x + vBox.width / 2
  const vcy = vBox.y + vBox.height / 2
  const vMaxSpan = Math.min(210, Math.floor(vBox.height * 0.45))

  for (let round = 0; round < 2; round++) {
    await touch.pinchWithHeldTouches({
      held: [palm],
      cx: vcx,
      cy: vcy,
      startHalfSpan: 10,
      endHalfSpan: vMaxSpan,
      steps: 8,
      vertical: true
    })
  }
  expect(parsePercentText(await viewerZoomOut.textContent())).toBeGreaterThan(250)

  for (let round = 0; round < 2; round++) {
    await touch.pinchWithHeldTouches({
      held: [palm],
      cx: vcx,
      cy: vcy,
      startHalfSpan: vMaxSpan,
      endHalfSpan: 5,
      steps: 8,
      vertical: true
    })
  }
  expect(parsePercentText(await viewerZoomOut.textContent())).toBeLessThan(12)
  await touch.dispatch('touchEnd', [])

  // --- 3. 电网节点地图态 (?mode=nodemap) ---
  await page.goto('./?mode=nodemap')
  await expect(page.locator('.dx-nm-source-tag')).toContainText(/脱敏合成网架/)
  const nmStage = page.locator('.dx-nodemap-stage')
  await expect(nmStage.locator('canvas').first()).toBeVisible()

  const readNodeMapZoom = () =>
    page.evaluate(
      () =>
        (window as unknown as { __dxNodeMapBoard?: { camera: { zoom: number } } }).__dxNodeMapBoard
          ?.camera.zoom ?? Number.NaN
    )
  const nmZoom0 = await readNodeMapZoom()
  expect(Number.isFinite(nmZoom0)).toBe(true)

  await touch.dispatch('touchStart', [palm])
  const nBox = (await nmStage.boundingBox())!
  const ncx = nBox.x + nBox.width / 2
  const ncy = nBox.y + nBox.height / 2

  await touch.pinchWithHeldTouches({
    held: [palm],
    cx: ncx,
    cy: ncy,
    startHalfSpan: 24,
    endHalfSpan: 160,
    steps: 6,
    vertical: true
  })
  const nmZoomExpanded = await readNodeMapZoom()
  expect(nmZoomExpanded).toBeGreaterThan(nmZoom0 * 2.2)

  await touch.pinchWithHeldTouches({
    held: [palm],
    cx: ncx,
    cy: ncy,
    startHalfSpan: 200,
    endHalfSpan: 12,
    steps: 8,
    vertical: true
  })
  const nmZoomShrunk = await readNodeMapZoom()
  expect(nmZoomShrunk).toBeLessThan(nmZoom0 * 0.8)
  await touch.dispatch('touchEnd', [])

  expect(errors).toEqual([])
})

test('场景 B & D：窄屏预览点击设备弹出 .dx-live 紧凑矮栏（<=130px），上方画布不遮挡可直接双指缩放，点「详情」展开、双指落画布自动缩回矮栏', async ({
  page
}) => {
  const errors = attachZeroErrorGuard(page)
  const touch = await createCdpTouchController(page)

  await openEditor(page)
  const project = emptyProject('窄屏矮栏防遮挡变电站')
  project.entities.push({
    id: 'ent-tr1',
    code: '1TM',
    name: '1号主变进线柜',
    kind: '变压器',
    voltage: '110kV',
    location: '主变室'
  })
  project.points.push({
    id: 'pt-tr1-p',
    name: '主变有功功率',
    entityId: 'ent-tr1',
    sourceId: project.sources[0].id,
    key: 'tr1.p',
    type: 'number',
    unit: 'MW',
    precision: 1,
    trueText: '',
    falseText: '',
    simulation: { mode: 'constant', value: 64.5, amplitude: 0, periodSec: 10 }
  })
  await load(page, {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Rect',
        uuid: 'cab-tr1',
        name: '1号主变柜图形',
        width: 80,
        height: 80,
        position: [0, 0],
        style: { fillStyle: '#C9362B' },
        userData: { entityId: 'ent-tr1' }
      }
    ]
  })
  await expect(page.locator('.dx-project-title')).toContainText('窄屏矮栏防遮挡变电站')

  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const previewDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(previewDialog).toBeVisible()
  const canvas = previewDialog.locator('.dx-run-canvas canvas')
  await expect(canvas).toBeVisible()
  const zoomOutput = previewDialog.locator('.dx-map-controls output')
  await expect(zoomOutput).toHaveText('250%')

  const cBox = (await canvas.boundingBox())!
  const cx = Math.round(cBox.x + cBox.width / 2)
  const cy = Math.round(cBox.y + cBox.height / 2)

  // 1. 点击画布中央设备 -> 弹出底部 .dx-live 紧凑矮栏（高度 <= 130px），保留设备名与核心数值
  await page.touchscreen.tap(cx, cy)
  const liveSheet = previewDialog.locator('.dx-live')
  await expect(liveSheet).toBeVisible()
  await expect(liveSheet).toContainText('1号主变进线柜')
  await expect(liveSheet).toContainText('64.5 MW')

  const peekBox = (await liveSheet.boundingBox())!
  expect(peekBox.height).toBeLessThanOrEqual(130)
  await expect(liveSheet).toHaveClass(/is-sheet-peek/)

  // 2. 上方 >80% 画布裸露不被遮挡，直接在上方画布双指张开缩放立即生效
  const upperY = Math.round(cBox.y + cBox.height * 0.35)
  const upperExposed = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.dx-run-canvas')),
    [cx, upperY]
  )
  expect(upperExposed).toBe(true)

  const zoomBefore = parsePercentText(await zoomOutput.textContent())
  await touch.pinchWithHeldTouches({
    cx,
    cy: upperY,
    startHalfSpan: 35,
    endHalfSpan: 105,
    steps: 5
  })
  const zoomAfterPeekPinch = parsePercentText(await zoomOutput.textContent())
  expect(zoomAfterPeekPinch).toBeGreaterThan(zoomBefore * 1.4)

  // 3. 点击矮栏「详情 ▲」按钮展开完整高抽屉
  const toggleBtn = liveSheet.getByTestId('live-sheet-toggle')
  await expect(toggleBtn).toContainText('详情')
  await toggleBtn.click()
  await expect(liveSheet).toHaveClass(/is-sheet-expanded/)
  const expandedBox = (await liveSheet.boundingBox())!
  expect(expandedBox.height).toBeGreaterThan(260)

  // 4. 在上方露出的画布区域落下双指开始缩放 -> 高抽屉自动缩回紧凑矮栏 (<= 130px) 且缩放继续生效
  const topCanvasY = Math.round(cBox.y + 70)
  const topExposed = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('.dx-run-canvas')),
    [cx, topCanvasY]
  )
  expect(topExposed).toBe(true)
  await touch.pinchWithHeldTouches({
    cx,
    cy: topCanvasY,
    startHalfSpan: 110,
    endHalfSpan: 45,
    steps: 5
  })

  await expect(liveSheet).toHaveClass(/is-sheet-peek/)
  const collapsedAgainBox = (await liveSheet.boundingBox())!
  expect(collapsedAgainBox.height).toBeLessThanOrEqual(130)
  const zoomAfterAutoCollapse = parsePercentText(await zoomOutput.textContent())
  expect(zoomAfterAutoCollapse).toBeLessThan(zoomAfterPeekPinch)

  expect(errors).toEqual([])
})

test('场景 C & D：编辑态窄屏打开侧栏后，双指落画布自动收起侧栏并正常完成双指缩放（0 报错）', async ({
  page
}) => {
  const errors = attachZeroErrorGuard(page)
  const touch = await createCdpTouchController(page)

  await openEditor(page)
  await expect(page.locator('#dx_container canvas').nth(1)).toBeVisible()

  // 1. 打开左侧图元库抽屉
  await page.getByRole('button', { name: '图元库', exact: true }).click()
  const leftSide = page.locator('.dx-library-side')
  await expect(leftSide).toBeVisible()

  const zoomBtn = page.getByRole('button', { name: '缩放比例' })
  const zoomBefore = parsePercentText(await zoomBtn.textContent())

  // 2. 在右侧未被抽屉覆盖的 #dx_container 画布区 (x=336) 竖向双指张开
  const exposedX = 336
  const exposedHit = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#dx_container')),
    [exposedX, 360]
  )
  expect(exposedHit).toBe(true)

  await touch.pinchWithHeldTouches({
    cx: exposedX,
    cy: 360,
    startHalfSpan: 40,
    endHalfSpan: 130,
    steps: 6,
    vertical: true
  })

  // 3. 断言左侧图元库抽屉已自动收起，且画布相机缩放比例显著增大
  await expect(leftSide).toBeHidden()
  const zoomAfter = parsePercentText(await zoomBtn.textContent())
  expect(zoomAfter).toBeGreaterThan(zoomBefore * 1.6)

  expect(errors).toEqual([])
})
