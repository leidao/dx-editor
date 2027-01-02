import { App as AntApp, Input, Modal, Select } from 'antd'
import {
  DownloadOutlined,
  ExclamationCircleOutlined,
  FilePdfOutlined,
  InfoCircleOutlined,
  LeftOutlined,
  PrinterOutlined,
  RightOutlined,
  TableOutlined,
  BranchesOutlined
} from '@ant-design/icons'
import { useEffect, useMemo, useState } from 'react'
import FileSaver from 'file-saver'
import type { EditorView } from '@/dxEditor'
import { listCustomSymbols, subscribeCustomSymbols } from '@/dxEditor/customSymbol/store'
import { collectMergedCustomSymbols } from '@/dxEditor/dsl/commitDrawing'
import { normalizeDocument } from '@/monitor/document'
import { exportDrawingPagesSvg, type ExportedPageSvg } from '@/monitor/exportSvg'
import { getActiveDrawingPage, getAllDrawingPages } from '@/monitor/pages'
import {
  encodeBomCsv,
  extractDrawingBom,
  type BomGroupMode
} from './bomExport'
import { buildSafeDeliveryFilename } from '#core/delivery/csvSafe'
import {
  DEFAULT_STAGE_VERSION,
  formatLocalTodayDate,
  loadDeliveryPrefs,
  resolveInitialTitleBlockValues,
  saveDeliveryPrefs,
  upsertDeliveryPrefs,
  type DeliveryPageScope,
  type PaperOrientation,
  type PaperSize,
  type TitleBlockFormValues
} from './deliveryPrefs'
import {
  cleanupActivePrintIframe,
  printDrawingSheetsInIframe
} from './printIframe'
import {
  buildPrintSheetSvg,
  getPaperDimensionsMm,
  type PrintSheetPage
} from './printSheetSvg'
import {
  OPEN_ENDED_TERMINAL_LABEL,
  encodeWirelistCsv,
  extractDrawingWirelist
} from './wirelistExport'
import './deliveryModal.scss'

export type DeliveryTabKey = 'pdf' | 'bom' | 'wirelist'

export type DeliveryModalProps = {
  editor: EditorView
  initialTab?: DeliveryTabKey
  onClose: () => void
}

function countVisibleDrawableObjects(children: readonly unknown[]): number {
  let count = 0
  const walk = (list: readonly unknown[], depth: number) => {
    if (depth > 24 || !Array.isArray(list)) return
    for (const raw of list) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as {
        tag?: string
        visible?: boolean
        enableCamera?: boolean
        children?: unknown[]
      }
      if (item.visible === false) continue
      if (depth === 0 && item.enableCamera === false) continue
      if (item.tag === 'Group') {
        if (Array.isArray(item.children)) walk(item.children, depth + 1)
        continue
      }
      count += 1
    }
  }
  walk(children, 0)
  return count
}

