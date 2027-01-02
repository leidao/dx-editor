import {
  bindDetachedNodePainter,
  Bounds,
  boundsInParent,
  Box,
  computeVisualOverflowPad,
  Group,
  Img,
  Line,
  type LodLevel,
  Matrix3,
  Object2D,
  Rect,
  type Scene,
  type SceneRenderDecorator,
  shouldSkipShadowForLod,
  type StandStyleType,
  Text,
  type ThemeColorRole,
  type ThemePaletteService,
  unbindDetachedNodePainter,
  Vector2
} from '@dx/canvas'
import { syncWireConnections } from '@/shared/wireConnections'
import { syncWireJumpArcs, type ParallelLaneOptions } from '@/shared/wireRouting'
import { alignMovingEnds, attachMovingEnds, type MovingEnd } from './wires'
import { flowDirection } from '../motion'
import { paintFlow } from './flow'
import { hasInk } from '../ink'
import type { Binding, Point, Quality, RuntimeSnapshot, Sample } from '../model'
import { barRatio, matches, QUALITY_TEXT, sampleQuality, seriesSegments } from '../rules'
import { fitReadout, readingLabel, readoutWidth } from './readout'

const unavailable = '#617895'
type Evaluated = { rule: Binding, point: Point, sample?: Sample, active: boolean, quality: Quality }
type Effects = Partial<Record<Binding['effect'], Evaluated>>

export const TOPOLOGY_DECORATOR_PRIORITY = -20
export const PRESENTATION_DECORATOR_PRIORITY = 0
export const TREND_FRAME_DECORATOR_PRIORITY = 20

export interface TopologyNodeOverride {
  color: string
  alpha: number
}

const presentationNodes = new WeakSet<Object2D>()
let activeTopologyPaintOverride: TopologyNodeOverride | null = null

function mapRole(color: string, role: ThemeColorRole, palette?: ThemePaletteService): string {
  return palette?.enabled ? palette.resolve(color, role) : color
}

function rotationOrigin(node: Object2D) {
  const center = new Vector2(node.bounds.x, node.bounds.y)
  if (node.parent) {
    const matrix = node.parent.worldMatrix
    if (!matrix.determinant()) return
    center.applyMatrix3(matrix.invert())
  }
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y)) return
  let root = node
  while (root.parent?.parent) root = root.parent
  return { center, root, position: node.position.clone(), rotate: node.rotate, angle: 0, ends: [] as MovingEnd[] }
}

/** Apply all local poses before measuring a moving subtree, including nested rotations. */
export function applyFrame(effects: Presentation[], seconds: number) {
  const deepChanged = new Set<Object2D>()
  const leafChanged = new Set<Object2D>()
  const ends = new Set<MovingEnd>()
  for (const effect of effects) {
    const updated = effect.frame(seconds, ends)
    if (!updated) continue
    if (updated.kind === 'leaf') leafChanged.add(updated.target)
    else deepChanged.add(updated.target)
  }
  alignMovingEnds(ends, deepChanged)
  for (const leaf of leafChanged) leaf.computeBoundsBox(false)
  for (const root of deepChanged) root.computeBoundsBox(true)
}

