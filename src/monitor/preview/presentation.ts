import { Bounds, boundsInParent, Box, Group, Img, Line, Matrix3, Object2D, Rect, type StandStyleType, Text, Vector2 } from '@/dxCanvas'
import { syncWireConnections } from '@/dxEditor/wireConnections'
import { syncWireJumpArcs, type ParallelLaneOptions } from '@/dxEditor/wireTopology'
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
  const changed = new Set<Object2D>()
  const ends = new Set<MovingEnd>()
  for (const effect of effects) {
    const root = effect.frame(seconds, ends)
    if (root) changed.add(root)
  }
  alignMovingEnds(ends, changed)
  for (const root of changed) root.computeBoundsBox(true)
}

function switchDisplay(ctx: CanvasRenderingContext2D, object: Img, signal: Evaluated, color: string) {
  const tie = object.userData.widget === 'tie'
  // A highlight condition such as "off" must not invert the physical position.
  const value = signal.sample?.value
  const closed = signal.quality !== 'good' ? undefined : typeof value === 'boolean' ? value : signal.active
  ctx.save()
  ctx.translate(object.offset.x, object.offset.y)
  ctx.scale(object.size.x / (tie ? 68 : 36), object.size.y / (tie ? 38 : 58))
  ctx.lineWidth = 2.8
  ctx.strokeStyle = color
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
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = '700 22px Arial, sans-serif'
    ctx.fillText('?', tie ? 34 : 18, tie ? 20 : 30)
  }
  ctx.restore()
}

