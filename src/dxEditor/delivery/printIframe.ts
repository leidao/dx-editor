import type { PaperOrientation, PaperSize } from './deliveryPrefs'
import { getPaperDimensionsMm, type PrintSheetPage } from './printSheetSvg'

export type PrintIframeOptions = {
  paperSize: PaperSize
  orientation: PaperOrientation
  documentTitle?: string
  cleanupTimeoutMs?: number
}

const PRINT_IFRAME_INLINE_STYLE =
  'position: fixed; right: 0; bottom: 0; width: 0; height: 0; border: 0; opacity: 0; pointer-events: none;'

const DEFAULT_CLEANUP_TIMEOUT_MS = 30_000
const IMAGE_DECODE_DEADLINE_MS = 4_000

let activePrintCleanup: (() => void) | null = null

/**
 * 立即清理当前挂起的离屏打印 iframe 与超时定时器（新打印启动前自动调用）。
 */
export function cleanupActivePrintIframe(): void {
  if (activePrintCleanup) {
    const fn = activePrintCleanup
    activePrintCleanup = null
    fn()
  }
}

function waitAnimationFrame(win: Window): Promise<void> {
  return new Promise(resolve => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    const timer = window.setTimeout(done, 48)
    if (typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => {
        window.clearTimeout(timer)
        done()
      })
    }
  })
}

async function decodeEmbeddedSvgImages(doc: Document, win: Window): Promise<void> {
  const imageElements = Array.from(doc.querySelectorAll('image'))
  const uniqueHrefs = new Set<string>()
  for (const el of imageElements) {
    const href =
      el.getAttribute('href') ||
      el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
      ''
    if (href) uniqueHrefs.add(href)
  }
  if (uniqueHrefs.size === 0) return

  const ImageCtor = (win as unknown as { Image?: typeof Image }).Image ?? Image
  const tasks = [...uniqueHrefs].map(
    href =>
      new Promise<void>(resolve => {
        const img = new ImageCtor()
        let finished = false
        const finish = () => {
          if (finished) return
          finished = true
          img.onload = null
          img.onerror = null
          resolve()
        }
        img.onload = finish
        img.onerror = finish
        img.src = href
        if (typeof img.decode === 'function') {
          img.decode().then(finish, finish)
        } else if (img.complete) {
          finish()
        }
      })
  )

  let timer: number | undefined
  const deadline = new Promise<void>(resolve => {
    timer = window.setTimeout(resolve, IMAGE_DECODE_DEADLINE_MS)
  })
  try {
    await Promise.race([Promise.all(tasks).then(() => undefined), deadline])
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }
}

function buildPrintStylesheet(
  paperSize: PaperSize,
  orientation: PaperOrientation,
  widthMm: number,
  heightMm: number
): string {
  return [
    `@page { size: ${paperSize} ${orientation}; margin: 0; }`,
    `html, body {`,
    `  margin: 0;`,
    `  padding: 0;`,
    `  background: #FFFFFF;`,
    `  -webkit-print-color-adjust: exact;`,
    `  print-color-adjust: exact;`,
    `}`,
    `.dx-print-sheet {`,
    `  width: ${widthMm}mm;`,
    `  height: ${heightMm}mm;`,
    `  margin: 0;`,
    `  padding: 0;`,
    `  overflow: hidden;`,
    `  background: #FFFFFF;`,
    `  box-sizing: border-box;`,
    `  page-break-after: always;`,
    `  break-after: page;`,
    `}`,
    `.dx-print-sheet:last-child {`,
    `  page-break-after: auto;`,
    `  break-after: auto;`,
    `}`,
    `.dx-print-sheet > svg {`,
    `  display: block;`,
    `  width: 100%;`,
    `  height: 100%;`,
    `}`
  ].join('\n')
}

/**
 * 在零闪烁离屏 iframe 中渲染标准 A3/A4 多页矢量图框并唤起浏览器原生矢量打印（另存为 PDF）：
 * - 严禁 display: none 或 visibility: hidden；
 * - 全程通过 DOMParser('image/svg+xml') + importNode 构建节点，零 innerHTML / document.write；
 * - 等待全部内嵌 <image> 解码完成 + 2 帧 rAF 后调用 contentWindow.print()；
 * - 监听 afterprint 与 30s 超时双保险自动销毁 iframe。
 */
