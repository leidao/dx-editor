import { readFile } from 'node:fs/promises'
import { blank, download, expect, fileMenu, load, test, type Page } from './fixtures'

const marker = {
  uuid: 'r', tag: 'Rect', position: [-120, -70], width: 80, height: 40, style: { fillStyle: '#d52324' }
}

// Read the editor's drawing layer and the decoded download with the same pixel rules.
async function measure(source: HTMLCanvasElement | string) {
  let canvas
  if (typeof source === 'string') {
    const img = new Image()
    img.src = 'data:image/png;base64,' + source
    await img.decode()
    canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    canvas.getContext('2d')!.drawImage(img, 0, 0)
  } else canvas = source
  const { width, height } = canvas
  const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
  const bounds = () => ({ x: width, y: height, right: 0, bottom: 0, count: 0 })
  const red = bounds(), green = bounds(), ink = bounds()
  let blue = 0
  function include(box: typeof ink, x: number, y: number) {
    box.x = Math.min(box.x, x)
    box.y = Math.min(box.y, y)
    box.right = Math.max(box.right, x + 1)
    box.bottom = Math.max(box.bottom, y + 1)
    box.count++
  }
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    const x = i / 4 % width, y = Math.floor(i / 4 / width)
    include(ink, x, y)
    if (data[i + 3] < 100) continue
    const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
    if (rgb === 0xd52324) include(red, x, y)
    if (rgb === 0x00b347) include(green, x, y)
    if (rgb === 0x1852e6) blue++
  }
  const size = (b: typeof ink) => [b.right - b.x, b.bottom - b.y]
  return {
    width, height, corner: Array.from(data.slice(0, 4)), blue,
    red: size(red), redOrigin: [red.x, red.y], redPixels: red.count, greenPixels: green.count,
    frame: [...size(green), green.x - red.right, green.y - red.y],
    margins: [ink.x, ink.y, width - ink.right, height - ink.bottom]
  }
}

async function draw(page: Page, name: string, children: unknown[]) {
  await load(page, {
    schemaVersion: 2, children,
    project: { name, description: '', background: '#e0edf8', entities: [], points: [], sources: [] }
  })
  await expect(page.locator('.dx-project-title')).toContainText(name)
  await expect(page.getByRole('button', { name: '缩放比例' })).toContainText('200%')
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(resolve))
  })
  return page.locator('#dx_container canvas').nth(1).evaluate(measure)
}

async function exportPng(page: Page, background = '透明背景') {
  await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
  await page.getByRole('menuitem', { name: '导出全图 PNG' }).click()
  const error = page.locator('.ant-message-error').first()
  const [file] = await Promise.all([
    Promise.race([
      page.waitForEvent('download', { timeout: 5000 }),
      error.waitFor({ state: 'visible', timeout: 5500 }).then(async () => { throw new Error(await error.innerText()) })
    ]),
    page.getByRole('menuitem', { name: background }).click()
  ])
  expect(file.suggestedFilename()).toMatch(/\.png$/)
  const bytes = await readFile(await file.path())
  return page.evaluate(measure, bytes.toString('base64'))
}

function compare(actual: number[], expected: number[], tolerance = 2) {
  expected.forEach((value, i) => {
    expect(Math.abs(actual[i] - value), `actual [${actual}], expected [${expected}]`).toBeLessThanOrEqual(tolerance)
  })
}

test.beforeEach(async ({ page }) => { await blank(page) })

