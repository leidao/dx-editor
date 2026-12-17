import { test, expect, download, load, station, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openWire(page: Page, options: { width: number, locked?: boolean, free?: boolean }) {
  await page.setViewportSize({ width: options.width, height: 780 })
  await station(page)
  const bus = (uuid: string, x: number) => ({
    tag: 'Line', uuid, name: '母线' + uuid, position: [x, 0], points: [[0, -50], [0, 50]],
    userData: { role: 'busbar' }, style: { lineWidth: 5, strokeStyle: '#008879' }
  })
  const wire = {
    tag: 'Line', uuid: 'cable', name: '柜间长导线',
    points: Array.from({ length: 1000 }, (_, i) => [10 * i, 0]),
    userData: { role: 'wire', connections: options.free ? {} : {
      start: { targetId: 'A', segmentIndex: 0, ratio: 0.5 }
    } },
    style: { lineWidth: 2, strokeStyle: '#182f51' }
  }
  const project = emptyProject('跨间隔接线核查')
  const target = options.locked
    ? { tag: 'Group', uuid: 'outer', locked: true, name: '受限间隔', children: [wire] }
    : wire
  await load(page, { schemaVersion: 2, project, children: [bus('A', 0), bus('B', 10030), target] })
  await expect(page.locator('.dx-project-title')).toContainText(project.name)
  const before = await download(page)
  await page.locator('.dx-status').getByRole('button').click()
  const check = page.getByRole('dialog', { name: '工程检查' })
  const row = check.locator('.dx-findings button')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(options.free ? '两端均未连接' : '终点未连接')
  await row.click()
  await expect(check).toBeHidden()
  return before
}

async function verifyTarget(page: Page, endpoint: '起点' | '终点') {
  const number = endpoint === '起点' ? 1 : 1000
  const field = page.getByLabel('折点 ' + number + ' X', { exact: true })
  await expect(field).toBeInViewport({ ratio: 0.95 })
  await expect(field).toHaveValue(number === 1 ? '0' : '9990')
  await expect(page.locator('.dx-line-vertices tr[aria-current=true]')).toContainText(String(number))
  await expect(button(page, '定位' + endpoint)).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '定位' + endpoint)).toContainText('未连接')
  const overlay = page.locator('#dx_container canvas').last()
  await expect.poll(() => overlay.evaluate((node: HTMLCanvasElement) => {
    const ctx = node.getContext('2d')!
    const center = ctx.getImageData(Math.floor(node.width / 2) - 16, Math.floor(node.height / 2) - 16, 32, 32).data
    let orange = 0, blue = 0
    for (let i = 0; i < center.length; i += 4) {
      const [r, g, b, a] = center.subarray(i, i + 4)
      if (a > 100 && r > 170 && g > 60 && g < 150 && b < 60) orange++
      if (a > 100 && r < 50 && g > 100 && b > 210) blue++
    }
    return Math.min(orange, blue)
  })).toBeGreaterThan(20)
}

for (const width of [390, 1366]) {
  test('preflight finds the last of a thousand vertices and one drag reconnects it at ' + width, async ({ page }) => {
    const original = await openWire(page, { width })
    await verifyTarget(page, '终点')
    await expect(page.getByRole('navigation', { name: '折点分页' })).toContainText('84 / 84')
    await expect(button(page, '定位起点')).toContainText('已连接')
    await expect(button(page, '撤销')).toBeDisabled()
    if (width === 390) await button(page, '属性面板').click()
    expect(await download(page)).toEqual(original)

    // Find the visible bus itself. Compact screens do not show a zoom readout.
    const { x, y, bus } = await page.locator('#dx_container canvas').nth(1).evaluate((node: HTMLCanvasElement) => {
      const rect = node.getBoundingClientRect()
      const row = node.getContext('2d')!.getImageData(0, Math.floor(node.height / 2), node.width, 1).data
      const green: number[] = []
      for (let i = 0; i < row.length; i += 4) {
        if (row[i] < 10 && row[i + 1] === 136 && row[i + 2] === 121 && row[i + 3] === 255) green.push(i / 4)
      }
      const middle = (green[0] + green[green.length - 1] + 1) / 2
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, bus: rect.x + middle * rect.width / node.width }
    })
    expect(bus).toBeGreaterThan(x + 8)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(bus, y, { steps: 6 })
    await page.mouse.up()
    await expect(page.locator('.dx-status')).not.toContainText('项待检查')
    const revised = (await download(page)).children[2]
    expect(revised.userData?.connections).toEqual({
      start: { targetId: 'A', segmentIndex: 0, ratio: 0.5 }, end: { targetId: 'B', segmentIndex: 0, ratio: 0.5 }
    })
    expect(revised.points.slice(0, -1)).toEqual(original.children[2].points.slice(0, -1))
    expect(revised.points.at(-1)).toEqual([10030, 0])
    await button(page, '撤销').click()
    await expect(page.locator('.dx-status')).toContainText('1 项待检查')
    expect(await download(page)).toEqual(original)
  })
}

test('two open ends can be reviewed without editing or losing the other page', async ({ page }) => {
  const original = await openWire(page, { width: 1366, free: true })
  await verifyTarget(page, '起点')
  await button(page, '定位终点').click()
  await verifyTarget(page, '终点')
  await button(page, '定位起点').click()
  await verifyTarget(page, '起点')
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('a locked group retains its restrictions and the pending endpoint on explicit unlock', async ({ page }) => {
  const original = await openWire(page, { width: 390, locked: true })
  const layer = page.locator('.dx-library-layer-row[aria-current=true]')
  await expect(layer).toContainText('受限间隔')
  await expect(page.locator('.dx-line-vertices')).toBeHidden()
  expect(await download(page)).toEqual(original)
  await layer.getByRole('button', { name: '解锁', exact: true }).click()
  await button(page, '定位图形').click()
  await verifyTarget(page, '终点')
  await button(page, '撤销').click()
  expect(await download(page)).toEqual(original)
})
