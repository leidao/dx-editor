import {
  BOM_CSV_HEADERS,
  encodeBomCsv,
  extractDrawingBom as extractDrawingBomCore,
  type BomExtractOptions as CoreBomExtractOptions,
  type BomExtractResult,
  type BomGroupMode,
  type BomLedgerStatus,
  type BomRow
} from '#core/delivery/bom'
import { getBuiltinSymbolById } from '@/dxEditor/customSymbol/builtinSymbols'
import { extractProjectCustomSymbols, type CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import { normalizeDocument } from '@/monitor/document'
import type { Drawing } from '@/monitor/model'
import type { DeliveryPageScope } from './deliveryPrefs'

export {
  BOM_CSV_HEADERS,
  encodeBomCsv,
  type BomExtractResult,
  type BomGroupMode,
  type BomLedgerStatus,
  type BomRow
}

export type BomExtractOptions = Omit<CoreBomExtractOptions, 'customSymbols'> & {
  scope?: DeliveryPageScope
  customSymbols?: readonly CustomSymbolDef[]
}

export function extractDrawingBom(
  drawingInput: Drawing,
  options: BomExtractOptions = {}
): BomExtractResult {
  return extractDrawingBomCore(drawingInput, {
    normalizeDrawing: normalizeDocument,
    resolveBuiltinSymbol: getBuiltinSymbolById,
    extractEmbeddedSymbols: extractProjectCustomSymbols,
    ...options
  })
}
