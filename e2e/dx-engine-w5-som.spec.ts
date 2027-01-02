import { stat } from 'node:fs/promises'
import path from 'node:path'
import { test as baseTest } from '@playwright/test'
import type { Drawing } from '../src/monitor/model'
import {
  download,
  expect,
  expectDrawing,
  openEditor
} from './fixtures'

type BrowserEditorHandle = {
  getDocument: () => Drawing
  getAiPreviewOverlay: () => Array<{
    id: string
    kind: 'added' | 'modified' | 'removed'
    minX: number
    minY: number
    maxX: number
    maxY: number
  }>
}

baseTest.describe('DX-ENGINE-NEXT E-W5：视觉 AI 编号截图（Set-of-Mark）+ moveLabel + 多模态降级 + 测点台账回归', () => {
  baseTest('全链路验收：首屏零预拉视觉分包、视口编号图 (<=1280px & <=60 标记 & 重叠标签 T1..)、免 Key 复制/存图、moveLabel 无损避让与 1 步撤销、直连多模态报错切免 Key 及 PointsPanel 零回归', async ({
    page,
    context
  }) => {
    const unexpectedConsoleErrors: string[] = []
    const pageErrors: string[] = []
    let expectingInjectedHttpFault = false

    page.on('pageerror', err => pageErrors.push(err.stack || err.message))
    page.on('console', msg => {
      if (msg.type() !== 'error') return
      const text = msg.text()
      if (
        expectingInjectedHttpFault &&
        /Failed to load resource: the server responded with a status of 400/i.test(text)
      ) {
        return
      }
      unexpectedConsoleErrors.push(text.slice(0, 500))
    })

    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize({ width: 1440, height: 900 })

    const loadedScripts: string[] = []
    page.on('response', res => {
      const cleanUrl = res.url().split('?', 1)[0]
      if (res.request().resourceType() === 'script' || /\.(?:m?js|tsx?)$/.test(cleanUrl)) {
        loadedScripts.push(cleanUrl)
      }
    })

    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await page.evaluate(() => localStorage.removeItem('dx-editor-ai-settings-v1'))

    // 1) 首屏零预拉视觉 AI 渲染分包 & 顶栏零新增主按钮
    const firstScreenScripts = [...loadedScripts]
    expect(
      firstScreenScripts.some(u => /SetOfMarkRenderer|setOfMarkCapture|AiAssistantDrawer/i.test(u)),
      '首屏不得预拉取视觉 AI 渲染分包或智能出图抽屉'
    ).toBe(false)
    await expect(page.locator('.dx-topbar').getByRole('button', { name: /编号截图|视觉|AI/ })).toHaveCount(0)

    const baselineDoc = await page.evaluate(() => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      return ed.getDocument()
    })
    expect(baselineDoc.children.length).toBe(247)

    // 2) 打开「智能出图」抽屉：默认「附带视口编号截图」关闭，且此时仍不预拉 SetOfMarkRenderer
    await page.getByRole('button', { name: '智能出图', exact: true }).click()
    const drawer = page.getByTestId('ai-assistant-drawer')
    await expect(drawer).toBeVisible()
    const somToggle = drawer.getByTestId('ai-som-toggle')
    await expect(somToggle).toBeVisible()
    await expect(somToggle).toHaveAttribute('aria-checked', 'false')
    await expect(drawer.getByTestId('ai-som-preview-bar')).toHaveCount(0)
    expect(
      loadedScripts.some(u => /SetOfMarkRenderer/i.test(u)),
      '未开启编号截图开关前不得预拉取 SetOfMarkRenderer'
    ).toBe(false)

    // 3) 开启「附带视口编号截图」：按需拉取 SetOfMarkRenderer 并渲染 <= 1280px 缩略预览（<= 60 项，含重叠文字）
    await somToggle.click()
    await expect(somToggle).toHaveAttribute('aria-checked', 'true')
    const previewBar = drawer.getByTestId('ai-som-preview-bar')
    await expect(previewBar).toBeVisible()
    const previewImg = previewBar.getByTestId('ai-som-preview-img')
    await expect(previewImg).toBeVisible()

    const imgMetrics = await expect
      .poll(async () =>
        previewImg.evaluate((el: HTMLImageElement) =>
          el.complete && el.naturalWidth > 0
            ? { w: el.naturalWidth, h: el.naturalHeight, srcPrefix: el.src.slice(0, 22) }
            : null
        )
      )
      .not.toBeNull()
      .then(() =>
        previewImg.evaluate((el: HTMLImageElement) => ({
          w: el.naturalWidth,
          h: el.naturalHeight,
          srcPrefix: el.src.slice(0, 22)
        }))
      )

    expect(loadedScripts.some(u => /SetOfMarkRenderer/i.test(u))).toBe(true)
    expect(imgMetrics.srcPrefix).toBe('data:image/png;base64,')
    expect(imgMetrics.w).toBeGreaterThan(200)
    expect(imgMetrics.h).toBeGreaterThan(150)
    expect(Math.max(imgMetrics.w, imgMetrics.h)).toBeLessThanOrEqual(1280)

    const statsText = (await previewBar.getByTestId('ai-som-stats').textContent()) ?? ''
    const primaryMatch = /主对象\s*(\d+)/.exec(statsText)
    const overlapMatch = /重叠文字\s*(\d+)/.exec(statsText)
    expect(primaryMatch).not.toBeNull()
    expect(overlapMatch).not.toBeNull()
    const primaryCount = Number(primaryMatch![1])
    const overlapCount = Number(overlapMatch![1])
    expect(primaryCount).toBeGreaterThan(0)
    expect(overlapCount).toBeGreaterThan(0)
    expect(primaryCount + overlapCount).toBeLessThanOrEqual(60)

    // 勾选并取消「同时标注全部文字」，验证总数始终严格 <= 60
    const allLabelsCheckbox = drawer.getByTestId('ai-som-include-all-labels')
    await allLabelsCheckbox.click()
    await expect(previewBar.getByTestId('ai-som-truncated-hint')).toBeVisible()
    const fullStatsText = (await previewBar.getByTestId('ai-som-stats').textContent()) ?? ''
    const allNums = [...fullStatsText.matchAll(/\d+/g)].map(m => Number(m[0]))
    expect(allNums.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60)
    await allLabelsCheckbox.click()

    // 若指定了实拍截图输出目录，拍摄亮色与暗色双主题实拍图
    const shotDir = process.env.DX_W5_SCREENSHOT_DIR
    if (shotDir) {
      await expect(previewImg).toBeVisible()
      await page.screenshot({
        path: path.join(shotDir, 'e-w5-som-drawer-light.png'),
        animations: 'disabled'
      })
      await page.getByRole('button', { name: '切换暗色主题' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      await expect
        .poll(() => previewImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
        .toBe(true)
      await page.screenshot({
        path: path.join(shotDir, 'e-w5-som-drawer-dark.png'),
        animations: 'disabled'
      })
      await page.getByRole('button', { name: '切换亮色主题' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    }

    // 4) 免 Key 模式：「复制提示词 + 保存编号图」同时写入含编号映射与 moveLabel 协议的提示词并下载 PNG
    await drawer.getByTestId('ai-mode-nokey').click()
    const dlPromise = page.waitForEvent('download', { timeout: 5000 })
    await drawer.getByTestId('ai-som-copy-and-save-btn').click()
    const somDownload = await dlPromise
    expect(somDownload.suggestedFilename()).toMatch(/-编号截图\.png$/)
    const dlPath = await somDownload.path()
    expect(dlPath).toBeTruthy()
    expect((await stat(dlPath!)).size).toBeGreaterThan(1000)

    const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText())
    expect(copiedPrompt).toContain('视口编号截图映射表')
    expect(copiedPrompt).toMatch(/\[1\] -> uuid="/)
    expect(copiedPrompt).toMatch(/T1 -> uuid="/)
    expect(copiedPrompt).toContain('"op":"moveLabel"')
    expect(copiedPrompt).not.toContain('data:image/svg+xml')

    // 5) 模拟 AI 返回 moveLabel 局部改图进入确认卡 -> 画布虚线高亮 -> 应用仅改目标标签（246 原图元 0 改动） -> 1 步撤销还原
    const moveLabelReply = [
      '根据编号截图，已将与 1 号主变低压侧断路器重叠的标签 QF901 移至开关右侧 8px：',
      '```json',
      JSON.stringify({
        ops: [{ op: 'moveLabel', id: 'label-cb901', side: 'right', gap: 8 }]
      }),
      '```'
    ].join('\n')

    await drawer.getByTestId('ai-paste-reply-input').fill(moveLabelReply)
    await drawer.getByTestId('ai-parse-reply-btn').click()

    const confirmCard = drawer.getByTestId('ai-patch-confirm-card')
    await expect(confirmCard).toBeVisible()
    await expect(drawer.getByTestId('ai-patch-group-modified')).toContainText('label-cb901')

    const stagedOverlayCount = await page.evaluate(
      () =>
        (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getAiPreviewOverlay()
          .length
    )
    expect(stagedOverlayCount).toBe(1)

    await drawer.getByTestId('ai-patch-apply-btn').click()
    await expect(confirmCard).toBeHidden()

    const afterApplyCheck = await page.evaluate(origChildren => {
      const ed = (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor
      const nextDoc = ed.getDocument()
      const byUuid = new Map(nextDoc.children.map(c => [c.uuid, c]))
      let untouchedCount = 0
      const unexpectedDiffs: string[] = []
      for (const orig of origChildren) {
        const cur = byUuid.get(orig.uuid)
        if (orig.uuid === 'label-cb901') continue
        if (cur && JSON.stringify(cur) === JSON.stringify(orig)) {
          untouchedCount++
        } else {
          unexpectedDiffs.push(orig.uuid)
        }
      }
      const origLabel = origChildren.find(c => c.uuid === 'label-cb901')!
      const nextLabel = byUuid.get('label-cb901')!
      return {
        total: nextDoc.children.length,
        untouchedCount,
        unexpectedDiffs,
        movedRight: (nextLabel.position?.[0] ?? 0) > (origLabel.position?.[0] ?? 0) + 10
      }
    }, baselineDoc.children)

    expect(afterApplyCheck.total).toBe(247)
    expect(afterApplyCheck.unexpectedDiffs).toEqual([])
    expect(afterApplyCheck.untouchedCount).toBe(246)
    expect(afterApplyCheck.movedRight).toBe(true)

    const undoToast = page.getByTestId('ai-undo-toast')
    await expect(undoToast).toBeVisible()
    await page.getByTestId('ai-undo-toast-btn').click()
    await expect(undoToast).toBeHidden()

    const restoredJson = await page.evaluate(() =>
      JSON.stringify(
        (document.querySelector('#dx_container') as unknown as { __dxEditor: BrowserEditorHandle }).__dxEditor.getDocument()
      )
    )
    expect(restoredJson).toBe(JSON.stringify(baselineDoc))

    // 6) 直连多模态体验：验证发送携带 image_url 载荷；模型不支持多模态报错时展示中文指引并支持一键切回免 Key，且导出工程 JSON 零 Key 泄露
    const secretTestKey = 'sk-e-w5-multimodal-secret-never-export'
    let capturedChatBody: {
      model?: string
      messages?: Array<{ role: string; content: unknown }>
    } | null = null

    await page.route('https://open.bigmodel.cn/api/paas/v4/chat/completions', async route => {
      capturedChatBody = JSON.parse(route.request().postData() ?? '{}')
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { message: 'Invalid content array: glm-4-flash does not support image_url' }
        })
      })
    })

    await drawer.getByTestId('ai-mode-direct').click()
    if ((await drawer.getByTestId('ai-toggle-config-btn').getAttribute('aria-expanded')) !== 'true') {
      await drawer.getByTestId('ai-toggle-config-btn').click()
    }
    await drawer.getByTestId('ai-provider-zhipu').click()
    await drawer.getByTestId('ai-apikey-input').fill(secretTestKey)
    await drawer.getByTestId('ai-ask-input').fill('请结合编号截图把重叠标签 T1 移开')
    expectingInjectedHttpFault = true
    await drawer.getByTestId('ai-direct-send-btn').click()

    const directErrCard = drawer.getByTestId('ai-direct-error-card')
    await expect(directErrCard).toBeVisible()
    await expect(directErrCard).toContainText('不支持多模态图片输入')
    expectingInjectedHttpFault = false

    expect(capturedChatBody).not.toBeNull()
    const userMsgContent = capturedChatBody!.messages?.find(m => m.role === 'user')?.content
    expect(Array.isArray(userMsgContent)).toBe(true)
    const imgPart = (userMsgContent as Array<{ type: string; image_url?: { url: string } }>).find(
      p => p.type === 'image_url'
    )
    expect(imgPart?.image_url?.url.startsWith('data:image/png;base64,')).toBe(true)

    // 点击一键切回免 Key 模式
    await directErrCard.getByTestId('ai-rescue-to-nokey-btn').click()
    await expect(drawer.getByTestId('ai-mode-nokey')).toHaveAttribute('aria-selected', 'true')
    const rescuedClip = await page.evaluate(() => navigator.clipboard.readText())
    expect(rescuedClip).toContain('视口编号截图映射表')
    expect(rescuedClip).not.toContain(secretTestKey)

    await drawer.getByTestId('ai-drawer-close-btn').click()
    await expect(drawer).toBeHidden()

    const exportedDoc = await download(page)
    expect(JSON.stringify(exportedDoc).includes(secretTestKey)).toBe(false)

    // 7) 数据台账 PointsPanel 打开、筛选、新建与编辑测点零回归
    await page.getByRole('button', { name: '数据台账 · 数据管理', exact: true }).click()
    const mgr = page.getByRole('dialog', { name: '工程数据管理' })
    await expect(mgr).toBeVisible()
    await mgr.getByRole('tab', { name: /测点点表/ }).click()

    const searchBox = mgr.getByPlaceholder('检索点名 / 路径 / 单位')
    await searchBox.fill('电压')
    await expect(mgr.locator('.dx-data-manager__table tbody tr').first()).toContainText('电压')
    await searchBox.fill('')

    // 新建一条遥测测点
    await mgr.getByRole('button', { name: '新建测点' }).click()
    await mgr.getByPlaceholder('如 A相电流、有功功率、合闸状态').fill('W5验收母线频率')
    await mgr.getByPlaceholder('如 bay1.amps 或 qf101.closed').fill('w5.bus.freq')
    await mgr.getByPlaceholder('如 A、kV、kW、℃').fill('Hz')
    await mgr.getByTestId('point-save-btn').click()

    await searchBox.fill('W5验收母线频率')
    await expect(mgr.locator('.dx-data-manager__table tbody tr')).toHaveCount(1)

    // 编辑刚刚新建的测点并保存
    await mgr.getByPlaceholder('如 A相电流、有功功率、合闸状态').fill('W5验收母线频率_已更新')
    await mgr.getByTestId('point-save-btn').click()
    await searchBox.fill('W5验收母线频率_已更新')
    await expect(mgr.locator('.dx-data-manager__table tbody tr').first()).toContainText(
      'W5验收母线频率_已更新'
    )

    await mgr.getByRole('button', { name: '关闭工程数据管理' }).click()
    await expect(mgr).toBeHidden()

    expect(unexpectedConsoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
  })
})
