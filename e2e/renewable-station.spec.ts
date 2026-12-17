import { test, expect, blank, station, load, download, capture, type Page } from './fixtures'
import type { Binding } from '../src/monitor/model'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openExample(page: Page) {
  await page.setViewportSize({ width: 1366, height: 768 })
  await station(page)
  await button(page, '文件').click()
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: /光储充/ }).click({ timeout: 2000 })
  await expect(page.locator('.dx-project-title')).toContainText('光储充')
  await expect(page.locator('.dx-status')).toContainText('检查通过')
}

test('the low-voltage station wires actual inverter, storage and load ports and runs only on local samples', async ({page}) => {
  await openExample(page)
  await capture(page, 'station-design')
  const doc = await download(page)
  expect(doc.project.sources.map(source => source.kind)).toEqual(['sim'])
  const images = doc.children.filter(n => n.tag === 'Img')
  const wires = doc.children.filter(n => n.userData.role === 'wire')
  for (const name of ['光伏阵列','并网逆变器','储能电池簇','储能变流器','充电桩','风电机组']) {
    const item = images.find(n => n.name.includes(name))!
    expect(item?.src).toMatch(/^data:image\/svg\+xml/)
    for (const [index] of item.userData.ellipseData.entries()) {
      const joined = wires.some(wire => Object.values(wire.userData.connections).some(link =>
        (link as {targetId:string}).targetId === item.uuid && (link as {portIndex:number}).portIndex === index))
      expect(joined, name + ' · ' + index).toBe(true)
    }
  }
  const feeder = wires.find(w => w.name === '储能交流支路')!
  expect(feeder.userData.bindings).toContainEqual(expect.objectContaining({
    effect:'flow', variant:'arrows', followSign:true, pointId:'ess-power', closedPointId:'ess-closed'
  }))
  await button(page,'运行预览').click()
  const power = page.locator('[data-point-id="ess-power"]')
  const closed = page.locator('[data-point-id="ess-closed"]')
  await expect(power.locator('strong')).toContainText('kW')
  await button(page, '暂停动效').click()
  await capture(page, 'station-preview')
  await power.locator('.dx-signal-row').click()
  const set = async (v: number) => {
    await power.getByRole('spinbutton').fill(String(v))
    await power.getByRole('button', {name:'应用'}).click()
    await expect(power.locator('strong')).toContainText(v.toFixed(1) + ' kW')
  }
  // Only the PCS signed markers are violet. The design color, switches and
  // labels are intentionally different so they cannot hide a stale animation.
  const markers = () => page.locator('.dx-run-canvas canvas').first().evaluate((n:HTMLCanvasElement) => {
    const buf = n.getContext('2d')!.getImageData(0,0,n.width,n.height).data
    let count = 0
    for (let i=0; i<buf.length; i+=4) {
      if (buf[i] > 120 && buf[i] < 160 && buf[i+1] < 85 && buf[i+2] > 200 && buf[i+3] > 128) count++
    }
    return count
  })
  await set(-45)
  await expect.poll(markers).toBeGreaterThan(5)
  await set(0)
  await expect.poll(markers).toBe(0)
  await set(38)
  await expect.poll(markers).toBeGreaterThan(5)
  await closed.locator('.dx-signal-row').click()
  await closed.getByRole('button',{name:'分闸', exact:true}).click()
  await expect.poll(markers).toBe(0)
  await closed.getByRole('button',{name:'合闸', exact:true}).click()
  await expect.poll(markers).toBeGreaterThan(5)
  await closed.getByRole('button',{name:'模拟断线'}).click()
  await expect.poll(markers).toBe(0)
  await button(page,'返回编辑').click()
  expect(await download(page)).toEqual(doc)
  await load(page,doc)
  await expect(button(page,'撤销')).toBeDisabled()
  expect(await download(page)).toEqual(doc)
})

