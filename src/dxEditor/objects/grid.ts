/*
 * @Description: 网格
 * @Author: ldx
 * @Date: 2024-08-28 14:10:14
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 14:36:28
 */
import { Object2D, StandStyle, StandStyleType } from '@/dxCanvas'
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
  private defaultColor = '#C7D6E7'
  get color() { return globalConfig.gridColor ?? this.defaultColor }

  adaptTo(background: string) {
    const rgb = parseInt(background.slice(1), 16)
    const brightness = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)
    const before = this.color
    this.defaultColor = brightness < 128 ? '#36516E' : '#C7D6E7'
    if (before !== this.color) this.getScene()?.render()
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
    ctx.save()
    ctx.fillStyle = this.color
    for (let x = startX; x < viewportWidth; x += gap) {
      for (let y = startY; y < viewportHeight; y += gap) {
        ctx.fillRect(Math.round(x), Math.round(y), 1.3, 1.3)
      }
    }
    ctx.restore()
  }
}