test.describe('current view PNG', () => {
  test.use({ deviceScaleFactor: 1.5 })

  test('keeps the panned, zoomed viewport and design paint without disturbing the selection', async ({ page }) => {
    const first = await draw(page, 'viewport', [{ ...marker, selectStyle: { fillStyle: '#1852e6' } }])
    const original = await download(page)
    const layer = page.locator('#dx_container canvas').nth(1)
    await page.getByRole('button', { name: '缩小', exact: true }).click()
    await expect.poll(async () => (await layer.evaluate(measure)).red[0]).toBeLessThan(first.red[0])
    const zoomed = await layer.evaluate(measure)
    await page.locator('#dx_container').hover()
    await page.mouse.wheel(80, 42)
    await expect.poll(async () => (await layer.evaluate(measure)).redOrigin[0]).toBeLessThan(zoomed.redOrigin[0] - 50)
    const view = await layer.evaluate(measure)
    const box = (await layer.boundingBox())!
    const [x, y] = view.redOrigin
    await page.mouse.click(box.x + (x + view.red[0] / 2) * box.width / view.width,
      box.y + (y + view.red[1] / 2) * box.height / view.height)
    await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
    await expect.poll(async () => (await layer.evaluate(measure)).blue).toBeGreaterThan(1000)

    const [file] = await Promise.all([page.waitForEvent('download'), fileMenu(page, '导出当前视图 PNG')])
    expect(file.suggestedFilename()).toBe('viewport.png')
    const png = await page.evaluate(measure, (await readFile(await file.path())).toString('base64'))
    expect(png).toMatchObject({ width: view.width, height: view.height, corner: [255, 255, 255, 255], blue: 0 })
    compare(png.redOrigin, view.redOrigin, 1)
    compare(png.red, view.red, 2)
    await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
    await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
    expect(await download(page)).toEqual(original)
  })
})

test('a hidden caption keeps the visible label frame and its spacing on all PNG backgrounds', async ({ page }) => {
  const text = { uuid: 't', tag: 'Text', text: 'QF-101', visible: false,
    style: { fillStyle: '#1852e6', fontSize: 28, textAlign: 'center', textBaseline: 'middle' } }
  const label = { uuid: 'b', tag: 'Box', position: [40, -50], padding: [30, 20], hitChildren: false,
    style: { fillStyle: '#00b347' }, children: [text] }
  const stage = await draw(page, 'hidden', [marker, label])
  expect(stage.greenPixels).toBeGreaterThan(10000)
  expect(stage.blue).toBe(0)
  for (const [background, corner] of Object.entries({
    透明背景: [0, 0, 0, 0], 白色背景: [255, 255, 255, 255], 工程底色: [224, 237, 248, 255]
  })) {
    const png = await exportPng(page, background)
    expect(png.corner).toEqual(corner)
    expect(png.greenPixels, `${background}: ${stage.greenPixels} green pixels at 200%`).toBeGreaterThan(stage.greenPixels * 0.97)
    expect(png.blue).toBe(0)
    compare(png.red, stage.red)
    compare(png.frame, stage.frame)
    if (background === '透明背景') compare(png.margins, [32, 32, 32, 32])
  }
  await draw(page, 'hidden-parent', [marker, { ...label, visible: false, children: [{ ...text, visible: true }] }])
  expect(await exportPng(page)).toMatchObject({ width: 224, height: 144, red: [160, 80], greenPixels: 0, blue: 0 })
})

test('a thick stroked V keeps its miter tips and four transparent margins', async ({ page }) => {
  const stage = await draw(page, 'stroke', [{ uuid: 'v', tag: 'Text', text: 'V',
    style: { strokeStyle: '#d52324', fillStyle: '#00b347', fontSize: 160, lineWidth: 50,
      fontFamily: 'Arial', textAlign: 'center', textBaseline: 'middle' } }])
  expect(stage.red[1]).toBeGreaterThan(300)
  const png = await exportPng(page)
  compare([...png.red, ...png.margins], [...stage.red, 32, 32, 32, 32], 3)
})

// Fit even the longest sample in the editor at the PNG's native 2× scale.
const wide = { width: 9200, height: 640 }

test('a right-angle busbar fits at 2× with a square join and flat caps', async ({ page }) => {
  await page.setViewportSize(wide)
  const stage = await draw(page, 'miter', [{ uuid: 'w', tag: 'Line', position: [-1900, -60],
    points: [[0, 0], [3800, 0], [3800, 120]], style: { strokeStyle: '#d52324', lineWidth: 40 } }])
  expect(stage.red).toEqual([7640, 280])
  const png = await exportPng(page)
  expect(png.red).toEqual(stage.red)
  expect(png.redPixels).toBe(stage.redPixels)
  compare([png.width, png.height], [7704, 344])
  compare(png.margins, [32, 32, 32, 32])
})

