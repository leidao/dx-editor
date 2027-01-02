import type { Bounds } from '../math/Bounds'
import {
  computeVisualOverflowPad,
  computeVisualOverflowPhysicalPx,
  type VisualOverflowNode
} from '../objects/ObjectUtils'
import type { PixelRect, WorldRect } from './LodPolicy'

export const MAX_DIRTY_RECT_COUNT = 8
export const MAX_DIRTY_VIEWPORT_AREA_RATIO = 0.35
const MERGE_TOUCH_TOLERANCE_PX = 2

export type DirtyTrackableNode = VisualOverflowNode & {
  readonly tag: string
  readonly enableCamera: boolean
  readonly isEnableCamera: boolean
  readonly bounds: Bounds
}

export interface DirtyFrameContext {
  readonly zoom: number
  readonly cameraX: number
  readonly cameraY: number
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly bitmapWidth: number
  readonly bitmapHeight: number
  readonly dpr: number
  readonly interactive: boolean
  readonly themeVersion: number
  readonly hasFullFrameDecorator: boolean
}

export type DirtyFallbackReason =
  | 'none'
  | 'initial'
  | 'forced'
  | 'unattributed'
  | 'camera_or_viewport'
  | 'interactive'
  | 'full_frame_decorator'
  | 'cross_screen_effect'
  | 'rect_count_exceeded'
  | 'area_ratio_exceeded'

export interface DirtyFramePlan {
  readonly fullRedraw: boolean
  readonly reason: DirtyFallbackReason
  readonly physicalRects: readonly PixelRect[] | null
  readonly worldRects: readonly WorldRect[] | null
  readonly maxOverflowWorld: number
}

function isEffectiveVisible(node: DirtyTrackableNode): boolean {
  let cur: any = node
  while (cur && cur.tag !== 'Scene') {
    if (!cur.visible) return false
    cur = cur.parent
  }
  return Boolean(cur && cur.tag === 'Scene')
}

/** 按物理位图像素外扩量将世界包围盒向外对齐至整数物理像素边界（floor/ceil） */
export function snapWorldBoundsWithPhysicalPad(
  worldBounds: WorldRect,
  padPhysPx: number,
  ctx: Pick<DirtyFrameContext, 'zoom' | 'cameraX' | 'cameraY' | 'dpr' | 'bitmapWidth' | 'bitmapHeight'>,
  isCameraBound = true
): PixelRect | null {
  if (
    !Number.isFinite(worldBounds.minX) || !Number.isFinite(worldBounds.minY) ||
    !Number.isFinite(worldBounds.maxX) || !Number.isFinite(worldBounds.maxY) ||
    worldBounds.minX > worldBounds.maxX || worldBounds.minY > worldBounds.maxY
  ) {
    return null
  }
  const dpr = ctx.dpr > 0 ? ctx.dpr : 1
  const zoom = isCameraBound ? ctx.zoom : 1
  const camX = isCameraBound ? ctx.cameraX : 0
  const camY = isCameraBound ? ctx.cameraY : 0
  const pad = Math.max(0, Number(padPhysPx) || 0)

  const minX = Math.max(0, Math.floor((worldBounds.minX * zoom - camX) * dpr - pad))
  const minY = Math.max(0, Math.floor((worldBounds.minY * zoom - camY) * dpr - pad))
  const maxX = Math.min(ctx.bitmapWidth, Math.ceil((worldBounds.maxX * zoom - camX) * dpr + pad))
  const maxY = Math.min(ctx.bitmapHeight, Math.ceil((worldBounds.maxY * zoom - camY) * dpr + pad))
  return maxX > minX && maxY > minY ? { minX, minY, maxX, maxY } : null
}

/** 世界坐标按 CSS 像素外扩后严格向外对齐物理像素整数边界（floor/ceil） */
export function snapWorldBoundsToPhysicalRect(
  worldBounds: WorldRect,
  padCssPx: number,
  ctx: Pick<DirtyFrameContext, 'zoom' | 'cameraX' | 'cameraY' | 'dpr' | 'bitmapWidth' | 'bitmapHeight'>,
  isCameraBound = true
): PixelRect | null {
  const dpr = ctx.dpr > 0 ? ctx.dpr : 1
  return snapWorldBoundsWithPhysicalPad(worldBounds, (Number(padCssPx) || 0) * dpr, ctx, isCameraBound)
}

export function physicalRectToWorldRect(
  rect: PixelRect,
  ctx: Pick<DirtyFrameContext, 'zoom' | 'cameraX' | 'cameraY' | 'dpr'>
): WorldRect {
  const dpr = ctx.dpr > 0 ? ctx.dpr : 1, zoom = ctx.zoom > 0 ? ctx.zoom : 1
  return {
    minX: (rect.minX / dpr + ctx.cameraX) / zoom,
    minY: (rect.minY / dpr + ctx.cameraY) / zoom,
    maxX: (rect.maxX / dpr + ctx.cameraX) / zoom,
    maxY: (rect.maxY / dpr + ctx.cameraY) / zoom
  }
}

