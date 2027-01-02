import {
  Box,
  Ellipse,
  Group,
  Img,
  Line,
  Rect,
  Text,
  VectorPath,
  type BasicStyleType,
  type Object2D,
  type StandStyleType
} from '@dx/canvas'
import { checkImage } from '@/monitor/document'
import { hasInk } from '@/monitor/ink'
import { BUILTIN_SYMBOL_IDS_SET } from './schema'

export type SelectionRejectCode =
  | 'EMPTY_SELECTION'
  | 'NESTED_CUSTOM_SYMBOL'
  | 'BITMAP_NOT_ALLOWED'
  | 'UNSAFE_IMAGE'
  | 'NO_DRAWABLE_SHAPES'

export type SelectionInspectResult =
  | {
      ok: true
      drawableNodes: Object2D[]
      drawableCount: number
      strippedWires: number
      strippedJunctions: number
      strippedBindings: number
    }
  | {
      ok: false
      code: SelectionRejectCode
      message: string
      strippedWires: number
      strippedJunctions: number
      strippedBindings: number
    }

export const SVG_DATA_URI_HEADER_RE = /^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,/i

export function isHiddenByOpacity(style?: BasicStyleType): boolean {
  const alpha = style?.globalAlpha
  return typeof alpha === 'number' && Number.isFinite(alpha) && alpha >= 0 && alpha < 1e-6
}

export function isJunctionNode(node: Object2D): boolean {
  return node instanceof Img && node.userData?.junction === true
}

export function isWireNode(node: Object2D): boolean {
  if (!(node instanceof Line)) return false
  const data = node.userData
  if (data?.role === 'drawing') return false
  if (data?.role === 'wire') return true
  if (data?.connections && typeof data.connections === 'object') return true
  if (node.name === '导线' && !data?.pathKind) return true
  return false
}

export function countNodeBindings(node: Object2D): number {
  const data = node.userData
  if (!data || typeof data !== 'object') return 0
  let count = 0
  if (typeof data.entityId === 'string' && data.entityId.trim()) count += 1
  if (Array.isArray(data.bindings) && data.bindings.length > 0) count += data.bindings.length
  return count
}

export function readImgSrc(node: Img): string {
  if (typeof node.style?.src === 'string' && node.style.src) return node.style.src
  return typeof node.src === 'string' ? node.src : ''
}

function hasRenderablePrimitive(node: Object2D): boolean {
  if (!node.visible || isHiddenByOpacity(node.style)) return false
  const style: StandStyleType = { ...node._style, ...node.style }
  const hasFill =
    (typeof style.fillStyle === 'string' && hasInk(style.fillStyle)) ||
    Boolean(style.fillGradient) ||
    Boolean(style.fillPattern)
  const hasStroke = typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)
  const hasGlow = Boolean(style.glow && style.glow.blur > 0 && hasInk(style.glow.color))

  if (node instanceof VectorPath) {
    const hasLabel = Boolean(node.pathLabel?.text?.trim())
    return (hasFill || hasStroke || hasGlow || hasLabel) && node.commands.length > 0
  }
  if (node instanceof Line) {
    const hasLabel = Boolean(node.pathLabel?.text?.trim())
    if (!hasFill && !hasStroke && !hasGlow && !hasLabel) return false
    let count = 0
    node.forEachPathPoint(() => { count++ })
    return count >= 2
  }
  if (node instanceof Rect) {
    const hasTable = Boolean(node.userData?.table && node.width && node.height)
    return (hasFill || hasStroke || hasGlow || hasTable) && (Math.abs(node.width) > 0 || Math.abs(node.height) > 0)
  }
  if (node instanceof Ellipse) {
    return (hasFill || hasStroke || hasGlow) && Math.abs(node.width) > 0 && Math.abs(node.height) > 0
  }
  if (node instanceof Text) {
    return (hasFill || hasStroke || hasGlow) && node.getText().length > 0
  }
  if (node instanceof Img) {
    return Boolean(readImgSrc(node)) && Math.abs(node.size.x) > 0 && Math.abs(node.size.y) > 0
  }
  return false
}

