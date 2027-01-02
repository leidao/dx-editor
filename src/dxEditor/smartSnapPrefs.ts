/**
 * 编辑态智能对齐参考线（SmartSnap）轻量本地偏好：
 * - 默认开启（true），仅持久化到浏览器本地存储，绝不污染工程 JSON。
 */
const SMART_SNAP_STORAGE_KEY = 'dx-smart-snap-enabled'

function readInitialSmartSnap(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true
    const raw = localStorage.getItem(SMART_SNAP_STORAGE_KEY)
    if (raw === '0' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
  } catch {
    // 兼容禁用 Web Storage 环境
  }
  return true
}

let smartSnapEnabled = readInitialSmartSnap()
const listeners = new Set<() => void>()

export function getSmartSnapEnabled(): boolean {
  return smartSnapEnabled
}

export function setSmartSnapEnabled(enabled: boolean): void {
  const next = Boolean(enabled)
  if (smartSnapEnabled === next) return
  smartSnapEnabled = next
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SMART_SNAP_STORAGE_KEY, next ? '1' : '0')
    }
  } catch {
    // 兼容禁用 Web Storage 环境
  }
  for (const fn of listeners) fn()
}

export function subscribeSmartSnapEnabled(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
