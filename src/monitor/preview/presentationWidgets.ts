import {
  type Img,
  type Object2D,
  type Rect,
  type ThemeColorRole,
  type ThemePaletteService,
  Vector2
} from '@dx/canvas'
import type { Binding, Point, Quality, Sample } from '../model'
import { barRatio, QUALITY_TEXT, seriesSegments } from '../rules'
import type { MovingEnd } from './wires'

export const unavailable = '#617895'

export type Evaluated = {
  rule: Binding
  point: Point
  sample?: Sample
  active: boolean
  quality: Quality
}

export type Effects = Partial<Record<Binding['effect'], Evaluated>>

export interface TopologyNodeOverride {
  color: string
  alpha: number
}

export const presentationNodes = new WeakSet<Object2D>()
let activeTopologyPaintOverride: TopologyNodeOverride | null = null

export function getActiveTopologyPaintOverride(): TopologyNodeOverride | null {
  return activeTopologyPaintOverride
}

export function setActiveTopologyPaintOverride(next: TopologyNodeOverride | null): void {
  activeTopologyPaintOverride = next
}

export function mapRole(color: string, role: ThemeColorRole, palette?: ThemePaletteService): string {
  return palette?.enabled ? palette.resolve(color, role) : color
}

export function rotationOrigin(node: Object2D) {
  const center = new Vector2(node.bounds.x, node.bounds.y)
  if (node.parent) {
    const matrix = node.parent.worldMatrix
    if (!matrix.determinant()) return
    center.applyMatrix3(matrix.invert())
  }
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return
  let root = node
  while (root.parent?.parent) root = root.parent
  return {
    center,
    root,
    position: node.position.clone(),
    rotate: node.rotate,
    angle: 0,
    ends: [] as MovingEnd[]
  }
}

export function switchDisplay(
  ctx: CanvasRenderingContext2D,
  object: Img,
  signal: Evaluated,
  color: string,
  palette?: ThemePaletteService
) {
  const tie = object.userData.widget === 'tie'
  const stroke = mapRole(color, 'stroke', palette)
  // A highlight condition such as "off" must not invert the physical position.
  const value = signal.sample?.value
  const closed = signal.quality !== 'good' ? undefined : typeof value === 'boolean' ? value : signal.active
  ctx.save()
  ctx.translate(object.offset.x, object.offset.y)
  ctx.scale(object.size.x / (tie ? 68 : 36), object.size.y / (tie ? 38 : 58))
  ctx.lineWidth = 2.8
  ctx.strokeStyle = stroke
  ctx.lineCap = 'round'
  ctx.beginPath()
  if (tie) {
    ctx.moveTo(0, 19); ctx.lineTo(13, 19)
    ctx.moveTo(55, 19); ctx.lineTo(68, 19)
    if (closed !== undefined) {
      ctx.moveTo(18, 18); ctx.lineTo(49, closed ? 19 : 3)
    }
    for (const x of [16, 52]) {
      ctx.moveTo(x + 3, 19)
      ctx.arc(x, 19, 3, 0, Math.PI * 2)
    }
  } else {
    ctx.moveTo(18, 0); ctx.lineTo(18, 13)
    ctx.moveTo(18, 45); ctx.lineTo(18, 58)
    ctx.rect(7, 13, 22, 32)
    if (closed) {
      ctx.moveTo(12, 19); ctx.lineTo(24, 39)
      ctx.moveTo(24, 19); ctx.lineTo(12, 39)
    }
  }
  ctx.stroke()
  if (closed === undefined) {
    ctx.fillStyle = mapRole(color, 'text', palette)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 22px Arial, sans-serif'
    ctx.fillText('?', tie ? 34 : 18, tie ? 20 : 30)
  }
  ctx.restore()
}

