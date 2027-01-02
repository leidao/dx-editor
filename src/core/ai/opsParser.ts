import {
  MAX_EDIT_OPS_BATCH,
  MAX_RAW_OPS_TEXT_BYTES,
  validateSingleEditOp,
  type EditOp,
  type EditOpIssue,
  type ParseEditOpsResult
} from '#core/ai/ops'
import { isPlainObject } from '#core/types'

const FORBIDDEN_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype'])

export function hasUnsafeObjectKeys(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = hasUnsafeObjectKeys(value[i])
      if (hit) return hit
    }
    return null
  }
  for (const k of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(k)) return k
    const nested = hasUnsafeObjectKeys((value as Record<string, unknown>)[k])
    if (nested) return nested
  }
  return null
}

function failParse(code: EditOpIssue['code'], message: string, opIndex = 0): ParseEditOpsResult {
  return { ok: false, ops: [], issues: [{ opIndex, code, message }] }
}

function extractMarkdownFencedBlocks(text: string): string[] {
  const blocks: string[] = []
  const lines = text.split(/\r?\n/)
  let inFence = false
  let fenceMark = '```'
  let buf: string[] = []

  for (const line of lines) {
    const trimmed = line.trimStart()
    if (!inFence) {
      if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
        const ch = trimmed[0]
        let len = 0
        while (len < trimmed.length && trimmed[len] === ch) len++
        fenceMark = ch.repeat(len)
        const rest = trimmed.slice(len).trim()
        if (ch === '`' && rest.includes('```')) {
          const closeIdx = rest.lastIndexOf('```')
          const sp = rest.search(/\s/)
          blocks.push(sp >= 0 && sp < closeIdx ? rest.slice(sp + 1, closeIdx).trim() : rest.slice(0, closeIdx).trim())
          continue
        }
        inFence = true
        buf = []
      }
    } else if (trimmed.startsWith(fenceMark) && trimmed.slice(fenceMark.length).trim() === '') {
      blocks.push(buf.join('\n').trim())
      inFence = false
      buf = []
    } else {
      buf.push(line)
    }
  }
  if (inFence && buf.length > 0) blocks.push(buf.join('\n').trim())
  return blocks
}

/** 从无围栏自然语言说明中提取顶层 JSON 块；若外层括号未闭合则直接标记语法损坏，绝不向内抠取子数组 */
function extractTopLevelProseJsonBlocks(
  text: string
): { ok: true; snippets: string[] } | { ok: false; message: string } {
  const snippets: string[] = []
  for (let start = 0; start < text.length; start++) {
    const open = text[start]
    if (open !== '[' && open !== '{') continue
    let depth = 0
    let inStr = false
    let closedAt = -1
    for (let i = start; i < text.length; i++) {
      const ch = text[i]
      if (inStr) {
        if (ch === '\\') i++
        else if (ch === '"') inStr = false
        continue
      }
      if (ch === '"') inStr = true
      else if (ch === '[' || ch === '{') depth++
      else if (ch === ']' || ch === '}') {
        depth--
        if (depth < 0) return { ok: false, message: 'JSON 括号闭合顺序损坏' }
        if (depth === 0) {
          closedAt = i
          break
        }
      }
    }
    if (closedAt < 0) {
      return { ok: false, message: 'JSON 外层结构未闭合，拒绝解析残缺数据' }
    }
    snippets.push(text.slice(start, closedAt + 1))
    start = closedAt
  }
  return { ok: true, snippets }
}

