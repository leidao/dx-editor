import { test, expect, station, load, download, capture, openEngineeringMenu, type Page } from './fixtures'

const button = (page:Page,name:string) => page.getByRole('button',{name,exact:true})
const result = (page: Page) => page.getByRole('region',{name:'接线追踪结果'})
const traceInk = (page:Page) => page.locator('#dx_container canvas').last().evaluate((canvas:HTMLCanvasElement) => {
  const pixels=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data
  let ink=0
  for (let i=0;i<pixels.length;i+=4)
    if(pixels[i]<36 && pixels[i+1]>120 && pixels[i+2]<170 && pixels[i+3]>160) ink++
  return ink
})

async function layer(page:Page,name:string) {
  const layerBtn = button(page,'图层')
  if ((await layerBtn.getAttribute('aria-pressed')) !== 'true') {
    await layerBtn.click()
  }
  await page.getByLabel('筛选图层').fill(name)
  await page.locator('.dx-library-layer-row',{hasText:name}).first().click()
  await button(page,'追踪接线').click({timeout:1800})
}

test('trace the tee to all its terminal boundaries and switch sides without dirtying the drawing',async({page})=>{
  await page.setViewportSize({width:1366,height:768})
  await station(page)
  await openEngineeringMenu(page,'文件')
  await page.getByRole('menuitem',{name:'打开示例'}).click()
  await page.getByRole('menuitem',{name:/10 kV 馈线/}).click()
  await expect(page.locator('.dx-project-title')).toContainText('馈线')
  const doc=await download(page)
  await layer(page,'TA112 · 电流互感器')
  const info=result(page)
  await expect(info).toContainText('1 条导线')
  await expect(info).toContainText('断路器')
  await page
    .getByRole('combobox', { name: '追踪起始端口' })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
    .click()
  const portDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(portDropdown).toBeVisible()
  await portDropdown.locator('.ant-select-item-option-content').getByText('端口 2', { exact: true }).click()
  await expect(info).toContainText('3 条导线')
  await expect(info).toContainText('3 个端口')
  await expect(info).toContainText('1 个连接点')
  await expect(info).toContainText('熔断器')
  await expect(info).toContainText('电缆终端')
  await expect(info).not.toContainText('电压互感器')
  await button(page,'适合接线').click()
  await expect.poll(()=>traceInk(page)).toBeGreaterThan(200)
  await capture(page,'trace-tee')
  await expect(button(page,'撤销')).toBeDisabled()
  await button(page,'退出追踪').click()
  await expect.poll(()=>traceInk(page)).toBe(0)
  await button(page,'追踪接线').click()
  await info.getByRole('button',{name:/熔断器/}).click()
  await expect(page.getByRole('textbox',{name:'图形名称'})).toHaveValue('FU112 · 熔断器')
  await expect(info).toHaveCount(0)
  await expect.poll(()=>traceInk(page)).toBe(0)
  expect(await download(page)).toEqual(doc)
})

test('show open ends and hidden branches, skip crossing artwork and refresh through undo',async({page})=>{
  const bus={uuid:'bus',tag:'Line',name:'主母线',points:[[0,0],[400,0]],userData:{role:'busbar'},style:{lineWidth:6,strokeStyle:'#183452'}}
  const wire=(uuid:string,x:number)=>({uuid,tag:'Line',name:uuid,points:[[0,0],[0,220]],position:[x,0],
    userData:{role:'wire',connections:{start:{targetId:'bus',segmentIndex:0,ratio:x/400}}},style:{lineWidth:3,strokeStyle:'#183452'}})
  await station(page)
  await load(page,{children:[bus,wire('出线甲',80),{...wire('出线乙',320),visible:false},
    {...bus,position:[0,95],name:'跨越导线',uuid:'other',userData:{role:'wire'}}]})
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  await layer(page,'主母线')
  const info=result(page)
  await expect(info).toContainText('2 条导线')
  await expect(info).toContainText('2 个悬空端')
  await expect(info).toContainText('已隐藏')
  await expect(info).not.toContainText('跨越导线')
  await expect.poll(()=>traceInk(page)).toBeGreaterThan(200)
  await page.keyboard.press('ArrowDown')
  await expect(button(page,'撤销')).toBeEnabled()
  await button(page,'撤销').click()
  await expect(info).toContainText('2 条导线')
  await expect.poll(()=>traceInk(page)).toBeGreaterThan(200)
  await page.keyboard.press('Escape')
  await expect(info).toHaveCount(0)
  await expect.poll(()=>traceInk(page)).toBe(0)
  await expect(button(page,'撤销')).toBeDisabled()
})
