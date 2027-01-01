import { Bounds } from '../math/Bounds'
import type { Vector2 } from '../math/Vector2'

export type FitPadding =
  | number
  | {
      top: number
      right: number
      bottom: number
      left: number
    }

export interface WorldBoundsBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface ClampWorldBoundsConfig {
  bounds: WorldBoundsBox | null | undefined | (() => WorldBoundsBox | null | undefined)
  enabled?: boolean | (() => boolean)
  keepRatio?: number | (() => number)
  rightInset?: number | (() => number)
  minUsableWidth?: number
}

export type ClampWorldBoundsInput = WorldBoundsBox | ClampWorldBoundsConfig

export interface FlyToTarget {
  zoom: number
  x?: number
  y?: number
  worldX?: number
  worldY?: number
  padding?: FitPadding
}

export interface FlyToOptions {
  durationMs?: number
  animate?: boolean
  respectReducedMotion?: boolean
  onUpdate?: () => void
  onComplete?: () => void
}

export interface FitBoundsOptions extends FlyToOptions {
  padding?: FitPadding
  maxZoom?: number
  minBoxSize?: number
}

export type BoundsLikeItem = {
  bounds: { min: Vector2; max: Vector2 }
}

const _scratchBounds = new Bounds()

function isEditableElement(el: unknown): boolean {
  if (!el || typeof el !== 'object') return false
  const node = el as {
    tagName?: unknown
    isContentEditable?: unknown
    getAttribute?: (name: string) => string | null
    closest?: (selector: string) => unknown
  }
  if (node.isContentEditable === true) return true
  if (typeof node.tagName === 'string') {
    const tag = node.tagName.toUpperCase()
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  }
  if (typeof node.getAttribute === 'function') {
    const ce = node.getAttribute('contenteditable')
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true
  }
  if (typeof node.closest === 'function') {
    if (
      node.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]'
      )
    ) {
      return true
    }
  }
  return false
}

/**
 * Meta2d.js 19e15399 规则：检测当前焦点元素或事件目标是否处于可编辑输入控件内，
 * 防止用户在编辑输入框数值/文本时误触画布滚轮缩放或键盘视口平移。
 */
export function isEditableFocusActive(
  eventTarget?: EventTarget | null,
  activeElement: unknown = typeof document !== 'undefined' ? document.activeElement : null
): boolean {
  return isEditableElement(activeElement) || isEditableElement(eventTarget)
}

export function isReducedMotionPreferred(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)
}

/** 统一折算像素(0) / 行(1) / 页(2) 三种 WheelEvent deltaMode */
export function normalizeWheelDelta(event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>): {
  dx: number
  dy: number
} {
  const unit = event.deltaMode === 1 ? 18 : event.deltaMode === 2 ? 120 : 1
  return {
    dx: (Number(event.deltaX) || 0) * unit,
    dy: (Number(event.deltaY) || 0) * unit
  }
}

/** 归一化四边非对称内边距并在极窄视口下执行按比例保底夹紧，防止可用宽高 <= 0 */
export function normalizeFitPadding(
  padding: FitPadding | undefined,
  viewportWidth: number,
  viewportHeight: number
): { top: number; right: number; bottom: number; left: number; usableW: number; usableH: number } {
  const isObjectPadding = typeof padding === 'object' && padding !== null
  let top = 0
  let right = 0
  let bottom = 0
  let left = 0
  if (typeof padding === 'number') {
    const sym = Number.isFinite(padding) ? Math.max(0, padding) : 0
    top = right = bottom = left = sym
  } else if (isObjectPadding) {
    top = Number.isFinite(padding.top) ? Math.max(0, padding.top) : 0
    right = Number.isFinite(padding.right) ? Math.max(0, padding.right) : 0
    bottom = Number.isFinite(padding.bottom) ? Math.max(0, padding.bottom) : 0
    left = Number.isFinite(padding.left) ? Math.max(0, padding.left) : 0
  }

  const minW = isObjectPadding ? Math.min(80, Math.max(1, viewportWidth * 0.4)) : 1
  const minH = isObjectPadding ? Math.min(80, Math.max(1, viewportHeight * 0.4)) : 1
  const maxPadW = Math.max(0, viewportWidth - minW)
  const sumW = left + right
  if (sumW > maxPadW && sumW > 0) {
    const scaleW = maxPadW / sumW
    left *= scaleW
    right *= scaleW
  }
  const maxPadH = Math.max(0, viewportHeight - minH)
  const sumH = top + bottom
  if (sumH > maxPadH && sumH > 0) {
    const scaleH = maxPadH / sumH
    top *= scaleH
    bottom *= scaleH
  }

  return {
    top,
    right,
    bottom,
    left,
    usableW: Math.max(minW, viewportWidth - left - right),
    usableH: Math.max(minH, viewportHeight - top - bottom)
  }
}

function isDirectBoundsBox(input: ClampWorldBoundsInput): input is WorldBoundsBox {
  return 'minX' in input && 'maxX' in input && 'minY' in input && 'maxY' in input
}

