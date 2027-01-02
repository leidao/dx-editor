import {
  clearSvgRasterCache,
  computeSvgRasterBucket,
  computeSvgRasterDimensions,
  createSvgRasterScheduler,
  findFallbackSvgRasterCanvas,
  getSvgRasterCacheEntry,
  getSvgRasterCachePixels,
  getSvgRasterCacheSize,
  MAX_SVG_RASTER_CACHE,
  MAX_SVG_RASTER_PIXELS,
  MAX_SVG_RASTER_SIDE,
  putSvgRasterCache,
  rewriteSvgUriForRasterSize,
  RUNTIME_SVG_RASTER_CACHE_LIMIT,
  SVG_HIDPI_SCALE_THRESHOLD,
  SVG_RASTER_IDLE_MS,
  type SvgRasterScheduler
} from '@/dxCanvas/core/SvgRasterService'
import type {
  Rect,
  Scene,
  SceneRenderDecorator,
  ThemeColorResolver,
  ThemeColorRole
} from '@/dxCanvas'
import {
  CANVAS_FOLLOW_THEME_KEY,
  contrastRatio,
  createThemeColorResolver,
  getCanvasFollowTheme,
  getWorkbenchTheme,
  isDarkCanvasBackground,
  mapCanvasColor,
  parseCssColor,
  relativeLuminance,
  resolveCanvasBackground,
  resolveCanvasThemeProfile,
  rewriteSvgDataUri,
  rewriteSvgForTheme,
  setCanvasFollowTheme,
  SONG_DARK_CANVAS_BG,
  SONG_DARK_GRID_MAJOR,
  SONG_DARK_GRID_MINOR,
  SONG_LIGHT_CANVAS_BG,
  SONG_LIGHT_GRID_MAJOR,
  SONG_LIGHT_GRID_MINOR,
  subscribeCanvasFollowTheme,
  toOpaqueColorHex,
  type CanvasColorRole,
  type CanvasThemeProfile,
  type RgbaColor,
  type WorkbenchTheme
} from '@/shared/themeStore'

export {
  CANVAS_FOLLOW_THEME_KEY,
  clearSvgRasterCache,
  computeSvgRasterBucket,
  computeSvgRasterDimensions,
  contrastRatio,
  createSvgRasterScheduler,
  createThemeColorResolver,
  getCanvasFollowTheme,
  getSvgRasterCacheEntry,
  getSvgRasterCachePixels,
  getSvgRasterCacheSize,
  getWorkbenchTheme,
  isDarkCanvasBackground,
  mapCanvasColor,
  MAX_SVG_RASTER_CACHE,
  MAX_SVG_RASTER_PIXELS,
  MAX_SVG_RASTER_SIDE,
  parseCssColor,
  putSvgRasterCache,
  relativeLuminance,
  resolveCanvasBackground,
  resolveCanvasThemeProfile,
  rewriteSvgDataUri,
  rewriteSvgForTheme,
  rewriteSvgUriForRasterSize,
  RUNTIME_SVG_RASTER_CACHE_LIMIT,
  setCanvasFollowTheme,
  SONG_DARK_CANVAS_BG,
  SONG_DARK_GRID_MAJOR,
  SONG_DARK_GRID_MINOR,
  SONG_LIGHT_CANVAS_BG,
  SONG_LIGHT_GRID_MAJOR,
  SONG_LIGHT_GRID_MINOR,
  subscribeCanvasFollowTheme,
  SVG_HIDPI_SCALE_THRESHOLD,
  SVG_RASTER_IDLE_MS,
  toOpaqueColorHex,
  type CanvasColorRole,
  type CanvasThemeProfile,
  type RgbaColor,
  type SvgRasterScheduler,
  type ThemeColorResolver,
  type ThemeColorRole,
  type WorkbenchTheme
}

export interface ThemedCanvasContextOptions {
  getScale?: () => { dpr: number; zoom: number }
  scheduler?: SvgRasterScheduler
  idleDelayMs?: number
}

interface LegacySvgCacheEntry {
  uri: string
  image: HTMLImageElement | null
}

const legacyThemedSvgCache = new Map<string, LegacySvgCacheEntry>()