export async function printDrawingSheetsInIframe(
  sheets: readonly PrintSheetPage[],
  options: PrintIframeOptions
): Promise<void> {
  if (!sheets.length) {
    throw new Error('没有可打印的图纸页面')
  }
  if (typeof document === 'undefined' || !document.body) {
    throw new Error('当前环境不支持浏览器打印')
  }

  // 启动新打印前先彻底销毁旧离屏 iframe
  cleanupActivePrintIframe()

  const {
    paperSize,
    orientation,
    documentTitle = '工程图纸交付包',
    cleanupTimeoutMs = DEFAULT_CLEANUP_TIMEOUT_MS
  } = options
  const { widthMm, heightMm } = getPaperDimensionsMm(paperSize, orientation)

  const iframe = document.createElement('iframe')
  iframe.className = 'dx-delivery-print-iframe'
  iframe.setAttribute('data-testid', 'dx-delivery-print-iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = -1
  iframe.style.cssText = PRINT_IFRAME_INLINE_STYLE

  let disposed = false
  let fallbackTimer: number | undefined

  const cleanup = () => {
    if (disposed) return
    disposed = true
    if (fallbackTimer !== undefined) {
      window.clearTimeout(fallbackTimer)
      fallbackTimer = undefined
    }
    try {
      iframe.contentWindow?.removeEventListener('afterprint', cleanup)
    } catch {
      // 忽略已卸载窗口事件解绑异常
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe)
    }
    if (activePrintCleanup === cleanup) {
      activePrintCleanup = null
    }
  }

  activePrintCleanup = cleanup
  document.body.appendChild(iframe)

  try {
    const doc = iframe.contentDocument
    const win = iframe.contentWindow
    if (!doc || !win) {
      throw new Error('无法初始化离屏打印窗口')
    }

    doc.title = documentTitle

    const styleEl = doc.createElement('style')
    styleEl.setAttribute('data-role', 'dx-print-page-style')
    styleEl.textContent = buildPrintStylesheet(paperSize, orientation, widthMm, heightMm)
    doc.head.replaceChildren(styleEl)

    const parser = new DOMParser()
    const sheetContainers: HTMLElement[] = []

    for (const sheet of sheets) {
      const parsed = parser.parseFromString(sheet.sheetSvg, 'image/svg+xml')
      const parseErr = parsed.querySelector('parsererror')
      const rootSvg = parsed.documentElement
      if (parseErr || !rootSvg || rootSvg.tagName.toLowerCase() !== 'svg') {
        throw new Error(`第 ${sheet.pageIndex + 1} 页矢量图框生成异常，请检查图形内容`)
      }
      if (parsed.querySelector('script, foreignObject')) {
        throw new Error('打印图框包含不允许的动态节点')
      }

      const wrapper = doc.createElement('div')
      wrapper.className = 'dx-print-sheet'
      wrapper.setAttribute('data-page-id', sheet.pageId)
      wrapper.setAttribute('data-page-index', String(sheet.pageIndex))
      wrapper.appendChild(doc.importNode(rootSvg, true))
      sheetContainers.push(wrapper)
    }

    doc.body.replaceChildren(...sheetContainers)

    // 等待全部内嵌 <image> 解码就绪 + 连续 2 帧 rAF 确保排版光栅树就绪
    await decodeEmbeddedSvgImages(doc, win)
    if (disposed || !iframe.isConnected) return
    await waitAnimationFrame(win)
    await waitAnimationFrame(win)
    if (disposed || !iframe.isConnected || !iframe.contentWindow) return

    win.addEventListener('afterprint', cleanup, { once: true })

    win.focus()
    win.print()

    if (!disposed) {
      fallbackTimer = window.setTimeout(cleanup, cleanupTimeoutMs)
    }
  } catch (error) {
    cleanup()
    throw error
  }
}