function mergeOverlappingPhysicalRects(input: PixelRect[]): PixelRect[] {
  if (input.length <= 1) return input
  const rects = input.map(r => ({ ...r }))
  let merged = true
  while (merged && rects.length > 1) {
    merged = false
    for (let i = 0; i < rects.length && !merged; i++) {
      const a = rects[i]
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j]
        if (
          a.maxX + MERGE_TOUCH_TOLERANCE_PX < b.minX ||
          b.maxX + MERGE_TOUCH_TOLERANCE_PX < a.minX ||
          a.maxY + MERGE_TOUCH_TOLERANCE_PX < b.minY ||
          b.maxY + MERGE_TOUCH_TOLERANCE_PX < a.minY
        ) {
          continue
        }
        const uMinX = Math.min(a.minX, b.minX), uMinY = Math.min(a.minY, b.minY)
        const uMaxX = Math.max(a.maxX, b.maxX), uMaxY = Math.max(a.maxY, b.maxY)
        const areaSum = (a.maxX - a.minX) * (a.maxY - a.minY) + (b.maxX - b.minX) * (b.maxY - b.minY)
        if ((uMaxX - uMinX) * (uMaxY - uMinY) <= areaSum * 1.4 + 2048) {
          rects[i] = { minX: uMinX, minY: uMinY, maxX: uMaxX, maxY: uMaxY }
          rects.splice(j, 1)
          merged = true
          break
        }
      }
    }
  }
  return rects
}

export class DirtyRectTracker {
  private readonly lastPaintedRects = new Map<DirtyTrackableNode, PixelRect>()
  private readonly pendingNodes = new Set<DirtyTrackableNode>()
  private readonly orphanRects: PixelRect[] = []
  private hasValidFrame = false
  private forceFull = true
  private crossScreenEffect = false
  private maxOverflowWorld = 24
  private lastZoom = NaN
  private lastCamX = NaN
  private lastCamY = NaN
  private lastBitmapW = 0
  private lastBitmapH = 0
  private lastDpr = NaN
  private lastThemeVer = -1

  get hasPendingDirty(): boolean {
    return this.forceFull || this.crossScreenEffect || this.pendingNodes.size > 0 || this.orphanRects.length > 0
  }

  /** 只读核对当前相机/尺寸/DPR/主题版本快照是否与上次有效帧一致且不存在挂起脏态 */
  isCleanForState(
    ctx: Pick<
      DirtyFrameContext,
      'zoom' | 'cameraX' | 'cameraY' | 'bitmapWidth' | 'bitmapHeight' | 'dpr' | 'themeVersion'
    >
  ): boolean {
    if (!this.hasValidFrame || this.hasPendingDirty) return false
    return (
      ctx.zoom === this.lastZoom &&
      ctx.cameraX === this.lastCamX &&
      ctx.cameraY === this.lastCamY &&
      ctx.bitmapWidth === this.lastBitmapW &&
      ctx.bitmapHeight === this.lastBitmapH &&
      ctx.dpr === this.lastDpr &&
      ctx.themeVersion === this.lastThemeVer
    )
  }

  markFullRedraw(): void { this.forceFull = true }
  markCrossScreenEffect(): void { this.crossScreenEffect = true }

  markNodeDirty(node: DirtyTrackableNode | null | undefined): void {
    if (!node || node.tag === 'Scene') return
    if (node.tag === 'Group') {
      const ch = node.children as readonly DirtyTrackableNode[] | undefined
      if (Array.isArray(ch)) for (let i = 0; i < ch.length; i++) this.markNodeDirty(ch[i])
      return
    }
    this.pendingNodes.add(node)
  }

  markNodeRemoved(node: DirtyTrackableNode | null | undefined): void {
    if (!node || node.tag === 'Scene') return
    const oldRect = this.lastPaintedRects.get(node)
    if (oldRect) {
      this.orphanRects.push(oldRect)
      this.lastPaintedRects.delete(node)
    }
    this.pendingNodes.delete(node)
    const ch = node.children as readonly DirtyTrackableNode[] | undefined
    if (Array.isArray(ch)) for (let i = 0; i < ch.length; i++) this.markNodeRemoved(ch[i])
  }