/**
 * 选区准入检查与清洗（只读不修改原画布节点）：
 * - 空选区、含已有自定义图元（symbolId）、含非 SVG 位图或非法 SVG Img -> 明确拒绝；
 * - 含导线或连接点 -> 自动剥离并统计 strippedWires / strippedJunctions，若剥离后剩 0 个可绘制图元则拒绝；
 * - 含 entityId / bindings -> 统计 strippedBindings，烘焙阶段彻底剥离。
 */
export function inspectSelectionForSymbol(nodes: readonly Object2D[]): SelectionInspectResult {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_SELECTION',
      message: '请先在画布中选择要制作自定义图元的图形',
      strippedWires: 0,
      strippedJunctions: 0,
      strippedBindings: 0
    }
  }

  let strippedWires = 0
  let strippedJunctions = 0
  let strippedBindings = 0
  let drawableCount = 0
  let reject: { code: SelectionRejectCode; message: string } | null = null

  const inspectSubtree = (node: Object2D): boolean => {
    if (reject) return false
    if (
      typeof node.userData?.symbolId === 'string' &&
      node.userData.symbolId &&
      !BUILTIN_SYMBOL_IDS_SET.has(node.userData.symbolId)
    ) {
      reject = {
        code: 'NESTED_CUSTOM_SYMBOL',
        message: '暂不支持将已有自定义图元嵌套制作成新图元，请取消勾选已有自定义图元'
      }
      return false
    }
    if (isJunctionNode(node)) {
      strippedJunctions += 1
      return false
    }
    if (isWireNode(node)) {
      strippedWires += 1
      return false
    }
    if (node instanceof Img) {
      const src = readImgSrc(node)
      if (!SVG_DATA_URI_HEADER_RE.test(src)) {
        reject = {
          code: 'BITMAP_NOT_ALLOWED',
          message: '自定义图元仅支持纯矢量图形，请取消勾选位图图片后重试'
        }
        return false
      }
      try {
        checkImage(src)
      } catch {
        reject = {
          code: 'UNSAFE_IMAGE',
          message: '选区中包含未通过安全校验的内嵌 SVG 图片，无法烘焙'
        }
        return false
      }
    }

    if (!node.visible || isHiddenByOpacity(node.style)) {
      return false
    }

    if (node instanceof Group) {
      let groupHasDrawable = false
      if (node instanceof Box) {
        const style: StandStyleType = { ...node._style, ...node.style }
        const hasBoxInk =
          (typeof style.fillStyle === 'string' && hasInk(style.fillStyle)) ||
          Boolean(style.fillGradient) ||
          Boolean(style.fillPattern) ||
          (typeof style.strokeStyle === 'string' && hasInk(style.strokeStyle)) ||
          Boolean(style.glow && style.glow.blur > 0 && hasInk(style.glow.color))
        if (
          hasBoxInk &&
          Number.isFinite(node.localBounds.width) &&
          Number.isFinite(node.localBounds.height) &&
          (node.localBounds.width > 0 || node.localBounds.height > 0)
        ) {
          groupHasDrawable = true
          drawableCount += 1
        }
      }
      for (const child of node.children) {
        if (inspectSubtree(child)) {
          groupHasDrawable = true
        }
        if (reject) return false
      }
      if (groupHasDrawable) {
        strippedBindings += countNodeBindings(node)
      }
      return groupHasDrawable
    }

    if (hasRenderablePrimitive(node)) {
      drawableCount += 1
      strippedBindings += countNodeBindings(node)
      return true
    }
    return false
  }

  const drawableNodes: Object2D[] = []
  for (const node of nodes) {
    if (inspectSubtree(node)) {
      drawableNodes.push(node)
    }
    if (reject) {
      const foundReject: { code: SelectionRejectCode; message: string } = reject
      return {
        ok: false,
        code: foundReject.code,
        message: foundReject.message,
        strippedWires,
        strippedJunctions,
        strippedBindings
      }
    }
  }

  if (drawableCount === 0 || drawableNodes.length === 0) {
    return {
      ok: false,
      code: 'NO_DRAWABLE_SHAPES',
      message: '剥离导线与连接点后没有可烘焙的可见矢量图形',
      strippedWires,
      strippedJunctions,
      strippedBindings
    }
  }

  return {
    ok: true,
    drawableNodes,
    drawableCount,
    strippedWires,
    strippedJunctions,
    strippedBindings
  }
}
