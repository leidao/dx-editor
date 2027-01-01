export const DEFAULT_MAX_LAYER_PIXELS = 8_300_000
export const MIN_LAYER_DPR = 0.25

export interface LayerDprOptions {
  maxPixels?: number | (() => number)
  maxDpr?: number | (() => number)
}

/**
 * 按物理像素总面积预算与可选单层 DPR 上限计算画布有效 DPR：
 * - 390×844 @ DPR=3 (2.96M <= 8.3M) -> 跑满原生 3.0x
 * - 1440×900 @ DPR=2 (5.18M <= 8.3M) -> 跑满原生 2.0x
 * - 4K / 超宽高分屏按 sqrt(maxPixels / (w * h)) 平滑封顶，防止单层显存暴涨与掉帧
 */
export function computeLayerDpr(
  cssWidth: number,
  cssHeight: number,
  deviceDpr: number,
  options: LayerDprOptions = {}
): number {
  const raw = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1
  const rawCap = typeof options.maxDpr === 'function' ? options.maxDpr() : options.maxDpr
  const effectiveMax =
    typeof rawCap === 'number' && Number.isFinite(rawCap) && rawCap > 0
      ? Math.min(raw, rawCap)
      : raw
  const minFloor = Math.min(MIN_LAYER_DPR, effectiveMax)
  let dpr = effectiveMax

  const rawBudget =
    options.maxPixels === undefined
      ? DEFAULT_MAX_LAYER_PIXELS
      : typeof options.maxPixels === 'function'
        ? options.maxPixels()
        : options.maxPixels

  const w = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 0
  const h = Number.isFinite(cssHeight) && cssHeight > 0 ? cssHeight : 0
  if (w > 0 && h > 0 && typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0) {
    const area = w * h
    if (!Number.isFinite(area)) {
      dpr = minFloor
    } else {
      const areaCap = Math.sqrt(rawBudget / area)
      dpr = Number.isFinite(areaCap) && areaCap > 0 ? Math.min(dpr, areaCap) : minFloor
    }
  }
  return Math.min(effectiveMax, Math.max(minFloor, dpr))
}
