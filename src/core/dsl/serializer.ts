import { extractConnectionsAndTies, inferLayoutDirection } from '#core/dsl/serializerEdges'
import { flattenAndAssignScene } from '#core/dsl/serializerFlatten'
import {
  compareDeterministicOrder,
  escapeDslQuoted,
  formatTerminalEndpoint,
  type FlattenedBus,
  type FlattenedDevice
} from '#core/dsl/serializerModel'
import { sanitizeDslLabel } from '#core/dsl/textSanitizer'
import type { SerializeDslOptions, SerializeDslResult } from '#core/dsl/types'
import {
  isPlainObject,
  MAX_PAGE_NAME_LENGTH,
  type Drawing,
  type IObject,
  type Project
} from '#core/types'

export type { SerializeDslOptions, SerializeDslResult }

/**
 * 纯函数反导出：将画布图元树（含嵌套 Group、连接点 Junction、母联、自定义图元与装饰层）还原为规范中文 DSL。
 * 零 DOM 依赖、零画布修改、多次调用字节级 100% 确定性一致。
 */
export function serializeDrawingToDsl(
  childrenInput: readonly IObject[],
  project?: Project,
  options?: SerializeDslOptions
): SerializeDslResult {
  const rawChildren: readonly IObject[] = Array.isArray(childrenInput)
    ? childrenInput
    : isPlainObject(childrenInput) && Array.isArray((childrenInput as unknown as Drawing).children)
      ? (childrenInput as unknown as Drawing).children
      : []

  const { buses, devices, junctions, wires, skippedItems } = flattenAndAssignScene(
    rawChildren,
    project,
    options?.customSymbols
  )

  const direction = inferLayoutDirection(buses, wires)
  const { arrowEdges, tieLines } = extractConnectionsAndTies(
    buses,
    devices,
    junctions,
    wires,
    direction
  )

  const skippedDecorativeCount = skippedItems.length
  const skippedTypesSet = new Set<string>()
  for (const item of skippedItems) {
    skippedTypesSet.add(item.category)
  }
  const skippedTypes = [...skippedTypesSet]

  const rawPageName = options?.pageName?.trim() || project?.name?.trim() || '未命名工程'
  const safePageName = sanitizeDslLabel(rawPageName, MAX_PAGE_NAME_LENGTH) || '未命名工程'

  const lines: string[] = []
  if (skippedDecorativeCount > 0) {
    lines.push(`# 提示：已跳过 ${skippedDecorativeCount} 个纯装饰/标注图形（不会修改原画布）`)
  }
  lines.push(`页面 "${escapeDslQuoted(safePageName)}"`)
  lines.push(`方向: ${direction === 'lr' ? '左右' : '上下'}`)

  const orderedDecls: Array<
    { kind: 'bus'; item: FlattenedBus } | { kind: 'device'; item: FlattenedDevice }
  > = [
    ...buses.map(item => ({ kind: 'bus' as const, item })),
    ...devices.map(item => ({ kind: 'device' as const, item }))
  ].sort((a, b) => compareDeterministicOrder(a.item, b.item))

  if (orderedDecls.length > 0) {
    lines.push('')
    for (const entry of orderedDecls) {
      if (entry.kind === 'bus') {
        const b = entry.item
        const vPart = b.voltage ? ` [电压=${b.voltage}]` : ''
        lines.push(`母线 ${b.dslId} "${escapeDslQuoted(b.label)}"${vPart}`)
      } else {
        const d = entry.item
        const attrs: string[] = []
        if (d.switchStateAttr) attrs.push(d.switchStateAttr)
        if (d.roleAttr) attrs.push(d.roleAttr)
        const attrPart = attrs.length > 0 ? ` ${attrs.join(' ')}` : ''
        lines.push(`${d.symbolTypeToken} ${d.dslId} "${escapeDslQuoted(d.label)}"${attrPart}`)
      }
    }
  }

  if (tieLines.length > 0 || arrowEdges.length > 0) {
    lines.push('')
    for (const tie of tieLines) {
      lines.push(tie.text)
    }
    for (const edge of arrowEdges) {
      lines.push(`${formatTerminalEndpoint(edge.from)} -> ${formatTerminalEndpoint(edge.to)}`)
    }
  }

  const dsl = `${lines.join('\n')}\n`
  const nodeCount = buses.length + devices.length
  const edgeCount = arrowEdges.length + tieLines.length * 2

  return {
    dsl,
    nodeCount,
    edgeCount,
    skippedDecorativeCount,
    skippedTypes
  }
}

export const serializeCanvasToDsl = serializeDrawingToDsl
