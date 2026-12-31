import { download, expect, load, openEditor, test, type Page } from './fixtures'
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

test('阶段 T2：移动端三入口活跃 backdrop-filter 清零、首屏窄屏抽屉懒挂载、全屏预览隐藏底层画布及图元异步解码（0 报错）', async ({
  page
}) => {
  const errors = attachZeroErrorGuard(page)

  const countActiveBackdropFilters = () =>
    page.evaluate(() => {
      let count = 0
      for (const el of document.querySelectorAll('*')) {
        const cs = getComputedStyle(el)
        if (cs.display === 'none' || cs.visibility === 'hidden') continue
        const bf = cs.backdropFilter || (cs as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter
        if (bf && bf !== 'none') count++
      }
      return count
    })

  // 1. 编辑态入口 (/)：窄屏首屏未展开左右抽屉前懒挂载（0 内部面板树），且全页 0 backdrop-filter
  await openEditor(page)
  await expect(page.locator('#dx_container canvas').nth(1)).toBeVisible()
  expect(await countActiveBackdropFilters()).toBe(0)

  const lazyStateBeforeExpand = await page.evaluate(() => ({
    leftChildren: document.querySelector('.dx-library-side')?.childElementCount ?? -1,
    rightChildren: document.querySelector('.dx-property-side')?.childElementCount ?? -1,
    domTotal: document.querySelectorAll('*').length
  }))
  expect(lazyStateBeforeExpand.leftChildren).toBe(0)
  expect(lazyStateBeforeExpand.rightChildren).toBe(0)
  expect(lazyStateBeforeExpand.domTotal).toBeLessThan(700)

  // 展开图元库抽屉：立刻挂载且所有内置/自定义图元 <img> 均启用 decoding="async" + loading="lazy"
  await page.getByRole('button', { name: '图元库', exact: true }).click()
  await expect(page.locator('.dx-library-side')).toBeVisible()
  const imgDecodingAudit = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.dx-library-side img'))
    return {
      total: imgs.length,
      allAsyncLazy: imgs.every(
        img => img.getAttribute('decoding') === 'async' && img.getAttribute('loading') === 'lazy'
      )
    }
  })
  expect(imgDecodingAudit.total).toBeGreaterThan(20)
  expect(imgDecodingAudit.allAsyncLazy).toBe(true)

  // 2. 打开全屏运行预览：底层 .dx-workbench 切换为 visibility: hidden（跳过底层 3 层 Canvas 合成），关闭后恢复 visible
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const previewDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(previewDialog).toBeVisible()
  expect(
    await page.locator('.dx-workbench').evaluate(el => getComputedStyle(el).visibility)
  ).toBe('hidden')
  expect(await countActiveBackdropFilters()).toBe(0)

  await previewDialog.getByRole('button', { name: '返回编辑' }).click()
  await expect(previewDialog).toBeHidden()
  expect(
    await page.locator('.dx-workbench').evaluate(el => getComputedStyle(el).visibility)
  ).toBe('visible')

  // 3. 独立监控态 Viewer (?mode=viewer#chengjiang) 活跃 backdrop-filter === 0
  await page.goto('./?mode=viewer#chengjiang')
  await expect(page.locator('.dx-run-canvas canvas')).toBeVisible()
  expect(await countActiveBackdropFilters()).toBe(0)

  // 4. 电网节点地图态 (?mode=nodemap) 活跃 backdrop-filter === 0
  await page.goto('./?mode=nodemap')
  await expect(page.locator('.dx-nm-source-tag')).toContainText(/脱敏合成网架/)
  expect(await countActiveBackdropFilters()).toBe(0)

  expect(errors).toEqual([])
})

