import { readFile } from 'node:fs/promises'
import { emptyProject } from '../src/monitor/model'
import {
  blank,
  download,
  expect,
  fileMenu,
  load,
  openEditor,
  openEngineeringMenu,
  test,
  type Page
} from './fixtures'

async function downloadFullSvg(
  page: Page,
  bgLabel: '工程底色' | '白色背景' | '透明背景'
): Promise<string> {
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '导出全图 SVG' }).click()
  const [svgDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }),
    page.getByRole('group', { name: '全图 SVG 背景' }).getByRole('menuitem', { name: bgLabel }).click()
  ])
  expect(svgDownload.suggestedFilename()).toMatch(/\.svg$/)
  return readFile(await svgDownload.path(), 'utf8')
}

async function downloadFullPngBase64(
  page: Page,
  bgLabel: '工程底色' | '白色背景' | '透明背景'
): Promise<string> {
  await openEngineeringMenu(page, '文件')
  await page.getByRole('menuitem', { name: '导出全图 PNG' }).click()
  const [pngDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }),
    page.getByRole('group', { name: '全图 PNG 背景' }).getByRole('menuitem', { name: bgLabel }).click()
  ])
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/)
  return (await readFile(await pngDownload.path())).toString('base64')
}

async function assertZeroHardClipWithoutEllipsis(page: Page, contextLabel: string) {
  const violations = await page.evaluate(() => {
    const out: string[] = []
    const isVisible = (el: Element): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false
      if (el.hidden || el.closest('[hidden]')) return false
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false
      if (el.classList.contains('ant-select-selection-search-mirror')) return false
      const r = el.getBoundingClientRect()
      return r.width > 0.5 && r.height > 0.5
    }
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (!isVisible(el)) continue
      if (['SCRIPT', 'STYLE', 'SVG', 'PATH', 'CANVAS', 'INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) continue
      const cs = getComputedStyle(el)
      const clipsX = cs.overflowX === 'hidden' || cs.overflowX === 'clip'
      const scrollableX = cs.overflowX === 'auto' || cs.overflowX === 'scroll'
      if (!clipsX || scrollableX || el.scrollWidth <= el.clientWidth + 1) continue
      const hasOverflowChild = Array.from(el.children).some(
        c => c instanceof HTMLElement && c.scrollWidth > c.clientWidth + 1
      )
      if (hasOverflowChild || el.children.length > 3) continue
      const text = (el.textContent || '').trim().replace(/\s+/g, ' ')
      if (!text) continue
      if (cs.textOverflow !== 'ellipsis') {
        out.push(`NO_ELLIPSIS:${el.tagName}.${el.className}:${text.slice(0, 40)}`)
      } else if (!el.closest('[title]')) {
        out.push(`MISSING_TITLE:${el.tagName}.${el.className}:${text.slice(0, 40)}`)
      }
    }
    return out
  })
  expect(violations, `${contextLabel} should have 0 hard-clipped elements or missing titles`).toEqual([])
}

