/*
 * @Description: 标尺（单次合并路径直绘 + RulerPalette 缓存 + 20px 标尺带硬裁剪）
 * @Author: ldx
 * @Date: 2024-10-20 10:41:20
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 15:44:08
 */
import globalConfig from '../config'
import { getClosestTimesVal, getStepByZoom } from '../utils'
import { EditorView } from '..'
import { Bounds, Object2D, OrbitEvent } from '@/dxCanvas'
import { EditorEvent } from '../event'
import { subscribeWorkbenchTheme } from '../theme'
import { collectVisibleBoundsNodes, getEditingTextUuid } from '../visibility'

const DEFAULT_RULER_BG = '#F1F5FA'
const DEFAULT_RULER_TEXT = '#7A90A9'
const RULER_THICKNESS = 20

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

  const customBg = globalConfig.rulerBgColor && globalConfig.rulerBgColor !== DEFAULT_RULER_BG
    ? globalConfig.rulerBgColor
    : ''
  const customText = globalConfig.rulerTextColor && globalConfig.rulerTextColor !== DEFAULT_RULER_TEXT
    ? globalConfig.rulerTextColor
    : ''

  const bg = customBg || readVar('--dx-bg-panel') || globalConfig.rulerBgColor
  const border = readVar('--dx-border') || globalConfig.rulerBorderColor
  const line = readVar('--dx-border-strong') || border || globalConfig.rulerLineColor
  const text = customText || readVar('--dx-text-3') || globalConfig.rulerTextColor
  const accent = readVar('--dx-accent')
  const mask = (accent && hexToRgba(accent, isDark ? 0.24 : 0.18))
    || readVar('--dx-accent-soft')
    || globalConfig.rulerMaskColor

  return { bg, border, line, text, mask }
}

class RulerLayer extends Object2D {
  name = '标尺组'
  enableCamera = false
  hittable = false
  editable = false
  index = Infinity
  get tag() {
    return 'RulerLayer'
  }

  constructor(private readonly paintRuler: (ctx: CanvasRenderingContext2D) => void) {
    super()
  }

  drawShape = (ctx: CanvasRenderingContext2D) => {
    this.paintRuler(ctx)
  }
}

export class Ruler {
  name = '标尺'
  readonly group: Object2D
  private unsubscribeTheme?: () => void
  private cachedPalette?: RulerPalette
  private cachedConfigKey = ''
  private readonly selectionSpan = new Bounds()

  get visible(): boolean {
    return Boolean(this.group.visible)
  }

  set visible(visible: boolean) {
    this.group.visible = Boolean(visible)
    this.drawShape()
  }

