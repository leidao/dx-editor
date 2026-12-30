/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-10-20 10:41:20
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 15:44:08
 */
import globalConfig from '../config'
import { getClosestTimesVal, getStepByZoom } from '../utils';
import { EditorView } from '..';
import { Bounds, degToRad, Group, Line, OrbitEvent, Rect, Text } from '@/dxCanvas';
import { EditorEvent } from '../event';
import { subscribeWorkbenchTheme } from '../theme';
import { collectVisibleBoundsNodes, getEditingTextUuid } from '../visibility';

const DEFAULT_RULER_BG = '#F1F5FA'
const DEFAULT_RULER_TEXT = '#7A90A9'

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

export class Ruler {
  name = '标尺'
  group = new Group({ name: '标尺组', enableCamera: false,index:Infinity })
  private unsubscribeTheme?: () => void

  get visible(): boolean {
    return this.group.visible || false
  }
  set visible(visible: boolean) {
    this.group.visible = visible
    this.drawShape()
  }
  constructor(private editor: EditorView) {
    this.drawShape()
    editor.sky.add(this.group)
    this.listen()
  }
  /** 绘图 */
  drawShape = () => {
    if (this.visible) {
      const palette = resolveRulerPalette()
      this.group.clear()
      this.drawRect(palette)
      this.drawXRuler(palette)
      this.drawYRuler(palette)
      this.drawMask(palette)
    }
    this.editor.sky.render()
  }

  /** 绘制背景 */
  drawRect(palette = resolveRulerPalette()) {
    const { viewportWidth, viewportHeight } = this.editor.sky.viewPort
    // 背景色
    this.group.add(new Rect({

      width: viewportWidth,
      height: 20,
      index: 10,
      style: {
        fillStyle: palette.bg,
      }
    }))
    this.group.add(new Rect({

      width: 20,
      height: viewportHeight,
      index: 10,
      style: {
        fillStyle: palette.bg,
      }
    }))
    // 线条
    this.group.add(new Line({

      points: [[0, 20], [viewportWidth, 20]],
      index: 50,
      style: {
        lineWidth: 1,
        strokeStyle: palette.border,
      }
    }))
    this.group.add(new Line({

      points: [[20, 0], [20, viewportHeight]],
      index: 50,
      style: {
        lineWidth: 1,
        strokeStyle: palette.border,
      }
    }))
    // 背景+文字
    this.group.add(new Rect({

      width: 20,
      height: 20,
      index: 40,
      style: {
        fillStyle: palette.bg,
      }
    }))
    this.group.add(new Text({
      position: [9,9],
      text: `px`,
      index: 40,
      style: {
        fillStyle: palette.text,
        fontSize: 10,
        textAlign: 'center',
        textBaseline: 'middle',
      }
    }))
  }

  drawXRuler(palette = resolveRulerPalette()) {
    const scene = this.editor.sky.getScene()
    if (!scene) return
    const { viewportWidth } = scene.viewPort
    const zoom = scene.camera.zoom
    const stepInScene = getStepByZoom(zoom)
    const { x: x1 } = scene.getWorldByPage(0, 0)
    let startX = getClosestTimesVal(x1, stepInScene)
    const { x: x2 } = scene.getWorldByPage(viewportWidth, 0)
    const endX = getClosestTimesVal(x2, stepInScene)
    while (startX <= endX) {
      const x = (startX - x1) * zoom
      const line = new Line({
        points: [[x, 14], [x, 20]],
        index: 30,
        style: {
          lineWidth: 1,
          strokeStyle: palette.line
        }
      })
      this.group.add(line)
      const text = new Text({
        position: [x,8],
        text: `${startX}`,
        index: 30,
        style: {
          fillStyle: palette.text,
          fontSize: 10,
          textAlign: 'center',
          textBaseline: 'middle',
        }
      })
      this.group.add(text)
      startX += stepInScene
    }
  }
  drawYRuler(palette = resolveRulerPalette()) {
    const scene = this.editor.sky.getScene()
    if (!scene) return
    const { viewportHeight } = scene.viewPort
    const zoom = scene.camera.zoom
    const stepInScene = getStepByZoom(zoom)
    const { y: y1 } = scene.getWorldByPage(0, 0)
    let startY = getClosestTimesVal(y1, stepInScene)
    const { y: y2 } = scene.getWorldByPage(0, viewportHeight)
    const endY = getClosestTimesVal(y2, stepInScene)
    while (startY <= endY) {
      const y = (startY - y1) * zoom
      const line = new Line({
        points: [[14, y], [20, y]],
        index: 30,
        style: {
          lineWidth: 1,
          strokeStyle: palette.line
        }
      })
      this.group.add(line)
      const text = new Text({
        index: 30,
        text: `${startY}`,
        position: [8,y],
        rotate: degToRad(-90),
        style: {
          fillStyle: palette.text,
          fontSize: 10,
          textAlign: 'center',
          textBaseline: 'middle',
        }
      })
      this.group.add(text)
      startY += stepInScene
    }

  }
  /** 选中图形的遮罩 */
  drawMask(palette = resolveRulerPalette()) {
    const list = this.editor.selector.list
    if (!list.length) return
    const visibleNodes = collectVisibleBoundsNodes(list, this.editor.tree, getEditingTextUuid(this.editor))
    if (!visibleNodes.length) return
    const span = new Bounds()
    for (const item of visibleNodes) span.include(item.bounds)
    // A single span on each ruler describes the whole selection.
    const { minX, minY, width, height } = span
    const { x, y } = this.editor.sky.getPageByWorld(minX, minY)
    const size = this.editor.sky.getPageLenByWorld(width, height)
    if (![x, y, size.x, size.y].every(Number.isFinite)) return
    const style = { fillStyle: palette.mask }
    this.group.add(
      new Rect({ width: size.x, height: 20, style, position: [x, 0], index: 20 }),
      new Rect({ width: 20, height: size.y, style, position: [0, y], index: 20 })
    )
  }
  listen() {
    this.editor.orbitControler.addEventListener(OrbitEvent.CHANGE, this.drawShape)
    this.editor.addEventListener(EditorEvent.SELECTION_CHANGE, this.drawShape)
    this.editor.addEventListener(EditorEvent.DRAG,this.drawShape)
    this.editor.addEventListener(EditorEvent.HISTORY_CHANGE,this.drawShape)
    this.unsubscribeTheme = subscribeWorkbenchTheme(this.drawShape)
  }
  destroy() {
    this.unsubscribeTheme?.()
    this.unsubscribeTheme = undefined
    this.editor.orbitControler.removeEventListener(OrbitEvent.CHANGE, this.drawShape)
    this.editor.removeEventListener(EditorEvent.SELECTION_CHANGE, this.drawShape)
    this.editor.removeEventListener(EditorEvent.DRAG,this.drawShape)
    this.editor.removeEventListener(EditorEvent.HISTORY_CHANGE,this.drawShape)
  }
}