function tankLevel(
  ctx: CanvasRenderingContext2D,
  node: Rect,
  bar: Evaluated,
  now: number,
  tint?: string,
  palette?: ThemePaletteService
) {
  const { width, height } = node
  const isLight = Boolean(palette?.enabled && palette.theme === 'light')
  ctx.save()
  ctx.fillStyle = mapRole(bar.rule.inactiveColor, 'barFill', palette)
  ctx.fillRect(0, 0, width, height)

  // 视窗内凹腔体暗影
  ctx.fillStyle = mapRole('rgba(2, 6, 16, 0.42)', 'shadow', palette)
  ctx.fillRect(0, 0, width, Math.min(5, height * 0.05))

  const ratio = bar.active ? barRatio(bar.point, bar.sample?.value ?? null) : 0
  if (ratio > 0) {
    const color = mapRole(tint || bar.rule.activeColor, 'ink', palette)
    const midColor = isLight ? mapRole('#0284C7', 'ink', palette) : '#0284C7'
    const deepColor = isLight ? mapRole('#075985', 'ink', palette) : '#053554'
    const liquidH = Math.max(2, height * ratio)
    const baseSurfaceY = height - liquidH
    const amp = Math.min(4.4, Math.max(1.3, height * 0.024, liquidH * 0.22))
    const steps = 16

    // 后层反向慢漂柔波，营造透明视窗双层水体折射厚度
    ctx.save()
    ctx.globalAlpha *= 0.44
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, height)
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = t * width
      const wy = baseSurfaceY + Math.sin(-now * 1.9 + t * Math.PI * 2.3 + 1.4) * amp * 0.92
      ctx.lineTo(x, Math.max(0, Math.min(height, wy)))
    }
    ctx.lineTo(width, height)
    ctx.closePath()
    ctx.fill()
    ctx.restore()

    // 前层主液柱（三段深度渐变：波面冷青 → 中层海蓝 → 罐底深钢蓝）
    ctx.save()
    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, baseSurfaceY, 0, height)
      grad.addColorStop(0, color)
      grad.addColorStop(0.45, midColor)
      grad.addColorStop(1, deepColor)
      ctx.fillStyle = grad
    } else {
      ctx.fillStyle = color
    }
    ctx.globalAlpha *= 0.88
    ctx.beginPath()
    ctx.moveTo(0, height)
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = t * width
      const wy = baseSurfaceY + Math.sin(now * 2.7 + t * Math.PI * 2) * amp
      ctx.lineTo(x, Math.max(0, Math.min(height, wy)))
    }
    ctx.lineTo(width, height)
    ctx.closePath()
    ctx.fill()

    // 液面弯月面亮白高光波脊线
    ctx.strokeStyle = isLight ? '#F8FAFC' : '#E0F2FE'
    ctx.lineWidth = 1.7
    ctx.beginPath()
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = t * width
      const wy = Math.max(1, Math.min(height - 1, baseSurfaceY + Math.sin(now * 2.7 + t * Math.PI * 2) * amp))
      if (i === 0) ctx.moveTo(x, wy)
      else ctx.lineTo(x, wy)
    }
    ctx.stroke()

    // 液柱内部上浮微气泡
    if (liquidH > 18) {
      ctx.fillStyle = '#E0F2FE'
      ctx.globalAlpha *= 0.56
      for (let b = 0; b < 5; b++) {
        const progress = ((now * (0.26 + b * 0.065) + b * 0.23) % 1)
        const bx = width * (0.16 + b * 0.17) + Math.sin(now * 2 + b) * 2.8
        const by = height - 4 - progress * Math.max(6, liquidH - 8)
        const br = 1.3 + (b % 2) * 0.75
        ctx.beginPath()
        ctx.arc(bx, by, br, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()
  }

  // 左前玻璃反光条 + 右缘精密工业标尺刻度（每 10% 短刻度、20% 长刻度）
  ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.11)'
  ctx.fillRect(Math.round(width * 0.09), 2, Math.max(3, Math.round(width * 0.09)), Math.max(1, height - 4))
  ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.14)' : 'rgba(186, 230, 253, 0.08)'
  ctx.fillRect(Math.round(width * 0.21), 4, Math.max(1, Math.round(width * 0.03)), Math.max(1, height - 8))

  ctx.fillStyle = mapRole('rgba(186, 230, 253, 0.42)', 'stroke', palette)
  for (let step = 1; step <= 9; step++) {
    const ty = Math.round((height * step) / 10)
    const isMajor = step % 2 === 0 || step === 5
    const tickW = isMajor ? 9 : 5
    ctx.fillRect(Math.round(width - tickW - 1.5), ty, tickW, 1)
  }
  ctx.restore()
}

