export type RenderSurfaceBackend = 'offscreen' | 'dom' | 'headless'

export interface RenderSurfaceOptions {
  alpha?: boolean
  willReadFrequently?: boolean
  preferDom?: boolean
}

export interface RenderSurface {
  readonly backend: RenderSurfaceBackend
  readonly width: number
  readonly height: number
  readonly ctx: CanvasRenderingContext2D
  readonly imageSource: CanvasImageSource | null
  readonly isDisposed: boolean
  toBlob(type?: string, quality?: number): Promise<Blob>
  toDataURL(type?: string, quality?: number): string
  resize(width: number, height: number): void
  dispose(): void
}

const EMPTY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQIW2NgAAIAAAUAAR4f7BQAAAAASUVORK5CYII='
const EMPTY_PNG_DATA_URL = `data:image/png;base64,${EMPTY_PNG_BASE64}`

function clampSide(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(1, Math.trunc(value))
}

function decodeBase64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof atob === 'function') {
    const bin = atob(b64)
    const out = new Uint8Array(new ArrayBuffer(bin.length))
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  }
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '')
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = table.indexOf(clean[i])
    const c1 = table.indexOf(clean[i + 1])
    const c2 = i + 2 < clean.length ? table.indexOf(clean[i + 2]) : -1
    const c3 = i + 3 < clean.length ? table.indexOf(clean[i + 3]) : -1
    const n = (c0 << 18) | (Math.max(0, c1) << 12) | (Math.max(0, c2) << 6) | Math.max(0, c3)
    bytes.push((n >> 16) & 255)
    if (c2 >= 0) bytes.push((n >> 8) & 255)
    if (c3 >= 0) bytes.push(n & 255)
  }
  const out = new Uint8Array(new ArrayBuffer(bytes.length))
  out.set(bytes)
  return out
}

function blobFromDataUrl(dataUrl: string, fallbackType: string): Blob {
  const comma = dataUrl.indexOf(',')
  if (comma > 0) {
    const meta = dataUrl.slice(0, comma)
    const body = dataUrl.slice(comma + 1)
    const mimeMatch = /^data:([^;,]+)/.exec(meta)
    const mime = mimeMatch ? mimeMatch[1] : fallbackType
    if (meta.includes(';base64')) {
      return new Blob([decodeBase64Bytes(body)], { type: mime })
    }
    return new Blob([decodeURIComponent(body)], { type: mime })
  }
  return new Blob([decodeBase64Bytes(EMPTY_PNG_BASE64)], { type: fallbackType })
}

function parseFontPx(font: string): number {
  const match = /(\d+(?:\.\d+)?)px/i.exec(font)
  const size = match ? Number(match[1]) : 12
  return Number.isFinite(size) && size > 0 ? size : 12
}

function createHeadlessContext(getSize: () => { width: number; height: number }): CanvasRenderingContext2D {
  const noop = () => {}
  let dash: number[] = []
  const ctx = {
    font: '12px sans-serif',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    shadowColor: 'rgba(0, 0, 0, 0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    textAlign: 'start',
    textBaseline: 'alphabetic',
    get canvas() {
      const s = getSize()
      return { width: s.width, height: s.height }
    },
    save: noop,
    restore: noop,
    scale: noop,
    rotate: noop,
    translate: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    isPointInPath: () => false,
    isPointInStroke: () => false,
    fillText: noop,
    strokeText: noop,
    drawImage: noop,
    setLineDash(segments: number[]) {
      dash = Array.isArray(segments) ? [...segments] : []
    },
    getLineDash() {
      return [...dash]
    },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    createPattern: () => null,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      width: Math.max(1, Math.trunc(w)),
      height: Math.max(1, Math.trunc(h)),
      data: new Uint8ClampedArray(Math.max(1, Math.trunc(w)) * Math.max(1, Math.trunc(h)) * 4)
    }),
    putImageData: noop,
    measureText(text: string): TextMetrics {
      const px = parseFontPx(String(ctx.font || '12px sans-serif'))
      let width = 0
      for (const ch of Array.from(String(text ?? ''))) {
        width += (ch.codePointAt(0) ?? 0) > 255 ? px : px * 0.6
      }
      return {
        width,
        actualBoundingBoxAscent: px * 0.78,
        actualBoundingBoxDescent: px * 0.22,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: width,
        fontBoundingBoxAscent: px * 0.8,
        fontBoundingBoxDescent: px * 0.2,
        emHeightAscent: px * 0.8,
        emHeightDescent: px * 0.2,
        hangingBaseline: px * 0.65,
        alphabeticBaseline: 0,
        ideographicBaseline: -px * 0.2
      } as TextMetrics
    }
  }
  return ctx as unknown as CanvasRenderingContext2D
}

/**
 * 离屏渲染表面工厂：
 * 1) 优先选用具备 `fillText` 的 `OffscreenCanvas`；
 * 2) 不支持时透明降级为内存 `HTMLCanvasElement`；
 * 3) 无 DOM 的纯 Node 环境透明降级为纯数学测量表面（0 `ReferenceError`）。
 */
