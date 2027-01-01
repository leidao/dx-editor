import { encodeCsvWithBom } from '#core/delivery/csvSafe'
import { formatBomRows, type DetailedUnit } from '#core/delivery/bomGroup'
import {
  buildCustomSymbolsMap,
  collectNodeBindingPointIds,
  inferSymbolTypeName,
  inferVoltageFromText,
  nonBlankText,
  selectTargetPages,
  type DeliveryPageScope,
  type DeliverySymbolResolvers,
  type SymbolDefMeta
} from '#core/delivery/deliveryTypes'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import { isPlainObject, type Drawing, type Entity, type IObject } from '#core/types'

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

export type BomExtractOptions = DeliverySymbolResolvers & {
  scope?: DeliveryPageScope
  mode?: BomGroupMode
  activePageId?: string
  customSymbols?: readonly SymbolDefMeta[]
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

export function extractDrawingBom(
  drawingInput: Drawing,
  options: BomExtractOptions = {}
): BomExtractResult {
  const { scope = 'all', mode = 'grouped', alreadyNormalized = false } = options
  const doc =
    !alreadyNormalized && options.normalizeDrawing
      ? options.normalizeDrawing(drawingInput)
      : drawingInput
  const { project } = doc
  const targetPages = selectTargetPages(doc, scope, options.activePageId)
  const customById = buildCustomSymbolsMap(
    targetPages,
    options.customSymbols,
    options.extractEmbeddedSymbols
  )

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
    const key = scope === 'all' ? entityId : `${pageId}\0${entityId}`
    let acc = boundAccByKey.get(key)
    if (!acc) {
      acc = {
        entity: entitiesById.get(entityId)!,
        pageNames: new Set([pageName]),
        primaryCount: 0,
        shapeCount: 0,
        auxiliaryCount: 0,
        pointIds: new Set<string>(projectPointsByEntity.get(entityId) ?? []),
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
    const walk = (items: readonly IObject[], depth: number, parentGroupEntityId?: string) => {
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
              if (!(!ownEntityId && parentGroupEntityId)) acc.auxiliaryCount += 1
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
          if (ud.junction === true) continue
          const rawSymId = typeof ud.symbolId === 'string' ? ud.symbolId.trim() : ''
          const rawWidget = typeof ud.widget === 'string' ? ud.widget.trim() : ''
          const rawPorts = Array.isArray(ud.ellipseData) ? ud.ellipseData : []
          if (!validEntityId && !rawSymId && !rawWidget && rawPorts.length === 0) {
            skippedCount += 1
            continue
          }
          const symType = inferSymbolTypeName(node, customById, options.resolveBuiltinSymbol)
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
              !trimmedName || trimmedName === symType || trimmedName === 'Img' || trimmedName === '图元'
            unboundUnits.push({
              pageNames: [page.name],
              code: '-',
              symbolType: symType,
              name: isDefaultUnnamed ? `${symType}（未命名）` : rawOriginalName,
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
          const role = getEffectiveLineRole(node)
          if (role === 'wire') continue
          if (role === 'drawing') {
            if (!parentGroupEntityId) skippedCount += 1
            continue
          }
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
            const isDefaultUnnamed = !trimmedName || trimmedName === '母线' || trimmedName === 'Line'
            unboundUnits.push({
              pageNames: [page.name],
              code: '-',
              symbolType: '母线',
              name: isDefaultUnnamed ? '母线（未命名）' : rawOriginalName,
              voltage: inferVoltageFromText(trimmedName),
              quantity: 1,
              pointIds,
              ledgerStatus: '未关联台账',
              sortOrder: 100_000 + visitOrder++
            })
          }
          continue
        }

        if (validEntityId) {
          const acc = getOrCreateBoundAcc(validEntityId, page.id, page.name)
          if (ownEntityId) {
            acc.auxiliaryCount += 1
            if (node.tag !== 'Text') acc.shapeCount += 1
          }
          collectNodeBindingPointIds(ud, acc.pointIds)
          if (!acc.fallbackSymbolType) {
            acc.fallbackSymbolType = inferSymbolTypeName(node, customById, options.resolveBuiltinSymbol)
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

  const boundUnits: DetailedUnit[] = [...boundAccByKey.values()]
    .sort((a, b) => a.firstSeenOrder - b.firstSeenOrder)
    .map((acc): DetailedUnit => {
      const ent = acc.entity
      const symbolType = nonBlankText(ent.kind) || acc.fallbackSymbolType || '设备'
      return {
        pageNames: [...acc.pageNames],
        code: nonBlankText(ent.code) || '-',
        symbolType,
        name: nonBlankText(ent.name) || acc.fallbackName || `${symbolType.trim()}（未命名）`,
        voltage: nonBlankText(ent.voltage) || '-',
        quantity: 1,
        pointIds: acc.pointIds,
        ledgerStatus: '已关联台账',
        sortOrder: acc.firstSeenOrder
      }
    })
  const rows = formatBomRows([...boundUnits, ...unboundUnits], mode)

  return {
    rows,
    totalQuantity: rows.reduce((sum, r) => sum + r.quantity, 0),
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
