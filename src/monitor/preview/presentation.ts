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
  shouldSkipShadowForLod,
  type StandStyleType,
  Text,
  type ThemePaletteService,
  unbindDetachedNodePainter,
  Vector2
} from '@dx/canvas'
import { syncWireConnections } from '@/shared/wireConnections'
import { syncWireJumpArcs, type ParallelLaneOptions } from '@/shared/wireRouting'
import { hasInk } from '../ink'
import type { Binding, Point, RuntimeSnapshot } from '../model'
import { flowDirection } from '../motion'
import { barRatio, matches, QUALITY_TEXT, sampleQuality, seriesSegments } from '../rules'
import { paintFlow } from './flow'
import {
  type Effects,
  type Evaluated,
  getActiveTopologyPaintOverride,
  mapRole,
  presentationNodes,
  progress,
  rotationOrigin,
  setActiveTopologyPaintOverride,
  switchDisplay,
  type TopologyNodeOverride,
  trend,
  trendLiveDot,
  unavailable
} from './presentationWidgets'
import { fitReadout, readingLabel, readoutWidth } from './readout'
import { alignMovingEnds, attachMovingEnds, type MovingEnd } from './wires'

export type { TopologyNodeOverride } from './presentationWidgets'
export {
  createPresentationDecorator,
  createPreviewTrendFrameDecorator,
  createTopologyDeEnergizeDecorator,
  PRESENTATION_DECORATOR_PRIORITY,
  TOPOLOGY_DECORATOR_PRIORITY,
  type TopologyDeEnergizeDecoratorHandle,
  TREND_FRAME_DECORATOR_PRIORITY
} from './presentationDecorators'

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
    const extTopo = getActiveTopologyPaintOverride()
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
        const prev = getActiveTopologyPaintOverride()
        setActiveTopologyPaintOverride(extTopoOverride ?? null)
        try {
          this.paint(ctx, () => node.drawGeometry(ctx), palette, lod, false)
        } finally {
          setActiveTopologyPaintOverride(prev)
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
