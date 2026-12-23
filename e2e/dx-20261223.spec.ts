import { test, expect, blank, station, load, download, fileMenu, type Page } from './fixtures'
import { emptyProject } from '../src/monitor/model'

const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const stage = (page: Page) => page.locator('#dx_container')

async function sampleLayerAlpha(page: Page, layerIndex: number, wx: number, wy: number, radius = 1) {
  return page.locator('#dx_container canvas').nth(layerIndex).evaluate(
    (el: HTMLCanvasElement, pos: { x: number; y: number; r: number }) => {
      const ctx = el.getContext('2d')!
      const rect = el.getBoundingClientRect()
      const dpr = el.width / Math.max(1, rect.width)
      const cx = Math.round(pos.x * dpr)
      const cy = Math.round(pos.y * dpr)
      const rr = Math.max(0, Math.round(pos.r * dpr))
      const x0 = Math.max(0, cx - rr)
      const y0 = Math.max(0, cy - rr)
      const w = Math.min(el.width - x0, rr * 2 + 1)
      const h = Math.min(el.height - y0, rr * 2 + 1)
      if (w <= 0 || h <= 0) return 0
      const data = ctx.getImageData(x0, y0, w, h).data
      let maxAlpha = 0
      for (let i = 3; i < data.length; i += 4) {
        if (data[i] > maxAlpha) maxAlpha = data[i]
      }
      return maxAlpha
    },
    { x: wx, y: wy, r: radius }
  )
}

test('DX-20261223-01: 导线绘制草稿在 sky 层预览、端口吸附落成转入 tree 层、Esc 取消零残留', async ({ page }) => {
  await blank(page)

  // 放置两台断路器作为起止端口目标
  await page.getByRole('button', { name: '放置断路器2', exact: true }).dragTo(stage(page), { targetPosition: { x: 160, y: 200 } })
  await page.getByRole('button', { name: '放置断路器2', exact: true }).dragTo(stage(page), { targetPosition: { x: 420, y: 200 } })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  const doc = await download(page)
  const [devA, devB] = doc.children
  const portA = devA.userData.ellipseData[0]
  const portB = devB.userData.ellipseData[0]
  const startX = devA.position[0] + portA.x
  const startY = devA.position[1] + portA.y
  const endX = devB.position[0] + portB.x
  const endY = devB.position[1] + portB.y
  const midX = Math.round((startX + endX) / 2)
  const midY = Math.round(startY)

  // 开启导线工具，点击 devA 端口并移动鼠标至中途：草稿像素应出现在 sky 层（nth(2)），而 tree 层（nth(1)）中段保持 0 像素
  await btn(page, '导线').click()
  await stage(page).click({ position: { x: startX, y: startY } })
  await stage(page).hover({ position: { x: endX, y: endY } })

  await expect.poll(() => sampleLayerAlpha(page, 2, midX, midY, 2)).toBeGreaterThan(80)
  await expect.poll(() => sampleLayerAlpha(page, 1, midX, midY, 1)).toBe(0)

  // 点击 devB 端口完成吸附提交：草稿正式移入 tree 层，sky 层草稿清零，两端连接持久化
  await stage(page).click({ position: { x: endX, y: endY } })
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await expect.poll(() => sampleLayerAlpha(page, 1, midX, midY, 2)).toBeGreaterThan(80)

  const committed = await download(page)
  const wire = committed.children.find(item => item.tag === 'Line')!
  expect(wire.userData.connections).toEqual({
    start: { targetId: devA.uuid, portIndex: 0 },
    end: { targetId: devB.uuid, portIndex: 0 }
  })

  // 再次起画后按 Esc 取消 -> 移开十字光标后 sky 层原草稿位置完全清零，图形总数仍为 3
  await stage(page).click({ position: { x: 120, y: 360 } })
  await stage(page).hover({ position: { x: 360, y: 360 } })
  await expect.poll(() => sampleLayerAlpha(page, 2, 240, 360, 2)).toBeGreaterThan(80)
  await page.keyboard.press('Escape')
  await stage(page).hover({ position: { x: 60, y: 60 } })
  await expect.poll(() => sampleLayerAlpha(page, 2, 240, 360, 1)).toBe(0)
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
})

