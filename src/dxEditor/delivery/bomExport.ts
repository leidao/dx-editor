import type { IObject } from '@/dxCanvas'
import { getBuiltinSymbolById } from '@/dxEditor/customSymbol/builtinSymbols'
import {
  extractProjectCustomSymbols,
  type CustomSymbolDef
} from '@/dxEditor/customSymbol/schema'
import { normalizeDocument } from '@/monitor/document'
import type { Binding, Drawing, DrawingPage, Entity } from '@/monitor/model'
import { getActiveDrawingPage, getAllDrawingPages } from '@/monitor/pages'
import { bindingPoints } from '@/monitor/references'
import { encodeCsvWithBom } from './csvSafe'
import type { DeliveryPageScope } from './deliveryPrefs'

export type BomGroupMode = 'grouped' | 'detailed'
export type BomLedgerStatus = '已关联台账' | '未关联台账'

export type BomRow = {
  index: number
  pages: string
  code: string
  symbolType: string
  name: string
  voltage: string
  quantity: number
  pointCount: number
  ledgerStatus: BomLedgerStatus
}

export type BomExtractOptions = {
  scope?: DeliveryPageScope
  mode?: BomGroupMode
  activePageId?: string
  customSymbols?: readonly CustomSymbolDef[]
  alreadyNormalized?: boolean
}

export type BomExtractResult = {
  rows: BomRow[]
  totalQuantity: number
  skippedCount: number
  hasEquipment: boolean
}

export const BOM_CSV_HEADERS = [
  '序号',
  '所在页面',
  '设备编码',
  '图元类型',
  '名称/标注',
  '电压等级',
  '数量',
  '关联测点数',
  '台账状态'
] as const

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function getLineRole(node: IObject): 'wire' | 'busbar' | 'drawing' {
  const ud = isPlainObject(node.userData) ? node.userData : {}
  if (ud.role === 'drawing' || ud.role === 'busbar' || ud.role === 'wire') return ud.role
  return node.name === '母线' ? 'busbar' : 'wire'
}

function collectNodeBindingPointIds(ud: Record<string, unknown>, target: Set<string>) {
  if (!Array.isArray(ud.bindings)) return
  for (const rawRule of ud.bindings) {
    if (!isPlainObject(rawRule) || typeof rawRule.pointId !== 'string' || !rawRule.pointId) continue
    for (const pid of bindingPoints(rawRule as unknown as Binding)) {
      if (typeof pid === 'string' && pid) target.add(pid)
    }
  }
}

