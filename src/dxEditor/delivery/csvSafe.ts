export const UTF8_BOM = '\uFEFF'

const SAFE_NEGATIVE_NUMBER_RE = /^-\d+(?:\.\d+)?$/
const FORMULA_TRIGGER_CHARS = new Set(['=', '+', '@', '\t', '\r'])

function isDangerousFirstChar(candidate: string, fullRaw: string): boolean {
  if (!candidate) return false
  const first = candidate[0]
  if (FORMULA_TRIGGER_CHARS.has(first)) return true
  if (first === '-') {
    return !SAFE_NEGATIVE_NUMBER_RE.test(fullRaw)
  }
  return false
}

/**
 * 防电子表格公式注入（CSV Injection）：
 * 同时检查原字符串首字符以及剥离前导空白（空格 / \t / \r / \n 及 Unicode 空白）后的首字符；
 * 命中 =、+、@、\t、\r，或命中非纯负数的 -（不满足 /^-\d+(?:\.\d+)?$/）时，统一在原字符串最前端前置单引号 '。
 */
export function sanitizeCsvFormula(value: string): string {
  if (!value) return ''
  const trimmedLeading = value.replace(/^[\s\uFEFF\xA0]+/, '')
  if (isDangerousFirstChar(value, value) || isDangerousFirstChar(trimmedLeading, value)) {
    return `'${value}`
  }
  return value
}

/**
 * 单单元格防公式注入 + RFC 4180 标准转义（含 , " \r \n 时用双引号包裹并把内部 " 翻倍为 ""）。
 */
export function escapeCsvCell(raw: string | number | boolean | null | undefined): string {
  if (raw === null || raw === undefined) return ''
  const safeText = sanitizeCsvFormula(String(raw))
  if (/[",\r\n]/.test(safeText)) {
    return `"${safeText.replace(/"/g, '""')}"`
  }
  return safeText
}

/**
 * 组装带 UTF-8 BOM ('\uFEFF') 的标准 RFC 4180 CSV 文本（CRLF 换行，兼容中文 Windows Excel 直接双击打开无乱码）。
 */
export function encodeCsvWithBom(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>
): string {
  const lines: string[] = [headers.map(h => escapeCsvCell(h)).join(',')]
  for (const row of rows) {
    lines.push(row.map(cell => escapeCsvCell(cell)).join(','))
  }
  return UTF8_BOM + lines.join('\r\n') + '\r\n'
}

/**
 * 生成不超过文件系统 255 字节组件上限的安全交付文件名。
 */
export function buildSafeDeliveryFilename(projectName: string, suffix: string): string {
  const safeSuffix = suffix.startsWith('-') || suffix.startsWith('.') ? suffix : `-${suffix}`
  const cleanedBase =
    projectName
      .trim()
      .replace(/\.(?:json|csv|pdf|svg)$/i, '')
      .replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]/gu, '_')
      .trim() || '未命名工程'

  const encoder = new TextEncoder()
  const suffixBytes = encoder.encode(safeSuffix).length
  const maxBaseBytes = Math.max(32, 250 - suffixBytes)
  const budget = new Uint8Array(maxBaseBytes)
  if (encoder.encodeInto(cleanedBase, budget).read === cleanedBase.length) {
    return cleanedBase + safeSuffix
  }
  const tail = '…' + Array.from(cleanedBase.slice(-24)).slice(-12).join('')
  const tailBytes = encoder.encode(tail).length
  const { read } = encoder.encodeInto(cleanedBase, budget.subarray(0, Math.max(8, maxBaseBytes - tailBytes)))
  return cleanedBase.slice(0, read) + tail + safeSuffix
}
