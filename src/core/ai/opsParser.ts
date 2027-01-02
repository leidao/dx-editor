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

function extractCandidateJsonSnippets(text: string): string[] {
  const candidates: string[] = []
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
          if (sp >= 0 && sp < closeIdx) candidates.push(rest.slice(sp + 1, closeIdx).trim())
          continue
        }
        inFence = true
        buf = []
      }
    } else if (trimmed.startsWith(fenceMark) && trimmed.slice(fenceMark.length).trim() === '') {
      candidates.push(buf.join('\n').trim())
      inFence = false
      buf = []
    } else {
      buf.push(line)
    }
  }
  if (inFence && buf.length > 0) candidates.push(buf.join('\n').trim())
  candidates.push(text.trim())

  for (let start = 0; start < text.length; start++) {
    const open = text[start]
    if (open !== '[' && open !== '{') continue
    let depth = 0
    let inStr = false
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
        if (depth === 0) {
          candidates.push(text.slice(start, i + 1))
          start = i
          break
        }
      }
    }
  }
  return candidates
}

/** 安全提取并校验 AI 或 CLI 文本中的 EditOp 数组（容忍 Markdown 围栏与外层说明文字，零 eval） */
export function parseEditOpsFromText(rawText: unknown): ParseEditOpsResult {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { ok: false, ops: [], issues: [{ opIndex: 0, code: 'OP_PARSE_ERROR', message: '操作内容为空' }] }
  }
  const safeText = rawText.length > MAX_RAW_OPS_TEXT_BYTES ? rawText.slice(0, MAX_RAW_OPS_TEXT_BYTES) : rawText
  const snippets = extractCandidateJsonSnippets(safeText)
  let lastSyntaxOrShapeError: EditOpIssue | null = null

  for (const snippet of snippets) {
    if (!snippet || (snippet[0] !== '[' && snippet[0] !== '{')) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(snippet)
    } catch {
      continue
    }
    const unsafe = hasUnsafeObjectKeys(parsed)
    if (unsafe) {
      return {
        ok: false,
        ops: [],
        issues: [{ opIndex: 0, code: 'OP_INVALID_PAYLOAD', message: `JSON 包含禁止的保留键 "${unsafe}"` }]
      }
    }
    const rawList = Array.isArray(parsed)
      ? parsed
      : isPlainObject(parsed) && Array.isArray(parsed.ops)
        ? parsed.ops
        : isPlainObject(parsed) && Array.isArray(parsed.operations)
          ? parsed.operations
          : null
    if (!rawList) continue

    if (rawList.length === 0) {
      return { ok: false, ops: [], issues: [{ opIndex: 0, code: 'OP_EMPTY_BATCH', message: '操作数组不能为空' }] }
    }
    if (rawList.length > MAX_EDIT_OPS_BATCH) {
      return {
        ok: false,
        ops: [],
        issues: [{
          opIndex: MAX_EDIT_OPS_BATCH + 1,
          code: 'OP_BATCH_LIMIT_EXCEEDED',
          message: `单批操作数（${rawList.length} 条）超过上限 ${MAX_EDIT_OPS_BATCH} 条，已整批拒绝`
        }]
      }
    }

    const ops: EditOp[] = []
    let failedIssue: EditOpIssue | null = null
    for (let i = 0; i < rawList.length; i++) {
      const checked = validateSingleEditOp(rawList[i], i + 1)
      if (!checked.ok) {
        failedIssue = checked.issue
        break
      }
      ops.push(checked.value)
    }
    if (!failedIssue) {
      return { ok: true, ops, issues: [] }
    }
    lastSyntaxOrShapeError = failedIssue
  }

  return {
    ok: false,
    ops: [],
    issues: [
      lastSyntaxOrShapeError ?? {
        opIndex: 0,
        code: 'OP_PARSE_ERROR',
        message: '未能从输入文本中提取合法的 JSON EditOp 数组'
      }
    ]
  }
}