test('阶段 T2：1200 设备 / 3600 测点大型工程下轻量引用快照、PointsPanel 50 行分页与按需 Popconfirm 删除全链路正常（0 报错）', async ({
  page
}) => {
  const errors = attachZeroErrorGuard(page)
  await openEditor(page)

  const pad = (n: number) => String(n).padStart(4, '0')
  const entities = Array.from({ length: 1200 }, (_, idx) => {
    const i = idx + 1
    return {
      id: `ent-${pad(i)}`,
      code: `DEV-${pad(i)}`,
      name: `${i}# 馈线断路器`,
      kind: '断路器',
      voltage: '10kV',
      location: `${Math.ceil(i / 50)}# 配电室`
    }
  })
  const points = entities.flatMap((ent, idx) => {
    const i = idx + 1
    return (['amps', 'volt', 'closed'] as const).map((suffix, j) => ({
      id: `pt-${pad(i)}-${suffix}`,
      entityId: ent.id,
      sourceId: 'sim-1',
      name: `${ent.code} ${j === 0 ? 'A相电流' : j === 1 ? '母线电压' : '开关位置'}`,
      key: `dev${pad(i)}.${suffix}`,
      type: (j === 2 ? 'boolean' : 'number') as 'boolean' | 'number',
      unit: j === 0 ? 'A' : j === 1 ? 'kV' : '',
      precision: j === 2 ? 0 : 1,
      trueText: '合闸',
      falseText: '分闸',
      simulation:
        j === 2
          ? { mode: 'toggle' as const, value: true, amplitude: 0, periodSec: 20 }
          : { mode: 'sine' as const, value: 100, amplitude: 5, periodSec: 20 }
    }))
  })

  await load(page, {
    schemaVersion: 2,
    project: {
      name: '3600测点台账轻量化验证',
      description: '',
      background: '#F6F9FD',
      sources: [{ id: 'sim-1', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }],
      entities,
      points
    },
    children: []
  })
  await expect(page.locator('.dx-project-title')).toContainText('3600测点台账轻量化验证')

  await page.getByRole('button', { name: /数据台账|数据管理/ }).first().click()
  const manager = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(manager).toBeVisible()

  await manager.getByRole('tab', { name: /测点点表/ }).click()
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toContainText('3600')
  await expect(manager.locator('tbody tr')).toHaveCount(50)
  const pointPager = manager.locator('.dx-data-manager__pagination')
  await expect(pointPager).toBeVisible()
  await expect(pointPager).toContainText('共 3600 条')

  // 验证首屏未点击删除时页面 0 个常驻 .ant-popover DOM，点击单行删除按钮后按需弹出 Popconfirm 并成功删除
  await expect(page.locator('.ant-popover')).toHaveCount(0)
  const pointSearch = manager.getByPlaceholder('检索点名 / 路径 / 单位')
  await pointSearch.fill('dev1198.closed')
  await expect(manager.locator('tbody tr')).toHaveCount(1)
  await manager.getByRole('button', { name: /删除测点 DEV-1198 开关位置/ }).click()
  await page.locator('.ant-popover').getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByText('已删除测点「DEV-1198 开关位置」')).toBeVisible()
  await expect(manager.getByRole('tab', { name: /测点点表/ })).toContainText('3599')

  await manager.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(manager).toHaveCount(0)
  expect(errors).toEqual([])
})

