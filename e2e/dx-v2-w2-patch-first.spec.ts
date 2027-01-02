import { blank, download, expect, load, openEngineeringMenu, test, type Page } from './fixtures'

const SAFE_DEVICE_SVG =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect x="2" y="2" width="36" height="36" rx="4" fill="#1767DD" stroke="#0E3F8A" stroke-width="2"/></svg>'
  )

function buildPatchFirstFixture() {
  return {
    schemaVersion: 2 as const,
    project: {
      name: 'W2 补丁真源验证站',
      description: '验证单一真源拖拽、导线实时跟随、单步撤销、Esc 中断回滚与图层置顶拾取',
      background: '#FFFFFF',
      sources: [],
      entities: [],
      points: []
    },
    children: [
      {
        tag: 'Img',
        uuid: 'dev-breaker',
        name: '主断路器',
        position: [160, 180],
        size: [40, 40],
        src: SAFE_DEVICE_SVG,
        userData: {
          ellipseData: [{ x: 40, y: 20, dir: 'right' }],
          portSize: [40, 40]
        }
      },
      {
        tag: 'Line',
        uuid: 'wire-attached',
        name: '出线导线',
        position: [0, 0],
        points: [
          [200, 200],
          [380, 200]
        ],
        style: { strokeStyle: '#254F82', lineWidth: 2 },
        userData: {
          role: 'wire',
          connections: {
            start: { targetId: 'dev-breaker', portIndex: 0 }
          }
        }
      },
      {
        tag: 'Rect',
        uuid: 'card-bottom',
        name: '底层色块',
        position: [460, 160],
        width: 90,
        height: 90,
        style: { fillStyle: '#008879', strokeStyle: '#005F54', lineWidth: 2 }
      },
      {
        tag: 'Rect',
        uuid: 'card-top',
        name: '上层遮挡块',
        position: [480, 180],
        width: 90,
        height: 90,
        style: { fillStyle: '#DC6521', strokeStyle: '#9A4311', lineWidth: 2 }
      }
    ]
  }
}

async function getClientPointForWorld(page: Page, wx: number, wy: number) {
  return page.evaluate(
    ([x, y]) => {
      const container = document.querySelector('#dx_container') as HTMLElement & {
        __dxEditor?: { tree: { getPageByWorld: (wx: number, wy: number) => { x: number; y: number } } }
      }
      const rect = container.getBoundingClientRect()
      const pagePt = container.__dxEditor!.tree.getPageByWorld(x, y)
      return { x: Math.round(rect.left + pagePt.x), y: Math.round(rect.top + pagePt.y) }
    },
    [wx, wy] as const
  )
}

async function readLiveDeviceAndWire(page: Page) {
  return page.evaluate(() => {
    const container = document.querySelector('#dx_container') as HTMLElement & {
      __dxEditor?: {
        getLiveNode: (uuid: string) => {
          position: { x: number; y: number }
          getPoints?: () => [number, number][]
        }
      }
    }
    const ed = container.__dxEditor!
    const dev = ed.getLiveNode('dev-breaker')
    const wire = ed.getLiveNode('wire-attached')
    return {
      devPos: [dev.position.x, dev.position.y],
      wireStart: wire.getPoints!()[0],
      wireEnd: wire.getPoints!()[1]
    }
  })
}

