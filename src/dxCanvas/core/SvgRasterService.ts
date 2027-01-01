import type { ThemePaletteService } from './ThemePaletteService'

export const MAX_SVG_RASTER_CACHE = 64
export const RUNTIME_SVG_RASTER_CACHE_LIMIT = 96
export const MAX_SVG_RASTER_PIXELS = 36_000_000
export const MAX_SVG_RASTER_SIDE = 2048
export const SVG_RASTER_IDLE_MS = 120
export const SVG_RASTER_RETRY_COOLDOWN_MS = 10_000
export const SVG_HIDPI_SCALE_THRESHOLD = 1.25

const svgRasterCache = new Map<string, HTMLCanvasElement>()
const themedSvgVectorCache = new Map<string, { uri: string; image: HTMLImageElement | null }>()
const failedSvgRasterKeys = new Map<string, number>()
const MAX_SVG_VECTOR_CACHE = 512

function isSvgRasterKeyCoolingDown(cacheKey: string, now = Date.now()): boolean {
  const until = failedSvgRasterKeys.get(cacheKey)
  if (until === undefined) return false
  if (now < until) return true
  failedSvgRasterKeys.delete(cacheKey)
  return false
}

export function decodeSvgDataUri(src: string): string | null {
  if (!src.startsWith('data:image/svg+xml')) return null
  const comma = src.indexOf(',')
  if (comma < 0) return null
  const meta = src.slice(0, comma).toLowerCase(), payload = src.slice(comma + 1)
  try {
    if (meta.includes(';base64')) {
      if (typeof atob !== 'function') return null
      const binary = atob(payload), bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      return new TextDecoder().decode(bytes)
    }
    return decodeURIComponent(payload)
  } catch {
    return payload
  }
}

/** 计算高清 SVG 光栅化 2 的幂次分档（1 / 2 / 4 / 8） */
export function computeSvgRasterBucket(dpr: number, zoom: number): number {
  const product = Math.max(1, (Number(dpr) || 1) * (Number(zoom) || 1))
  return Math.min(8, Math.pow(2, Math.ceil(Math.log2(product))))
}

/** 计算给定绘制尺寸在当前 DPR × Zoom 下的离屏高清物理像素宽高（单边封顶 2048px） */
export function computeSvgRasterDimensions(
  dw: number,
  dh: number,
  dpr: number,
  zoom: number
): { bucket: number; pw: number; ph: number } | null {
  const aw = Math.abs(Number(dw)), ah = Math.abs(Number(dh))
  if (!Number.isFinite(aw) || !Number.isFinite(ah) || aw < 1 || ah < 1) return null
  const bucket = computeSvgRasterBucket(dpr, zoom)
  const scale = Math.min(bucket, MAX_SVG_RASTER_SIDE / Math.max(aw, ah))
  return { bucket, pw: Math.max(1, Math.round(aw * scale)), ph: Math.max(1, Math.round(ah * scale)) }
}

