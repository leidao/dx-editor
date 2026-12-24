import { readFile } from 'node:fs/promises'
import { test, expect, blank, download, type Page } from './fixtures'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const stage = (page: Page) => page.locator('#dx_container')

async function drawWire(page: Page, a: [number, number], b: [number, number]) {
  await btn(page, '导线').click()
  await stage(page).click({ position: { x: a[0], y: a[1] } })
  await stage(page).click({ position: { x: b[0], y: b[1] } })
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
}

test('DX-20261224: 十字交叉线 Shift+点击一步连通、Delete 自动愈合恢复跳弧、Undo/Redo 与全图 SVG 矢量导出及 0 度孤立点过滤', async ({ page }) => {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
  page.on('pageerror', err => pageErrors.push(err.message))

  await blank(page)

  // 1. 绘制两条十字交叉导线，交点在 (260, 220)
  await drawWire(page, [120, 220], [400, 220])
  await drawWire(page, [260, 100], [260, 340])
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  // 2. 放置 1 个 0 度孤立悬空连接点在空白处 (480, 140)
  await btn(page, '连接点').click()
  await stage(page).click({ position: { x: 480, y: 140 } })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  const withOrphan = await download(page)
  const orphanJunction = withOrphan.children.find(item => item.userData?.junction)!
  expect(orphanJunction).toBeTruthy()

  // 3. 在交点 (260, 220) 按住 Shift 点击连接点工具 -> 一步切分双线并连通为 4 段同网
  await btn(page, '连接点').click()
  await stage(page).click({ position: { x: 260, y: 220 }, modifiers: ['Shift'] })
  await expect(page.locator('.dx-status')).toContainText('6 个图形')

  const connectedDoc = await download(page)
  const crossJunction = connectedDoc.children.find(
    item => item.userData?.junction && item.uuid !== orphanJunction.uuid
  )!
  expect(crossJunction).toBeTruthy()
  const incidentWires = connectedDoc.children.filter(
    item => item.userData?.role === 'wire' &&
      (item.userData.connections?.start?.targetId === crossJunction.uuid ||
        item.userData.connections?.end?.targetId === crossJunction.uuid)
  )
  expect(incidentWires).toHaveLength(4)

  // 4. 导出全图 SVG（工程底色），用浏览器原生 DOMParser 严格解析校验
  await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
  await page.getByRole('menuitem', { name: '导出全图 SVG' }).click()
  const [svgFile] = await Promise.all([
    page.waitForEvent('download', { timeout: 5000 }),
    page.getByRole('menuitem', { name: '工程底色' }).click()
  ])
  expect(svgFile.suggestedFilename()).toMatch(/\.svg$/)
  const svgText = await readFile(await svgFile.path(), 'utf8')

  const parsed = await page.evaluate(
    ({ xml, orphanId, crossId }) => {
      const parser = new DOMParser()
      const doc = parser.parseFromString(xml, 'image/svg+xml')
      const parserError = doc.querySelector('parsererror')?.textContent ?? null
      const root = doc.documentElement
      const wireCount = doc.querySelectorAll('[data-role="wire"]').length
      const hasOrphan = Boolean(doc.querySelector(`[data-uuid="${orphanId}"]`))
      const crossNode = doc.querySelector(`[data-uuid="${crossId}"]`)
      return {
        parserError,
        tag: root.tagName,
        width: Number(root.getAttribute('width')),
        height: Number(root.getAttribute('height')),
        viewBox: root.getAttribute('viewBox'),
        wireCount,
        hasOrphan,
        crossTag: crossNode?.tagName ?? null,
        crossRole: crossNode?.getAttribute('data-role') ?? null
      }
    },
    { xml: svgText, orphanId: orphanJunction.uuid, crossId: crossJunction.uuid }
  )

  expect(parsed.parserError).toBeNull()
  expect(parsed.tag).toBe('svg')
  expect(parsed.width).toBeGreaterThan(200)
  expect(parsed.height).toBeGreaterThan(200)
  expect(parsed.viewBox).toMatch(/^-?\d+(?:\.\d+)? -?\d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)?$/)
  expect(parsed.wireCount).toBe(4)
  expect(parsed.hasOrphan).toBe(false)
  expect(parsed.crossTag).toBe('circle')
  expect(parsed.crossRole).toBe('junction')

  // 5. 选中十字连接点按 Delete -> 自动愈合回 2 根完整直通导线（加 1 个孤立点共 3 个图形）
  await stage(page).click({ position: { x: 260, y: 220 } })
  await page.keyboard.press('Delete')
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  const healedDoc = await download(page)
  const healedWires = healedDoc.children.filter(item => item.userData?.role === 'wire')
  expect(healedWires).toHaveLength(2)
  for (const w of healedWires) expect(w.points).toHaveLength(2)

  // 6. 单步 Undo 恢复十字连接点与 4 段导线，单步 Redo 再次愈合回 2 根导线
  await btn(page, '撤销').click()
  await expect(page.locator('.dx-status')).toContainText('6 个图形')
  expect((await download(page)).children.filter(item => item.userData?.role === 'wire')).toHaveLength(4)

  await btn(page, '重做').click()
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  expect((await download(page)).children.filter(item => item.userData?.role === 'wire')).toHaveLength(2)

  // 7. 全程 0 console.error / 0 pageerror
  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})
