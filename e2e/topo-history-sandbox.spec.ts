import { test, expect, openEditor, blank, download, load, fileMenu, type Page } from './fixtures'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const canvas = (page: Page) => page.locator('#dx_container')
const tap = (page: Page, x: number, y: number) => canvas(page).click({ position: { x, y } })

async function drawWire(page: Page, a: [number, number], b: [number, number]) {
  await btn(page, '导线').click()
  await tap(page, a[0], a[1])
  await tap(page, b[0], b[1])
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
}

async function sampleCanvasAlpha(page: Page, x: number, y: number, radius = 2) {
  return page.locator('#dx_container canvas').nth(1).evaluate(
    (el: HTMLCanvasElement, pos: { x: number; y: number; r: number }) => {
      const ctx = el.getContext('2d')!
      const rect = el.getBoundingClientRect()
      const dpr = el.width / Math.max(1, rect.width)
      const cx = Math.round(pos.x * dpr)
      const cy = Math.round(pos.y * dpr)
      const rr = Math.max(0, Math.round(pos.r * dpr))
      const data = ctx.getImageData(Math.max(0, cx - rr), Math.max(0, cy - rr), rr * 2 + 1, rr * 2 + 1).data
      let maxAlpha = 0
      for (let i = 3; i < data.length; i += 4) if (data[i] > maxAlpha) maxAlpha = data[i]
      return maxAlpha
    },
    { x, y, r: radius }
  )
}

