import { createBinding, createPoint, emptyProject } from '../src/monitor/model'
import { test, expect, blank, download, load, type Page } from './fixtures'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const stage = (page: Page) => page.locator('#dx_container')

/** 统计 sky 覆盖层画布在 24px 标尺带以外的非透明像素数（用于检验选框、手柄与脉冲高亮是否彻底清零） */
async function countSkyOverlayInkOutsideRuler(page: Page): Promise<number> {
  return page.locator('#dx_container canvas').last().evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!
    const dpr = canvas.width / Math.max(1, canvas.clientWidth)
    const skip = Math.ceil(24 * dpr)
    if (canvas.width <= skip || canvas.height <= skip) return 0
    const w = canvas.width - skip
    const h = canvas.height - skip
    const data = ctx.getImageData(skip, skip, w, h).data
    let ink = 0
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 40) ink++
    }
    return ink
  })
}

test('DX-20261225-01: 隐藏组合父组或子图元立即清除覆盖层选框与脉冲高亮，且远端隐藏图元不拉偏适合窗口视野', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', err => pageErrors.push(err.message))

  await blank(page)

  const project = emptyProject('隐藏图元一致性验证')
  project.entities.push({
    id: 'ent-tr1',
    name: '主变断路器',
    code: 'QF101',
    kind: '断路器',
    voltage: '110 kV',
    location: '1号主变间隔'
  })
  await load(page, {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Group',
        uuid: 'bay-group',
        name: '1号主变间隔',
        children: [
          {
            tag: 'Rect',
            uuid: 'breaker-main',
            name: '主变断路器',
            position: [120, 140],
            width: 120,
            height: 80,
            style: { fillStyle: '#2563eb' },
            userData: { entityId: 'ent-tr1' }
          },
          {
            tag: 'Rect',
            uuid: 'far-hidden-child',
            name: '远端隐藏子图元',
            position: [18000, 14000],
            width: 300,
            height: 300,
            visible: false,
            style: { fillStyle: '#ef4444' }
          }
        ]
      },
      {
        tag: 'Rect',
        uuid: 'far-hidden-top',
        name: '远端隐藏顶层框',
        position: [-22000, -16000],
        width: 400,
        height: 400,
        visible: false,
        style: { fillStyle: '#10b981' }
      }
    ]
  })

  // 1. 远端顶层隐藏图元与可见组内的远端隐藏子图元均不得拉偏「适合窗口」缩放比例（仅适配 120x80 可见图元至上限 200%）
  await expect(btn(page, '缩放比例')).toContainText('200%')
  await btn(page, '适合窗口').click()
  await expect(btn(page, '缩放比例')).toContainText('200%')

  const locateMainBreaker = async () => {
    await page.keyboard.press('Control+f')
    const searchDialog = page.getByRole('dialog', { name: /设备与测点检索/ })
    await expect(searchDialog).toBeVisible()
    await searchDialog.getByRole('textbox', { name: '搜索设备或测点' }).fill('主变断路器')
    await searchDialog.getByRole('option').first().click()
    await expect(searchDialog).toBeHidden()
    await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
    await expect.poll(() => countSkyOverlayInkOutsideRuler(page)).toBeGreaterThan(120)
  }

  // 2a. 先定位组合内子图元「主变断路器」，在图层树直接隐藏该子图元 -> 选区与脉冲高亮立即清零
  await locateMainBreaker()
  await page.getByRole('button', { name: '图层', exact: true }).click()
  const childRow = page.locator('.dx-library-layer-row', { hasText: '主变断路器' })
  await expect(childRow).toBeVisible()
  await childRow.getByRole('button', { name: '隐藏', exact: true }).click()
  await expect(page.locator('.dx-status')).toContainText('未选择图形')
  await expect.poll(() => countSkyOverlayInkOutsideRuler(page)).toBe(0)
  await childRow.getByRole('button', { name: '显示', exact: true }).click()

  // 2b. 再次定位组合内子图元「主变断路器」，在左侧图层树隐藏父组「1号主变间隔」-> 选区清空，sky 层选框、手柄与脉冲高亮立即彻底消失
  await locateMainBreaker()
  const groupRow = page.locator('.dx-library-layer-row', { hasText: '1号主变间隔' })
  await expect(groupRow).toBeVisible()
  await groupRow.getByRole('button', { name: '隐藏', exact: true }).click()

  await expect(page.locator('.dx-status')).toContainText('未选择图形')
  await expect.poll(() => countSkyOverlayInkOutsideRuler(page)).toBe(0)

  // 隐藏后按 Delete 不会误删已隐藏图元；重新显示父组后图形完整存在
  await page.keyboard.press('Delete')
  await groupRow.getByRole('button', { name: '显示', exact: true }).click()
  const saved = await download(page)
  expect(saved.children).toHaveLength(2)
  expect(saved.children[0].children).toHaveLength(2)

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('DX-20261225-02: 网格吸附开启下拖动矩形右边中点手柄仅改宽度不改高度，且支持 Ctrl/⌘+Z 单步撤销还原', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', err => pageErrors.push(err.message))

  await blank(page)
  const canvas = stage(page)
  const area = (await canvas.boundingBox())!

  // 绘制 160x80 矩形（起点 150,150 -> 终点 310,230）并单击选中
  await btn(page, '矩形').click()
  await page.mouse.move(area.x + 150, area.y + 150)
  await page.mouse.down()
  await page.mouse.move(area.x + 310, area.y + 230)
  await page.mouse.up()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')

  await canvas.click({ position: { x: 230, y: 190 } })
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  const before = await download(page)
  expect(before.children[0]).toMatchObject({ position: [150, 150], width: 160, height: 80 })

  // 悬停上边中点 (230, 150) 显示 ns-resize，悬停右边中点 (310, 190) 显示 ew-resize
  await page.mouse.move(area.x + 230, area.y + 150)
  await expect(canvas).toHaveCSS('cursor', 'ns-resize')
  await page.mouse.move(area.x + 310, area.y + 190)
  await expect(canvas).toHaveCSS('cursor', 'ew-resize')

  // 拖动右边中点向右拉宽 +75px，同时故意在垂直方向大幅偏移 +52px -> 高度必须保持 80 纹丝不动
  await page.mouse.down()
  await page.mouse.move(area.x + 385, area.y + 242, { steps: 8 })
  await page.mouse.up()

  const after = await download(page)
  expect(after.children[0]).toMatchObject({ position: [150, 150], width: 235, height: 80 })

  // Ctrl+Z / ⌘Z 单步键盘撤销完整还原
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  expect(await download(page)).toEqual(before)

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

test('DX-20261225-02: 窄屏 (900×720) 展开右侧悬浮属性栏后全图适配与设备定位均避开悬浮栏遮挡', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.setViewportSize({ width: 900, height: 720 })
  await blank(page)

  const project = emptyProject('窄屏避让验证')
  project.entities.push({
    id: 'ent-right',
    name: '东侧主变柜',
    code: 'TR02',
    kind: '主变柜',
    voltage: '10 kV',
    location: '东母线'
  })
  project.points.push(
    createPoint('ent-right', 'sim', {
      id: 'pt-right',
      name: '主变负荷',
      key: 'tr02.mw',
      unit: 'MW',
      simulation: { mode: 'constant', value: 12, amplitude: 0, periodSec: 5 }
    })
  )

  await load(page, {
    schemaVersion: 2,
    project,
    children: [
      {
        tag: 'Rect',
        uuid: 'west-box',
        name: '西侧进线柜',
        position: [100, 220],
        width: 120,
        height: 80,
        style: { fillStyle: '#2563eb' }
      },
      {
        tag: 'Rect',
        uuid: 'east-target',
        name: '东侧主变柜',
        position: [620, 220],
        width: 120,
        height: 80,
        style: { fillStyle: '#dc2626' },
        userData: {
          entityId: 'ent-right',
          bindings: [createBinding('pt-right', 'color', { when: 'always', activeColor: '#dc2626' })]
        }
      }
    ]
  })

  // 1. 窄屏 900×720 下手动展开右侧悬浮属性栏（284px, position: absolute）并点击「适合窗口」
  const propToggle = btn(page, '属性面板')
  if ((await propToggle.getAttribute('aria-pressed')) !== 'true') {
    await propToggle.click()
  }
  const inspector = page.locator('.dx-property-side')
  await expect(inspector).toBeVisible()
  const inspectorPos = await inspector.evaluate(el => getComputedStyle(el).position)
  expect(inspectorPos).toBe('absolute')
  const inspectorBox = (await inspector.boundingBox())!
  expect(inspectorBox.width).toBeGreaterThanOrEqual(280)

  await btn(page, '适合窗口').click()

  // 采样内容层全部非透明图元像素的屏幕坐标范围，必须完整落在左标尺 (x > 20) 与右侧悬浮栏左边缘 (inspectorBox.x) 之间
  const fitSpan = await page.locator('#dx_container canvas').nth(1).evaluate((canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect()
    const dpr = canvas.width / Math.max(1, rect.width)
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    let minPx = Infinity
    let maxPx = -Infinity
    let count = 0
    for (let y = 0; y < canvas.height; y += 2) {
      for (let x = 0; x < canvas.width; x += 2) {
        const idx = (y * canvas.width + x) * 4
        if (data[idx + 3] > 120) {
          count++
          if (x < minPx) minPx = x
          if (x > maxPx) maxPx = x
        }
      }
    }
    return {
      count,
      minClientX: rect.left + minPx / dpr,
      maxClientX: rect.left + maxPx / dpr,
      stageLeft: rect.left
    }
  })
  expect(fitSpan.count).toBeGreaterThan(400)
  expect(fitSpan.minClientX).toBeGreaterThan(fitSpan.stageLeft + 20)
  expect(fitSpan.maxClientX).toBeLessThan(inspectorBox.x - 16)

  // 2. 先收起右侧属性面板，再通过检索定位已绑定的「东侧主变柜」（locate 会自动同时弹出右侧悬浮属性栏）
  await propToggle.click()
  await expect(inspector).toBeHidden()

  await page.keyboard.press('Control+f')
  const searchDialog = page.getByRole('dialog', { name: /设备与测点检索/ })
  await expect(searchDialog).toBeVisible()
  await searchDialog.getByRole('textbox', { name: '搜索设备或测点' }).fill('东侧主变柜')
  await searchDialog.getByRole('option').first().click()
  await expect(searchDialog).toBeHidden()
  await expect(inspector).toBeVisible()

  const newInspectorBox = (await inspector.boundingBox())!
  const redTarget = await page.locator('#dx_container canvas').nth(1).evaluate((canvas: HTMLCanvasElement) => {
    const rect = canvas.getBoundingClientRect()
    const dpr = canvas.width / Math.max(1, rect.width)
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    let minPx = Infinity
    let maxPx = -Infinity
    let minPy = Infinity
    let maxPy = -Infinity
    let redCount = 0
    for (let y = 0; y < canvas.height; y += 2) {
      for (let x = 0; x < canvas.width; x += 2) {
        const idx = (y * canvas.width + x) * 4
        if (data[idx + 3] > 180 && data[idx] > 180 && data[idx + 1] < 70 && data[idx + 2] < 70) {
          redCount++
          if (x < minPx) minPx = x
          if (x > maxPx) maxPx = x
          if (y < minPy) minPy = y
          if (y > maxPy) maxPy = y
        }
      }
    }
    const centerX = rect.left + (minPx + maxPx) / (2 * dpr)
    const centerY = rect.top + (minPy + maxPy) / (2 * dpr)
    const hitEl = Number.isFinite(centerX) && Number.isFinite(centerY)
      ? document.elementFromPoint(centerX, centerY)
      : null
    const containerEl = document.getElementById('dx_container')
    return {
      redCount,
      minClientX: rect.left + minPx / dpr,
      maxClientX: rect.left + maxPx / dpr,
      centerX,
      centerInCanvas: Boolean(hitEl && containerEl?.contains(hitEl))
    }
  })

  expect(redTarget.redCount).toBeGreaterThan(400)
  expect(redTarget.maxClientX).toBeLessThan(newInspectorBox.x - 16)
  expect(redTarget.centerInCanvas).toBe(true)

  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
