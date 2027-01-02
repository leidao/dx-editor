import type { GradientSpec, PatternSpec } from '../vector/vectorSchema'
import { BasicStyle, type BasicStyleType } from './BasicStyle'

/* 绘图顺序 */
type OrderType = 0 | 1

/* 绘图方法顺序 */
type MethodsType = ['fill', 'stroke'] | ['stroke', 'fill']

export type StandStyleType = {
  strokeStyle?: string | CanvasGradient | CanvasPattern | undefined
  fillStyle?: string | CanvasGradient | CanvasPattern | undefined
  fillGradient?: GradientSpec | undefined
  fillPattern?: PatternSpec | undefined
  lineWidth?: number
  lineDash?: number[] | undefined
  lineDashOffset?: number
  lineCap?: CanvasLineCap
  lineJoin?: CanvasLineJoin
  miterLimit?: number
  order?: OrderType
} & BasicStyleType

class StandStyle extends BasicStyle {
  strokeStyle: string | CanvasGradient | CanvasPattern | undefined
  fillStyle: string | CanvasGradient | CanvasPattern | undefined
  fillGradient: GradientSpec | undefined
  fillPattern: PatternSpec | undefined
  lineWidth = 1
  lineDash: number[] | undefined
  lineDashOffset = 0
  lineCap: CanvasLineCap = 'butt'
  lineJoin: CanvasLineJoin = 'miter'
  miterLimit = 10

  // 1 先填充再描边。旧文件显式指定 0 时仍先描边再填充。
  order: OrderType = 1

  constructor(attr: StandStyleType = {}) {
    super()
    this.setOption(attr)
  }

  override resetToDefaults(): this {
    super.resetToDefaults()
    this.strokeStyle = undefined
    this.fillStyle = undefined
    this.fillGradient = undefined
    this.fillPattern = undefined
    this.lineWidth = 1
    this.lineDash = undefined
    this.lineDashOffset = 0
    this.lineCap = 'butt'
    this.lineJoin = 'miter'
    this.miterLimit = 10
    this.order = 1
    return this
  }

  protected override _geometryKey(): string {
    return `${super._geometryKey()}\0${this.lineWidth}\0${this.lineJoin}\0${this.lineCap}\0${this.miterLimit}`
  }

  override syncFrom(attr: StandStyleType = {}): this {
    return super.syncFrom(attr)
  }

  /* 设置样式 */
  override setOption(attr: StandStyleType = {}) {
    super.setOption(attr)
  }

  /* 获取有顺序的绘图方法 */
  get drawOrder(): MethodsType {
    return this.order ? ['fill', 'stroke'] : ['stroke', 'fill']
  }

  hasPaint(method: 'fill' | 'stroke'): boolean {
    return method === 'fill'
      ? Boolean(this.fillStyle || this.fillGradient || this.fillPattern)
      : Boolean(this.strokeStyle)
  }

  /* 应用样式 */
  override apply(ctx: CanvasRenderingContext2D) {
    super.apply(ctx)
    const {
      fillStyle,
      strokeStyle,
      lineWidth,
      lineCap,
      lineJoin,
      miterLimit,
      lineDash,
      lineDashOffset
    } = this

    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle
      ctx.lineWidth = lineWidth
      ctx.lineCap = lineCap
      ctx.lineJoin = lineJoin
      ctx.miterLimit = miterLimit
      if (lineDash) {
        ctx.setLineDash(lineDash)
        ctx.lineDashOffset = lineDashOffset
      }
    }
    if (fillStyle) ctx.fillStyle = fillStyle
  }
}

export { StandStyle }
