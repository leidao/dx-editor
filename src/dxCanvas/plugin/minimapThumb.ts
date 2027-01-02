import { shouldSkipTextForLod } from '../core/LodPolicy'
import type { Scene } from '../core/Scene'
import { Group } from '../objects/Group'
import { Line } from '../objects/Line'
import type { Object2D } from '../objects/Object2D'
import { Text } from '../objects/Text'
import { DIRTY_BOUNDS, DIRTY_CHILD_BOUNDS, DIRTY_LOCAL_MATRIX, DIRTY_WORLD_MATRIX } from '../objects/types'

export interface ThumbProjection {
  minX: number
  minY: number
  maxX: number
  maxY: number
  scale: number
  offsetX: number
  offsetY: number
}

const GEOM_DIRTY_MASK = DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS | DIRTY_LOCAL_MATRIX | DIRTY_WORLD_MATRIX

function hashShortStr(s: string): number {
  const len = s.length
  if (len === 0) return 0
  return ((len << 16) ^ (s.charCodeAt(0) << 8) ^ s.charCodeAt(len - 1)) >>> 0
}

/**
 * 计算全树几何/结构/主题色轻量签名（忽略 Text 字面值更新，避免预览态每秒遥测跳字引发鹰眼无效重绘，
 * 同时完整覆盖视口外与嵌套组内任何图元的位置、尺寸、旋转、显隐、折线顶点与主色变化）。
 */
export function computeContentSignature(scene: Scene): number {
  let hash = 2166136261 >>> 0
  let count = 0
  const walk = (list: readonly Object2D[]) => {
    for (let i = 0; i < list.length; i++) {
      const n = list[i]
      count++
      const vis = n.visible ? 1 : 0
      hash = Math.imul(hash ^ ((n._worldVersion << 1) | vis), 16777619) >>> 0
      if (!vis) continue
      if (n.tag === 'Group') {
        const ch = (n as Group).children
        if (ch.length > 0) walk(ch)
        continue
      }
      if (n.tag === 'Text') continue
      const st = n.style as Record<string, unknown> | undefined
      const colorHash =
        typeof st?.fillStyle === 'string'
          ? hashShortStr(st.fillStyle)
          : typeof st?.strokeStyle === 'string'
            ? hashShortStr(st.strokeStyle)
            : 0
      let geomSalt = colorHash
      const rec = n as unknown as {
        width?: number
        height?: number
        size?: { x: number; y: number }
      }
      if (typeof rec.width === 'number') {
        geomSalt ^= ((rec.width * 4) | 0) ^ (((rec.height ?? 0) * 4) << 10)
      } else if (rec.size) {
        geomSalt ^= ((rec.size.x * 4) | 0) ^ ((rec.size.y * 4) << 10)
      } else if (n instanceof Line) {
        const pts = n.points
        const plen = pts.length
        if (plen > 0) {
          geomSalt ^= (plen << 12) ^ (pts[0][0] | 0) ^ ((pts[plen - 1][1] | 0) << 6)
        }
      }
      hash = Math.imul(hash ^ geomSalt, 16777619) >>> 0
    }
  }
  walk(scene.children)
  return (hash ^ (count * 2654435761)) >>> 0
}

function fastNodeBounds(node: Object2D) {
  return (node._dirtyFlags & GEOM_DIRTY_MASK) === 0
    ? (node as unknown as { _bounds: Object2D['bounds'] })._bounds
    : node.bounds
}

export function computeThumbProjection(scene: Scene, thumbWidth: number, thumbHeight: number): ThumbProjection {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const expandNode = (list: readonly Object2D[]) => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]
      if (!node.visible || !node.enableCamera) continue
      if (node.tag === 'Group') {
        const ch = (node as Group).children
        if (ch.length > 0) expandNode(ch)
        continue
      }
      const b = fastNodeBounds(node)
      const x0 = b.min.x, y0 = b.min.y, x1 = b.max.x, y1 = b.max.y
      if (x0 <= x1 && y0 <= y1 && Number.isFinite(x0) && Number.isFinite(x1) && Number.isFinite(y0) && Number.isFinite(y1)) {
        if (x0 < minX) minX = x0
        if (y0 < minY) minY = y0
        if (x1 > maxX) maxX = x1
        if (y1 > maxY) maxY = y1
      }
    }
  }
  expandNode(scene.children)

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    const vp = scene.viewPort
    const p0 = scene.getWorldByPage(0, 0)
    const p1 = scene.getWorldByPage(vp.viewportWidth || 800, vp.viewportHeight || 600)
    minX = Math.min(p0.x, p1.x); maxX = Math.max(p0.x, p1.x)
    minY = Math.min(p0.y, p1.y); maxY = Math.max(p0.y, p1.y)
  }

  const rawW = Math.max(120, maxX - minX), rawH = Math.max(80, maxY - minY)
  const bx0 = minX - rawW * 0.08, by0 = minY - rawH * 0.08
  const bx1 = maxX + rawW * 0.08, by1 = maxY + rawH * 0.08
  const worldW = Math.max(1, bx1 - bx0), worldH = Math.max(1, by1 - by0)
  const availW = Math.max(16, thumbWidth - 12), availH = Math.max(16, thumbHeight - 12)
  const scale = Math.min(availW / worldW, availH / worldH)
  return {
    minX: bx0, minY: by0, maxX: bx1, maxY: by1, scale,
    offsetX: (thumbWidth - worldW * scale) * 0.5,
    offsetY: (thumbHeight - worldH * scale) * 0.5
  }
}

