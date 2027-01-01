import type { Matrix3 } from './Matrix3'

export class Vector2 {
  private _x = 0
  private _y = 0
  readonly isVector2 = true
  declare private _onChange?: (() => void) | Set<() => void>

  constructor(x = 0, y = x) {
    this._x = x
    this._y = y
    Object.defineProperty(this, '_onChange', {
      value: undefined,
      writable: true,
      enumerable: false,
      configurable: true
    })
  }

  private _emitChange(): void {
    const cb = this._onChange
    if (!cb) return
    if (typeof cb === 'function') cb()
    else for (const fn of cb) fn()
  }

  bindChange(fn?: () => void): this {
    if (!fn) {
      this._onChange = undefined
      return this
    }
    const cur = this._onChange
    if (!cur) this._onChange = fn
    else if (typeof cur === 'function') {
      if (cur !== fn) this._onChange = new Set([cur, fn])
    } else {
      cur.add(fn)
    }
    return this
  }

  unbindChange(fn: () => void): this {
    const cur = this._onChange
    if (!cur) return this
    if (typeof cur === 'function') {
      if (cur === fn) this._onChange = undefined
    } else {
      cur.delete(fn)
      if (cur.size === 0) this._onChange = undefined
      else if (cur.size === 1) this._onChange = cur.values().next().value
    }
    return this
  }

  private _commit(nx: number, ny: number): this {
    const cx = this._x !== nx && !(Number.isNaN(this._x) && Number.isNaN(nx))
    const cy = this._y !== ny && !(Number.isNaN(this._y) && Number.isNaN(ny))
    this._x = nx
    this._y = ny
    if (cx || cy) this._emitChange()
    return this
  }

  get x(): number {
    return this._x
  }

  set x(value: number) {
    const changed = this._x !== value && !(Number.isNaN(this._x) && Number.isNaN(value))
    this._x = value
    if (changed) this._emitChange()
  }

  get y(): number {
    return this._y
  }

  set y(value: number) {
    const changed = this._y !== value && !(Number.isNaN(this._y) && Number.isNaN(value))
    this._y = value
    if (changed) this._emitChange()
  }

  get width(): number { return this._x }
  set width(value: number) { this.x = value }
  get height(): number { return this._y }
  set height(value: number) { this.y = value }
  set(x: number, y = x): this { return this._commit(x, y) }
  setScalar(scalar: number): this { return this._commit(scalar, scalar) }
  setX(x: number): this { this.x = x; return this }
  setY(y: number): this { this.y = y; return this }

  setComponent(index: number, value: number): this {
    switch (index) {
      case 0:
        this.x = value
        break
      case 1:
        this.y = value
        break
      default:
        throw new Error('index is out of range: ' + index)
    }
    return this
  }

  getComponent(index: number): number {
    switch (index) {
      case 0:
        return this._x
      case 1:
        return this._y
      default:
        throw new Error('index is out of range: ' + index)
    }
  }

  clone(): Vector2 { return new Vector2(this._x, this._y) }
  copy(v: { x: number; y: number }): this { return this._commit(v.x, v.y) }
  add(v: { x: number; y: number }): this { return this._commit(this._x + v.x, this._y + v.y) }
  addScalar(s: number): this { return this._commit(this._x + s, this._y + s) }
  addVectors(a: { x: number; y: number }, b: { x: number; y: number }): this { return this._commit(a.x + b.x, a.y + b.y) }
  addScaledVector(v: { x: number; y: number }, s: number): this { return this._commit(this._x + v.x * s, this._y + v.y * s) }
  sub(v: { x: number; y: number }): this { return this._commit(this._x - v.x, this._y - v.y) }
  subScalar(s: number): this { return this._commit(this._x - s, this._y - s) }
  subVectors(a: { x: number; y: number }, b: { x: number; y: number }): this { return this._commit(a.x - b.x, a.y - b.y) }
  multiply(v: { x: number; y: number }): this { return this._commit(this._x * v.x, this._y * v.y) }
  multiplyScalar(scalar: number): this { return this._commit(this._x * scalar, this._y * scalar) }
  divide(v: { x: number; y: number }): this { return this._commit(this._x / v.x, this._y / v.y) }
  divideScalar(scalar: number): this { return this.multiplyScalar(1 / scalar) }
  min(v: { x: number; y: number }): this { return this._commit(Math.min(this._x, v.x), Math.min(this._y, v.y)) }
  max(v: { x: number; y: number }): this { return this._commit(Math.max(this._x, v.x), Math.max(this._y, v.y)) }

  clamp(min: { x: number; y: number }, max: { x: number; y: number }): this {
    return this._commit(
      Math.max(min.x, Math.min(max.x, this._x)),
      Math.max(min.y, Math.min(max.y, this._y))
    )
  }

