import type {
  BusbarSummaryItem,
  DeviceSummaryItem,
  DrawingSummary,
  NodeDetailItem,
  PageSummaryItem,
  ReadNodeDetailsOptions,
  SummarizeDrawingOptions,
  WireSummaryItem
} from '#core/ai/readerTypes'
import { getLabelAnchor } from '#core/doc/anchor'
import { buildDocIndex, getActivePageIdOf, resolveDrawingPages } from '#core/doc/indexBuilder'
import type { DocIndex } from '#core/doc/types'
import { computeIndexedWorldAabb } from '#core/geometry/bounds2d'
import { applyAffineToPoint, getAnchorWorldMatrix } from '#core/geometry/transform2d'
import { inferTopologyRole } from '#core/topology/inferRole'
import { getEffectiveLineRole, isEffectiveBusbar } from '#core/topology/lineRole'
import { isBusbarConnection, isPortConnection } from '#core/topology/wireData'
import {
  getSymbolPorts,
  isPlainObject,
  type Binding,
  type Drawing,
  type IObject,
  type Point,
  type TopologyRoleKind
} from '#core/types'

export type {
  BusbarSummaryItem,
  DeviceSummaryItem,
  DrawingSummary,
  NodeDetailItem,
  PageSummaryItem,
  ReadNodeDetailsOptions,
  SummarizeDrawingOptions,
  WireSummaryItem
}

function roundInt(v: number): number {
  const r = Math.round(v)
  return Object.is(r, -0) ? 0 : r
}

function inferCompactSymbolName(record: IObject): string {
  const ud = isPlainObject(record.userData) ? record.userData : {}
  if (typeof ud.symbolId === 'string' && ud.symbolId.trim()) return ud.symbolId.trim()
  if (ud.junction === true) return 'junction'
  if (typeof ud.widget === 'string' && ud.widget.trim()) return ud.widget.trim()
  const name = typeof record.name === 'string' ? record.name.trim() : ''
  if (name.includes('三绕组') || name.includes('三卷变')) return '三卷变'
  if (name.includes('主变') || name.includes('变压器')) return '两卷变'
  if (name.includes('分段') || name.includes('母联') || name.includes('断路器') || name.includes('开关')) return '断路器'
  if (name.includes('刀闸') || name.includes('隔离')) return '刀闸'
  if (name.includes('电源') || name.includes('进线')) return '电源'
  if (name.includes('光伏')) return '光伏阵列'
  if (name.includes('风电') || name.includes('风机')) return '风电机组'
  if (name.includes('储能')) return '储能电池簇'
  if (name.includes('接入点') || name.includes('负荷')) return '负荷'
  return name || 'Img'
}

function isConductiveOrSemanticDevice(record: IObject): boolean {
  if (record.tag !== 'Img' || record.visible === false) return false
  if (getSymbolPorts(record).length > 0) return true
  const ud = isPlainObject(record.userData) ? record.userData : {}
  return Boolean(ud.symbolId || ud.entityId || ud.topologyRole || ud.widget)
}

function formatWireEndpointRef(link: unknown): string | null {
  if (isPortConnection(link)) return `${link.targetId}:${link.portIndex}`
  if (isBusbarConnection(link)) return link.targetId
  return null
}