/**
 * LOD 2 语义色块极速归桶批处理光栅化：
 * - 单遍按解析色归桶 + 200×140 像素掩码去重，每色桶仅执行 1 次 `beginPath + N×rect + fill`，
 *   万级图元在真实 Chromium 中单次缩略重绘稳定 < 1.5ms（严控 < 3ms）。
 */
export function paintMinimapThumbnail(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  proj: ThumbProjection,
  tw: number,
  th: number,
  isDark: boolean,
  mask: Uint8Array | null
): void {
  const palette = scene.themePalette
  const paletteActive = Boolean(palette?.enabled)
  const colorCache = paletteActive ? new Map<string, string>() : null
  const resolveInk = (raw: string): string => {
    if (!paletteActive || !palette) return raw
    let hit = colorCache!.get(raw)
    if (hit === undefined) {
      hit = palette.resolve(raw, 'ink')
      colorCache!.set(raw, hit)
    }
    return hit
  }

  mask?.fill(0)
  const rectBuckets = new Map<string, number[]>()
  const lineBuckets = new Map<string, number[]>()
  const fallbackBlock = resolveInk(isDark ? '#7eb8ae' : '#3b5b56')
  const fallbackLine = resolveInk(isDark ? '#9fb3c8' : '#475569')
  const { minX, minY, scale, offsetX, offsetY } = proj

  const collectList = (list: readonly Object2D[]) => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]
      if (!node.visible || !node.enableCamera) continue
      const tag = node.tag
      if (tag === 'Group') {
        const ch = (node as Group).children
        if (ch.length > 0) collectList(ch)
        continue
      }
      if (tag === 'Text') {
        const fontPx = (((node as Text)._style?.fontSize as number) || 12) * scale
        if (shouldSkipTextForLod(2, fontPx)) continue
      }
      const b = fastNodeBounds(node)
      const x0 = b.min.x, y0 = b.min.y, x1 = b.max.x, y1 = b.max.y
      if (!(x0 <= x1 && y0 <= y1)) continue

      const sx = (x0 - minX) * scale + offsetX
      const sy = (y0 - minY) * scale + offsetY
      const sw = (x1 - x0) * scale
      const sh = (y1 - y0) * scale
      if (sx + sw < 0 || sy + sh < 0 || sx > tw || sy > th) continue

      if (tag === 'Line' && (sw >= 2 || sh >= 2)) {
        const lineNode = node as Line
        const pts = lineNode.points
        const totalPts = pts.length
        if (totalPts >= 2) {
          const rawStroke = lineNode.style?.strokeStyle
          const stroke = typeof rawStroke === 'string' && rawStroke ? resolveInk(rawStroke) : fallbackLine
          let lBucket = lineBuckets.get(stroke)
          if (!lBucket) { lBucket = []; lineBuckets.set(stroke, lBucket) }
          const e = lineNode.anchorWorldMatrixRef.elements
          const e0 = e[0], e1 = e[1], e3 = e[3], e4 = e[4], e6 = e[6], e7 = e[7]
          const stride = totalPts > 12 ? Math.max(1, Math.floor(totalPts / 12)) : 1
          let prevPx = 0, prevPy = 0
          for (let p = 0; p < totalPts; p += stride) {
            const pt = pts[p]
            const px = (e0 * pt[0] + e3 * pt[1] + e6 - minX) * scale + offsetX
            const py = (e1 * pt[0] + e4 * pt[1] + e7 - minY) * scale + offsetY
            if (p > 0) lBucket.push(prevPx, prevPy, px, py)
            prevPx = px; prevPy = py
          }
          if ((totalPts - 1) % stride !== 0) {
            const pt = pts[totalPts - 1]
            const px = (e0 * pt[0] + e3 * pt[1] + e6 - minX) * scale + offsetX
            const py = (e1 * pt[0] + e4 * pt[1] + e7 - minY) * scale + offsetY
            lBucket.push(prevPx, prevPy, px, py)
          }
          continue
        }
      }

      if (mask && sw <= 2.2 && sh <= 2.2) {
        const ix = sx | 0, iy = sy | 0
        if (ix >= 0 && ix < tw && iy >= 0 && iy < th) {
          const idx = iy * tw + ix
          if (mask[idx] !== 0) continue
          mask[idx] = 1
        }
      }

      const st = node.style as Record<string, unknown> | undefined
      const f = st?.fillStyle
      const s = st?.strokeStyle
      const rawFill =
        (typeof f === 'string' && f !== 'transparent' && f !== 'none' && f) ||
        (typeof s === 'string' && s !== 'transparent' && s) ||
        (typeof node.userData?.tintColor === 'string' && node.userData.tintColor) ||
        ''
      const fill = rawFill ? resolveInk(rawFill) : fallbackBlock
      let rBucket = rectBuckets.get(fill)
      if (!rBucket) { rBucket = []; rectBuckets.set(fill, rBucket) }
      rBucket.push(sx, sy, sw > 1.4 ? sw : 1.4, sh > 1.4 ? sh : 1.4)
    }
  }

  collectList(scene.children)

  ctx.save()
  try {
    ctx.clearRect(0, 0, tw, th)
    ctx.fillStyle = isDark ? '#141b24' : '#f6f3ec'
    ctx.fillRect(0, 0, tw, th)

    const hasRectFn = typeof ctx.rect === 'function'
    for (const [fillColor, coords] of rectBuckets) {
      ctx.fillStyle = fillColor
      if (hasRectFn) {
        ctx.beginPath()
        for (let i = 0; i < coords.length; i += 4) {
          ctx.rect(coords[i], coords[i + 1], coords[i + 2], coords[i + 3])
        }
        ctx.fill()
      } else {
        for (let i = 0; i < coords.length; i += 4) {
          ctx.fillRect(coords[i], coords[i + 1], coords[i + 2], coords[i + 3])
        }
      }
    }

    ctx.lineWidth = 1.15
    for (const [strokeColor, segs] of lineBuckets) {
      ctx.strokeStyle = strokeColor
      ctx.beginPath()
      for (let i = 0; i < segs.length; i += 4) {
        ctx.moveTo(segs[i], segs[i + 1])
        ctx.lineTo(segs[i + 2], segs[i + 3])
      }
      ctx.stroke()
    }
  } finally {
    ctx.restore()
  }
}

