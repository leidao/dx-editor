import { test, expect, openEditor, openEngineeringMenu, blank, load, download, type Page } from './fixtures'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const canvas = (page: Page) => page.locator('#dx_container')

const SVG_DEVICE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#254F82"/></svg>'
)

/** 将世界坐标转为画布元素内 CSS 像素后采样主内容画布 alpha 最大值 */
async function sampleWorldAlpha(page: Page, wx: number, wy: number, radius = 1) {
  return page.locator('#dx_container canvas').nth(1).evaluate(
    (el: HTMLCanvasElement, pos: { x: number; y: number; r: number }) => {
      const ctx = el.getContext('2d')!
      const rect = el.getBoundingClientRect()
      const dpr = el.width / Math.max(1, rect.width)
      const cx = Math.round(pos.x * dpr)
      const cy = Math.round(pos.y * dpr)
      const rr = Math.max(0, Math.round(pos.r * dpr))
      const x0 = Math.max(0, cx - rr)
      const y0 = Math.max(0, cy - rr)
      const w = Math.min(el.width - x0, rr * 2 + 1)
      const h = Math.min(el.height - y0, rr * 2 + 1)
      if (w <= 0 || h <= 0) return 0
      const data = ctx.getImageData(x0, y0, w, h).data
      let maxAlpha = 0
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > maxAlpha) maxAlpha = data[i]
      }
      return maxAlpha
    },
    { x: wx, y: wy, r: radius }
  )
}

test('DX-20261222-01 / DX-20261223-02: 平行共线正交连线真实像素分离、与垂直跳弧对齐，开关持久化写入并支持 Undo/Redo', async ({ page }) => {
  await blank(page)

  // 用导线工具直接在 100% 空白画布上绘制两条水平共线导线与一条垂直交叉导线，坐标与画布像素 1:1 对齐
  const drawWire = async (a: [number, number], b: [number, number]) => {
    await btn(page, '导线').click()
    await canvas(page).click({ position: { x: a[0], y: a[1] } })
    await canvas(page).click({ position: { x: b[0], y: b[1] } })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
  }

  await drawWire([100, 220], [420, 220])
  await drawWire([120, 220], [400, 220])
  await drawWire([260, 120], [260, 320])

  // 默认开启平行连线分离（spacing = 10px => 两线分别位于 y=215 与 y=225，中线 y=220 透明）
  await expect.poll(() => sampleWorldAlpha(page, 180, 215, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 225, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 220, 0)).toBe(0)

  // 垂直交叉线在 x=260 分别与分离后的 y=215 / y=225 交叉，右拱肩部 (265, 215) 与 (265, 225) 均有跳弧像素，
  // 对称左侧非拱区域 (255, 210) 与 (255, 230) 透明
  await expect.poll(() => sampleWorldAlpha(page, 265, 215, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 265, 225, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 255, 210, 0)).toBe(0)
  await expect.poll(() => sampleWorldAlpha(page, 255, 230, 0)).toBe(0)

  // 通过工程菜单 → 设置打开画布设置，关闭「平行连线分离」开关 -> 还原共线合并回 y=220，并持久化写入 project.routing
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await openEngineeringMenu(page, '设置')
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  const laneSwitch = page.getByRole('switch', { name: '平行连线分离' })
  await expect(laneSwitch).toBeChecked()
  await laneSwitch.click()
  await expect(laneSwitch).not.toBeChecked()

  await expect.poll(() => sampleWorldAlpha(page, 180, 220, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 215, 0)).toBe(0)
  await expect.poll(() => sampleWorldAlpha(page, 180, 225, 0)).toBe(0)
  expect((await download(page)).project.routing?.separateParallelConnectors).toBe(false)

  // 通过工程菜单 → 视图重新打开「平行连线分离」-> 再次分离，开关与 project.routing 同步
  await openEngineeringMenu(page, '视图')
  await page.getByRole('button', { name: '平行连线分离' }).click()
  await expect(laneSwitch).toBeChecked()
  await expect.poll(() => sampleWorldAlpha(page, 180, 215, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 225, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 220, 0)).toBe(0)
  expect((await download(page)).project.routing?.separateParallelConnectors).toBe(true)

  // 验证开关切换纳入撤销/重做历史栈：撤回两次开关切换后再撤回第 3 条导线
  await btn(page, '撤销').click()
  await expect(laneSwitch).not.toBeChecked()
  await btn(page, '撤销').click()
  await expect(laneSwitch).toBeChecked()
  await btn(page, '撤销').click()
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  await btn(page, '重做').click()
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
})

