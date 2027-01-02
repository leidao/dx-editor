import type { DocIndex } from '#core/doc/types'
import {
  applyAffineToPoint,
  getAnchorWorldMatrix,
  getContentMatrixFromAnchor,
  getImgSize,
  getNodeLocalMatrix,
  multiplyAffine,
  type Affine2D
} from '#core/geometry/transform2d'
import type { IObject } from '#core/types'

export interface LocalBox {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export interface WorldAabb extends LocalBox {
  readonly cx: number
  readonly cy: number
  readonly width: number
  readonly height: number
}

const ALIGN_RATIO: Readonly<Record<string, number>> = {
  start: 0,
  left: 0,
  center: -0.5,
  end: -1,
  right: -1
}

const BASELINE_RATIO: Readonly<Record<string, number>> = {
  top: 0,
  middle: -0.5,
  bottom: -1,
  hanging: -0.05,
  alphabetic: -0.78,
  ideographic: -1
}

function makeAabb(minX: number, minY: number, maxX: number, maxY: number): WorldAabb {
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    width: maxX - minX,
    height: maxY - minY
  }
}

export function aabbFromPoints(pts: readonly (readonly [number, number])[], pad = 0): WorldAabb | null {
  if (pts.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i]
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  if (!Number.isFinite(minX)) return null
  return makeAabb(minX - pad, minY - pad, maxX + pad, maxY + pad)
}

/** 纯数据估算单行或多行文本宽高（对齐 dxCanvas Text 度量口径，零 DOM 依赖） */
export function estimateTextSize(text: string, fontSize = 12, maxWidth?: number): [number, number] {
  const safeFont = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 12
  const lines = String(text ?? '').split('\n')
  let maxLineW = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let w = 0
    for (let j = 0; j < line.length; j++) {
      const code = line.charCodeAt(j)
      w += code > 0x7f ? safeFont * 1.02 : safeFont * 0.62
    }
    if (w > maxLineW) maxLineW = w
  }
  const finalW =
    typeof maxWidth === 'number' && Number.isFinite(maxWidth) && maxWidth >= 0
      ? Math.min(maxLineW, maxWidth)
      : maxLineW
  const finalH = Math.max(1, lines.length) * safeFont
  return [finalW, finalH]
}

/** 计算 Text 在自身局部内容矩阵（已含 offset）下的四至范围 */
export function getTextLocalContentBox(record: IObject): LocalBox {
  const rawFontSize = record.style?.fontSize
  const fontSize = typeof rawFontSize === 'number' && Number.isFinite(rawFontSize) ? rawFontSize : 12
  const maxWidth = typeof record.maxWidth === 'number' ? record.maxWidth : undefined
  const [tw, th] = estimateTextSize(typeof record.text === 'string' ? record.text : '', fontSize, maxWidth)
  const align = typeof record.style?.textAlign === 'string' ? record.style.textAlign : 'start'
  const baseline = typeof record.style?.textBaseline === 'string' ? record.style.textBaseline : 'alphabetic'
  const x0 = tw * (ALIGN_RATIO[align] ?? 0)
  const y0 = th * (BASELINE_RATIO[baseline] ?? -0.78)
  return { minX: x0, minY: y0, maxX: x0 + tw, maxY: y0 + th }
}

function transformLocalBox(mat: Affine2D, box: LocalBox): WorldAabb | null {
  const corners: [number, number][] = [
    applyAffineToPoint(mat, box.minX, box.minY),
    applyAffineToPoint(mat, box.maxX, box.minY),
    applyAffineToPoint(mat, box.maxX, box.maxY),
    applyAffineToPoint(mat, box.minX, box.maxY)
  ]
  return aabbFromPoints(corners)
}

function estimatePathControlWorldAabb(d: string, mat: Affine2D, pad: number): WorldAabb | null {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
  if (!tokens) return null
  const pts: [number, number][] = []
  let cx = 0, cy = 0, sx = 0, sy = 0, cmd = 'M', i = 0
  const num = () => Number(tokens[i++])
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++]
      if (cmd === 'Z' || cmd === 'z') { cx = sx; cy = sy }
      continue
    }
    const rel = cmd >= 'a' && cmd <= 'z', up = cmd.toUpperCase()
    if (up === 'M' || up === 'L') {
      cx = (rel ? cx : 0) + num(); cy = (rel ? cy : 0) + num()
      if (up === 'M') { sx = cx; sy = cy; cmd = rel ? 'l' : 'L' }
      pts.push(applyAffineToPoint(mat, cx, cy))
    } else if (up === 'H') { cx = (rel ? cx : 0) + num(); pts.push(applyAffineToPoint(mat, cx, cy)) }
    else if (up === 'V') { cy = (rel ? cy : 0) + num(); pts.push(applyAffineToPoint(mat, cx, cy)) }
    else if (up === 'C') {
      const ox = rel ? cx : 0, oy = rel ? cy : 0
      pts.push(applyAffineToPoint(mat, ox + num(), oy + num()), applyAffineToPoint(mat, ox + num(), oy + num()))
      cx = ox + num(); cy = oy + num(); pts.push(applyAffineToPoint(mat, cx, cy))
    } else if (up === 'Q') {
      const ox = rel ? cx : 0, oy = rel ? cy : 0
      pts.push(applyAffineToPoint(mat, ox + num(), oy + num()))
      cx = ox + num(); cy = oy + num(); pts.push(applyAffineToPoint(mat, cx, cy))
    } else if (up === 'A') {
      const rx = Math.abs(num()), ry = Math.abs(num()); i += 3
      const nx = (rel ? cx : 0) + num(), ny = (rel ? cy : 0) + num(), r = Math.max(rx, ry)
      pts.push(applyAffineToPoint(mat, nx - r, ny - r), applyAffineToPoint(mat, nx + r, ny + r))
      cx = nx; cy = ny
    } else break
  }
  return aabbFromPoints(pts, pad)
}