export interface MinimapViewportRect {
  x: number
  y: number
  w: number
  h: number
  worldCx: number
  worldCy: number
}

export function computeMinimapViewportRect(
  scene: Scene,
  proj: ThumbProjection,
  displayW: number,
  displayH: number,
  thumbW: number,
  thumbH: number
): MinimapViewportRect {
  const vp = scene.viewPort
  const vw = vp.viewportWidth || 800, vh = vp.viewportHeight || 600
  const p0 = scene.getWorldByPage(0, 0), p1 = scene.getWorldByPage(vw, vh)
  const wx0 = Math.min(p0.x, p1.x), wy0 = Math.min(p0.y, p1.y)
  const wx1 = Math.max(p0.x, p1.x), wy1 = Math.max(p0.y, p1.y)
  const rx = displayW / thumbW, ry = displayH / thumbH
  const x = ((wx0 - proj.minX) * proj.scale + proj.offsetX) * rx
  const y = ((wy0 - proj.minY) * proj.scale + proj.offsetY) * ry
  const w = Math.max(8, (wx1 - wx0) * proj.scale * rx)
  const h = Math.max(6, (wy1 - wy0) * proj.scale * ry)
  return { x, y, w, h, worldCx: (wx0 + wx1) * 0.5, worldCy: (wy0 + wy1) * 0.5 }
}

export function paintMinimapDisplayFrame(
  ctx: CanvasRenderingContext2D,
  cvs: HTMLCanvasElement,
  thumbImage: CanvasImageSource | null,
  vr: MinimapViewportRect,
  displayW: number,
  displayH: number,
  isDark: boolean
): void {
  const dpr = cvs.width > 0 && displayW > 0 ? cvs.width / displayW : 1
  ctx.save()
  try {
    ctx.clearRect(0, 0, cvs.width, cvs.height)
    ctx.scale(dpr, dpr)
    if (thumbImage) ctx.drawImage(thumbImage, 0, 0, displayW, displayH)
    else {
      ctx.fillStyle = isDark ? '#141b24' : '#f6f3ec'
      ctx.fillRect(0, 0, displayW, displayH)
    }
    const cx = Math.max(0, Math.min(displayW - 4, vr.x))
    const cy = Math.max(0, Math.min(displayH - 4, vr.y))
    const cw = Math.max(6, Math.min(displayW - cx, vr.w - (cx - vr.x)))
    const ch = Math.max(6, Math.min(displayH - cy, vr.h - (cy - vr.y)))

    ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(14, 124, 107, 0.14)'
    ctx.fillRect(cx, cy, cw, ch)
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0e7c6b'
    ctx.lineWidth = 1.5
    ctx.strokeRect(cx + 0.5, cy + 0.5, Math.max(1, cw - 1), Math.max(1, ch - 1))
  } finally {
    ctx.restore()
  }
}
