import { isInlineSpace, isValidDslNodeId, sanitizeDslLabel } from '#core/dsl/textSanitizer'
import type { DslEndpointRef, DslIssueCode, DslSwitchState, PortDir } from '#core/dsl/types'
import type { TopologyRoleKind } from '#core/types'

const PORT_DIR_HINTS: Readonly<Record<string, PortDir>> = Object.freeze({
  上: 'up',
  top: 'up',
  up: 'up',
  u: 'up',
  下: 'down',
  bottom: 'down',
  bot: 'down',
  down: 'down',
  d: 'down',
  左: 'left',
  left: 'left',
  l: 'left',
  右: 'right',
  right: 'right',
  r: 'right'
})

export function parseSwitchStateWord(raw: string): DslSwitchState | undefined {
  const lower = raw.trim().toLowerCase()
  if (lower === 'open' || lower === '分闸' || lower === '断开' || lower === '分位') {
    return 'open'
  }
  if (
    lower === 'closed' ||
    lower === 'close' ||
    lower === '合闸' ||
    lower === '闭合' ||
    lower === '合位'
  ) {
    return 'closed'
  }
  return undefined
}

export function parseRoleAttributeValue(raw: string): TopologyRoleKind | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const eqIdx =
    trimmed.indexOf('=') >= 0
      ? trimmed.indexOf('=')
      : trimmed.indexOf('：') >= 0
        ? trimmed.indexOf('：')
        : trimmed.indexOf(':')
  if (eqIdx <= 0) return null
  const key = trimmed.slice(0, eqIdx).trim().toLowerCase()
  if (key !== '角色' && key !== 'role') return null
  const val = trimmed.slice(eqIdx + 1).trim().toLowerCase()
  if (val === '电源' || val === 'source') return 'source'
  if (val === '开关' || val === 'switch') return 'switch'
  if (val === '隔离' || val === '接地' || val === 'isolate' || val === 'ground') return 'isolate'
  if (
    val === '负荷' ||
    val === '直通' ||
    val === '导通' ||
    val === 'passthrough' ||
    val === 'load'
  ) {
    return 'passthrough'
  }
  return null
}

export function parseDeviceBracketAttr(
  rawBracket: string
): { ok: true; switchState?: DslSwitchState; explicitRole?: TopologyRoleKind } | { ok: false } {
  const parts = rawBracket
    .split(/[,，;；]+/)
    .map(s => s.trim())
    .filter(Boolean)
  if (parts.length === 0) return { ok: false }
  let switchState: DslSwitchState | undefined
  let explicitRole: TopologyRoleKind | undefined
  for (const part of parts) {
    const st = parseSwitchStateWord(part)
    if (st) {
      switchState = st
      continue
    }
    const role = parseRoleAttributeValue(part)
    if (role) {
      explicitRole = role
      continue
    }
    return { ok: false }
  }
  return { ok: true, switchState, explicitRole }
}

export function isTieKeywordInLabel(text: string): boolean {
  return text.includes('分段') || text.includes('母联') || text.includes('联络')
}

export function parseVoltageKeyValue(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const eqIdx =
    trimmed.indexOf('=') >= 0
      ? trimmed.indexOf('=')
      : trimmed.indexOf('：') >= 0
        ? trimmed.indexOf('：')
        : trimmed.indexOf(':')
  if (eqIdx > 0) {
    const key = trimmed.slice(0, eqIdx).trim().toLowerCase()
    const val = trimmed.slice(eqIdx + 1).trim()
    if ((key === '电压' || key === 'voltage' || key === 'kv' || key === 'u') && val) {
      return sanitizeDslLabel(val, 24) || undefined
    }
  }
  return undefined
}

export function parseEndpointSpec(
  rawSegment: string
):
  | { ok: true; endpoint: DslEndpointRef }
  | { ok: false; code: DslIssueCode; message: string } {
  if (!rawSegment) {
    return {
      ok: false,
      code: 'SYNTAX_ERROR',
      message: '连线语句存在空端点，请检查 `->` 两侧节点 ID'
    }
  }

  let sepIndex = -1
  let sepChar: ':' | '.' | null = null
  for (let i = 0; i < rawSegment.length; i++) {
    const ch = rawSegment[i]
    if (isInlineSpace(rawSegment.charCodeAt(i))) {
      return {
        ok: false,
        code: 'SYNTAX_ERROR',
        message: `连线端点「${rawSegment}」格式无效，节点 ID 中不能包含空格`
      }
    }
    if (ch === ':' || ch === '.') {
      sepIndex = i
      sepChar = ch
      break
    }
  }

  if (sepIndex === -1) {
    if (!isValidDslNodeId(rawSegment)) {
      return {
        ok: false,
        code: 'INVALID_NODE_ID',
        message: `节点 ID「${rawSegment}」格式无效`
      }
    }
    return { ok: true, endpoint: { nodeId: rawSegment } }
  }

  const nodeId = rawSegment.slice(0, sepIndex).trim()
  const suffix = rawSegment.slice(sepIndex + 1).trim()
  if (!isValidDslNodeId(nodeId)) {
    return {
      ok: false,
      code: 'INVALID_NODE_ID',
      message: `节点 ID「${nodeId || rawSegment}」格式无效`
    }
  }
  if (!suffix) {
    return {
      ok: false,
      code: 'INVALID_PORT_SPEC',
      message: `端点「${rawSegment}」缺少端口号或方位（如 ${nodeId}:1 或 ${nodeId}.上）`
    }
  }

  const dirMatch = PORT_DIR_HINTS[suffix.toLowerCase()] ?? PORT_DIR_HINTS[suffix]
  if (dirMatch) {
    return { ok: true, endpoint: { nodeId, portDir: dirMatch } }
  }

  let allDigits = suffix.length > 0
  let signedInvalid = false
  if (suffix.startsWith('-') || suffix.startsWith('+')) {
    let restDigits = suffix.length > 1
    for (let k = 1; k < suffix.length; k++) {
      const c = suffix.charCodeAt(k)
      if (c < 0x30 || c > 0x39) {
        restDigits = false
        break
      }
    }
    if (restDigits) signedInvalid = true
    allDigits = false
  } else {
    for (let k = 0; k < suffix.length; k++) {
      const c = suffix.charCodeAt(k)
      if (c < 0x30 || c > 0x39) {
        allDigits = false
        break
      }
    }
  }

  if (signedInvalid) {
    return {
      ok: false,
      code: 'PORT_OUT_OF_RANGE',
      message: `端点「${rawSegment}」端口序号必须为从 1 开始的正整数`
    }
  }

  if (allDigits) {
    const portNumber = Number.parseInt(suffix, 10)
    if (!Number.isSafeInteger(portNumber) || portNumber < 1) {
      return {
        ok: false,
        code: 'PORT_OUT_OF_RANGE',
        message: `端点「${rawSegment}」端口序号超出范围（端口从 1 开始编号）`
      }
    }
    return { ok: true, endpoint: { nodeId, portNumber } }
  }

  return {
    ok: false,
    code: sepChar === ':' ? 'INVALID_PORT_SPEC' : 'INVALID_PORT_SPEC',
    message: `端点「${rawSegment}」端口标识「${suffix}」无效，请使用正整数端口号（如 :1）或方位（.上/.下/.左/.右）`
  }
}
