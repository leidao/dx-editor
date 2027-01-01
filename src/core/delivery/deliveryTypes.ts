import { isPlainObject, type Drawing, type DrawingPage, type IObject } from '#core/types'
import { getEffectiveLineRole } from '#core/topology/lineRole'

export type DeliveryPageScope = 'current' | 'all'

export type SymbolPortMeta = {
  readonly name?: string
}

export type SymbolDefMeta = {
  readonly id: string
  readonly name?: string
  readonly ports?: readonly SymbolPortMeta[]
}

export type DeliverySymbolResolvers = {
  normalizeDrawing?: (drawing: Drawing) => Drawing
  resolveBuiltinSymbol?: (id: string) => SymbolDefMeta | undefined
  extractEmbeddedSymbols?: (children: readonly IObject[]) => readonly SymbolDefMeta[]
}

const DEFAULT_MAIN_PAGE_ID = 'page-main'
const DEFAULT_MAIN_PAGE_NAME = '主画面'
const VOLTAGE_TOKEN_RE = /(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)*\s*(?:kV|V|MV))\b/i

const WIDGET_TYPE_LABELS: Record<string, string> = {
  breaker: '断路器',
  tie: '母联',
  incoming: '电源',
  outgoing: '负荷',
  transformer: '变压器',
  lamp: '指示灯',
  tank: '液位罐',
  tankIso: '立体液位罐',
  readout: '数值框',
  trend: '趋势图',
  bar: '进度条'
}

export function getAllDrawingPagesCore(drawing: Drawing): DrawingPage[] {
  if (drawing && Array.isArray(drawing.pages) && drawing.pages.length > 0) {
    return drawing.pages
  }
  return [
    {
      id: DEFAULT_MAIN_PAGE_ID,
      name: DEFAULT_MAIN_PAGE_NAME,
      children: Array.isArray(drawing?.children) ? drawing.children : []
    }
  ]
}

export function getActiveDrawingPageCore(drawing: Drawing): DrawingPage {
  const pages = getAllDrawingPagesCore(drawing)
  if (drawing?.activePageId) {
    const found = pages.find(page => page.id === drawing.activePageId)
    if (found) return found
  }
  return pages[0]
}

export function selectTargetPages(
  doc: Drawing,
  scope: DeliveryPageScope,
  activePageId?: string
): DrawingPage[] {
  const allPages = getAllDrawingPagesCore(doc)
  if (scope === 'current') {
    const targetId = activePageId ?? doc.activePageId
    const found = targetId ? allPages.find(p => p.id === targetId) : undefined
    return [found ?? getActiveDrawingPageCore(doc)]
  }
  return allPages
}

export function extractEmbeddedSymbolsFallback(children: readonly IObject[]): SymbolDefMeta[] {
  const out: SymbolDefMeta[] = []
  const seen = new Set<string>()
  const walk = (items: readonly IObject[], depth: number) => {
    if (depth > 24 || !Array.isArray(items)) return
    for (const node of items) {
      if (!node || typeof node !== 'object') continue
      if (node.tag === 'Img' && isPlainObject(node.userData)) {
        const symId = typeof node.userData.symbolId === 'string' ? node.userData.symbolId.trim() : ''
        if (symId && !seen.has(symId)) {
          seen.add(symId)
          const rawPorts = Array.isArray(node.userData.ellipseData) ? node.userData.ellipseData : []
          out.push({
            id: symId,
            name: typeof node.name === 'string' && node.name.trim() ? node.name.trim() : symId,
            ports: rawPorts.map((p: unknown) => ({
              name: isPlainObject(p) && typeof p.name === 'string' ? p.name : undefined
            }))
          })
        }
      }
      if (Array.isArray(node.children) && node.children.length > 0) {
        walk(node.children, depth + 1)
      }
    }
  }
  walk(children, 0)
  return out
}

export function buildCustomSymbolsMap(
  targetPages: readonly DrawingPage[],
  customSymbols?: readonly SymbolDefMeta[],
  extractEmbedded?: (children: readonly IObject[]) => readonly SymbolDefMeta[]
): Map<string, SymbolDefMeta> {
  const customById = new Map<string, SymbolDefMeta>()
  if (Array.isArray(customSymbols)) {
    for (const sym of customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) customById.set(sym.id, sym)
    }
  }
  const extractor = extractEmbedded ?? extractEmbeddedSymbolsFallback
  for (const page of targetPages) {
    for (const extracted of extractor(page.children)) {
      if (!customById.has(extracted.id)) customById.set(extracted.id, extracted)
    }
  }
  return customById
}

export function collectNodeBindingPointIds(ud: Record<string, unknown>, target: Set<string>) {
  if (!Array.isArray(ud.bindings)) return
  for (const rawRule of ud.bindings) {
    if (!isPlainObject(rawRule) || typeof rawRule.pointId !== 'string' || !rawRule.pointId) continue
    target.add(rawRule.pointId)
    if (typeof rawRule.closedPointId === 'string' && rawRule.closedPointId) {
      target.add(rawRule.closedPointId)
    }
  }
}

export function nonBlankText(value: unknown): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : ''
}

export function inferVoltageFromText(text: string): string {
  const match = VOLTAGE_TOKEN_RE.exec(text)
  if (!match) return '-'
  return match[1].replace(/\s+/g, ' ').trim() || '-'
}

export function inferSymbolTypeName(
  node: IObject,
  customById: Map<string, SymbolDefMeta>,
  resolveBuiltinSymbol?: (id: string) => SymbolDefMeta | undefined
): string {
  if (node.tag === 'Line' && getEffectiveLineRole(node) === 'busbar') {
    return '母线'
  }
  const ud = isPlainObject(node.userData) ? node.userData : {}
  const rawSymId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
  if (rawSymId) {
    const builtin = resolveBuiltinSymbol?.(rawSymId)
    if (builtin?.name) return builtin.name
    const custom = customById.get(rawSymId)
    if (custom) return custom.name || custom.id
    return rawSymId
  }
  const widget = typeof ud.widget === 'string' ? ud.widget.trim() : ''
  if (widget && WIDGET_TYPE_LABELS[widget]) {
    return WIDGET_TYPE_LABELS[widget]
  }
  const rawName = typeof node.name === 'string' ? node.name.trim() : ''
  if (rawName.includes('断路器')) return '断路器'
  if (rawName.includes('母联') || rawName.includes('分段')) return '母联'
  if (rawName.includes('刀闸') || rawName.includes('隔离开关')) return '隔离开关'
  if (rawName.includes('主变') || rawName.includes('变压器')) return '变压器'
  if (rawName.includes('互感器')) return '互感器'
  if (rawName.includes('电源') || rawName.includes('进线')) return '电源'
  if (rawName.includes('出线') || rawName.includes('馈线') || rawName.includes('负荷')) return '负荷'
  if (node.tag === 'Rect' && ud.table) return '表格'
  if (node.tag === 'Img') return '自定义图元'
  return '设备图元'
}