function inferSymbolTypeName(
  node: IObject,
  customById: Map<string, CustomSymbolDef>
): string {
  if (node.tag === 'Line' && getLineRole(node) === 'busbar') {
    return '母线'
  }
  const ud = isPlainObject(node.userData) ? node.userData : {}
  const rawSymId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
  if (rawSymId) {
    const builtin = getBuiltinSymbolById(rawSymId)
    if (builtin) return builtin.name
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

function nonBlankText(value: unknown): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : ''
}
function inferVoltageFromText(text: string): string {
  const match = VOLTAGE_TOKEN_RE.exec(text)
  if (!match) return '-'
  return match[1].replace(/\s+/g, ' ').trim() || '-'
}

type DetailedUnit = {
  pageNames: string[]
  code: string
  symbolType: string
  name: string
  voltage: string
  quantity: number
  pointIds: Set<string>
  ledgerStatus: BomLedgerStatus
  sortOrder: number
}

type BoundEntityAcc = {
  entity: Entity
  pageNames: Set<string>
  primaryCount: number
  shapeCount: number
  auxiliaryCount: number
  pointIds: Set<string>
  fallbackSymbolType: string
  fallbackName: string
  firstSeenOrder: number
}

/**
 * 提取工程 BOM 元件明细表（纯逻辑零 DOM 依赖、确定性排序、严格跳过非设备纯装饰图形并计数）。
 */
export function extractDrawingBom(
  drawingInput: Drawing,
  options: BomExtractOptions = {}
): BomExtractResult {
  const { scope = 'all', mode = 'grouped', alreadyNormalized = false } = options
  const doc = alreadyNormalized ? drawingInput : normalizeDocument(drawingInput)
  const { project } = doc
  const allPages = getAllDrawingPages(doc)

  let targetPages: DrawingPage[]
  if (scope === 'current') {
    const activeId = options.activePageId ?? doc.activePageId
    const found = activeId ? allPages.find(p => p.id === activeId) : undefined
    targetPages = [found ?? getActiveDrawingPage(doc)]
  } else {
    targetPages = allPages
  }

  const customById = new Map<string, CustomSymbolDef>()
  if (Array.isArray(options.customSymbols)) {
    for (const sym of options.customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customById.set(sym.id, sym)
      }
    }
  }
  for (const page of targetPages) {
    for (const extracted of extractProjectCustomSymbols(page.children)) {
      if (!customById.has(extracted.id)) {
        customById.set(extracted.id, extracted)
      }
    }
  }

  const entitiesById = new Map<string, Entity>()
  const entityOrderById = new Map<string, number>()
  project.entities.forEach((ent, idx) => {
    entitiesById.set(ent.id, ent)
    entityOrderById.set(ent.id, idx)
  })

  const projectPointsByEntity = new Map<string, string[]>()
  for (const pt of project.points) {
    const list = projectPointsByEntity.get(pt.entityId)
    if (list) list.push(pt.id)
    else projectPointsByEntity.set(pt.entityId, [pt.id])
  }

  const boundAccByKey = new Map<string, BoundEntityAcc>()
  const unboundUnits: DetailedUnit[] = []
  let skippedCount = 0
  let visitOrder = 0

  const getOrCreateBoundAcc = (entityId: string, pageId: string, pageName: string): BoundEntityAcc => {
    // all 模式下按 entityId 跨页合并统计；current 模式下仅扫单页，键同样唯一
    const key = scope === 'all' ? entityId : `${pageId}\0${entityId}`
    let acc = boundAccByKey.get(key)
    if (!acc) {
      const entity = entitiesById.get(entityId)!
      const pointIds = new Set<string>(projectPointsByEntity.get(entityId) ?? [])
      acc = {
        entity,
        pageNames: new Set([pageName]),
        primaryCount: 0,
        shapeCount: 0,
        auxiliaryCount: 0,
        pointIds,
        fallbackSymbolType: '',
        fallbackName: '',
        firstSeenOrder: entityOrderById.get(entityId) ?? visitOrder++
      }
      boundAccByKey.set(key, acc)
    } else {
      acc.pageNames.add(pageName)
    }
    return acc
  }

  for (const page of targetPages) {
    const walk = (
      items: readonly IObject[],
      depth: number,
      parentGroupEntityId?: string
    ) => {
      if (depth > 24 || !Array.isArray(items)) return
      for (const node of items) {
        if (!node || typeof node !== 'object') continue
        if (node.visible === false) continue
        if (depth === 0 && node.enableCamera === false) continue

        const ud = isPlainObject(node.userData) ? node.userData : {}
        const ownEntityId =
          typeof ud.entityId === 'string' && entitiesById.has(ud.entityId) ? ud.entityId : ''
        const validEntityId = ownEntityId || parentGroupEntityId || ''

        if (node.tag === 'Group') {
          if (ownEntityId) {
            const acc = getOrCreateBoundAcc(ownEntityId, page.id, page.name)
            acc.shapeCount += 1
            acc.auxiliaryCount += 1
            collectNodeBindingPointIds(ud, acc.pointIds)
          }
          if (Array.isArray(node.children) && node.children.length > 0) {
            walk(node.children, depth + 1, validEntityId || undefined)
          }
          continue
        }

        if (node.tag === 'Box') {
          const children = Array.isArray(node.children) ? node.children : []
          const singleTextChild =
            children.length === 1 && children[0]?.tag === 'Text' ? children[0] : null

          if (singleTextChild) {
            const childUd = isPlainObject(singleTextChild.userData) ? singleTextChild.userData : {}
            const childEntId =
              typeof childUd.entityId === 'string' && entitiesById.has(childUd.entityId)
                ? childUd.entityId
                : ''
            const effectiveBoxEntId = validEntityId || childEntId
            if (effectiveBoxEntId) {
              const acc = getOrCreateBoundAcc(effectiveBoxEntId, page.id, page.name)
              if (!ownEntityId && parentGroupEntityId) {
                // 父组合已计入 auxiliaryCount，仅归集测点绑定
              } else {
                acc.auxiliaryCount += 1
              }
              collectNodeBindingPointIds(ud, acc.pointIds)
              collectNodeBindingPointIds(childUd, acc.pointIds)
              if (!acc.fallbackName && typeof singleTextChild.text === 'string') {
                acc.fallbackName = singleTextChild.text.trim()
              }
            } else {
              skippedCount += 1
            }
            continue
          }

          if (children.length > 0) {
            if (ownEntityId) {
              const acc = getOrCreateBoundAcc(ownEntityId, page.id, page.name)
              acc.auxiliaryCount += 1
              collectNodeBindingPointIds(ud, acc.pointIds)
            }
            walk(children, depth + 1, validEntityId || undefined)
            continue
          }

          if (validEntityId) {
            const acc = getOrCreateBoundAcc(validEntityId, page.id, page.name)
            if (ownEntityId) acc.auxiliaryCount += 1
            collectNodeBindingPointIds(ud, acc.pointIds)
          } else {
            skippedCount += 1
          }
          continue
        }

        if (node.tag === 'Img') {
          if (ud.junction === true) {
            continue
          }
          const rawSymId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
          const rawWidget = typeof ud.widget === 'string' ? ud.widget.trim() : ''
          const rawPorts = Array.isArray(ud.ellipseData) ? ud.ellipseData : []

          if (!validEntityId && !rawSymId && !rawWidget && rawPorts.length === 0) {
            skippedCount += 1
            continue
          }

          const symType = inferSymbolTypeName(node, customById)
          const rawOriginalName = nonBlankText(node.name)
          const trimmedName = rawOriginalName.trim()

          if (validEntityId) {
            const acc = getOrCreateBoundAcc(validEntityId, page.id, page.name)
            acc.primaryCount += 1
            if (!acc.fallbackSymbolType) acc.fallbackSymbolType = symType
            if (!acc.fallbackName && rawOriginalName) acc.fallbackName = rawOriginalName
            collectNodeBindingPointIds(ud, acc.pointIds)
          } else {
            const pointIds = new Set<string>()
            collectNodeBindingPointIds(ud, pointIds)
            const isDefaultUnnamed =
              !trimmedName ||
              trimmedName === symType ||
              trimmedName === 'Img' ||
              trimmedName === '图元'
            const displayName = isDefaultUnnamed ? `${symType}（未命名）` : rawOriginalName
            unboundUnits.push({
              pageNames: [page.name],
              code: '-',
              symbolType: symType,
              name: displayName,
              voltage: inferVoltageFromText(trimmedName),
              quantity: 1,
              pointIds,
              ledgerStatus: '未关联台账',
              sortOrder: 100_000 + visitOrder++
            })
          }
          continue
        }

        if (node.tag === 'Line') {
          const role = getLineRole(node)
          if (role === 'wire') {
            continue
          }
          if (role === 'drawing') {
            if (!parentGroupEntityId) {
              skippedCount += 1
            }
            continue
          }
          // role === 'busbar'：保留母线
          const rawOriginalName = nonBlankText(node.name)
          const trimmedName = rawOriginalName.trim()
          if (validEntityId) {
            const acc = getOrCreateBoundAcc(validEntityId, page.id, page.name)
            acc.primaryCount += 1
            if (!acc.fallbackSymbolType) acc.fallbackSymbolType = '母线'
            if (!acc.fallbackName && rawOriginalName) acc.fallbackName = rawOriginalName
            collectNodeBindingPointIds(ud, acc.pointIds)
          } else {
            const pointIds = new Set<string>()
            collectNodeBindingPointIds(ud, pointIds)
            const isDefaultUnnamed =
              !trimmedName || trimmedName === '母线' || trimmedName === 'Line'
            const displayName = isDefaultUnnamed ? '母线（未命名）' : rawOriginalName
            unboundUnits.push({
              pageNames: [page.name],
              code: '-',
              symbolType: '母线',
              name: displayName,
              voltage: inferVoltageFromText(trimmedName),
              quantity: 1,
              pointIds,
              ledgerStatus: '未关联台账',
              sortOrder: 100_000 + visitOrder++
            })
          }
          continue
        }

        // Text（含 dsl-lbl-* / dsl-bus-lbl-*）、Rect（含表格）、Ellipse：
        // 除非显式绑定了存在于 project.entities 中的 entityId（或归属已绑定的组合），否则一律跳过并计入 skippedCount
        if (validEntityId) {
          const acc = getOrCreateBoundAcc(validEntityId, page.id, page.name)
          if (ownEntityId) {
            acc.auxiliaryCount += 1
            if (node.tag !== 'Text') {
              acc.shapeCount += 1
            }
          }
          collectNodeBindingPointIds(ud, acc.pointIds)
          if (!acc.fallbackSymbolType) {
            acc.fallbackSymbolType = inferSymbolTypeName(node, customById)
          }
          if (!acc.fallbackName) {
            const candidate =
              typeof node.name === 'string' && node.name.trim()
                ? node.name.trim()
                : typeof node.text === 'string'
                  ? node.text.trim()
                  : ''
            if (candidate) acc.fallbackName = candidate
          }
        } else {
          skippedCount += 1
        }
      }
    }

    walk(page.children, 0, undefined)
  }

  const detailedUnits: DetailedUnit[] = []
  const sortedBoundAccs = [...boundAccByKey.values()].sort(
    (a, b) => a.firstSeenOrder - b.firstSeenOrder
  )

  for (const acc of sortedBoundAccs) {
    const quantity =
      acc.primaryCount > 0 ? acc.primaryCount : acc.shapeCount > 0 ? acc.shapeCount : 1
    const ent = acc.entity
    const symbolType = nonBlankText(ent.kind) || acc.fallbackSymbolType || '设备'
    const name = nonBlankText(ent.name) || acc.fallbackName || `${symbolType.trim()}（未命名）`
    const code = nonBlankText(ent.code) || '-'
    const voltage = nonBlankText(ent.voltage) || '-'
    detailedUnits.push({
      pageNames: [...acc.pageNames],
      code,
      symbolType,
      name,
      voltage,
      quantity,
      pointIds: acc.pointIds,
      ledgerStatus: '已关联台账',
      sortOrder: acc.firstSeenOrder
    })
  }

  for (const unit of unboundUnits) {
    detailedUnits.push(unit)
  }

  let rows: BomRow[] = []

  if (mode === 'detailed') {
    rows = detailedUnits.map((unit, i) => ({
      index: i + 1,
      pages: unit.pageNames.join('、'),
      code: unit.code,
      symbolType: unit.symbolType,
      name: unit.name,
      voltage: unit.voltage,
      quantity: unit.quantity,
      pointCount: unit.pointIds.size,
      ledgerStatus: unit.ledgerStatus
    }))
  } else {
    type GroupAcc = {
      symbolType: string
      voltage: string
      ledgerStatus: BomLedgerStatus
      pageNames: Set<string>
      codes: Set<string>
      names: Set<string>
      quantity: number
      pointIds: Set<string>
      firstOrder: number
    }
    const groups = new Map<string, GroupAcc>()
    for (const unit of detailedUnits) {
      const key = `${unit.ledgerStatus}\0${unit.symbolType}\0${unit.voltage}`
      let g = groups.get(key)
      if (!g) {
        g = {
          symbolType: unit.symbolType,
          voltage: unit.voltage,
          ledgerStatus: unit.ledgerStatus,
          pageNames: new Set(unit.pageNames),
          codes: new Set(unit.code !== '-' ? [unit.code] : []),
          names: new Set([unit.name]),
          quantity: unit.quantity,
          pointIds: new Set(unit.pointIds),
          firstOrder: unit.sortOrder
        }
        groups.set(key, g)
      } else {
        for (const p of unit.pageNames) g.pageNames.add(p)
        if (unit.code !== '-') g.codes.add(unit.code)
        g.names.add(unit.name)
        g.quantity += unit.quantity
        for (const pid of unit.pointIds) g.pointIds.add(pid)
      }
    }

    const sortedGroups = [...groups.values()].sort((a, b) => {
      if (a.ledgerStatus !== b.ledgerStatus) {
        return a.ledgerStatus === '已关联台账' ? -1 : 1
      }
      return a.firstOrder - b.firstOrder
    })

    rows = sortedGroups.map((g, i) => {
      const nameList = [...g.names]
      const formattedNames =
        nameList.length <= 4
          ? nameList.join('、')
          : `${nameList.slice(0, 3).join('、')} 等 ${nameList.length} 项`
      const codeList = [...g.codes]
      return {
        index: i + 1,
        pages: [...g.pageNames].join('、'),
        code: g.ledgerStatus === '未关联台账' || codeList.length === 0 ? '-' : codeList.join('、'),
        symbolType: g.symbolType,
        name: formattedNames,
        voltage: g.voltage,
        quantity: g.quantity,
        pointCount: g.pointIds.size,
        ledgerStatus: g.ledgerStatus
      }
    })
  }

  const totalQuantity = rows.reduce((sum, r) => sum + r.quantity, 0)
  return {
    rows,
    totalQuantity,
    skippedCount,
    hasEquipment: rows.length > 0
  }
}

export function encodeBomCsv(result: BomExtractResult): string {
  return encodeCsvWithBom(
    BOM_CSV_HEADERS,
    result.rows.map(r => [
      r.index,
      r.pages,
      r.code,
      r.symbolType,
      r.name,
      r.voltage,
      r.quantity,
      r.pointCount,
      r.ledgerStatus
    ])
  )
}