test('DX-ROADMAP-01 AC1~AC4 & AC7: 选区准入剥离、可视化打端口防重入、旋转镜像正交出线吸附跟随、离线自包含往返与双主题 PNG/SVG 导出', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // --- AC1.1 空选菜单置灰（v2 左栏「+ 新建图元」直达模板新建，选区烘焙菜单在空选时保持禁用） ---
  await openEngineeringMenu(page, '编辑')
  await expect(page.getByRole('button', { name: '制作自定义图元', exact: true })).toBeDisabled()
  await page.locator('.dx-menu').getByRole('button', { name: '放置', exact: true }).click()
  await expect(page.getByRole('button', { name: '制作自定义图元', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')

  // --- AC1.2 构造含「矩形 + 折线 + 文字 + 混入导线」的复合图纸并全选打开制作器 ---
  const compositeDoc = {
    schemaVersion: 2,
    project: emptyProject('自定义图元验收工程'),
    children: [
      {
        uuid: 'valve-rect',
        tag: 'Rect',
        name: '阀体边框',
        position: [120, 120],
        width: 100,
        height: 60,
        style: {
          fillStyle: '#FFFFFF',
          strokeStyle: '#1F5C48',
          lineWidth: 2
        }
      },
      {
        uuid: 'valve-cross',
        tag: 'Line',
        name: '阀芯折线',
        position: [120, 120],
        points: [
          [16, 14],
          [50, 30],
          [84, 14],
          [84, 46],
          [50, 30],
          [16, 46],
          [16, 14]
        ],
        userData: { role: 'drawing', pathKind: 'curve' },
        style: {
          strokeStyle: '#2C5E58',
          lineWidth: 2
        }
      },
      {
        uuid: 'valve-label',
        tag: 'Text',
        name: '阀门文字',
        position: [170, 150],
        text: 'MV',
        style: {
          fillStyle: '#162423',
          fontSize: 14,
          fontWeight: 600,
          textAlign: 'center',
          textBaseline: 'middle'
        }
      },
      {
        uuid: 'mixed-wire',
        tag: 'Line',
        name: '混入导线',
        position: [60, 150],
        points: [
          [0, 0],
          [60, 0]
        ],
        userData: { role: 'wire', connections: {} },
        style: {
          strokeStyle: '#254F82',
          lineWidth: 2
        }
      }
    ]
  }

  await load(page, compositeDoc)
  await expect(page.locator('.dx-status')).toContainText('4 个图形')

  // 全选 4 个对象（3 个矢量图形 + 1 条混入导线）
  await page.locator('#dx_container').click({ position: { x: 80, y: 120 } })
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyA' : 'Control+KeyA')
  await expect(page.locator('.dx-status')).toContainText('已选择 4 个')

  // 从右侧检查器顶部点击「制作自定义图元」
  await page.getByRole('button', { name: '制作自定义图元', exact: true }).click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()
  await expect(makerModal.getByTestId('symbol-strip-notice')).toContainText('已自动忽略选中的 1 条导线')
  // v2 选区制作自动预置智能双端口，点击「清空端口」后展示零端口提示
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(2)
  await makerModal.getByRole('button', { name: '清空端口', exact: true }).click()
  await expect(makerModal.getByTestId('symbol-zero-port-hint')).toContainText('未添加端口')

  // 验证未保存改动时按取消触发二次确认，放弃后画布选区与图元 0 变动
  await makerModal.getByLabel('图元名称').fill('放弃草稿测试')
  await makerModal.getByRole('button', { name: '取消', exact: true }).click()
  await expect(makerModal).toContainText('当前自定义图元有未保存的改动')
  await makerModal.getByRole('button', { name: '放弃修改' }).click()
  await expect(makerModal).toHaveCount(0)
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  await expect(page.locator('.dx-status')).toContainText('已选择 4 个')

  // --- AC2 从顶栏「工程菜单 → 放置 → 自定义图元」重新进入制作器，打 2 个边缘吸附端口并防重入保存 ---
  await openEngineeringMenu(page, '放置')
  await page.locator('.dx-insert-menu').getByRole('button', { name: '制作自定义图元', exact: true }).click()
  await expect(makerModal).toBeVisible()
  await makerModal.getByRole('button', { name: '清空端口', exact: true }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(0)

  const previewBox = makerModal.getByTestId('symbol-maker-box')
  const boxRect = (await previewBox.boundingBox())!
  const midY = Math.round(boxRect.height / 2)

  // 点击左边缘内侧 3px 处 -> 自动吸附 rx=0, dir='left'
  await previewBox.click({ position: { x: 3, y: midY } })
  await expect(makerModal.locator('.dx-sym-port-row').nth(0).locator('.dx-sym-dir-select')).toHaveAttribute('data-value', 'left')
  await expect(makerModal.getByLabel('端口 1 位置百分比')).toHaveValue('50')

  // 在距端口 1 小于 6px 处（偏移 8px 避开 20x20 端口按钮本身但 baseSize 距离 < 6px）点击 -> 拦截重合提示，端口总数仍为 1
  await previewBox.click({ position: { x: 2, y: midY + 11 } })
  await expect(makerModal).toContainText('两端口间距不能小于 6 px')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(1)

  // 点击右边缘内侧 3px 处 -> 自动吸附 rx=1, dir='right'
  await previewBox.click({ position: { x: Math.round(boxRect.width - 3), y: midY } })
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(2)
  await expect(makerModal.locator('.dx-sym-port-row').nth(1).locator('.dx-sym-dir-select')).toHaveAttribute('data-value', 'right')
  await expect(makerModal.getByLabel('端口 2 位置百分比')).toHaveValue('50')

  // 改名为 IN / OUT，设置图元名称与关键词
  await makerModal.getByLabel('端口 1 名称').fill('IN')
  await makerModal.getByLabel('端口 2 名称').fill('OUT')
  await makerModal.getByLabel('图元名称').fill('智能电动阀')
  await makerModal.getByLabel('图元分类').fill('阀门组件')
  await makerModal.getByLabel('检索关键词').fill('MVALVE 电动阀')

  await assertZeroHardClipWithoutEllipsis(page, 'symbol-maker-modal-light')

  // 连续同步双点「保存到我的图元」验证防重入仅写入 1 条
  await makerModal.getByRole('button', { name: '保存自定义图元' }).evaluate((btn: HTMLButtonElement) => {
    btn.click()
    btn.click()
  })
  await expect(makerModal).toHaveCount(0)

  const personalSection = page.getByRole('region', { name: '我的图元' }).or(page.locator('section[aria-label="我的图元"]'))
  await expect(personalSection).toBeVisible()
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(1)
  await expect(personalSection.getByRole('button', { name: '放置智能电动阀' })).toBeVisible()

  // 顶部搜索框按关键词检索命中自定义图元
  const searchInput = page.getByRole('textbox', { name: '搜索图元' })
  await searchInput.fill('MVALVE')
  await expect(personalSection.getByRole('button', { name: '放置智能电动阀' })).toBeVisible()
  await searchInput.fill('')

  // --- 新建空白工程放置 2 个「智能电动阀」，对第 1 个执行缩放 + 旋转 90° + 水平翻转（镜像） ---
  await fileMenu(page, '新建')
  await expect(page.locator('.dx-status')).toContainText('0 个图形')

  const stage = page.locator('#dx_container')
  await personalSection.getByRole('button', { name: '放置智能电动阀' }).dragTo(stage, {
    targetPosition: { x: 240, y: 200 }
  })
  await expect(page.locator('.dx-status')).toContainText('1 个图形')

  // AC1.3 选中已有自定义图元触发制作快捷键必须明确拒绝嵌套制作（右侧检查器自动隐藏不可烘焙选区入口）
  await expect(page.getByRole('button', { name: '制作自定义图元', exact: true })).toHaveCount(0)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+KeyK' : 'Control+Alt+KeyK')
  await expect(page.locator('.ant-message')).toContainText('暂不支持将已有自定义图元嵌套制作成新图元')
  await expect(page.locator('.dx-symbol-maker-modal')).toHaveCount(0)

  // 对第 1 个实例执行缩放（宽 120、高 80）+ 顺时针旋转 90° + 水平翻转（镜像）
  const widthInput = page.getByRole('spinbutton', { name: '宽度' })
  const heightInput = page.getByRole('spinbutton', { name: '高度' })
  await widthInput.fill('120')
  await widthInput.press('Enter')
  await heightInput.fill('80')
  await heightInput.press('Enter')

  await openEngineeringMenu(page, '格式')
  await page.getByRole('button', { name: '顺时针旋转90度' }).click()
  await openEngineeringMenu(page, '格式')
  await page.getByRole('button', { name: '水平翻转' }).click()

  // 点击卡片放置第 2 个实例在右下方 (460, 340)
  await personalSection.getByRole('button', { name: '放置智能电动阀' }).click()
  await stage.click({ position: { x: 460, y: 340 } })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  // 读取两个自定义图元在世界坐标系下的精确端口位置，计算在 #dx_container 内的点击坐标
  const beforeWireDoc = await download(page)
  expect(beforeWireDoc.children).toHaveLength(2)
  const [symA, symB] = beforeWireDoc.children

  // 计算经旋转+水平镜像后 symA 的端口 1 (OUT: rx=1, ry=0.5) 与未旋转 symB 的端口 0 (IN: rx=0, ry=0.5) 的屏幕坐标
  // 在新建空白工程默认 camera (zoom=1, position=[0,0]) 下，标尺偏移为 0（Scene 直接占满 #dx_container），
  // 用 canvas 尺寸与 camera 精确换算或直接计算世界坐标：
  // symA: size=[120, 80], rotate=PI/2, scale=[-1, 1] 或翻转后的矩阵，直接读取导出前后的端口矩阵规律
  const portClientCoords = await page.evaluate(
    ({ a, b }) => {
      const applyMat = (
        pos: [number, number],
        rot: number,
        sc: [number, number],
        offset: [number, number],
        px: number,
        py: number
      ) => {
        const cos = Math.cos(rot)
        const sin = Math.sin(rot)
        // Object2D.matrix = T(pos) * R(rot) * S(scale) * T(offset)
        const lx = offset[0] + px
        const ly = offset[1] + py
        const sx = lx * sc[0]
        const sy = ly * sc[1]
        return {
          x: pos[0] + cos * sx - sin * sy,
          y: pos[1] + sin * sx + cos * sy
        }
      }
      const calcPort = (node: typeof a, idx: number) => {
        const p = node.userData.ellipseData[idx]
        const base = node.userData.portSize
        const px = (p.x * node.size[0]) / base[0]
        const py = (p.y * node.size[1]) / base[1]
        return applyMat(
          node.position,
          node.rotate ?? 0,
          node.scale ?? [1, 1],
          node.offset ?? [0, 0],
          px,
          py
        )
      }
      return {
        aOut: calcPort(a, 1),
        bIn: calcPort(b, 0),
        aCenter: applyMat(
          a.position,
          a.rotate ?? 0,
          a.scale ?? [1, 1],
          a.offset ?? [0, 0],
          a.size[0] / 2,
          a.size[1] / 2
        )
      }
    },
    { a: symA, b: symB }
  )

  // --- AC3 拉导线靠近旋转+镜像后的端口吸附连通，验证首段按变换后方向正交出线 ---
  await page.getByRole('button', { name: '导线', exact: true }).click()
  // 靠近端口 3px 内自动吸附
  await stage.click({ position: { x: portClientCoords.aOut.x + 2, y: portClientCoords.aOut.y - 2 } })
  await stage.click({ position: { x: portClientCoords.bIn.x - 2, y: portClientCoords.bIn.y + 2 } })
  await page.keyboard.press('Escape')
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  // 两个二端口阀门已连通中间 1 对端口，导线 0 悬空，仅剩外侧 2 个未接线端口待检
  await expect(page.locator('.dx-status')).toContainText('2 项待检查')

  const wiredDoc = await download(page)
  const wire = wiredDoc.children.find(n => n.userData?.role === 'wire')!
  expect(wire.userData.connections).toEqual({
    start: { targetId: symA.uuid, portIndex: 1 },
    end: { targetId: symB.uuid, portIndex: 0 }
  })

  // 验证每一段导线严格正交，且首段出线方向等于旋转 90° + 水平翻转后的世界方向 ('down')
  const wireWorldPts = wire.points.map((pt: [number, number]) => [
    wire.position[0] + pt[0],
    wire.position[1] + pt[1]
  ])
  expect(wireWorldPts.length).toBeGreaterThanOrEqual(3)
  for (let i = 0; i < wireWorldPts.length - 1; i++) {
    const dx = Math.abs(wireWorldPts[i + 1][0] - wireWorldPts[i][0])
    const dy = Math.abs(wireWorldPts[i + 1][1] - wireWorldPts[i][1])
    expect(Math.min(dx, dy)).toBeLessThan(1e-3)
  }
  // 原 OUT dir='right' -> 顺时针旋转90° 变 'down' -> 水平翻转绕中心翻转 X 不改变垂直朝向，首段仍向 'down' (dy > 0, dx === 0)
  expect(Math.abs(wireWorldPts[1][0] - wireWorldPts[0][0])).toBeLessThan(1e-3)
  expect(wireWorldPts[1][1] - wireWorldPts[0][1]).toBeGreaterThan(10)

  // 选中导线 -> 验证右侧「接线关系」显示自定义端口名「端口 2 · OUT」与「端口 1 · IN」
  const midSegX = (wireWorldPts[1][0] + wireWorldPts[2][0]) / 2
  const midSegY = (wireWorldPts[1][1] + wireWorldPts[2][1]) / 2
  await stage.click({ position: { x: midSegX, y: midSegY } })
  const relations = page.getByLabel('接线关系')
  await expect(relations).toContainText('端口 2 · OUT')
  await expect(relations).toContainText('端口 1 · IN')

  // 选中自定义图元 A -> 验证右侧「接线关系」显示「起点 · 端口 2 · OUT」，且拖动/方向键移动图元时导线跟随重算
  await stage.click({ position: { x: portClientCoords.aCenter.x, y: portClientCoords.aCenter.y } })
  await expect(relations).toContainText('起点 · 端口 2 · OUT')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const movedDoc = await download(page)
  const movedWire = movedDoc.children.find(n => n.userData?.role === 'wire')!
  const movedStartY = movedWire.position[1] + movedWire.points[0][1]
  expect(movedStartY).toBeCloseTo(wireWorldPts[0][1] + 10, 1)
  await expect(page.locator('.dx-status')).toContainText('2 项待检查')

  // 撤销与重做无残留
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  const undoneMoveDoc = await download(page)
  const undoneWire = undoneMoveDoc.children.find(n => n.userData?.role === 'wire')!
  expect(undoneWire.position[1] + undoneWire.points[0][1]).toBeCloseTo(wireWorldPts[0][1], 1)
  await page.getByRole('button', { name: '重做', exact: true }).click()
  await page.getByRole('button', { name: '重做', exact: true }).click()
  expect(await download(page)).toEqual(movedDoc)

  // --- AC7 双主题切换 + 导出 PNG 与 SVG 验证无报错且有像素墨迹 ---
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await assertZeroHardClipWithoutEllipsis(page, 'dark-theme-with-custom-symbols')
  const exportedSvg = await downloadFullSvg(page, '透明背景')
  const exportedPngB64 = await downloadFullPngBase64(page, '工程底色')
  const exportHealth = await page.evaluate(
    async ({ svgXml, pngB64 }) => {
      const doc = new DOMParser().parseFromString(svgXml, 'image/svg+xml')
      const parserError = doc.querySelector('parsererror')?.textContent ?? null
      const img = new Image()
      img.src = 'data:image/png;base64,' + pngB64
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const ctx = c.getContext('2d')!
      ctx.drawImage(img, 0, 0)
      const data = ctx.getImageData(0, 0, c.width, c.height).data
      let nonBg = 0
      const r0 = data[0],
        g0 = data[1],
        b0 = data[2]
      for (let i = 0; i < data.length; i += 16) {
        if (Math.abs(data[i] - r0) + Math.abs(data[i + 1] - g0) + Math.abs(data[i + 2] - b0) > 20) {
          nonBg++
        }
      }
      return { parserError, pngW: img.width, pngH: img.height, nonBg }
    },
    { svgXml: exportedSvg, pngB64: exportedPngB64 }
  )
  expect(exportHealth.parserError).toBeNull()
  expect(exportHealth.pngW).toBeGreaterThan(100)
  expect(exportHealth.nonBg).toBeGreaterThan(50)
  await page.getByRole('button', { name: '切换亮色主题' }).click()

  // --- AC4 清空 localStorage 本地个人图元库 -> 重新导入工程 JSON，验证 100% 离线还原且绝不污染本地个人库 ---
  await fileMenu(page, '新建')
  await page.evaluate(() => {
    window.localStorage.removeItem('dx-editor-custom-symbols-v1')
    window.localStorage.removeItem('dx-editor-draft-v1')
  })
  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(0)

  await load(page, movedDoc)
  await expect(page.locator('.dx-status')).toContainText('3 个图形')
  await expect(page.locator('.dx-status')).toContainText('2 项待检查')

  // 「当前工程图元」自动展示去重后的 1 个自定义图元，而「我的图元」与 localStorage 仍为空（0 污染）
  const projectSection = page.locator('section[aria-label="当前工程图元"]')
  await expect(projectSection).toBeVisible()
  await expect(projectSection.locator('.dx-custom-symbol-card')).toHaveCount(1)
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(0)
  expect(await page.evaluate(() => window.localStorage.getItem('dx-editor-custom-symbols-v1'))).toBeNull()

  // 重新导出的工程与导入工程完全一致（图元、全部端口与连线 100% 无损）
  const roundtripDoc = await download(page)
  expect(roundtripDoc.children).toEqual(movedDoc.children)
})

test('DX-ROADMAP-01 AC5 & AC6: 编辑/删除已使用图元不影响画布旧实例、图元包导出导入与冲突策略、恶意包拦截及 Quota/损坏恢复容错', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })

  // 先等待工作台挂载完成，再在 localStorage 注入损坏内容并刷新页面，验证启动自动备份恢复温和提示条
  await openEditor(page)
  await page.evaluate(() => {
    window.localStorage.setItem('dx-editor-custom-symbols-v1', '{broken-json-payload')
  })
  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  const corruptNotice = page.getByTestId('custom-symbol-corrupt-notice')
  await expect(corruptNotice).toBeVisible()
  expect(await page.evaluate(() => window.localStorage.getItem('dx-editor-custom-symbols-corrupt-v1'))).toBe(
    '{broken-json-payload'
  )
  await corruptNotice.getByRole('button', { name: '关闭图元库恢复提示' }).click()
  await expect(corruptNotice).toHaveCount(0)

  await blank(page)

  // 绘制一个矩形制作为带 2 个端口的自定义图元「母联刀闸」
  const simpleDoc = {
    schemaVersion: 2,
    project: emptyProject('图元库管理测试'),
    children: [
      {
        uuid: 'sw-box',
        tag: 'Rect',
        name: '刀闸框',
        position: [100, 100],
        width: 80,
        height: 50,
        style: { fillStyle: '#FFFFFF', strokeStyle: '#2C5E58', lineWidth: 2 }
      }
    ]
  }
  await load(page, simpleDoc)
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+KeyA' : 'Control+KeyA')
  await page.getByRole('button', { name: '制作自定义图元', exact: true }).click()

  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()
  await makerModal.getByLabel('图元名称').fill('母联刀闸')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(2)
  await makerModal.getByLabel('端口 1 名称').fill('A1')
  await makerModal.getByLabel('端口 2 名称').fill('B1')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  // 新建空白图纸，放置 2 个「母联刀闸」并用导线连通
  await fileMenu(page, '新建')
  const personalSection = page.locator('section[aria-label="我的图元"]')
  const stage = page.locator('#dx_container')
  await personalSection.getByRole('button', { name: '放置母联刀闸' }).dragTo(stage, {
    targetPosition: { x: 200, y: 200 }
  })
  await personalSection.getByRole('button', { name: '放置母联刀闸' }).dragTo(stage, {
    targetPosition: { x: 420, y: 200 }
  })
  const placedDoc = await download(page)
  const [oldA, oldB] = placedDoc.children
  const pA = [oldA.position[0] + oldA.userData.ellipseData[1].x, oldA.position[1] + oldA.userData.ellipseData[1].y]
  const pB = [oldB.position[0] + oldB.userData.ellipseData[0].x, oldB.position[1] + oldB.userData.ellipseData[0].y]

  await page.getByRole('button', { name: '导线', exact: true }).click()
  await stage.click({ position: { x: pA[0], y: pA[1] } })
  await stage.click({ position: { x: pB[0], y: pB[1] } })
  const snapshotBeforeEdit = await download(page)

  // --- AC5.1 编辑库中已被使用的「母联刀闸」（新增第 3 端口并改端口名），验证画布旧实例 100% 不受影响 ---
  await personalSection.getByRole('button', { name: '编辑母联刀闸' }).click()
  await expect(makerModal).toBeVisible()
  await makerModal.getByLabel('端口 1 名称').fill('A1_NEW')
  await makerModal.getByRole('button', { name: '添加端口' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(3)
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  const snapshotAfterEdit = await download(page)
  expect(snapshotAfterEdit).toEqual(snapshotBeforeEdit)

  // 验证手动新建重名图元时弹出二选一「另存为新图元」
  const stageBox = (await stage.boundingBox())!
  await page.getByRole('button', { name: '矩形', exact: true }).click()
  await page.mouse.move(stageBox.x + 120, stageBox.y + 340)
  await page.mouse.down()
  await page.mouse.move(stageBox.x + 190, stageBox.y + 395)
  await page.mouse.up()
  await stage.click({ position: { x: 155, y: 368 } })
  await page.getByRole('button', { name: '制作自定义图元', exact: true }).click()
  await expect(makerModal).toBeVisible()
  await makerModal.getByLabel('图元名称').fill('母联刀闸')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  const dupPrompt = makerModal.getByTestId('symbol-duplicate-prompt')
  await expect(dupPrompt).toBeVisible()
  await dupPrompt.getByRole('button', { name: '另存为新图元' }).click()
  await expect(makerModal).toHaveCount(0)
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(2)
  await expect(personalSection.getByRole('button', { name: '放置母联刀闸 (2)' })).toBeVisible()

  // --- AC6.1 导出 .json 图元包 ---
  const [packDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 5000 }),
    personalSection.getByRole('button', { name: '导出图元包' }).click()
  ])
  const packJsonText = await readFile(await packDownload.path(), 'utf8')
  const parsedPack = JSON.parse(packJsonText)
  expect(parsedPack.format).toBe('dx-custom-symbols')
  expect(parsedPack.version).toBe(1)
  expect(parsedPack.symbols).toHaveLength(2)

  // --- AC5.2 删除库中已被图纸使用的「母联刀闸」，验证确认提示且画布旧实例与连线完好无损 ---
  await personalSection.getByRole('button', { name: '删除母联刀闸', exact: true }).click()
  const confirmModal = page.getByRole('dialog').filter({ hasText: '仅从个人图元库移除' })
  await expect(confirmModal).toBeVisible()
  await confirmModal.getByRole('button', { name: '确认移除' }).click()
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(1)

  // 删除另存的「母联刀闸 (2)」使个人库清空，同时验证画布上的旧「母联刀闸」及连线依然完好
  await personalSection.getByRole('button', { name: '删除母联刀闸 (2)', exact: true }).click()
  await page.getByRole('dialog').filter({ hasText: '仅从个人图元库移除' }).getByRole('button', { name: '确认移除' }).click()
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(0)

  const afterDeleteDoc = await download(page)
  expect(afterDeleteDoc.children.filter(c => c.name === '母联刀闸')).toHaveLength(2)
  expect(afterDeleteDoc.children.find(c => c.userData?.role === 'wire')?.userData.connections).toEqual(
    snapshotBeforeEdit.children.find(c => c.userData?.role === 'wire')?.userData.connections
  )

  // --- AC6.2 空库导入 .json 图元包还原 -> 重复导入验证「跳过同名」与「保留两者」冲突策略 ---
  await personalSection.getByRole('button', { name: '导入图元包' }).click()
  const packModal = page.locator('.dx-symbol-pack-modal')
  await expect(packModal).toBeVisible()
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'pack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(packJsonText)
  })
  await expect(packModal).toHaveCount(0)
  await expect(page.locator('.ant-message')).toContainText('新增 2 个')
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(2)

  // 重复导入 1：默认「跳过同名」-> 新增 0，跳过 2，库总数仍为 2
  await personalSection.getByRole('button', { name: '导入图元包' }).click()
  await expect(packModal).toBeVisible()
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'pack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(packJsonText)
  })
  await expect(packModal).toHaveCount(0)
  await expect(page.locator('.ant-message')).toContainText('跳过 2 个')
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(2)

  // 重复导入 2：选择「保留两者（自动重命名+新 ID）」-> 新增 2，库总数变为 4
  await personalSection.getByRole('button', { name: '导入图元包' }).click()
  await expect(packModal).toBeVisible()
  await packModal.getByText('保留两者（自动重命名+新 ID）').click()
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'pack.json',
    mimeType: 'application/json',
    buffer: Buffer.from(packJsonText)
  })
  await expect(packModal).toHaveCount(0)
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(4)

  const beforeMaliciousRaw = await page.evaluate(() =>
    window.localStorage.getItem('dx-editor-custom-symbols-v1')
  )

  // --- AC6.3 导入恶意 <script> 图元包与损坏 JSON 包：整包拒绝、结构化报错且原本地库 0 改动 ---
  await personalSection.getByRole('button', { name: '导入图元包' }).click()
  await expect(packModal).toBeVisible()

  const maliciousPack = {
    format: 'dx-custom-symbols',
    version: 1,
    symbols: [
      {
        ...parsedPack.symbols[0],
        id: 'sym_evil_xss',
        name: '恶意图元',
        svgSrc:
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><script>alert(1)</script><rect width="40" height="40"/></svg>'
          )
      }
    ]
  }
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'evil.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(maliciousPack))
  })
  await expect(packModal.getByTestId('symbol-pack-import-error')).toContainText('本地个人图元库 0 改动')
  expect(await page.evaluate(() => window.localStorage.getItem('dx-editor-custom-symbols-v1'))).toBe(
    beforeMaliciousRaw
  )

  // 损坏 JSON 同样整包拒绝且 0 改动
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'broken.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{ invalid json ')
  })
  await expect(packModal.getByTestId('symbol-pack-import-error')).toContainText('本地个人图元库 0 改动')
  expect(await page.evaluate(() => window.localStorage.getItem('dx-editor-custom-symbols-v1'))).toBe(
    beforeMaliciousRaw
  )

  // --- AC6.4 模拟 QuotaExceededError：清晰提示不崩溃，原库保持 100% 无损 ---
  await page.evaluate(() => {
    const rawSetItem = Storage.prototype.setItem
    ;(window as unknown as { __restoreSetItem?: () => void }).__restoreSetItem = () => {
      Storage.prototype.setItem = rawSetItem
    }
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === 'dx-editor-custom-symbols-v1') {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError')
      }
      return rawSetItem.call(this, key, value)
    }
  })

  await packModal.getByText('保留两者（自动重命名+新 ID）').click()
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'quota-test.json',
    mimeType: 'application/json',
    buffer: Buffer.from(packJsonText)
  })
  await expect(packModal.getByTestId('symbol-pack-import-error')).toContainText('浏览器本地存储空间已满')
  expect(await page.evaluate(() => window.localStorage.getItem('dx-editor-custom-symbols-v1'))).toBe(
    beforeMaliciousRaw
  )

  await page.evaluate(() => {
    ;(window as unknown as { __restoreSetItem?: () => void }).__restoreSetItem?.()
  })
  await packModal.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(packModal).toHaveCount(0)
  await expect(personalSection.locator('.dx-custom-symbol-card')).toHaveCount(4)
})
