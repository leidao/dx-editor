import { test, expect, blank, download, load, openEngineeringMenu, station, capture, type Page } from './fixtures'

const shape = (page: Page, name: string) => page.getByRole('button',{name,exact:true})
const canvas = (page: Page) => page.locator('#dx_container')
const tap = (page: Page,x: number, y: number) => canvas(page).click({position: { x, y }})
async function line(page: Page, name: string, a: number[], b: number[]) {
  await shape(page,name).click()
  await tap(page,a[0],a[1])
  await tap(page,b[0],b[1])
  if (name==='导线') await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
}

test('insert an explicit branch, move its three incident wires and undo without losing either bus reference',async({page})=>{
  await blank(page)
  await line(page,'母线',[120,90],[480,90])
  await line(page,'母线',[120,470],[480,470])
  await line(page,'导线',[200,90],[200,470])
  const baseline=await download(page)
  const original=baseline.children.find(n=>n.userData.role==='wire')!
  await shape(page,'连接点').click()
  await tap(page,203,250)
  await expect(page.locator('.dx-status')).toContainText('5 个图形')
  const split=await download(page)
  const junction=split.children.find(n=>n.userData.junction)!
  expect(junction.userData.ellipseData).toHaveLength(1)
  const pieces=split.children.filter(n=>n.userData.role==='wire')
  expect(pieces).toHaveLength(2)
  expect(pieces[0].uuid).toBe(original.uuid)
  expect(pieces[0].userData.connections.start).toEqual(original.userData.connections.start)
  expect(pieces[1].userData.connections.end).toEqual(original.userData.connections.end)
  expect(pieces[0].userData.connections.end).toEqual({targetId:junction.uuid,portIndex:0})
  expect(pieces[1].userData.connections.start).toEqual({targetId:junction.uuid,portIndex:0})
  await shape(page,'撤销').click()
  expect(await download(page)).toEqual(baseline)
  await shape(page,'重做').click()
  expect(await download(page)).toEqual(split)
  await line(page,'导线',[200,250],[400,90])
  const tee=await download(page)
  expect(tee.children.filter(n=>n.userData.role==='wire')).toHaveLength(3)
  await tap(page,200,250)
  await expect(page.getByRole('textbox',{name:'图形名称'})).toHaveValue('连接点')
  await expect(page.getByLabel('接线关系')).toContainText('3 条导线')
  await page.keyboard.press('ArrowRight')
  const moved=await download(page)
  let count=0
  for(const item of moved.children.filter(n=>n.userData.role==='wire')) {
    for(const side of ['start','end']) {
      if(item.userData.connections[side].targetId!==junction.uuid) continue
      count++
      const p=side==='start'?item.points[0]:item.points.at(-1)
      expect(item.position[0]+p[0]).toBeCloseTo(205)
      expect(item.position[1]+p[1]).toBeCloseTo(250)
    }
  }
  expect(count).toBe(3)
  await expect(page.locator('.dx-status .warn')).toHaveCount(0)
  await shape(page,'撤销').click()
  expect(await download(page)).toEqual(tee)
  await tap(page,200,250)
  await page.keyboard.press('Delete')
  const opened = await download(page)
  expect(opened.children.some(item => item.userData.junction)).toBe(false)
  expect(opened.children.filter(item => item.userData.role === 'wire')).toHaveLength(3)
  for (const part of opened.children.filter(item => item.userData.role === 'wire')) {
    expect(Object.values(part.userData.connections)).toHaveLength(1)
    expect(JSON.stringify(part.userData.connections)).not.toContain(junction.uuid)
  }
  await expect(page.locator('.dx-status .warn')).toContainText('3 项待检查')
  await shape(page,'撤销').click()
  expect(await download(page)).toEqual(tee)
  await load(page,tee)
  await expect(shape(page,'撤销')).toBeDisabled()
  expect(await download(page)).toEqual(tee)
})

test('crossings stay separate, ambiguous branches require an explicitly selected wire',async({page})=>{
  await blank(page)
  await line(page,'导线',[100,200],[450,200])
  await line(page,'导线',[250,90],[250,390])
  const before=await download(page)
  expect(before.children).toHaveLength(2)
  await shape(page,'连接点').click()
  await tap(page,250,200)
  await expect(page.locator('.ant-message')).toContainText('先选择')
  await page.keyboard.press('Escape')
  expect(await download(page)).toEqual(before)
  await tap(page,155,200)
  await shape(page,'连接点').click()
  await tap(page,250,200)
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  const saved=await download(page)
  expect(saved.children.find(n=>n.uuid===before.children[1].uuid)).toEqual(before.children[1])
  expect(saved.children.find(n=>n.uuid===before.children[0].uuid)!.points.at(-1)).toEqual([150,0])
})

test('equipment search supports CT and PT, both have proper snap ports and wire endpoints identify the other device',async({page})=>{
  await blank(page)
  const query=page.getByLabel('搜索图元')
  for(const [code,name,y] of [['CT','电流互感器',130],['PT','电压互感器',350]] as const){
    await query.fill(code)
    await shape(page,'放置'+name).click()
    await tap(page,280,y)
  }
  await expect(page.locator('.dx-status')).toContainText('2 个图形')
  const [ct,pt]=(await download(page)).children
  const terminal=(item:typeof ct,i:number)=>[item.position[0]+item.userData.ellipseData[i].x,item.position[1]+item.userData.ellipseData[i].y]
  await line(page,'导线',terminal(ct,1),terminal(pt,0))
  const linked=(await download(page)).children.find(n=>n.userData.role==='wire')!
  expect(linked.userData.connections).toEqual({start:{targetId:ct.uuid,portIndex:1},end:{targetId:pt.uuid,portIndex:0}})
  await tap(page,280,250)
  const relations=page.getByLabel('接线关系')
  await expect(relations).toContainText('电流互感器')
  await expect(relations).toContainText('电压互感器')
  await relations.getByRole('button',{name:/电流互感器/}).click()
  await expect(page.getByRole('textbox',{name:'图形名称'})).toHaveValue('电流互感器')
})

test('the built-in 10 kV feeder is editable, fully connected and runs on local signals only', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await station(page)
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '打开示例' }).click()
  await page.getByRole('menuitem', { name: '10 kV 馈线 · T 接与图签', exact: true }).click({ timeout: 2000 })
  await expect(page.locator('.dx-project-title')).toContainText('馈线')
  await expect(page.locator('.dx-status .warn')).toHaveCount(0)
  const doc = await download(page)
  const dot = doc.children.find(item => item.userData.junction)!
  expect(doc.children.filter(item => item.userData.role === 'wire' &&
    ['start', 'end'].some(side => item.userData.connections[side]?.targetId === dot.uuid))).toHaveLength(3)
  expect(doc.children.some(item => item.userData.table)).toBe(true)
  for (const name of ['电流互感器', '电压互感器', '断路器']) {
    expect(doc.children.some(item => item.tag === 'Img' && item.name.includes(name))).toBe(true)
  }
  expect(doc.project.sources.map(source => source.kind)).toEqual(['sim'])
  await capture(page, 'feeder')
  await shape(page, '运行预览').click()
  await expect(page.locator('.dx-run-canvas canvas').first()).toBeVisible()
  await expect(page.locator('[data-point-id="ta112-current"] strong')).toContainText(' A')
  await expect(page.locator('[data-point-id="tv112-voltage"] strong')).toContainText(' kV')
  await page.keyboard.press('Escape')
  await load(page, doc)
  await expect(shape(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(doc)
})
