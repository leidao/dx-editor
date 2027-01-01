import { copyFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { TestInfo } from '@playwright/test'
import { buildDemoMultiPageDrawing } from '../src/monitor/pages'
import {
  blank,
  download,
  expect,
  expectDrawing,
  fileMenu,
  load,
  openEditor,
  test,
  type Page
} from './fixtures'

async function saveInspectionScreenshot(
  page: Page,
  testInfo: TestInfo,
  filename: string
): Promise<string> {
  const outPath = testInfo.outputPath(filename)
  await page.screenshot({ path: outPath, animations: 'disabled' })
  const extraDir = process.env.DX_SCREENSHOT_DIR?.trim()
  if (extraDir) {
    await mkdir(extraDir, { recursive: true })
    await copyFile(outPath, path.join(extraDir, filename))
  }
  return outPath
}

async function selectAntdOption(
  page: Page,
  scope: Page | ReturnType<Page['locator']>,
  ariaLabel: string,
  optionText: string | RegExp
) {
  const selector = scope
    .getByRole('combobox', { name: ariaLabel })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await selector.click()
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(dropdown).toBeVisible()
  if (typeof optionText === 'string') {
    await dropdown
      .locator('.ant-select-item-option-content')
      .getByText(optionText, { exact: true })
      .click()
  } else {
    await dropdown
      .locator('.ant-select-item-option-content')
      .filter({ hasText: optionText })
      .first()
      .click()
  }
  await expect(page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)')).toHaveCount(0)
}

test('WC-E2E-1 (AC1 + AC6): 首屏零提前加载 DeliveryModal 分包、1280×800 与 390×844 双主题零裁切、localStorage 偏好持久化与工程 JSON 零脏字段（含 3 张视觉自查实拍）', async ({
  page
}, testInfo) => {
  const loadedScriptUrls: string[] = []
  page.on('response', response => {
    const cleanUrl = response.url().split('?', 1)[0]
    if (
      response.request().resourceType() === 'script' ||
      /\.(?:m?js|tsx?)$/.test(cleanUrl)
    ) {
      loadedScriptUrls.push(cleanUrl)
    }
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await openEditor(page)
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 1. 首屏绝不提前请求 DeliveryModal 及 delivery 目录模块，顶栏无独立冗余交付大按钮
  expect(
    loadedScriptUrls.some(url => /DeliveryModal|\/delivery\//.test(url)),
    '首屏不应请求 DeliveryModal 分包'
  ).toBe(false)
  await expect(page.locator('.dx-header').getByText(/工程交付|BOM/)).toHaveCount(0)
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)

  // 2. 通过唯一克制入口「工程菜单 → 文件 → 工程交付（PDF / BOM / 接线表）...」按需懒加载打开弹窗
  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  const modal = page.getByTestId('delivery-modal')
  await expect(modal).toBeVisible()
  expect(loadedScriptUrls.some(url => /DeliveryModal/.test(url))).toBe(true)
  expect(await page.evaluate(() => document.querySelectorAll('select, datalist').length)).toBe(0)

  // 3. 1280×800 首屏内底栏与操作按钮完整可见、零裁切、零水平溢出
  const desktopMetrics = await page.evaluate(() => {
    const content = document.querySelector('.dx-delivery-modal .ant-modal-content')!.getBoundingClientRect()
    const footer = document.querySelector('[data-testid="delivery-modal-footer"]')!.getBoundingClientRect()
    const primaryBtn = document.querySelector('[data-testid="delivery-print-submit"]')!.getBoundingClientRect()
    return {
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      contentTop: content.top,
      contentBottom: content.bottom,
      contentWidth: content.width,
      footerBottom: footer.bottom,
      btnHeight: primaryBtn.height
    }
  })
  expect(desktopMetrics.docOverflow).toBeLessThanOrEqual(1)
  expect(desktopMetrics.contentWidth).toBeGreaterThanOrEqual(680)
  expect(desktopMetrics.contentWidth).toBeLessThanOrEqual(760)
  expect(desktopMetrics.contentTop).toBeGreaterThanOrEqual(0)
  expect(desktopMetrics.contentBottom).toBeLessThanOrEqual(800)
  expect(desktopMetrics.footerBottom).toBeLessThanOrEqual(800)

  // 4. 填写标题栏并验证实时白底工程深墨矢量图框预览（澄江站原为 #0C1D31 深底）
  await modal.getByTestId('delivery-input-drawing-no').fill('DX-CJ-110KV-01')
  await modal.getByTestId('delivery-input-drawn-by').fill('陈工')
  await modal.getByTestId('delivery-input-checked-by').fill('林总工')
  await expect(modal.getByTestId('delivery-print-tip')).toContainText('另存为 PDF')
  await expect(modal.getByTestId('delivery-print-tip')).toContainText('关闭页眉页脚')

  const previewImg = modal.getByTestId('delivery-sheet-preview-img')
  await expect(previewImg).toBeVisible()
  await expect
    .poll(() =>
      previewImg.evaluate(
        (img: HTMLImageElement) =>
          img.src.startsWith('data:image/svg+xml') && img.complete && img.naturalWidth > 0
      )
    )
    .toBe(true)

  // 实拍图 1：亮色主题标准图框矢量预览
  await saveInspectionScreenshot(page, testInfo, 'wc-1-light-sheet-preview.png')

  // 5. 关闭弹窗后验证 localStorage 已持久化偏好
  await modal.getByTestId('delivery-cancel-btn').click()
  await expect(modal).toBeHidden()

  const storedPrefs = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('dx-delivery-prefs-v1') || 'null')
  )
  expect(storedPrefs).toBeTruthy()
  expect(storedPrefs.drawnBy).toBe('陈工')
  expect(storedPrefs.checkedBy).toBe('林总工')
  expect(
    storedPrefs.projectLru.some(
      (e: { drawingNo: string }) => e.drawingNo === 'DX-CJ-110KV-01'
    )
  ).toBe(true)

  // 6. 切换至暗色主题重新打开弹窗：验证偏好与工程 LRU 自动回填、BOM 暗色主题与下拉框一致性
  await page.getByRole('button', { name: '切换暗色主题' }).click()
  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('delivery-input-drawing-no')).toHaveValue('DX-CJ-110KV-01')
  await expect(modal.getByTestId('delivery-input-drawn-by')).toHaveValue('陈工')
  await expect(modal.getByTestId('delivery-input-checked-by')).toHaveValue('林总工')

  await modal.getByTestId('delivery-tab-bom').click()
  await expect(modal.getByTestId('bom-skipped-hint')).toContainText('已跳过 3 个纯标注/装饰图形')
  await expect(modal.getByTestId('delivery-bom-table-wrap')).toBeVisible()
  await expect(modal.getByTestId('delivery-modal-footer')).toContainText('合计 29 台/段元件')
  await expect(
    modal.locator('.dx-delivery-table tbody tr').filter({ hasText: 'T1、T2' })
  ).toContainText('2')
  await expect(
    modal.locator('.dx-delivery-table tbody tr').filter({ hasText: 'QF101、QF102' })
  ).toContainText('2')

  // 验证暗色主题下 Antd Select 下拉面板为深色底且零原生 select
  const modeCombo = modal
    .getByRole('combobox', { name: 'BOM 汇总方式' })
    .locator('xpath=ancestor::div[contains(@class,"ant-select-selector")][1]')
  await modeCombo.click()
  const darkDropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last()
  await expect(darkDropdown).toBeVisible()
  const darkRgb = await darkDropdown.evaluate(el => {
    const m = getComputedStyle(el).backgroundColor.match(/\d+/g)?.map(Number) ?? [255, 255, 255]
    return m.slice(0, 3)
  })
  expect(Math.max(...darkRgb)).toBeLessThan(60)
  await page.keyboard.press('Escape')
  await expect(darkDropdown).toBeHidden()
  await expect(modal).toBeVisible()

  // 实拍图 2：暗色主题 BOM 明细预览
  await saveInspectionScreenshot(page, testInfo, 'wc-2-dark-bom-preview.png')

  // 7. 390×844 手机端自适应布局：无水平溢出、底栏不裁切、主按钮高度 >= 44px
  await page.setViewportSize({ width: 390, height: 844 })
  await modal.getByTestId('delivery-tab-pdf').click()
  await expect(modal.getByTestId('delivery-sheet-preview-img')).toBeVisible()

  const mobileMetrics = await page.evaluate(() => {
    const content = document.querySelector('.dx-delivery-modal .ant-modal-content')!.getBoundingClientRect()
    const footer = document.querySelector('[data-testid="delivery-modal-footer"]')!.getBoundingClientRect()
    const primaryBtn = document.querySelector('[data-testid="delivery-print-submit"]')!.getBoundingClientRect()
    return {
      docScrollW: document.documentElement.scrollWidth,
      contentLeft: content.left,
      contentRight: content.right,
      contentBottom: content.bottom,
      footerBottom: footer.bottom,
      primaryBtnHeight: primaryBtn.height
    }
  })
  expect(mobileMetrics.docScrollW).toBeLessThanOrEqual(390)
  expect(mobileMetrics.contentLeft).toBeGreaterThanOrEqual(0)
  expect(mobileMetrics.contentRight).toBeLessThanOrEqual(390)
  expect(mobileMetrics.contentBottom).toBeLessThanOrEqual(844)
  expect(mobileMetrics.footerBottom).toBeLessThanOrEqual(844)
  expect(mobileMetrics.primaryBtnHeight).toBeGreaterThanOrEqual(44)

  // 实拍图 3：390×844 手机端自适应布局
  await saveInspectionScreenshot(page, testInfo, 'wc-3-mobile-390x844.png')

  // 8. 关闭弹窗后下载保存工程 JSON，确认 100% 零脏字段（无 project.titleBlock）
  await modal.getByTestId('delivery-cancel-btn').click()
  await expect(modal).toBeHidden()
  await page.setViewportSize({ width: 1280, height: 800 })
  const exportedDrawing = await download(page)
  expect('titleBlock' in (exportedDrawing.project as Record<string, unknown>)).toBe(false)
})