/** 为 SVG Data URI 注入目标光栅化物理宽高（保留或补齐 viewBox），确保浏览器原生矢量超清解码 */
export function rewriteSvgUriForRasterSize(svgUri: string, pw: number, ph: number): string {
  if (typeof svgUri !== 'string' || !svgUri.startsWith('data:image/svg+xml')) return svgUri
  const decoded = decodeSvgDataUri(svgUri)
  if (!decoded) return svgUri
  let matched = false
  const updated = decoded.replace(/<svg\b([^>]*)>/i, (full, rawAttrs: string) => {
    matched = true
    let attrs = rawAttrs
    if (!/\bviewBox\s*=/i.test(attrs)) {
      const wMatch = attrs.match(/\bwidth\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
      const hMatch = attrs.match(/\bheight\s*=\s*["']\s*([0-9.]+)(?:px)?\s*["']/i)
      const origW = wMatch ? Number(wMatch[1]) : 0, origH = hMatch ? Number(hMatch[1]) : 0
      if (!(origW > 0 && origH > 0)) return full
      attrs += ` viewBox="0 0 ${origW} ${origH}"`
    }
    attrs = attrs
      .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
    return `<svg${attrs} width="${pw}" height="${ph}">`
  })
  return !matched || updated === decoded ? svgUri : 'data:image/svg+xml,' + encodeURIComponent(updated)
}

function releaseRasterCanvas(canvas: HTMLCanvasElement | undefined): void {
  if (canvas) { canvas.width = 0; canvas.height = 0 }
}

function canvasPixelArea(canvas: HTMLCanvasElement | undefined): number {
  const w = Number(canvas?.width) || 0, h = Number(canvas?.height) || 0
  return w > 0 && h > 0 ? w * h : 0
}

export function getSvgRasterCachePixels(): number {
  let total = 0
  for (const canvas of svgRasterCache.values()) total += canvasPixelArea(canvas)
  return total
}

export function putSvgRasterCache(
  cacheKey: string,
  canvas: HTMLCanvasElement,
  maxEntries = MAX_SVG_RASTER_CACHE,
  maxPixels = MAX_SVG_RASTER_PIXELS
): void {
  const safeMaxEntries = Math.max(1, Math.trunc(Number(maxEntries) || MAX_SVG_RASTER_CACHE))
  const safeMaxPixels = Math.max(1, Math.trunc(Number(maxPixels) || MAX_SVG_RASTER_PIXELS))
  const existing = svgRasterCache.get(cacheKey)
  if (existing) {
    if (existing !== canvas) releaseRasterCanvas(existing)
    svgRasterCache.delete(cacheKey)
  }
  const incomingPixels = canvasPixelArea(canvas)
  while (
    svgRasterCache.size >= safeMaxEntries ||
    (svgRasterCache.size > 0 && getSvgRasterCachePixels() + incomingPixels > safeMaxPixels)
  ) {
    const oldestKey = svgRasterCache.keys().next().value
    if (oldestKey === undefined) break
    const oldest = svgRasterCache.get(oldestKey)
    svgRasterCache.delete(oldestKey)
    releaseRasterCanvas(oldest)
  }
  svgRasterCache.set(cacheKey, canvas)
}

export function getSvgRasterCacheEntry(cacheKey: string): HTMLCanvasElement | undefined {
  const entry = svgRasterCache.get(cacheKey)
  if (!entry) return undefined
  if (!(entry.width > 0 && entry.height > 0)) {
    svgRasterCache.delete(cacheKey)
    return undefined
  }
  svgRasterCache.delete(cacheKey)
  svgRasterCache.set(cacheKey, entry)
  return entry
}

export function findFallbackSvgRasterCanvas(prefix: string, targetPw?: number): HTMLCanvasElement | undefined {
  let best: HTMLCanvasElement | undefined, bestDist = Infinity
  for (const [key, canvas] of svgRasterCache) {
    if (!key.startsWith(prefix) || !(canvas.width > 0 && canvas.height > 0)) continue
    if (targetPw === undefined || !(targetPw > 0)) { best = canvas; continue }
    const dist = Math.abs(canvas.width - targetPw)
    if (dist <= bestDist) { bestDist = dist; best = canvas }
  }
  return best
}

export function clearSvgVectorCache(): void {
  for (const entry of themedSvgVectorCache.values()) entry.image?.removeAttribute?.('src')
  themedSvgVectorCache.clear()
}

export function getSvgVectorCacheSize(): number { return themedSvgVectorCache.size }

export function clearSvgRasterCache(): void {
  for (const canvas of svgRasterCache.values()) releaseRasterCanvas(canvas)
  svgRasterCache.clear()
  failedSvgRasterKeys.clear()
}

export function getSvgRasterCacheSize(): number { return svgRasterCache.size }

export interface PendingSvgRasterJob {
  cacheKey: string
  svgUri: string
  fallbackSource: CanvasImageSource
  pw: number
  ph: number
}

export interface SvgRasterScheduler {
  notifyFrameStart(dpr: number, zoom: number, camX: number, camY: number): void
  schedule(job: PendingSvgRasterJob): void
  dispose(): void
}

export function createSvgRasterScheduler(
  onAsyncAssetReady?: () => void,
  idleDelayMs = SVG_RASTER_IDLE_MS,
  retryCooldownMs = SVG_RASTER_RETRY_COOLDOWN_MS
): SvgRasterScheduler {
  const pendingJobs = new Map<string, PendingSvgRasterJob>()
  let timer: ReturnType<typeof setTimeout> | null = null, disposed = false
  let lastDpr = NaN, lastZoom = NaN, lastCamX = NaN, lastCamY = NaN

  const clearTimer = () => { if (timer !== null) { clearTimeout(timer); timer = null } }

  const rasterizeOne = (job: PendingSvgRasterJob) => {
    if (disposed || getSvgRasterCacheEntry(job.cacheKey) || isSvgRasterKeyCoolingDown(job.cacheKey)) return
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
    const canvas = document.createElement('canvas')
    if (!canvas || typeof canvas.getContext !== 'function') return
    const bctx = canvas.getContext('2d')
    if (!bctx || typeof bctx.drawImage !== 'function') return

    const commit = (imgSource: CanvasImageSource) => {
      if (disposed) { releaseRasterCanvas(canvas); return }
      failedSvgRasterKeys.delete(job.cacheKey)
      canvas.width = job.pw; canvas.height = job.ph
      bctx.clearRect?.(0, 0, job.pw, job.ph)
      bctx.drawImage(imgSource, 0, 0, job.pw, job.ph)
      putSvgRasterCache(job.cacheKey, canvas, RUNTIME_SVG_RASTER_CACHE_LIMIT, MAX_SVG_RASTER_PIXELS)
      onAsyncAssetReady?.()
    }

    if (typeof Image === 'function') {
      const hiImg = new Image()
      let settled = false
      hiImg.onload = () => { if (!settled) { settled = true; commit(hiImg) } }
      hiImg.onerror = () => {
        if (settled) return
        settled = true; releaseRasterCanvas(canvas)
        if (retryCooldownMs > 0) {
          if (failedSvgRasterKeys.size >= MAX_SVG_VECTOR_CACHE) failedSvgRasterKeys.clear()
          failedSvgRasterKeys.set(job.cacheKey, Date.now() + retryCooldownMs)
        }
      }
      hiImg.src = rewriteSvgUriForRasterSize(job.svgUri, job.pw, job.ph)
      if (!settled && hiImg.complete && hiImg.naturalWidth > 0) { settled = true; commit(hiImg) }
      return
    }
    commit(job.fallbackSource)
  }

  const flushJobs = () => {
    timer = null
    if (disposed || pendingJobs.size === 0) return
    const jobs = Array.from(pendingJobs.values())
    pendingJobs.clear()
    for (const job of jobs) rasterizeOne(job)
  }

  return {
    notifyFrameStart(dpr: number, zoom: number, camX: number, camY: number) {
      if (disposed) return
      const changed = dpr !== lastDpr || zoom !== lastZoom || camX !== lastCamX || camY !== lastCamY
      lastDpr = dpr; lastZoom = zoom; lastCamX = camX; lastCamY = camY
      if (changed) { pendingJobs.clear(); clearTimer() }
    },
    schedule(job: PendingSvgRasterJob) {
      if (disposed || isSvgRasterKeyCoolingDown(job.cacheKey)) return
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
      pendingJobs.set(job.cacheKey, job)
      if (timer === null) timer = setTimeout(flushJobs, Math.max(0, idleDelayMs))
    },
    dispose() { disposed = true; clearTimer(); pendingJobs.clear() }
  }
}

let activeServiceConsumers = 0

/** 引擎内置高 DPR 分档 SVG 光栅化正门服务（供 Img.drawShape 直接调用，彻底消除 ctx.drawImage Proxy 劫持） */
export class SvgRasterService {
  private _active = false
  private _leased = false
  private _scheduler: SvgRasterScheduler | null = null

  constructor(private readonly onAssetReady: () => void, private readonly idleDelayMs = SVG_RASTER_IDLE_MS) {}

  get active(): boolean { return this._active }

  setActive(next: boolean): void {
    const flag = Boolean(next)
    if (this._active === flag) return
    this._active = flag
    if (flag) {
      if (!this._leased) { this._leased = true; activeServiceConsumers++ }
      this._scheduler ??= createSvgRasterScheduler(this.onAssetReady, this.idleDelayMs)
    } else {
      this.releaseLease()
    }
  }

  notifyFrameStart(dpr: number, zoom: number, camX: number, camY: number): void {
    if (this._active) this._scheduler?.notifyFrameStart(dpr, zoom, camX, camY)
  }

  resolveThemedVectorSource(source: CanvasImageSource, palette?: ThemePaletteService): CanvasImageSource {
    if (!palette?.enabled || typeof source !== 'object' || source === null || !('src' in source)) return source
    const rawSrc = (source as { src?: unknown }).src
    if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) return source
    const key = `${palette.cacheKey}|${rawSrc}`
    let entry = themedSvgVectorCache.get(key)
    if (!entry) {
      const nextUri = palette.rewriteSvgUri(rawSrc)
      if (nextUri === rawSrc || typeof Image === 'undefined') {
        entry = { uri: rawSrc, image: null }
      } else {
        const img = new Image()
        img.onload = () => this.onAssetReady()
        img.src = nextUri
        entry = { uri: nextUri, image: img }
      }
      if (themedSvgVectorCache.size >= MAX_SVG_VECTOR_CACHE) themedSvgVectorCache.clear()
      themedSvgVectorCache.set(key, entry)
    }
    return entry.image && entry.image.complete && entry.image.naturalWidth > 0 ? entry.image : source
  }

  resolveDrawSource(
    image: CanvasImageSource,
    dw: number,
    dh: number,
    dpr: number,
    zoom: number,
    palette?: ThemePaletteService
  ): CanvasImageSource {
    const resolvedBase = this.resolveThemedVectorSource(image, palette)
    if (!this._active || typeof image !== 'object' || image === null || !('src' in image)) return resolvedBase
    const rawSrc = (image as { src?: unknown }).src
    if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) return resolvedBase
    const dims = computeSvgRasterDimensions(dw, dh, dpr, zoom)
    if (!dims) return resolvedBase

    const themeKey = palette?.enabled ? palette.cacheKey : 'raw'
    const prefix = `${themeKey}|${rawSrc}|`, cacheKey = `${prefix}${dims.pw}x${dims.ph}`
    const cached = getSvgRasterCacheEntry(cacheKey)
    if (cached) return cached

    if (this._scheduler) {
      const svgUri = palette?.enabled ? palette.rewriteSvgUri(rawSrc) : rawSrc
      this._scheduler.schedule({ cacheKey, svgUri, fallbackSource: resolvedBase, pw: dims.pw, ph: dims.ph })
    }
    return findFallbackSvgRasterCanvas(prefix, dims.pw) ?? resolvedBase
  }

  private releaseLease(): void {
    this._scheduler?.dispose()
    this._scheduler = null
    if (this._leased) {
      this._leased = false
      activeServiceConsumers = Math.max(0, activeServiceConsumers - 1)
      if (activeServiceConsumers === 0) { clearSvgRasterCache(); clearSvgVectorCache() }
    }
  }

  dispose(): void {
    this._active = false
    this.releaseLease()
  }
}