export default function DeliveryModal({
  editor,
  initialTab = 'pdf',
  onClose
}: DeliveryModalProps) {
  const { message } = AntApp.useApp()
  const [activeTab, setActiveTab] = useState<DeliveryTabKey>(initialTab)
  const [libraryTick, setLibraryTick] = useState(0)
  const [openDropdownCount, setOpenDropdownCount] = useState(0)

  useEffect(() => {
    return subscribeCustomSymbols(() => setLibraryTick(t => t + 1))
  }, [])

  // 弹窗打开瞬间对当前工程做 1 次只读归一化快照（绝不反向写回 editor.project 或历史栈）
  const normalizedDoc = useMemo(() => normalizeDocument(editor.getDocument()), [editor])
  const allPages = useMemo(() => getAllDrawingPages(normalizedDoc), [normalizedDoc])
  const activePage = useMemo(() => {
    const activeId = editor.getActivePageId()
    return allPages.find(p => p.id === activeId) ?? getActiveDrawingPage(normalizedDoc)
  }, [editor, allPages, normalizedDoc])

  const customSymbols = useMemo(
    () => collectMergedCustomSymbols(editor, listCustomSymbols()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, libraryTick]
  )

  const initialPrefs = useMemo(() => loadDeliveryPrefs(), [])
  const sourceProjectKey = normalizedDoc.project.name || '未命名工程'

  const [paperSize, setPaperSize] = useState<PaperSize>(initialPrefs.paperSize)
  const [orientation, setOrientation] = useState<PaperOrientation>(initialPrefs.orientation)
  const [pdfScope, setPdfScope] = useState<DeliveryPageScope>('all')
  const [titleBlock, setTitleBlock] = useState<TitleBlockFormValues>(() =>
    resolveInitialTitleBlockValues(sourceProjectKey, initialPrefs, formatLocalTodayDate())
  )
  const [previewPageIndex, setPreviewPageIndex] = useState(0)
  const [exportedPagesById, setExportedPagesById] = useState<Map<string, ExportedPageSvg> | null>(
    null
  )
  const [svgLoading, setSvgLoading] = useState(true)
  const [svgError, setSvgError] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)

  const [bomMode, setBomMode] = useState<BomGroupMode>('grouped')
  const [bomScope, setBomScope] = useState<DeliveryPageScope>('all')
  const [wireScope, setWireScope] = useState<DeliveryPageScope>('all')

  // 持久化标题栏偏好与按原工程名的 30 条 LRU（纯 localStorage，工程 JSON 零脏字段）
  useEffect(() => {
    const current = loadDeliveryPrefs()
    const next = upsertDeliveryPrefs(current, {
      projectKeySource: sourceProjectKey,
      drawingNo: titleBlock.drawingNo,
      stageVersion: titleBlock.stageVersion,
      drawnBy: titleBlock.drawnBy,
      checkedBy: titleBlock.checkedBy,
      paperSize,
      orientation
    })
    saveDeliveryPrefs(next)
  }, [
    sourceProjectKey,
    titleBlock.drawingNo,
    titleBlock.stageVersion,
    titleBlock.drawnBy,
    titleBlock.checkedBy,
    paperSize,
    orientation
  ])

  // 弹窗打开时一次性离线导出所有页面白底深墨矢量图，之后切换 A3/A4、横纵向或输入标题栏均为 0ms 纯内存拼装
  useEffect(() => {
    let cancelled = false
    setSvgLoading(true)
    setSvgError(null)
    exportDrawingPagesSvg(normalizedDoc, {
      background: 'white',
      printFriendlyInk: true,
      routing: editor.getRoutingConfig()
    })
      .then(list => {
        if (cancelled) return
        const map = new Map<string, ExportedPageSvg>()
        for (const item of list) map.set(item.pageId, item)
        setExportedPagesById(map)
        setSvgLoading(false)
      })
      .catch(err => {
        if (cancelled) return
        setSvgError(err instanceof Error ? err.message : '生成矢量图框预览失败')
        setSvgLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [normalizedDoc, editor])

  const targetPdfPages = useMemo(
    () => (pdfScope === 'current' ? [activePage] : allPages),
    [pdfScope, activePage, allPages]
  )

  const hasPdfDrawableContent = useMemo(
    () => targetPdfPages.some(p => countVisibleDrawableObjects(p.children) > 0),
    [targetPdfPages]
  )

  useEffect(() => {
    setPreviewPageIndex(0)
  }, [pdfScope])

  const printSheets = useMemo<PrintSheetPage[]>(() => {
    if (!exportedPagesById || !hasPdfDrawableContent) return []
    const total = targetPdfPages.length
    const out: PrintSheetPage[] = []
    targetPdfPages.forEach((page, idx) => {
      const ep = exportedPagesById.get(page.id)
      if (!ep) return
      const built = buildPrintSheetSvg(ep, {
        paperSize,
        orientation,
        titleBlock,
        pageName: page.name,
        pageIndex: idx,
        totalPages: total,
        sourceBackground: ep.sourceBackground
      })
      out.push({
        pageId: page.id,
        pageName: page.name,
        pageIndex: idx,
        totalPages: total,
        widthMm: built.widthMm,
        heightMm: built.heightMm,
        scaleText: built.scaleText,
        hasVisibleInk: ep.hasVisibleInk,
        sheetSvg: built.sheetSvg
      })
    })
    return out
  }, [
    exportedPagesById,
    hasPdfDrawableContent,
    targetPdfPages,
    paperSize,
    orientation,
    titleBlock
  ])

  const clampedPreviewIdx =
    printSheets.length > 0 ? Math.min(previewPageIndex, printSheets.length - 1) : 0
  const activePreviewSheet = printSheets[clampedPreviewIdx] ?? null
  const activePreviewDataUri = useMemo(
    () =>
      activePreviewSheet
        ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(activePreviewSheet.sheetSvg)
        : '',
    [activePreviewSheet]
  )

  const bomResult = useMemo(
    () =>
      extractDrawingBom(normalizedDoc, {
        scope: bomScope,
        mode: bomMode,
        activePageId: activePage.id,
        customSymbols,
        alreadyNormalized: true
      }),
    [normalizedDoc, bomScope, bomMode, activePage.id, customSymbols]
  )

  const wirelistResult = useMemo(
    () =>
      extractDrawingWirelist(normalizedDoc, {
        scope: wireScope,
        activePageId: activePage.id,
        customSymbols,
        alreadyNormalized: true
      }),
    [normalizedDoc, wireScope, activePage.id, customSymbols]
  )

  const handleDropdownVisibleChange = (open: boolean) => {
    setOpenDropdownCount(prev => Math.max(0, prev + (open ? 1 : -1)))
  }

  const updateTitleField = <K extends keyof TitleBlockFormValues>(
    key: K,
    val: TitleBlockFormValues[K]
  ) => {
    setTitleBlock(prev => ({ ...prev, [key]: val }))
  }

  const handlePrintPdf = async () => {
    if (!hasPdfDrawableContent || printSheets.length === 0 || printing) return
    setPrinting(true)
    try {
      const titleParts = [
        titleBlock.projectName.trim() || sourceProjectKey,
        titleBlock.drawingNo.trim()
      ].filter(Boolean)
      await printDrawingSheetsInIframe(printSheets, {
        paperSize,
        orientation,
        documentTitle: titleParts.join(' - ')
      })
    } catch (error) {
      cleanupActivePrintIframe()
      message.error(error instanceof Error ? error.message : '唤起打印失败，请重试')
    } finally {
      setPrinting(false)
    }
  }

  const handleDownloadBomCsv = () => {
    if (!bomResult.hasEquipment) return
    const csv = encodeBomCsv(bomResult)
    const suffix = bomScope === 'current' ? `-${activePage.name}-BOM清单.csv` : '-BOM清单.csv'
    const filename = buildSafeDeliveryFilename(titleBlock.projectName || sourceProjectKey, suffix)
    FileSaver.saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename)
    message.success(`已导出 BOM 清单（共 ${bomResult.rows.length} 行）`)
  }

  const handleDownloadWirelistCsv = () => {
    if (!wirelistResult.hasWires) return
    const csv = encodeWirelistCsv(wirelistResult)
    const suffix =
      wireScope === 'current' ? `-${activePage.name}-端子接线表.csv` : '-端子接线表.csv'
    const filename = buildSafeDeliveryFilename(titleBlock.projectName || sourceProjectKey, suffix)
    FileSaver.saveAs(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename)
    message.success(`已导出端子接线表（共 ${wirelistResult.rows.length} 行）`)
  }

  const paperDims = getPaperDimensionsMm(paperSize, orientation)
  const scopeSelectOptions = useMemo(
    () => [
      {
        value: 'all' as const,
        label: `全部页面（${allPages.length} 页）`
      },
      {
        value: 'current' as const,
        label: `仅当前页（${activePage.name}）`
      }
    ],
    [allPages.length, activePage.name]
  )

  return (
    <Modal
      open
      width={748}
      centered
      transitionName=""
      maskTransitionName=""
      keyboard={openDropdownCount === 0}
      className="dx-delivery-modal"
      title="工程交付包（标准图框 PDF / BOM / 接线表）"
      footer={null}
      onCancel={onClose}
      destroyOnClose
    >
      <div className="dx-delivery-shell" data-testid="delivery-modal">
        <div className="dx-delivery-tabs" role="tablist" aria-label="工程交付类型">
          <button
            type="button"
            role="tab"
            id="dx-delivery-tab-pdf"
            aria-selected={activeTab === 'pdf'}
            aria-controls="dx-delivery-panel-pdf"
            data-testid="delivery-tab-pdf"
            className={`dx-delivery-tab${activeTab === 'pdf' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('pdf')}
          >
            <FilePdfOutlined aria-hidden />
            <span>标准图框 PDF</span>
          </button>
          <button
            type="button"
            role="tab"
            id="dx-delivery-tab-bom"
            aria-selected={activeTab === 'bom'}
            aria-controls="dx-delivery-panel-bom"
            data-testid="delivery-tab-bom"
            className={`dx-delivery-tab${activeTab === 'bom' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('bom')}
          >
            <TableOutlined aria-hidden />
            <span>元件明细表 (BOM)</span>
            <small className="dx-delivery-tab-badge">{bomResult.rows.length}</small>
          </button>
          <button
            type="button"
            role="tab"
            id="dx-delivery-tab-wirelist"
            aria-selected={activeTab === 'wirelist'}
            aria-controls="dx-delivery-panel-wirelist"
            data-testid="delivery-tab-wirelist"
            className={`dx-delivery-tab${activeTab === 'wirelist' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('wirelist')}
          >
            <BranchesOutlined aria-hidden />
            <span>端子接线表</span>
            <small className="dx-delivery-tab-badge">{wirelistResult.rows.length}</small>
          </button>
        </div>

        <div className="dx-delivery-body">
          {activeTab === 'pdf' && (
            <div
              id="dx-delivery-panel-pdf"
              role="tabpanel"
              aria-labelledby="dx-delivery-tab-pdf"
              className="dx-delivery-pdf-panel"
              data-testid="delivery-panel-pdf"
            >
              <div className="dx-delivery-pdf-options-row">
                <label className="dx-delivery-field">
                  <span className="dx-delivery-label">纸张幅面</span>
                  <Select<PaperSize>
                    aria-label="纸张幅面"
                    data-testid="delivery-paper-size"
                    value={paperSize}
                    onChange={setPaperSize}
                    onDropdownVisibleChange={handleDropdownVisibleChange}
                    options={[
                      { value: 'A3', label: 'A3（420 × 297 mm）' },
                      { value: 'A4', label: 'A4（297 × 210 mm）' }
                    ]}
                  />
                </label>

                <label className="dx-delivery-field">
                  <span className="dx-delivery-label">纸张方向</span>
                  <Select<PaperOrientation>
                    aria-label="纸张方向"
                    data-testid="delivery-paper-orientation"
                    value={orientation}
                    onChange={setOrientation}
                    onDropdownVisibleChange={handleDropdownVisibleChange}
                    options={[
                      { value: 'landscape', label: '横向（默认）' },
                      { value: 'portrait', label: '纵向' }
                    ]}
                  />
                </label>

                <label className="dx-delivery-field">
                  <span className="dx-delivery-label">页面范围</span>
                  <Select<DeliveryPageScope>
                    aria-label="PDF 页面范围"
                    data-testid="delivery-pdf-scope"
                    value={pdfScope}
                    onChange={setPdfScope}
                    onDropdownVisibleChange={handleDropdownVisibleChange}
                    options={scopeSelectOptions}
                  />
                </label>
              </div>

              <div className="dx-delivery-pdf-main">
                <div className="dx-delivery-form-grid" role="group" aria-label="标题栏信息">
                  <label className="dx-delivery-field is-span-2">
                    <span className="dx-delivery-label">工程名称</span>
                    <Input
                      aria-label="图框工程名称"
                      data-testid="delivery-input-project-name"
                      maxLength={120}
                      value={titleBlock.projectName}
                      placeholder="请输入工程或站点名称"
                      onChange={e => updateTitleField('projectName', e.target.value)}
                    />
                  </label>

                  <label className="dx-delivery-field">
                    <span className="dx-delivery-label">图号</span>
                    <Input
                      aria-label="图号"
                      data-testid="delivery-input-drawing-no"
                      maxLength={64}
                      value={titleBlock.drawingNo}
                      placeholder="如 DX-SLD-01"
                      onChange={e => updateTitleField('drawingNo', e.target.value)}
                    />
                  </label>

                  <label className="dx-delivery-field">
                    <span className="dx-delivery-label">阶段 / 版本</span>
                    <Input
                      aria-label="阶段 / 版本"
                      data-testid="delivery-input-stage-version"
                      maxLength={64}
                      value={titleBlock.stageVersion}
                      placeholder={DEFAULT_STAGE_VERSION}
                      onChange={e => updateTitleField('stageVersion', e.target.value)}
                    />
                  </label>

                  <label className="dx-delivery-field">
                    <span className="dx-delivery-label">制图</span>
                    <Input
                      aria-label="制图"
                      data-testid="delivery-input-drawn-by"
                      maxLength={40}
                      value={titleBlock.drawnBy}
                      placeholder="制图人"
                      onChange={e => updateTitleField('drawnBy', e.target.value)}
                    />
                  </label>

                  <label className="dx-delivery-field">
                    <span className="dx-delivery-label">审核</span>
                    <Input
                      aria-label="审核"
                      data-testid="delivery-input-checked-by"
                      maxLength={40}
                      value={titleBlock.checkedBy}
                      placeholder="审核人"
                      onChange={e => updateTitleField('checkedBy', e.target.value)}
                    />
                  </label>

                  <label className="dx-delivery-field is-span-2">
                    <span className="dx-delivery-label">日期</span>
                    <Input
                      aria-label="出图日期"
                      data-testid="delivery-input-date"
                      maxLength={24}
                      value={titleBlock.date}
                      placeholder="YYYY-MM-DD"
                      onChange={e => updateTitleField('date', e.target.value)}
                    />
                  </label>
                </div>

                <div className="dx-delivery-preview-card">
                  <div className="dx-delivery-preview-bar">
                    <span className="dx-delivery-preview-meta">
                      {paperSize} · {paperDims.widthMm}×{paperDims.heightMm}mm · 白底工程深墨
                    </span>
                    {printSheets.length > 1 && (
                      <div className="dx-delivery-page-pager" data-testid="delivery-preview-pager">
                        <button
                          type="button"
                          className="dx-delivery-pager-btn"
                          aria-label="预览上一页"
                          disabled={clampedPreviewIdx <= 0}
                          onClick={() => setPreviewPageIndex(i => Math.max(0, i - 1))}
                        >
                          <LeftOutlined />
                        </button>
                        <span>
                          {clampedPreviewIdx + 1} / {printSheets.length} ·{' '}
                          {activePreviewSheet?.pageName}
                        </span>
                        <button
                          type="button"
                          className="dx-delivery-pager-btn"
                          aria-label="预览下一页"
                          disabled={clampedPreviewIdx >= printSheets.length - 1}
                          onClick={() =>
                            setPreviewPageIndex(i => Math.min(printSheets.length - 1, i + 1))
                          }
                        >
                          <RightOutlined />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="dx-delivery-preview-stage" data-testid="delivery-preview-stage">
                    {!hasPdfDrawableContent ? (
                      <div className="dx-delivery-empty" data-testid="delivery-pdf-empty">
                        <strong>当前画布为空，暂无可打印图形</strong>
                        <span>请先在画布中放置设备图元或绘制接线后再导出标准图框 PDF。</span>
                      </div>
                    ) : svgLoading ? (
                      <div className="dx-delivery-empty" aria-busy="true">
                        <span>正在生成标准国标矢量图框…</span>
                      </div>
                    ) : svgError ? (
                      <div className="dx-delivery-empty is-error" role="alert">
                        <strong>预览生成失败</strong>
                        <span>{svgError}</span>
                      </div>
                    ) : activePreviewDataUri ? (
                      <img
                        className="dx-delivery-sheet-img"
                        data-testid="delivery-sheet-preview-img"
                        src={activePreviewDataUri}
                        alt={`国标 ${paperSize} 图框预览：${activePreviewSheet?.pageName ?? ''}`}
                      />
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="dx-delivery-print-tip" data-testid="delivery-print-tip">
                <InfoCircleOutlined aria-hidden />
                <span>请在打印弹窗选「另存为 PDF」并关闭页眉页脚，以获得 1:1 无损矢量工程图框。</span>
              </div>
            </div>
          )}

          {activeTab === 'bom' && (
            <div
              id="dx-delivery-panel-bom"
              role="tabpanel"
              aria-labelledby="dx-delivery-tab-bom"
              className="dx-delivery-table-panel"
              data-testid="delivery-panel-bom"
            >
              <div className="dx-delivery-toolbar">
                <div className="dx-delivery-toolbar-controls">
                  <label className="dx-delivery-inline-field">
                    <span>汇总方式</span>
                    <Select<BomGroupMode>
                      aria-label="BOM 汇总方式"
                      data-testid="delivery-bom-mode"
                      value={bomMode}
                      onChange={setBomMode}
                      onDropdownVisibleChange={handleDropdownVisibleChange}
                      options={[
                        { value: 'grouped', label: '按类型归并汇总（默认）' },
                        { value: 'detailed', label: '逐台明细' }
                      ]}
                    />
                  </label>

                  <label className="dx-delivery-inline-field">
                    <span>页面范围</span>
                    <Select<DeliveryPageScope>
                      aria-label="BOM 页面范围"
                      data-testid="delivery-bom-scope"
                      value={bomScope}
                      onChange={setBomScope}
                      onDropdownVisibleChange={handleDropdownVisibleChange}
                      options={scopeSelectOptions}
                    />
                  </label>
                </div>

                <span className="dx-delivery-skipped-hint" data-testid="bom-skipped-hint">
                  已跳过 {bomResult.skippedCount} 个纯标注/装饰图形
                </span>
              </div>

              {!bomResult.hasEquipment ? (
                <div className="dx-delivery-table-empty" data-testid="delivery-bom-empty">
                  <strong>暂无可导出的元件明细</strong>
                  <span>当前页面范围内没有电气设备或母线图元，已禁用空文件导出。</span>
                </div>
              ) : (
                <div className="dx-delivery-table-wrap" data-testid="delivery-bom-table-wrap">
                  <table className="dx-delivery-table" aria-label="元件明细表预览">
                    <thead>
                      <tr>
                        <th>序号</th>
                        <th>所在页面</th>
                        <th>设备编码</th>
                        <th>图元类型</th>
                        <th>名称/标注</th>
                        <th>电压等级</th>
                        <th className="is-num">数量</th>
                        <th className="is-num">关联测点数</th>
                        <th>台账状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bomResult.rows.map(row => (
                        <tr key={`${row.index}-${row.code}-${row.name}`}>
                          <td className="is-mono">{row.index}</td>
                          <td className="is-pages" title={row.pages}>
                            {row.pages}
                          </td>
                          <td className="is-mono is-code" title={row.code}>
                            {row.code}
                          </td>
                          <td>{row.symbolType}</td>
                          <td className="is-name" title={row.name}>
                            {row.name}
                          </td>
                          <td>{row.voltage}</td>
                          <td className="is-num is-mono">{row.quantity}</td>
                          <td className="is-num is-mono">{row.pointCount}</td>
                          <td>
                            <span
                              className={`dx-delivery-status-pill ${
                                row.ledgerStatus === '已关联台账' ? 'is-linked' : 'is-unlinked'
                              }`}
                            >
                              {row.ledgerStatus}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'wirelist' && (
            <div
              id="dx-delivery-panel-wirelist"
              role="tabpanel"
              aria-labelledby="dx-delivery-tab-wirelist"
              className="dx-delivery-table-panel"
              data-testid="delivery-panel-wirelist"
            >
              <div className="dx-delivery-toolbar">
                <div className="dx-delivery-toolbar-controls">
                  <label className="dx-delivery-inline-field">
                    <span>页面范围</span>
                    <Select<DeliveryPageScope>
                      aria-label="接线表页面范围"
                      data-testid="delivery-wire-scope"
                      value={wireScope}
                      onChange={setWireScope}
                      onDropdownVisibleChange={handleDropdownVisibleChange}
                      options={scopeSelectOptions}
                    />
                  </label>
                </div>

                <div className="dx-delivery-wire-summary">
                  <span className="dx-delivery-skipped-hint">
                    共 {wirelistResult.netCount} 个电网络 · {wirelistResult.rows.length} 条端子记录
                  </span>
                  {wirelistResult.openEndedCount > 0 && (
                    <span
                      className="dx-delivery-open-alert"
                      data-testid="wirelist-open-summary"
                    >
                      <ExclamationCircleOutlined aria-hidden />
                      <span>{wirelistResult.openEndedCount} 处悬空端</span>
                    </span>
                  )}
                </div>
              </div>

              {!wirelistResult.hasWires ? (
                <div className="dx-delivery-table-empty" data-testid="delivery-wirelist-empty">
                  <strong>暂无可导出的端子接线记录</strong>
                  <span>当前页面范围内没有电气导线，已禁用空文件导出。</span>
                </div>
              ) : (
                <div className="dx-delivery-table-wrap" data-testid="delivery-wirelist-table-wrap">
                  <table className="dx-delivery-table" aria-label="端子接线表预览">
                    <thead>
                      <tr>
                        <th>导线/网络号</th>
                        <th>所在页面</th>
                        <th>连接类型</th>
                        <th>起点设备</th>
                        <th>起点端口</th>
                        <th>终点设备</th>
                        <th>终点端口</th>
                        <th>线缆/母线类型</th>
                        <th>备注</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wirelistResult.rows.map((row, idx) => (
                        <tr
                          key={`${row.netId}-${idx}`}
                          className={row.openEnded ? 'is-open-row' : undefined}
                        >
                          <td className="is-mono">{row.netId}</td>
                          <td>{row.pageName}</td>
                          <td>
                            <span
                              className={`dx-delivery-conn-tag ${
                                row.openEnded
                                  ? 'is-open'
                                  : row.connectionType === 'T接分支'
                                    ? 'is-tee'
                                    : 'is-direct'
                              }`}
                            >
                              {row.connectionType}
                            </span>
                          </td>
                          <td>
                            {row.fromDevice === OPEN_ENDED_TERMINAL_LABEL ? (
                              <span
                                className="dx-delivery-open-badge"
                                data-testid="wirelist-open-badge"
                              >
                                {OPEN_ENDED_TERMINAL_LABEL}
                              </span>
                            ) : (
                              row.fromDevice
                            )}
                          </td>
                          <td className="is-mono">{row.fromPort}</td>
                          <td>
                            {row.toDevice === OPEN_ENDED_TERMINAL_LABEL ? (
                              <span
                                className="dx-delivery-open-badge"
                                data-testid="wirelist-open-badge"
                              >
                                {OPEN_ENDED_TERMINAL_LABEL}
                              </span>
                            ) : (
                              row.toDevice
                            )}
                          </td>
                          <td className="is-mono">{row.toPort}</td>
                          <td>{row.cableType}</td>
                          <td className="is-remark">{row.remark || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="dx-delivery-footer" data-testid="delivery-modal-footer">
          <span className="dx-delivery-footer-meta">
            {activeTab === 'pdf'
              ? hasPdfDrawableContent
                ? `准备输出 ${printSheets.length} 页 ${paperSize} ${
                    orientation === 'landscape' ? '横向' : '纵向'
                  }矢量图框`
                : '当前范围无有效图形'
              : activeTab === 'bom'
                ? `共 ${bomResult.rows.length} 行 · 合计 ${bomResult.totalQuantity} 台/段元件`
                : `共 ${wirelistResult.rows.length} 行端子连接 · UTF-8 BOM 防乱码`}
          </span>

          <div className="dx-delivery-footer-actions">
            <button
              type="button"
              className="dx-delivery-btn"
              data-testid="delivery-cancel-btn"
              onClick={onClose}
            >
              关闭
            </button>

            {activeTab === 'pdf' && (
              <button
                type="button"
                className="dx-delivery-btn is-primary"
                data-testid="delivery-print-submit"
                disabled={!hasPdfDrawableContent || svgLoading || Boolean(svgError) || printing}
                onClick={() => {
                  void handlePrintPdf()
                }}
              >
                <PrinterOutlined aria-hidden />
                <span>{printing ? '正在唤起打印…' : '打印 / 另存为矢量 PDF'}</span>
              </button>
            )}

            {activeTab === 'bom' && (
              <button
                type="button"
                className="dx-delivery-btn is-primary"
                data-testid="delivery-bom-export-btn"
                disabled={!bomResult.hasEquipment}
                onClick={handleDownloadBomCsv}
              >
                <DownloadOutlined aria-hidden />
                <span>导出 BOM 清单 (.csv)</span>
              </button>
            )}

            {activeTab === 'wirelist' && (
              <button
                type="button"
                className="dx-delivery-btn is-primary"
                data-testid="delivery-wirelist-export-btn"
                disabled={!wirelistResult.hasWires}
                onClick={handleDownloadWirelistCsv}
              >
                <DownloadOutlined aria-hidden />
                <span>导出端子接线表 (.csv)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
