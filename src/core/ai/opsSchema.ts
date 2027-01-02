import { isPlainObject } from '#core/types'

export const MAX_EDIT_OPS_BATCH = 50
export const MAX_RAW_OPS_TEXT_BYTES = 256 * 1024
export const MAX_EDIT_OP_GAP = 1_000_000
export const MAX_MOVE_LABEL_GAP = 120

export type EditOpSide = 'top' | 'bottom' | 'left' | 'right'

/** 9 种强类型局部改图操作辨别联合（含轻量标签避让操作 moveLabel） */
export type EditOp =
  | { op: 'addDevice'; symbol: string; id: string; name: string; near: string; side: 'top' | 'bottom' | 'left' | 'right'; gap?: number }
  | { op: 'connect'; from: string; to: string; wireId?: string; name?: string }
  | { op: 'disconnect'; wire: string }
  | { op: 'delete'; id: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'setState'; id: string; closed: boolean }
  | { op: 'move'; id: string; near: string; side: 'top' | 'bottom' | 'left' | 'right'; gap?: number }
  | { op: 'moveLabel'; id: string; side: 'top' | 'bottom' | 'left' | 'right'; gap?: number; near?: string }
  | { op: 'bindPoint'; id: string; point: string; effect?: string }

export type EditOpIssueCode =
  | 'OP_BATCH_LIMIT_EXCEEDED'
  | 'OP_EMPTY_BATCH'
  | 'OP_PARSE_ERROR'
  | 'OP_INVALID_PAYLOAD'
  | 'OP_TARGET_NOT_FOUND'
  | 'OP_INVALID_PORT'
  | 'OP_OVERLAP_CONFLICT'
  | 'OP_DUPLICATE_ID'
  | 'OP_UNKNOWN_SYMBOL'
  | 'OP_UNSAFE_SYMBOL_IMAGE'
  | 'OP_CONSISTENCY_ERROR'

export interface EditOpIssue {
  /** 1-based 操作序号（整批级错误如空数组为 0，超 50 条上限为 51） */
  readonly opIndex: number
  readonly code: EditOpIssueCode
  readonly message: string
  readonly targetId?: string
  readonly conflictWithId?: string
}

export interface ChangeSummaryLine {
  readonly kind: 'added' | 'modified' | 'removed'
  readonly id: string
  readonly tag: string
  readonly name: string
  readonly summary: string
}

export type ParseEditOpsResult =
  | { readonly ok: true; readonly ops: EditOp[]; readonly issues: readonly [] }
  | { readonly ok: false; readonly ops: readonly []; readonly issues: readonly EditOpIssue[] }

const VALID_SIDES = new Set<string>(['top', 'bottom', 'left', 'right'])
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

export function isSafeOpId(val: unknown): val is string {
  if (typeof val !== 'string') return false
  const t = val.trim()
  if (!t || t.length > 128 || FORBIDDEN_KEYS.has(t) || Object.hasOwn(Object.prototype, t)) return false
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    if (c < 0x20 || c === 0x7f) return false
  }
  return true
}

function nonEmptyText(val: unknown, maxLen = 128): string | null {
  if (typeof val !== 'string') return null
  let clean = ''
  for (let i = 0; i < val.length; i++) {
    const c = val.charCodeAt(i)
    if (c >= 0x20 && c !== 0x7f) clean += val[i]
  }
  const trimmed = clean.trim()
  return trimmed.length > 0 && trimmed.length <= maxLen ? trimmed : null
}