  clampScalar(minVal: number, maxVal: number): this {
    return this._commit(
      Math.max(minVal, Math.min(maxVal, this._x)),
      Math.max(minVal, Math.min(maxVal, this._y))
    )
  }

  clampLength(min: number, max: number): this {
    const length = this.length()
    const factor = Math.max(min, Math.min(max, length)) / (length || 1)
    return this._commit(this._x * factor, this._y * factor)
  }

  floor(): this {
    return this._commit(Math.floor(this._x), Math.floor(this._y))
  }

  ceil(): this {
    return this._commit(Math.ceil(this._x), Math.ceil(this._y))
  }

  round(): this {
    return this._commit(Math.round(this._x), Math.round(this._y))
  }

  roundToZero(): this {
    return this._commit(
      this._x < 0 ? Math.ceil(this._x) : Math.floor(this._x),
      this._y < 0 ? Math.ceil(this._y) : Math.floor(this._y)
    )
  }

  negate(): this {
    return this._commit(-this._x, -this._y)
  }

  dot(v: { x: number; y: number }): number {
    return this._x * v.x + this._y * v.y
  }

  cross(v: { x: number; y: number }): number {
    return this._x * v.y - this._y * v.x
  }

  lengthSq(): number {
    return this._x * this._x + this._y * this._y
  }

  length(): number {
    return Math.sqrt(this._x * this._x + this._y * this._y)
  }

  manhattanLength(): number {
    return Math.abs(this._x) + Math.abs(this._y)
  }

  normalize(): this {
    return this.divideScalar(this.length() || 1)
  }

  angle(): number {
    return Math.atan2(-this._y, -this._x) + Math.PI
  }

  distanceTo(v: { x: number; y: number }): number {
    return Math.sqrt(this.distanceToSquared(v))
  }

  distanceToSquared(v: { x: number; y: number }): number {
    const dx = this._x - v.x
    const dy = this._y - v.y
    return dx * dx + dy * dy
  }

  manhattanDistanceTo(v: { x: number; y: number }): number {
    return Math.abs(this._x - v.x) + Math.abs(this._y - v.y)
  }

  setLength(length: number): this {
    const factor = length / (this.length() || 1)
    return this._commit(this._x * factor, this._y * factor)
  }

  lerp(v: { x: number; y: number }, alpha: number): this {
    return this._commit(
      this._x + (v.x - this._x) * alpha,
      this._y + (v.y - this._y) * alpha
    )
  }

  lerpVectors(v1: { x: number; y: number }, v2: { x: number; y: number }, alpha: number): this {
    return this._commit(
      v1.x + (v2.x - v1.x) * alpha,
      v1.y + (v2.y - v1.y) * alpha
    )
  }

  equals(v: { x: number; y: number }): boolean {
    return v.x === this._x && v.y === this._y
  }

  fromArray(array: ArrayLike<number>, offset = 0): this {
    return this._commit(array[offset], array[offset + 1])
  }

  toArray(array: number[] = [], offset = 0): [number, number] {
    array[offset] = this._x
    array[offset + 1] = this._y
    return array as [number, number]
  }

  toJSON(): { x: number; y: number } {
    return { x: this._x, y: this._y }
  }

  rotate(angle: number): this {
    const x = this._x
    const y = this._y
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    return this._commit(x * c - y * s, x * s + y * c)
  }

  rotateAround(center: { x: number; y: number }, angle: number): this {
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const x = this._x - center.x
    const y = this._y - center.y
    return this._commit(x * c - y * s + center.x, x * s + y * c + center.y)
  }

  random(): this {
    return this._commit(Math.random(), Math.random())
  }

  lookAt(v: { x: number; y: number }): number {
    const ang = Math.atan2(v.y - this._y, v.x - this._x)
    return ang < 0 ? ang + Math.PI * 2 : ang
  }

  isEmpty(): boolean {
    return (
      this._x === Infinity ||
      Number.isNaN(this._x) ||
      this._y === Infinity ||
      Number.isNaN(this._y)
    )
  }

  applyMatrix3(m: Matrix3 | { readonly elements: ArrayLike<number> }): this {
    const x = this._x
    const y = this._y
    const e = m.elements
    return this._commit(e[0] * x + e[3] * y + e[6], e[1] * x + e[4] * y + e[7])
  }

  // 向极小值扩张
  expandMin(v: { x: number; y: number }): this {
    return this._commit(Math.min(this._x, v.x), Math.min(this._y, v.y))
  }

  // 向极大值扩张
  expandMax(v: { x: number; y: number }): this {
    return this._commit(Math.max(this._x, v.x), Math.max(this._y, v.y))
  }

  *[Symbol.iterator]() {
    yield this._x
    yield this._y
  }
}