function isoTankLevel(
  ctx: CanvasRenderingContext2D,
  node: Rect,
  bar: Evaluated,
  now: number,
  tint?: string,
  palette?: ThemePaletteService
) {
  const { width, height } = node
  const isLight = Boolean(palette?.enabled && palette.theme === 'light')
  const rx = width / 2
  const ry = Math.min(22, Math.max(6, width * 0.25))
  const topCapY = ry + 1
  const bottomCapY = Math.max(topCapY + 8, height - ry - 1)
  const usableH = bottomCapY - topCapY

  ctx.save()
  // 后侧半透明玻璃内腔与不锈钢底托椭圆
  ctx.fillStyle = mapRole(bar.rule.inactiveColor, 'barFill', palette)
  ctx.beginPath()
  ctx.moveTo(0, topCapY)
  ctx.lineTo(0, bottomCapY)
  ctx.ellipse(rx, bottomCapY, rx, ry, 0, Math.PI, 0, true)
  ctx.lineTo(width, topCapY)
  ctx.ellipse(rx, topCapY, rx, ry, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = mapRole('rgba(15, 32, 54, 0.82)', 'surface', palette)
  ctx.strokeStyle = mapRole('rgba(125, 211, 252, 0.22)', 'border', palette)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.ellipse(rx, bottomCapY, rx * 0.96, ry * 0.92, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  const ratio = bar.active ? barRatio(bar.point, bar.sample?.value ?? null) : 0
  if (ratio > 0) {
    const color = mapRole(tint || bar.rule.activeColor, 'ink', palette)
    const sideDark = isLight ? mapRole('#075985', 'ink', palette) : '#052C44'
    const sideMid = isLight ? mapRole('#0284C7', 'ink', palette) : '#0284C7'
    const sideDeep = isLight ? mapRole('#0369A1', 'ink', palette) : '#0369A1'
    const sideEdge = isLight ? '#0C4A6E' : '#041E30'
    const slosh = Math.sin(now * 2.3) * Math.min(2.4, usableH * 0.024)
    const surfY = Math.max(topCapY, Math.min(bottomCapY - 2, bottomCapY - usableH * ratio + slosh))
    const liquidSpan = Math.max(2, bottomCapY - surfY)

    // 2.5D 5-stop 法向圆柱液柱主体（呈现真实三维液体折射体积感）
    ctx.save()
    if (typeof ctx.createLinearGradient === 'function') {
      const grad = ctx.createLinearGradient(0, surfY, width, surfY)
      grad.addColorStop(0.0, sideDark)
      grad.addColorStop(0.22, sideMid)
      grad.addColorStop(0.38, color)
      grad.addColorStop(0.72, sideDeep)
      grad.addColorStop(1.0, sideEdge)
      ctx.fillStyle = grad
    } else {
      ctx.fillStyle = color
    }
    ctx.globalAlpha *= 0.88
    ctx.beginPath()
    ctx.moveTo(0, surfY)
    ctx.lineTo(0, bottomCapY)
    ctx.ellipse(rx, bottomCapY, rx, ry, 0, Math.PI, 0, true)
    ctx.lineTo(width, surfY)
    ctx.closePath()
    ctx.fill()

    // 液柱内部上浮微气泡
    if (liquidSpan > 20) {
      ctx.fillStyle = '#E0F2FE'
      ctx.globalAlpha *= 0.5
      for (let b = 0; b < 4; b++) {
        const p = ((now * (0.24 + b * 0.06) + b * 0.31) % 1)
        const bx = width * (0.25 + b * 0.17) + Math.sin(now * 1.9 + b) * 2.5
        const by = bottomCapY - 3 - p * Math.max(6, liquidSpan - 8)
        ctx.beginPath()
        ctx.arc(bx, by, 1.3 + (b % 2) * 0.6, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.restore()

    // 双椭圆厚弯月面：底层折射暗环 + 顶层受光椭圆液面 + 前沿高光弧
    ctx.save()
    ctx.fillStyle = sideDeep
    ctx.globalAlpha *= 0.92
    ctx.beginPath()
    ctx.ellipse(rx, surfY + 2, rx, ry, 0, 0, Math.PI * 2)
    ctx.fill()

    if (typeof ctx.createLinearGradient === 'function') {
      const topGrad = ctx.createLinearGradient(0, surfY - ry, width, surfY + ry)
      topGrad.addColorStop(0, isLight ? '#38BDF8' : '#7DD3FC')
      topGrad.addColorStop(0.55, color)
      topGrad.addColorStop(1, sideMid)
      ctx.fillStyle = topGrad
    } else {
      ctx.fillStyle = color
    }
    ctx.globalAlpha = Math.min(1, ctx.globalAlpha * 1.04)
    ctx.beginPath()
    ctx.ellipse(rx, surfY, rx, ry, 0, 0, Math.PI * 2)
    ctx.fill()

    ctx.strokeStyle = isLight ? color : '#BAE6FD'
    ctx.lineWidth = 1.3
    ctx.stroke()

    // 前侧弯月面亮弧
    ctx.strokeStyle = '#E0F2FE'
    ctx.lineWidth = 1.75
    ctx.beginPath()
    ctx.ellipse(rx, surfY, rx * 0.98, ry * 0.98, 0, 0.12 * Math.PI, 0.88 * Math.PI)
    ctx.stroke()

    // 双重交错扩散水波涟漪
    for (const phaseOffset of [0, 0.5]) {
      const rippleCycle = (now * 0.58 + phaseOffset) % 1
      ctx.save()
      ctx.globalAlpha *= (1 - rippleCycle) * 0.68
      ctx.strokeStyle = '#E0F2FE'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.ellipse(
        rx,
        surfY,
        rx * (0.16 + rippleCycle * 0.72),
        ry * (0.16 + rippleCycle * 0.72),
        0,
        0,
        Math.PI * 2
      )
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }

  // 左前弯曲玻璃折射高光带 + 右侧微弱背光反射棱
  ctx.fillStyle = 'rgba(255, 255, 255, 0.17)'
  ctx.fillRect(Math.round(width * 0.14), Math.round(topCapY + 3), Math.max(4, Math.round(width * 0.10)), Math.max(4, Math.round(usableH - 4)))
  ctx.fillStyle = 'rgba(186, 230, 253, 0.14)'
  ctx.fillRect(Math.round(width * 0.86), Math.round(topCapY + 5), Math.max(2, Math.round(width * 0.04)), Math.max(4, Math.round(usableH - 8)))
  ctx.restore()
}

export function progress(
  ctx: CanvasRenderingContext2D,
  node: Rect,
  bar: Evaluated,
  now: number,
  tint?: string,
  palette?: ThemePaletteService
) {
  const { width, height } = node
  const widget = node.userData.widget
  if (bar.quality !== 'good') {
    ctx.fillStyle = mapRole('#E2EAF3', 'barFill', palette)
    ctx.fillRect(0, 0, width, height)
    if (height >= 16 && width >= 60) {
      ctx.fillStyle = mapRole(unavailable, 'text', palette)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '600 12px Arial, sans-serif'
      ctx.fillText('— ' + QUALITY_TEXT[bar.quality], width / 2, height / 2)
    } else {
      // Use hatching on thin load bars such as the station's 6px indicators.
      ctx.strokeStyle = mapRole(unavailable, 'stroke', palette)
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let i = 0; i < 8; i++) {
        ctx.moveTo(i * width / 8, height)
        ctx.lineTo((i + 0.5) * width / 8, 0)
      }
      ctx.stroke()
    }
    return
  }
  if (widget === 'tank') {
    tankLevel(ctx, node, bar, now, tint, palette)
    return
  }
  if (widget === 'tankIso') {
    isoTankLevel(ctx, node, bar, now, tint, palette)
    return
  }
  ctx.fillStyle = mapRole(bar.rule.inactiveColor, 'barFill', palette)
  ctx.fillRect(0, 0, width, height)
  const ratio = bar.active ? barRatio(bar.point, bar.sample?.value ?? null) : 0
  if (!ratio) return
  ctx.fillStyle = mapRole(tint || bar.rule.activeColor, 'ink', palette)
  ctx.fillRect(bar.rule.reverse ? (1 - ratio) * width : 0, 0, width * ratio, height)
}

export function trendLiveDot(
  ctx: CanvasRenderingContext2D,
  lines: ReturnType<typeof seriesSegments>,
  rawColor: string,
  now: number,
  palette?: ThemePaletteService
) {
  if (typeof ctx.createLinearGradient !== 'function') return
  let latestSegPt: [number, number] | undefined
  for (const line of lines) {
    if (line.length >= 2) latestSegPt = line[line.length - 1]
  }
  if (!latestSegPt) return
  const color = mapRole(rawColor, 'stroke', palette)
  const [lx, ly] = latestSegPt
  const wave = (now * 0.65) % 1
  ctx.save()
  ctx.translate(6, 6)
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.save()
  ctx.globalAlpha *= (1 - wave) * 0.38
  ctx.lineWidth = 1.25
  ctx.beginPath()
  ctx.arc(lx, ly, 3.2 + wave * 4.4, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  ctx.beginPath()
  ctx.arc(lx, ly, 2.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export function trend(
  ctx: CanvasRenderingContext2D,
  lines: ReturnType<typeof seriesSegments>,
  rawColor: string,
  plotHeight: number,
  now: number,
  liveSignal: boolean,
  palette?: ThemePaletteService,
  drawLiveDot = true
) {
  const color = mapRole(rawColor, 'stroke', palette)
  ctx.save()
  ctx.translate(6, 6)
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const richCanvas = typeof ctx.createLinearGradient === 'function'
  const baseBottom = Math.max(4, plotHeight - 12)
  let latestSegPt: [number, number] | undefined

  for (const line of lines) {
    if (!line.length) continue
    if (line.length === 1) {
      ctx.beginPath()
      ctx.arc(line[0][0], line[0][1], 1.5, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    latestSegPt = line[line.length - 1]

    // 真实浏览器画布下：仅在有效采样区间正下方填充柔和垂直面积渐变（严格保留断点空白区 0 墨迹）
    if (richCanvas && line[line.length - 1][0] > line[0][0] + 1) {
      let minY = line[0][1]
      for (const [, py] of line) if (py < minY) minY = py
      ctx.save()
      const areaGrad = ctx.createLinearGradient(0, minY, 0, baseBottom)
      areaGrad.addColorStop(0, color)
      areaGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = areaGrad
      ctx.globalAlpha *= 0.22
      ctx.beginPath()
      line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
      ctx.lineTo(line[line.length - 1][0], baseBottom)
      ctx.lineTo(line[0][0], baseBottom)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }

    ctx.beginPath()
    line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.stroke()
  }

  // 在线有效信号时：在右端最新采样点绘制精密光核与微呼吸外环（离线/坏值不画活跃呼吸点）
  if (drawLiveDot && richCanvas && liveSignal && latestSegPt) {
    const [lx, ly] = latestSegPt
    const wave = (now * 0.65) % 1
    ctx.save()
    ctx.globalAlpha *= (1 - wave) * 0.38
    ctx.lineWidth = 1.25
    ctx.beginPath()
    ctx.arc(lx, ly, 3.2 + wave * 4.4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    ctx.beginPath()
    ctx.arc(lx, ly, 2.5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