/** 计算给定缩放与原始相机坐标在世界边界限位内的安全坐标 */
export function clampCameraToWorldBounds(
  zoom: number,
  rawX: number,
  rawY: number,
  viewportWidth: number,
  viewportHeight: number,
  config?: ClampWorldBoundsInput | null
): { x: number; y: number } {
  if (!config || viewportWidth <= 20 || viewportHeight <= 20 || !Number.isFinite(zoom) || zoom <= 0) {
    return { x: rawX, y: rawY }
  }
  if (!isDirectBoundsBox(config)) {
    const enabled = typeof config.enabled === 'function' ? config.enabled() : (config.enabled ?? true)
    if (!enabled) return { x: rawX, y: rawY }
  }
  const box = isDirectBoundsBox(config)
    ? config
    : typeof config.bounds === 'function'
      ? config.bounds()
      : config.bounds
  if (
    !box ||
    !Number.isFinite(box.minX) ||
    !Number.isFinite(box.minY) ||
    !Number.isFinite(box.maxX) ||
    !Number.isFinite(box.maxY) ||
    box.minX > box.maxX ||
    box.minY > box.maxY
  ) {
    return { x: rawX, y: rawY }
  }

  const ratioRaw = isDirectBoundsBox(config)
    ? 0.48
    : typeof config.keepRatio === 'function'
      ? config.keepRatio()
      : (config.keepRatio ?? 0.48)
  const keepRatio = Number.isFinite(ratioRaw) ? Math.max(0.05, Math.min(0.95, ratioRaw)) : 0.48
  const insetRaw = isDirectBoundsBox(config)
    ? 0
    : typeof config.rightInset === 'function'
      ? config.rightInset()
      : (config.rightInset ?? 0)
  const rightInset = Number.isFinite(insetRaw) ? Math.max(0, insetRaw) : 0
  const minUsable = isDirectBoundsBox(config) ? 20 : Math.max(20, config.minUsableWidth ?? 20)
  const usableW = Math.max(minUsable, viewportWidth - rightInset)

  const scaledW = (box.maxX - box.minX) * zoom
  const scaledH = (box.maxY - box.minY) * zoom
  const keepX = Math.min(scaledW * 0.86, usableW * keepRatio)
  const keepY = Math.min(scaledH * 0.86, viewportHeight * keepRatio)

  const minCamX = box.minX * zoom - (usableW - keepX)
  const maxCamX = box.maxX * zoom - keepX
  const minCamY = box.minY * zoom - (viewportHeight - keepY)
  const maxCamY = box.maxY * zoom - keepY

  const x = minCamX <= maxCamX ? Math.max(minCamX, Math.min(maxCamX, rawX)) : (minCamX + maxCamX) / 2
  const y = minCamY <= maxCamY ? Math.max(minCamY, Math.min(maxCamY, rawY)) : (minCamY + maxCamY) / 2
  return { x, y }
}

export function resolveGraphWorldBounds(graph: ReadonlyArray<BoundsLikeItem>): WorldBoundsBox | null {
  if (!graph.length) return null
  _scratchBounds.clear()
  for (let i = 0; i < graph.length; i++) {
    const item = graph[i]
    if (item?.bounds) _scratchBounds.include(item.bounds as Bounds)
  }
  const { x, y } = _scratchBounds
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return {
    minX: _scratchBounds.min.x,
    minY: _scratchBounds.min.y,
    maxX: _scratchBounds.max.x,
    maxY: _scratchBounds.max.y
  }
}

export function computeFitBoundsCamera(
  box: WorldBoundsBox,
  viewportWidth: number,
  viewportHeight: number,
  minZoom: number,
  maxZoom: number,
  fallbackZoom: number,
  padding: FitPadding = 0,
  fitLimit = maxZoom,
  minBoxSize = 0
): { zoom: number; x: number; y: number } | null {
  if (
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    !Number.isFinite(box.minX) ||
    !Number.isFinite(box.minY) ||
    !Number.isFinite(box.maxX) ||
    !Number.isFinite(box.maxY) ||
    box.minX > box.maxX ||
    box.minY > box.maxY
  ) {
    return null
  }
  const { top, left, usableW, usableH } = normalizeFitPadding(padding, viewportWidth, viewportHeight)
  const rawW = box.maxX - box.minX
  const rawH = box.maxY - box.minY
  const boxW = minBoxSize > 0 ? Math.max(minBoxSize, rawW) : rawW
  const boxH = minBoxSize > 0 ? Math.max(minBoxSize, rawH) : rawH
  const fitZoom = Math.min(
    boxW > 0 ? usableW / boxW : Infinity,
    boxH > 0 ? usableH / boxH : Infinity,
    fitLimit
  )
  const zoom = Math.max(minZoom, Math.min(maxZoom, Number.isFinite(fitZoom) ? fitZoom : fallbackZoom))
  if (!Number.isFinite(zoom) || zoom <= 0) return null
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  return {
    zoom,
    x: cx * zoom - (left + usableW / 2),
    y: cy * zoom - (top + usableH / 2)
  }
}