export function createRenderSurface(
  width: number,
  height: number,
  options: RenderSurfaceOptions = {}
): RenderSurface {
  let w = clampSide(width)
  let h = clampSide(height)
  let disposed = false
  const ctxAttrs: CanvasRenderingContext2DSettings = {
    alpha: options.alpha ?? true,
    ...(options.willReadFrequently !== undefined ? { willReadFrequently: options.willReadFrequently } : {})
  }

  if (!options.preferDom && typeof OffscreenCanvas === 'function') {
    try {
      let offscreen: OffscreenCanvas | null = new OffscreenCanvas(w, h)
      const offCtx = offscreen.getContext('2d', ctxAttrs) as unknown as CanvasRenderingContext2D | null
      if (offCtx && typeof offCtx.fillText === 'function') {
        return {
          backend: 'offscreen',
          get width() { return disposed ? 0 : w },
          get height() { return disposed ? 0 : h },
          get isDisposed() { return disposed },
          ctx: offCtx,
          get imageSource() { return disposed ? null : (offscreen as unknown as CanvasImageSource) },
          async toBlob(type = 'image/png', quality?: number): Promise<Blob> {
            if (disposed || !offscreen) throw new Error('RenderSurface is disposed')
            if (typeof offscreen.convertToBlob === 'function') {
              return await offscreen.convertToBlob({ type, quality })
            }
            return blobFromDataUrl(EMPTY_PNG_DATA_URL, type)
          },
          toDataURL(type = 'image/png', quality?: number): string {
            if (disposed || !offscreen) return EMPTY_PNG_DATA_URL
            const maybeToDataUrl = (offscreen as unknown as { toDataURL?: (t?: string, q?: number) => string }).toDataURL
            if (typeof maybeToDataUrl === 'function') {
              return maybeToDataUrl.call(offscreen, type, quality)
            }
            if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
              const bridge = document.createElement('canvas')
              bridge.width = w
              bridge.height = h
              try {
                const bctx = bridge.getContext('2d')
                bctx?.drawImage(offscreen as unknown as CanvasImageSource, 0, 0)
                if (typeof bridge.toDataURL === 'function') return bridge.toDataURL(type, quality)
              } finally {
                bridge.width = 0
                bridge.height = 0
              }
            }
            return EMPTY_PNG_DATA_URL
          },
          resize(nextW: number, nextH: number): void {
            if (disposed || !offscreen) return
            w = clampSide(nextW)
            h = clampSide(nextH)
            offscreen.width = w
            offscreen.height = h
          },
          dispose(): void {
            if (disposed) return
            disposed = true
            if (offscreen) {
              offscreen.width = 0
              offscreen.height = 0
              offscreen = null
            }
          }
        }
      }
      offscreen.width = 0
      offscreen.height = 0
      offscreen = null
    } catch {
      // 透明回退至 DOM HTMLCanvasElement 或无头测量表面
    }
  }

  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const el = document.createElement('canvas')
    if (el) {
      el.width = w
      el.height = h
      const domCtx = typeof el.getContext === 'function' ? el.getContext('2d', ctxAttrs) : null
      if (domCtx) {
        let canvasEl: HTMLCanvasElement | null = el
        return {
          backend: 'dom',
          get width() { return disposed ? 0 : w },
          get height() { return disposed ? 0 : h },
          get isDisposed() { return disposed },
          ctx: domCtx,
          get imageSource() { return disposed ? null : canvasEl },
          async toBlob(type = 'image/png', quality?: number): Promise<Blob> {
            if (disposed || !canvasEl) throw new Error('RenderSurface is disposed')
            const target = canvasEl
            if (typeof target.toBlob === 'function') {
              return await new Promise<Blob>((resolve, reject) => {
                target.toBlob(
                  blob => (blob ? resolve(blob) : reject(new Error('Canvas toBlob returned null'))),
                  type,
                  quality
                )
              })
            }
            if (typeof target.toDataURL === 'function') {
              return blobFromDataUrl(target.toDataURL(type, quality), type)
            }
            return blobFromDataUrl(EMPTY_PNG_DATA_URL, type)
          },
          toDataURL(type = 'image/png', quality?: number): string {
            if (disposed || !canvasEl) return EMPTY_PNG_DATA_URL
            return typeof canvasEl.toDataURL === 'function'
              ? canvasEl.toDataURL(type, quality)
              : EMPTY_PNG_DATA_URL
          },
          resize(nextW: number, nextH: number): void {
            if (disposed || !canvasEl) return
            w = clampSide(nextW)
            h = clampSide(nextH)
            canvasEl.width = w
            canvasEl.height = h
          },
          dispose(): void {
            if (disposed) return
            disposed = true
            if (canvasEl) {
              canvasEl.width = 0
              canvasEl.height = 0
              canvasEl = null
            }
          }
        }
      }
    }
  }

  const headlessCtx = createHeadlessContext(() => ({ width: disposed ? 0 : w, height: disposed ? 0 : h }))
  return {
    backend: 'headless',
    get width() { return disposed ? 0 : w },
    get height() { return disposed ? 0 : h },
    get isDisposed() { return disposed },
    ctx: headlessCtx,
    get imageSource() { return null },
    async toBlob(type = 'image/png'): Promise<Blob> {
      if (disposed) throw new Error('RenderSurface is disposed')
      return blobFromDataUrl(EMPTY_PNG_DATA_URL, type)
    },
    toDataURL(): string {
      return EMPTY_PNG_DATA_URL
    },
    resize(nextW: number, nextH: number): void {
      if (disposed) return
      w = clampSide(nextW)
      h = clampSide(nextH)
    },
    dispose(): void {
      disposed = true
    }
  }
}
