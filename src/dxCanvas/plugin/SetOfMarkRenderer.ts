import { Camera } from '../core/Camera'
import type { RenderPassState } from '../core/LodPolicy'
import { createRenderSurface, type RenderSurface, type RenderSurfaceOptions } from '../core/RenderSurface'
import type { Scene } from '../core/Scene'
import type { Bounds } from '../math/Bounds'
import { Group } from '../objects/Group'
import type { Object2D } from '../objects/Object2D'

export type SetOfMarkBadgeKind = 'primary' | 'colliding-label' | 'label'

export interface SetOfMarkLeaderLine {
  readonly fromX: number
  readonly fromY: number
  readonly toX: number
  readonly toY: number
}

export interface SetOfMarkBadgeInput {
  readonly label: string
  readonly kind?: SetOfMarkBadgeKind
  readonly badgeBox?: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  readonly leader?: SetOfMarkLeaderLine
  readonly worldX?: number
  readonly worldY?: number
  readonly targetWorldX?: number
  readonly targetWorldY?: number
}

export interface SetOfMarkRenderOptions {
  readonly maxSide?: number
  readonly width?: number
  readonly height?: number
  readonly dark?: boolean
  readonly background?: string
  readonly type?: string
  readonly quality?: number
  readonly surfaceOptions?: RenderSurfaceOptions
}

export interface SetOfMarkRenderResult {
  readonly blob: Blob
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly markCount: number
}

export interface SetOfMarkSceneLike {
  readonly children?: readonly Object2D[]
  readonly camera?: { readonly position: { readonly x: number; readonly y: number }; readonly zoom: number }
  readonly viewPort?: { readonly viewportWidth?: number; readonly viewportHeight?: number }
  readonly cullBounds?: Bounds
  readonly renderPassState?: RenderPassState
}

export const SET_OF_MARK_MAX_SIDE = 1280
const PRIMARY_BADGE_BG = '#0D4F6B'
const COLLIDING_BADGE_BG = '#C83E1D'
const EXTRA_LABEL_BADGE_BG = '#B45309'
const BADGE_BORDER_LIGHT = '#FFFFFF'
const BADGE_TEXT_COLOR = '#FFFFFF'

interface DrawNodeEntry {
  readonly ancestors: readonly Group[]
  readonly node: Object2D
}

function isPlainGroup(node: Object2D): node is Group {
  if (!(node instanceof Group) || node.tag !== 'Group' || node.clipShape) return false
  const st = node.style
  if (!st) return true
  return (
    (st.globalAlpha === undefined || st.globalAlpha === 1) &&
    (!st.globalCompositeOperation || st.globalCompositeOperation === 'source-over') &&
    !st.shadowBlur &&
    !st.shadowColor
  )
}

function collectVisibleNodes(
  children: readonly Object2D[],
  ancestors: readonly Group[] = [],
  out: DrawNodeEntry[] = []
): DrawNodeEntry[] {
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (!child || !child.visible || child.style?.globalAlpha === 0) continue
    if (isPlainGroup(child)) collectVisibleNodes(child.children, [...ancestors, child], out)
    else out.push({ ancestors, node: child })
  }
  return out
}

function drawRoundedPillPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function resolveBadgePalette(mark: SetOfMarkBadgeInput): string {
  if (mark.kind === 'colliding-label') return COLLIDING_BADGE_BG
  if (mark.kind === 'label') return EXTRA_LABEL_BADGE_BG
  if (mark.kind === 'primary') return PRIMARY_BADGE_BG
  return /^T\d+/i.test(String(mark.label).trim()) ? COLLIDING_BADGE_BG : PRIMARY_BADGE_BG
}