function resolveLegacyThemedImage(
  source: CanvasImageSource,
  profile: CanvasThemeProfile,
  onReady?: () => void
): CanvasImageSource {
  if (!profile.enabled || typeof source !== 'object' || source === null || !('src' in source)) {
    return source
  }
  const rawSrc = (source as { src?: unknown }).src
  if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) return source
  const key = `${profile.cacheKey}|${rawSrc}`
  let entry = legacyThemedSvgCache.get(key)
  if (!entry) {
    const nextUri = rewriteSvgDataUri(rawSrc, profile)
    if (nextUri === rawSrc || typeof Image === 'undefined') {
      entry = { uri: rawSrc, image: null }
    } else {
      const img = new Image()
      img.onload = () => onReady?.()
      img.src = nextUri
      entry = { uri: nextUri, image: img }
    }
    if (legacyThemedSvgCache.size >= 512) legacyThemedSvgCache.clear()
    legacyThemedSvgCache.set(key, entry)
  }
  return entry.image && entry.image.complete && entry.image.naturalWidth > 0 ? entry.image : source
}

function drawLegacySvgAwareImage(
  rawCtx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  rest: number[],
  profile: CanvasThemeProfile,
  onAsyncAssetReady: (() => void) | undefined,
  getScale: (() => { dpr: number; zoom: number }) | undefined,
  scheduler: SvgRasterScheduler | undefined
): void {
  if (typeof rawCtx.drawImage !== 'function') return
  const resolvedBase = profile.enabled ? resolveLegacyThemedImage(image, profile, onAsyncAssetReady) : image
  if (rest.length !== 4 || typeof image !== 'object' || image === null || !('src' in image)) {
    ;(rawCtx.drawImage as (...args: unknown[]) => void)(resolvedBase, ...rest)
    return
  }
  const rawSrc = (image as { src?: unknown }).src
  if (typeof rawSrc !== 'string' || !rawSrc.startsWith('data:image/svg+xml')) {
    ;(rawCtx.drawImage as (...args: unknown[]) => void)(resolvedBase, ...rest)
    return
  }
  const scaleInfo = getScale ? getScale() : { dpr: 1, zoom: 1 }
  const dpr = Number(scaleInfo.dpr) || 1
  const zoom = Number(scaleInfo.zoom) || 1
  const [dx, dy, dw, dh] = rest
  const dims = computeSvgRasterDimensions(dw, dh, dpr, zoom)
  if (!dims) {
    ;(rawCtx.drawImage as (...args: unknown[]) => void)(resolvedBase, ...rest)
    return
  }
  const themeKey = profile.enabled ? profile.cacheKey : 'raw'
  const prefix = `${themeKey}|${rawSrc}|`
  const cacheKey = `${prefix}${dims.pw}x${dims.ph}`
  const cachedCanvas = getSvgRasterCacheEntry(cacheKey)
  if (cachedCanvas) {
    rawCtx.drawImage(cachedCanvas, dx, dy, dw, dh)
    return
  }
  if (scheduler) {
    const svgUri = profile.enabled ? rewriteSvgDataUri(rawSrc, profile) : rawSrc
    scheduler.schedule({ cacheKey, svgUri, fallbackSource: resolvedBase, pw: dims.pw, ph: dims.ph })
  }
  const fallbackCanvas = findFallbackSvgRasterCanvas(prefix, dims.pw)
  rawCtx.drawImage(fallbackCanvas ?? resolvedBase, dx, dy, dw, dh)
}

