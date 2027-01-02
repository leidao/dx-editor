/*
 * @Description: 标尺（两条 20px 独立窄带 <canvas> + 单次合并路径直绘 + RulerPalette 缓存，纯平移期 sky 全屏画布 0 重绘）
 */
import globalConfig from '../config'
import { getClosestTimesVal, getStepByZoom } from '../utils'
import { EditorView } from '..'
import { Bounds, Object2D, OrbitEvent } from '@dx/canvas'
import { EditorEvent } from '../event'
import { subscribeWorkbenchTheme } from '@/shared/themeStore'
import { collectVisibleBoundsNodes, getEditingTextUuid } from '../visibility'

const DEFAULT_RULER_BG = '#F1F5FA'
const DEFAULT_RULER_TEXT = '#7A90A9'
export const RULER_THICKNESS = 20

function hexToRgba(raw: string, alpha: number): string | undefined {
  const hex = raw.trim().replace(/^#/, '')
  const full = hex.length === 3 ? hex.split('').map(ch => ch + ch).join('') : hex
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return undefined
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export interface RulerPalette {
  bg: string
  border: string
  line: string
  text: string
  mask: string
}

/** 从当前根元素主题 Token 读取标尺色板；保留用户手动选色覆盖并兼容无 DOM 的单测环境 */
export function resolveRulerPalette(): RulerPalette {
  let css: CSSStyleDeclaration | undefined
  let isDark = false
  if (typeof document !== 'undefined' && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const root = document.documentElement
    if (root) {
      isDark = root.dataset?.theme === 'dark'
      css = window.getComputedStyle(root)
    }
  }
  const readVar = (name: string) => css?.getPropertyValue(name)?.trim() || ''

  const customBg =
    globalConfig.rulerBgColor && globalConfig.rulerBgColor !== DEFAULT_RULER_BG
      ? globalConfig.rulerBgColor
      : ''
  const customText =
    globalConfig.rulerTextColor && globalConfig.rulerTextColor !== DEFAULT_RULER_TEXT
      ? globalConfig.rulerTextColor
      : ''

  const bg = customBg || readVar('--dx-bg-panel') || globalConfig.rulerBgColor
  const border = readVar('--dx-border') || globalConfig.rulerBorderColor
  const line = readVar('--dx-border-strong') || border || globalConfig.rulerLineColor
  const text = customText || readVar('--dx-text-3') || globalConfig.rulerTextColor
  const accent = readVar('--dx-accent')
  const mask =
    (accent && hexToRgba(accent, isDark ? 0.24 : 0.18)) ||
    readVar('--dx-accent-soft') ||
    globalConfig.rulerMaskColor

  return { bg, border, line, text, mask }
}

class RulerLayer extends Object2D {
  name = '标尺组'
  enableCamera = false
  hittable = false
  editable = false
  index = Infinity
  override get tag() {
    return 'RulerLayer'
  }

  constructor(private readonly paintLegacy: (ctx: CanvasRenderingContext2D) => void) {
    super()
  }

  override drawShape(ctx: CanvasRenderingContext2D) {
    this.paintLegacy(ctx)
  }
}

function createBandCanvas(axis: 'x' | 'y', zIndex: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.className = `dx-ruler-band dx-ruler-band-${axis}`
  if (canvas.dataset) canvas.dataset.rulerAxis = axis
  if (canvas.setAttribute) canvas.setAttribute('aria-hidden', 'true')
  if (canvas.style) {
    canvas.style.position = 'absolute'
    canvas.style.left = '0px'
    canvas.style.top = '0px'
    canvas.style.pointerEvents = 'none'
    canvas.style.userSelect = 'none'
    canvas.style.zIndex = String(zIndex)
  }
  return canvas
}

function syncBandBitmap(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number): void {
  const pw = Math.max(1, Math.trunc(cssW * dpr))
  const ph = Math.max(1, Math.trunc(cssH * dpr))
  if (canvas.style) {
    const sw = `${cssW}px`
    const sh = `${cssH}px`
    if (canvas.style.width !== sw) canvas.style.width = sw
    if (canvas.style.height !== sh) canvas.style.height = sh
  }
  if (canvas.width !== pw) canvas.width = pw
  if (canvas.height !== ph) canvas.height = ph
}

export interface RulerOverlayHostElement extends HTMLDivElement {
  __dxRulerBands?: {
    x: HTMLCanvasElement
    y: HTMLCanvasElement
  }
}

export class Ruler {
  name = '标尺'
  readonly group: Object2D
  readonly overlayHost?: RulerOverlayHostElement
  readonly topCanvas?: HTMLCanvasElement
  readonly leftCanvas?: HTMLCanvasElement
  private readonly topCtx?: CanvasRenderingContext2D | null
  private readonly leftCtx?: CanvasRenderingContext2D | null
  private readonly standaloneBands: boolean
  private resizeObserver?: ResizeObserver
  private frameId: number | null = null
  private disposed = false
  private unsubscribeTheme?: () => void
  private cachedPalette?: RulerPalette
  private cachedConfigKey = ''
  private readonly selectionSpan = new Bounds()
  /** 窄带画布累计实际重绘帧数（供性能单测与 E2E 诊断核验） */
  bandPaintCount = 0

  get visible(): boolean {
    return Boolean(this.group.visible)
  }

  set visible(visible: boolean) {
    const next = Boolean(visible)
    this.group.visible = next
    if (this.standaloneBands) {
      const disp = next ? 'block' : 'none'
      if (this.overlayHost?.style) this.overlayHost.style.display = disp
      if (this.topCanvas?.style) this.topCanvas.style.display = disp
      if (this.leftCanvas?.style) this.leftCanvas.style.display = disp
      if (!next && this.frameId !== null) {
        cancelAnimationFrame(this.frameId)
        this.frameId = null
        return
      }
    }
    this.drawShape()
  }

  constructor(private editor: EditorView) {
    this.group = new RulerLayer(this.paintCombinedLegacy)
    this.cachedPalette = resolveRulerPalette()
    this.cachedConfigKey = this.readConfigKey()

    const stageEl = editor.domElement
    this.standaloneBands = Boolean(
      stageEl &&
      typeof stageEl.appendChild === 'function' &&
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function'
    )

    if (this.standaloneBands) {
      const host = (stageEl.parentElement as HTMLElement | null) ?? stageEl
      const overlay = document.createElement('div') as RulerOverlayHostElement
      overlay.className = 'dx-ruler-overlay'
      if (overlay.setAttribute) overlay.setAttribute('aria-hidden', 'true')
      if (overlay.style) {
        overlay.style.position = 'absolute'
        overlay.style.left = '0px'
        overlay.style.top = '0px'
        overlay.style.right = '0px'
        overlay.style.bottom = '0px'
        overlay.style.pointerEvents = 'none'
        overlay.style.zIndex = '2'
      }
      this.overlayHost = overlay
      this.leftCanvas = createBandCanvas('y', 2)
      this.topCanvas = createBandCanvas('x', 3)
      overlay.__dxRulerBands = { x: this.topCanvas, y: this.leftCanvas }
      this.leftCtx = typeof this.leftCanvas.getContext === 'function' ? this.leftCanvas.getContext('2d') : null
      this.topCtx = typeof this.topCanvas.getContext === 'function' ? this.topCanvas.getContext('2d') : null
      if (typeof overlay.attachShadow === 'function') {
        const shadow = overlay.attachShadow({ mode: 'closed' })
        shadow.appendChild(this.leftCanvas)
        shadow.appendChild(this.topCanvas)
        host.appendChild(overlay)
      } else {
        host.appendChild(this.leftCanvas)
        host.appendChild(this.topCanvas)
      }
      this.paintBands()
    } else {
      editor.sky?.add(this.group)
    }
    this.listen()
  }

  private readConfigKey(): string {
    return `${globalConfig.rulerBgColor || ''}|${globalConfig.rulerTextColor || ''}|${globalConfig.rulerBorderColor || ''}|${globalConfig.rulerLineColor || ''}|${globalConfig.rulerMaskColor || ''}`
  }

  private getPalette(): RulerPalette {
    const configKey = this.readConfigKey()
    if (!this.cachedPalette || configKey !== this.cachedConfigKey) {
      this.cachedPalette = resolveRulerPalette()
      this.cachedConfigKey = configKey
    }
    return this.cachedPalette
  }

  /** 高频平移/缩放/拖拽/选区变化仅排帧重绘两条 20px 窄带（真实编辑器中 0 次触发全屏 sky.render） */
  scheduleRender = () => {
    if (this.disposed || !this.visible) return
    if (!this.standaloneBands) {
      this.editor.sky?.render()
      return
    }
    if (this.frameId !== null) return
    this.frameId = requestAnimationFrame(() => {
      this.frameId = null
      this.paintBands()
    })
  }

  /** 立即同步刷新两条 20px 窄带标尺画布 */
  flushRender = () => {
    if (this.disposed) return
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId)
      this.frameId = null
    }
    if (this.standaloneBands) this.paintBands()
    else this.editor.sky?.render()
  }

  /** 显式重绘接口（供外部设置面板与主题切换订阅失效色板缓存并触发重绘） */
  drawShape = () => {
    this.cachedPalette = undefined
    if (this.standaloneBands) {
      this.scheduleRender()
    } else {
      this.editor.sky?.render()
    }
  }

  private resolveSelectionProjection(scene: {
    getPageByWorld: (x: number, y: number) => { x: number; y: number }
    getPageLenByWorld: (w: number, h: number) => { x: number; y: number }
  }): { ox: number; oy: number; sw: number; sh: number } | null {
    const list = this.editor.selector?.list
    if (!list || list.length === 0 || !this.editor.tree) return null
    const visibleNodes = collectVisibleBoundsNodes(list, this.editor.tree, getEditingTextUuid(this.editor))
    if (visibleNodes.length === 0) return null
    this.selectionSpan.clear()
    for (const item of visibleNodes) this.selectionSpan.include(item.bounds)
    const { minX, minY, width, height } = this.selectionSpan
    const origin = scene.getPageByWorld(minX, minY)
    const size = scene.getPageLenByWorld(width, height)
    if (![origin.x, origin.y, size.x, size.y].every(Number.isFinite)) return null
    return { ox: origin.x, oy: origin.y, sw: size.x, sh: size.y }
  }

  /** 绘制两条独立 20px 窄带 <canvas>（顶部 vw×20 + 左侧 20×vh + 左上 20×20 交角，总像素面积 < 4%） */
  private paintBands = () => {
    if (this.disposed || !this.visible || !this.topCanvas || !this.leftCanvas) return
    const refScene = this.editor.tree ?? this.editor.sky
    if (!refScene) return
    const vp = refScene.viewPort
    const vw = vp?.viewportWidth || this.editor.domElement?.clientWidth || 0
    const vh = vp?.viewportHeight || this.editor.domElement?.clientHeight || 0
    if (!(vw > 0 && vh > 0)) return

    const dpr = Math.max(1, Number(this.editor.sky?.dpr || refScene.dpr) || 1)
    syncBandBitmap(this.topCanvas, vw, RULER_THICKNESS, dpr)
    syncBandBitmap(this.leftCanvas, RULER_THICKNESS, vh, dpr)

    const tctx = this.topCtx
    const lctx = this.leftCtx
    if (!tctx || !lctx) return

    this.bandPaintCount++
    const alignPx = (px: number) => (Math.round(px * dpr) + 0.5) / dpr
    const borderEdge = (Math.round(RULER_THICKNESS * dpr) - 0.5) / dpr
    const palette = this.getPalette()
    const proj = this.resolveSelectionProjection(refScene)
    const zoom = refScene.camera?.zoom ?? 1
    const validZoom = Number.isFinite(zoom) && zoom > 0 && typeof refScene.getWorldByPage === 'function'
    const stepInScene = validZoom ? getStepByZoom(zoom) : 0
    const hasTicks = validZoom && Number.isFinite(stepInScene) && stepInScene > 0
    const p0 = hasTicks ? refScene.getWorldByPage(0, 0) : null
    const pMax = hasTicks ? refScene.getWorldByPage(vw, vh) : null

    // --- 1. 顶部水平窄带 (vw × 20px) + 左上 20×20 px 交角 ---
    tctx.save()
    tctx.clearRect?.(0, 0, this.topCanvas.width, this.topCanvas.height)
    tctx.scale?.(dpr, dpr)

    tctx.fillStyle = palette.bg
    tctx.fillRect?.(0, 0, vw, RULER_THICKNESS)

    if (proj && proj.sw > 0) {
      tctx.fillStyle = palette.mask
      tctx.fillRect?.(proj.ox, 0, proj.sw, RULER_THICKNESS)
    }

    if (hasTicks && p0 && pMax) {
      const startX = getClosestTimesVal(p0.x, stepInScene)
      const endX = getClosestTimesVal(pMax.x, stepInScene)
      if (typeof tctx.beginPath === 'function' && typeof tctx.stroke === 'function') {
        tctx.strokeStyle = palette.line
        tctx.lineWidth = 1
        tctx.beginPath()
        for (let wx = startX; wx <= endX; wx += stepInScene) {
          const px = alignPx((wx - p0.x) * zoom)
          if (px < RULER_THICKNESS || px > vw) continue
          tctx.moveTo(px, 14)
          tctx.lineTo(px, RULER_THICKNESS)
        }
        tctx.stroke()
      }
      if (typeof tctx.fillText === 'function') {
        tctx.fillStyle = palette.text
        tctx.font = '10px sans-serif'
        tctx.textAlign = 'center'
        tctx.textBaseline = 'middle'
        for (let wx = startX; wx <= endX; wx += stepInScene) {
          const x = (wx - p0.x) * zoom
          if (x < RULER_THICKNESS || x > vw + 16) continue
          const val = Math.round(wx * 1000) / 1000
          tctx.fillText(`${val}`, x, 8)
        }
      }
    }

    // 左上 20×20 交角盖板与 px 标识
    tctx.fillStyle = palette.bg
    tctx.fillRect?.(0, 0, RULER_THICKNESS, RULER_THICKNESS)
    if (typeof tctx.fillText === 'function') {
      tctx.fillStyle = palette.text
      tctx.font = '10px sans-serif'
      tctx.textAlign = 'center'
      tctx.textBaseline = 'middle'
      tctx.fillText('px', 9, 9)
    }

    if (typeof tctx.beginPath === 'function' && typeof tctx.stroke === 'function') {
      tctx.strokeStyle = palette.border
      tctx.lineWidth = 1
      tctx.beginPath()
      tctx.moveTo(0, borderEdge)
      tctx.lineTo(vw, borderEdge)
      tctx.moveTo(borderEdge, 0)
      tctx.lineTo(borderEdge, RULER_THICKNESS)
      tctx.stroke()
    }
    tctx.restore()

    // --- 2. 左侧垂直窄带 (20px × vh) ---
    lctx.save()
    lctx.clearRect?.(0, 0, this.leftCanvas.width, this.leftCanvas.height)
    lctx.scale?.(dpr, dpr)

    if (vh > RULER_THICKNESS) {
      if (typeof lctx.beginPath === 'function' && typeof lctx.rect === 'function' && typeof lctx.clip === 'function') {
        lctx.beginPath()
        lctx.rect(0, RULER_THICKNESS, RULER_THICKNESS, vh - RULER_THICKNESS)
        lctx.clip()
      }
      lctx.fillStyle = palette.bg
      lctx.fillRect?.(0, RULER_THICKNESS, RULER_THICKNESS, vh - RULER_THICKNESS)

      if (proj && proj.sh > 0) {
        lctx.fillStyle = palette.mask
        lctx.fillRect?.(0, proj.oy, RULER_THICKNESS, proj.sh)
      }

      if (hasTicks && p0 && pMax) {
        const startY = getClosestTimesVal(p0.y, stepInScene)
        const endY = getClosestTimesVal(pMax.y, stepInScene)
        if (typeof lctx.beginPath === 'function' && typeof lctx.stroke === 'function') {
          lctx.strokeStyle = palette.line
          lctx.lineWidth = 1
          lctx.beginPath()
          for (let wy = startY; wy <= endY; wy += stepInScene) {
            const py = alignPx((wy - p0.y) * zoom)
            if (py < RULER_THICKNESS || py > vh) continue
            lctx.moveTo(14, py)
            lctx.lineTo(RULER_THICKNESS, py)
          }
          lctx.stroke()
        }
        if (typeof lctx.fillText === 'function') {
          lctx.fillStyle = palette.text
          lctx.font = '10px sans-serif'
          lctx.textAlign = 'center'
          lctx.textBaseline = 'middle'
          for (let wy = startY; wy <= endY; wy += stepInScene) {
            const y = (wy - p0.y) * zoom
            if (y < RULER_THICKNESS || y > vh + 16) continue
            const val = Math.round(wy * 1000) / 1000
            if (typeof lctx.translate === 'function' && typeof lctx.rotate === 'function') {
              lctx.save()
              lctx.translate(8, y)
              lctx.rotate(-Math.PI / 2)
              lctx.fillText(`${val}`, 0, 0)
              lctx.restore()
            } else {
              lctx.fillText(`${val}`, 8, y)
            }
          }
        }
      }

      if (typeof lctx.beginPath === 'function' && typeof lctx.stroke === 'function') {
        lctx.strokeStyle = palette.border
        lctx.lineWidth = 1
        lctx.beginPath()
        lctx.moveTo(borderEdge, RULER_THICKNESS)
        lctx.lineTo(borderEdge, vh)
        lctx.stroke()
      }
    }
    lctx.restore()
  }

  /** 向后兼容单画布直绘入口（供既有无 domElement 的冻结单测 ruler.group.drawShape(ctx) 直接调用） */
  private paintCombinedLegacy = (ctx: CanvasRenderingContext2D) => {
    if (!this.visible) return
    const scene = this.group.getScene() ?? this.editor.sky
    if (!scene) return
    const { viewportWidth: vw, viewportHeight: vh } = scene.viewPort
    if (!(vw > 0 && vh > 0)) return

    const dpr = Math.max(1, Number(scene.dpr) || 1)
    const alignPx = (px: number) => (Math.round(px * dpr) + 0.5) / dpr
    const palette = this.getPalette()

    ctx.save()
    if (typeof ctx.beginPath === 'function' && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
      ctx.beginPath()
      ctx.rect(0, 0, vw, RULER_THICKNESS)
      ctx.rect(0, RULER_THICKNESS, RULER_THICKNESS, Math.max(0, vh - RULER_THICKNESS))
      ctx.clip()
    }

    ctx.fillStyle = palette.bg
    ctx.fillRect?.(0, 0, vw, RULER_THICKNESS)
    if (vh > RULER_THICKNESS) ctx.fillRect?.(0, RULER_THICKNESS, RULER_THICKNESS, vh - RULER_THICKNESS)

    const proj = this.resolveSelectionProjection(scene)
    if (proj) {
      ctx.fillStyle = palette.mask
      if (proj.sw > 0) ctx.fillRect?.(proj.ox, 0, proj.sw, RULER_THICKNESS)
      if (proj.sh > 0) ctx.fillRect?.(0, proj.oy, RULER_THICKNESS, proj.sh)
    }

    const zoom = scene.camera?.zoom ?? 1
    if (Number.isFinite(zoom) && zoom > 0 && typeof scene.getWorldByPage === 'function') {
      const stepInScene = getStepByZoom(zoom)
      if (Number.isFinite(stepInScene) && stepInScene > 0) {
        const p0 = scene.getWorldByPage(0, 0)
        const pMax = scene.getWorldByPage(vw, vh)
        const startX = getClosestTimesVal(p0.x, stepInScene)
        const endX = getClosestTimesVal(pMax.x, stepInScene)
        const startY = getClosestTimesVal(p0.y, stepInScene)
        const endY = getClosestTimesVal(pMax.y, stepInScene)

        if (
          typeof ctx.beginPath === 'function' &&
          typeof ctx.moveTo === 'function' &&
          typeof ctx.lineTo === 'function' &&
          typeof ctx.stroke === 'function'
        ) {
          ctx.strokeStyle = palette.line
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let wx = startX; wx <= endX; wx += stepInScene) {
            const px = alignPx((wx - p0.x) * zoom)
            if (px >= RULER_THICKNESS && px <= vw) { ctx.moveTo(px, 14); ctx.lineTo(px, RULER_THICKNESS) }
          }
          for (let wy = startY; wy <= endY; wy += stepInScene) {
            const py = alignPx((wy - p0.y) * zoom)
            if (py >= RULER_THICKNESS && py <= vh) { ctx.moveTo(14, py); ctx.lineTo(RULER_THICKNESS, py) }
          }
          ctx.stroke()
        }

        if (typeof ctx.fillText === 'function') {
          ctx.fillStyle = palette.text
          ctx.font = '10px sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          for (let wx = startX; wx <= endX; wx += stepInScene) {
            const x = (wx - p0.x) * zoom
            if (x >= RULER_THICKNESS && x <= vw + 16) ctx.fillText(`${Math.round(wx * 1000) / 1000}`, x, 8)
          }
          for (let wy = startY; wy <= endY; wy += stepInScene) {
            const y = (wy - p0.y) * zoom
            if (y < RULER_THICKNESS || y > vh + 16) continue
            const val = Math.round(wy * 1000) / 1000
            if (typeof ctx.translate === 'function' && typeof ctx.rotate === 'function') {
              ctx.save(); ctx.translate(8, y); ctx.rotate(-Math.PI / 2); ctx.fillText(`${val}`, 0, 0); ctx.restore()
            } else {
              ctx.fillText(`${val}`, 8, y)
            }
          }
        }
      }
    }

    ctx.fillStyle = palette.bg
    ctx.fillRect?.(0, 0, RULER_THICKNESS, RULER_THICKNESS)
    if (typeof ctx.fillText === 'function') {
      ctx.fillStyle = palette.text
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('px', 9, 9)
    }

    if (
      typeof ctx.beginPath === 'function' &&
      typeof ctx.moveTo === 'function' &&
      typeof ctx.lineTo === 'function' &&
      typeof ctx.stroke === 'function'
    ) {
      const borderEdge = (Math.round(RULER_THICKNESS * dpr) - 0.5) / dpr
      ctx.strokeStyle = palette.border
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(0, borderEdge); ctx.lineTo(vw, borderEdge)
      ctx.moveTo(borderEdge, 0); ctx.lineTo(borderEdge, vh)
      ctx.stroke()
    }
    ctx.restore()
  }

  listen() {
    this.editor.orbitControler?.addEventListener(OrbitEvent.CHANGE, this.scheduleRender)
    this.editor.addEventListener(EditorEvent.SELECTION_CHANGE, this.scheduleRender)
    this.editor.addEventListener(EditorEvent.DRAG, this.scheduleRender)
    this.editor.addEventListener(EditorEvent.HISTORY_CHANGE, this.scheduleRender)
    this.unsubscribeTheme = subscribeWorkbenchTheme(this.drawShape)
    if (this.standaloneBands) {
      window.addEventListener?.('resize', this.scheduleRender)
      if (typeof ResizeObserver !== 'undefined' && this.editor.domElement) {
        this.resizeObserver = new ResizeObserver(this.scheduleRender)
        this.resizeObserver.observe(this.editor.domElement)
      }
    }
  }

  destroy() {
    this.disposed = true
    if (this.frameId !== null) {
      cancelAnimationFrame(this.frameId)
      this.frameId = null
    }
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    if (this.standaloneBands) {
      window.removeEventListener?.('resize', this.scheduleRender)
    }
    this.unsubscribeTheme?.()
    this.unsubscribeTheme = undefined
    this.editor.orbitControler?.removeEventListener(OrbitEvent.CHANGE, this.scheduleRender)
    this.editor.removeEventListener(EditorEvent.SELECTION_CHANGE, this.scheduleRender)
    this.editor.removeEventListener(EditorEvent.DRAG, this.scheduleRender)
    this.editor.removeEventListener(EditorEvent.HISTORY_CHANGE, this.scheduleRender)
    if (this.topCanvas) {
      this.topCanvas.width = 0
      this.topCanvas.height = 0
      this.topCanvas.remove?.()
    }
    if (this.leftCanvas) {
      this.leftCanvas.width = 0
      this.leftCanvas.height = 0
      this.leftCanvas.remove?.()
    }
    this.overlayHost?.remove?.()
    if (!this.standaloneBands) {
      this.editor.sky?.remove(this.group)
    }
    this.group.destroy()
  }
}