  constructor(private editor: EditorView) {
    this.group = new RulerLayer(this.paintOnSky)
    this.cachedPalette = resolveRulerPalette()
    this.cachedConfigKey = this.readConfigKey()
    editor.sky?.add(this.group)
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

  /** 高频平移/拖拽/选区变化仅触发 sky 的 rAF 排帧，0 次 getComputedStyle / 0 次 measureText / 0 次对象重建 */
  private scheduleSkyRender = () => {
    if (this.visible) {
      this.editor.sky?.render()
    }
  }

  /** 显式重绘接口（供外部设置面板与主题切换订阅失效缓存并触发重绘） */
  drawShape = () => {
    this.cachedPalette = undefined
    this.editor.sky?.render()
  }

  private paintOnSky = (ctx: CanvasRenderingContext2D) => {
    if (!this.visible) return
    const scene = this.group.getScene() ?? this.editor.sky
    if (!scene) return
    const { viewportWidth: vw, viewportHeight: vh } = scene.viewPort
    if (!(vw > 0 && vh > 0)) return

    const dpr = Math.max(1, Number(scene.dpr) || 1)
    const alignPx = (px: number) => (Math.round(px * dpr) + 0.5) / dpr
    const palette = this.getPalette()

    ctx.save()
    // 20px L 型标尺带硬裁剪：绝不允许任何刻度、负号或选中遮罩溢出 20px 标尺带半个像素
    if (
      typeof ctx.beginPath === 'function' &&
      typeof ctx.rect === 'function' &&
      typeof ctx.clip === 'function'
    ) {
      ctx.beginPath()
      ctx.rect(0, 0, vw, RULER_THICKNESS)
      ctx.rect(0, RULER_THICKNESS, RULER_THICKNESS, Math.max(0, vh - RULER_THICKNESS))
      ctx.clip()
    }

    // 1. 标尺底板（两段不重叠填充）
    ctx.fillStyle = palette.bg
    ctx.fillRect?.(0, 0, vw, RULER_THICKNESS)
    if (vh > RULER_THICKNESS) {
      ctx.fillRect?.(0, RULER_THICKNESS, RULER_THICKNESS, vh - RULER_THICKNESS)
    }

    // 2. 选中图形范围在横纵标尺上的投影遮罩
    const list = this.editor.selector?.list
    if (list && list.length > 0 && this.editor.tree) {
      const visibleNodes = collectVisibleBoundsNodes(list, this.editor.tree, getEditingTextUuid(this.editor))
      if (visibleNodes.length > 0) {
        this.selectionSpan.clear()
        for (const item of visibleNodes) this.selectionSpan.include(item.bounds)
        const { minX, minY, width, height } = this.selectionSpan
        const origin = scene.getPageByWorld(minX, minY)
        const size = scene.getPageLenByWorld(width, height)
        if ([origin.x, origin.y, size.x, size.y].every(Number.isFinite)) {
          ctx.fillStyle = palette.mask
          if (size.x > 0) ctx.fillRect?.(origin.x, 0, size.x, RULER_THICKNESS)
          if (size.y > 0) ctx.fillRect?.(0, origin.y, RULER_THICKNESS, size.y)
        }
      }
    }

    // 3. 单次合并路径绘制 X + Y 全部刻度线，随后直绘刻度文字（0 次 measureText）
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
            if (px < RULER_THICKNESS || px > vw) continue
            ctx.moveTo(px, 14)
            ctx.lineTo(px, RULER_THICKNESS)
          }
          for (let wy = startY; wy <= endY; wy += stepInScene) {
            const py = alignPx((wy - p0.y) * zoom)
            if (py < RULER_THICKNESS || py > vh) continue
            ctx.moveTo(14, py)
            ctx.lineTo(RULER_THICKNESS, py)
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
            if (x < RULER_THICKNESS || x > vw + 16) continue
            const val = Math.round(wx * 1000) / 1000
            ctx.fillText(`${val}`, x, 8)
          }
          for (let wy = startY; wy <= endY; wy += stepInScene) {
            const y = (wy - p0.y) * zoom
            if (y < RULER_THICKNESS || y > vh + 16) continue
            const val = Math.round(wy * 1000) / 1000
            if (typeof ctx.translate === 'function' && typeof ctx.rotate === 'function') {
              ctx.save()
              ctx.translate(8, y)
              ctx.rotate(-Math.PI / 2)
              ctx.fillText(`${val}`, 0, 0)
              ctx.restore()
            } else {
              ctx.fillText(`${val}`, 8, y)
            }
          }
        }
      }
    }

    // 4. 左上角 20×20 交汇盖板与单位 px
    ctx.fillStyle = palette.bg
    ctx.fillRect?.(0, 0, RULER_THICKNESS, RULER_THICKNESS)
    if (typeof ctx.fillText === 'function') {
      ctx.fillStyle = palette.text
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('px', 9, 9)
    }

    // 5. 横纵标尺 1px 分界边线（贴合 20px 内侧最后一个物理像素中心）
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
      ctx.moveTo(0, borderEdge)
      ctx.lineTo(vw, borderEdge)
      ctx.moveTo(borderEdge, 0)
      ctx.lineTo(borderEdge, vh)
      ctx.stroke()
    }

    ctx.restore()
  }

  listen() {
    this.editor.orbitControler?.addEventListener(OrbitEvent.CHANGE, this.scheduleSkyRender)
    this.editor.addEventListener(EditorEvent.SELECTION_CHANGE, this.scheduleSkyRender)
    this.editor.addEventListener(EditorEvent.DRAG, this.scheduleSkyRender)
    this.editor.addEventListener(EditorEvent.HISTORY_CHANGE, this.scheduleSkyRender)
    this.unsubscribeTheme = subscribeWorkbenchTheme(this.drawShape)
  }

  destroy() {
    this.unsubscribeTheme?.()
    this.unsubscribeTheme = undefined
    this.editor.orbitControler?.removeEventListener(OrbitEvent.CHANGE, this.scheduleSkyRender)
    this.editor.removeEventListener(EditorEvent.SELECTION_CHANGE, this.scheduleSkyRender)
    this.editor.removeEventListener(EditorEvent.DRAG, this.scheduleSkyRender)
    this.editor.removeEventListener(EditorEvent.HISTORY_CHANGE, this.scheduleSkyRender)
    this.editor.sky?.remove(this.group)
    this.group.destroy()
  }
}