export function createThemedCanvasContext(
  rawCtx: CanvasRenderingContext2D,
  getProfile: () => CanvasThemeProfile,
  onAsyncAssetReady?: () => void,
  options?: ThemedCanvasContextOptions & {
    onFrameStart?: () => CanvasThemeProfile
    onFillStyleSet?: () => void
  }
): CanvasRenderingContext2D {
  const ownedScheduler =
    !options?.scheduler && options?.getScale
      ? createSvgRasterScheduler(onAsyncAssetReady, options.idleDelayMs ?? SVG_RASTER_IDLE_MS)
      : undefined
  const activeScheduler = options?.scheduler ?? ownedScheduler
  let fillVal: string | CanvasGradient | CanvasPattern = rawCtx.fillStyle ?? '#000000'
  let strokeVal: string | CanvasGradient | CanvasPattern = rawCtx.strokeStyle ?? '#000000'
  let shadowVal: string = rawCtx.shadowColor ?? 'rgba(0, 0, 0, 0)'
  let lineWidthVal: number = rawCtx.lineWidth ?? 1
  const stack: Array<{
    fill: string | CanvasGradient | CanvasPattern
    stroke: string | CanvasGradient | CanvasPattern
    shadow: string
    lineWidth: number
  }> = []

  const readProfile = () => (options?.onFrameStart ? options.onFrameStart() : getProfile())
  const applyFill = (role: CanvasColorRole) => {
    if (typeof fillVal === 'string') {
      const p = readProfile()
      rawCtx.fillStyle = p.enabled ? mapCanvasColor(fillVal, p, role) : fillVal
    }
  }
  const applyStroke = (role: CanvasColorRole) => {
    if (typeof strokeVal === 'string') {
      const p = readProfile()
      rawCtx.strokeStyle = p.enabled ? mapCanvasColor(strokeVal, p, role) : strokeVal
    }
  }

  const wrapper = Object.create(rawCtx) as CanvasRenderingContext2D
  Object.defineProperties(wrapper, {
    fillStyle: {
      configurable: true,
      get: () => fillVal,
      set(v: string | CanvasGradient | CanvasPattern) {
        fillVal = v
        if (typeof v !== 'string') rawCtx.fillStyle = v
        options?.onFillStyleSet?.()
      }
    },
    strokeStyle: {
      get: () => strokeVal,
      set(v: string | CanvasGradient | CanvasPattern) {
        strokeVal = v
        if (typeof v !== 'string') rawCtx.strokeStyle = v
      }
    },
    shadowColor: {
      get: () => shadowVal,
      set(v: string) {
        shadowVal = v
        if (typeof v === 'string') {
          const p = readProfile()
          rawCtx.shadowColor = p.enabled ? mapCanvasColor(v, p, 'shadow') : v
        }
      }
    },
    lineWidth: {
      get: () => lineWidthVal,
      set(v: number) {
        lineWidthVal = Number(v) || 1
        rawCtx.lineWidth = v
      }
    }
  })

  wrapper.save = () => {
    stack.push({ fill: fillVal, stroke: strokeVal, shadow: shadowVal, lineWidth: lineWidthVal })
    rawCtx.save?.()
  }
  wrapper.restore = () => {
    const prev = stack.pop()
    if (prev) {
      fillVal = prev.fill
      strokeVal = prev.stroke
      shadowVal = prev.shadow
      lineWidthVal = prev.lineWidth
    }
    rawCtx.restore?.()
  }
  wrapper.beginPath = () => rawCtx.beginPath?.()
  wrapper.moveTo = (x: number, y: number) => rawCtx.moveTo?.(x, y)
  wrapper.lineTo = (x: number, y: number) => rawCtx.lineTo?.(x, y)
  wrapper.closePath = () => rawCtx.closePath?.()
  wrapper.fillRect = (x: number, y: number, w: number, h: number) => {
    applyFill('surface')
    rawCtx.fillRect?.(x, y, w, h)
  }
  wrapper.strokeRect = (x: number, y: number, w: number, h: number) => {
    applyStroke('border')
    rawCtx.strokeRect?.(x, y, w, h)
  }
  wrapper.fill = (ruleOrPath?: CanvasFillRule | Path2D, maybeRule?: CanvasFillRule) => {
    applyFill('surface')
    if (typeof Path2D !== 'undefined' && ruleOrPath instanceof Path2D) {
      rawCtx.fill?.(ruleOrPath, maybeRule)
    } else {
      rawCtx.fill?.(ruleOrPath as CanvasFillRule | undefined)
    }
  }
  wrapper.stroke = (maybePath?: Path2D) => {
    applyStroke('stroke')
    if (typeof Path2D !== 'undefined' && maybePath instanceof Path2D) rawCtx.stroke?.(maybePath)
    else rawCtx.stroke?.()
  }
  wrapper.fillText = (text: string, x: number, y: number, maxWidth?: number) => {
    applyFill('text')
    if (maxWidth !== undefined) rawCtx.fillText?.(text, x, y, maxWidth)
    else rawCtx.fillText?.(text, x, y)
  }
  wrapper.strokeText = (text: string, x: number, y: number, maxWidth?: number) => {
    applyStroke('text')
    if (maxWidth !== undefined) rawCtx.strokeText?.(text, x, y, maxWidth)
    else rawCtx.strokeText?.(text, x, y)
  }
  wrapper.drawImage = ((image: CanvasImageSource, ...rest: number[]) => {
    drawLegacySvgAwareImage(
      rawCtx,
      image,
      rest,
      readProfile(),
      onAsyncAssetReady,
      options?.getScale,
      activeScheduler
    )
  }) as CanvasRenderingContext2D['drawImage']

  return wrapper
}

