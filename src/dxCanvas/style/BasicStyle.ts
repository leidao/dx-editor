import type { GlowSpec } from '../vector/vectorSchema'

export type BasicStyleType = {
  shadowColor?: string | undefined
  shadowBlur?: number
  shadowOffsetX?: number
  shadowOffsetY?: number
  glow?: GlowSpec | undefined
  globalAlpha?: number | undefined
  globalCompositeOperation?: GlobalCompositeOperation | undefined
  clip?: boolean
  src?: string
}

function assignSafeStyle(target: Record<string, any>, attr?: Record<string, any>): void {
  if (!attr || typeof attr !== 'object') return
  const keys = Object.keys(attr)
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' || k === '_onChange') continue
    target[k] = attr[k]
  }
}

export class BasicStyle {
  shadowColor: string | undefined
  shadowBlur = 0
  shadowOffsetX = 0
  shadowOffsetY = 0
  glow: GlowSpec | undefined
  src = ''
  globalAlpha: number | undefined
  globalCompositeOperation: GlobalCompositeOperation | undefined
  clip = false
  declare protected _onChange?: () => void

  constructor() {
    Object.defineProperty(this, '_onChange', {
      value: undefined,
      writable: true,
      enumerable: false,
      configurable: true
    })
  }

  bindChange(fn?: () => void): this {
    this._onChange = fn
    return this
  }

  resetToDefaults(): this {
    this.shadowColor = undefined
    this.shadowBlur = 0
    this.shadowOffsetX = 0
    this.shadowOffsetY = 0
    this.glow = undefined
    this.src = ''
    this.globalAlpha = undefined
    this.globalCompositeOperation = undefined
    this.clip = false
    return this
  }

  protected _geometryKey(): string {
    return `${this.shadowBlur}\0${this.shadowOffsetX}\0${this.shadowOffsetY}\0${this.glow?.blur ?? 0}`
  }

  syncFrom(attr: BasicStyleType = {}): this {
    const prevKey = this._geometryKey()
    this.resetToDefaults()
    assignSafeStyle(this as unknown as Record<string, any>, attr)
    if (this._geometryKey() !== prevKey) this._onChange?.()
    return this
  }

  setOption(attr: BasicStyleType = {}) {
    const prevKey = this._geometryKey()
    assignSafeStyle(this as unknown as Record<string, any>, attr)
    if (this._geometryKey() !== prevKey) this._onChange?.()
  }

  apply(ctx: CanvasRenderingContext2D) {
    const { globalAlpha, globalCompositeOperation, shadowColor, shadowBlur, shadowOffsetX, shadowOffsetY, clip } = this
    if (shadowColor) {
      ctx.shadowColor = shadowColor
      ctx.shadowBlur = shadowBlur
      ctx.shadowOffsetX = shadowOffsetX
      ctx.shadowOffsetY = shadowOffsetY
    }
    if (globalCompositeOperation) ctx.globalCompositeOperation = globalCompositeOperation
    if (globalAlpha !== undefined) ctx.globalAlpha = globalAlpha
    if (clip) ctx.clip()
  }
}