test('a fully transparent oversized rectangle leaves only the small rectangle in the PNG', async ({ page }) => {
  await page.setViewportSize(wide)
  const stage = await draw(page, 'alphaCenter', [marker, {
    ...marker, uuid: 'ghost', width: 4200, position: [-2180, -70],
    style: { fillStyle: 'rgba(255, 0, 0, 0)', strokeStyle: 'rgba(0, 0, 0, 0)' }
  }])
  expect(stage.red).toEqual([160, 80])
  expect(await exportPng(page)).toMatchObject({
    width: 224, height: 144, red: stage.red, redPixels: 160 * 80, margins: [32, 32, 32, 32]
  })
})

test('a large visible drawing needs explicit consent to export at the proposed pixel size', async ({ page }) => {
  await load(page, { children: [{ ...marker, width: 4200 }] })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const original = await download(page)
  const downloads: string[] = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  const dialog = page.getByRole('dialog').filter({ hasText: 'PNG 尺寸超出限制' })
  const request = async () => {
    await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
    await page.getByRole('menuitem', { name: '导出全图 PNG' }).click()
    await page.getByRole('menuitem', { name: '透明背景' }).click()
    await expect(dialog).toContainText('8464 × 144')
    await expect(dialog).toContainText('8192')
    await expect(dialog).toContainText('1.93 倍')
    await expect(dialog).toContainText('8168 × 139')
  }
  await request()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  await request()
  expect(downloads).toEqual([])
  const file = page.waitForEvent('download')
  await dialog.getByRole('button', { name: '缩小并导出' }).click()
  const image = await readFile(await (await file).path())
  expect(await page.evaluate(measure, image.toString('base64'))).toMatchObject({
    width: 8168, height: 139, corner: [0, 0, 0, 0]
  })
  await expect(dialog).toBeHidden()
  expect(downloads).toHaveLength(1)
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled()
  expect(await download(page)).toEqual(original)
})

test('a hand-drawn major arc and table values appear on the canvas, PNG and read-only preview', async ({ page }) => {
  await blank(page)
  await draw(page, '支路注记', [
    { tag: 'Line', uuid: 'arc', points: [[60,0],[-60,0],[0,60]], position: [-80,0],
      userData: { role: 'drawing', pathKind: 'arc' },
      style: { strokeStyle: '#d52324', lineWidth: 4, lineJoin: 'round', lineCap: 'round' } },
    { tag: 'Rect', uuid:'table', position:[20,-40], width:220, height:80,
      userData: { table: { header:true, color:'#00b347', fontSize:18, cells:[['线路','电压'],['F02','10 kV']] } },
      style: { fillStyle:'#ffffff', strokeStyle:'#1852e6', lineWidth:2 } }
  ])
  const painted = () => page.locator('#dx_container canvas').nth(1).evaluate(measure)
  await expect.poll(async () => (await painted()).greenPixels).toBeGreaterThan(80)
  const png = await exportPng(page)
  expect(png.greenPixels).toBeGreaterThan(100)
  expect(png.blue).toBeGreaterThan(5500)
  expect(png.red[0]).toBeGreaterThan(240)
  expect(png.red[1]).toBeGreaterThan(240)
  expect(Math.min(...png.margins)).toBeGreaterThanOrEqual(30)
  await page.getByRole('button',{name:'运行预览'}).click()
  const preview=page.locator('.dx-run-canvas canvas')
  await expect.poll(async () => (await preview.evaluate(measure)).greenPixels).toBeGreaterThan(80)
  await preview.dblclick()
  await expect(page.getByRole('dialog',{name:'编辑表格'})).toHaveCount(0)
})
