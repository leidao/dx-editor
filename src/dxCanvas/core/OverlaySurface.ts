import { getDprScale } from '../utils'
import { computeLayerDpr, DEFAULT_MAX_LAYER_PIXELS } from './LayerDpr'

/**
 * 按需双层表面模式：
 * - `false`（默认）：纯单画布模式，0 额外 DOM 节点、0 离屏缓存开销；
 * - `true`：在容器内挂载独立前景动效 `<canvas>`（支持 `overlayMaxDpr` 独立封顶 DPR）；
 * - `'composite'`：DOM 保持单 `<canvas>`，内部维护离屏静态底图缓存，使相机静止且仅前景动效刷新时底图 0 重绘。
 */
export type OverlayMode = boolean | 'composite'

function createCanvasElement(): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null
  }
  return document.createElement('canvas')
}

export class OverlaySurface {
  private _mode: OverlayMode = false
  private _overlayMaxDpr?: number | (() => number)
  private _domCanvas: HTMLCanvasElement | null = null
  private _domCtx: CanvasRenderingContext2D | null = null
  private _baseCacheCanvas: HTMLCanvasElement | null = null
  private _baseCacheCtx: CanvasRenderingContext2D | null = null
  private _baseCacheValid = false
  private _dpr = 1
  private _cssWidth = 0
  private _cssHeight = 0

  get mode(): OverlayMode {
    return this._mode
  }

  get enabled(): boolean {
    return this._mode !== false
  }

  get canvas(): HTMLCanvasElement | null {
    return this._domCanvas
  }

  get ctx(): CanvasRenderingContext2D | null {
    return this._domCtx
  }

  get dpr(): number {
    return this._dpr
  }

  get baseCacheCanvas(): HTMLCanvasElement | null {
    return this._baseCacheCanvas
  }

  get baseCacheCtx(): CanvasRenderingContext2D | null {
    return this._baseCacheCtx
  }

  get baseCacheValid(): boolean {
    return this._baseCacheValid
  }

  invalidateBaseCache(): void {
    this._baseCacheValid = false
  }

  markBaseCacheValid(): void {
    if (
      this._mode === 'composite' &&
      this._baseCacheCanvas &&
      this._baseCacheCtx &&
      this._baseCacheCanvas.width > 0 &&
      this._baseCacheCanvas.height > 0
    ) {
      this._baseCacheValid = true
    }
  }

  setMaxDpr(maxDpr?: number | (() => number)): void {
    this._overlayMaxDpr = maxDpr
  }

  configure(
    mode: OverlayMode,
    container: HTMLDivElement | undefined,
    width: number,
    height: number,
    baseDpr: number,
    maxPixels: number | (() => number) = DEFAULT_MAX_LAYER_PIXELS,
    overlayMaxDpr?: number | (() => number)
  ): void {
    if (overlayMaxDpr !== undefined) this._overlayMaxDpr = overlayMaxDpr
    if (this._mode !== mode) {
      this.releaseDomOverlay()
      this.releaseBaseCache()
      this._mode = mode
    }
    this.syncSize(container, width, height, baseDpr, maxPixels)
  }