test('WC-E2E-2 (AC2 + AC3 + AC5): 空画布禁导出保护、东港多页 BOM 归并/明细切换与公式注入防护 CSV、悬空端接线表徽标与 CSV 导出', async ({
  page
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await blank(page)

  // 1. 空画布保护：3 个分页均呈现明确空状态且禁用主导出/打印按钮
  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  const modal = page.getByTestId('delivery-modal')
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('delivery-pdf-empty')).toBeVisible()
  await expect(modal.getByTestId('delivery-print-submit')).toBeDisabled()

  await modal.getByTestId('delivery-tab-bom').click()
  await expect(modal.getByTestId('delivery-bom-empty')).toBeVisible()
  await expect(modal.getByTestId('delivery-bom-export-btn')).toBeDisabled()

  await modal.getByTestId('delivery-tab-wirelist').click()
  await expect(modal.getByTestId('delivery-wirelist-empty')).toBeVisible()
  await expect(modal.getByTestId('delivery-wirelist-export-btn')).toBeDisabled()

  await modal.getByTestId('delivery-cancel-btn').click()
  await expect(modal).toBeHidden()

  // 2. 载入东港 2 页工程，并注入公式注入设备名称、合法负数备注与第 2 页断头悬空导线
  const donggang = buildDemoMultiPageDrawing()
  donggang.project.entities.push({
    id: 'ent-formula-guard',
    code: '  @SUM(A1)',
    name: '=1+1',
    kind: '测试装置',
    voltage: '-15.6',
    location: '10 kV Ⅰ段'
  })
  donggang.pages![1].children.push(
    {
      tag: 'Rect',
      uuid: 'p2-bound-formula-dev',
      name: '+cmd',
      position: [620, 80],
      width: 48,
      height: 48,
      style: { strokeStyle: '#183452', lineWidth: 2 },
      userData: { entityId: 'ent-formula-guard' }
    },
    {
      tag: 'Line',
      uuid: 'p2-dangling-wire',
      name: '+备用悬空线',
      position: [180, 406],
      points: [
        [0, 0],
        [72, 0]
      ],
      style: { strokeStyle: '#C64626', lineWidth: 3 },
      userData: {
        role: 'wire',
        connections: {
          start: { targetId: 'p2-qf111', portIndex: 1 }
        }
      }
    }
  )

  await load(page, donggang)
  await expect(page.locator('.dx-project-title')).toContainText('东港变电站')

  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  await expect(modal).toBeVisible()

  // 3. BOM 页：核验跳过装饰提示、归并 vs 逐台明细切换、全部页 vs 当前页切换及 CSV 下载
  await modal.getByTestId('delivery-tab-bom').click()
  await expect(modal.getByTestId('bom-skipped-hint')).toContainText('已跳过 6 个纯标注/装饰图形')

  const bomRowsLocator = modal.locator('.dx-delivery-table tbody tr')
  const groupedAllCount = await bomRowsLocator.count()
  expect(groupedAllCount).toBeGreaterThan(0)

  await selectAntdOption(page, modal, 'BOM 汇总方式', '逐台明细')
  const detailedAllCount = await bomRowsLocator.count()
  expect(detailedAllCount).toBeGreaterThan(groupedAllCount)

  await selectAntdOption(page, modal, 'BOM 页面范围', /仅当前页/)
  const detailedPage1Count = await bomRowsLocator.count()
  expect(detailedPage1Count).toBeLessThan(detailedAllCount)

  await selectAntdOption(page, modal, 'BOM 页面范围', /全部页面/)
  await expect(bomRowsLocator).toHaveCount(detailedAllCount)

  const bomDownloadPromise = page.waitForEvent('download')
  await modal.getByTestId('delivery-bom-export-btn').click()
  const bomDownload = await bomDownloadPromise
  expect(bomDownload.suggestedFilename()).toMatch(/-BOM清单\.csv$/)
  const bomCsvPath = testInfo.outputPath(bomDownload.suggestedFilename())
  await bomDownload.saveAs(bomCsvPath)
  const bomCsvText = await readFile(bomCsvPath, 'utf8')

  expect(bomCsvText.charCodeAt(0)).toBe(0xfeff)
  expect(bomCsvText).toContain("'=1+1")
  expect(bomCsvText).toContain("'  @SUM(A1)")
  // 东港跨 2 页的 T01 主变按 entityId 严格计为 1 台物理设备
  expect(bomCsvText).toContain('主接线总图、1号主变与馈线细节,T01,变压器,1 号主变,110 / 10 kV,1,3,已关联台账')
  // 合法纯负数 -15.6 原样保留不加单引号
  expect(bomCsvText).toContain(',-15.6,')
  expect(bomCsvText).not.toContain("'-15.6")

  // 4. 端子接线表页：核验悬空端醒目徽标、页面范围切换与 CSV 下载
  await modal.getByTestId('delivery-tab-wirelist').click()
  await expect(modal.getByTestId('wirelist-open-summary')).toContainText('1 处悬空端')
  await expect(modal.getByTestId('wirelist-open-badge')).toHaveCount(1)
  await expect(modal.getByTestId('wirelist-open-badge')).toHaveText('未连接（悬空）')

  // 切到仅当前页（第 1 页主接线总图无悬空线），悬空徽标应归零
  await selectAntdOption(page, modal, '接线表页面范围', /仅当前页/)
  await expect(modal.getByTestId('wirelist-open-badge')).toHaveCount(0)

  // 切回全部页面并导出端子接线表 CSV
  await selectAntdOption(page, modal, '接线表页面范围', /全部页面/)
  await expect(modal.getByTestId('wirelist-open-badge')).toHaveCount(1)

  const wireDownloadPromise = page.waitForEvent('download')
  await modal.getByTestId('delivery-wirelist-export-btn').click()
  const wireDownload = await wireDownloadPromise
  expect(wireDownload.suggestedFilename()).toMatch(/-端子接线表\.csv$/)
  const wireCsvPath = testInfo.outputPath(wireDownload.suggestedFilename())
  await wireDownload.saveAs(wireCsvPath)
  const wireCsvText = await readFile(wireCsvPath, 'utf8')

  expect(wireCsvText.charCodeAt(0)).toBe(0xfeff)
  expect(wireCsvText).toContain('导线/网络号,所在页面,连接类型,起点设备,起点端口,终点设备,终点端口,线缆/母线类型,备注')
  expect(wireCsvText).toContain('未连接（悬空）')
  expect(wireCsvText).toContain(',母线排,')
  expect(wireCsvText).toContain("'+备用悬空线")
})

