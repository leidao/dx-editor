import { test as baseTest } from '@playwright/test'
import {
  expect,
  expectDrawing,
  fileMenu,
  openEditor,
  openEngineeringMenu,
  test
} from './fixtures'

test('DX-20261231-SLIM: React.lazy 异步分包全链路首次点击加载正常，且全程 0 个 HTTP>=400 / 0 console.error / 0 pageerror', async ({
  page
}) => {
  const httpErrors: string[] = []
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const loadedScriptUrls: string[] = []
  let interceptedRequests = 0

  await page.route('**/*', async route => {
    interceptedRequests += 1
    await route.continue()
  })

  page.on('response', response => {
    const status = response.status()
    const url = response.url()
    if (status >= 400) {
      httpErrors.push(`${status} ${response.request().method()} ${url}`)
    }
    const cleanUrl = url.split('?', 1)[0]
    if (
      response.request().resourceType() === 'script' ||
      /\.(?:m?js|tsx?)$/.test(cleanUrl)
    ) {
      loadedScriptUrls.push(cleanUrl)
    }
  })

  page.on('console', msg => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text())
    }
  })

  page.on('pageerror', err => {
    pageErrors.push(err.stack || err.message)
  })

  await openEditor(page)
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 首屏稳定后确认被按需拆分的重型弹窗与 pinyin 尚未提前拉取
  const initialScripts = [...loadedScriptUrls]
  const deferredPatterns = [
    /SymbolMakerModal/,
    /AiAssistantDrawer/,
    /CheckDialog/,
    /TagSearchDialog/,
    /ShortcutsModal/,
    /BayDialog/,
    /RecoveryDialog/,
    /pinyin/i
  ]
  for (const pattern of deferredPatterns) {
    expect(
      initialScripts.some(url => pattern.test(url)),
      `首屏不应提前加载异步模块 ${pattern}`
    ).toBe(false)
  }

  const workbench = page.locator('.dx-workbench')
  await expect(workbench).toHaveCSS('visibility', 'visible')

  // 1. 首屏未进过预览时直接按 Control+k 打开 <TagSearchDialog>，验证独立按需拉取 TagSearchDialog + tagSearch + pinyin 且无竞态丢索引
  await page.keyboard.press('Control+k')
  const searchDialog = page.getByRole('dialog', { name: /设备与测点检索/ })
  await expect(searchDialog).toBeVisible()
  expect(loadedScriptUrls.some(url => /TagSearchDialog/.test(url))).toBe(true)
  expect(loadedScriptUrls.some(url => /tagSearch/.test(url))).toBe(true)
  expect(loadedScriptUrls.some(url => /pinyin/i.test(url))).toBe(true)

  const searchInput = searchDialog.getByRole('textbox', { name: '搜索设备或测点' })
  const searchOptions = searchDialog.getByRole('option')
  await expect.poll(() => searchOptions.count()).toBeGreaterThan(0)
  await searchInput.fill('jiangbeixian')
  await expect.poll(() => searchOptions.count()).toBeGreaterThan(0)
  await expect(searchOptions.first()).toContainText('江北线')

  await searchInput.fill('jbx')
  await expect.poll(() => searchOptions.count()).toBeGreaterThan(0)
  await expect(searchOptions.first()).toContainText('江北线')

  await page.keyboard.press('Escape')
  await expect(searchDialog).toBeHidden()

  // 2. 点击「运行预览」打开 <Preview>，并验证底层 .dx-workbench visibility: hidden 仍生效
  const beforePreviewCount = loadedScriptUrls.length
  await page.getByRole('button', { name: '运行预览', exact: true }).click()
  const previewDialog = page.getByRole('dialog', { name: '运行预览' })
  await expect(previewDialog).toBeVisible()
  await expectDrawing(page, '.dx-run-canvas canvas')
  expect(loadedScriptUrls.length).toBeGreaterThan(beforePreviewCount)
  await expect(workbench).toHaveCSS('visibility', 'hidden')

  await previewDialog.getByRole('button', { name: '返回编辑' }).click()
  await expect(previewDialog).toBeHidden()
  await expect(workbench).toHaveCSS('visibility', 'visible')

  // 3. 点击「数据台账」打开 <DataManager>
  const beforeManagerCount = loadedScriptUrls.length
  await page.getByRole('button', { name: '数据台账 · 数据管理', exact: true }).click()
  const managerDialog = page.getByRole('dialog', { name: '工程数据管理' })
  await expect(managerDialog).toBeVisible()
  expect(loadedScriptUrls.length).toBeGreaterThan(beforeManagerCount)
  await expect(managerDialog.getByRole('tab', { name: /设备台账/ })).toBeVisible()
  await managerDialog.getByRole('tab', { name: /测点点表/ }).click()
  await expect(managerDialog.getByRole('tab', { name: /测点点表/ })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await managerDialog.getByRole('button', { name: '关闭工程数据管理' }).click()
  await expect(managerDialog).toBeHidden()

  // 4. 打开「自定义图元制作器」（<SymbolMakerModal>）并确认模板预览正常渲染
  const libraryBtn = page.getByRole('button', { name: '图元库', exact: true })
  if ((await libraryBtn.getAttribute('aria-pressed')) !== 'true') {
    await libraryBtn.click()
  }
  await page
    .locator('section[aria-label="我的图元"]')
    .getByTestId('library-create-symbol-btn')
    .click()
  const makerModal = page.locator('.dx-symbol-maker-modal')
  await expect(makerModal).toBeVisible()
  expect(loadedScriptUrls.some(url => /SymbolMakerModal/.test(url))).toBe(true)

  await makerModal.getByRole('button', { name: '底板 断路器' }).click()
  await makerModal.getByLabel('中心标注文字').fill('QF-SLIM')
  const previewImg = makerModal.locator('.dx-sym-preview-col img.dx-sym-svg-img')
  await expect(previewImg).toBeVisible()
  await expect
    .poll(() =>
      previewImg.evaluate(
        (img: HTMLImageElement) =>
          img.src.startsWith('data:image/svg+xml') && img.complete && img.naturalWidth > 0
      )
    )
    .toBe(true)
  const imgBox = await previewImg.boundingBox()
  expect(imgBox?.width ?? 0).toBeGreaterThan(40)
  expect(imgBox?.height ?? 0).toBeGreaterThan(40)
  await makerModal.getByRole('button', { name: '取消' }).click()
  await makerModal.getByRole('button', { name: '放弃修改' }).click()
  await expect(makerModal).toBeHidden()

  // 5. 打开统一「智能出图」抽屉并切到「文本代码」分页（<AiAssistantDrawer>）确认实时预览生成
  await fileMenu(page, '智能出图')
  const smartDrawer = page.getByTestId('ai-assistant-drawer')
  await expect(smartDrawer).toBeVisible()
  expect(loadedScriptUrls.some(url => /AiAssistantDrawer/.test(url))).toBe(true)

  await smartDrawer.getByTestId('smart-tab-dsl').click()
  const dslModal = smartDrawer.getByTestId('dsl-generator-modal')
  await expect(dslModal).toBeVisible()

  const dslSvg = dslModal.getByTestId('dsl-live-preview-svg')
  await expect(dslSvg).toBeVisible()
  await expect
    .poll(() => dslSvg.locator('line, rect, image, text, path, circle').count())
    .toBeGreaterThan(5)
  const dslSvgBox = await dslSvg.boundingBox()
  expect(dslSvgBox?.width ?? 0).toBeGreaterThan(120)
  expect(dslSvgBox?.height ?? 0).toBeGreaterThan(100)
  await dslModal.getByRole('button', { name: '光伏储能并网站' }).click()
  await expect
    .poll(() => dslSvg.locator('line, rect, image, text, path, circle').count())
    .toBeGreaterThan(5)
  await smartDrawer.getByTestId('ai-drawer-close-btn').click()
  await expect(smartDrawer).toBeHidden()

  // 6. 点击顶栏「预检」打开 <CheckDialog> 与 工程菜单「快捷键设置」打开 <ShortcutsModal>
  await page.getByRole('button', { name: '工程预检', exact: true }).click()
  const checkDialog = page.getByRole('dialog', { name: '工程检查' })
  await expect(checkDialog).toBeVisible()
  expect(loadedScriptUrls.some(url => /CheckDialog/.test(url))).toBe(true)
  await expect(checkDialog.locator('.dx-check-dialog .dx-preflight')).toContainText('已检查')
  await checkDialog.locator('.ant-modal-close').click()
  await expect(checkDialog).toBeHidden()

  await openEngineeringMenu(page, '设置')
  await page.getByRole('menuitem', { name: '快捷键设置', exact: true }).click()
  const shortcutsDialog = page.getByRole('dialog', { name: '快捷键设置' })
  await expect(shortcutsDialog).toBeVisible()
  expect(loadedScriptUrls.some(url => /ShortcutsModal/.test(url))).toBe(true)
  await expect
    .poll(() => shortcutsDialog.locator('.dx-shortcuts-list .dx-shortcut-row').count())
    .toBeGreaterThan(5)
  await shortcutsDialog.getByRole('textbox', { name: '搜索快捷键' }).fill('保存')
  await expect
    .poll(() => shortcutsDialog.locator('.dx-shortcuts-list .dx-shortcut-row').count())
    .toBeGreaterThan(0)
  await shortcutsDialog.getByRole('button', { name: '取消' }).click()
  await expect(shortcutsDialog).toBeHidden()

  // 6. 补充覆盖其余按需弹窗：典型间隔 <BayDialog> 与 本地草稿恢复 <RecoveryDialog>
  await page.locator('.dx-library-bay').click()
  const bayDialog = page.getByRole('dialog', { name: '典型间隔' })
  await expect(bayDialog).toBeVisible()
  expect(loadedScriptUrls.some(url => /BayDialog/.test(url))).toBe(true)
  await expect(bayDialog.locator('.dx-bay-schematic').first()).toBeVisible()
  await bayDialog.locator('.ant-modal-close').click()
  await expect(bayDialog).toBeHidden()

  await fileMenu(page, '恢复本地草稿')
  const recoveryDialog = page.getByRole('dialog', { name: '本地草稿与下载备份' })
  await expect(recoveryDialog).toBeVisible()
  expect(loadedScriptUrls.some(url => /RecoveryDialog/.test(url))).toBe(true)
  await expect(recoveryDialog).toContainText('副本仅保存在当前浏览器')
  await expect(recoveryDialog.getByRole('button', { name: '刷新' })).toBeEnabled()
  await recoveryDialog.locator('.ant-modal-close').click()
  await expect(recoveryDialog).toBeHidden()

  expect(interceptedRequests).toBeGreaterThan(0)
  expect(httpErrors).toEqual([])
  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
})