test('DX-20261223-02: 平行通道间距修改持久化写入、新建隔离无污染、导出重导后像素级保真', async ({ page }) => {
  await blank(page)

  // 绘制两条水平共线导线（y = 220）
  const drawWire = async (a: [number, number], b: [number, number]) => {
    await btn(page, '导线').click()
    await stage(page).click({ position: { x: a[0], y: a[1] } })
    await stage(page).click({ position: { x: b[0], y: b[1] } })
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
  }
  await drawWire([100, 220], [420, 220])
  await drawWire([120, 220], [400, 220])

  // 默认 10px 间距 => 分别位于 y=215 与 y=225
  await expect.poll(() => sampleLayerAlpha(page, 1, 200, 215, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleLayerAlpha(page, 1, 200, 225, 1)).toBeGreaterThan(80)

  // 打开画布设置，将车道间距修改为 20px => 应分离至 y=210 与 y=230
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  const spacingInput = page.getByRole('spinbutton', { name: '车道间距' })
  await expect(spacingInput).toHaveValue('10')
  await spacingInput.fill('20')
  await spacingInput.press('Enter')

  await expect.poll(() => sampleLayerAlpha(page, 1, 200, 210, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleLayerAlpha(page, 1, 200, 230, 1)).toBeGreaterThan(80)
  await expect.poll(() => sampleLayerAlpha(page, 1, 200, 215, 0)).toBe(0)

  // 导出 JSON 验证 routing 持久化
  const exported = await download(page)
  expect(exported.project.routing).toEqual({
    separateParallelConnectors: true,
    parallelLaneSpacing: 20,
    maxLaneEdges: 8
  })

  // 新建空白工程 -> 验证跨工程零污染，新建工程回退默认 10px
  await fileMenu(page, '新建')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  await expect(page.getByRole('spinbutton', { name: '车道间距' })).toHaveValue('10')

  // 重新导入导出文件 -> 完整恢复 20px 间距配置与像素分离
  await load(page, exported)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('menuitem', { name: '画布设置' }).click()
  await expect(page.getByRole('spinbutton', { name: '车道间距' })).toHaveValue('20')
  expect((await download(page)).project.routing).toEqual(exported.project.routing)
})

test('DX-20261223-02: 编辑器导入坏 JSON 与多处 Schema 异常展示精确行列/路径诊断面板，不破坏原工程且可一键关闭', async ({ page }) => {
  await station(page)
  const original = await download(page)
  const fileInput = page.locator('input[type=file][accept*="json"]')

  // 1. 尾逗号损坏 JSON -> 展示精确行号、列号与代码片段
  const badSyntax = '{\n  "schemaVersion": 2,\n  "children": [],\n}'
  await fileInput.setInputFiles({
    name: 'trailing-comma.json',
    mimeType: 'application/json',
    buffer: Buffer.from(badSyntax, 'utf8')
  })
  const diagCard = page.getByRole('region', { name: '导入诊断详情' })
  await expect(diagCard).toBeVisible()
  await expect(diagCard).toContainText('第 4 行，第 1 列')
  await expect(diagCard).toContainText('尾逗号')
  await expect(page.locator('.dx-project-title')).toContainText(original.project.name)

  // 2. 多处 Schema 异常 -> 展示结构化 JSON 路径列表
  const multiBad = {
    schemaVersion: 2,
    project: {
      ...emptyProject('坏工程'),
      name: '',
      routing: { parallelLaneSpacing: 99 }
    },
    children: [
      { tag: 'Rect', uuid: 'bad-r', position: [10, 'oops'], width: 20, height: 20 },
      {
        tag: 'Img', uuid: 'bad-i', size: [40, 40],
        src: 'data:image/svg+xml,%3Csvg%2F%3E',
        userData: { ellipseData: [{ x: 'bad', y: 10 }] }
      }
    ]
  }
  await load(page, multiBad)
  await expect(diagCard).toBeVisible()
  await expect(diagCard).toContainText('project.name')
  await expect(diagCard).toContainText('project.routing.parallelLaneSpacing')
  await expect(diagCard).toContainText('children[0].position')
  await expect(diagCard).toContainText('children[1].userData.ellipseData[0].x')

  // 支持一键关闭诊断面板，且原工程完整无损
  await diagCard.getByRole('button', { name: '关闭导入诊断' }).click()
  await expect(diagCard).toBeHidden()
  expect(await download(page)).toEqual(original)
})

test('DX-20261223-02: 运行查看器导入损坏 JSON 与多处 Schema 异常展示行列与路径列表，随后仍可打开正常文件', async ({ page }) => {
  await page.goto('./?mode=viewer')
  const fileInput = page.locator('input[type=file][accept*="json"]')
  const alert = page.getByRole('alert')

  // 1. 截断 JSON
  await fileInput.setInputFiles({
    name: 'truncated.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{\n  "schemaVersion": 2,\n  "project": {\n    "name": "未闭合', 'utf8')
  })
  await expect(alert).toBeVisible()
  await expect(alert).toContainText('第 4 行')
  await expect(alert.getByRole('list', { name: '导入错误明细列表' })).toBeVisible()

  // 2. Schema 多错
  const multiBad = {
    schemaVersion: 2,
    project: { ...emptyProject('坏工程'), background: 'invalid' },
    children: [{ tag: 'Rect', uuid: 'r1', position: ['x', 0], width: 10, height: 10 }]
  }
  await fileInput.setInputFiles({
    name: 'multi-bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(multiBad), 'utf8')
  })
  await expect(alert).toContainText('project.background')
  await expect(alert).toContainText('children[0].position')

  // 3. 随后正常打开有效工程
  const validDoc = {
    schemaVersion: 2,
    project: emptyProject('诊断后正常工程'),
    children: [{ tag: 'Rect', uuid: 'ok-1', name: '箱体', width: 80, height: 50, style: { fillStyle: '#32679A' } }]
  }
  await fileInput.setInputFiles({
    name: 'ok.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(validDoc), 'utf8')
  })
  await expect(page.locator('.dx-run')).toBeVisible()
  await expect(page.locator('.dx-run-title')).toContainText('诊断后正常工程')
})
