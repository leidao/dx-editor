import { test, expect, capture, openEngineeringMenu, station, download, load, type Page } from './fixtures'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function selectAntOption(page: Page, ariaLabel: string, optionLabel: string) {
  const selector = page
    .getByRole('combobox', { name: ariaLabel })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await selector.click()
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toBeVisible()
  await dropdown.locator('.ant-select-item-option-content').getByText(optionLabel, { exact: true }).click()
}
const signal = (page: Page, id: string) => page.locator('[data-point-id="' + id + '"]')
const panel = (page: Page) => page.getByRole('region', { name: '澄江站工况' })
const zoom = (page: Page) => page.locator('.dx-map-controls output').evaluate(el => parseFloat(el.textContent!))
const full = (page: Page) => button(page, '适合窗口').click()

const badgeArea = (page: Page) =>
  page
    .locator('.dx-run-canvas canvas')
    .first()
    .evaluate((canvas: HTMLCanvasElement) => {
      const px = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
      let total = 0
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] === 23 && px[i + 1] === 54 && px[i + 2] === 83 && px[i + 3] === 255) total++
      }
      return total
    })

async function example(page: Page) {
  await station(page)
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /澄江/ }).click()
  await expect(page.locator('.dx-project-title')).toContainText('澄江')
  await expect(page.locator('.dx-status')).toContainText('检查通过')
}

test('Chengjiang editor exports an actual station, follows a moved transformer and retains the local example on reopen', async ({
  page
}) => {
  await example(page)
  const gridSample = () =>
    page
      .locator('#dx_container canvas')
      .first()
      .evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
        let opaqueMax = 0
        let inkDots = 0
        let maxDotAlpha = 0
        for (let i = 0; i < pixels.length; i += 4) {
          const a = pixels[i + 3]
          if (a > 180 && !opaqueMax) opaqueMax = Math.max(pixels[i], pixels[i + 1], pixels[i + 2])
          if (a >= 30 && a <= 90 && Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 80) {
            inkDots++
            if (a > maxDotAlpha) maxDotAlpha = a
          }
        }
        return { opaqueMax, inkDots, maxDotAlpha }
      })
  const gridBrightness = async () => (await gridSample()).opaqueMax
  const paperGrid = await gridSample()
  expect(paperGrid.inkDots).toBeGreaterThan(200)
  expect(paperGrid.maxDotAlpha).toBeGreaterThanOrEqual(35)
  await capture(page, 'hub-design')
  const doc = await download(page)
  expect(doc.project.entities).toHaveLength(29)
  expect(doc.project.points).toHaveLength(91)
  expect(doc.children.filter(item => item.userData.role === 'busbar')).toHaveLength(6)
  const layerBtn = page.getByRole('button', { name: '图层', exact: true })
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') await layerBtn.click()
  await page.getByLabel('筛选图层').fill('1 号主变 · 三绕组')
  await page.locator('.dx-library-layer-row', { hasText: '1 号主变 · 三绕组' }).click()
  await page.keyboard.press('ArrowDown')
  const moved = await download(page)
  const node = (d: typeof doc, id: string) => d.children.find(n => n.uuid === id)!
  expect(node(moved, 't1').position[1]).toBe(node(doc, 't1').position[1] + 5)
  for (const id of ['q111-bottom', 'q301-top', 'q901-top']) {
    expect(node(moved, id)).not.toEqual(node(doc, id))
  }
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(doc)
  await load(page, { ...doc, project: { ...doc.project, name: '澄江导入复核' } })
  await expect(page.locator('.dx-project-title')).toContainText('澄江导入复核')
  await button(page, '运行预览').click()
  await expect(panel(page)).toBeVisible()
  await button(page, '母线转供').click()
  await expect(signal(page, 't1-lv').locator('strong')).toHaveText('分闸')
  await expect(signal(page, 't1-low').locator('strong')).toHaveText('0.0 MW')
  await button(page, '返回编辑').click()
  await expect(button(page, '撤销')).toBeDisabled()
  expect((await download(page)).children).toEqual(doc.children)
  // 关闭「画布跟随主题」后同时复核原深底 (#0C1D31) 与浅底 (#FFFFFF) 网格亮度自动切换，随后恢复默认开启
  await openEngineeringMenu(page, '设置')
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  const followSwitch = page.getByRole('switch', { name: '画布跟随主题' })
  await expect(followSwitch).toHaveAttribute('aria-checked', 'true')
  await followSwitch.click()
  await expect(followSwitch).toHaveAttribute('aria-checked', 'false')
  await expect.poll(gridBrightness).toBeGreaterThan(55)
  const darkGrid = await gridBrightness()
  expect(darkGrid).toBeGreaterThan(55)
  expect(darkGrid).toBeLessThan(150)
  await load(page, { ...doc, project: { ...doc.project, background: '#FFFFFF', name: '浅色网格复核' } })
  await expect(page.locator('.dx-project-title')).toContainText('浅色网格复核')
  await expect.poll(gridBrightness).toBeGreaterThan(190)
  expect(await gridBrightness()).toBeGreaterThan(190)
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.getByRole('switch', { name: '画布跟随主题' }).click()
  await expect(page.getByRole('switch', { name: '画布跟随主题' })).toHaveAttribute('aria-checked', 'true')
  // A hidden meter cannot replace a wire's quality warning.
  node(doc, 'label-q322-power').visible = false
  await load(page, { ...doc, project: { ...doc.project, name: '隐藏读数复核' } })
  await expect(page.locator('.dx-project-title')).toContainText('隐藏读数复核')
  await button(page, '运行预览').click()
  await button(page, '遥测中断').click()
  await expect.poll(() => badgeArea(page)).toBeGreaterThan(1000)
})