/** 校验单条原始对象是否符合 8 种 EditOp 强类型契约（opIndex 为 1-based） */
export function validateSingleEditOp(
  raw: unknown,
  opIndex: number
): { ok: true; value: EditOp } | { ok: false; issue: EditOpIssue } {
  const fail = (message: string): { ok: false; issue: EditOpIssue } => ({
    ok: false,
    issue: { opIndex, code: 'OP_INVALID_PAYLOAD', message: `第 ${opIndex} 条操作格式无效：${message}` }
  })
  if (!isPlainObject(raw)) return fail('操作项必须为 JSON 对象')
  const unsafe = hasUnsafeObjectKeys(raw)
  if (unsafe) return fail(`包含禁止的保留键 "${unsafe}"`)

  switch (raw.op) {
    case 'addDevice': {
      const symbol = nonEmptyText(raw.symbol, 96)
      const name = nonEmptyText(raw.name, 96)
      const near = nonEmptyText(raw.near, 128)
      if (!symbol) return fail('addDevice 缺少有效的 symbol')
      if (!isSafeOpId(raw.id)) return fail('addDevice 缺少合法的设备 id')
      if (!name) return fail('addDevice 缺少有效的设备名称 name')
      if (!near) return fail('addDevice 缺少有效的参考目标 near')
      if (typeof raw.side !== 'string' || !VALID_SIDES.has(raw.side)) {
        return fail('addDevice.side 必须为 top / bottom / left / right')
      }
      if (
        raw.gap !== undefined &&
        (typeof raw.gap !== 'number' || !Number.isFinite(raw.gap) || raw.gap < 0 || raw.gap > MAX_EDIT_OP_GAP)
      ) {
        return fail(`addDevice.gap 必须为 0 ~ ${MAX_EDIT_OP_GAP} 之间的有限数字`)
      }
      return {
        ok: true,
        value: {
          op: 'addDevice',
          symbol,
          id: raw.id.trim(),
          name,
          near,
          side: raw.side as EditOpSide,
          ...(raw.gap !== undefined ? { gap: raw.gap } : {})
        }
      }
    }
    case 'connect': {
      const from = nonEmptyText(raw.from, 160)
      const to = nonEmptyText(raw.to, 160)
      if (!from || !to) return fail('connect 必须提供非空 from 与 to')
      if (raw.wireId !== undefined && !isSafeOpId(raw.wireId)) return fail('connect.wireId 格式无效')
      const name = raw.name !== undefined ? nonEmptyText(raw.name, 96) : null
      if (raw.name !== undefined && !name) return fail('connect.name 不能为空文本')
      return {
        ok: true,
        value: {
          op: 'connect',
          from,
          to,
          ...(typeof raw.wireId === 'string' ? { wireId: raw.wireId.trim() } : {}),
          ...(name ? { name } : {})
        }
      }
    }
    case 'disconnect': {
      const wire = nonEmptyText(raw.wire, 128)
      if (!wire) return fail('disconnect 缺少有效的导线标识 wire')
      return { ok: true, value: { op: 'disconnect', wire } }
    }
    case 'delete': {
      const id = nonEmptyText(raw.id, 128)
      if (!id) return fail('delete 缺少有效的目标 id')
      return { ok: true, value: { op: 'delete', id } }
    }
    case 'rename': {
      const id = nonEmptyText(raw.id, 128)
      const name = nonEmptyText(raw.name, 96)
      if (!id || !name) return fail('rename 必须提供有效的目标 id 与新名称 name')
      return { ok: true, value: { op: 'rename', id, name } }
    }
    case 'setState': {
      const id = nonEmptyText(raw.id, 128)
      if (!id || typeof raw.closed !== 'boolean') {
        return fail('setState 必须提供有效的目标 id 与布尔值 closed')
      }
      return { ok: true, value: { op: 'setState', id, closed: raw.closed } }
    }
    case 'move': {
      const id = nonEmptyText(raw.id, 128)
      const near = nonEmptyText(raw.near, 128)
      if (!id || !near) return fail('move 必须提供有效的 id 与参考目标 near')
      if (typeof raw.side !== 'string' || !VALID_SIDES.has(raw.side)) {
        return fail('move.side 必须为 top / bottom / left / right')
      }
      if (
        raw.gap !== undefined &&
        (typeof raw.gap !== 'number' || !Number.isFinite(raw.gap) || raw.gap < 0 || raw.gap > MAX_EDIT_OP_GAP)
      ) {
        return fail(`move.gap 必须为 0 ~ ${MAX_EDIT_OP_GAP} 之间的有限数字`)
      }
      return {
        ok: true,
        value: {
          op: 'move',
          id,
          near,
          side: raw.side as EditOpSide,
          ...(raw.gap !== undefined ? { gap: raw.gap } : {})
        }
      }
    }
    case 'moveLabel': {
      const id = nonEmptyText(raw.id, 128)
      if (!id) return fail('moveLabel 缺少有效的文本目标 id')
      if (typeof raw.side !== 'string' || !VALID_SIDES.has(raw.side)) {
        return fail('moveLabel.side 必须为 top / bottom / left / right')
      }
      if (
        raw.gap !== undefined &&
        (typeof raw.gap !== 'number' || !Number.isFinite(raw.gap) || raw.gap < 0 || raw.gap > MAX_MOVE_LABEL_GAP)
      ) {
        return fail(`moveLabel.gap 必须为 0 ~ ${MAX_MOVE_LABEL_GAP} 之间的有限数字`)
      }
      const near = raw.near !== undefined ? nonEmptyText(raw.near, 128) : null
      if (raw.near !== undefined && !near) return fail('moveLabel.near 不能为空文本')
      return {
        ok: true,
        value: {
          op: 'moveLabel',
          id,
          side: raw.side as EditOpSide,
          ...(raw.gap !== undefined ? { gap: raw.gap } : {}),
          ...(near ? { near } : {})
        }
      }
    }
    case 'bindPoint': {
      const id = nonEmptyText(raw.id, 128)
      const point = nonEmptyText(raw.point, 128)
      if (!id || !point) return fail('bindPoint 必须提供有效的图元 id 与测点 point')
      const effect = raw.effect !== undefined ? nonEmptyText(raw.effect, 32) : null
      if (raw.effect !== undefined && !effect) return fail('bindPoint.effect 格式无效')
      return { ok: true, value: { op: 'bindPoint', id, point, ...(effect ? { effect } : {}) } }
    }
    default:
      return fail(`不支持的操作类型 "${String(raw.op ?? '')}"`)
  }
}
