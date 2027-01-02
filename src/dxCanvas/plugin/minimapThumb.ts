import { shouldSkipTextForLod } from '../core/LodPolicy'
import type { Scene } from '../core/Scene'
import { Group } from '../objects/Group'
import { Line } from '../objects/Line'
import type { Object2D } from '../objects/Object2D'
import { Text } from '../objects/Text'

export interface ThumbProjection {
  minX: number
  minY: number
  maxX: number
  maxY: number
  scale: number
  offsetX: number
  offsetY: number
}

export function computeContentSignature(scene: Scene): number {
  const list = scene.children
  const len = list.length
  let hash = (len * 2654435761) >>> 0
  const step = len > 32 ? Math.max(1, Math.floor(len / 32)) : 1
  for (let i = 0; i < len; i += step) {
    const n = list[i]
    const v = ((n._worldVersion & 0xffff) << 1) | (n.visible ? 1 : 0)
    hash = (((hash << 5) - hash) + v + (n.tag.charCodeAt(0) || 0)) >>> 0
  }
  return hash
}

export function computeThumbProjection(scene: Scene, thumbWidth: number, thumbHeight: number): ThumbProjection {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const expandNode = (list: readonly Object2D[]) => {
    for (let i = 0; i < list.length; i++) {
      const node = list[i]
      if (!node.visible || !node.enableCamera) continue
      if (node.tag === 'Group' && (node as Group).children.length > 0) {
        expandNode((node as Group).children)
        continue
      }
      const b = node.bounds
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

  const rawW = Math.max(120, maxX - minX)
  const rawH = Math.max(80, maxY - minY)
  const padX = rawW * 0.08
  const padY = rawH * 0.08
  const bx0 = minX - padX, by0 = minY - padY
  const bx1 = maxX + padX, by1 = maxY + padY
  const worldW = Math.max(1, bx1 - bx0)
  const worldH = Math.max(1, by1 - by0)
  const padPx = 6
  const availW = Math.max(16, thumbWidth - padPx * 2)
  const availH = Math.max(16, thumbHeight - padPx * 2)
  const scale = Math.min(availW / worldW, availH / worldH)
  const offsetX = (thumbWidth - worldW * scale) * 0.5
  const offsetY = (thumbHeight - worldH * scale) * 0.5
  return { minX: bx0, minY: by0, maxX: bx1, maxY: by1, scale, offsetX, offsetY }
}

/** LOD 2 语义色块极速离屏光栅化（200×140 表面，像素栅格去重，万级图元 < 3ms） */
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
  mask?.fill(0)

  ctx.save()
  try {
    ctx.clearRect(0, 0, tw, th)
    ctx.fillStyle = isDark ? '#141b24' : '#f6f3ec'
    ctx.fillRect(0, 0, tw, th)

    const fallbackBlock = isDark ? '#7eb8ae' : '#3b5b56'
    const fallbackLine = isDark ? '#9fb3c8' : '#475569'
    let lastFill = ''
    let lastStroke = ''
    ctx.lineWidth = 1.15

    const paintList = (list: readonly Object2D[]) => {
      for (let i = 0; i < list.length; i++) {
        const node = list[i]
        if (!node.visible || !node.enableCamera) continue
        if (node.tag === 'Group' && (node as Group).children.length > 0) {
          paintList((node as Group).children)
          continue
        }
        if (node instanceof Text) {
          const fontPx = ((node._style?.fontSize as number) || 12) * proj.scale
          if (shouldSkipTextForLod(2, fontPx)) continue
        }
        const b = node.bounds
        const x0 = b.min.x, y0 = b.min.y, x1 = b.max.x, y1 = b.max.y
        if (!(x0 <= x1 && y0 <= y1 && Number.isFinite(x0) && Number.isFinite(y0))) continue

        const sx = (x0 - proj.minX) * proj.scale + proj.offsetX
        const sy = (y0 - proj.minY) * proj.scale + proj.offsetY
        const sw = (x1 - x0) * proj.scale
        const sh = (y1 - y0) * proj.scale
        if (sx + sw < 0 || sy + sh < 0 || sx > tw || sy > th) continue

        if (node instanceof Line && (sw >= 2 || sh >= 2)) {
          const rawStroke = (typeof node.style?.strokeStyle === 'string' && node.style.strokeStyle) || fallbackLine
          const color = palette?.enabled ? palette.resolve(rawStroke, 'ink') : rawStroke
          if (color !== lastStroke) { ctx.strokeStyle = color; lastStroke = color }
          const e = node.anchorWorldMatrixRef.elements
          const pts = node.points
          const totalPts = pts.length
          if (totalPts >= 2) {
            const stride = totalPts > 12 ? Math.max(1, Math.floor(totalPts / 12)) : 1
            ctx.beginPath()
            for (let p = 0; p < totalPts; p += stride) {
              const [lx, ly] = pts[p]
              const wx = e[0] * lx + e[3] * ly + e[6]
              const wy = e[1] * lx + e[4] * ly + e[7]
              const px = (wx - proj.minX) * proj.scale + proj.offsetX
              const py = (wy - proj.minY) * proj.scale + proj.offsetY
              if (p === 0) ctx.moveTo(px, py)
              else ctx.lineTo(px, py)
            }
            if ((totalPts - 1) % stride !== 0) {
              const [lx, ly] = pts[totalPts - 1]
              const wx = e[0] * lx + e[3] * ly + e[6]
              const wy = e[1] * lx + e[4] * ly + e[7]
              ctx.lineTo((wx - proj.minX) * proj.scale + proj.offsetX, (wy - proj.minY) * proj.scale + proj.offsetY)
            }
            ctx.stroke()
            continue
          }
        }

        if (mask && sw < 1.5 && sh < 1.5) {
          const ix = sx | 0, iy = sy | 0
          if (ix >= 0 && ix < tw && iy >= 0 && iy < th) {
            const idx = iy * tw + ix
            if (mask[idx] !== 0) continue
            mask[idx] = 1
          }
        }

        const st = node.style as Record<string, unknown> | undefined
        const rawFill =
          (typeof st?.fillStyle === 'string' && st.fillStyle !== 'transparent' && st.fillStyle !== 'none' && st.fillStyle) ||
          (typeof st?.strokeStyle === 'string' && st.strokeStyle !== 'transparent' && st.strokeStyle) ||
          (typeof node.userData?.tintColor === 'string' && node.userData.tintColor) ||
          fallbackBlock
        const fill = palette?.enabled ? palette.resolve(rawFill, 'ink') : rawFill
        if (fill !== lastFill) { ctx.fillStyle = fill; lastFill = fill }
        ctx.fillRect(sx, sy, Math.max(1.4, sw), Math.max(1.4, sh))
      }
    }

    paintList(scene.children)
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
  const vw = vp.viewportWidth || 800
  const vh = vp.viewportHeight || 600
  const p0 = scene.getWorldByPage(0, 0)
  const p1 = scene.getWorldByPage(vw, vh)
  const wx0 = Math.min(p0.x, p1.x), wy0 = Math.min(p0.y, p1.y)
  const wx1 = Math.max(p0.x, p1.x), wy1 = Math.max(p0.y, p1.y)
  const rx = displayW / thumbW
  const ry = displayH / thumbH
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
