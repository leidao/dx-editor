import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { emptyProject } from '../src/monitor/model'
import {
  blank,
  download,
  expect,
  fileMenu,
  load,
  openEngineeringMenu,
  test,
  type Page
} from './fixtures'

const MAKE_SYMBOL_SHORTCUT =
  process.platform === 'darwin' ? 'Meta+Alt+KeyK' : 'Control+Alt+KeyK'
const MOD_KEY = process.platform === 'darwin' ? 'Meta' : 'Control'

async function maybeShot(page: Page, filename: string) {
  const dir = process.env.DX_V2_SCREENSHOT_DIR
  if (!dir) return
  await page.screenshot({
    path: path.join(dir, filename),
    animations: 'disabled'
  })
}

/**
 * 在真实浏览器 DOM 内按有效不透明背景逐元素核算 WCAG 2.1 文本对比度（断言 >= 4.5:1）。
 */
async function assertContainerWcagContrast(page: Page, rootSelector: string, label: string) {
  const violations = await page.evaluate(selector => {
    type Rgba = [number, number, number, number]
    const parseColor = (raw: string): Rgba | null => {
      const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/)
      if (!m) return null
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
    }
    const composite = (fg: Rgba, bg: Rgba): Rgba => {
      const a = fg[3] + bg[3] * (1 - fg[3])
      if (a <= 0) return [0, 0, 0, 0]
      return [
        (fg[0] * fg[3] + bg[0] * bg[3] * (1 - fg[3])) / a,
        (fg[1] * fg[3] + bg[1] * bg[3] * (1 - fg[3])) / a,
        (fg[2] * fg[3] + bg[2] * bg[3] * (1 - fg[3])) / a,
        a
      ]
    }
    const resolveEffectiveBg = (el: Element): Rgba => {
      const chain: Rgba[] = []
      let cur: Element | null = el
      while (cur) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor)
        if (bg && bg[3] > 0) {
          chain.push(bg)
          if (bg[3] >= 0.999) break
        }
        cur = cur.parentElement
      }
      const isDark = document.documentElement.dataset.theme === 'dark'
      let acc: Rgba = isDark ? [19, 32, 31, 1] : [251, 249, 244, 1]
      for (let i = chain.length - 1; i >= 0; i--) {
        acc = composite(chain[i], acc)
      }
      return acc
    }
    const lum = ([r, g, b]: Rgba) => {
      const lin = (c: number) => {
        const s = c / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
    }
    const contrast = (a: Rgba, b: Rgba) => {
      const l1 = lum(a)
      const l2 = lum(b)
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
    }

    const root = document.querySelector(selector)
    if (!root) return [`MISSING_ROOT:${selector}`]
    const out: string[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
    let node: Node | null = root
    while (node) {
      if (node instanceof HTMLElement) {
        const cs = getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        const visible =
          !node.hidden &&
          !node.closest('[hidden]') &&
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          Number(cs.opacity) > 0.85 &&
          rect.width > 1 &&
          rect.height > 1 &&
          !node.hasAttribute('disabled') &&
          !node.closest(':disabled')
        if (visible) {
          const directText = Array.from(node.childNodes)
            .filter(n => n.nodeType === Node.TEXT_NODE)
            .map(n => (n.textContent || '').trim())
            .join('')
          if (directText.length > 0) {
            const fgRaw = parseColor(cs.color)
            if (fgRaw) {
              const bg = resolveEffectiveBg(node)
              const fg = fgRaw[3] < 1 ? composite(fgRaw, bg) : fgRaw
              const cr = contrast(fg, bg)
              if (cr < 4.5) {
                out.push(`${node.tagName}.${node.className}("${directText.slice(0, 20)}")=${cr.toFixed(2)}`)
              }
            }
          }
        }
      }
      node = walker.nextNode()
    }
    return out
  }, rootSelector)

  expect(violations, `${label} WCAG AA contrast must be >= 4.5:1`).toEqual([])
}