test('DX-V2-W2 Patch-First：多帧拖拽导线实时跟随 + 单步撤销/重做 + Esc 中断无损回滚 + 置顶命中与导出往返一致', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)
  await load(page, buildPatchFirstFixture())
  await expect(page.locator('.dx-status')).toContainText('4 个图形')

  const undoBtn = page.getByRole('button', { name: '撤销', exact: true })
  const redoBtn = page.getByRole('button', { name: '重做', exact: true })
  await expect(undoBtn).toBeDisabled()

  // 1) 多帧连续拖拽主断路器 (+80, +40)：中途松手前断言关联导线起点实时同步跟随
  const devCenter = await getClientPointForWorld(page, 180, 200)
  const dragMid = await getClientPointForWorld(page, 220, 220)
  const dragTarget = await getClientPointForWorld(page, 260, 240)

  await page.mouse.move(devCenter.x, devCenter.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step++) {
    const mx = Math.round(devCenter.x + ((dragMid.x - devCenter.x) * step) / 8)
    const my = Math.round(devCenter.y + ((dragMid.y - devCenter.y) * step) / 8)
    await page.mouse.move(mx, my)
  }

  // 松手前核验单一真源实时同步：设备与关联导线起点已在画布同步移动
  const midState = await readLiveDeviceAndWire(page)
  expect(midState.devPos[0]).toBeGreaterThan(180)
  expect(midState.wireStart[0]).toBe(midState.devPos[0] + 40)
  expect(midState.wireStart[1]).toBe(midState.devPos[1] + 20)

  for (let step = 1; step <= 8; step++) {
    const mx = Math.round(dragMid.x + ((dragTarget.x - dragMid.x) * step) / 8)
    const my = Math.round(dragMid.y + ((dragTarget.y - dragMid.y) * step) / 8)
    await page.mouse.move(mx, my)
  }
  await page.mouse.up()

  const movedState = await readLiveDeviceAndWire(page)
  const expectedDx = movedState.devPos[0] - 160
  const expectedDy = movedState.devPos[1] - 180
  expect(expectedDx).toBeGreaterThanOrEqual(60)
  expect(expectedDy).toBeGreaterThanOrEqual(25)
  expect(movedState.wireStart).toEqual([movedState.devPos[0] + 40, movedState.devPos[1] + 20])
  expect(movedState.wireEnd).toEqual([380, 200])

  // 松手后 16 帧移动被折叠为仅 1 条撤销记录：按 1 次 Ctrl/Cmd+Z 完整退回起点，撤销按钮立即置灰
  await expect(undoBtn).toBeEnabled()
  await page.keyboard.press('ControlOrMeta+z')
  const undoneState = await readLiveDeviceAndWire(page)
  expect(undoneState.devPos).toEqual([160, 180])
  expect(undoneState.wireStart).toEqual([200, 200])
  await expect(undoBtn).toBeDisabled()

  // 2) 从干净起点再次按下拖动，中途按 Escape 中断回滚 -> 设备与导线立刻回退起点且不产生任何脏历史记录
  const abortTarget = await getClientPointForWorld(page, 300, 310)
  await page.mouse.move(devCenter.x, devCenter.y)
  await page.mouse.down()
  for (let step = 1; step <= 6; step++) {
    const mx = Math.round(devCenter.x + ((abortTarget.x - devCenter.x) * step) / 6)
    const my = Math.round(devCenter.y + ((abortTarget.y - devCenter.y) * step) / 6)
    await page.mouse.move(mx, my)
  }
  const midAbortState = await readLiveDeviceAndWire(page)
  expect(midAbortState.devPos[0]).toBeGreaterThan(200)

  await page.keyboard.press('Escape')
  await page.mouse.up()

  const afterEscapeState = await readLiveDeviceAndWire(page)
  expect(afterEscapeState.devPos).toEqual([160, 180])
  expect(afterEscapeState.wireStart).toEqual([200, 200])
  await expect(undoBtn).toBeDisabled()

  // Redo 恢复刚才第 1 步正式拖拽结果
  await expect(redoBtn).toBeEnabled()
  await redoBtn.click()
  const redoneState = await readLiveDeviceAndWire(page)
  expect(redoneState.devPos).toEqual(movedState.devPos)
  expect(redoneState.wireStart).toEqual(movedState.wireStart)

  // 3) 图层置顶后点击重叠区域命中新顶层图元（验证 SceneSync + SpatialHashGrid 命中顺序一致）
  const overlapPt = await getClientPointForWorld(page, 510, 210)
  const bottomCornerPt = await getClientPointForWorld(page, 468, 168)
  const nameInput = page.getByRole('textbox', { name: '图形名称' })

  await page.mouse.click(overlapPt.x, overlapPt.y)
  await expect(nameInput).toHaveValue('上层遮挡块')

  // 点击底层色块露出的左上角选中它，通过「格式 -> 移到顶层」置顶，再点击重叠中心必须命中「底层色块」
  await page.mouse.click(bottomCornerPt.x, bottomCornerPt.y)
  await expect(nameInput).toHaveValue('底层色块')
  await openEngineeringMenu(page, '格式')
  await page.getByRole('button', { name: '移到顶层', exact: true }).click()

  // 先取消选区再点击重叠区验证真实拾取
  await page.keyboard.press('Escape')
  await page.mouse.click(overlapPt.x, overlapPt.y)
  await expect(nameInput).toHaveValue('底层色块')

  // 4) 导出 JSON 往返重新加载严格一致
  const exported = await download(page)
  expect(exported.schemaVersion).toBe(2)
  const exportedWire = exported.children.find(c => c.uuid === 'wire-attached')
  expect(exportedWire?.points[0]).toEqual(movedState.wireStart)
  expect('routedPoints' in (exportedWire ?? {})).toBe(false)
  expect('jumpArcs' in (exportedWire ?? {})).toBe(false)

  await blank(page)
  await load(page, exported)
  const reloadedExport = await download(page)
  expect(reloadedExport).toEqual(exported)
})

