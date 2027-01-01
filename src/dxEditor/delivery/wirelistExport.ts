import {
  encodeWirelistCsv,
  extractDrawingWirelist as extractDrawingWirelistCore,
  OPEN_ENDED_TERMINAL_LABEL,
  resolveDevicePortName as resolveDevicePortNameCore,
  WIRELIST_CSV_HEADERS,
  type WirelistConnectionType,
  type WirelistExtractOptions as CoreWirelistExtractOptions,
  type WirelistExtractResult,
  type WirelistRow
} from '#core/delivery/wirelist'
import type { SymbolDefMeta } from '#core/delivery/deliveryTypes'
import type { PortCarrier } from '#core/types'
import { getBuiltinSymbolById } from '@/dxEditor/customSymbol/builtinSymbols'
import { extractProjectCustomSymbols, type CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import { normalizeDocument } from '@/monitor/document'
import type { Drawing } from '@/monitor/model'
import type { DeliveryPageScope } from './deliveryPrefs'

export {
  encodeWirelistCsv,
  OPEN_ENDED_TERMINAL_LABEL,
  WIRELIST_CSV_HEADERS,
  type WirelistConnectionType,
  type WirelistExtractResult,
  type WirelistRow
}

export type WirelistExtractOptions = Omit<CoreWirelistExtractOptions, 'customSymbols'> & {
  scope?: DeliveryPageScope
  customSymbols?: readonly CustomSymbolDef[]
}

export function resolveDevicePortName(
  dev: PortCarrier,
  portIndex: number,
  customById?: Map<string, CustomSymbolDef | SymbolDefMeta>
): string {
  return resolveDevicePortNameCore(dev, portIndex, customById, getBuiltinSymbolById)
}

export function extractDrawingWirelist(
  drawingInput: Drawing,
  options: WirelistExtractOptions = {}
): WirelistExtractResult {
  return extractDrawingWirelistCore(drawingInput, {
    normalizeDrawing: normalizeDocument,
    resolveBuiltinSymbol: getBuiltinSymbolById,
    extractEmbeddedSymbols: extractProjectCustomSymbols,
    ...options
  })
}