/** 第一段 AI 读图：生成剥离全部 SVG data URI、样式与装饰图形的低 token 结构大纲 */
export function summarizeDrawing(
  doc: Drawing,
  options: SummarizeDrawingOptions = {}
): DrawingSummary {
  const allPages = resolveDrawingPages(doc)
  const targetPageId = options.pageId ?? getActivePageIdOf(doc)
  const targetPage = allPages.find(p => p.id === targetPageId)
  if (!targetPage) {
    throw new Error(`页面 "${targetPageId}" 不存在`)
  }

  const index = buildDocIndex(doc)
  const pointsById = new Map<string, Point>((doc.project?.points ?? []).map(pt => [pt.id, pt]))
  const pages: PageSummaryItem[] = allPages.map(p => ({
    id: p.id,
    name: p.name,
    active: p.id === targetPageId
  }))

  const busbars: BusbarSummaryItem[] = []
  const devices: DeviceSummaryItem[] = []
  const wires: WireSummaryItem[] = []

  const visitPageNodes = (nodes: readonly IObject[]) => {
    for (let i = 0; i < nodes.length; i++) {
      const rec = nodes[i]
      if (!rec || typeof rec.uuid !== 'string' || rec.visible === false) continue

      if (isEffectiveBusbar(rec)) {
        const mat = getAnchorWorldMatrix(index, rec.uuid)
        const pts = Array.isArray(rec.points) ? rec.points : []
        if (mat && pts.length >= 2) {
          const p0 = applyAffineToPoint(mat, Number(pts[0][0]) || 0, Number(pts[0][1]) || 0)
          const pLast = pts[pts.length - 1]
          const p1 = applyAffineToPoint(mat, Number(pLast[0]) || 0, Number(pLast[1]) || 0)
          busbars.push({
            uuid: rec.uuid,
            name: typeof rec.name === 'string' ? rec.name : rec.uuid,
            from: [roundInt(p0[0]), roundInt(p0[1])],
            to: [roundInt(p1[0]), roundInt(p1[1])]
          })
        }
      } else if (rec.tag === 'Line' && getEffectiveLineRole(rec) === 'wire') {
        const rawConn = isPlainObject(rec.userData?.connections) ? rec.userData.connections : {}
        const from = formatWireEndpointRef(rawConn.start)
        const to = formatWireEndpointRef(rawConn.end)
        if (from !== null || to !== null) {
          wires.push({ uuid: rec.uuid, from, to })
        }
      } else if (isConductiveOrSemanticDevice(rec)) {
        const box = computeIndexedWorldAabb(index, rec.uuid)
        const ports = getSymbolPorts(rec).map((_, idx) => idx)
        const inferred = inferTopologyRole(rec, doc.project)
        const role: TopologyRoleKind = inferred?.role ?? 'passthrough'
        let closed: boolean | undefined
        if (role === 'switch' && inferred?.role === 'switch') {
          const simVal = inferred.closedPointId ? pointsById.get(inferred.closedPointId)?.simulation?.value : undefined
          closed = typeof simVal === 'boolean' ? simVal : inferred.defaultClosed
        }
        const ud = isPlainObject(rec.userData) ? rec.userData : {}
        const entityId = typeof ud.entityId === 'string' && ud.entityId ? ud.entityId : undefined
        const anchoredSet = index.labelsByHost.get(rec.uuid)
        const labels: string[] = []
        if (anchoredSet) {
          for (const lblId of anchoredSet) {
            const lblRec = index.byUuid.get(lblId)?.record
            const txt = typeof lblRec?.text === 'string' ? lblRec.text.trim() : ''
            if (txt) labels.push(txt)
          }
        }
        devices.push({
          uuid: rec.uuid,
          name: typeof rec.name === 'string' ? rec.name : rec.uuid,
          symbol: inferCompactSymbolName(rec),
          ...(entityId ? { entityId } : {}),
          role,
          ...(closed !== undefined ? { closed } : {}),
          box: box ? [roundInt(box.cx), roundInt(box.cy), roundInt(box.width), roundInt(box.height)] : [0, 0, 0, 0],
          ports,
          ...(labels.length > 0 ? { labels } : {})
        })
      }

      if (Array.isArray(rec.children) && rec.children.length > 0) {
        visitPageNodes(rec.children)
      }
    }
  }

  visitPageNodes(Array.isArray(targetPage.children) ? targetPage.children : [])

  let selected: string[] | undefined
  if (Array.isArray(options.selectedUuids) && options.selectedUuids.length > 0) {
    selected = options.selectedUuids.filter(id => index.byUuid.get(id)?.pageId === targetPageId)
  }

  return {
    projectName: doc.project?.name ?? '',
    pageId: targetPage.id,
    pageName: targetPage.name,
    pages,
    busbars,
    devices,
    wires,
    ...(selected ? { selected } : {})
  }
}

/** 将第一段结构化摘要渲染为极低 token 的紧凑可读文本（供 AI 提示词与 dx summary 使用） */
export function formatDrawingSummaryText(summary: DrawingSummary): string {
  const lines: string[] = []
  lines.push(`# 工程: ${summary.projectName || '未命名工程'}`)
  lines.push(
    `页面(${summary.pages.length}): ` +
      summary.pages.map(p => `${p.id} "${p.name}"${p.active ? '[当前]' : ''}`).join(', ')
  )
  if (summary.selected && summary.selected.length > 0) {
    lines.push(`当前选区(${summary.selected.length}): ${summary.selected.join(', ')}`)
  }
  lines.push(`母线(${summary.busbars.length}):`)
  for (const b of summary.busbars) {
    lines.push(`- ${b.uuid} "${b.name}" [${b.from[0]},${b.from[1]}]->[${b.to[0]},${b.to[1]}]`)
  }
  lines.push(`设备(${summary.devices.length}):`)
  for (const d of summary.devices) {
    const statePart = d.closed !== undefined ? `(${d.closed ? 'closed' : 'open'})` : ''
    const entPart = d.entityId ? ` ent=${d.entityId}` : ''
    const lblPart = d.labels?.length ? ` labels=${JSON.stringify(d.labels)}` : ''
    lines.push(
      `- ${d.uuid} "${d.name}" sym=${d.symbol}${entPart} role=${d.role}${statePart} box=[${d.box.join(',')}] ports=[${d.ports.join(',')}]${lblPart}`
    )
  }
  lines.push(`连线(${summary.wires.length}):`)
  for (const w of summary.wires) {
    lines.push(`- ${w.uuid}: ${w.from ?? '?'} -> ${w.to ?? '?'}`)
  }
  return lines.join('\n')
}