const EXPECTED_CHUNK_ABORT_CONSOLE_PATTERNS = [
  /Failed to load resource: net::ERR_FAILED/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
  /The above error occurred in (?:the|one of your React components)[\s\S]*LazyChunkErrorBoundary/i
]

baseTest(
  'DX-20261231-SLIM: 懒加载 chunk 断网失败时 #root 与画布存活、运行预览不锁死 visibility:hidden，且网络恢复后无需刷新即可重试打开',
  async ({ page }) => {
    const httpErrors: string[] = []
    const unexpectedConsoleErrors: string[] = []
    const unexpectedPageErrors: string[] = []
    const abortedModuleUrls = new Set<string>()
    let activeAbortWindow = false

    const isExpectedAbortedChunkError = (text: string): boolean => {
      if (!EXPECTED_CHUNK_ABORT_CONSOLE_PATTERNS.some(pattern => pattern.test(text))) {
        return false
      }
      if (/LazyChunkErrorBoundary|net::ERR_FAILED/i.test(text)) {
        return activeAbortWindow
      }
      for (const url of abortedModuleUrls) {
        if (text.includes(url)) return true
      }
      return activeAbortWindow
    }

    page.on('response', response => {
      if (response.status() >= 400) {
        httpErrors.push(`${response.status()} ${response.request().method()} ${response.url()}`)
      }
    })

    page.on('console', msg => {
      if (msg.type() !== 'error') return
      const text = msg.text()
      if (isExpectedAbortedChunkError(text)) {
        return
      }
      unexpectedConsoleErrors.push(text.slice(0, 500))
    })

    page.on('pageerror', err => {
      const text = err.stack || err.message
      if (isExpectedAbortedChunkError(text)) {
        return
      }
      unexpectedPageErrors.push(text)
    })

    await openEditor(page)
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

    const root = page.locator('#root')
    const workbench = page.locator('.dx-workbench')
    await expect(root).toBeVisible()
    await expect(workbench).toHaveCSS('visibility', 'visible')

    // ==================== 场景 1：CheckDialog chunk 断网失败保画布 + 恢复重试 ====================
    let abortCheckChunk = true
    let abortedCheckCount = 0
    const checkRoutePattern = /CheckDialog[^/]*\.(?:tsx?|m?js)(?:\?|$)/
    await page.route(checkRoutePattern, async route => {
      if (abortCheckChunk) {
        abortedCheckCount += 1
        abortedModuleUrls.add(route.request().url().split('?', 1)[0])
        await route.abort('failed')
        return
      }
      await route.continue()
    })

    activeAbortWindow = true
    await page.getByRole('button', { name: '工程预检', exact: true }).click()
    await expect.poll(() => abortedCheckCount).toBeGreaterThan(0)
    await expect(page.locator('.ant-message-error').last()).toContainText(
      '模块加载失败，请检查网络或刷新页面后重试'
    )

    // #root 与主画布依然存活可见，未发生整树卸载白屏
    await expect(root).toBeVisible()
    await expect(workbench).toHaveCSS('visibility', 'visible')
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await expect(page.getByRole('dialog', { name: '工程检查' })).toHaveCount(0)

    // 恢复网络，跨过 300ms 提示节流窗口后无需刷新直接再次点击「预检」
    abortCheckChunk = false
    activeAbortWindow = false
    await page.unroute(checkRoutePattern)
    await page.waitForTimeout(360)

    await page.getByRole('button', { name: '工程预检', exact: true }).click()
    const checkDialog = page.getByRole('dialog', { name: '工程检查' })
    await expect(checkDialog).toBeVisible()
    await expect(checkDialog.locator('.dx-check-dialog .dx-preflight')).toContainText('已检查')
    await checkDialog.locator('.ant-modal-close').click()
    await expect(checkDialog).toBeHidden()

    // ==================== 场景 2：Preview chunk 断网失败不锁死 visibility:hidden + 恢复重试 ====================
    let abortPreviewChunk = true
    let targetPreviewScriptUrl: string | null = null
    let abortedPreviewCount = 0
    const previewRouteMatcher = (url: URL) =>
      /\/src\/monitor\/preview\/index\.tsx$/.test(url.pathname) ||
      /\/assets\/index-[^/]+\.js$/.test(url.pathname)
    await page.route(previewRouteMatcher, async route => {
      const cleanUrl = route.request().url().split('?', 1)[0]
      if (abortPreviewChunk) {
        if (!targetPreviewScriptUrl) {
          targetPreviewScriptUrl = cleanUrl
        }
        if (cleanUrl === targetPreviewScriptUrl) {
          abortedPreviewCount += 1
          abortedModuleUrls.add(cleanUrl)
          await route.abort('failed')
          return
        }
      }
      await route.continue()
    })

    const toastCountBeforePreview = await page.locator('.ant-message-error').count()
    activeAbortWindow = true
    await page.getByRole('button', { name: '运行预览', exact: true }).click()
    await expect.poll(() => abortedPreviewCount).toBeGreaterThan(0)
    await expect
      .poll(() => page.locator('.ant-message-error').count())
      .toBeGreaterThan(toastCountBeforePreview)
    await expect(page.locator('.ant-message-error').last()).toContainText(
      '模块加载失败，请检查网络或刷新页面后重试'
    )

    // #root 存活，且底层 .dx-workbench 立刻恢复为 visibility: visible 与非 inert，绝不锁死隐藏
    await expect(root).toBeVisible()
    await expect(workbench).toHaveCSS('visibility', 'visible')
    expect(await workbench.evaluate(el => (el as HTMLElement).inert)).toBe(false)
    await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')
    await expect(page.getByRole('dialog', { name: '运行预览' })).toHaveCount(0)

    // 取消拦截后无需刷新再次点击「运行预览」，断言预览正常打开
    abortPreviewChunk = false
    activeAbortWindow = false
    await page.unroute(previewRouteMatcher)

    await page.getByRole('button', { name: '运行预览', exact: true }).click()
    const previewDialog = page.getByRole('dialog', { name: '运行预览' })
    await expect(previewDialog).toBeVisible()
    await expectDrawing(page, '.dx-run-canvas canvas')
    await expect(workbench).toHaveCSS('visibility', 'hidden')

    await previewDialog.getByRole('button', { name: '返回编辑' }).click()
    await expect(previewDialog).toBeHidden()
    await expect(workbench).toHaveCSS('visibility', 'visible')

    expect(httpErrors).toEqual([])
    expect(unexpectedConsoleErrors).toEqual([])
    expect(unexpectedPageErrors).toEqual([])
  }
)
