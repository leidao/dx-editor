import type { NodeDetailItem, ReadNodeDetailsOptions } from '#core/ai/readerTypes'
import { getLabelAnchor } from '#core/doc/anchor'
import { buildDocIndex } from '#core/doc/indexBuilder'
import type { DocIndex } from '#core/doc/types'
import { computeIndexedWorldAabb } from '#core/geometry/bounds2d'
import {
  getSymbolPorts,
  isPlainObject,
  type Binding,
  type Drawing
} from '#core/types'

function roundInt(v: number): number {
  const r = Math.round(v)
  return Object.is(r, -0) ? 0 : r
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
    const ud = isPlainObject(rec.userData) ? recordUserData(rec) : {}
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

function recordUserData(rec: { readonly userData?: Record<string, unknown> }): Record<string, unknown> {
  return isPlainObject(rec.userData) ? rec.userData : {}
}