function sanitizeStyleWithoutSrc(rawStyle: unknown): Record<string, unknown> | undefined {
  if (!isPlainObject(rawStyle)) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawStyle)) {
    if (k === 'src') continue
    out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function collectConnectedWires(index: DocIndex, uuid: string): string[] {
  const out = new Set<string>()
  for (const id of index.wiresByDevice.get(uuid) ?? []) out.add(id)
  for (const id of index.wiresByBusbar.get(uuid) ?? []) out.add(id)
  return [...out]
}

/** 第二段 AI 读图：按指定 uuid 列表精确读取节点完整属性（默认自动剥离超长内嵌 SVG data URI） */
export function readNodeDetails(
  doc: Drawing,
  ids: readonly string[],
  options: ReadNodeDetailsOptions = {}
): NodeDetailItem[] {
  const index = buildDocIndex(doc)
  const includeSrc = Boolean(options.includeImageSrc)
  const result: NodeDetailItem[] = []

  for (let i = 0; i < ids.length; i++) {
    const entry = index.byUuid.get(ids[i])
    if (!entry) continue
    const rec = entry.record
    const ud = isPlainObject(rec.userData) ? rec.userData : {}
    const box = computeIndexedWorldAabb(index, rec.uuid)
    const ports = rec.tag === 'Img' ? getSymbolPorts(rec) : undefined
    const anchor = getLabelAnchor(rec) ?? undefined
    const anchoredSet = index.labelsByHost.get(rec.uuid)
    const connectedWires = collectConnectedWires(index, rec.uuid)
    const hasEmbeddedSrc = typeof rec.src === 'string' && rec.src.length > 0
    const style = sanitizeStyleWithoutSrc(rec.style)

    result.push({
      uuid: rec.uuid,
      pageId: entry.pageId,
      parentUuid: entry.parentUuid,
      tag: String(rec.tag ?? ''),
      name: typeof rec.name === 'string' ? rec.name : '',
      position: Array.isArray(rec.position) ? [Number(rec.position[0]) || 0, Number(rec.position[1]) || 0] : [0, 0],
      ...(Array.isArray(rec.size) ? { size: [Number(rec.size[0]) || 0, Number(rec.size[1]) || 0] } : {}),
      ...(typeof rec.width === 'number' ? { width: rec.width } : {}),
      ...(typeof rec.height === 'number' ? { height: rec.height } : {}),
      ...(Array.isArray(rec.offset) ? { offset: [Number(rec.offset[0]) || 0, Number(rec.offset[1]) || 0] } : {}),
      ...(Array.isArray(rec.scale) ? { scale: [Number(rec.scale[0]) || 1, Number(rec.scale[1]) || 1] } : {}),
      rotate: typeof rec.rotate === 'number' ? rec.rotate : 0,
      worldBox: box ? [roundInt(box.cx), roundInt(box.cy), roundInt(box.width), roundInt(box.height)] : null,
      ...(typeof rec.text === 'string' ? { text: rec.text } : {}),
      ...(Array.isArray(rec.points) ? { points: rec.points } : {}),
      ...(ports && ports.length > 0 ? { ports } : {}),
      ...(anchor ? { anchor } : {}),
      ...(anchoredSet && anchoredSet.size > 0 ? { anchoredLabelIds: [...anchoredSet] } : {}),
      ...(typeof ud.entityId === 'string' ? { entityId: ud.entityId } : {}),
      ...(typeof ud.widget === 'string' ? { widget: ud.widget } : {}),
      ...(ud.topologyRole !== undefined ? { topologyRole: ud.topologyRole } : {}),
      ...(Array.isArray(ud.bindings) ? { bindings: ud.bindings as Binding[] } : {}),
      ...(ud.connections !== undefined ? { connections: ud.connections } : {}),
      ...(connectedWires.length > 0 ? { connectedWireIds: connectedWires } : {}),
      ...(style ? { style } : {}),
      ...(hasEmbeddedSrc ? { hasEmbeddedSrc: true } : {}),
      ...(includeSrc && typeof rec.src === 'string' ? { src: rec.src } : {})
    })
  }
  return result
}

/** 确定性估算文本 token 数量（ASCII ~4 字符/token，中日韩汉字 ~1.5 token/字） */
export function estimateTokenCount(text: string): number {
  let asciiCount = 0
  let nonAsciiCount = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) <= 0x7f) asciiCount++
    else nonAsciiCount++
  }
  return Math.ceil(asciiCount / 4 + nonAsciiCount * 1.5)
}