function paintSceneBaseToSurface(
  ctx: CanvasRenderingContext2D,
  host: SetOfMarkSceneLike,
  vpW: number,
  vpH: number,
  outW: number,
  outH: number,
  bgColor: string
): void {
  ctx.save()
  ctx.fillStyle = bgColor
  ctx.fillRect(0, 0, outW, outH)
  ctx.restore()

  const list = Array.isArray(host.children) ? collectVisibleNodes(host.children) : []
  if (list.length === 0) return

  const camX = host.camera?.position?.x ?? 0
  const camY = host.camera?.position?.y ?? 0
  const camZoom = Number.isFinite(host.camera?.zoom) && (host.camera!.zoom > 0) ? host.camera!.zoom : 1
  const viewCam = new Camera(camX, camY, camZoom)
  const sx = outW / vpW
  const sy = outH / vpH

  const cull = host.cullBounds
  const pass = host.renderPassState
  const savedCull = cull ? { x0: cull.min.x, y0: cull.min.y, x1: cull.max.x, y1: cull.max.y } : null
  const savedPass = pass
    ? { zoom: pass.zoom, dpr: pass.dpr, interactive: pass.interactive, lod: pass.lod, dirtyWorldRects: pass.dirtyWorldRects }
    : null

  try {
    if (cull) {
      cull.min.set(-1e12, -1e12)
      cull.max.set(1e12, 1e12)
    }
    if (pass) {
      pass.zoom = camZoom * sx
      pass.dpr = 1
      pass.interactive = false
      pass.lod = 0
      pass.dirtyWorldRects = null
    }
    ctx.save()
    try {
      ctx.scale(sx, sy)
      for (let i = 0; i < list.length; i++) {
        const { ancestors, node } = list[i]
        ctx.save()
        try {
          const useCam = ancestors.length > 0 ? ancestors[0].enableCamera : node.enableCamera
          if (useCam) viewCam.transformInvert(ctx)
          for (let a = 0; a < ancestors.length; a++) ancestors[a].transform(ctx)
          node.draw(ctx)
        } finally {
          ctx.restore()
        }
      }
    } finally {
      ctx.restore()
    }
  } finally {
    if (cull && savedCull) {
      cull.min.set(savedCull.x0, savedCull.y0)
      cull.max.set(savedCull.x1, savedCull.y1)
    }
    if (pass && savedPass) {
      pass.zoom = savedPass.zoom
      pass.dpr = savedPass.dpr
      pass.interactive = savedPass.interactive
      pass.lod = savedPass.lod
      pass.dirtyWorldRects = savedPass.dirtyWorldRects
    }
  }
}

/**
 * 将当前视口底图按比例钳制长边 <= 1280px 渲染至离屏表面，
 * 并叠加高对比度 Set-of-Mark 圆角编号徽章与短引线，完成后安全释放离屏缓冲。
 */