test('默认打开澄江枢纽站并切换多工况运行预览零报错', async ({ page }) => {
  await openEditor(page)
  await expect(page.locator('.dx-status .warn')).toHaveCount(0)
  await btn(page, '运行预览').click()
  await expect(page.locator('.dx-run-canvas canvas').first()).toBeVisible()

  for (const mode of ['午间反送', '晚峰重载', '进线转供', '母线转供', '馈线跳闸', '遥测中断', '正常分列']) {
    await page.getByRole('button', { name: mode, exact: true }).click()
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
})

test('空白工程交叉导线渲染跨线跳弧且归属不同网络，显式 T 接连接点后同网不误跳弧', async ({ page }) => {
  await blank(page)
  // 绘制一条水平线 (120,240)->(420,240) 与一条竖直线 (260,120)->(260,360)
  await drawWire(page, [120, 240], [420, 240])
  await drawWire(page, [260, 120], [260, 360])

  const crossed = await download(page)
  expect(crossed.children.filter(c => c.userData?.role === 'wire')).toHaveLength(2)
  // (a) 校验竖直线在交点 (260, 240) 右拱上下肩部 (265, 235)/(265, 245) 存在真实跳弧像素，
  // 且对称非拱左侧 (255, 235)/(255, 245) 完全透明（均同时远离水平线与竖直线 5px）
  await expect.poll(() => sampleCanvasAlpha(page, 265, 235, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleCanvasAlpha(page, 265, 245, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleCanvasAlpha(page, 255, 235, 1)).toBe(0)
  await expect.poll(() => sampleCanvasAlpha(page, 255, 245, 1)).toBe(0)

  // 选中水平导线并开启接线追踪，应仅包含 1 条导线（视觉交叉绝不导通）
  await tap(page, 160, 240)
  await btn(page, '追踪接线').click()
  await expect(page.getByLabel('接线追踪结果')).toContainText('1 条导线')
  await btn(page, '退出追踪').click()

  // (b) 删除底层水平导线后跳弧应立即清除（无幽灵跳弧），撤销后跳弧恢复
  await tap(page, 160, 240)
  await page.keyboard.press('Delete')
  await expect.poll(() => sampleCanvasAlpha(page, 265, 235, 1)).toBe(0)
  await expect.poll(() => sampleCanvasAlpha(page, 265, 245, 1)).toBe(0)
  await btn(page, '撤销').click()
  await expect.poll(() => sampleCanvasAlpha(page, 265, 235, 2)).toBeGreaterThan(80)

  // (c) 选中底层水平导线置顶后，跳弧切换至水平线上拱：左上肩 (255, 235) 出现像素，原竖线右下肩 (265, 245) 清零
  await tap(page, 160, 240)
  await page.locator('.dx-menu').getByRole('button', { name: '格式' }).click()
  await page.getByRole('button', { name: /移到顶层/ }).click()
  await expect.poll(() => sampleCanvasAlpha(page, 255, 235, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleCanvasAlpha(page, 265, 235, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleCanvasAlpha(page, 265, 245, 1)).toBe(0)
  await btn(page, '撤销').click()

  // (d) 显式 T 接同网验证：删除未接竖线，在水平线 (260, 240) 插入显式连接点并从该连接点拉出同网支路，
  // 真实 T 接交汇处不误渲染跳弧且 3 条导线归属同一网络
  await tap(page, 260, 160)
  await page.keyboard.press('Delete')
  await tap(page, 160, 240)
  await btn(page, '连接点').click()
  await tap(page, 260, 240)
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await drawWire(page, [260, 240], [260, 360])
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  // 连接点圆心 (260, 240) 渲染实心连接点，而跳弧肩部单像素 (265, 235)/(265, 245)（距圆心 7.07px > 连接点半径 5px）完全无跳弧像素
  await expect.poll(() => sampleCanvasAlpha(page, 260, 240, 0)).toBeGreaterThan(200)
  await expect.poll(() => sampleCanvasAlpha(page, 265, 235, 0)).toBe(0)
  await expect.poll(() => sampleCanvasAlpha(page, 265, 245, 0)).toBe(0)
  await tap(page, 160, 240)
  await btn(page, '追踪接线').click()
  await expect(page.getByLabel('接线追踪结果')).toContainText('3 条导线')
  await btn(page, '退出追踪').click()
})

test('带测点绑定的已连线设备移动保连线，单步撤销重做保留稳定 ID 与测点映射，Esc 中断不脏栈', async ({ page }) => {
  await blank(page)
  const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#254F82"/></svg>')
  const doc = {
    schemaVersion: 2,
    project: {
      name: '单步撤销验证站',
      description: '',
      background: '#ffffff',
      sources: [{ id: 'sim-1', name: '本地模拟', kind: 'sim', url: '', intervalMs: 1000, staleMs: 5000 }],
      entities: [{ id: 'ent-1', name: '1号断路器', code: 'QF1', kind: '断路器', voltage: '10 kV', location: 'I段' }],
      points: [{
        id: 'pt-1', name: '开关位置', entityId: 'ent-1', sourceId: 'sim-1', key: 'qf1.closed',
        type: 'boolean', unit: '', precision: 0, trueText: '合位', falseText: '分位',
        simulation: { mode: 'constant', value: true, amplitude: 0, periodSec: 60 }
      }]
    },
    children: [
      {
        tag: 'Img', uuid: 'dev-qf1', name: '1号断路器', position: [140, 120], size: [40, 40], src: svg,
        userData: {
          entityId: 'ent-1',
          bindings: [{
            pointId: 'pt-1', effect: 'color', when: 'on', threshold: 0,
            activeColor: '#CE3E42', inactiveColor: '#008879', speed: 1, prefix: '', reverse: false
          }],
          ellipseData: [{ x: 20, y: 0 }, { x: 20, y: 40 }],
          portSize: [40, 40]
        }
      },
      {
        tag: 'Line', uuid: 'wire-out', name: '出线', position: [0, 0], points: [[160, 160], [160, 280]],
        style: { lineWidth: 2, strokeStyle: '#254F82' },
        userData: { role: 'wire', connections: { start: { targetId: 'dev-qf1', portIndex: 1 } } }
      }
    ]
  }

  await load(page, doc)
  await expect(page.locator('.dx-project-title')).toContainText('单步撤销验证站')
  const baseline = await download(page)

  // 通过图层面板选中 1号断路器，避免坐标缩放偏差
  const box = (await canvas(page).boundingBox())!
  await page.getByRole('tab', { name: '图层' }).click()
  await page.locator('.dx-library-layer-row', { hasText: '1号断路器' }).click()
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('1号断路器')

  // 1. 在设备附近拖动中途按 Esc 中断 -> 回滚且撤销按钮保持禁用（不脏栈）
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 5 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(btn(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(baseline)

  // 重新确保选中 1号断路器
  await page.locator('.dx-library-layer-row', { hasText: '1号断路器' }).click()
  await expect(page.getByRole('textbox', { name: '图形名称' })).toHaveValue('1号断路器')

  // 2. 真实移动 1 步（方向键右移）-> 导线端点同步跟随且连线/测点绑定 100% 保留
  await page.keyboard.press('ArrowRight')
  await expect(btn(page, '撤销')).toBeEnabled()
  const moved = await download(page)
  const movedDev = moved.children.find(n => n.uuid === 'dev-qf1')!
  const movedWire = moved.children.find(n => n.uuid === 'wire-out')!
  expect(movedDev.position[0]).toBe(145)
  expect(movedWire.userData.connections.start).toEqual({ targetId: 'dev-qf1', portIndex: 1 })
  expect(movedWire.position[0] + movedWire.points[0][0]).toBe(165)
  expect(movedDev.userData.entityId).toBe('ent-1')
  expect(movedDev.userData.bindings[0].pointId).toBe('pt-1')

  // 3. 单步撤销完全还原，再重做回到移动后状态
  await btn(page, '撤销').click()
  await expect(btn(page, '撤销')).toBeDisabled()
  expect(await download(page)).toEqual(baseline)

  await btn(page, '重做').click()
  expect(await download(page)).toEqual(moved)
})

test('沙箱拦截 6 类损坏与恶意文件，原图、撤销栈与本地草稿完好无损', async ({ page }) => {
  await blank(page)
  await drawWire(page, [100, 150], [320, 150])
  await expect(btn(page, '撤销')).toBeEnabled()
  // 等待 500ms 防抖草稿落盘
  await expect.poll(() => page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))).not.toBeNull()
  const draftBefore = await page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))

  const badPayloads = [
    '{"schemaVersion":2,"children":[',
    JSON.stringify({ schemaVersion: 99, project: {}, children: [] }),
    JSON.stringify({ schemaVersion: 2, project: { name: 'x', description: '', background: '#ffffff', sources: [], entities: [], points: [] }, children: [{ tag: 'Rect', uuid: 'r1', position: 'bad', width: 10, height: 10 }] }),
    JSON.stringify({ schemaVersion: 2, project: { name: 'x', description: '', background: '#ffffff', sources: [], entities: [], points: [] }, children: [{ tag: 'Line', uuid: 'w1', position: [0, 0], points: [[0, 0], [50, 0]], userData: { role: 'wire', connections: { start: { targetId: 'missing', portIndex: 0 } } } }] }),
    JSON.stringify({ schemaVersion: 2, project: { name: 'x', description: '', background: '#ffffff', sources: [], entities: [], points: [] }, children: [{ tag: 'Img', uuid: 'i1', position: [0, 0], size: [20, 20], src: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') }] }),
    '{"schemaVersion":2,"project":{"name":"x","description":"","background":"#ffffff","sources":[],"entities":[],"points":[]},"children":[{"tag":"Rect","uuid":"p1","position":[0,0],"width":20,"height":20,"__proto__":{"polluted":1}}]}'
  ]

  const input = page.locator('input[type=file][accept*="json"]')
  for (let i = 0; i < badPayloads.length; i++) {
    await input.setInputFiles({
      name: `bad-${i}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(badPayloads[i])
    })
    await expect(page.locator('.ant-message-error').last()).toBeVisible()
  }

  // 验证原图（1 个图形）、撤销栈（仍可撤销）、本地草稿零受损
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await expect(btn(page, '撤销')).toBeEnabled()
  expect(await page.evaluate(() => localStorage.getItem('dx-editor-draft-v1'))).toBe(draftBefore)
  await btn(page, '撤销').click()
  await expect(page.locator('.dx-status')).toContainText('0 个图形')
})

test('多次反复切换内置案例与空白工程零报错且状态干净', async ({ page }) => {
  await openEditor(page)
  const examples = [
    ['东港配电室 · 实时监控', '东港配电室'],
    ['10 kV 馈线 · T 接与图签', '馈线'],
    ['澄江枢纽站 · 三电压等级与转供', '澄江枢纽站']
  ] as const

  for (let round = 0; round < 2; round++) {
    for (const [menuItem, title] of examples) {
      await page.locator('.dx-menu').getByRole('button', { name: '文件' }).click()
      await page.getByRole('menuitem', { name: '打开示例' }).click()
      await page.getByRole('menuitem', { name: menuItem, exact: true }).click()
      await expect(page.locator('.dx-project-title')).toContainText(title)
    }
    await fileMenu(page, '新建')
    await expect(page.locator('.dx-project-title')).toContainText('未命名工程')
    await expect(page.locator('.dx-status')).toContainText('0 个图形')
  }
})
