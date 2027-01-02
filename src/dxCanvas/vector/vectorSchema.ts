export const VECTOR_LIMITS = {
  maxPathDBytes: 16384,
  maxPathSegments: 1024,
  maxCoordAbs: 1_000_000_000,
  minGradientStops: 2,
  maxGradientStops: 8,
  maxGlowBlur: 64,
  maxPathLabelText: 256,
  minPathLabelFont: 6,
  maxPathLabelFont: 96,
  maxPathLabelOffset: 256,
  maxPathLabelSpacing: 64,
  minPatternSpacing: 2,
  maxPatternSpacing: 256,
  maxPatternStrokeWidth: 64,
  maxPatternRadius: 64,
  maxPatternAngleAbs: 3600
} as const

export const FILL_RULES = ['nonzero', 'evenodd'] as const
export type FillRule = (typeof FILL_RULES)[number]

export const FILL_PATTERN_KINDS = ['hatch-45', 'hatch-cross', 'dots', 'stripe'] as const
export type FillPatternKind = (typeof FILL_PATTERN_KINDS)[number]

export const GRADIENT_UNITS = ['userSpaceOnUse', 'objectBoundingBox'] as const
export type GradientUnits = (typeof GRADIENT_UNITS)[number]

export interface GradientStop {
  offset: number
  color: string
}

export interface LinearGradientSpec {
  type: 'linear'
  x0: number
  y0: number
  x1: number
  y1: number
  stops: GradientStop[]
  units?: GradientUnits
}

export interface RadialGradientSpec {
  type: 'radial'
  cx: number
  cy: number
  r: number
  fx?: number
  fy?: number
  r0?: number
  stops: GradientStop[]
  units?: GradientUnits
}

export type GradientSpec = LinearGradientSpec | RadialGradientSpec

export interface PatternSpec {
  type: FillPatternKind
  color: string
  background?: string
  spacing: number
  strokeWidth?: number
  angle?: number
  radius?: number
}

export interface PathLabelSpec {
  text: string
  ratio?: number
  offset?: number
  upright?: boolean
  fontSize?: number
  color?: string
  letterSpacing?: number
}

export interface GlowSpec {
  color: string
  blur: number
}

export type ClipSpec =
  | { type: 'rect'; x: number; y: number; width: number; height: number; rx?: number }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { type: 'path'; d: string; fillRule?: FillRule }

export type NormalizedPathCommand =
  | { readonly op: 'M'; readonly x: number; readonly y: number }
  | { readonly op: 'L'; readonly x: number; readonly y: number }
  | {
      readonly op: 'C'
      readonly x1: number
      readonly y1: number
      readonly x2: number
      readonly y2: number
      readonly x: number
      readonly y: number
    }
  | { readonly op: 'Z' }

export type PathParseErrorCode =
  | 'EMPTY_PATH'
  | 'PATH_TOO_LARGE'
  | 'TOO_MANY_SEGMENTS'
  | 'INVALID_COMMAND'
  | 'INVALID_NUMBER'
  | 'INVALID_FLAG'
  | 'CONTROL_CHAR'

export type PathParseResult =
  | {
      readonly ok: true
      readonly rawSegmentCount: number
      readonly commands: NormalizedPathCommand[]
    }
  | {
      readonly ok: false
      readonly code: PathParseErrorCode
      readonly message: string
    }

/** 零依赖计算 UTF-8 字节长度（纯算法，无 DOM / TextEncoder 依赖） */
export function utf8ByteCount(str: string): number {
  let bytes = 0
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code <= 0x7f) {
      bytes += 1
    } else if (code <= 0x7ff) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

export function isFillRule(val: unknown): val is FillRule {
  return val === 'nonzero' || val === 'evenodd'
}

export function isFillPatternKind(val: unknown): val is FillPatternKind {
  return val === 'hatch-45' || val === 'hatch-cross' || val === 'dots' || val === 'stripe'
}
