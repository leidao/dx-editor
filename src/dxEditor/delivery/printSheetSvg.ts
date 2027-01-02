import type { PartialRoutingConfig } from '#core/topology/parallelLanes'
import {
  escapeXml,
  exportDrawingPagesSvg,
  type ExportedPageSvg
} from '@/monitor/exportSvg'
import type { Drawing } from '@/monitor/model'
import { getActiveDrawingPage, getAllDrawingPages } from '@/monitor/pages'
import {
  DEFAULT_STAGE_VERSION,
  formatLocalTodayDate,
  type DeliveryPageScope,
  type PaperOrientation,
  type PaperSize,
  type TitleBlockFormValues
} from './deliveryPrefs'
import {
  adaptSvgForWhitePaperPrint,
  PRINT_DEEP_INK,
  PRINT_WHITE_PAPER
} from '#core/theme/printInk'

export type SheetDimensionsMm = {
  widthMm: number
  heightMm: number
}

export type BuildPrintSheetOptions = {
  paperSize: PaperSize
  orientation: PaperOrientation
  titleBlock: TitleBlockFormValues
  pageName: string
  pageIndex: number
  totalPages: number
  sourceBackground?: string
}

export type PrintSheetPage = {
  pageId: string
  pageName: string
  pageIndex: number
  totalPages: number
  widthMm: number
  heightMm: number
  scaleText: string
  hasVisibleInk: boolean
  sheetSvg: string
}

export type BuildDrawingPrintSheetsOptions = {
  paperSize?: PaperSize
  orientation?: PaperOrientation
  scope?: DeliveryPageScope
  activePageId?: string
  titleBlock?: Partial<TitleBlockFormValues>
  routing?: PartialRoutingConfig
}

const SHEET_FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", Arial, sans-serif'

export function getPaperDimensionsMm(
  paperSize: PaperSize,
  orientation: PaperOrientation
): SheetDimensionsMm {
  const base = paperSize === 'A4' ? { long: 297, short: 210 } : { long: 420, short: 297 }
  return orientation === 'portrait'
    ? { widthMm: base.short, heightMm: base.long }
    : { widthMm: base.long, heightMm: base.short }
}