test('红队复审回归：RightPanel 保持打开跨图元换选自动复位「保持宽高比」，修改矩形 B 宽度绝不改写其高度（0 报错）', async ({
  page
}) => {
  const errors = attachZeroErrorGuard(page)
  await openEditor(page)

  const project = emptyProject('宽高比隔离验证工程')
  await load(page, {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Rect',
        uuid: 'rect-a',
        name: '矩形A',
        position: [8, 60],
        width: 80,
        height: 40,
        style: { fillStyle: '#C9362B' }
      },
      {
        tag: 'Rect',
        uuid: 'rect-b',
        name: '矩形B',
        position: [8, 180],
        width: 50,
        height: 90,
        style: { fillStyle: '#2C5E58' }
      }
    ]
  })

  // 先打开右侧属性面板并全程保持打开（触发窄屏自动避让居中，且全程不卸载 <RightPanel>）
  await page.getByRole('button', { name: '属性面板', exact: true }).click()
  const inspector = page.locator('.dx-property-side')
  await expect(inspector).toBeVisible()

  const getExposedRectCenter = (targetFill: 'red' | 'green') =>
    page.locator('#dx_container canvas').nth(1).evaluate(async (canvas: HTMLCanvasElement, kind) => {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const rect = canvas.getBoundingClientRect()
      const sideLeft = document.querySelector('.dx-property-side')?.getBoundingClientRect().left ?? rect.right
      const maxExposedCanvasX = Math.floor((sideLeft - rect.left - 4) * (canvas.width / Math.max(1, rect.width)))
      const dpr = canvas.width / Math.max(1, rect.width)
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let sumX = 0
      let sumY = 0
      let count = 0
      const scanW = Math.min(canvas.width, Math.max(1, maxExposedCanvasX))
      for (let y = 0; y < canvas.height; y += 2) {
        for (let x = 0; x < scanW; x += 2) {
          const i = (y * canvas.width + x) * 4
          if (data[i + 3] < 200) continue
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          const match = kind === 'red' ? r > 165 && g < 85 && b < 75 : g > 70 && r < 70 && b > 60 && b < 120
          if (match) {
            sumX += x
            sumY += y
            count++
          }
        }
      }
      return {
        count,
        x: Math.round(rect.left + sumX / Math.max(1, count) / dpr),
        y: Math.round(rect.top + sumY / Math.max(1, count) / dpr)
      }
    }, targetFill)

  await expect.poll(async () => (await getExposedRectCenter('red')).count).toBeGreaterThan(20)
  await expect.poll(async () => (await getExposedRectCenter('green')).count).toBeGreaterThan(20)
  const clickAPt = await getExposedRectCenter('red')
  const clickBPt = await getExposedRectCenter('green')
  expect(
    await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#dx_container')), [clickAPt.x, clickAPt.y])
  ).toBe(true)
  expect(
    await page.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('#dx_container')), [clickBPt.x, clickBPt.y])
  ).toBe(true)

  // 1. 选中矩形 A (80×40) 并勾选「保持宽高比」
  await page.touchscreen.tap(clickAPt.x, clickAPt.y)
  await expect(inspector.locator('.dx-inspector-hero-title')).toHaveText('矩形A')
  const lockCheckbox = inspector.getByRole('checkbox', { name: '保持宽高比' })
  await expect(lockCheckbox).not.toBeChecked()
  await lockCheckbox.check()
  await expect(lockCheckbox).toBeChecked()

  // 2. 属性面板保持打开，直接点击左侧裸露画布改选矩形 B (50×90) -> 断言复选框已自动恢复未勾选
  await page.touchscreen.tap(clickBPt.x, clickBPt.y)
  await expect(inspector.locator('.dx-inspector-hero-title')).toHaveText('矩形B')
  await expect(lockCheckbox).not.toBeChecked()

  // 3. 将矩形 B 宽度改为 70 -> 断言高度仍为 90（绝不被按比例改写为 126）
  const widthInput = inspector.getByRole('spinbutton', { name: '宽度' })
  const heightInput = inspector.getByRole('spinbutton', { name: '高度' })
  await expect(widthInput).toHaveValue('50')
  await expect(heightInput).toHaveValue('90')

  await widthInput.fill('70')
  await widthInput.press('Enter')

  await expect(widthInput).toHaveValue('70')
  await expect(heightInput).toHaveValue('90')

  const saved = await download(page)
  const savedB = saved.children.find((item: { uuid?: string }) => item.uuid === 'rect-b')
  expect(savedB).toMatchObject({ uuid: 'rect-b', width: 70, height: 90 })
  expect(errors).toEqual([])
})