test('WC-E2E-3 (AC4): 桩化离屏 iframe print 验证多页 A3/A4 标准图框页数、第 X 页 / 共 Y 页、深色工程白纸深墨、标题栏文本及 afterprint 自动清理', async ({
  page
}) => {
  // 在页面初始化时拦截动态挂载的打印 iframe，桩化其 contentWindow.print 并在采集完整 DOM 证据后派发 afterprint
  await page.addInitScript(() => {
    type CapturedPrintRecord = {
      iframeStyle: string
      pageCss: string
      sheetCount: number
      papers: Array<{ paper: string | null; orientation: string | null; width: string | null; height: string | null }>
      sheetPaperFills: Array<string | null>
      pageNumbers: string[]
      pageNames: string[]
      projectNames: string[]
      drawingNos: string[]
      stageVersions: string[]
      drawnBys: string[]
      checkedBys: string[]
      dates: string[]
      scales: string[]
      duplicateIds: string[]
      sampleStrokeColors: string[]
      sampleTextFills: string[]
    }

    const w = window as unknown as {
      __dxCapturedPrints: CapturedPrintRecord[]
      __dxAutoFireAfterPrint: boolean
    }
    w.__dxCapturedPrints = []
    w.__dxAutoFireAfterPrint = true

    const hookIframePrint = (iframe: HTMLIFrameElement) => {
      const cw = iframe.contentWindow
      if (!cw || (cw as unknown as { __dxPrintHooked?: boolean }).__dxPrintHooked) return
      ;(cw as unknown as { __dxPrintHooked?: boolean }).__dxPrintHooked = true

      cw.print = () => {
        const doc = iframe.contentDocument!
        const styleText = doc.querySelector('style[data-role="dx-print-page-style"]')?.textContent ?? ''
        const sheets = Array.from(doc.querySelectorAll('.dx-print-sheet'))
        const svgs = Array.from(doc.querySelectorAll('svg[data-role="print-sheet"]'))
        const allIds = Array.from(doc.querySelectorAll('[id]')).map(el => el.id)
        const seen = new Set<string>()
        const dup = new Set<string>()
        for (const id of allIds) {
          if (seen.has(id)) dup.add(id)
          seen.add(id)
        }

        const fieldTexts = (field: string) =>
          Array.from(doc.querySelectorAll(`[data-role="title-block"] [data-field="${field}"]`)).map(
            el => (el.textContent ?? '').trim()
          )

        const viewportEls = Array.from(
          doc.querySelectorAll('svg[data-role="drawing-viewport"] path, svg[data-role="drawing-viewport"] line')
        )
        const viewportTexts = Array.from(
          doc.querySelectorAll('svg[data-role="drawing-viewport"] text')
        )

        w.__dxCapturedPrints.push({
          iframeStyle: iframe.getAttribute('style') ?? '',
          pageCss: styleText,
          sheetCount: sheets.length,
          papers: svgs.map(s => ({
            paper: s.getAttribute('data-paper'),
            orientation: s.getAttribute('data-orientation'),
            width: s.getAttribute('width'),
            height: s.getAttribute('height')
          })),
          sheetPaperFills: Array.from(doc.querySelectorAll('rect[data-role="sheet-paper"]')).map(r =>
            r.getAttribute('fill')
          ),
          pageNumbers: fieldTexts('pageNumber'),
          pageNames: fieldTexts('pageName'),
          projectNames: fieldTexts('projectName'),
          drawingNos: fieldTexts('drawingNo'),
          stageVersions: fieldTexts('stageVersion'),
          drawnBys: fieldTexts('drawnBy'),
          checkedBys: fieldTexts('checkedBy'),
          dates: fieldTexts('date'),
          scales: fieldTexts('scale'),
          duplicateIds: [...dup],
          sampleStrokeColors: viewportEls
            .map(el => el.getAttribute('stroke') ?? '')
            .filter(Boolean),
          sampleTextFills: viewportTexts
            .map(el => el.getAttribute('fill') ?? '')
            .filter(Boolean)
        })

        if (w.__dxAutoFireAfterPrint) {
          cw.dispatchEvent(new Event('afterprint'))
        }
      }
    }

    const origAppendChild = Node.prototype.appendChild
    Node.prototype.appendChild = function <T extends Node>(node: T): T {
      const res = origAppendChild.call(this, node) as T
      if (node instanceof HTMLIFrameElement && node.classList.contains('dx-delivery-print-iframe')) {
        hookIframePrint(node)
      }
      return res
    }
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  await openEditor(page)
  await expectDrawing(page, '#dx_container canvas:nth-of-type(2)')

  // 1. 先测试默认深色工程（澄江 110kV，#0C1D31）打印输出：验证白纸 #FFFFFF + 深墨 #1E293B 转换，且 afterprint 后立即清理 iframe
  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  const modal = page.getByTestId('delivery-modal')
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('delivery-sheet-preview-img')).toBeVisible()

  await modal.getByTestId('delivery-input-drawing-no').fill('CJ-A3-001')
  await modal.getByTestId('delivery-input-drawn-by').fill('王工')
  await modal.getByTestId('delivery-input-checked-by').fill('周工')
  await modal.getByTestId('delivery-input-date').fill('2027-01-01')

  await modal.getByTestId('delivery-print-submit').click()
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __dxCapturedPrints: unknown[] }).__dxCapturedPrints.length
      )
    )
    .toBe(1)

  const cjPrint = await page.evaluate(
    () => (window as unknown as { __dxCapturedPrints: Array<Record<string, unknown>> }).__dxCapturedPrints[0]
  )
  expect(String(cjPrint.iframeStyle)).toContain('position: fixed')
  expect(String(cjPrint.iframeStyle)).toContain('opacity: 0')
  expect(String(cjPrint.iframeStyle)).toContain('pointer-events: none')
  expect(String(cjPrint.iframeStyle)).not.toContain('display: none')
  expect(String(cjPrint.iframeStyle)).not.toContain('visibility: hidden')
  expect(String(cjPrint.pageCss)).toContain('@page { size: A3 landscape; margin: 0; }')
  expect(String(cjPrint.pageCss)).toContain('break-after: page')
  expect(cjPrint.sheetCount).toBe(1)
  expect(cjPrint.sheetPaperFills).toEqual(['#FFFFFF'])
  expect(cjPrint.pageNumbers).toEqual(['第 1 页 / 共 1 页'])
  expect(cjPrint.drawingNos).toEqual(['CJ-A3-001'])
  expect(cjPrint.drawnBys).toEqual(['王工'])
  expect(cjPrint.checkedBys).toEqual(['周工'])
  expect(cjPrint.dates).toEqual(['2027-01-01'])
  // 澄江站原本的 #EFF7FF 浅色标题文字已自动转换为 #1E293B 工程深墨
  expect((cjPrint.sampleTextFills as string[]).includes('#1E293B')).toBe(true)
  expect((cjPrint.sampleTextFills as string[]).includes('#EFF7FF')).toBe(false)
  // afterprint 触发后离屏 iframe 已被彻底销毁
  expect(await page.locator('iframe.dx-delivery-print-iframe').count()).toBe(0)

  await modal.getByTestId('delivery-cancel-btn').click()
  await expect(modal).toBeHidden()

  // 2. 载入东港 2 页工程：切换为 A4 + 纵向，测试多页一次打印与新打印前旧未关闭 iframe 主动清理
  await load(page, buildDemoMultiPageDrawing())
  await expect(page.locator('.dx-project-title')).toContainText('东港变电站')

  await fileMenu(page, '工程交付（PDF / BOM / 接线表）...')
  await expect(modal).toBeVisible()
  await expect(modal.getByTestId('delivery-preview-pager')).toContainText('1 / 2')

  await selectAntdOption(page, modal, '纸张幅面', 'A4（297 × 210 mm）')
  await selectAntdOption(page, modal, '纸张方向', '纵向')
  await modal.getByTestId('delivery-input-drawing-no').fill('DG-A4P-02')

  // 暂不自动触发 afterprint，验证打印挂起期间 DOM 中仅有 1 个 iframe，随后手动触发 afterprint 立即销毁
  await page.evaluate(() => {
    ;(window as unknown as { __dxAutoFireAfterPrint: boolean }).__dxAutoFireAfterPrint = false
  })
  await modal.getByTestId('delivery-print-submit').click()
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __dxCapturedPrints: unknown[] }).__dxCapturedPrints.length
      )
    )
    .toBe(2)

  expect(await page.locator('iframe.dx-delivery-print-iframe').count()).toBe(1)

  const dgPrint = await page.evaluate(
    () => (window as unknown as { __dxCapturedPrints: Array<Record<string, unknown>> }).__dxCapturedPrints[1]
  )
  expect(String(dgPrint.pageCss)).toContain('@page { size: A4 portrait; margin: 0; }')
  expect(dgPrint.sheetCount).toBe(2)
  expect(dgPrint.papers).toEqual([
    { paper: 'A4', orientation: 'portrait', width: '210mm', height: '297mm' },
    { paper: 'A4', orientation: 'portrait', width: '210mm', height: '297mm' }
  ])
  expect(dgPrint.pageNumbers).toEqual(['第 1 页 / 共 2 页', '第 2 页 / 共 2 页'])
  expect(dgPrint.pageNames).toEqual(['主接线总图', '1号主变与馈线细节'])
  expect(dgPrint.drawingNos).toEqual(['DG-A4P-02', 'DG-A4P-02'])
  expect(dgPrint.duplicateIds).toEqual([])

  // 触发 afterprint，验证 iframe 立即移除归零
  await page.evaluate(() => {
    const iframe = document.querySelector('iframe.dx-delivery-print-iframe') as HTMLIFrameElement | null
    iframe?.contentWindow?.dispatchEvent(new Event('afterprint'))
  })
  await expect(page.locator('iframe.dx-delivery-print-iframe')).toHaveCount(0)
})
