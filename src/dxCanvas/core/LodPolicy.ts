export type LodLevel = 0 | 1 | 2

export interface WorldRect {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export interface PixelRect {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

export interface RenderPassState {
  zoom: number
  dpr: number
  interactive: boolean
  lod: LodLevel
  dirtyWorldRects: readonly WorldRect[] | null
}

export const LOD_THRESHOLDS = {
  lod0MinZoom: 0.45,
  lod1MinZoom: 0.15,
  lod1MinTextPx: 7,
  lod2MinTextPx: 10,
  lod2MinImagePx: 6
} as const

/**
 * 3 档细节层次（LOD）判定策略：
 * - LOD 0（zoom >= 0.45 且非连续手势交互中）：阴影、外发光、文字、表格、跨线跳弧全开；
 * - LOD 1（0.15 <= zoom < 0.45 或连续平移/缩放手势中）：关阴影/发光，跳过 < 7px 文字与表格文字，导线直连跳弧；
 * - LOD 2（zoom < 0.15 鸟瞰态）：屏幕尺寸 < 6px 的设备图像改画语义色块，跳过 < 10px 文字，主干母线与带电线路保持原色清晰。
 */
export function resolveLodLevel(zoom: number, interactive = false): LodLevel {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  if (safeZoom < LOD_THRESHOLDS.lod1MinZoom) return 2
  if (safeZoom < LOD_THRESHOLDS.lod0MinZoom || interactive) return 1
  return 0
}

export function shouldSkipShadowForLod(lod: LodLevel): boolean {
  return lod >= 1
}

export function shouldSkipJumpArcsForLod(lod: LodLevel): boolean {
  return lod >= 1
}

export function minTextPxForLod(lod: LodLevel): number {
  if (lod === 2) return LOD_THRESHOLDS.lod2MinTextPx
  if (lod === 1) return LOD_THRESHOLDS.lod1MinTextPx
  return 0
}

export function shouldSkipTextForLod(lod: LodLevel, screenFontPx: number): boolean {
  if (lod === 0) return false
  if (!Number.isFinite(screenFontPx) || screenFontPx <= 0) return true
  return screenFontPx < minTextPxForLod(lod)
}

export function shouldReplaceImageWithBlockForLod(
  lod: LodLevel,
  screenWidthPx: number,
  screenHeightPx: number
): boolean {
  if (lod < 2) return false
  const maxDim = Math.max(Math.abs(screenWidthPx) || 0, Math.abs(screenHeightPx) || 0)
  return maxDim < LOD_THRESHOLDS.lod2MinImagePx
}

export function createDefaultRenderPassState(zoom = 1, dpr = 1): RenderPassState {
  return {
    zoom,
    dpr,
    interactive: false,
    lod: resolveLodLevel(zoom, false),
    dirtyWorldRects: null
  }
}

export function intersectsAnyWorldRect(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  rects: readonly WorldRect[]
): boolean {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    if (maxX >= r.minX && minX <= r.maxX && maxY >= r.minY && minY <= r.maxY) {
      return true
    }
  }
  return false
}