test('DX-ROADMAP-01 v2 AC1~AC5: 顶置王牌入口(>=12px)、双主题对比度、模板秒开、批量粘贴建口、三级焦点隔离、局部撤销重做与选区 1 秒成件', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // --- AC1: 首屏左侧顶置「我的图元」+「+ 新建图元」>=12px，顶栏和底部悬浮工具岛不堆重复制作器按钮 ---
  const firstLibrarySection = page.locator('.dx-library-scroll > section').first()
  await expect(firstLibrarySection).toHaveAttribute('aria-label', '我的图元')

  const createBtn = firstLibrarySection.getByTestId('library-create-symbol-btn')
  await expect(createBtn).toBeVisible()
  await expect(firstLibrarySection.getByTestId('custom-symbol-empty-guide')).toContainText('还没有自造图元')

  const buttonFontSizes = await firstLibrarySection.locator('button').evaluateAll(btns =>
    btns
      .filter(b => b.getBoundingClientRect().width > 0)
      .map(b => Number.parseFloat(getComputedStyle(b).fontSize))
  )
  expect(buttonFontSizes.length).toBeGreaterThanOrEqual(3)
  for (const fs of buttonFontSizes) {
    expect(fs).toBeGreaterThanOrEqual(12)
  }

  // 顶栏与底部工具岛不放置重复制作器大按钮
  await expect(page.locator('.dx-header').getByRole('button', { name: /制作自定义图元|新建图元/ })).toHaveCount(0)
  await expect(page.locator('.dx-floating-dock').getByRole('button', { name: /制作自定义图元|新建图元/ })).toHaveCount(0)
  // 空选区时右侧检查器与右键菜单均不显示「制作自定义图元」
  await expect(page.locator('.dx-property-side').getByRole('button', { name: '制作自定义图元' })).toHaveCount(0)
  await page.locator('#dx_container').click({ button: 'right', position: { x: 300, y: 260 } })
  const ctxMenu = page.getByTestId('canvas-context-menu')
  await expect(ctxMenu).toBeVisible()
  await expect(ctxMenu.getByRole('menuitem', { name: '制作自定义图元' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(ctxMenu).toHaveCount(0)

  await assertContainerWcagContrast(page, 'section[aria-label="我的图元"]', 'light-personal-empty')

  // --- AC2 + AC3 + AC4: 空选区按 Ctrl/Cmd+Alt+K 秒开「从模板新建」 ---
  await page.keyboard.press(MAKE_SYMBOL_SHORTCUT)
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()
  await expect(makerModal.locator('.ant-modal-title')).toContainText('从模板新建自定义图元')

  // 验证模板新建收敛于 5 组预设参数（8 底板、6 布局、中心标注、5 色点、3 尺寸胶囊，0 自由取色器）
  await expect(makerModal.locator('.dx-sym-kind-tile')).toHaveCount(8)
  await expect(makerModal.locator('.dx-sym-layout-card')).toHaveCount(6)
  await expect(makerModal.locator('.dx-sym-color-dot')).toHaveCount(5)
  await expect(makerModal.locator('.dx-sym-size-pill')).toHaveCount(3)
  await expect(makerModal.locator('.ant-color-picker-trigger')).toHaveCount(0)

  // 选择「工业阀门」、改中心标注、选石青蓝与标准 96×96
  await makerModal.getByRole('button', { name: '底板 工业阀门' }).click()
  await makerModal.getByLabel('中心标注文字').fill('HV-101')
  await makerModal.getByRole('button', { name: '主色调 石青蓝' }).click()

  // 悬停舞台左边缘 25% 刻度附近验证磁吸刻度提示线展示，再截图白日模板全貌
  const previewBox = makerModal.getByTestId('symbol-maker-box')
  const pBox = (await previewBox.boundingBox())!
  await page.mouse.move(pBox.x + 2, pBox.y + pBox.height * 0.25)
  await expect(makerModal.getByTestId('symbol-snap-guide')).toContainText('25%')
  await assertContainerWcagContrast(page, '.dx-symbol-maker-modal .ant-modal-content', 'light-maker-template')

  // --- M2 + m4 几何实测：端口表 4 列控件 border-box 零重叠且支持完整显示 100 ---
  const pctFirstInput = makerModal.getByLabel('端口 1 位置百分比')
  await pctFirstInput.fill('100')
  await pctFirstInput.blur()
  await expect(pctFirstInput).toHaveValue('100')

  const row1Geometry = await makerModal.locator('.dx-sym-port-row').first().evaluate(row => {
    const nameInput = row.querySelector('input.dx-sym-native-input:not(.is-num)') as HTMLInputElement
    const nameRect = nameInput.getBoundingClientRect()
    const dirRect = row.querySelector('.dx-sym-dir-select')!.getBoundingClientRect()
    const pctInput = row.querySelector('input.dx-sym-native-input.is-num') as HTMLInputElement
    const pctRect = pctInput.getBoundingClientRect()
    const delRect = row.querySelector('button.dx-sym-port-del')!.getBoundingClientRect()
    return {
      nameBoxSizing: getComputedStyle(nameInput).boxSizing,
      pctBoxSizing: getComputedStyle(pctInput).boxSizing,
      pctScrollFits: pctInput.scrollWidth <= pctInput.clientWidth + 1,
      gapNameToDir: dirRect.left - nameRect.right,
      gapDirToPct: pctRect.left - dirRect.right,
      gapPctToDel: delRect.left - pctRect.right
    }
  })
  expect(row1Geometry.nameBoxSizing).toBe('border-box')
  expect(row1Geometry.pctBoxSizing).toBe('border-box')
  expect(row1Geometry.pctScrollFits).toBe(true)
  expect(row1Geometry.gapNameToDir).toBeGreaterThanOrEqual(4)
  expect(row1Geometry.gapDirToPct).toBeGreaterThanOrEqual(4)
  expect(row1Geometry.gapPctToDel).toBeGreaterThanOrEqual(4)

  await pctFirstInput.fill('50')
  await pctFirstInput.blur()
  await expect(pctFirstInput).toHaveValue('50')

  await maybeShot(page, 'v2-r2-maker-template-light.png')

  // --- M1 + m3 几何实测：1440×900 / 1280×800 / 1024×800 视口下（含默认态、对称排口、单排排口、粘贴面板）首屏底栏 100% 露出且无双滚动条 ---
  const browMetrics = await makerModal.locator('.ant-modal-content').evaluate(el => {
    const cs = getComputedStyle(el)
    const probe = document.createElement('span')
    probe.style.color = 'var(--dx-accent)'
    el.appendChild(probe)
    const expectedAccent = getComputedStyle(probe).color
    probe.remove()
    return {
      // Blink 1x DPR 下 CSS border-top: 2.5px 会像素对齐为 2px，2x Retina 下为 2.5px
      borderTopWidth: Number.parseFloat(cs.borderTopWidth),
      borderTopColor: cs.borderTopColor,
      expectedAccent
    }
  })
  expect(browMetrics.borderTopWidth).toBeGreaterThanOrEqual(2)
  expect(browMetrics.borderTopWidth).toBeLessThanOrEqual(3)
  expect(browMetrics.borderTopColor).toBe(browMetrics.expectedAccent)

  const assertStickyFooterVisible = async (vh: number) => {
    const metrics = await makerModal.evaluate(modal => {
      const wrap = modal.closest('.ant-modal-wrap') as HTMLElement | null
      const bodyEl = modal.querySelector('.ant-modal-body') as HTMLElement
      const scrollEl = modal.querySelector('.dx-sym-scroll-body') as HTMLElement
      const footerEl = modal.querySelector('.dx-sym-footer') as HTMLElement
      const saveRect = modal
        .querySelector('button[aria-label="保存自定义图元"]')!
        .getBoundingClientRect()
      const cancelRect = Array.from(footerEl.querySelectorAll('button'))
        .find(b => b.textContent?.trim() === '取消')!
        .getBoundingClientRect()
      return {
        wrapNoOuterScroll: wrap ? wrap.scrollHeight <= wrap.clientHeight + 1 : true,
        bodyOverflow: getComputedStyle(bodyEl).overflowY,
        scrollOverflow: getComputedStyle(scrollEl).overflowY,
        footerBorderTop: Number.parseFloat(getComputedStyle(footerEl).borderTopWidth),
        saveTop: saveRect.top,
        saveBottom: saveRect.bottom,
        cancelBottom: cancelRect.bottom
      }
    })
    expect(metrics.wrapNoOuterScroll).toBe(true)
    expect(metrics.bodyOverflow).toBe('hidden')
    expect(metrics.scrollOverflow).toBe('auto')
    expect(metrics.footerBorderTop).toBeGreaterThanOrEqual(1)
    expect(metrics.saveTop).toBeGreaterThan(0)
    expect(metrics.saveBottom).toBeLessThanOrEqual(vh)
    expect(metrics.cancelBottom).toBeLessThanOrEqual(vh)
  }

  // 1440×900 默认模板态
  await assertStickyFooterVisible(900)

  // 1280×800 默认模板态 + 实拍截图
  await page.setViewportSize({ width: 1280, height: 800 })
  await assertStickyFooterVisible(800)
  await maybeShot(page, 'v2-r2-maker-1280-light.png')

  // 1280×800 展开单排排口、左右对称排口、粘贴批量建口
  await makerModal.getByRole('button', { name: '端口布局 单排排口' }).click()
  await expect(makerModal.getByTestId('layout-params-singleRow')).toBeVisible()
  await assertStickyFooterVisible(800)

  await makerModal.getByRole('button', { name: '端口布局 左右对称排口' }).click()
  await expect(makerModal.getByTestId('layout-params-lrSymmetric')).toBeVisible()
  await makerModal.getByTestId('toggle-port-paste').click()
  await expect(makerModal.getByTestId('port-paste-panel')).toBeVisible()
  await assertStickyFooterVisible(800)

  // 1024×800 同时展开左右对称排口 + 粘贴批量建口面板
  await page.setViewportSize({ width: 1024, height: 800 })
  await assertStickyFooterVisible(800)

  // 恢复 1440×900 与左右双口基线，继续后续批量粘贴与焦点隔离测试
  await page.setViewportSize({ width: 1440, height: 900 })
  await makerModal.getByRole('button', { name: '端口布局 左右双口' }).click()

  const pasteArea = makerModal.getByTestId('port-paste-textarea')
  await expect(pasteArea).toBeVisible()
  await pasteArea.fill('左: IN1, IN2\n右: OUT1\n未知边: BAD1\n???')
  await expect(makerModal.getByTestId('port-paste-preview')).toContainText('可生成 3 个端口')
  await expect(makerModal.getByTestId('port-paste-warnings')).toContainText('方向标识')

  // 切换工作台暗色主题验证弹窗与左栏在深黛玄墨态对比度 >= 4.5:1，并实拍暗色粘贴面板
  await page.locator('.dx-theme-toggle').evaluate((btn: HTMLButtonElement) => btn.click())
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.waitForTimeout(160)
  await assertContainerWcagContrast(page, '.dx-symbol-maker-modal .ant-modal-content', 'dark-maker-paste')
  await assertContainerWcagContrast(page, 'section[aria-label="我的图元"]', 'dark-personal-drawer')
  await maybeShot(page, 'v2-r2-maker-paste-dark.png')

  // 应用批量粘贴：生成 3 个有效端口且 0 NaN
  await makerModal.getByRole('button', { name: '应用批量端口' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(3)
  await expect(makerModal.getByLabel('端口 1 名称')).toHaveValue('IN1')
  await expect(makerModal.getByLabel('端口 2 名称')).toHaveValue('IN2')
  await expect(makerModal.getByLabel('端口 3 名称')).toHaveValue('OUT1')

  // 切回白日主题继续交互测试
  await page.locator('.dx-theme-toggle').evaluate((btn: HTMLButtonElement) => btn.click())
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  // --- 三级焦点隔离硬测试：在端口名 <input> 内敲 Space 与 Backspace 绝不触发舞台换向或误删端口 ---
  const port1Input = makerModal.getByLabel('端口 1 名称')
  await port1Input.focus()
  await page.keyboard.press('End')
  await page.keyboard.press('Space')
  await page.keyboard.type('A')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(port1Input).toHaveValue('IN1')
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(3)
  await expect(makerModal.locator('.dx-sym-port-row').nth(0).locator('.dx-sym-dir-select')).toHaveAttribute('data-value', 'left')

  // --- 舞台选中端口按 Cmd/Ctrl+D 同侧复制 -> Cmd/Ctrl+Z 撤销 -> Shift+Cmd/Ctrl+Z 重做 ---
  await makerModal.getByRole('button', { name: '预览端口 3 OUT1' }).click()
  await page.keyboard.press(`${MOD_KEY}+KeyD`)
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(4)
  await expect(makerModal.getByLabel('端口 4 名称')).toHaveValue('OUT2')

  await page.keyboard.press(`${MOD_KEY}+KeyZ`)
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(3)

  await page.keyboard.press(`${MOD_KEY}+Shift+KeyZ`)
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(4)

  // --- Alt 内部打点 + 双击上边缘加点 + 多选均分 ---
  const freshBox = (await previewBox.boundingBox())!
  await previewBox.click({
    position: { x: Math.round(freshBox.width * 0.45), y: Math.round(freshBox.height * 0.55) },
    modifiers: ['Alt']
  })
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(5)
  await expect(makerModal.getByLabel('端口 5 位置百分比')).toHaveValue('45,55')
  // 撤销内部测试点保持干净 4 口阀门
  await makerModal.getByRole('button', { name: '撤销端口操作' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(4)

  // 双击上边缘 50% 加控制口，测试连续双击不误报碰撞
  await previewBox.dblclick({
    position: { x: Math.round(freshBox.width * 0.5), y: 2 }
  })
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(5)
  await expect(makerModal.locator('.dx-sym-port-row').nth(4).locator('.dx-sym-dir-select')).toHaveAttribute('data-value', 'up')
  await makerModal.getByLabel('端口 5 名称').fill('CTRL')

  // 在左侧边再加第 3 个端口，Shift 多选左侧 3 个端口执行「垂直均分端口」
  await previewBox.click({ position: { x: 2, y: Math.round(freshBox.height * 0.88) } })
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(6)
  await makerModal.getByRole('button', { name: '预览端口 1 IN1' }).click()
  await makerModal.getByRole('button', { name: '预览端口 2 IN2' }).click({ modifiers: ['Shift'] })
  await makerModal.getByRole('button', { name: /预览端口 6/ }).click({ modifiers: ['Shift'] })
  await makerModal.getByRole('button', { name: '垂直均分端口' }).click()

  // 删除临时第 6 端口回到 5 口标准电动阀，存入「阀门/电动阀」两级分组
  await makerModal.getByRole('button', { name: '删除端口 6' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(5)

  await makerModal.getByLabel('图元名称').fill('智能电动调节阀')
  await makerModal.getByLabel('图元分类').fill('阀门/电动阀')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  // 验证左侧「我的图元」出现「阀门 -> 电动阀」两级分组与悬停端口透视点+5口徽标
  const valveFolder = firstLibrarySection.getByTestId('custom-category-group-阀门')
  await expect(valveFolder).toBeVisible()
  await expect(valveFolder.getByTestId('custom-subcategory-阀门-电动阀')).toBeVisible()
  const valveCard = valveFolder.locator('.dx-custom-symbol-card').first()
  await valveCard.hover()
  await expect(valveCard.locator('.dx-custom-port-badge')).toContainText('5口')
  await expect(valveCard.locator('.dx-custom-xray-dot')).toHaveCount(5)

  // --- AC5: 仅选导线按快捷键明确拒绝；选中矩形支持右键菜单第一组 / 检查器 / 快捷键预填全选 + Esc 零副作用 + Enter 1 秒入库 ---
  const stage = page.locator('#dx_container')
  await load(page, {
    schemaVersion: 2,
    project: emptyProject('仅导线拒绝测试'),
    children: [
      {
        uuid: 'only-wire-1',
        tag: 'Line',
        name: '测试导线',
        position: [80, 100],
        points: [
          [0, 0],
          [120, 0]
        ],
        userData: { role: 'wire', connections: {} },
        style: { strokeStyle: '#254F82', lineWidth: 2 }
      }
    ]
  })

  // 1) 仅选中导线：右侧检查器不显示制作按钮，右键菜单不显示制作按钮，按快捷键提示拒绝且不弹窗
  await stage.click({ position: { x: 80, y: 120 } })
  await page.keyboard.press(`${MOD_KEY}+KeyA`)
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  await expect(page.locator('.dx-property-side').getByRole('button', { name: '制作自定义图元' })).toHaveCount(0)
  await stage.click({ button: 'right', position: { x: 400, y: 260 } })
  await expect(ctxMenu).toBeVisible()
  await expect(ctxMenu.getByRole('menuitem', { name: '制作自定义图元' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press(MAKE_SYMBOL_SHORTCUT)
  await expect(page.locator('.ant-message')).toContainText('剥离导线与连接点后没有可烘焙的可见矢量图形')
  await expect(makerModal).toHaveCount(0)

  // 2) 选中矩形：右侧检查器顶部与右键菜单第一组均出现「制作自定义图元」，且 268px 检查器内单行不折行不截断 (m1)
  await load(page, {
    schemaVersion: 2,
    project: emptyProject('选区成件测试'),
    children: [
      {
        uuid: 'plc-rect-1',
        tag: 'Rect',
        name: '矩形',
        position: [260, 160],
        width: 110,
        height: 70,
        style: { fillStyle: '#FFFFFF', strokeStyle: '#2C5E58', lineWidth: 2 }
      }
    ]
  })
  await stage.click({ position: { x: 80, y: 120 } })
  await page.keyboard.press(`${MOD_KEY}+KeyA`)
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')
  const inspectorMakeBtn = page.locator('.dx-property-side').getByRole('button', { name: '制作自定义图元' })
  await expect(inspectorMakeBtn).toBeVisible()
  const inspectorBtnLayout = await inspectorMakeBtn.evaluate(btn => {
    const textSpan = btn.querySelector('.dx-make-symbol-text') as HTMLElement
    const rect = btn.getBoundingClientRect()
    return {
      height: rect.height,
      textClipped: textSpan ? textSpan.scrollWidth > textSpan.clientWidth + 1 : false,
      btnOverflow: btn.scrollWidth > btn.clientWidth + 1
    }
  })
  expect(inspectorBtnLayout.height).toBeLessThanOrEqual(30)
  expect(inspectorBtnLayout.textClipped).toBe(false)
  expect(inspectorBtnLayout.btnOverflow).toBe(false)
  await stage.click({ button: 'right', position: { x: 400, y: 260 } })
  await expect(ctxMenu).toBeVisible()
  await expect(ctxMenu.locator('[role="menuitem"]').first()).toContainText('制作自定义图元')
  await page.keyboard.press('Escape')

  // 3) 按快捷键打开：默认名预填并全选高亮 + 自动智能双端口，按 Esc 取消零副作用
  await page.keyboard.press(MAKE_SYMBOL_SHORTCUT)
  await expect(makerModal).toBeVisible()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(2)
  const selectionInfo = await makerModal.getByLabel('图元名称').evaluate((el: HTMLInputElement) => ({
    value: el.value,
    allSelected: el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0
  }))
  expect(selectionInfo.value).toMatch(/^自定义图元 \d+$/)
  expect(selectionInfo.allSelected).toBe(true)

  await page.keyboard.press('Escape')
  await expect(makerModal).toHaveCount(0)
  await expect(page.locator('.dx-status')).toContainText('1 个图形')
  await expect(page.locator('.dx-status')).toContainText('已选择 1 个')

  // 4) 再次按快捷键，直接输入「电力/PLC控制柜」敲 Enter 1 秒入库（自动识别「电力」斜杠分组！）
  await page.keyboard.press(MAKE_SYMBOL_SHORTCUT)
  await expect(makerModal).toBeVisible()
  await page.keyboard.type('电力/PLC控制柜')
  await page.keyboard.press('Enter')
  await expect(makerModal).toHaveCount(0)

  await expect(firstLibrarySection.getByTestId('custom-category-group-电力')).toBeVisible()
  await expect(inspectorMakeBtn).toBeVisible()
  await valveCard.hover()
  await maybeShot(page, 'v2-r2-drawer-flagship-light.png')
})

test('DX-ROADMAP-01 v2 AC6~AC8: 拖入旋转正交连线、回炉编辑隔离旧实例、离线工程还原、损坏备份一键下载及 v1 图元包兼容', async ({
  page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await blank(page)

  // 1) 从模板快速新建一个带 2 端口的「工业阀门」
  const personalSection = page.locator('section[aria-label="我的图元"]')
  await personalSection.getByTestId('library-create-symbol-btn').click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()

  await makerModal.getByRole('button', { name: '底板 工业阀门' }).click()
  await makerModal.getByLabel('中心标注文字').fill('V-01')
  await makerModal.getByRole('button', { name: '主色调 青绿' }).click()
  await makerModal.getByRole('button', { name: '端口布局 四向十字' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(4)
  await makerModal.getByLabel('图元名称').fill('阀门/主蒸汽阀')
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  // 2) 拖入画布放置 2 个实例，对第 1 个顺时针旋转 90° 后用导线连通
  const stage = page.locator('#dx_container')
  const placeTile = personalSection.getByRole('button', { name: '放置主蒸汽阀' })
  await placeTile.dragTo(stage, { targetPosition: { x: 240, y: 240 } })
  await openEngineeringMenu(page, '格式')
  await page.getByRole('button', { name: '顺时针旋转90度' }).click()

  await placeTile.dragTo(stage, { targetPosition: { x: 480, y: 340 } })
  await expect(page.locator('.dx-status')).toContainText('2 个图形')

  const docBeforeWire = await download(page)
  const [instA, instB] = docBeforeWire.children
  const coords = await page.evaluate(
    ({ a, b }) => {
      const worldPort = (node: typeof a, idx: number) => {
        const p = node.userData.ellipseData[idx]
        const base = node.userData.portSize
        const px = (p.x * node.size[0]) / base[0]
        const py = (p.y * node.size[1]) / base[1]
        const rot = node.rotate ?? 0
        const sc = node.scale ?? [1, 1]
        const off = node.offset ?? [0, 0]
        const sx = (off[0] + px) * sc[0]
        const sy = (off[1] + py) * sc[1]
        return {
          x: node.position[0] + Math.cos(rot) * sx - Math.sin(rot) * sy,
          y: node.position[1] + Math.sin(rot) * sx + Math.cos(rot) * sy
        }
      }
      // instA port 0 (原 up) 顺时针旋转 90° 后朝 right；连接 instB port 3 (left)
      return {
        start: worldPort(a, 0),
        end: worldPort(b, 3)
      }
    },
    { a: instA, b: instB }
  )

  await page.getByRole('button', { name: '导线', exact: true }).click()
  await stage.click({ position: { x: coords.start.x + 1, y: coords.start.y } })
  await stage.click({ position: { x: coords.end.x - 1, y: coords.end.y } })
  await page.keyboard.press('Escape')
  await expect(page.locator('.dx-status')).toContainText('3 个图形')

  const wiredSnapshot = await download(page)
  const wireNode = wiredSnapshot.children.find(n => n.userData?.role === 'wire')!
  expect(wireNode.userData.connections).toEqual({
    start: { targetId: instA.uuid, portIndex: 0 },
    end: { targetId: instB.uuid, portIndex: 3 }
  })
  // 首段按旋转后方向向右正交引出 (dy === 0, dx > 0)
  expect(Math.abs(wireNode.points[1][1] - wireNode.points[0][1])).toBeLessThan(1e-3)
  expect(wireNode.points[1][0] - wireNode.points[0][0]).toBeGreaterThan(10)

  // 切入夜间深黛玄墨主题实拍自定义图元旋转连线整体画布效果
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await maybeShot(page, 'v2-r2-canvas-wired-dark.png')
  await page.getByRole('button', { name: '切换亮色主题' }).click()

  // 3) 回左侧库点「编辑」，验证自动回填 v2 模板参数 -> 删 1 个端口并改中心标注为 V-02 保存
  await personalSection.getByRole('button', { name: '编辑主蒸汽阀' }).click()
  await expect(makerModal).toBeVisible()
  await expect(makerModal.getByLabel('中心标注文字')).toHaveValue('V-01')
  await makerModal.getByLabel('中心标注文字').fill('V-02')
  await makerModal.getByRole('button', { name: '删除端口 4' }).click()
  await expect(makerModal.locator('.dx-sym-port-row')).toHaveCount(3)
  await makerModal.getByRole('button', { name: '保存自定义图元' }).click()
  await expect(makerModal).toHaveCount(0)

  // 验证画布已放置的 2 个旧实例与连线 100% 不受影响，新拖出的第 3 个实例生效 3 端口与 V-02 标注
  const afterEditExistingDoc = await download(page)
  expect(afterEditExistingDoc.children).toEqual(wiredSnapshot.children)

  await placeTile.dragTo(stage, { targetPosition: { x: 640, y: 220 } })
  const withNewInstanceDoc = await download(page)
  const newestImg = withNewInstanceDoc.children[withNewInstanceDoc.children.length - 1]
  expect(newestImg.userData.ellipseData).toHaveLength(3)
  expect(decodeURIComponent(newestImg.src)).toContain('V-02')

  // 4) 清空本地图元库重开并导入刚才导出的工程 JSON：100% 还原且不污染本地个人库
  await fileMenu(page, '新建')
  await page.evaluate(() => {
    window.localStorage.removeItem('dx-editor-custom-symbols-v1')
    window.localStorage.removeItem('dx-editor-draft-v1')
  })
  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')
  await load(page, withNewInstanceDoc)
  await expect(page.locator('.dx-status')).toContainText('4 个图形')
  expect((await download(page)).children).toEqual(withNewInstanceDoc.children)

  // 5) AC8 + M3 极端四角端口零遮挡几何断言：导入含 (0,0)/(1,0)/(0,1)/(1,1) 四顶点端口的 v1 图元包，悬停实测 N口 徽标与 4 个圆点碰撞面积严格为 0
  const v1Pack = {
    format: 'dx-custom-symbols',
    version: 1,
    symbols: [
      {
        id: 'sym-v1-legacy-breaker',
        name: '电力/旧版断路器',
        category: '我的图元',
        keywords: ['QF', 'legacy'],
        baseSize: [80, 60],
        svgSrc:
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60" viewBox="0 0 80 60">' +
              '<rect x="2" y="2" width="76" height="56" data-fill-role="surface" fill="#FFFFFF" stroke="#162423" stroke-width="2"/>' +
              '</svg>'
          ),
        ports: [
          { rx: 0, ry: 0, name: 'TL', dir: 'left' },
          { rx: 1, ry: 0, name: 'TR', dir: 'right' },
          { rx: 0, ry: 1, name: 'BL', dir: 'left' },
          { rx: 1, ry: 1, name: 'BR', dir: 'right' }
        ],
        updatedAt: 1700000000000
      }
    ]
  }
  await personalSection.getByRole('button', { name: '导入图元包' }).click()
  const packModal = page.locator('.dx-symbol-pack-modal')
  await expect(packModal).toBeVisible()
  await packModal.getByTestId('symbol-pack-file-input').setInputFiles({
    name: 'legacy-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(v1Pack))
  })
  await expect(packModal).toHaveCount(0)
  await expect(personalSection.getByTestId('custom-category-group-电力')).toBeVisible()
  await expect(personalSection.getByRole('button', { name: '放置电力/旧版断路器' })).toBeVisible()

  const cornerCard = personalSection.locator('[data-symbol-id="sym-v1-legacy-breaker"]')
  await cornerCard.hover()
  await expect(cornerCard.locator('.dx-custom-port-badge')).toContainText('4口')
  await expect(cornerCard.locator('.dx-custom-xray-dot')).toHaveCount(4)
  const overlapAreas = await cornerCard.evaluate(card => {
    const badge = card.querySelector('.dx-custom-port-badge')!.getBoundingClientRect()
    const dots = Array.from(card.querySelectorAll('.dx-custom-xray-dot')).map(d =>
      d.getBoundingClientRect()
    )
    return dots.map(dot => {
      const ix = Math.max(0, Math.min(badge.right, dot.right) - Math.max(badge.left, dot.left))
      const iy = Math.max(0, Math.min(badge.bottom, dot.bottom) - Math.max(badge.top, dot.top))
      return ix * iy
    })
  })
  expect(overlapAreas).toEqual([0, 0, 0, 0])

  // 6) AC6 损坏恢复：注入损坏 localStorage -> 刷新 -> 验证「下载损坏备份 (.json)」真实下载原始损坏内容 + 清除提示
  const corruptText = '{"format":"dx-custom-symbols","version":1,"symbols":[CORRUPT_BACKUP_PAYLOAD'
  await page.evaluate(raw => {
    window.localStorage.setItem('dx-editor-custom-symbols-v1', raw)
  }, corruptText)
  await page.reload()
  await expect(page.locator('.dx-project-title')).toContainText('澄江枢纽站')

  const corruptBanner = page.getByTestId('custom-symbol-corrupt-notice')
  await expect(corruptBanner).toBeVisible()
  const [backupDownload] = await Promise.all([
    page.waitForEvent('download', { timeout: 5000 }),
    corruptBanner.getByRole('button', { name: '下载损坏备份 (.json)' }).click()
  ])
  expect(backupDownload.suggestedFilename()).toBe('dx-custom-symbols-corrupt-backup.json')
  expect(await readFile(await backupDownload.path(), 'utf8')).toBe(corruptText)

  await corruptBanner.getByRole('button', { name: '清除备份提示' }).click()
  await expect(corruptBanner).toHaveCount(0)
  expect(
    await page.evaluate(() => window.localStorage.getItem('dx-editor-custom-symbols-corrupt-v1'))
  ).toBeNull()
})