/**
 * 计算单条纯数据图元记录在给定 anchorWorldMatrix 下的世界轴对齐包围盒。
 * 严格遵守硬规矩第 4 条：Img / Text 包围盒走 contentWorldMatrix，Rect / Ellipse / Line 走 anchorWorldMatrix。
 */
export function computeRecordWorldAabb(
  record: IObject,
  anchorMat: Affine2D = getNodeLocalMatrix(record),
  includeLineStroke = false
): WorldAabb | null {
  switch (record.tag) {
    case 'Img': {
      const [w, h] = getImgSize(record)
      const contentMat = getContentMatrixFromAnchor(record, anchorMat)
      return transformLocalBox(contentMat, {
        minX: Math.min(0, w),
        minY: Math.min(0, h),
        maxX: Math.max(0, w),
        maxY: Math.max(0, h)
      })
    }
    case 'Rect': {
      const w = typeof record.width === 'number' && Number.isFinite(record.width) ? record.width : 0
      const h = typeof record.height === 'number' && Number.isFinite(record.height) ? record.height : 0
      return transformLocalBox(anchorMat, {
        minX: Math.min(0, w),
        minY: Math.min(0, h),
        maxX: Math.max(0, w),
        maxY: Math.max(0, h)
      })
    }
    case 'Ellipse': {
      const hw = Math.abs(typeof record.width === 'number' && Number.isFinite(record.width) ? record.width : 0) / 2
      const hh = Math.abs(typeof record.height === 'number' && Number.isFinite(record.height) ? record.height : 0) / 2
      return transformLocalBox(anchorMat, { minX: -hw, minY: -hh, maxX: hw, maxY: hh })
    }
    case 'Text': {
      const contentMat = getContentMatrixFromAnchor(record, anchorMat)
      return transformLocalBox(contentMat, getTextLocalContentBox(record))
    }
    case 'Line': {
      if (!Array.isArray(record.points) || record.points.length === 0) return null
      const worldPts: [number, number][] = []
      for (let i = 0; i < record.points.length; i++) {
        const pt = record.points[i]
        if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
          worldPts.push(applyAffineToPoint(anchorMat, pt[0], pt[1]))
        }
      }
      const rawLw = record.style?.lineWidth
      const pad = includeLineStroke && typeof rawLw === 'number' && rawLw > 0 ? rawLw / 2 : 0
      return aabbFromPoints(worldPts, pad)
    }
    case 'Path': {
      if (typeof record.d !== 'string' || !record.d) return null
      const rawLw = record.style?.lineWidth
      const pad = includeLineStroke && typeof rawLw === 'number' && rawLw > 0 ? rawLw / 2 : 0
      return estimatePathControlWorldAabb(record.d, anchorMat, pad)
    }
    case 'Group':
    case 'Box': {
      const children = Array.isArray(record.children) ? record.children : []
      const childBoxes: (WorldAabb | null)[] = []
      for (let i = 0; i < children.length; i++) {
        const child = children[i]
        if (child && typeof child === 'object') {
          childBoxes.push(
            computeRecordWorldAabb(
              child,
              multiplyAffine(anchorMat, getNodeLocalMatrix(child)),
              includeLineStroke
            )
          )
        }
       }
      const merged = mergeAabbs(childBoxes)
      if (merged) return merged
      const [wx, wy] = applyAffineToPoint(anchorMat, 0, 0)
      return makeAabb(wx, wy, wx, wy)
    }
    default:
      return null
  }
}

export function mergeAabbs(boxes: readonly (WorldAabb | null | undefined)[]): WorldAabb | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    if (!b) continue
    if (b.minX < minX) minX = b.minX
    if (b.minY < minY) minY = b.minY
    if (b.maxX > maxX) maxX = b.maxX
    if (b.maxY > maxY) maxY = b.maxY
  }
  return Number.isFinite(minX) ? makeAabb(minX, minY, maxX, maxY) : null
}

/** 基于 DocIndex（支持任意层级 Group/Box 父容器变换）计算节点的世界包围盒 */
export function computeIndexedWorldAabb(
  index: DocIndex,
  uuid: string,
  includeLineStroke = false
): WorldAabb | null {
  const entry = index.byUuid.get(uuid)
  if (!entry) return null
  const { record } = entry
  const anchorMat = getAnchorWorldMatrix(index, uuid)
  if (!anchorMat) return null
  if (record.tag === 'Group' || record.tag === 'Box') {
    const children = Array.isArray(record.children) ? record.children : []
    const childBoxes: (WorldAabb | null)[] = []
    for (let i = 0; i < children.length; i++) {
      if (typeof children[i]?.uuid === 'string') {
        childBoxes.push(computeIndexedWorldAabb(index, children[i].uuid, includeLineStroke))
      }
    }
    const merged = mergeAabbs(childBoxes)
    if (merged) return merged
    const [wx, wy] = applyAffineToPoint(anchorMat, 0, 0)
    return makeAabb(wx, wy, wx, wy)
  }
  return computeRecordWorldAabb(record, anchorMat, includeLineStroke)
}

/** 判断两个世界轴对齐包围盒是否发生实质重叠（clearance > 0 表示要求最小安全间距） */
export function boxesOverlap(a: WorldAabb, b: WorldAabb, clearance = 0): boolean {
  const eps = 1e-6
  return (
    a.minX - clearance < b.maxX - eps &&
    a.maxX + clearance > b.minX + eps &&
    a.minY - clearance < b.maxY - eps &&
    a.maxY + clearance > b.minY + eps
  )
}