test('DX-V2-W2 R1 防回归：文字内联编辑在途直接点击新建页面，0 报错切入新页，切回原页文字完整且仅占 1 步撤销', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  const undoBtn = page.getByRole('button', { name: '撤销', exact: true })
  await expect(undoBtn).toBeDisabled()

  // 1) 选择「文本」工具在画布落点并输入文字，保持内联编辑框打开（不按回车、不点画布失焦）
  await page.getByRole('button', { name: '文本', exact: true }).click()
  const pt = await getClientPointForWorld(page, 220, 180)
  await page.mouse.click(pt.x, pt.y)
  const inlineInput = page.getByRole('textbox', { name: '编辑图形文字' })
  await expect(inlineInput).toBeVisible()
  await inlineInput.fill('主变进线柜')

  // 2) 在文字内联编辑尚未关闭时直接点击底部页面栏「新建页面」
  await page.getByRole('button', { name: '新建页面', exact: true }).click()
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
  await expect(inlineInput).toHaveCount(0)
  // 全工程共 1 个图形（位于主画面），而当前激活的新建「页面 2」画布为空且独立撤销栈为空
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await expect(undoBtn).toBeDisabled()
  const page2Count = await page.evaluate(() => {
    const ed = (document.querySelector('#dx_container') as HTMLElement & { __dxEditor?: { tree: { children: unknown[] } } }).__dxEditor!
    return ed.tree.children.length
  })
  expect(page2Count).toBe(0)

  const pageNav = page.getByRole('navigation', { name: '工程页面导航' })
  await expect(pageNav.getByRole('tab', { name: '页面 2' })).toHaveAttribute('aria-selected', 'true')

  // 3) 切回「主画面」：文字完整保留，且仅占 1 步撤销（点击 1 次撤销立即清空并置灰）
  await pageNav.getByRole('tab', { name: '主画面' }).click()
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  const exported = await download(page)
  const mainPage = exported.pages?.find(p => p.name === '主画面')
  expect(mainPage?.children).toHaveLength(1)
  expect(mainPage?.children[0]).toMatchObject({ tag: 'Text', text: '主变进线柜' })

  await expect(undoBtn).toBeEnabled()
  await undoBtn.click()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
  await expect(undoBtn).toBeDisabled()
})