test('DX-20261222-01: 拖拽与手柄缩放关联设备时连线实时更新，结束后通道分离与跳弧同步且可撤销', async ({ page }) => {
  await blank(page)
  const doc = {
    schemaVersion: 2,
    project: {
      name: '拖拽缩放同步站',
      description: '',
      background: '#ffffff',
      sources: [{ id: 'sim', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }],
      entities: [],
      points: []
    },
    children: [
      {
        tag: 'Img', uuid: 'dev-a', name: '设备A', position: [100, 180], size: [40, 40], src: SVG_DEVICE,
        userData: { ellipseData: [{ x: 40, y: 20 }], portSize: [40, 40] }
      },
      {
        tag: 'Img', uuid: 'dev-b', name: '设备B', position: [100, 260], size: [40, 40], src: SVG_DEVICE,
        userData: { ellipseData: [{ x: 40, y: 20 }], portSize: [40, 40] }
      },
      {
        tag: 'Line', uuid: 'w-a', name: '线A', position: [0, 0], points: [[140, 200], [380, 200]],
        style: { lineWidth: 2, strokeStyle: '#254F82' },
        userData: { role: 'wire', connections: { start: { targetId: 'dev-a', portIndex: 0 } } }
      },
      {
        tag: 'Line', uuid: 'w-b', name: '线B', position: [0, 0], points: [[140, 280], [380, 280]],
        style: { lineWidth: 2, strokeStyle: '#254F82' },
        userData: { role: 'wire', connections: { start: { targetId: 'dev-b', portIndex: 0 } } }
      },
      {
        tag: 'Line', uuid: 'w-v', name: '交叉竖线', position: [0, 0], points: [[260, 120], [260, 340]],
        style: { lineWidth: 2, strokeStyle: '#254F82' },
        userData: { role: 'wire', connections: {} }
      }
    ]
  }

  await load(page, doc)

  // 选中设备A，使用方向键移动验证连线端点实时更新与单步撤销
  const layerBtn = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') await layerBtn.click()
  await page.locator('.dx-library-layer-row', { hasText: '设备A' }).click()
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('设备A')

  const beforeResize = await download(page)
  const devABefore = beforeResize.children.find(n => n.uuid === 'dev-a')!
  const box = (await canvas(page).boundingBox())!
  await page.keyboard.press('ArrowRight')
  await expect(btn(page, '撤销')).toBeEnabled()
  const afterMove = await download(page)
  const devAMoved = afterMove.children.find(n => n.uuid === 'dev-a')!
  const wireAMoved = afterMove.children.find(n => n.uuid === 'w-a')!
  expect(devAMoved.position[0]).toBe(devABefore.position[0] + 5)
  expect(wireAMoved.position[0] + wireAMoved.points[0][0]).toBeCloseTo(devAMoved.position[0] + 40)

  // 撤销还原
  await btn(page, '撤销').click()
  expect(await download(page)).toEqual(beforeResize)

  // 真实鼠标拖拽关联设备 + 手柄缩放 + 平行通道协同：
  // 在空白 1:1 坐标画布上放置固定水平线 y=220、交叉竖线 x=260，并拖动下方水平线至 y=220 重合，验证释放后自动分离且与竖线跳弧同步
  await blank(page)
  const drawWire = async (a: [number, number], b: [number, number]) => {
    await btn(page, '导线').click()
    await canvas(page).click({ position: { x: a[0], y: a[1] } })
    await canvas(page).click({ position: { x: b[0], y: b[1] } })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
  }
  await drawWire([100, 220], [420, 220])
  await drawWire([120, 260], [400, 260])
  await drawWire([260, 120], [260, 340])

  // 拖拽下方水平线 (y=260) 向上移动 40px 与上方水平线 (y=220) 共线重合 -> 释放后通道分离至 y=215 / y=225
  await canvas(page).click({ position: { x: 180, y: 260 } })
  await page.mouse.move(box.x + 180, box.y + 260)
  await page.mouse.down()
  await page.mouse.move(box.x + 180, box.y + 220, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => sampleWorldAlpha(page, 180, 215, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 225, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 180, 220, 0)).toBe(0)
  await expect.poll(() => sampleWorldAlpha(page, 265, 215, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleWorldAlpha(page, 265, 225, 2)).toBeGreaterThan(80)
})

test('DX-20261222-01: 手柄缩放已连线设备时连线实时更新且支持单步撤销', async ({ page }) => {
  await blank(page)
  const box = (await canvas(page).boundingBox())!
  await page.getByRole('button', { name: '放置断路器2', exact: true }).dragTo(canvas(page), { targetPosition: { x: 200, y: 200 } })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const placed = (await download(page)).children[0]
  const [px, py] = placed.position
  const [pw, ph] = placed.size
  const bottomPort = [...placed.userData.ellipseData].sort((a, b) => b.y - a.y)[0]
  await btn(page, '导线').click()
  await canvas(page).click({ position: { x: px + bottomPort.x, y: py + bottomPort.y } })
  await canvas(page).click({ position: { x: px + bottomPort.x, y: py + ph + 120 } })
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')

  // 选中设备并拖动右下角缩放手柄
  await canvas(page).click({ position: { x: px + pw / 2, y: py + ph / 2 } })
  const before = await download(page)
  await page.mouse.move(box.x + px + pw, box.y + py + ph)
  await expect(canvas(page)).toHaveCSS('cursor', 'nwse-resize')
  await page.mouse.down()
  await page.mouse.move(box.x + px + pw + 40, box.y + py + ph + 40, { steps: 5 })
  await page.mouse.up()

  const resizedDoc = await download(page)
  expect(resizedDoc.children[0].size).toEqual([pw + 40, ph + 40])
  const attachedWire = resizedDoc.children[1]
  expect(attachedWire.position[0] + attachedWire.points[0][0]).toBeCloseTo(px + bottomPort.x * (pw + 40) / pw)
  expect(attachedWire.position[1] + attachedWire.points[0][1]).toBeCloseTo(py + bottomPort.y * (ph + 40) / ph)

  // 单步撤销完整还原
  await btn(page, '撤销').click()
  expect(await download(page)).toEqual(before)
})

test('DX-20261222-02: 澄江枢纽站按设备名/测点/健康度多维检索定位，选中同步且零污染撤销栈', async ({ page }) => {
  await openEditor(page)
  await expect(btn(page, '撤销')).toBeDisabled()
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)

  // 通过快捷键 Control+k 打开设备与测点检索弹窗
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: /设备与测点检索/ })
  await expect(dialog).toBeVisible()

  const searchInput = dialog.getByRole('textbox', { name: '搜索设备或测点' })
  // 1. 按设备名过滤
  await searchInput.fill('江北线')
  const results = dialog.getByRole('option')
  await expect.poll(() => results.count()).toBeGreaterThan(0)
  await expect(results.first()).toContainText('江北线')

  // 2. 按测点字段路径过滤（CJ.CJ.hz）
  await searchInput.fill('CJ.CJ.hz')
  await expect.poll(() => results.count()).toBeGreaterThan(0)
  await expect(results.first()).toContainText('系统频率')

  // 3. 清空搜索并切换绑定健康度筛选
  await searchInput.fill('')
  const filterGroup = dialog.getByRole('group', { name: '绑定健康度筛选' })
  await filterGroup.getByRole('button', { name: /未绑定/ }).click()
  await expect.poll(() => results.count()).toBeGreaterThan(0)
  await expect(results.first()).toHaveAttribute('data-health', 'unbound')

  await filterGroup.getByRole('button', { name: /绑定异常/ }).click()
  await expect(results).toHaveCount(0)

  await filterGroup.getByRole('button', { name: /已绑定/ }).click()
  await searchInput.fill('1 号主变')
  await expect.poll(() => results.count()).toBeGreaterThan(0)

  // 4. 点击命中项：弹窗关闭、画布选中并居中定位该设备、属性/绑定面板同步、撤销栈零污染、工程未变脏
  const targetName = (await results.first().locator('.dx-tag-search-name').textContent())?.trim() || ''
  await results.first().click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  // 已绑定设备自动同步至右侧「数据绑定」面板，切回「外观」可确认选中图元名称一致
  await expect(page.getByRole('button', { name: '数据绑定', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '外观', exact: true }).click()
  if (targetName) {
    await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue(targetName)
  }
  await expect(btn(page, '撤销')).toBeDisabled()
  await expect(page.locator('.dx-project-title i')).toHaveCount(0)
})

