import { test, expect, blank, station, download, load, type Page } from './fixtures'

const canvas = (page: Page) => page.locator('#dx_container')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const draw = (page: Page, name: string) => page.getByRole('toolbar', { name: '绘图工具' }).getByRole('button', { name, exact: true })
const tap = (page: Page, x: number, y: number) => canvas(page).click({ position: { x, y } })
async function drag(page: Page, coords: number[][]) {
  const { x, y } = (await canvas(page).boundingBox())!
  await page.mouse.move(x + coords[0][0], y + coords[0][1])
  await page.mouse.down()
  for (const [dx, dy] of coords.slice(1)) await page.mouse.move(x + dx, y + dy, { steps: 7 })
  await page.mouse.up()
}
async function roundTrip(page: Page) {
  const drawing = await download(page)
  await load(page, drawing)
  await expect(button(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(drawing)
  return drawing
}

test('all nine drawing tools are available in the toolbar and the placement menu', async ({ page }) => {
  await blank(page)
  const names = ['直线', '圆弧', '曲线', '圆', '椭圆', '矩形', '文本', '图片', '表格']
  for (const name of names) await expect(draw(page, name)).toHaveCount(1)
  await button(page, '放置').click()
  for (const name of names) await expect(page.locator('.ant-popover:visible').getByRole('button', { name, exact: true })).toBeVisible()
  await page.locator('.ant-popover:visible').getByRole('button', { name: '直线', exact: true }).click()
  await expect(draw(page,'直线')).toHaveAttribute('aria-pressed','true')
  await tap(page,110,100)
  await tap(page,360,185)
  const [item] = (await download(page)).children
  expect(item.points).toHaveLength(2)
  expect(item.userData).toEqual({ role: 'drawing', pathKind: 'straight' })
})

test('shift-constrained line, circular arc and multipoint curve can be edited without wire warnings', async ({ page }) => {
  await blank(page)
  await draw(page,'直线').click()
  await page.keyboard.down('Shift')
  await drag(page, [[100,90],[310,110]])
  await page.keyboard.up('Shift')
  await expect(page.getByLabel('接线端点')).toHaveCount(0)
  await draw(page,'圆弧').click()
  await tap(page,130,280)
  await tap(page,330,280)
  await tap(page,230,180)
  await expect(page.getByLabel('折点坐标')).toBeVisible()
  await expect(page.getByLabel('在折点 1 后插入')).toHaveCount(0)
  const before = await download(page)
  expect(before.children[0].points[1][1]).toBe(0)
  expect(before.children[1].points).toHaveLength(3)
  await drag(page, [[230,180],[230,145]])
  const edited = await download(page)
  expect(edited.children[1].points[1][1]).toBeLessThan(before.children[1].points[1][1])
  await button(page,'撤销').click()
  expect(await download(page)).toEqual(before)
  await button(page,'重做').click()
  await draw(page,'曲线').click()
  for (const [x,y] of [[125,390],[195,330],[275,445],[365,360]]) await tap(page,x,y)
  await page.keyboard.press('Enter')
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await expect(page.locator('.dx-status .warn')).toHaveCount(0)
  const data = await roundTrip(page)
  expect(data.children.map(node=>node.userData.pathKind)).toEqual(['straight','arc','curve'])
  expect(data.children[2].points).toHaveLength(4)
  await button(page,'运行预览').click()
  await expect(page.locator('.dx-run-canvas canvas').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.dx-run-canvas')).toHaveCount(0)
  expect(await download(page)).toEqual(data)
})

test('hand sketch, arc drag, double-click finish and interruption leave no ghost strokes', async ({ page }) => {
  await blank(page)
  for (const name of ['直线','圆弧','曲线']) {
    await draw(page,name).click()
    await tap(page,155,150)
    await canvas(page).hover({position: { x: 315, y: 180 }})
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect(draw(page,'选择')).toHaveAttribute('aria-pressed','true')
  }
  await draw(page,'曲线').click()
  await tap(page,110,115)
  await tap(page,270,160)
  await page.keyboard.press('Escape')
  await expect(button(page,'撤销')).toBeDisabled()
  await draw(page,'曲线').click()
  await drag(page,[[110,200],[170,165],[240,255],[310,135],[390,210]])
  await draw(page,'圆弧').click()
  await drag(page, [[385,300],[120,300]])
  await draw(page,'曲线').click()
  await tap(page,120,415)
  await tap(page,200,375)
  await canvas(page).dblclick({position: {x:300,y:415}})
  await expect(draw(page,'选择')).toHaveAttribute('aria-pressed','true')
  const items = (await roundTrip(page)).children
  expect(items).toHaveLength(3)
  expect(items[0].points.length).toBeGreaterThan(3)
  expect(items[1].points).toHaveLength(3)
  expect(items[2].points).toHaveLength(3)
})

test('table cells, resizing, spreadsheet paste and a whole dialog edit are one undoable operation', async ({page})=>{
  await blank(page)
  await draw(page,'表格').click()
  await drag(page,[[490,330],[120,130]])
  await button(page,'编辑表格').click()
  const dialog=page.getByRole('dialog',{name:'编辑表格'})
  const cell=(r:number,c:number)=>dialog.getByLabel('第 '+r+' 行第 '+c+' 列',{exact:true})
  await cell(1,1).fill('编号')
  await cell(2,1).focus()
  await cell(2,1).evaluate(el=>{
    const data=new DataTransfer()
    data.setData('text/plain','F01\t10 kV\r\nF02\t35 kV\r\n')
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
  await expect(cell(3,2)).toHaveValue('35 kV')
  await dialog.getByRole('button',{name:'添加列'}).click()
  await cell(1,4).fill('备注')
  await dialog.getByRole('button',{name:'应用',exact:true}).click()
  const saved=await download(page)
  const item=saved.children[0]
  expect(item.width).toBeGreaterThan(0)
  expect(item.height).toBeGreaterThan(0)
  expect(item.userData.table.cells[1].slice(0,2)).toEqual(['F01','10 kV'])
  await button(page,'撤销').click()
  expect((await download(page)).children[0].userData.table.cells[0][0]).toBe('')
  await button(page,'重做').click()
  await canvas(page).dblclick({position:{x:140,y:154}})
  await cell(1,1).fill('不要保留')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(await roundTrip(page)).toEqual(saved)
})

test('image tool embeds a local PNG, rejects corrupt input and never starts a request', async ({page})=>{
  await blank(page)
  const upload=page.locator('input[type=file][accept*="png"]')
  await expect(upload).toHaveCount(1)
  await upload.setInputFiles({ name:'坏图.png',mimeType:'image/png',buffer:Buffer.from('89504e470d0a1a0a','hex') })
  await expect(page.locator('.ant-message-error').first()).toContainText('图片')
  await expect(button(page,'撤销')).toBeDisabled()
  const png=await page.evaluate(()=>{
    const node=document.createElement('canvas')
    node.width=88
    node.height=56
    node.getContext('2d')!.fillRect(0,0,88,56)
    return node.toDataURL()
  })
  await upload.setInputFiles({name:'站名牌.png',mimeType:'image/png',buffer:Buffer.from(png.split(',')[1],'base64')})
  await tap(page,175,180)
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const [item]=(await roundTrip(page)).children
  expect(item.src).toBe(png)
  expect(item.name).toBe('站名牌')
  expect(item.size).toEqual([88,56])
})

test('station device register can populate a static table without mutating the live project',async({page})=>{
  await station(page)
  const before=await download(page)
  await draw(page,'表格').click()
  await tap(page,360,260)
  await button(page,'编辑表格').click()
  const dialog=page.getByRole('dialog',{name:'编辑表格'})
  await dialog.getByRole('button',{name:'填入设备清册'}).click()
  await dialog.getByRole('button',{name:'应用',exact:true}).click()
  const after=await roundTrip(page)
  expect(after.project).toEqual(before.project)
  const rows=after.children.find(node=>node.userData.table)!.userData.table.cells
  expect(rows).toHaveLength(before.project.entities.length+1)
  expect(rows[1]).toContain(before.project.entities[0].code)
  expect(rows[1]).toContain(before.project.entities[0].name)
})

test('all drawing icons stay on screen at 1366 and 390, with compact guidance through the third arc point', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await blank(page)
  const strip = page.locator('.dx-tool-buttons')
  expect.soft(await strip.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 390, height: 780 })
  const tools = page.locator('.dx-tools-drawing button')
  await expect(tools).toHaveCount(9)
  expect.soft(await tools.evaluateAll(nodes => nodes.every(node => {
    const rect = node.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= innerWidth && node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  }))).toBeTruthy()
  await button(page, '放置').click()
  const menu = page.locator('.dx-insert-menu:visible')
  await expect.soft(menu).toBeInViewport({ ratio: 0.99, timeout: 1000 })
  await menu.getByRole('button', { name: '圆弧', exact: true }).click()
  await tap(page, 80, 300)
  await tap(page, 300, 300)
  await expect(page.locator('.dx-status-hint')).toBeVisible({ timeout: 900 })
  await expect(page.locator('.dx-status-hint')).toContainText('弧上点')
  await tap(page, 190, 190)
  const data = await download(page)
  expect(data.children[0].userData.pathKind).toBe('arc')
})

test('the image button loads JPEG, WebP and local SVG with its port, and a cancelled decode cannot place a late image', async ({ page }) => {
  await blank(page)
  const choose = async (name: string, mimeType: string, buffer: Buffer) => {
    const waiting = page.waitForEvent('filechooser')
    await draw(page, '图片').click()
    await (await waiting).setFiles({ name, mimeType, buffer })
  }
  const bitmaps = await page.evaluate(() => {
    const image = document.createElement('canvas')
    image.width = 800
    image.height = 400
    image.getContext('2d')!.fillRect(10, 10, 200, 100)
    return ['image/jpeg', 'image/webp'].map(type => image.toDataURL(type))
  })
  for (const [i, extension] of ['jpeg', 'webp'].entries()) {
    await choose('铭牌.' + extension, 'image/' + extension, Buffer.from(bitmaps[i].split(',')[1], 'base64'))
    await tap(page, 240, 140 + 220 * i)
    await expect(page.locator('.dx-status')).toContainText((i + 1) + ' 个图形')
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40"><path stroke="#254F82" d="M15 6V35"/><ellipse fill="#4F4F4F" cx="15" cy="6" rx="3" ry="3"/></svg>'
  await choose('试验端口.svg', 'image/svg+xml', Buffer.from(svg))
  await tap(page, 550, 310)
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      document.body.dataset.decoding = 'true'
      return new Promise<void>(resolve => document.addEventListener('allow-decode', () => {
        HTMLImageElement.prototype.decode = decode
        resolve(decode.call(this))
      }, { once: true }))
    }
  })
  await choose('放弃.jpeg', 'image/jpeg', Buffer.from(bitmaps[0].split(',')[1], 'base64'))
  await expect(page.locator('body')).toHaveAttribute('data-decoding', 'true')
  await tap(page, 460, 120)
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.dispatchEvent(new Event('allow-decode')))
  await expect(draw(page, '选择')).toHaveAttribute('aria-pressed', 'true')
  const doc = await roundTrip(page)
  expect(doc.children).toHaveLength(3)
  expect(doc.children.slice(0, 2).map(item => item.src)).toEqual(bitmaps)
  expect(doc.children.slice(0, 2).map(item => item.size)).toEqual([[360, 180], [360, 180]])
  expect(doc.children[2].userData.ellipseData).toEqual([{ x: 15, y: 6 }])
})

test('shrinking a table respects the minimum drawing size and keeps an editable cell', async ({ page }) => {
  await blank(page)
  await draw(page, '表格').click()
  await tap(page, 140, 140)
  for (const name of ['宽度', '高度']) {
    const input = page.getByRole('spinbutton', { name, exact: true })
    await input.fill('1')
    await input.press('Enter')
  }
  await button(page, '编辑表格').click()
  const dialog = page.getByRole('dialog', { name: '编辑表格' })
  await dialog.getByRole('button', { name: '删除列' }).click()
  await dialog.getByRole('button', { name: '删除行' }).click()
  await dialog.getByLabel('第 1 行第 1 列').fill('变电站')
  await dialog.getByRole('button', { name: '应用', exact: true }).click()
  const [table] = (await download(page)).children
  expect(table.width).toBe(1)
  expect(table.height).toBe(1)
  expect(table.userData.table.cells[0][0]).toBe('变电站')
})
