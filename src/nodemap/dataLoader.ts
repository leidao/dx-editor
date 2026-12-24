import { parseGridDataset } from './parser'
import type { GridDataset } from './types'

const MAX_IMPORT_BYTES = 16 * 1024 * 1024

/**
 * 异步分包加载内置的全量脱敏合成区域电网数据集（独立 chunk，零挤占编辑器与查看器首屏体积）。
 */
export async function loadInitialGridDataset(signal?: AbortSignal): Promise<GridDataset> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const { default: rawPayload } = await import('./syntheticGrid.json')
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  return parseGridDataset(rawPayload)
}

export async function loadGridDatasetFromFile(file: File): Promise<GridDataset> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error(`文件体积超出 16 MiB 上限（当前 ${(file.size / (1024 * 1024)).toFixed(1)} MiB）`)
  }
  const text = await file.text()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('JSON 解析失败，请确认文件是合法的拓扑 JSON')
  }
  if (Array.isArray(raw)) {
    return parseGridDataset({ name: file.name.replace(/\.json$/i, ''), synthetic: true, mapping: raw })
  }
  return parseGridDataset(raw)
}