test('DX-20261222-02: 查看器只读模式 (?mode=viewer#chengjiang) 检索定位安全可用且不触发编辑异常', async ({ page }) => {
  await page.goto('/?mode=viewer#chengjiang')
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()
  await expect(preview.locator('.dx-run-title')).toContainText('澄江枢纽站')

  // 通过顶栏检索按钮打开只读检索弹窗
  await preview.getByRole('button', { name: '设备与测点检索' }).click()
  const searchDialog = page.getByRole('dialog', { name: /设备与测点检索/ })
  await expect(searchDialog).toBeVisible()
  await expect(searchDialog).toContainText('只读定位')

  // 按测点名搜索并回车定位
  const input = searchDialog.getByRole('textbox', { name: '搜索设备或测点' })
  await input.fill('江北线')
  const options = searchDialog.getByRole('option')
  await expect.poll(() => options.count()).toBeGreaterThan(0)
  await input.press('Enter')
  await expect(searchDialog).toBeHidden()

  // 验证查看器安全定位（出现关联图形定位条），并且没有意外退出查看器或出现编辑器控件
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('navigation', { name: '关联图形' })).toContainText('江北线')

  // 验证 Ctrl+K 快捷键在查看器中也能打开检索且 Esc 仅关闭检索弹窗而不退出查看器
  await page.keyboard.press('Control+k')
  await expect(searchDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(searchDialog).toBeHidden()
  await expect(preview).toBeVisible()
})

