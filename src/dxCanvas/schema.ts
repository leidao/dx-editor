import type { LineJumpArc } from './objects/Line'
import type { IObject, Object2DType, SymbolPortData, SymbolPortDir } from './objects/types'
import { arcToCubicCommands } from './vector/pathArc'
import { formatNormalizedPathD, parseSvgPathD } from './vector/pathParser'
import {
  FILL_PATTERN_KINDS,
  FILL_RULES,
  GRADIENT_UNITS,
  isFillPatternKind,
  isFillRule,
  utf8ByteCount,
  VECTOR_LIMITS,
  type ClipSpec,
  type FillPatternKind,
  type FillRule,
  type GlowSpec,
  type GradientSpec,
  type GradientStop,
  type GradientUnits,
  type LinearGradientSpec,
  type NormalizedPathCommand,
  type PathLabelSpec,
  type PathParseErrorCode,
  type PathParseResult,
  type PatternSpec,
  type RadialGradientSpec
} from './vector/vectorSchema'

export type PathPoint = [number, number]
export type PathKind = 'straight' | 'arc' | 'curve'

export const drawingNames: Record<PathKind, string> = {
  straight: '直线',
  arc: '圆弧',
  curve: '曲线'
}

export const MAX_CURVE_KNOTS = 2048

export const TABLE_LIMITS = {
  rows: 50,
  columns: 12,
  text: 256,
  minFont: 8,
  maxFont: 72
}

export type DrawingTable = {
  cells: string[][]
  color: string
  fontSize: number
  header: boolean
}

export function emptyTable(rows = 4, columns = 3): DrawingTable {
  return {
    header: true,
    fontSize: 14,
    color: '#213654',
    cells: Array.from({ length: rows }, () => Array<string>(columns).fill(''))
  }
}

export {
  arcToCubicCommands,
  FILL_PATTERN_KINDS,
  FILL_RULES,
  formatNormalizedPathD,
  GRADIENT_UNITS,
  isFillPatternKind,
  isFillRule,
  parseSvgPathD,
  utf8ByteCount,
  VECTOR_LIMITS
}

export type {
  ClipSpec,
  FillPatternKind,
  FillRule,
  GlowSpec,
  GradientSpec,
  GradientStop,
  GradientUnits,
  IObject,
  LinearGradientSpec,
  LineJumpArc,
  NormalizedPathCommand,
  Object2DType,
  PathLabelSpec,
  PathParseErrorCode,
  PathParseResult,
  PatternSpec,
  RadialGradientSpec,
  SymbolPortData,
  SymbolPortDir
}
