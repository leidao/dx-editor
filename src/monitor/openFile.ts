import { assertFileSize, normalizeDocument } from './document'
import {
  ImportDiagnosticError,
  isImportDiagnosticError,
  parseJsonWithDiagnostics,
  type ImportDiagnosticIssue
} from './importDiagnostics'
import { MAX_FILE_BYTES, type Drawing } from './model'
import { getAllDrawingPages } from './pages'
import { visitObjects } from './validation'

function decodeText(buffer: ArrayBuffer) {
  const [a, b] = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2))
  const encoding = a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(buffer)
  } catch {
    const message = '工程文件编码无效，请将 JSON 文件保存为 UTF-8 后重试'
    throw new ImportDiagnosticError(message, [{ code: 'INVALID_ENCODING', path: '$', message }], 'encoding')
  }
}

// Only call after the whole document (including alternative styles) has passed
// the embedded-resource checks. A valid header alone does not mean an image renders.
async function checkBitmaps(drawing: Drawing, signal?: AbortSignal) {
  const sources = new Map<string, string>()
  for (const page of getAllDrawingPages(drawing)) {
    visitObjects(page.children, item => {
      if (item.tag !== 'Img') return
      const name = (item.name?.trim() || item.uuid).slice(0, 60)
      const add = (src: string | undefined, state: string) => {
        if (src && !sources.has(src)) sources.set(src, `图形「${name}」的${state}图片`)
      }
      add(item.src, '默认')
      add(item.hoverStyle?.src, '悬停')
      add(item.selectStyle?.src, '选中')
    })
  }
  if (!sources.size) return

  const queue = sources.entries()
  const active = new Map<HTMLImageElement, string>()
  let stopped = false
  const decodeNext = async () => {
    while (!stopped) {
      const next = queue.next()
      if (next.done) return
      const [src, label] = next.value
      const image = new Image()
      active.set(image, label)
      try {
        image.src = src
        await image.decode()
        if (!image.naturalWidth || !image.naturalHeight) throw new Error()
      } catch {
        stopped = true
        const message = label + '无法解码，请修复图片后重试'
        throw new ImportDiagnosticError(message, [{ code: 'BITMAP_DECODE', path: 'children', message }], 'bitmap')
      } finally {
        active.delete(image)
        image.removeAttribute('src')
      }
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  const interrupt = new Promise<never>((_, reject) => {
    cancel = () => reject(new DOMException('已取消读取', 'AbortError'))
    signal?.addEventListener('abort', cancel, { once: true })
    timer = setTimeout(() => {
      const message = (active.values().next().value ?? '图片') + '检查超时，请重试'
      reject(new ImportDiagnosticError(message, [{ code: 'BITMAP_TIMEOUT', path: 'children', message }], 'bitmap'))
    }, 15_000)
  })
  try {
    const jobs = Array.from({ length: Math.min(sources.size, 4) }, decodeNext)
    await Promise.race([Promise.all(jobs), interrupt])
  } finally {
    stopped = true
    clearTimeout(timer)
    if (cancel) signal?.removeEventListener('abort', cancel)
    for (const image of active.keys()) image.removeAttribute('src')
  }
}

export async function readDrawingFile(file: File, signal?: AbortSignal): Promise<Drawing> {
  if (file.size > MAX_FILE_BYTES) {
    const message = '工程文件超过 16 MB，请选择较小的 JSON 文件'
    throw new ImportDiagnosticError(message, [{ code: 'FILE_TOO_LARGE', path: '$', message }], 'size')
  }
  const buffer = await file.arrayBuffer()
  if (signal?.aborted) throw new DOMException('已取消读取', 'AbortError')
  return checkDrawingInput(parseJsonWithDiagnostics(decodeText(buffer)), signal)
}

export async function checkDrawingInput(data: unknown, signal?: AbortSignal): Promise<Drawing> {
  const drawing = normalizeDocument(data)
  assertFileSize(JSON.stringify(drawing))
  await checkBitmaps(drawing, signal)
  return drawing
}

export type ImportProblemDetail = {
  summary: string
  issues: ImportDiagnosticIssue[]
  truncated: boolean
}

export function extractImportDiagnostics(error: unknown): ImportProblemDetail {
  if (isImportDiagnosticError(error)) {
    return {
      summary: error.message,
      issues: error.issues,
      truncated: error.truncated
    }
  }
  const summary = fileProblem(error)
  return { summary, issues: [], truncated: false }
}

export function fileProblem(error: unknown) {
  if (isImportDiagnosticError(error)) return error.message
  if (error instanceof SyntaxError) return '文件不是有效的 JSON，请检查格式'
  if (error instanceof Error && !(error instanceof DOMException)) return error.message
  return '读取失败，请检查文件是否仍可访问'
}