test('single-click local cases change measured power, position, quality and incidents while keeping the recorder open', async ({
  page
}) => {
  await page.setViewportSize({ width: 1600, height: 970 })
  const external: string[] = []
  await page.goto('./?mode=viewer')
  await expect(button(page, '运行澄江示例')).toBeVisible()
  // Start after the viewer shell (and Vite's development socket) has loaded.
  page.on('websocket', s => external.push(s.url()))
  page.on('request', req => {
    const target = new URL(req.url())
    if (target.protocol.startsWith('http') && target.origin !== new URL(page.url()).origin) external.push(target.origin)
  })
  await button(page, '运行澄江示例').click()
  await expect(page.locator('.dx-run-footer')).toContainText('91 / 91')
  await expect(page.locator('#dx_container')).toHaveCount(0)
  const active = (name: string) => button(page, name).click()
  const value = (id: string) => signal(page, id).locator('strong')
  const metric = panel(page).getByLabel('工况读数')
  await expect(value('station-power')).toContainText('MW')
  await capture(page, 'hub-run')
  await active('午间反送')
  await expect(value('station-power')).toHaveText(/^-/)
  await expect(metric).toHaveText(/全站净受电\s*-.*MW/)
  await expect(value('q101-power')).toHaveText(/^-/)
  await active('进线转供')
  await expect(value('q101-power')).toHaveText('0.0 MW')
  await expect(value('q101-closed')).toHaveText('分闸')
  await expect(value('q100-closed')).toHaveText('合闸')
  await expect(metric).toContainText('合闸')
  await active('晚峰重载')
  await expect(page.getByRole('button', { name: '1 告警' })).toBeVisible()
  await expect(metric).toHaveText(/1 号主变负载率\s*9\d.*%/)
  await page.getByRole('button', { name: '1 告警' }).click()
  await expect(page.locator('.dx-incident')).toContainText('负载率')
  await active('确认告警')
  await active('馈线跳闸')
  await expect(page.locator('.dx-incident')).toContainText('轨交牵引')
  await capture(page, 'hub-trip')
  await active('遥测中断')
  await expect(page.locator('.dx-incident')).toHaveCount(2)
  await expect(page.locator('.dx-run-footer')).toContainText('89 / 91')
  // The two inline offline labels must not be covered by duplicate wire badges.
  await capture(page, 'hub-offline')
  await expect.poll(() => badgeArea(page)).toBeLessThan(100)
  await active('正常分列')
  await active('已恢复')
  await expect(page.locator('.dx-incident')).toHaveCount(4)
  await expect(page.locator('.dx-incident').filter({ hasText: '负载率' })).toContainText('确认于')
  await active('实时数据')
  const z = await zoom(page)
  await selectAntOption(page, '分区查看', '全站统计')
  await expect.poll(() => zoom(page)).toBeGreaterThan(z * 1.5)
  await selectAntOption(page, '分区查看', '35 kV Ⅰ 段')
  await expect.poll(() => zoom(page)).toBeGreaterThan(z)
  await full(page)
  await expect.poll(() => zoom(page)).toBe(z)
  await active('返回选图')
  await active('运行澄江示例')
  await expect(button(page, '正常分列')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: '0 告警' })).toBeVisible()
  expect(external).toEqual([])
})