function validateParsedJsonCandidate(parsed: unknown): ParseEditOpsResult | null {
  const unsafe = hasUnsafeObjectKeys(parsed)
  if (unsafe) {
    return failParse('OP_INVALID_PAYLOAD', `JSON 包含禁止的保留键 "${unsafe}"`)
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : isPlainObject(parsed) && Array.isArray(parsed.ops)
      ? parsed.ops
      : isPlainObject(parsed) && Array.isArray(parsed.operations)
        ? parsed.operations
        : null
  if (!rawList) return null

  if (rawList.length === 0) {
    return failParse('OP_EMPTY_BATCH', '操作数组不能为空')
  }
  if (rawList.length > MAX_EDIT_OPS_BATCH) {
    return failParse(
      'OP_BATCH_LIMIT_EXCEEDED',
      `单批操作数（${rawList.length} 条）超过上限 ${MAX_EDIT_OPS_BATCH} 条，已整批拒绝`,
      MAX_EDIT_OPS_BATCH + 1
    )
  }

  const ops: EditOp[] = []
  for (let i = 0; i < rawList.length; i++) {
    const checked = validateSingleEditOp(rawList[i], i + 1)
    if (!checked.ok) return { ok: false, ops: [], issues: [checked.issue] }
    ops.push(checked.value)
  }
  return { ok: true, ops, issues: [] }
}

/** 安全提取并校验 AI 或 CLI 文本中的 EditOp 数组（严拒超长截断与破损外层 JSON 抠取，零 eval） */
export function parseEditOpsFromText(rawText: unknown): ParseEditOpsResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return failParse('OP_PARSE_ERROR', '操作内容为空')
  }
  if (
    rawText.length > MAX_RAW_OPS_TEXT_BYTES ||
    new TextEncoder().encode(rawText).byteLength > MAX_RAW_OPS_TEXT_BYTES
  ) {
    return failParse(
      'OP_INVALID_PAYLOAD',
      `操作文本超过最大长度限制（${MAX_RAW_OPS_TEXT_BYTES} 字节），已整批拒绝`
    )
  }

  const trimmed = rawText.trim()
  // 1. 整段文本以 { 或 [ 开头：严格按完整 JSON 解析，语法失败直接拒绝，绝不向内抠取子数组
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return failParse('OP_PARSE_ERROR', 'JSON 语法格式错误，无法解析操作数组')
    }
    return (
      validateParsedJsonCandidate(parsed) ??
      failParse('OP_PARSE_ERROR', 'JSON 顶层必须为操作数组或含 ops 数组的对象')
    )
  }

  // 2. 存在 Markdown 代码围栏：若围栏内含 { 或 [ 块，严格要求围栏内 JSON 合法，禁止跨破损围栏回退抠子串
  const fenced = extractMarkdownFencedBlocks(trimmed).filter(
    b => b.startsWith('{') || b.startsWith('[')
  )
  if (fenced.length > 0) {
    let lastNonMatch = false
    for (const block of fenced) {
      let parsed: unknown
      try {
        parsed = JSON.parse(block)
      } catch {
        return failParse('OP_PARSE_ERROR', '代码块内 JSON 语法格式错误，无法解析操作数组')
      }
      const res = validateParsedJsonCandidate(parsed)
      if (res) return res
      lastNonMatch = true
    }
    if (lastNonMatch) {
      return failParse('OP_PARSE_ERROR', '代码块内 JSON 未包含合法的 ops 操作数组')
    }
  }

  // 3. 纯说明文字包裹单个顶层 JSON 块：仅扫描最外层平衡括号，外层语法损坏时直接拒绝
  const proseScan = extractTopLevelProseJsonBlocks(trimmed)
  if (!proseScan.ok) {
    return failParse('OP_PARSE_ERROR', proseScan.message)
  }
  for (const snippet of proseScan.snippets) {
    let parsed: unknown
    try {
      parsed = JSON.parse(snippet)
    } catch {
      if (snippet.startsWith('{') || snippet.includes('"op"') || snippet.includes('"ops"')) {
        return failParse('OP_PARSE_ERROR', '嵌入的操作 JSON 语法损坏，已拒绝解析')
      }
      continue
    }
    const res = validateParsedJsonCandidate(parsed)
    if (res) return res
  }

  return failParse('OP_PARSE_ERROR', '未能从输入文本中提取合法的 JSON EditOp 数组')
}