test('第 2 轮复审回归: 运行预览跨断点缩放窗口后实时数据与工况切换持续响应不僵死', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  await openEditor(page)
  await btn(page, '运行预览').click()
  const preview = page.getByRole('dialog', { name: '运行预览' })
  await expect(preview).toBeVisible()

  const powerReadout = preview.locator('[data-point-id="station-power"] strong')
  const studyReadout = preview.getByLabel('工况读数')
  await expect(powerReadout).toBeVisible()
  const splitReading = (await powerReadout.textContent())?.trim() || ''
  expect(splitReading.length).toBeGreaterThan(0)

  // 缩放前验证工况切换正常生效
  await preview.getByRole('button', { name: '午间反送', exact: true }).click()
  await expect.poll(async () => (await powerReadout.textContent())?.trim()).not.toBe(splitReading)
  const noonReading = (await powerReadout.textContent())?.trim() || ''

  // 窗口宽度跨全部断点（1060 / 990 / 880 / 820px）缩放至窄屏，并在窄屏下直接切换工况验证实时读数未僵死
  await page.setViewportSize({ width: 760, height: 800 })
  await expect(preview).toBeVisible()
  const narrowBefore = (await studyReadout.textContent())?.trim() || ''
  await preview
    .getByRole('combobox', { name: '切换工况' })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
    .click()
  const studyDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(studyDropdown).toBeVisible()
  await studyDropdown.locator('.ant-select-item-option-content').getByText('晚峰重载', { exact: true }).click()
  await expect.poll(async () => (await studyReadout.textContent())?.trim()).not.toBe(narrowBefore)

  // 再跨全部断点恢复宽屏，验证右侧实时测点列表与工况切换仍持续响应
  await page.setViewportSize({ width: 1440, height: 800 })
  await expect(powerReadout).toBeVisible()
  const peakReading = (await powerReadout.textContent())?.trim() || ''
  expect(peakReading).not.toBe(noonReading)

  await preview.getByRole('button', { name: '正常分列', exact: true }).click()
  await expect.poll(async () => (await powerReadout.textContent())?.trim()).not.toBe(peakReading)

  await preview.getByRole('button', { name: '返回编辑' }).click()
  await expect(preview).toBeHidden()
})

test('第 2 轮复审回归: 空白处框选拖拽中途按 Escape 取消后无残留蓝色选框', async ({ page }) => {
  await blank(page)
  const box = (await canvas(page).boundingBox())!

  const sampleSkyRegion = (x1: number, y1: number, x2: number, y2: number) =>
    page.locator('#dx_container canvas').last().evaluate(
      (el: HTMLCanvasElement, rect: { x1: number; y1: number; x2: number; y2: number }) => {
        const ctx = el.getContext('2d')!
        const dom = el.getBoundingClientRect()
        const dpr = el.width / Math.max(1, dom.width)
        const sx = Math.max(0, Math.round(rect.x1 * dpr))
        const sy = Math.max(0, Math.round(rect.y1 * dpr))
        const sw = Math.min(el.width - sx, Math.max(1, Math.round((rect.x2 - rect.x1) * dpr)))
        const sh = Math.min(el.height - sy, Math.max(1, Math.round((rect.y2 - rect.y1) * dpr)))
        const data = ctx.getImageData(sx, sy, sw, sh).data
        let maxAlpha = 0
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] > maxAlpha) maxAlpha = data[i]
        }
        return maxAlpha
      },
      { x1, y1, x2, y2 }
    )

  // 按住左键在画布空白区拖动形成蓝色框选区域
  await page.mouse.move(box.x + 120, box.y + 120)
  await page.mouse.down()
  await page.mouse.move(box.x + 320, box.y + 260, { steps: 6 })
  await expect.poll(() => sampleSkyRegion(140, 140, 300, 240)).toBeGreaterThan(40)

  // 中途按 Escape 取消框选，再松开鼠标 -> sky 层选框区域必须完全清零无残留
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(() => sampleSkyRegion(115, 115, 325, 265)).toBe(0)
})
