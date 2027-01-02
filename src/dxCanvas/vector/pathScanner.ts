import { VECTOR_LIMITS } from './vectorSchema'

export function isPathWs(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39
}

export function hasIllegalPathControlChar(d: string): boolean {
  for (let i = 0; i < d.length; i++) {
    const c = d.charCodeAt(i)
    if ((c < 0x20 && !isPathWs(c)) || c === 0x7f) return true
  }
  return false
}

export class SvgPathScanner {
  readonly text: string
  readonly len: number
  pos = 0

  constructor(text: string) {
    this.text = text
    this.len = text.length
  }

  skipWs(): void {
    while (this.pos < this.len && isPathWs(this.text.charCodeAt(this.pos))) {
      this.pos++
    }
  }

  skipWsComma(): void {
    this.skipWs()
    if (this.pos < this.len && this.text.charCodeAt(this.pos) === 0x2c) {
      this.pos++
      this.skipWs()
    }
  }

  eof(): boolean {
    this.skipWs()
    return this.pos >= this.len
  }

  peekCommand(): string | null {
    this.skipWs()
    if (this.pos >= this.len) return null
    const ch = this.text[this.pos]
    const code = ch.charCodeAt(0)
    if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      return ch
    }
    return null
  }

  hasNextNumberOrFlag(): boolean {
    const saved = this.pos
    this.skipWsComma()
    if (this.pos >= this.len) {
      this.pos = saved
      return false
    }
    const c = this.text.charCodeAt(this.pos)
    const ok = isDigit(c) || c === 0x2b || c === 0x2d || c === 0x2e
    this.pos = saved
    return ok
  }

  readFlag(): 0 | 1 | null {
    this.skipWsComma()
    if (this.pos >= this.len) return null
    const c = this.text.charCodeAt(this.pos)
    if (c === 0x30) {
      this.pos++
      return 0
    }
    if (c === 0x31) {
      this.pos++
      return 1
    }
    return null
  }

  readNumber(): number | null {
    this.skipWsComma()
    if (this.pos >= this.len) return null
    const start = this.pos
    let c = this.text.charCodeAt(this.pos)
    if (c === 0x2b || c === 0x2d) {
      this.pos++
    }
    let hasDigits = false
    while (this.pos < this.len && isDigit(this.text.charCodeAt(this.pos))) {
      this.pos++
      hasDigits = true
    }
    if (this.pos < this.len && this.text.charCodeAt(this.pos) === 0x2e) {
      this.pos++
      while (this.pos < this.len && isDigit(this.text.charCodeAt(this.pos))) {
        this.pos++
        hasDigits = true
      }
    }
    if (!hasDigits) return null

    if (this.pos < this.len) {
      c = this.text.charCodeAt(this.pos)
      if (c === 0x65 || c === 0x45) {
        const expPos = this.pos
        this.pos++
        if (this.pos < this.len) {
          const sc = this.text.charCodeAt(this.pos)
          if (sc === 0x2b || sc === 0x2d) this.pos++
        }
        let expDigits = false
        while (this.pos < this.len && isDigit(this.text.charCodeAt(this.pos))) {
          this.pos++
          expDigits = true
        }
        if (!expDigits) {
          this.pos = expPos
          return null
        }
      }
    }

    const val = Number(this.text.slice(start, this.pos))
    if (!Number.isFinite(val) || Math.abs(val) > VECTOR_LIMITS.maxCoordAbs) {
      return null
    }
    return Object.is(val, -0) ? 0 : val
  }
}
