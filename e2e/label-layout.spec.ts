import { readFile } from 'node:fs/promises'
import { test, expect, station, load, download } from './fixtures'

function fixture(rotate = 0, fontFamily = 'arial') {
  return { children: [{
    tag: 'Box', name: '馈线标识', uuid: 'label', position: [50, 40], rotate,
    padding: [20, 16], cornerRadius: 4, style: { fillStyle: '#c3e8fe' }, hitChildren: false,
    children: [{ tag: 'Text', uuid: 'inside', text: 'iiiiiiW1', offset: [8, 6],
      style: { textBaseline: 'top', textAlign: 'left', fontFamily, fontSize: 32, fillStyle: '#183452' } }]
  }] }
}

async function metrics(input: HTMLCanvasElement | string) {
  let canvas
  if (typeof input === 'string') {
    const img = new Image()
    img.src = 'data:image/png;base64,' + input
    await img.decode()
    canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    canvas.getContext('2d')!.drawImage(img, 0, 0)
  } else {
    canvas = input
  }
  const { width, height } = canvas
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
  const frame = [width, height, -1, -1], ink = [...frame]
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] !== 255) continue
    const target = pixels[i] === 195 && pixels[i + 1] === 232 && pixels[i + 2] === 254 ? frame
      : pixels[i] === 24 && pixels[i + 1] === 52 && pixels[i + 2] === 82 ? ink : null
    if (!target) continue
    const x = i / 4 % width, y = Math.floor(i / 4 / width)
    target[0] = Math.min(target[0], x)
    target[1] = Math.min(target[1], y)
    target[2] = Math.max(target[2], x)
    target[3] = Math.max(target[3], y)
  }
  const ratio = canvas.clientWidth ? width / canvas.clientWidth : 1
  return {
    w: (frame[2] - frame[0] + 1) / ratio,
    h: (frame[3] - frame[1] + 1) / ratio,
    margins: [frame[0], frame[1], width - 1 - frame[2], height - 1 - frame[3]],
    containsText: ink[2] > ink[0] && ink[3] > ink[1] && ink[0] > frame[0] && ink[1] > frame[1]
      && ink[2] < frame[2] && ink[3] < frame[3],
    target: { x: (frame[0] + frame[2]) / (2 * ratio), y: (frame[1] + 10) / ratio }
  }
}

test('rotated left-aligned artwork has one matching canvas, hit area and transparent PNG frame', async ({ page }) => {
  await station(page)
  await load(page, fixture(Math.PI / 2))
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  const stage = page.locator('#dx_container canvas').nth(1)
  await expect.poll(async () => (await stage.evaluate(metrics)).containsText).toBe(true)
  const art = await stage.evaluate(metrics)
  expect(art.h).toBeGreaterThan(art.w * 1.75)
  await page.locator('#dx_container').click({ position: art.target })
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('馈线标识')
  await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
  await page.getByRole('menuitem', { name: '导出全图 PNG' }).click()
  const wait = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: '透明背景' }).click()
  const file = await wait
  const raw = await readFile(await file.path())
  const png = await page.evaluate(metrics, raw.toString('base64'))
  expect(png.containsText).toBe(true)
  expect(Math.abs(art.w - png.w)).toBeLessThan(3)
  expect(Math.abs(art.h - png.h)).toBeLessThan(3)
  for (const gap of png.margins) expect(Math.abs(gap - 32)).toBeLessThan(3)
})

for (const viewer of [false, true]) {
  test((viewer ? 'viewer' : 'editor') + ' remeasures a late local font without changing the manual zoom', async ({ page }) => {
    if (viewer) {
      await page.goto('./?mode=viewer')
      await expect(page.getByRole('heading', { level: 1 })).toContainText('选择运行工程')
    } else await station(page)
    let allow!: () => void
    const delayed = new Promise<void>(resolve => { allow = resolve })
    await page.route('**/AlimamaFangYuanTiVF-Thin.woff2', async route => { await delayed; await route.continue() })
    const stage = viewer ? page.locator('.dx-run-canvas canvas') : page.locator('#dx_container canvas').nth(1)
    const zoomLabel = viewer ? page.locator('.dx-run output').filter({ hasText: '%' }).first()
      : page.getByRole('button', { name: '缩放比例', exact: true })
    const drawing = fixture(0, 'AlimamaFangYuanTiVF')
    const request = page.waitForRequest('**/AlimamaFangYuanTiVF-Thin.woff2')
    let zoom = 0
    try {
      await load(page, drawing)
      await request
      if (!viewer) await expect(page.locator('.dx-status')).toContainText('2 个图形')
      await page.getByRole('button', { name: '缩小', exact: true }).click()
      await expect(stage).toBeVisible()
      await expect.poll(async () => (await stage.evaluate(metrics)).w).toBeGreaterThan(0)
      zoom = parseInt(await zoomLabel.innerText(), 10)
      expect(zoom).toBeGreaterThan(0)
    } finally { allow() }
    const width = await page.evaluate(async () => {
      await document.fonts.ready
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.font = '400 32px AlimamaFangYuanTiVF'
      return ctx.measureText('iiiiiiW1').width
    })
    await expect.poll(async () => Math.abs((await stage.evaluate(metrics)).w - (width + 20) * zoom / 100)).toBeLessThan(3)
    expect(parseInt(await zoomLabel.innerText(), 10)).toBe(zoom)
    if (viewer) {
      await page.getByRole('button', { name: '返回选图' }).click()
      await expect(stage).toHaveCount(0)
    } else {
      await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
      expect((await download(page)).children[0].children[0].style).toEqual(drawing.children[0].children[0].style)
    }
  })
}