test('choose, trial, remove and undo a flow switch without changing other bindings', async ({page}) => {
  await openExample(page)
  await page.getByRole('tab', {name:'图层'}).click()
  await page.getByLabel('筛选图层').fill('储能交流支路')
  await page.locator('.dx-library-layer-row', {hasText:'储能交流支路'}).click()
  await button(page,'动效').click()
  await button(page,'负值').click()
  await button(page,'分位').click()
  await expect(page.locator('.dx-motion-state')).toContainText('分位 · 停止')
  await button(page,'开关失效').click()
  await expect(page.locator('.dx-motion-state')).toContainText('失效 · 停止')
  await button(page,'合位').click()
  await expect(page.locator('.dx-motion-state')).toContainText('反向')
  await capture(page,'switch-trial')
  const doc = await download(page)
  const choose = async (term:string) => {
    await page.getByRole('combobox',{name:'合位条件测点'}).click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:term}).click()
    await button(page,'应用动效').click()
  }
  await choose('不限制开关位置')
  await expect(button(page,'分位')).toHaveCount(0)
  const cleared = await download(page)
  expect(cleared.children.find(n => n.name === '储能交流支路')!.userData.bindings
    .find((b:Binding) => b.effect === 'flow')).not.toHaveProperty('closedPointId')
  await choose('ess.closed')
  expect(await download(page)).toEqual(doc)
  await button(page,'撤销').click()
  expect(await download(page)).toEqual(cleared)
  await button(page,'重做').click()
  expect(await download(page)).toEqual(doc)
})

test('symbol search, drag and single-click placement retain AC/DC and branching ports',async({page})=>{
  await blank(page)
  const search=page.getByRole('textbox',{name:'搜索图元'})
  for (const [term,name] of [['WTG','风电机组'],['PV','光伏阵列'],['INV','并网逆变器'],['EV','充电桩'],
    ['BESS','储能电池簇'],['站用','站用变'],['消弧','消弧线圈']]) {
    await search.fill(term)
    await expect(button(page,'放置'+name)).toBeVisible()
  }
  await search.fill('新能源')
  await expect(page.locator('.dx-library-symbol-tile')).toHaveCount(7)
  await capture(page,'station-symbols')
  const canvas = page.locator('#dx_container')
  await search.fill('PCS')
  await button(page,'放置储能变流器').dragTo(canvas,{targetPosition:{x:245,y:220}})
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await search.fill('DFW')
  await button(page,'放置电缆分支箱').click()
  await canvas.click({position:{x:500,y:295}})
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  const doc=await download(page)
  expect(doc.children.find(n=>n.name==='电缆分支箱')?.userData.ellipseData).toHaveLength(4)
  expect(doc.children.find(n=>n.name==='储能变流器')?.userData.ellipseData).toEqual([{x:40,y:5},{x:40,y:85}])
  await button(page,'撤销').click()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await button(page,'重做').click()
  expect(await download(page)).toEqual(doc)
})

for (const width of [390,1366]) test('independent viewer opens the new example without the editing runtime at '+width,async({page})=>{
  await page.setViewportSize({width,height:780})
  const requests:string[]=[]
  page.on('request',request=>requests.push(new URL(request.url()).pathname))
  await page.goto('./?mode=viewer')
  await expect(button(page,'运行光储充示例')).toBeInViewport({ratio:1,timeout:1800})
  await capture(page,'viewer-stations-'+width)
  await button(page,'运行光储充示例').click()
  await expect(page.locator('.dx-run-title')).toContainText('云岚光储充站')
  await expect(page.locator('.dx-run-footer')).toContainText('15 / 15')
  await expect(page.locator('#dx_container,.dx-workbench')).toHaveCount(0)
  await expect(page.locator('.dx-map-controls')).toBeInViewport({ratio:1})
  await button(page,'返回选图').click()
  await expect(button(page,'运行东港示例')).toBeVisible()
  expect(requests.filter(path=>/\/(App\.tsx|assets\/App-[^/]+\.(?:js|css)|dxEditor\/(index|documentSession)\.ts)$/.test(path))).toEqual([])
})