test('DX-V2-W2 R2 防回归：双页工程新建与双击改字在途直接切到已有子页再切回，文字/撤销深度/相机缩放/快速序列化全保留', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)
  await load(page, {
    schemaVersion: 2,
    project: {
      name: '双页在途文字切页站',
      description: '',
      background: '#FFFFFF',
      sources: [],
      entities: [],
      points: []
    },
    children: [],
    pages: [
      { id: 'p-main', name: '主画面', children: [] },
      {
        id: 'p-sub',
        name: '子画面二',
        children: [{ tag: 'Rect', uuid: 'sub-r1', name: '子页色块', position: [80, 80], width: 60, height: 60 }]
      }
    ],
    activePageId: 'p-main'
  })

  const undoBtn = page.getByRole('button', { name: '撤销', exact: true })
  const pageNav = page.getByRole('navigation', { name: '工程页面导航' })
  const inlineInput = page.getByRole('textbox', { name: '编辑图形文字' })

  // 设定主画面自定义相机缩放 1.65，验证切页往返不丢失视角
  await page.evaluate(() => {
    const ed = (document.querySelector('#dx_container') as HTMLElement & {
      __dxEditor?: { fitToWindow: boolean; camera: { zoom: number; position: { set: (x: number, y: number) => void } }; render: () => void }
    }).__dxEditor!
    ed.fitToWindow = false
    ed.camera.zoom = 1.65
    ed.camera.position.set(35, -20)
    ed.render()
  })

  // ① 新建文字输入框未关时直接点击切换到已有「子画面二」再切回「主画面」
  await page.getByRole('button', { name: '文本', exact: true }).click()
  const pt1 = await getClientPointForWorld(page, 200, 180)
  await page.mouse.click(pt1.x, pt1.y)
  await expect(inlineInput).toBeVisible()
  await inlineInput.fill('主变一侧标签')

  await pageNav.getByRole('tab', { name: '子画面二' }).click()
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
  await expect(inlineInput).toHaveCount(0)

  const subSyncOk1 = await page.evaluate(() => {
    const ed = (document.querySelector('#dx_container') as HTMLElement & {
      __dxEditor?: {
        getActivePageSnapshot: () => { schemaVersion: 2; project: unknown; children: unknown[] }
        serializeWithActiveSnapshot: (s: unknown) => string
        getDocument: () => unknown
      }
    }).__dxEditor!
    return ed.serializeWithActiveSnapshot(ed.getActivePageSnapshot()) === JSON.stringify(ed.getDocument())
  })
  expect(subSyncOk1).toBe(true)

  await pageNav.getByRole('tab', { name: '主画面' }).click()
  const stateAfterCreate = await page.evaluate(() => {
    const ed = (document.querySelector('#dx_container') as HTMLElement & {
      __dxEditor?: {
        tree: { children: Array<{ getText?: () => string; position: { x: number; y: number } }> }
        docStore: { historyDepth: number }
        camera: { zoom: number; position: { x: number; y: number } }
        getActivePageSnapshot: () => unknown
        serializeWithActiveSnapshot: (s: unknown) => string
        getDocument: () => unknown
      }
    }).__dxEditor!
    return {
      text: ed.tree.children[0]?.getText?.(),
      pos: [ed.tree.children[0]?.position.x, ed.tree.children[0]?.position.y],
      depth: ed.docStore.historyDepth,
      zoom: ed.camera.zoom,
      camPos: [ed.camera.position.x, ed.camera.position.y],
      snapMatch: ed.serializeWithActiveSnapshot(ed.getActivePageSnapshot()) === JSON.stringify(ed.getDocument())
    }
  })
  expect(stateAfterCreate).toMatchObject({
    text: '主变一侧标签',
    depth: 1,
    zoom: 1.65,
    camPos: [35, -20],
    snapMatch: true
  })

  // ② 双击修改已有文字输入框未关时直接切到「子画面二」再切回「主画面」
  const textPt = await getClientPointForWorld(
    page,
    stateAfterCreate.pos[0] + 20,
    stateAfterCreate.pos[1] + 8
  )
  await page.mouse.dblclick(textPt.x, textPt.y)
  await expect(inlineInput).toBeVisible()
  await inlineInput.fill('主变改后标签')

  await pageNav.getByRole('tab', { name: '子画面二' }).click()
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
  await pageNav.getByRole('tab', { name: '主画面' }).click()

  const stateAfterEdit = await page.evaluate(() => {
    const ed = (document.querySelector('#dx_container') as HTMLElement & {
      __dxEditor?: {
        tree: { children: Array<{ getText?: () => string }> }
        docStore: { historyDepth: number }
        camera: { zoom: number }
        getActivePageSnapshot: () => unknown
        serializeWithActiveSnapshot: (s: unknown) => string
        getDocument: () => unknown
      }
    }).__dxEditor!
    return {
      text: ed.tree.children[0]?.getText?.(),
      depth: ed.docStore.historyDepth,
      zoom: ed.camera.zoom,
      snapMatch: ed.serializeWithActiveSnapshot(ed.getActivePageSnapshot()) === JSON.stringify(ed.getDocument())
    }
  })
  expect(stateAfterEdit).toEqual({
    text: '主变改后标签',
    depth: 2,
    zoom: 1.65,
    snapMatch: true
  })

  // ③ 连续 2 次撤销退回空页 -> 新建第 2 个文字中途切页 -> 切回撤销 0 报错
  await undoBtn.click()
  await undoBtn.click()
  await expect(undoBtn).toBeDisabled()

  await page.getByRole('button', { name: '文本', exact: true }).click()
  const pt2 = await getClientPointForWorld(page, 240, 210)
  await page.mouse.click(pt2.x, pt2.y)
  await expect(inlineInput).toBeVisible()
  await inlineInput.fill('二次新建标签')
  await pageNav.getByRole('tab', { name: '子画面二' }).click()
  await expect(page.locator('.ant-message-error')).toHaveCount(0)
  await pageNav.getByRole('tab', { name: '主画面' }).click()
  await expect(undoBtn).toBeEnabled()
  await undoBtn.click()
  await expect(undoBtn).toBeDisabled()
})