  private computeNodePhysicalRect(node: DirtyTrackableNode, ctx: DirtyFrameContext): PixelRect | null {
    if (!isEffectiveVisible(node)) return null
    const b = node.bounds, isCam = node.isEnableCamera
    const zoom = isCam && ctx.zoom > 0 ? ctx.zoom : 1
    const dpr = ctx.dpr > 0 ? ctx.dpr : 1
    const padPhys = computeVisualOverflowPhysicalPx(node, zoom, dpr)
    const effScale = zoom * dpr
    const worldPad = computeVisualOverflowPad(node, effScale < 1 ? 1 / effScale : 1)
    if (worldPad + 4 > this.maxOverflowWorld) this.maxOverflowWorld = worldPad + 4
    return snapWorldBoundsWithPhysicalPad({ minX: b.min.x, minY: b.min.y, maxX: b.max.x, maxY: b.max.y }, padPhys, ctx, isCam)
  }

  private fallbackPlan(ctx: DirtyFrameContext, reason: DirtyFallbackReason, clearPainted = false): DirtyFramePlan {
    this.commitCameraSnapshot(ctx)
    this.pendingNodes.clear()
    this.orphanRects.length = 0
    this.forceFull = false
    this.crossScreenEffect = false
    if (clearPainted) this.lastPaintedRects.clear()
    return { fullRedraw: true, reason, physicalRects: null, worldRects: null, maxOverflowWorld: this.maxOverflowWorld }
  }

  beginFrame(ctx: DirtyFrameContext): DirtyFramePlan {
    const cameraChanged =
      ctx.zoom !== this.lastZoom || ctx.cameraX !== this.lastCamX || ctx.cameraY !== this.lastCamY ||
      ctx.bitmapWidth !== this.lastBitmapW || ctx.bitmapHeight !== this.lastBitmapH ||
      ctx.dpr !== this.lastDpr || ctx.themeVersion !== this.lastThemeVer
    const viewportArea = ctx.bitmapWidth * ctx.bitmapHeight

    if (!this.hasValidFrame) return this.fallbackPlan(ctx, 'initial', cameraChanged)
    if (ctx.interactive) return this.fallbackPlan(ctx, 'interactive', cameraChanged)
    if (cameraChanged || viewportArea <= 0) return this.fallbackPlan(ctx, 'camera_or_viewport', true)
    if (ctx.hasFullFrameDecorator) return this.fallbackPlan(ctx, 'full_frame_decorator')
    if (this.crossScreenEffect) return this.fallbackPlan(ctx, 'cross_screen_effect')
    if (this.forceFull) return this.fallbackPlan(ctx, 'forced')
    if (this.pendingNodes.size === 0 && this.orphanRects.length === 0) return this.fallbackPlan(ctx, 'unattributed')

    const rawRects: PixelRect[] = [...this.orphanRects]
    this.orphanRects.length = 0
    for (const node of this.pendingNodes) {
      const oldRect = this.lastPaintedRects.get(node)
      if (oldRect) rawRects.push(oldRect)
      const newRect = this.computeNodePhysicalRect(node, ctx)
      if (newRect) {
        rawRects.push(newRect)
        this.lastPaintedRects.set(node, newRect)
      } else {
        this.lastPaintedRects.delete(node)
      }
    }
    this.pendingNodes.clear()

    const merged = mergeOverlappingPhysicalRects(rawRects)
    if (merged.length > MAX_DIRTY_RECT_COUNT) return this.fallbackPlan(ctx, 'rect_count_exceeded')

    let dirtyArea = 0
    for (let i = 0; i < merged.length; i++) {
      dirtyArea += (merged[i].maxX - merged[i].minX) * (merged[i].maxY - merged[i].minY)
    }
    if (dirtyArea > viewportArea * MAX_DIRTY_VIEWPORT_AREA_RATIO) return this.fallbackPlan(ctx, 'area_ratio_exceeded')

    this.commitCameraSnapshot(ctx)
    return {
      fullRedraw: false,
      reason: 'none',
      physicalRects: merged,
      worldRects: merged.map(r => physicalRectToWorldRect(r, ctx)),
      maxOverflowWorld: this.maxOverflowWorld
    }
  }

  recordPaintedNode(node: DirtyTrackableNode, ctx: DirtyFrameContext): void {
    if (node.tag === 'Scene' || node.tag === 'Group') return
    const rect = this.computeNodePhysicalRect(node, ctx)
    if (rect) this.lastPaintedRects.set(node, rect); else this.lastPaintedRects.delete(node)
  }

  endFullFrame(): void { this.hasValidFrame = true }

  clear(): void {
    this.lastPaintedRects.clear()
    this.pendingNodes.clear()
    this.orphanRects.length = 0
    this.hasValidFrame = false
    this.forceFull = true
    this.crossScreenEffect = false
  }

  private commitCameraSnapshot(ctx: DirtyFrameContext): void {
    this.lastZoom = ctx.zoom; this.lastCamX = ctx.cameraX; this.lastCamY = ctx.cameraY
    this.lastBitmapW = ctx.bitmapWidth; this.lastBitmapH = ctx.bitmapHeight
    this.lastDpr = ctx.dpr; this.lastThemeVer = ctx.themeVersion
  }
}