const TREND_PLACEHOLDER_POINTS: ReadonlyArray<[number, number]> = [
  [0, 0.64],
  [0.16, 0.5],
  [0.33, 0.57],
  [0.5, 0.36],
  [0.67, 0.44],
  [0.84, 0.29],
  [1, 0.34]
]

export function paintTrendBlueprintPlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  profile: CanvasThemeProfile,
  options: { hasOwnBorder?: boolean; rawAccent?: string } = {}
): void {
  if (!profile.enabled || w < 24 || h < 18) return
  const isLight = profile.theme === 'light'
  const borderColor = isLight ? 'rgba(27, 46, 44, 0.24)' : 'rgba(142, 184, 174, 0.26)'
  const gridColor = isLight ? 'rgba(27, 46, 44, 0.13)' : 'rgba(142, 184, 174, 0.14)'
  const defaultAccent = isLight ? '#0F766E' : '#5EEAD4'
  const accentHex = options.rawAccent ? mapCanvasColor(options.rawAccent, profile, 'stroke') : defaultAccent
  const accentRgb =
    parseCssColor(accentHex) ?? (isLight ? { r: 15, g: 118, b: 110, a: 1 } : { r: 94, g: 234, b: 212, a: 1 })

  ctx.save()
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  if (!options.hasOwnBorder) {
    ctx.strokeStyle = borderColor
    ctx.lineWidth = 1
    ctx.setLineDash([])
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1)
  }

  const padX = Math.min(8, Math.max(4, w * 0.03))
  const padY = Math.min(8, Math.max(4, h * 0.1))
  const plotW = w - padX * 2
  const plotH = h - padY * 2
  if (plotW > 12 && plotH > 8) {
    ctx.strokeStyle = gridColor
    ctx.lineWidth = 0.85
    ctx.setLineDash([3, 4])
    ctx.beginPath()
    for (const ratio of [0.25, 0.5, 0.75]) {
      const gy = Math.round(padY + plotH * ratio) + 0.5
      ctx.moveTo(padX, gy)
      ctx.lineTo(w - padX, gy)
    }
    if (w >= 96) {
      for (const ratio of [0.25, 0.5, 0.75]) {
        const gx = Math.round(padX + plotW * ratio) + 0.5
        ctx.moveTo(gx, padY)
        ctx.lineTo(gx, h - padY)
      }
    }
    ctx.stroke()
    ctx.setLineDash([])

    const coords = TREND_PLACEHOLDER_POINTS.map(([rx, ry]) => [padX + plotW * rx, padY + plotH * ry] as const)

    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, padY, 0, h - padY)
      grad.addColorStop(0, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.16 : 0.2})`)
      grad.addColorStop(1, `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.01)`)
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.moveTo(coords[0][0], coords[0][1])
      for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1])
      ctx.lineTo(coords[coords.length - 1][0], h - padY)
      ctx.lineTo(coords[0][0], h - padY)
      ctx.closePath()
      ctx.fill()
    }

    ctx.strokeStyle = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.62 : 0.68})`
    ctx.lineWidth = 1.45
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(coords[0][0], coords[0][1])
    for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1])
    ctx.stroke()

    const last = coords[coords.length - 1]
    ctx.fillStyle = `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, ${isLight ? 0.78 : 0.85})`
    ctx.beginPath()
    ctx.arc(last[0], last[1], 2.1, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export const EDITOR_THEME_DECORATOR_PRIORITY = -100
export const EDITOR_TREND_DECORATOR_PRIORITY = 20

interface SceneThemeAdapterLease {
  getProfile: () => CanvasThemeProfile
}

interface SharedSceneThemeAdapter {
  leases: SceneThemeAdapterLease[]
  themeSyncDecorator: SceneRenderDecorator
  trendPlaceholderDecorator: SceneRenderDecorator
}

const installedSceneThemeAdapters = new WeakMap<Scene, SharedSceneThemeAdapter>()
let legacyMockAdapters = 0

export function installSceneThemeAdapter(
  scene: Scene,
  getProfile: () => CanvasThemeProfile
): () => void {
  if (!scene?.ctx) return () => {}

  if (typeof scene.addDecorator === 'function') {
    const lease: SceneThemeAdapterLease = { getProfile }
    let shared = installedSceneThemeAdapters.get(scene)
    if (!shared) {
      let activeProfile: CanvasThemeProfile | null = null
      const leases: SceneThemeAdapterLease[] = []
      const themeSyncDecorator: SceneRenderDecorator = {
        id: 'editor:theme-palette-sync',
        priority: EDITOR_THEME_DECORATOR_PRIORITY,
        beforeFrame(sc) {
          const current = leases[leases.length - 1]
          if (!current) return
          const profile = current.getProfile()
          activeProfile = profile
          sc.themePalette.setResolver(createThemeColorResolver(profile))
        }
      }
      const trendPlaceholderDecorator: SceneRenderDecorator = {
        id: 'editor:trend-placeholder',
        priority: EDITOR_TREND_DECORATOR_PRIORITY,
        afterNode(node, _sc, ctx) {
          if (!activeProfile?.enabled || node.tag !== 'Rect' || node.userData?.widget !== 'trend') return
          const rect = node as Rect
          const w = Number(rect.width ?? 0)
          const h = Number(rect.height ?? 0)
          if (w < 24 || h < 18) return
          const rawAccent =
            typeof rect.userData.bindings?.[0]?.activeColor === 'string'
              ? rect.userData.bindings[0].activeColor
              : undefined
          paintTrendBlueprintPlaceholder(ctx, w, h, activeProfile, {
            hasOwnBorder: Boolean(rect.style?.strokeStyle),
            rawAccent
          })
        },
        afterFrame() {
          activeProfile = null
        }
      }
      shared = { leases, themeSyncDecorator, trendPlaceholderDecorator }
      installedSceneThemeAdapters.set(scene, shared)
      scene.svgRasterService.setActive(true)
      scene.addDecorator(themeSyncDecorator)
      scene.addDecorator(trendPlaceholderDecorator)
    } else {
      scene.svgRasterService.setActive(true)
    }

    shared.leases.push(lease)
    let detached = false

    return () => {
      if (detached) return
      detached = true
      const currentShared = installedSceneThemeAdapters.get(scene)
      if (!currentShared) return
      const idx = currentShared.leases.indexOf(lease)
      if (idx !== -1) currentShared.leases.splice(idx, 1)
      if (currentShared.leases.length > 0) return
      installedSceneThemeAdapters.delete(scene)
      scene.removeDecorator(currentShared.trendPlaceholderDecorator)
      scene.removeDecorator(currentShared.themeSyncDecorator)
      scene.themePalette.setResolver(null)
      scene.svgRasterService.setActive(false)
    }
  }

  legacyMockAdapters++
  const rawCtx = scene.ctx
  const onReady = () => scene.render()
  const scheduler = createSvgRasterScheduler(onReady, SVG_RASTER_IDLE_MS)
  const readScale = () => ({
    dpr: Number(scene.dpr) || 1,
    zoom: Number(scene.camera?.zoom) || 1
  })
  let cachedFrameProfile: CanvasThemeProfile | null = null
  let lastPose = ''
  let resetQueued = false

  const resetFrame = () => {
    cachedFrameProfile = null
    resetQueued = false
  }

  const ensureMockFrameProfile = () => {
    const dpr = Number(scene.dpr) || 1
    const zoom = Number(scene.camera?.zoom) || 1
    const camX = Number(scene.camera?.position?.x) || 0
    const camY = Number(scene.camera?.position?.y) || 0
    const pose = `${dpr}|${zoom}|${camX}|${camY}`
    if (!cachedFrameProfile || pose !== lastPose) {
      lastPose = pose
      scheduler.notifyFrameStart(dpr, zoom, camX, camY)
      cachedFrameProfile = getProfile()
      if (!resetQueued) {
        resetQueued = true
        queueMicrotask(resetFrame)
      }
    }
    return cachedFrameProfile
  }

  const compatCtx = createThemedCanvasContext(rawCtx, getProfile, onReady, {
    getScale: readScale,
    scheduler,
    onFrameStart: ensureMockFrameProfile,
    onFillStyleSet: () => {
      cachedFrameProfile = null
      ensureMockFrameProfile()
    }
  })
  scene.ctx = compatCtx
  let detached = false

  return () => {
    if (detached) return
    detached = true
    cachedFrameProfile = null
    scheduler.dispose()
    scene.ctx = rawCtx
    legacyMockAdapters = Math.max(0, legacyMockAdapters - 1)
    if (legacyMockAdapters === 0) clearSvgRasterCache()
  }
}
