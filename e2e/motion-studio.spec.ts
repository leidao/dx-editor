import { test, expect, station, load, download, capture, type Page } from './fixtures'
import { createBinding, createPoint, emptyProject } from '../src/monitor/model'

const btn=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const display=(page:Page)=>page.locator('canvas[aria-label="动效试播"]')
const status=(page:Page)=>page.locator('.dx-motion-state')
const wire = {name:'储能支路',tag:'Line',uuid:'wire',points:[[0,0],[180,0],[180,70]],position:[0,0],
  style:{strokeStyle:'#254f82',lineWidth:3.5},userData:{role:'wire'}}
async function studio(page:Page,doc:unknown) {
  await station(page)
  await load(page,doc)
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await page.keyboard.press('Control+a')
  if ((await btn(page,'属性面板').getAttribute('aria-pressed')) !== 'true') {
    await btn(page,'属性面板').click()
  }
  await page.locator('.dx-inspector-tabs').getByRole('button',{name:'动效',exact:true}).click({timeout:2000})
  await expect(display(page)).toBeVisible()
}
const frame = (page:Page) => display(page).evaluate((n:HTMLCanvasElement)=>n.toDataURL())
const green = (page:Page) => page.locator('.dx-run-canvas canvas').first().evaluate((n:HTMLCanvasElement)=>{
  const pixels=n.getContext('2d')!.getImageData(0,0,n.width,n.height).data
  let nGreen=0
  for (let i=0;i<pixels.length;i+=4) if(pixels[i+1]>110 && pixels[i]<35 && pixels[i+2]<175 && pixels[i+3]>160) nGreen++
  return nGreen
})

test('line motion audition, local commissioning, preview, undo, redo and file roundtrip are isolated',async({page})=>{
  await studio(page,{children:[wire]})
  await btn(page,'方向箭头').click()
  const before=await frame(page)
  await expect.poll(()=>frame(page)).not.toEqual(before)
  await btn(page,'暂停试播').click()
  const paused=await frame(page)
  await page.waitForTimeout(170)
  expect(await frame(page)).toEqual(paused)
  await btn(page,'负值').click()
  await expect(status(page)).toContainText('反向')
  await btn(page,'零值').click()
  await expect(status(page)).toContainText('停止')
  await btn(page,'失效').click()
  await expect(status(page)).toContainText('失效')
  await btn(page,'正值').click()
  await expect(status(page)).toContainText('正向')
  await page.getByLabel('动效速度').press('ArrowRight')
  await capture(page,'motion')
  await expect(btn(page,'撤销')).toBeDisabled()
  const original=await download(page)
  await btn(page,'新建模拟测点并应用').click()
  await expect(btn(page,'撤销')).toBeEnabled()
  const design=await download(page)
  expect(design.project.points).toHaveLength(1)
  expect(design.project.entities).toHaveLength(1)
  expect(design.children[0].userData.bindings[0]).toMatchObject({effect:'flow',variant:'arrows',followSign:true,when:'always',pointId:design.project.points[0].id})
  await btn(page,'运行预览').click()
  await expect.poll(()=>green(page)).toBeGreaterThan(20)
  await page
    .getByRole('combobox', { name: '动效播放速度' })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
    .click()
  const speedDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(speedDropdown).toBeVisible()
  await speedDropdown.locator('.ant-select-item-option-content').getByText('0.5×', { exact: true }).click()
  await btn(page,'暂停动效').click()
  await capture(page,'motion-run')
  await btn(page,'返回编辑').click()
  expect(await download(page)).toEqual(design)
  await btn(page,'撤销').click()
  expect(await download(page)).toEqual(original)
  await btn(page,'重做').click()
  expect(await download(page)).toEqual(design)
  await load(page,design)
  await expect(btn(page,'撤销')).toBeDisabled()
  expect(await download(page)).toEqual(design)
})

test('changing a preset replaces one rule, keeps the color binding and local history',async({page})=>{
  const project=emptyProject('光储电站')
  project.entities.push({id:'ess',code:'E01',name:'电池一簇',voltage:'750 V',kind:'储能',location:''})
  project.points.push(createPoint('ess','sim',{id:'mw',name:'有功功率',key:'power',unit:'MW'}))
  const color=createBinding('mw','color',{when:'positive'})
  const flow=createBinding('mw','flow',{when:'above',threshold:22,reverse:true,speed:1.4})
  await studio(page,{schemaVersion:2,project,children:[{...wire,userData:{role:'wire',entityId:'ess',bindings:[color,flow]}}]})
  await btn(page,'流动粒子').click()
  await btn(page,'应用动效').click()
  expect((await download(page)).children[0].userData.bindings).toEqual([color,{...flow,variant:'particles'}])
  await btn(page,'撤销').click()
  await expect(btn(page,'流动虚线')).toHaveAttribute('aria-pressed','true')
  await btn(page,'重做').click()
  await expect(btn(page,'流动粒子')).toHaveAttribute('aria-pressed','true')
  await btn(page,'移除此动效').click()
  expect((await download(page)).children[0].userData.bindings).toEqual([color])
  await btn(page,'撤销').click()
  await page.locator('.dx-inspector-tabs').getByRole('button',{name:'数据绑定',exact:true}).click()
  await page.locator('.dx-binding-editor__card-head').filter({hasText:'线路流动'}).click()
  await btn(page,'试播流动粒子').click()
  await expect(btn(page,'流动粒子')).toHaveAttribute('aria-pressed','true')
})

test('graphic effects offer safe reduced-motion trial, play without a gateway, adapt to phones and never turn annotations into wires',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  const project=emptyProject()
  project.sources[0]={...project.sources[0],kind:'ws',url:'ws://127.0.0.1:9/test'}
  let connections=0
  page.on('websocket',socket=>{ if(socket.url().includes('127.0.0.1:9/')) connections++ })
  await studio(page,{schemaVersion:2,project,children:[{...wire,userData:{role:'drawing',pathKind:'curve'}}]})
  await expect(btn(page,'方向箭头')).toHaveCount(0)
  await expect(btn(page,'开始试播')).toBeVisible()
  await btn(page,'呼吸光晕').click()
  await btn(page,'开始试播').click()
  await page.setViewportSize({width:390,height:780})
  if ((await btn(page,'属性面板').getAttribute('aria-pressed')) !== 'true') {
    await btn(page,'属性面板').click()
  }
  await expect(display(page)).toBeVisible()
  await capture(page,'motion-390')
  const panel=page.locator('.dx-inspector-scroll')
  expect(await panel.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await btn(page,'新建模拟测点并应用').click()
  const saved=await download(page)
  expect(saved.project.sources.map(source=>source.kind)).toEqual(['ws','sim'])
  expect(saved.children[0].userData.bindings[0]).toMatchObject({effect:'blink',variant:'breathe'})
  expect(connections).toBe(0)
})