export async function renderSetOfMark(
  scene: Scene | SetOfMarkSceneLike | null | undefined,
  marks: readonly SetOfMarkBadgeInput[],
  options: SetOfMarkRenderOptions = {}
): Promise<SetOfMarkRenderResult> {
  const host: SetOfMarkSceneLike = scene ?? {}
  const rawVpW = options.width ?? host.viewPort?.viewportWidth ?? 800
  const rawVpH = options.height ?? host.viewPort?.viewportHeight ?? 600
  const vpW = Number.isFinite(rawVpW) && rawVpW > 0 ? rawVpW : 800
  const vpH = Number.isFinite(rawVpH) && rawVpH > 0 ? rawVpH : 600
  const maxSide = Math.max(
    64,
    Math.min(
      SET_OF_MARK_MAX_SIDE,
      Number.isFinite(options.maxSide) && (options.maxSide as number) > 0
        ? Math.trunc(options.maxSide as number)
        : SET_OF_MARK_MAX_SIDE
    )
  )
  const longest = Math.max(vpW, vpH)
  const scale = longest > maxSide ? maxSide / longest : 1
  const outW = Math.max(1, Math.min(maxSide, Math.round(vpW * scale)))
  const outH = Math.max(1, Math.min(maxSide, Math.round(vpH * scale)))
  const bg = options.background ?? (options.dark ? '#111822' : '#FAF8F4')

  let surface: RenderSurface | null = createRenderSurface(outW, outH, options.surfaceOptions)
  try {
    const { ctx } = surface
    paintSceneBaseToSurface(ctx, host, vpW, vpH, outW, outH, bg)

    const camX = host.camera?.position?.x ?? 0
    const camY = host.camera?.position?.y ?? 0
    const camZoom = Number.isFinite(host.camera?.zoom) && (host.camera!.zoom > 0) ? host.camera!.zoom : 1
    const sx = outW / vpW
    const sy = outH / vpH

    let drawnCount = 0
    const safeMarks = Array.isArray(marks) ? marks : []

    ctx.save()
    try {
      ctx.font = 'bold 11px Arial, PingFang SC, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      for (let i = 0; i < safeMarks.length; i++) {
        const m = safeMarks[i]
        const text = String(m?.label ?? '').trim()
        if (!text) continue
        const fillBg = resolveBadgePalette(m)

        let bx = 0
        let by = 0
        let bw = Math.max(20, 8 + text.length * 7)
        let bh = 18
        let leader: SetOfMarkLeaderLine | undefined = m.leader

        if (m.badgeBox) {
          bx = m.badgeBox.x
          by = m.badgeBox.y
          bw = Math.max(16, m.badgeBox.width)
          bh = Math.max(14, m.badgeBox.height)
        } else if (typeof m.worldX === 'number' && typeof m.worldY === 'number') {
          const px = (m.worldX * camZoom - camX) * sx
          const py = (m.worldY * camZoom - camY) * sy
          const measuredW = typeof ctx.measureText === 'function' ? ctx.measureText(text).width : text.length * 7
          bw = Math.max(20, Math.ceil(measuredW + 10))
          bx = Math.max(1, Math.min(outW - bw - 1, px - bw / 2))
          by = Math.max(1, Math.min(outH - bh - 1, py - bh / 2))
          if (!leader && typeof m.targetWorldX === 'number' && typeof m.targetWorldY === 'number') {
            const tx = (m.targetWorldX * camZoom - camX) * sx
            const ty = (m.targetWorldY * camZoom - camY) * sy
            leader = {
              fromX: Math.max(bx, Math.min(bx + bw, tx)),
              fromY: Math.max(by, Math.min(by + bh, ty)),
              toX: tx,
              toY: ty
            }
          }
        } else {
          continue
        }

        if (leader) {
          ctx.strokeStyle = BADGE_BORDER_LIGHT
          ctx.lineWidth = 3
          ctx.beginPath()
          ctx.moveTo(leader.fromX, leader.fromY)
          ctx.lineTo(leader.toX, leader.toY)
          ctx.stroke()

          ctx.strokeStyle = fillBg
          ctx.lineWidth = 1.5
          ctx.beginPath()
          ctx.moveTo(leader.fromX, leader.fromY)
          ctx.lineTo(leader.toX, leader.toY)
          ctx.stroke()

          ctx.fillStyle = fillBg
          ctx.beginPath()
          ctx.arc(leader.toX, leader.toY, 2.2, 0, Math.PI * 2)
          ctx.fill()
        }

        drawRoundedPillPath(ctx, bx, by, bw, bh, 5)
        ctx.fillStyle = fillBg
        ctx.fill()
        ctx.strokeStyle = BADGE_BORDER_LIGHT
        ctx.lineWidth = 1.5
        ctx.stroke()

        ctx.fillStyle = BADGE_TEXT_COLOR
        ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5)
        drawnCount += 1
      }
    } finally {
      ctx.restore()
    }

    const mime = options.type ?? 'image/png'
    const dataUrl = surface.toDataURL(mime, options.quality)
    const blob = await surface.toBlob(mime, options.quality)
    return {
      blob,
      dataUrl,
      width: outW,
      height: outH,
      markCount: drawnCount
    }
  } finally {
    surface?.dispose()
    surface = null
  }
}