test('mobile bookmark zooms to a real point and can return to a clean project picker', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto('./?mode=viewer#chengjiang')
  await expect(panel(page)).toBeVisible()
  const z = await zoom(page)
  await selectAntOption(page, '切换工况', '馈线跳闸')
  await button(page, '查看重点').click()
  await expect(page.locator('.dx-map-location')).toContainText('QF913')
  await expect.poll(() => zoom(page)).toBeGreaterThan(z)
  await expect(page.locator('.dx-live')).toHaveCount(0)
  await expect(page.locator('.dx-run').evaluate(el => el.scrollWidth - el.clientWidth)).resolves.toBeLessThanOrEqual(1)
  await capture(page, 'hub-mobile')
  await selectAntOption(page, '切换工况', '遥测中断')
  await expect(page.locator('.dx-map-location')).toContainText('QF322')
  await expect(panel(page).getByLabel('工况读数')).toContainText('离线')
  await page.mouse.move(197, 392)
  await page.mouse.down()
  await page.mouse.move(248, 370, { steps: 4 })
  await page.mouse.up()
  await selectAntOption(page, '切换工况', '晚峰重载')
  await expect(page.locator('.dx-map-location')).toContainText('QF322')
  await full(page)
  await selectAntOption(page, '切换工况', '正常分列')
  await expect(page.locator('.dx-map-location')).toHaveCount(0)
  await button(page, '返回选图').click()
  for (const name of ['运行澄江示例', '运行东港示例', '运行光储充示例']) {
    await expect(button(page, name)).toBeInViewport({ ratio: 1 })
  }
  await capture(page, 'hub-mobile-picker')
})

test('manual feeder settings persist across modes and can be reset together', async ({ page }) => {
  await page.goto('./?mode=viewer#chengjiang')
  const search = page.getByPlaceholder('搜索设备、测点、路径或数据源')
  await search.fill('CJ.QF911')
  const power = signal(page, 'q911-power')
  const breaker = signal(page, 'q911-closed')
  await power.locator('.dx-signal-row').click()
  await power.getByLabel('模拟值 馈线有功').fill('8.2')
  await power.getByRole('button', { name: '应用' }).click()
  await expect(power.locator('strong')).toHaveText('8.2 MW')
  await breaker.locator('.dx-signal-row').click()
  await breaker.getByRole('button', { name: '分闸', exact: true }).click()
  await expect(power.locator('strong')).toHaveText('0.0 MW')
  await button(page, '晚峰重载').click()
  await expect(power.locator('strong')).toHaveText('0.0 MW')
  await expect(panel(page)).toContainText('手动')
  await breaker.getByRole('button', { name: '合闸', exact: true }).click()
  await expect(power.locator('strong')).toHaveText('8.2 MW')
  await button(page, '清除 2 项手动值').click()
  await expect(power.locator('strong')).toHaveText(/^7\.[789] MW$/)
  await expect(page.locator('.dx-run-footer')).toContainText('0 项手动')
  await expect(search).toHaveValue('CJ.QF911')
})