function switchDisplay(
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

function progress(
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

function trendLiveDot(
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

function trend(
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

/** Installed exclusively on a reconstructed preview node. Design objects and
 *  their original style records are never used as animation state. */
export class Presentation {
  private readonly baseVisible: boolean
  private readonly baseStyle: StandStyleType
  private readonly tintKey: 'fillStyle' | 'strokeStyle'
  private inheritedColor?: Evaluated
  private readonly signals: Evaluated[] = []
  private readonly effects: Effects = {}
  private tile?: { color: string, bitmap: HTMLCanvasElement }
  private lines: ReturnType<typeof seriesSegments> = []
  private now = 0
  private direction = 0
  private tint?: string
  private readonly origin?: ReturnType<typeof rotationOrigin>
  private readonly text: string
  private readonly labelWidth: number
  private readonly designMaxWidth?: number
  private lastReading?: string
  badge = ''
  badgeColor?: string
  flowFaultId?: string
  animated = false
  private dimAlpha = 1
  private flowSuppressed = false
  private topologyDeEnergized = false
  private topologyTint?: string
  private topologyAlpha = 1

  constructor(readonly node: Object2D, points: Map<string, Point>) {
    this.baseVisible = node.visible
    // The renderer merges options. Reset absent colors and alpha explicitly when a condition or focus switches off.
    this.baseStyle = { fillStyle: undefined, strokeStyle: undefined, globalAlpha: undefined, ...node.style }
    const outline = !hasInk(this.baseStyle.fillStyle) && hasInk(this.baseStyle.strokeStyle)
    this.tintKey = node instanceof Line || outline ? 'strokeStyle' : 'fillStyle'
    this.text = node instanceof Text ? node.getText() : ''
    this.labelWidth = node instanceof Text ? readoutWidth(node) : 0
    if (node instanceof Text) this.designMaxWidth = node.maxWidth
    for (const rule of (node.userData.bindings || []) as Binding[]) {
      const point = points.get(rule.pointId)
      if (!point) continue
      const signal: Evaluated = { point, rule, active: false, quality: 'offline' }
      this.effects[rule.effect] = signal
      this.signals.push(signal)
    }
    if (this.effects.rotate) this.origin = rotationOrigin(node)
    presentationNodes.add(node)
    bindDetachedNodePainter(node, (ctx, defaultPaint) => this.paint(ctx, defaultPaint))
  }

  /** A group's color is evaluated once, before its children. A Box paints its own
   * background, so its label text keeps its independent foreground. */
  static install(root: Group, points: Map<string, Point>, routingOptions?: ParallelLaneOptions) {
    // Establish the design pose before measuring any rotation centers.
    const connections = syncWireConnections(root)
    syncWireJumpArcs(root, routingOptions)
    const rotations = new Map<Object2D, MovingEnd[]>()
    const views: Presentation[] = []
    function visit(node: Object2D, color?: Evaluated) {
      if (node.userData.bindings?.length || (color && node.tag !== 'Group')) {
        const view = new Presentation(node, points)
        if (view.origin) rotations.set(node, view.origin.ends)
        view.inheritedColor = color
        color = view.effects.color ?? color
        views.push(view)
      }
      if (node instanceof Group) {
        for (const child of node.children) visit(child, node instanceof Box ? undefined : color)
      }
    }
    for (const node of root.children) visit(node)
    attachMovingEnds(connections, rotations)
    return views
  }

  /** Reserve the sweep once in design coordinates, never by chasing each animation frame. */
  static rotationBounds(effects: Presentation[]) {
    const pivots = new Map<Object2D, Vector2>()
    for (const { node, origin } of effects) if (origin) pivots.set(node, origin.center)
    const result = new Bounds()
    for (const [node, pivot] of pivots) {
      const box = boundsInParent(node)
      let radius = Math.hypot(
        Math.max(pivot.x - box.minX, box.maxX - pivot.x),
        Math.max(pivot.y - box.minY, box.maxY - pivot.y)
      )
      let center = pivot
      let world = node.parent?.worldMatrix ?? new Matrix3()
      for (let parent = node.parent; parent; parent = parent.parent) {
        const outer = pivots.get(parent)
        if (!outer) continue
        const next = parent.parent?.worldMatrix ?? new Matrix3()
        const local = next.clone().invert().multiply(world)
        // The largest singular value bounds a child's orbit in the outer rotor's axes.
        const [a, b, , c, d] = local.elements
        const stretch = (Math.hypot(a + d, b - c) + Math.hypot(a - d, b + c)) / 2
        radius = center.clone().applyMatrix3(local).distanceTo(outer) + radius * stretch
        center = outer
        world = next
      }
      const { x, y } = center.clone().applyMatrix3(world)
      const [a, b, , c, d] = world.elements
      const rx = radius * Math.hypot(a, c), ry = radius * Math.hypot(b, d)
      if (Number.isFinite(rx) && Number.isFinite(ry)) {
        result.expand(new Vector2(x - rx, y - ry), new Vector2(x + rx, y + ry))
      }
    }
    return result
  }

  update(snapshot: RuntimeSnapshot) {
    const { node, effects } = this
    for (const signal of this.signals) {
      signal.sample = snapshot.samples[signal.point.id]
      signal.quality = sampleQuality(signal.point, signal.sample)
      if (signal.rule.effect === 'flow') {
        const switchId = signal.rule.closedPointId
        this.direction = flowDirection(signal.rule, signal.point, signal.sample, switchId ? snapshot.samples[switchId] : undefined)
        signal.active = this.direction !== 0
      } else signal.active = matches(signal.rule, signal.point, signal.sample)
    }
    const { value, flow, visible, bar } = effects
    node.visible = this.baseVisible && (visible?.quality !== 'good' || visible.active)
    this.syncAnimatedFlag()
    this.badge = ''
    this.badgeColor = undefined
    this.flowFaultId = undefined
    // Color, value and motion can come from entirely different points.
    const widget = node.userData.widget
    const isTrend = node instanceof Rect && widget === 'trend' && !!value
    const isBar = node instanceof Rect && !!bar
    const meter = isTrend || isBar || (value && node instanceof Text)
    const color = effects.color ?? (meter ? undefined : this.inheritedColor)
    this.tint = undefined
    if (color?.quality === 'good') {
      this.tint = color.active ? color.rule.activeColor : color.rule.inactiveColor
    } else if (color && !meter) {
      this.tint = unavailable
    }
    if (value) {
      const good = value.quality === 'good'
      const content = good ? readingLabel(value.point, value.sample) : '— ' + QUALITY_TEXT[value.quality]
      if (node instanceof Text) {
        const reading = value.active || !good ? content : undefined
        if (this.lastReading !== reading) {
          const next = reading === undefined ? this.text :
            fitReadout(node, this.labelWidth, value.rule.prefix, reading, good && value.point.type === 'number')
          const width = reading === undefined ? this.designMaxWidth : this.labelWidth
          if (node.getText() !== next || node.maxWidth !== width) {
            node.maxWidth = width
            node.setText(next)
          }
          this.lastReading = reading
        }
        if (!good) this.tint = unavailable
        else if (value.active) this.tint ??= value.rule.activeColor
      } else if (isTrend) {
        const samples = snapshot.history[value.point.id] || []
        this.lines = value.active || !good
          ? seriesSegments(samples, Math.max(1, node.width - 12), Math.max(1, node.height - 12)) : []
        if (!good) this.badge = value.rule.prefix + content
      } else if (value.active || !good) {
        this.badge = value.rule.prefix + content
        this.badgeColor = good ? value.rule.activeColor : unavailable
      }
    }
    // Avoid stacking badges on the station's wires and switch symbols.
    const secondary = this.signals.find(s => s.quality !== 'good' && s.point !== value?.point && !(isBar && s.point === bar?.point) &&
      !(s.point === color?.point && (node instanceof Line || widget === 'tie' || widget === 'breaker')))
    if (secondary) {
      if (!this.badge && secondary === flow && node instanceof Line) this.flowFaultId = flow.point.id
      const multiple = this.signals.some(s => s.point !== secondary.point)
      const reason = (multiple ? secondary.point.name + ' ' : '') + QUALITY_TEXT[secondary.quality]
      this.badge = this.badge ? this.badge + ' · ' + reason : reason
    }
    this.applyNodeStyle()
  }

  private applyNodeStyle() {
    const { node, effects: { value, bar } } = this
    const widget = node.userData.widget
    const isTrend = node instanceof Rect && widget === 'trend' && !!value
    const isBar = node instanceof Rect && !!bar
    const style = { ...this.baseStyle }
    const activeTint = this.topologyTint ?? this.tint
    if (activeTint && !isTrend && !isBar && !(node instanceof Img) && node.tag !== 'Group') {
      style[this.tintKey] = activeTint
    }
    node.style = style
    node._style.setOption(style)
  }

  private syncAnimatedFlag() {
    const { flow, blink, rotate, bar } = this.effects
    const flowRunning = Boolean(flow?.active && !this.flowSuppressed && !this.topologyDeEnergized)
    const widget = this.node.userData.widget
    const tankRippling = Boolean(
      bar?.active && bar.quality === 'good' && (widget === 'tank' || widget === 'tankIso')
    )
    this.animated = this.node.visible && Boolean(flowRunning || blink?.active || (rotate?.active && this.origin) || tankRippling)
  }

  get hasBaseMotion(): boolean {
    const { rotate, bar } = this.effects
    const widget = this.node.userData.widget
    const tankRippling = Boolean(
      bar?.active && bar.quality === 'good' && (widget === 'tank' || widget === 'tankIso')
    )
    return this.node.visible && Boolean((rotate?.active && this.origin) || tankRippling)
  }

  get hasOverlayMotion(): boolean {
    const { flow, blink } = this.effects
    const flowRunning = Boolean(
      flow?.active && !this.flowSuppressed && !this.topologyDeEnergized && this.node instanceof Line
    )
    return this.node.visible && Boolean(flowRunning || blink?.active)
  }

  get isDelegatedBlinkOnOverlay(): boolean {
    return Boolean(
      this.node.visible &&
      this.effects.blink?.active &&
      this.effects.blink.rule.variant !== 'ripple'
    )
  }

  setNow(seconds: number): void {
    this.now = seconds
  }

  getBaseVisualSignature(): string {
    const { color, bar, value, rotate } = this.effects
    const colorSig = color ? `${color.quality}:${color.active}:${String(color.sample?.value)}` : ''
    const rotateSig = rotate ? `${rotate.quality}:${rotate.active}` : ''
    const barSig = bar ? `${bar.quality}:${bar.active}:${barRatio(bar.point, bar.sample?.value ?? null).toFixed(4)}` : ''
    const textSig = this.node instanceof Text ? `${this.node.getText()}|${this.node.maxWidth ?? ''}` : ''
    const trendSig =
      value && this.node instanceof Rect && this.node.userData.widget === 'trend'
        ? `${value.quality}:${value.active}:${this.lines.length}:${this.lines[this.lines.length - 1]?.length ?? 0}:${this.lines[this.lines.length - 1]?.at(-1)?.[1]?.toFixed(2) ?? ''}`
        : ''
    return `${this.node.visible ? 1 : 0}|${this.isDelegatedBlinkOnOverlay ? 1 : 0}|${this.tint ?? ''}|${this.topologyTint ?? ''}|${this.topologyAlpha}|${this.dimAlpha}|${colorSig}|${rotateSig}|${barSig}|${textSig}|${trendSig}`
  }

  setDimAlpha(alpha: number) {
    const next = Math.max(0.05, Math.min(1, alpha))
    if (this.dimAlpha === next) return
    this.dimAlpha = next
  }

  setFlowSuppressed(suppressed: boolean) {
    if (this.flowSuppressed === suppressed) return
    this.flowSuppressed = suppressed
    this.syncAnimatedFlag()
  }

  setTopologyState(deEnergized: boolean, tintColor?: string, alpha = 1) {
    const nextAlpha = Math.max(0.05, Math.min(1, alpha))
    if (
      this.topologyDeEnergized === deEnergized &&
      this.topologyTint === tintColor &&
      this.topologyAlpha === nextAlpha
    ) {
      return
    }
    this.topologyDeEnergized = deEnergized
    this.topologyTint = tintColor
    this.topologyAlpha = nextAlpha
    this.syncAnimatedFlag()
    this.applyNodeStyle()
  }

  setBaseStroke(stroke: string) {
    this.baseStyle.strokeStyle = stroke
    if (!this.tint && !this.topologyTint) {
      const style = { ...this.node.style, strokeStyle: stroke }
      this.node.style = style
      this.node._style.setOption(style)
    }
  }

  frame(seconds: number, pending?: Set<MovingEnd>): { kind: 'leaf' | 'deep'; target: Object2D } | undefined {
    this.now = seconds
    const { origin, node, effects: { rotate } } = this
    if (!origin || !rotate) return
    const phase = seconds * rotate.rule.speed * (rotate.rule.reverse ? -2 : 2)
    const angle = !rotate.active ? 0 : rotate.rule.variant === 'swing' ? Math.sin(phase) * Math.PI / 6 : phase
    if (origin.angle === angle) return
    origin.angle = angle
    node.position.copy(origin.position)
    if (angle) node.position.rotateAround(origin.center, angle)
    node.rotate = origin.rotate + angle
    for (const end of origin.ends) pending?.add(end)
    // 无挂载连线且非组合的独立旋转图元（如水泵叶轮、风机叶片）仅需局部更新自身包围盒，避免连坐重算整组数百个兄弟节点
    if (!origin.ends.length && !(node instanceof Group)) {
      return { kind: 'leaf', target: node }
    }
    return { kind: 'deep', target: origin.root }
  }

  private image(ctx: CanvasRenderingContext2D, node: Img, color: string, palette?: ThemePaletteService) {
    if (this.effects.color && (node.userData.widget === 'tie' || node.userData.widget === 'breaker')) {
      switchDisplay(ctx, node, this.effects.color, color, palette)
      return
    }
    if (!node.loaded) return
    const effectiveColor = mapRole(color, 'stroke', palette)
    const { size, offset } = node
    if (!this.tile || this.tile.color !== effectiveColor) {
      const bitmap = this.tile?.bitmap || document.createElement('canvas')
      bitmap.width = Math.max(1, Math.min(512, size.x * 2))
      bitmap.height = Math.max(1, Math.min(512, size.y * 2))
      const context = bitmap.getContext('2d')!
      context.clearRect?.(0, 0, bitmap.width, bitmap.height)
      context.scale(bitmap.width / size.x, bitmap.height / size.y)
      context.translate(-offset.x, -offset.y)
      node.drawRaw(context)
      context.globalCompositeOperation = 'source-in'
      context.fillStyle = effectiveColor
      context.fillRect(offset.x, offset.y, size.x, size.y)
      this.tile = { color: effectiveColor, bitmap }
    }
    if (typeof node.style.globalAlpha === 'number') {
      ctx.globalAlpha *= node.style.globalAlpha
    }
    ctx.drawImage(this.tile.bitmap, offset.x, offset.y, size.x, size.y)
  }

  paint(
    ctx: CanvasRenderingContext2D,
    defaultPaint: () => void,
    palette?: ThemePaletteService,
    lod: LodLevel = 0,
    splitOverlay = false
  ) {
    const { node, effects, now } = this
    const { blink, flow, bar, value } = effects
    if (splitOverlay && this.isDelegatedBlinkOnOverlay) {
      return
    }
    const extTopo = activeTopologyPaintOverride
    const isDeEnergized = Boolean(extTopo) || this.topologyDeEnergized
    const effectiveTopoTint = extTopo?.color ?? this.topologyTint
    const effectiveTopoAlpha = extTopo ? extTopo.alpha : this.topologyAlpha
    const combinedAlpha = this.dimAlpha * effectiveTopoAlpha
    if (combinedAlpha < 1) {
      ctx.globalAlpha *= combinedAlpha
    }
    if (blink?.active && blink.rule.variant !== 'ripple') {
      const wave = 0.5 + Math.cos(now * Math.PI * 2 * Math.min(1.5, blink.rule.speed)) / 2
      const breathe = blink.rule.variant === 'breathe'
      ctx.globalAlpha *= breathe ? 0.68 + 0.32 * wave : 0.4 + 0.6 * wave
      if (!shouldSkipShadowForLod(lod)) {
        ctx.shadowColor = mapRole(blink.rule.activeColor, 'shadow', palette)
        ctx.shadowBlur = breathe ? 2 + 14 * wave : 7
      }
    }
    const activeImgTint = effectiveTopoTint ?? this.tint
    const isTrend = node instanceof Rect && node.userData.widget === 'trend' && !!value
    const isBar = node instanceof Rect && !!bar
    if (node instanceof Img && activeImgTint) {
      this.image(ctx, node, activeImgTint, palette)
    } else if (node instanceof Rect && bar) {
      progress(ctx, node, bar, now, effectiveTopoTint ?? this.tint, palette)
    } else if (extTopo && !isTrend && !isBar && node.tag !== 'Group') {
      const prevStyle = node.style
      const transientStyle = { ...prevStyle, [this.tintKey]: extTopo.color }
      node.style = transientStyle
      node._style.syncFrom(transientStyle)
      try {
        defaultPaint()
      } finally {
        node.style = prevStyle
        node._style.syncFrom(prevStyle)
      }
    } else {
      defaultPaint()
    }
    if (!splitOverlay && flow?.active && !this.flowSuppressed && !isDeEnergized && node instanceof Line) {
      paintFlow(ctx, node, flow.rule, now, this.direction, palette)
    }
    if (value && node instanceof Rect && node.userData.widget === 'trend') {
      const goodQuality = value.quality === 'good'
      trend(
        ctx,
        this.lines,
        goodQuality ? effectiveTopoTint || this.tint || value.rule.activeColor : unavailable,
        node.height,
        now,
        goodQuality && !isDeEnergized,
        palette,
        !splitOverlay
      )
    }
    if (!splitOverlay && blink?.active && blink.rule.variant === 'ripple') {
      this.ripple(ctx, blink.rule, palette)
    }
  }

  /** 在前景 overlay 层独立绘制潮流流动、告警闪烁/呼吸、扩散波纹与实时趋势呼吸点（相机静止期底图 0 重绘） */
  paintOverlayInWorld(
    ctx: CanvasRenderingContext2D,
    scene: Scene,
    extTopoOverride?: TopologyNodeOverride
  ) {
    const { node, effects, now } = this
    const { blink, flow, value } = effects
    const isDeEnergized = Boolean(extTopoOverride) || this.topologyDeEnergized
    const delegatedBlink = this.isDelegatedBlinkOnOverlay
    const hasFlow = Boolean(flow?.active && !this.flowSuppressed && !isDeEnergized && node instanceof Line)
    const hasRipple = Boolean(blink?.active && blink.rule.variant === 'ripple')
    const hasTrendDot = Boolean(
      value &&
      node instanceof Rect &&
      node.userData.widget === 'trend' &&
      value.quality === 'good' &&
      !isDeEnergized &&
      this.lines.length >= 2
    )
    if (!delegatedBlink && !hasFlow && !hasRipple && !hasTrendDot) return

    let ancestorAlpha = 1
    for (let cur: Object2D | undefined = node; cur && cur !== (scene as unknown as Object2D); cur = cur.parent) {
      if (!cur.visible) return
      if (cur !== node && typeof cur.style?.globalAlpha === 'number') {
        ancestorAlpha *= cur.style.globalAlpha
      }
    }

    if (node.isEnableCamera && node.isHitBounds) {
      const cull = scene.cullBounds ?? scene.bounds
      const b = node.bounds
      const absZ = Math.abs(scene.camera.zoom) || 1
      const pad = computeVisualOverflowPad(node, absZ < 1 ? 1 / absZ : 1, blink?.active ? 44 : 8)
      if (
        b.max.x + pad < cull.min.x ||
        b.min.x - pad > cull.max.x ||
        b.max.y + pad < cull.min.y ||
        b.min.y - pad > cull.max.y
      ) {
        return
      }
    }

    const palette = scene.themePalette
    const lod = scene.renderPassState.lod
    ctx.save()
    try {
      if (node.isEnableCamera) scene.camera.transformInvert(ctx)
      if (ancestorAlpha < 1) ctx.globalAlpha *= ancestorAlpha
      const e = node.anchorWorldMatrixRef.elements
      ctx.transform(e[0], e[1], e[3], e[4], e[6], e[7])

      if (delegatedBlink) {
        const prev = activeTopologyPaintOverride
        activeTopologyPaintOverride = extTopoOverride ?? null
        try {
          this.paint(ctx, () => node.drawGeometry(ctx), palette, lod, false)
        } finally {
          activeTopologyPaintOverride = prev
        }
        return
      }

      const effectiveTopoAlpha = extTopoOverride ? extTopoOverride.alpha : this.topologyAlpha
      const combinedAlpha = this.dimAlpha * effectiveTopoAlpha
      if (combinedAlpha < 1) ctx.globalAlpha *= combinedAlpha

      if (hasFlow) {
        paintFlow(ctx, node as Line, flow!.rule, now, this.direction, palette)
      }
      if (hasTrendDot) {
        const effectiveTopoTint = extTopoOverride?.color ?? this.topologyTint
        trendLiveDot(
          ctx,
          this.lines,
          effectiveTopoTint || this.tint || value!.rule.activeColor,
          now,
          palette
        )
      }
      if (hasRipple) {
        this.ripple(ctx, blink!.rule, palette)
      }
    } finally {
      ctx.restore()
    }
  }

  private ripple(ctx: CanvasRenderingContext2D, rule: Binding, palette?: ThemePaletteService) {
    const { bounds, worldMatrix } = this.node
    if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !worldMatrix.determinant()) return
    const center = new Vector2(bounds.x, bounds.y).applyMatrix3(worldMatrix.invert())
    const phase = this.now * Math.min(1.5, rule.speed) % 1
    ctx.save()
    ctx.strokeStyle = mapRole(rule.activeColor, 'stroke', palette)
    ctx.lineWidth = 2.3
    ctx.setLineDash([])
    const alpha = ctx.globalAlpha
    for (const offset of [0, 0.5]) {
      const cycle = (phase + offset) % 1
      ctx.globalAlpha = alpha * (1 - cycle)
      ctx.beginPath()
      ctx.arc(center.x, center.y, 6 + 26 * cycle, 0, 2 * Math.PI)
      ctx.stroke()
    }
    ctx.restore()
  }

  /** 还原节点全部设计期原始状态（供装饰器卸载零残留恢复调用） */
  restoreDesignState() {
    const { node } = this
    node.visible = this.baseVisible
    const cleanStyle: StandStyleType = {}
    for (const [k, v] of Object.entries(this.baseStyle)) {
      if (v !== undefined) (cleanStyle as Record<string, unknown>)[k] = v
    }
    node.style = cleanStyle
    node._style.syncFrom(cleanStyle)
    if (node instanceof Text) {
      node.maxWidth = this.designMaxWidth
      if (node.getText() !== this.text) node.setText(this.text)
    }
    if (this.origin) {
      this.origin.angle = 0
      node.position.copy(this.origin.position)
      node.rotate = this.origin.rotate
    }
  }

  /** 显式释放离屏着色缓存画布，避免切图或关闭预览后残留 GPU/Canvas 内存。 */
  destroy() {
    presentationNodes.delete(this.node)
    unbindDetachedNodePainter(this.node)
    if (this.tile) {
      this.tile.bitmap.width = 0
      this.tile.bitmap.height = 0
      this.tile = undefined
    }
    this.lines = []
  }
}

/** 创建测点绑定 SceneRenderDecorator（priority 默认为 0，卸载时自动恢复节点原始设计样式零残留） */
export function createPresentationDecorator(
  views: Iterable<Presentation>,
  priority = PRESENTATION_DECORATOR_PRIORITY,
  options?: { splitOverlay?: () => boolean }
): SceneRenderDecorator {
  const byNode = new Map<Object2D, Presentation>()
  for (const v of views) byNode.set(v.node, v)
  return {
    id: 'monitor:presentation',
    priority,
    paintNode(node, scene, ctx, defaultPaint) {
      const view = byNode.get(node)
      if (!view) {
        defaultPaint()
        return
      }
      const split = Boolean(options?.splitOverlay?.())
      view.paint(ctx, defaultPaint, scene.themePalette, scene.renderPassState.lod, split)
    },
    onDetach() {
      for (const view of byNode.values()) view.restoreDesignState()
    }
  }
}

export interface TopologyDeEnergizeDecoratorHandle extends SceneRenderDecorator {
  setDeEnergizedNodes(entries: ReadonlyMap<string, TopologyNodeOverride>): void
  clear(): void
}

/**
 * 创建高优先级拓扑失电染色 SceneRenderDecorator（priority 默认为 -20）：
 * - 不修改任何图元持久化 style、不覆写 node.drawShape；
 * - 若节点同时拥有内层 Presentation 装饰器，通过栈帧瞬态上下文协同变灰停流；
 * - 若节点为纯静态图元（Line/Rect/Ellipse/Img），在 paintNode 内非破坏性失电绘制；
 * - 任意顺序挂载/卸载后图元 100% 零残留。
 */
export function createTopologyDeEnergizeDecorator(
  delegatedNodes?: ReadonlySet<string>,
  priority = TOPOLOGY_DECORATOR_PRIORITY
): TopologyDeEnergizeDecoratorHandle {
  let overrides = new Map<string, TopologyNodeOverride>()
  const imgTintTiles = new Map<string, { color: string; bitmap: HTMLCanvasElement }>()

  const releaseTiles = () => {
    for (const tile of imgTintTiles.values()) {
      tile.bitmap.width = 0
      tile.bitmap.height = 0
    }
    imgTintTiles.clear()
  }

  return {
    id: 'monitor:topology-deenergize',
    priority,
    setDeEnergizedNodes(next: ReadonlyMap<string, TopologyNodeOverride>) {
      overrides = new Map(next)
      if (overrides.size === 0) releaseTiles()
    },
    clear() {
      overrides.clear()
      releaseTiles()
    },
    paintNode(node, scene, ctx, defaultPaint) {
      if (overrides.size === 0 || !node.uuid) {
        defaultPaint()
        return
      }
      const entry = overrides.get(node.uuid)
      if (!entry) {
        defaultPaint()
        return
      }
      // 已交由 Presentation 装饰器管理的绑定节点：通过瞬态栈帧注入失电覆盖（若未显式 setTopologyState）
      if (delegatedNodes?.has(node.uuid)) {
        defaultPaint()
        return
      }

      const prevOverride = activeTopologyPaintOverride
      activeTopologyPaintOverride = entry
      try {
        const hasInnerPresentation =
          presentationNodes.has(node) &&
          scene.getDecorators().some(d => d.id === 'monitor:presentation')
        if (hasInnerPresentation) {
          defaultPaint()
          return
        }

        if (node instanceof Img) {
          if (!node.loaded) return
          const effectiveColor = mapRole(entry.color, 'stroke', scene.themePalette)
          const { size, offset } = node
          const sx = Math.abs(size.x)
          const sy = Math.abs(size.y)
          if (sx < 1 || sy < 1 || typeof document === 'undefined') {
            ctx.save()
            ctx.globalAlpha *= entry.alpha
            defaultPaint()
            ctx.restore()
            return
          }
          let tile = imgTintTiles.get(node.uuid)
          if (!tile || tile.color !== effectiveColor) {
            const bitmap = tile?.bitmap || document.createElement('canvas')
            bitmap.width = Math.max(1, Math.min(512, Math.round(sx * 2)))
            bitmap.height = Math.max(1, Math.min(512, Math.round(sy * 2)))
            const bctx = bitmap.getContext('2d')
            if (!bctx) {
              defaultPaint()
              return
            }
            bctx.clearRect?.(0, 0, bitmap.width, bitmap.height)
            bctx.scale(bitmap.width / size.x, bitmap.height / size.y)
            bctx.translate(-offset.x, -offset.y)
            node.drawRaw(bctx)
            bctx.globalCompositeOperation = 'source-in'
            bctx.fillStyle = effectiveColor
            bctx.fillRect(offset.x, offset.y, size.x, size.y)
            tile = { color: effectiveColor, bitmap }
            imgTintTiles.set(node.uuid, tile)
          }
          ctx.save()
          node.applyStyle(ctx)
          ctx.globalAlpha *= entry.alpha
          ctx.drawImage(tile.bitmap, offset.x, offset.y, size.x, size.y)
          ctx.restore()
          return
        }

        const prevStyle = node.style as StandStyleType
        const baseAlpha = typeof prevStyle.globalAlpha === 'number' ? prevStyle.globalAlpha : 1
        const nextAlpha = Number((baseAlpha * entry.alpha).toFixed(3))
        const hasStroke = node instanceof Line || Boolean(prevStyle.strokeStyle)
        const dimmedStyle: StandStyleType = {
          ...prevStyle,
          ...(hasStroke ? { strokeStyle: entry.color } : {}),
          ...(prevStyle.fillStyle && !(node instanceof Line) ? { fillStyle: entry.color } : {}),
          globalAlpha: nextAlpha
        }
        node.style = dimmedStyle
        node._style.syncFrom(dimmedStyle)
        try {
          defaultPaint()
        } finally {
          node.style = prevStyle
          node._style.syncFrom(prevStyle)
        }
      } finally {
        activeTopologyPaintOverride = prevOverride
      }
    },
    onDetach() {
      releaseTiles()
    }
  }
}

/** 创建运行态趋势槽 1px 青墨细外框 SceneRenderDecorator（自动享受 Object2D.draw 视口外剔除） */
export function createPreviewTrendFrameDecorator(
  getActiveTheme: () => 'light' | 'dark' | null,
  priority = TREND_FRAME_DECORATOR_PRIORITY
): SceneRenderDecorator {
  return {
    id: 'monitor:trend-frame',
    priority,
    afterNode(node, _scene, ctx) {
      if (!(node instanceof Rect) || node.userData?.widget !== 'trend' || node.style?.strokeStyle) return
      if (node.width < 16 || node.height < 16) return
      const theme = getActiveTheme()
      if (!theme) return
      ctx.save()
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.strokeStyle = theme === 'light' ? 'rgba(27, 46, 44, 0.24)' : 'rgba(142, 184, 174, 0.26)'
      ctx.lineWidth = 1
      ctx.setLineDash([])
      ctx.strokeRect(0.5, 0.5, node.width - 1, node.height - 1)
      ctx.restore()
    }
  }
}
