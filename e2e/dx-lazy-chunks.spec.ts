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
    /DslGeneratorModal/,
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

  // 5. 打开「文本 DSL 快速出图」（<DslGeneratorModal>）并确认预览生成
  await fileMenu(page, '从文本 DSL 生成')
  const dslModal = page.locator('.dx-dsl-modal')
  await expect(dslModal).toBeVisible()
  expect(loadedScriptUrls.some(url => /DslGeneratorModal/.test(url))).toBe(true)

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
  await dslModal.locator('.ant-modal-close').click()
  await expect(dslModal).toBeHidden()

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
