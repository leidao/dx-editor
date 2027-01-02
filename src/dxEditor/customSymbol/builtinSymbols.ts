import {
  getBuiltinSymbolGroups as getCoreBuiltinSymbolGroups,
  isBuiltinSymbolId,
  isLegacyCoreBuiltinSymbolId,
  type CoreSymbolDef
} from '#core/symbol/catalog'
import { checkImage } from '@/monitor/document'
import { validateCustomSymbolDef, type CustomSymbolDef } from './schema'

export { isBuiltinSymbolId, isLegacyCoreBuiltinSymbolId }

export type BuiltinSymbolGroup = {
  readonly key: string
  readonly name: string
  readonly defaultCollapsed: boolean
  readonly symbols: readonly CustomSymbolDef[]
}

const BUILTIN_UPDATED_AT = 1735560000000

function deepFreezeDef(def: CustomSymbolDef): CustomSymbolDef {
  Object.freeze(def.keywords)
  Object.freeze(def.baseSize)
  for (const p of def.ports) Object.freeze(p)
  Object.freeze(def.ports)
  if (def.template) Object.freeze(def.template)
  return Object.freeze(def)
}

function toCustomSymbolDef(item: CoreSymbolDef): CustomSymbolDef {
  checkImage(item.svgSrc)
  return deepFreezeDef(
    validateCustomSymbolDef({
      id: item.id,
      name: item.name,
      category: item.category,
      keywords: [...item.keywords],
      baseSize: [item.baseSize[0], item.baseSize[1]],
      svgSrc: item.svgSrc,
      ports: item.ports.map(p => ({ ...p })),
      updatedAt: BUILTIN_UPDATED_AT
    })
  )
}

let cachedGroups: readonly BuiltinSymbolGroup[] | null = null
let cachedAll: readonly CustomSymbolDef[] | null = null
let cachedById: Map<string, CustomSymbolDef> | null = null

function ensureAdaptedBuiltins(): {
  groups: readonly BuiltinSymbolGroup[]
  all: readonly CustomSymbolDef[]
  byId: Map<string, CustomSymbolDef>
} {
  if (cachedGroups && cachedAll && cachedById) {
    return { groups: cachedGroups, all: cachedAll, byId: cachedById }
  }
  const all: CustomSymbolDef[] = []
  const byId = new Map<string, CustomSymbolDef>()
  const groups = getCoreBuiltinSymbolGroups().map(g => {
    const symbols = g.symbols.map(sym => {
      const adapted = toCustomSymbolDef(sym)
      all.push(adapted)
      byId.set(adapted.id, adapted)
      return adapted
    })
    return Object.freeze({
      key: g.key,
      name: g.name,
      defaultCollapsed: g.defaultCollapsed,
      symbols: Object.freeze(symbols)
    })
  })
  cachedGroups = Object.freeze(groups)
  cachedAll = Object.freeze(all)
  cachedById = byId
  return { groups: cachedGroups, all: cachedAll, byId }
}

export function getBuiltinSymbolGroups(): readonly BuiltinSymbolGroup[] {
  return ensureAdaptedBuiltins().groups
}

export function listBuiltinSymbols(): readonly CustomSymbolDef[] {
  return ensureAdaptedBuiltins().all
}

export function getBuiltinSymbolById(id: string): CustomSymbolDef | undefined {
  return ensureAdaptedBuiltins().byId.get(id)
}

export function searchBuiltinSymbols(query: string): CustomSymbolDef[] {
  const all = listBuiltinSymbols()
  const term = typeof query === 'string' ? query.trim().toLocaleLowerCase() : ''
  if (!term) return [...all]
  return all.filter(sym =>
    [sym.name, ...sym.keywords].some(val => val.toLocaleLowerCase().includes(term))
  )
}