function progress(ctx: CanvasRenderingContext2D, node: Rect, bar: Evaluated, tint?: string) {
  const { width, height } = node
  if (bar.quality !== 'good') {
    ctx.fillStyle = '#E2EAF3'
    ctx.fillRect(0, 0, width, height)
    if (height >= 16 && width >= 60) {
      ctx.fillStyle = unavailable
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '600 12px Arial, sans-serif'
      ctx.fillText('— ' + QUALITY_TEXT[bar.quality], width / 2, height / 2)
    } else {
      // Use hatching on thin load bars such as the station's 6px indicators.
      ctx.strokeStyle = unavailable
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
  ctx.fillStyle = bar.rule.inactiveColor
  ctx.fillRect(0, 0, width, height)
  const ratio = bar.active ? barRatio(bar.point, bar.sample?.value ?? null) : 0
  if (!ratio) return
  ctx.fillStyle = tint || bar.rule.activeColor
  ctx.fillRect(bar.rule.reverse ? (1 - ratio) * width : 0, 0, width * ratio, height)
}

function trend(ctx: CanvasRenderingContext2D, lines: ReturnType<typeof seriesSegments>, color: string) {
  ctx.save()
  ctx.translate(6, 6)
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.lineJoin = 'round'
  for (const line of lines) {
    ctx.beginPath()
    if (line.length === 1) {
      ctx.arc(line[0][0], line[0][1], 1.5, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    line.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))
    ctx.stroke()
  }
  ctx.restore()
}

/** Installed exclusively on a reconstructed preview node. Design objects and
 *  their original style records are never used as animation state. */
export class Presentation {
  private readonly drawBase: (ctx: CanvasRenderingContext2D) => void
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

  constructor(readonly node: Object2D, points: Map<string, Point>) {
    this.drawBase = node.drawShape.bind(node)
    this.baseVisible = node.visible
    // The renderer merges options. Reset absent colors too when a condition switches off.
    this.baseStyle = { fillStyle: undefined, strokeStyle: undefined, ...node.style }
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
    node.drawShape = ctx => this.paint(ctx)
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
    const style = { ...this.baseStyle }
    if (this.tint && !isTrend && !isBar && !(node instanceof Img) && node.tag !== 'Group') {
      style[this.tintKey] = this.tint
    }
    if (this.dimAlpha < 1) {
      style.globalAlpha = (typeof this.baseStyle.globalAlpha === 'number' ? this.baseStyle.globalAlpha : 1) * this.dimAlpha
    }
    node.style = style
    node._style.setOption(style)
  }

  private syncAnimatedFlag() {
    const { flow, blink, rotate } = this.effects
    const flowRunning = Boolean(flow?.active && !this.flowSuppressed)
    this.animated = this.node.visible && Boolean(flowRunning || blink?.active || (rotate?.active && this.origin))
  }

  setDimAlpha(alpha: number) {
    const next = Math.max(0.05, Math.min(1, alpha))
    if (this.dimAlpha === next) return
    this.dimAlpha = next
    const baseAlpha = typeof this.baseStyle.globalAlpha === 'number' ? this.baseStyle.globalAlpha : 1
    const style = { ...this.node.style, globalAlpha: next < 1 ? baseAlpha * next : this.baseStyle.globalAlpha }
    if (style.globalAlpha === undefined) delete style.globalAlpha
    this.node.style = style
    this.node._style.setOption(style)
  }

  setFlowSuppressed(suppressed: boolean) {
    if (this.flowSuppressed === suppressed) return
    this.flowSuppressed = suppressed
    this.syncAnimatedFlag()
  }

  setBaseStroke(stroke: string) {
    this.baseStyle.strokeStyle = stroke
    if (!this.tint) {
      const style = { ...this.node.style, strokeStyle: stroke }
      this.node.style = style
      this.node._style.setOption(style)
    }
  }

  frame(seconds: number, pending?: Set<MovingEnd>) {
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
    return origin.root
  }

  private image(ctx: CanvasRenderingContext2D, node: Img, color: string) {
    if (this.effects.color && ['tie', 'breaker'].includes(node.userData.widget)) {
      switchDisplay(ctx, node, this.effects.color, color)
      return
    }
    if (!node.loaded) return
    const { size, offset } = node
    if (!this.tile || this.tile.color !== color) {
      const bitmap = this.tile?.bitmap || document.createElement('canvas')
      bitmap.width = Math.max(1, Math.min(512, size.x * 2))
      bitmap.height = Math.max(1, Math.min(512, size.y * 2))
      const context = bitmap.getContext('2d')!
      context.scale(bitmap.width / size.x, bitmap.height / size.y)
      context.translate(-offset.x, -offset.y)
      this.drawBase(context)
      context.globalCompositeOperation = 'source-in'
      context.fillStyle = color
      context.fillRect(offset.x, offset.y, size.x, size.y)
      this.tile = { color, bitmap }
    }
    ctx.drawImage(this.tile.bitmap, offset.x, offset.y, size.x, size.y)
  }

  private paint(ctx: CanvasRenderingContext2D) {
    const { node, effects, now } = this
    const { blink, flow, bar, value } = effects
    if (this.dimAlpha < 1 && node instanceof Img) {
      ctx.globalAlpha *= this.dimAlpha
    }
    if (blink?.active && blink.rule.variant !== 'ripple') {
      const wave = 0.5 + Math.cos(now * Math.PI * 2 * Math.min(1.5, blink.rule.speed)) / 2
      const breathe = blink.rule.variant === 'breathe'
      ctx.globalAlpha *= breathe ? 0.68 + 0.32 * wave : 0.4 + 0.6 * wave
      ctx.shadowColor = blink.rule.activeColor
      ctx.shadowBlur = breathe ? 2 + 14 * wave : 7
    }
    if (node instanceof Img && this.tint) this.image(ctx, node, this.tint)
    else if (node instanceof Rect && bar) {
      progress(ctx, node, bar, this.tint)
    } else this.drawBase(ctx)
    if (flow?.active && !this.flowSuppressed && node instanceof Line) paintFlow(ctx, node, flow.rule, now, this.direction)
    if (value && node instanceof Rect && node.userData.widget === 'trend') {
      trend(ctx, this.lines, value.quality === 'good' ? this.tint || value.rule.activeColor : unavailable)
    }
    if (blink?.active && blink.rule.variant === 'ripple') this.ripple(ctx, blink.rule)
  }

  private ripple(ctx: CanvasRenderingContext2D, rule: Binding) {
    const { bounds, worldMatrix } = this.node
    if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y) || !worldMatrix.determinant()) return
    const center = new Vector2(bounds.x, bounds.y).applyMatrix3(worldMatrix.invert())
    const phase = this.now * Math.min(1.5, rule.speed) % 1
    ctx.save()
    ctx.strokeStyle = rule.activeColor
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

  /** 显式释放离屏着色缓存画布，避免切图或关闭预览后残留 GPU/Canvas 内存。 */
  destroy() {
    if (this.tile) {
      this.tile.bitmap.width = 0
      this.tile.bitmap.height = 0
      this.tile = undefined
    }
    this.lines = []
  }
}