function fmtMm(n: number): string {
  const rounded = Math.round(n * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function truncateText(text: string, maxUnits: number): string {
  const clean = text.replace(/[\r\n\t]+/g, ' ').trim()
  if (!clean) return '-'
  const chars = Array.from(clean)
  let units = 0
  let cutIndex = chars.length
  for (let i = 0; i < chars.length; i++) {
    units += chars[i].charCodeAt(0) > 0xff ? 2 : 1.1
    if (units > maxUnits) {
      cutIndex = Math.max(1, i - 1)
      return chars.slice(0, cutIndex).join('') + '…'
    }
  }
  return clean
}

function extractInnerSvgContent(rawSvg: string): {
  innerContent: string
  viewBox: string
  width: number
  height: number
} {
  const withoutXml = rawSvg.replace(/^\s*<\?xml[^>]*\?>\s*/i, '').trim()
  const openMatch = /^<svg\b([^>]*)>([\s\S]*?)<\/svg>\s*$/i.exec(withoutXml)
  if (!openMatch) {
    return {
      innerContent: '',
      viewBox: '0 0 640 360',
      width: 640,
      height: 360
    }
  }
  const attrs = openMatch[1]
  const innerContent = openMatch[2]
  const vbMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(attrs)
  const wMatch = /\bwidth\s*=\s*["']([0-9.]+)["']/i.exec(attrs)
  const hMatch = /\bheight\s*=\s*["']([0-9.]+)["']/i.exec(attrs)
  const width = wMatch ? Math.max(1, Number(wMatch[1]) || 640) : 640
  const height = hMatch ? Math.max(1, Number(hMatch[1]) || 360) : 360
  const viewBox = vbMatch?.[1]?.trim() || `0 0 ${width} ${height}`
  return { innerContent, viewBox, width, height }
}

function computeAdaptiveScaleLabel(
  drawingWidthPx: number,
  drawingHeightPx: number,
  plotWidthMm: number,
  plotHeightMm: number
): string {
  // 96 DPI 下 1px ≈ 25.4/96 mm = 0.264583 mm
  const naturalWidthMm = Math.max(1, drawingWidthPx) * (25.4 / 96)
  const naturalHeightMm = Math.max(1, drawingHeightPx) * (25.4 / 96)
  const fitScale = Math.min(plotWidthMm / naturalWidthMm, plotHeightMm / naturalHeightMm)
  if (!Number.isFinite(fitScale) || fitScale <= 0) return '自适应'
  if (fitScale >= 1) {
    const mult = Math.round(fitScale * 10) / 10
    return `自适应 ${mult}:1`
  }
  const inv = Math.max(1, Math.round((1 / fitScale) * 10) / 10)
  return `自适应 1:${inv}`
}

function buildZoneTicksSvg(
  outerX: number,
  outerY: number,
  outerW: number,
  outerH: number,
  innerX: number,
  innerY: number,
  innerW: number,
  innerH: number,
  paperSize: PaperSize,
  orientation: PaperOrientation
): string {
  const cols =
    paperSize === 'A3'
      ? orientation === 'landscape'
        ? 8
        : 6
      : orientation === 'landscape'
        ? 6
        : 4
  const rows =
    paperSize === 'A3'
      ? orientation === 'landscape'
        ? 6
        : 8
      : orientation === 'landscape'
        ? 4
        : 6

  const parts: string[] = []
  const topMidY = (outerY + innerY) / 2
  const botMidY = (innerY + innerH + outerY + outerH) / 2
  const leftMidX = (outerX + innerX) / 2
  const rightMidX = (innerX + innerW + outerX + outerW) / 2

  for (let c = 0; c < cols; c++) {
    const x0 = innerX + (innerW * c) / cols
    const xm = innerX + (innerW * (c + 0.5)) / cols
    if (c > 0) {
      parts.push(
        `<line x1="${fmtMm(x0)}" y1="${fmtMm(outerY)}" x2="${fmtMm(x0)}" y2="${fmtMm(innerY)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.25"/>`,
        `<line x1="${fmtMm(x0)}" y1="${fmtMm(innerY + innerH)}" x2="${fmtMm(x0)}" y2="${fmtMm(outerY + outerH)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.25"/>`
      )
    }
    const label = String(c + 1)
    parts.push(
      `<text x="${fmtMm(xm)}" y="${fmtMm(topMidY)}" fill="${PRINT_DEEP_INK}" font-size="2.5" font-family="${escapeXml(SHEET_FONT)}" text-anchor="middle" dominant-baseline="central">${label}</text>`,
      `<text x="${fmtMm(xm)}" y="${fmtMm(botMidY)}" fill="${PRINT_DEEP_INK}" font-size="2.5" font-family="${escapeXml(SHEET_FONT)}" text-anchor="middle" dominant-baseline="central">${label}</text>`
    )
  }

  for (let r = 0; r < rows; r++) {
    const y0 = innerY + (innerH * r) / rows
    const ym = innerY + (innerH * (r + 0.5)) / rows
    if (r > 0) {
      parts.push(
        `<line x1="${fmtMm(outerX)}" y1="${fmtMm(y0)}" x2="${fmtMm(innerX)}" y2="${fmtMm(y0)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.25"/>`,
        `<line x1="${fmtMm(innerX + innerW)}" y1="${fmtMm(y0)}" x2="${fmtMm(outerX + outerW)}" y2="${fmtMm(y0)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.25"/>`
      )
    }
    const letter = String.fromCharCode(65 + r)
    parts.push(
      `<text x="${fmtMm(leftMidX)}" y="${fmtMm(ym)}" fill="${PRINT_DEEP_INK}" font-size="2.5" font-family="${escapeXml(SHEET_FONT)}" text-anchor="middle" dominant-baseline="central">${letter}</text>`,
      `<text x="${fmtMm(rightMidX)}" y="${fmtMm(ym)}" fill="${PRINT_DEEP_INK}" font-size="2.5" font-family="${escapeXml(SHEET_FONT)}" text-anchor="middle" dominant-baseline="central">${letter}</text>`
    )
  }

  // 四边对中基准刻线
  const midX = innerX + innerW / 2
  const midY = innerY + innerH / 2
  parts.push(
    `<line x1="${fmtMm(midX)}" y1="${fmtMm(outerY)}" x2="${fmtMm(midX)}" y2="${fmtMm(innerY + 2.5)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.45"/>`,
    `<line x1="${fmtMm(midX)}" y1="${fmtMm(innerY + innerH - 2.5)}" x2="${fmtMm(midX)}" y2="${fmtMm(outerY + outerH)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.45"/>`,
    `<line x1="${fmtMm(outerX)}" y1="${fmtMm(midY)}" x2="${fmtMm(innerX + 2.5)}" y2="${fmtMm(midY)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.45"/>`,
    `<line x1="${fmtMm(innerX + innerW - 2.5)}" y1="${fmtMm(midY)}" x2="${fmtMm(outerX + outerW)}" y2="${fmtMm(midY)}" stroke="${PRINT_DEEP_INK}" stroke-width="0.45"/>`
  )

  return `<g data-role="zone-ticks">${parts.join('')}</g>`
}

/**
 * 将单页导出 SVG 拼装进标准国标（GB/T 14689 风格）A3/A4 毫米图框与右下角标题栏：
 * - 强制白纸 #FFFFFF + 工程深墨 #1E293B；
 * - 完整展示 6 个手填字段（工程名称、图号、阶段/版本、制图、审核、日期）+ 3 个自动字段（第 X 页 / 共 Y 页、当前页名称、纸张自适应比例）；
 * - 内层去 XML 头的单页 SVG 通过 <svg x y width height viewBox preserveAspectRatio="xMidYMid meet"> 等比居中嵌入有效图区。
 */
export function buildPrintSheetSvg(
  pageSvg: Pick<ExportedPageSvg, 'svg' | 'width' | 'height' | 'viewBox'>,
  options: BuildPrintSheetOptions
): { sheetSvg: string; widthMm: number; heightMm: number; scaleText: string } {
  const { paperSize, orientation, titleBlock, pageName, pageIndex, totalPages, sourceBackground } = options
  const { widthMm, heightMm } = getPaperDimensionsMm(paperSize, orientation)

  // GB/T 14689 装订留边：左侧装订边外框 15mm / 内框 20mm，其余三边外框 5mm / 内框 10mm（分区环宽 5mm）
  const outerX = 15
  const outerY = 5
  const outerW = widthMm - 20
  const outerH = heightMm - 10

  const innerX = 20
  const innerY = 10
  const innerW = widthMm - 30
  const innerH = heightMm - 20

  // 右下角标准工程标题栏（在 A4 纵向 innerW=180mm 下同样完美贴合不溢出）
  const tbW = Math.min(180, innerW)
  const tbH = paperSize === 'A4' ? 32 : 36
  const tbX = innerX + innerW - tbW
  const tbY = innerY + innerH - tbH
  const rowH = tbH / 4
  const leftZoneW = Math.round(tbW * 0.57 * 10) / 10
  const rightLabelW = 19

  // 有效绘图区：位于内图框之内、标题栏上方，留 2.5mm 安全呼吸内边距，100% 零遮挡
  const padMm = 2.5
  const plotX = innerX + padMm
  const plotY = innerY + padMm
  const plotW = Math.max(20, innerW - padMm * 2)
  const plotH = Math.max(20, innerH - tbH - padMm * 2 - 1.5)

  const printSafePageSvg = adaptSvgForWhitePaperPrint(pageSvg.svg, sourceBackground)
  const extracted = extractInnerSvgContent(printSafePageSvg)
  const effectiveViewBox = pageSvg.viewBox || extracted.viewBox
  const scaleText = computeAdaptiveScaleLabel(
    pageSvg.width || extracted.width,
    pageSvg.height || extracted.height,
    plotW,
    plotH
  )
  const pageCountText = `第 ${pageIndex + 1} 页 / 共 ${Math.max(1, totalPages)} 页`

  const projectTitleText = truncateText(titleBlock.projectName || '未命名工程', 44)
  const currentPageText = truncateText(pageName || '主画面', 38)
  const stageText = truncateText(titleBlock.stageVersion || DEFAULT_STAGE_VERSION, 24)
  const drawingNoText = truncateText(titleBlock.drawingNo || '-', 24)
  const drawnByText = truncateText(titleBlock.drawnBy || '-', 12)
  const checkedByText = truncateText(titleBlock.checkedBy || '-', 12)
  const dateText = truncateText(titleBlock.date || formatLocalTodayDate(), 14)

  const signCol1W = Math.round(leftZoneW * 0.31 * 10) / 10
  const signCol2W = Math.round(leftZoneW * 0.31 * 10) / 10
  const signCol3X = tbX + signCol1W + signCol2W
  const rightZoneX = tbX + leftZoneW
  const rightValX = rightZoneX + rightLabelW

  const labelFontSize = paperSize === 'A4' ? 2.35 : 2.55
  const valFontSize = paperSize === 'A4' ? 2.75 : 3.05
  const titleFontSize = paperSize === 'A4' ? 3.7 : 4.2

  const zoneTicksSvg = buildZoneTicksSvg(
    outerX,
    outerY,
    outerW,
    outerH,
    innerX,
    innerY,
    innerW,
    innerH,
    paperSize,
    orientation
  )

  const gridLines: string[] = [
    // 左右主分区竖线
    `M${fmtMm(rightZoneX)} ${fmtMm(tbY)} V${fmtMm(tbY + tbH)}`,
    // 左侧第 2/3 行与第 3/4 行横线
    `M${fmtMm(tbX)} ${fmtMm(tbY + rowH * 2)} H${fmtMm(rightZoneX)}`,
    `M${fmtMm(tbX)} ${fmtMm(tbY + rowH * 3)} H${fmtMm(rightZoneX)}`,
    // 左侧底部签字栏竖线（制图 | 审核 | 日期）
    `M${fmtMm(tbX + signCol1W)} ${fmtMm(tbY + rowH * 3)} V${fmtMm(tbY + tbH)}`,
    `M${fmtMm(signCol3X)} ${fmtMm(tbY + rowH * 3)} V${fmtMm(tbY + tbH)}`,
    // 右侧 4 行横线与标签分隔竖线
    `M${fmtMm(rightZoneX)} ${fmtMm(tbY + rowH)} H${fmtMm(tbX + tbW)}`,
    `M${fmtMm(rightZoneX)} ${fmtMm(tbY + rowH * 2)} H${fmtMm(tbX + tbW)}`,
    `M${fmtMm(rightZoneX)} ${fmtMm(tbY + rowH * 3)} H${fmtMm(tbX + tbW)}`,
    `M${fmtMm(rightValX)} ${fmtMm(tbY)} V${fmtMm(tbY + tbH)}`
  ]

  const cellText = (
    x: number,
    y: number,
    text: string,
    size: number,
    weight: '400' | '600' | '700' = '400',
    anchor: 'start' | 'middle' = 'start',
    color = PRINT_DEEP_INK,
    dataField?: string
  ) =>
    `<text x="${fmtMm(x)}" y="${fmtMm(y)}" fill="${color}" font-size="${fmtMm(size)}"` +
    ` font-weight="${weight}" font-family="${escapeXml(SHEET_FONT)}"` +
    ` text-anchor="${anchor}" dominant-baseline="central"` +
    `${dataField ? ` data-field="${dataField}"` : ''}>${escapeXml(text)}</text>`

  const titleBlockSvg =
    `<g data-role="title-block">` +
    `<rect x="${fmtMm(tbX)}" y="${fmtMm(tbY)}" width="${fmtMm(tbW)}" height="${fmtMm(tbH)}" fill="${PRINT_WHITE_PAPER}" stroke="${PRINT_DEEP_INK}" stroke-width="0.65"/>` +
    `<path d="${gridLines.join(' ')}" fill="none" stroke="${PRINT_DEEP_INK}" stroke-width="0.32"/>` +
    // 左上：工程名称
    cellText(tbX + 2.4, tbY + 3.1, '工程名称', labelFontSize, '400', 'start', '#475569') +
    cellText(
      tbX + leftZoneW / 2,
      tbY + rowH * 1.16,
      projectTitleText,
      titleFontSize,
      '700',
      'middle',
      PRINT_DEEP_INK,
      'projectName'
    ) +
    // 左中：当前页名称
    cellText(tbX + 2.4, tbY + rowH * 2.5, '当前页', labelFontSize, '400', 'start', '#475569') +
    cellText(
      tbX + 14.5,
      tbY + rowH * 2.5,
      currentPageText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'pageName'
    ) +
    // 左下：制图 / 审核 / 日期
    cellText(tbX + 2.0, tbY + rowH * 3.5, '制图', labelFontSize, '400', 'start', '#475569') +
    cellText(
      tbX + 9.2,
      tbY + rowH * 3.5,
      drawnByText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'drawnBy'
    ) +
    cellText(tbX + signCol1W + 2.0, tbY + rowH * 3.5, '审核', labelFontSize, '400', 'start', '#475569') +
    cellText(
      tbX + signCol1W + 9.2,
      tbY + rowH * 3.5,
      checkedByText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'checkedBy'
    ) +
    cellText(signCol3X + 2.0, tbY + rowH * 3.5, '日期', labelFontSize, '400', 'start', '#475569') +
    cellText(
      signCol3X + 9.2,
      tbY + rowH * 3.5,
      dateText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'date'
    ) +
    // 右侧四行：阶段/版本、图号、比例、第 X 页 / 共 Y 页
    cellText(rightZoneX + rightLabelW / 2, tbY + rowH * 0.5, '阶段/版本', labelFontSize, '400', 'middle', '#475569') +
    cellText(
      rightValX + 2.4,
      tbY + rowH * 0.5,
      stageText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'stageVersion'
    ) +
    cellText(rightZoneX + rightLabelW / 2, tbY + rowH * 1.5, '图号', labelFontSize, '400', 'middle', '#475569') +
    cellText(
      rightValX + 2.4,
      tbY + rowH * 1.5,
      drawingNoText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'drawingNo'
    ) +
    cellText(rightZoneX + rightLabelW / 2, tbY + rowH * 2.5, '比例', labelFontSize, '400', 'middle', '#475569') +
    cellText(
      rightValX + 2.4,
      tbY + rowH * 2.5,
      scaleText,
      valFontSize,
      '600',
      'start',
      PRINT_DEEP_INK,
      'scale'
    ) +
    cellText(rightZoneX + rightLabelW / 2, tbY + rowH * 3.5, '页次', labelFontSize, '400', 'middle', '#475569') +
    cellText(
      rightValX + 2.4,
      tbY + rowH * 3.5,
      pageCountText,
      valFontSize,
      '700',
      'start',
      PRINT_DEEP_INK,
      'pageNumber'
    ) +
    `</g>`

  const nestedDrawingSvg =
    `<svg data-role="drawing-viewport" x="${fmtMm(plotX)}" y="${fmtMm(plotY)}"` +
    ` width="${fmtMm(plotW)}" height="${fmtMm(plotH)}"` +
    ` viewBox="${escapeXml(effectiveViewBox)}" preserveAspectRatio="xMidYMid meet">` +
    `${extracted.innerContent}</svg>`

  const sheetSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" data-role="print-sheet"` +
    ` data-paper="${paperSize}" data-orientation="${orientation}"` +
    ` width="${fmtMm(widthMm)}mm" height="${fmtMm(heightMm)}mm"` +
    ` viewBox="0 0 ${fmtMm(widthMm)} ${fmtMm(heightMm)}">` +
    `<rect data-role="sheet-paper" x="0" y="0" width="${fmtMm(widthMm)}" height="${fmtMm(heightMm)}" fill="${PRINT_WHITE_PAPER}" stroke="none"/>` +
    `<rect data-role="outer-frame" x="${fmtMm(outerX)}" y="${fmtMm(outerY)}" width="${fmtMm(outerW)}" height="${fmtMm(outerH)}" fill="none" stroke="${PRINT_DEEP_INK}" stroke-width="0.35"/>` +
    zoneTicksSvg +
    `<rect data-role="inner-frame" x="${fmtMm(innerX)}" y="${fmtMm(innerY)}" width="${fmtMm(innerW)}" height="${fmtMm(innerH)}" fill="none" stroke="${PRINT_DEEP_INK}" stroke-width="0.7"/>` +
    nestedDrawingSvg +
    titleBlockSvg +
    `</svg>`

  return { sheetSvg, widthMm, heightMm, scaleText }
}

/**
 * 批量导出全部页或当前页的国标图框矢量 SVG 列表（内部仅执行 1 次 normalizeDocument 与 1 次 waitFonts）。
 */
export async function buildDrawingPrintSheets(
  drawing: Drawing,
  options: BuildDrawingPrintSheetsOptions = {}
): Promise<PrintSheetPage[]> {
  const {
    paperSize = 'A3',
    orientation = 'landscape',
    scope = 'all'
  } = options

  const allPages = getAllDrawingPages(drawing)
  let pageIds: string[] | undefined
  if (scope === 'current') {
    const activeId = options.activePageId ?? drawing.activePageId
    const found = activeId ? allPages.find(p => p.id === activeId) : undefined
    const activePage = found ?? getActiveDrawingPage(drawing)
    pageIds = [activePage.id]
  }

  const exportedPages = await exportDrawingPagesSvg(drawing, {
    pageIds,
    background: 'white',
    printFriendlyInk: true,
    routing: options.routing
  })

  const fullTitleBlock: TitleBlockFormValues = {
    projectName: options.titleBlock?.projectName ?? (drawing.project?.name || '未命名工程'),
    drawingNo: options.titleBlock?.drawingNo ?? '',
    stageVersion: options.titleBlock?.stageVersion ?? DEFAULT_STAGE_VERSION,
    drawnBy: options.titleBlock?.drawnBy ?? '',
    checkedBy: options.titleBlock?.checkedBy ?? '',
    date: options.titleBlock?.date ?? formatLocalTodayDate()
  }

  const totalPages = exportedPages.length
  return exportedPages.map((ep, idx) => {
    const built = buildPrintSheetSvg(ep, {
      paperSize,
      orientation,
      titleBlock: fullTitleBlock,
      pageName: ep.pageName,
      pageIndex: idx,
      totalPages,
      sourceBackground: ep.sourceBackground
    })
    return {
      pageId: ep.pageId,
      pageName: ep.pageName,
      pageIndex: idx,
      totalPages,
      widthMm: built.widthMm,
      heightMm: built.heightMm,
      scaleText: built.scaleText,
      hasVisibleInk: ep.hasVisibleInk,
      sheetSvg: built.sheetSvg
    }
  })
}