  syncSize(
    container: HTMLDivElement | undefined,
    width: number,
    height: number,
    baseDpr: number,
    maxPixels: number | (() => number) = DEFAULT_MAX_LAYER_PIXELS
  ): void {
    this._cssWidth = width
    this._cssHeight = height

    if (this._mode === false) {
      this._dpr = baseDpr > 0 ? baseDpr : 1
      return
    }

    if (this._mode === true) {
      if (!this._domCanvas && container) {
        const el = createCanvasElement()
        if (el) {
          el.style.position = 'absolute'
          el.style.left = '0px'
          el.style.top = '0px'
          el.style.pointerEvents = 'none'
          el.setAttribute?.('aria-hidden', 'true')
          container.appendChild(el)
          this._domCanvas = el
          this._domCtx = el.getContext('2d') as CanvasRenderingContext2D | null
        }
      }

      const rawDeviceDpr = getDprScale()
      const computedOverlayDpr =
        width > 0 && height > 0
          ? computeLayerDpr(width, height, rawDeviceDpr, {
              maxDpr: this._overlayMaxDpr,
              maxPixels
            })
          : baseDpr
      const cappedDpr =
        this._overlayMaxDpr !== undefined
          ? Math.min(baseDpr > 0 ? baseDpr : computedOverlayDpr, computedOverlayDpr)
          : baseDpr > 0
            ? baseDpr
            : computedOverlayDpr
      this._dpr = cappedDpr > 0 ? cappedDpr : 1

      if (this._domCanvas) {
        this._domCanvas.style.width = width + 'px'
        this._domCanvas.style.height = height + 'px'
        const bw = Math.trunc(width * this._dpr)
        const bh = Math.trunc(height * this._dpr)
        if (this._domCanvas.width !== bw) this._domCanvas.width = bw
        if (this._domCanvas.height !== bh) this._domCanvas.height = bh
      }
      return
    }

    // composite 模式：DOM 保持单 canvas，内部维护与底图同物理像素尺寸的离屏缓存画布
    this._dpr = baseDpr > 0 ? baseDpr : 1
    if (!this._baseCacheCanvas) {
      const el = createCanvasElement()
      if (el) {
        this._baseCacheCanvas = el
        this._baseCacheCtx = el.getContext('2d') as CanvasRenderingContext2D | null
        this._baseCacheValid = false
      }
    }
    if (this._baseCacheCanvas) {
      const bw = Math.trunc(width * this._dpr)
      const bh = Math.trunc(height * this._dpr)
      if (this._baseCacheCanvas.width !== bw || this._baseCacheCanvas.height !== bh) {
        this._baseCacheCanvas.width = bw
        this._baseCacheCanvas.height = bh
        this._baseCacheValid = false
      }
    }
  }

  clearOverlay(): void {
    if (this._mode === true && this._domCanvas && this._domCtx) {
      this._domCtx.clearRect(0, 0, this._domCanvas.width, this._domCanvas.height)
    }
  }

  blitBaseCacheTo(targetCtx: CanvasRenderingContext2D, bitmapW: number, bitmapH: number): boolean {
    if (
      this._mode !== 'composite' ||
      !this._baseCacheValid ||
      !this._baseCacheCanvas ||
      bitmapW <= 0 ||
      bitmapH <= 0
    ) {
      return false
    }
    if (this._baseCacheCanvas.width === bitmapW && this._baseCacheCanvas.height === bitmapH) {
      targetCtx.drawImage(this._baseCacheCanvas, 0, 0)
    } else {
      targetCtx.drawImage(this._baseCacheCanvas, 0, 0, bitmapW, bitmapH)
    }
    return true
  }

  get viewPort() {
    const bw =
      this._mode === true && this._domCanvas
        ? this._domCanvas.width
        : Math.trunc(this._cssWidth * this._dpr)
    const bh =
      this._mode === true && this._domCanvas
        ? this._domCanvas.height
        : Math.trunc(this._cssHeight * this._dpr)
    return {
      width: bw,
      height: bh,
      viewportWidth: this._cssWidth,
      viewportHeight: this._cssHeight
    }
  }

  private releaseDomOverlay(): void {
    if (this._domCanvas) {
      if (this._domCtx) {
        try {
          this._domCtx.clearRect(0, 0, this._domCanvas.width, this._domCanvas.height)
        } catch {
          // ignore
        }
      }
      this._domCanvas.width = 0
      this._domCanvas.height = 0
      this._domCanvas.remove?.()
      this._domCanvas = null
      this._domCtx = null
    }
  }

  private releaseBaseCache(): void {
    this._baseCacheValid = false
    if (this._baseCacheCanvas) {
      this._baseCacheCanvas.width = 0
      this._baseCacheCanvas.height = 0
      this._baseCacheCanvas = null
      this._baseCacheCtx = null
    }
  }

  destroy(): void {
    this.releaseDomOverlay()
    this.releaseBaseCache()
    this._mode = false
  }
}
