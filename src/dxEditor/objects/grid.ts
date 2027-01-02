/*
 * @Description: 网格
 * @Author: ldx
 * @Date: 2024-08-28 14:10:14
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 14:36:28
 */
import { Object2D, StandStyle, StandStyleType } from '@dx/canvas'
import { resolveCanvasThemeProfile } from '../canvasThemeAdapter'
import globalConfig from '../config'

export class Grid extends Object2D {
  name = '网格'
  hittable = false
  editable = false
  index = -Infinity
  enableCamera = false
  style: StandStyleType = {}
  _style: StandStyle = new StandStyle()
  get tag() { return 'Grid' }
  private rawBackground = '#F6F9FD'
  private defaultColor = '#C7D6E7'
  get color() {
    if (globalConfig.gridColor) return globalConfig.gridColor
    const profile = resolveCanvasThemeProfile(this.rawBackground)
    return profile.enabled ? profile.gridMinor : this.defaultColor
  }

  adaptTo(background: string) {
    this.rawBackground = background
    const rgb = parseInt(background.slice(1), 16)
    const brightness = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)
    const before = this.defaultColor
    this.defaultColor = brightness < 128 ? '#36516E' : '#C7D6E7'
    if (before !== this.defaultColor || resolveCanvasThemeProfile(background).enabled) {
      this.getScene()?.render()
    }
  }

  drawShape = (ctx: CanvasRenderingContext2D) => {
    const scene = this.getScene()
    if (!scene) return
    const { viewportWidth, viewportHeight } = scene.viewPort
    const zoom = scene.camera.zoom
    const spacing = Number(globalConfig.gridSize) * zoom
    if (!Number.isFinite(spacing) || spacing <= 0) return
    // Keep the grid aligned to world coordinates, including fractional step sizes.
    const gap = spacing * Math.max(1, Math.ceil(12 / spacing))
    const origin = scene.getPageByWorld(0, 0)
    const startX = (origin.x % gap + gap) % gap
    const startY = (origin.y % gap + gap) % gap
    const profile = !globalConfig.gridColor ? resolveCanvasThemeProfile(this.rawBackground) : undefined
    ctx.save()
    if (profile?.enabled && profile.gridMajor) {
      const majorGap = gap * 5
      const majorStartX = (origin.x % majorGap + majorGap) % majorGap
      const majorStartY = (origin.y % majorGap + majorGap) % majorGap
      ctx.strokeStyle = profile.gridMajor
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let x = majorStartX; x < viewportWidth; x += majorGap) {
        const px = Math.round(x) + 0.5
        ctx.moveTo(px, 0)
        ctx.lineTo(px, viewportHeight)
      }
      for (let y = majorStartY; y < viewportHeight; y += majorGap) {
        const py = Math.round(y) + 0.5
        ctx.moveTo(0, py)
        ctx.lineTo(viewportWidth, py)
      }
      ctx.stroke()
    }
    ctx.fillStyle = this.color
    if (typeof ctx.rect === 'function' && typeof ctx.beginPath === 'function' && typeof ctx.fill === 'function') {
      ctx.beginPath()
      for (let x = startX; x < viewportWidth; x += gap) {
        const px = Math.round(x)
        for (let y = startY; y < viewportHeight; y += gap) {
          ctx.rect(px, Math.round(y), 1.3, 1.3)
        }
      }
      ctx.fill()
    } else {
      for (let x = startX; x < viewportWidth; x += gap) {
        for (let y = startY; y < viewportHeight; y += gap) {
          ctx.fillRect(Math.round(x), Math.round(y), 1.3, 1.3)
        }
      }
    }
    ctx.restore()
  }
}
