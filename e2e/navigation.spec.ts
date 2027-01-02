import {
  blank,
  capture,
  download,
  expect,
  load,
  openEngineeringMenu,
  openLayerPanel,
  station,
  test
} from './fixtures'

test('the settings menu reveals canvas controls, keeps the view in sync and does not dirty the project', async ({ page }) => {
  await station(page)
  await page.keyboard.press('Control+a')
  await page.getByRole('button', { name: '属性面板', exact: true }).click()
  await openEngineeringMenu(page, '设置')
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  const grid = page.getByRole('switch', { name: '显示网格' })
  await expect(grid).toBeVisible({ timeout: 1200 })
  await expect(page.locator('.dx-status')).toContainText('未选择图形')
  await grid.click()
  await expect(grid).not.toBeChecked()
  await openEngineeringMenu(page, '视图')
  await page.getByRole('button', { name: '显示网格' }).click()
  await expect(grid).toBeChecked()
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  await page.locator('.dx-project-title').click()
  await expect(page.getByRole('textbox', { name: '工程名称' })).toBeVisible()
})

test('active drawing cues describe how to finish a free wire and place a device', async ({ page }) => {
  await blank(page)
  const hint = page.locator('.dx-status-hint')
  await page.getByRole('button', { name: '导线', exact: true }).click()
  await expect(hint).toContainText('Enter', { timeout: 900 })
  await expect(hint).toContainText('端口')
  await page.getByRole('button', { name: '放置断路器1', exact: true }).click()
  await expect(hint).toContainText('放置')
  await page.keyboard.press('Escape')
  await expect(hint).toContainText('缩放')
})

for (const change of ['锁定', '隐藏']) {
  test(change + ' a group removes its selected descendant from keyboard editing', async ({ page }) => {
    await blank(page)
    await load(page, { children: [
      { tag: 'Group', uuid: 'g1', name: '组合', children: [
        { tag: 'Rect', name: '电缆区', uuid: 'r1', width: 60, height: 100, style: { fillStyle: '#006688' } }
      ] }
    ] })
    await expect(page.locator('.dx-status')).toContainText('2 个图形')
    await openLayerPanel(page)
    const tree = page.getByRole('tree')
    await tree.getByTitle('电缆区').click()
    await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
    await tree.getByRole('button', { name: change, exact: true }).first().click()
    await page.keyboard.press('Delete')
    const doc = await download(page)
    expect(doc.children[0].children).toHaveLength(1)
    await expect(page.locator('.dx-status')).toContainText('未选择图形')
  })
}

test('a fitted diagram follows panel resizing while manual zoom is preserved', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 })
  await station(page)
  const zoom = page.getByRole('button', { name: '缩放比例', exact: true })
  const scale = async () => parseInt(await zoom.innerText())
  const initial = await scale()
  const toggle = page.getByRole('button', { name: '属性面板', exact: true })
  await toggle.click()
  await expect.poll(scale, { timeout: 1200 }).toBeLessThan(initial - 10)
  await capture(page, 'fit-open')
  await toggle.click()
  await expect.poll(scale).toBe(initial)
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await expect.poll(scale).toBeGreaterThan(initial)
  const manual = await scale()
  await toggle.click()
  await expect(page.getByRole('textbox', { name: '工程名称' })).toBeVisible()
  await expect.poll(scale).toBe(manual)
  await page.getByRole('button', { name: '适合窗口', exact: true }).click()
  await expect.poll(scale).toBeLessThan(initial - 10)
  await page.setViewportSize({ width: 760, height: 890 })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: '图元库', exact: true })).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(scale).toBeGreaterThan(65)
})

test('the coordinate readout updates during a pan without a pointer move and clears outside the canvas', async ({ page }) => {
  await blank(page)
  const canvas = page.locator('#dx_container')
  const coordinates = page.locator('.dx-status output')
  await canvas.hover({ position: { x: 320, y: 250 } })
  await expect(coordinates).toHaveText('X 320 Y 250')
  await page.mouse.wheel(80, 120)
  await expect(coordinates).toHaveText('X 400 Y 370', { timeout: 1500 })
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -120)
  await page.keyboard.up('Control')
  await expect(page.getByRole('button', { name: '缩放比例' })).not.toHaveText('100%')
  await expect(coordinates).toHaveText('X 400 Y 370')
  await page.mouse.move(15, 15)
  await expect(coordinates).toHaveText('X — Y —')
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
})
