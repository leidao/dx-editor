import {
  compareDeterministicOrder,
  formatTerminalEndpoint,
  orientPairByFlow,
  type FlattenedBus,
  type FlattenedDevice,
  type FlattenedJunction,
  type FlattenedWire,
  type TerminalRef
} from '#core/dsl/serializerModel'
import type { DslDirection } from '#core/dsl/types'
import { DisjointSet } from '#core/topology/topologyCore'
import { isPlainObject } from '#core/types'

export type ExtractedEdge = {
  from: TerminalRef
  to: TerminalRef
  sortKey: string
}

export function inferLayoutDirection(
  buses: readonly FlattenedBus[],
  wires: readonly FlattenedWire[]
): DslDirection {
  if (buses.length > 0) {
    let horizSpan = 0
    let vertSpan = 0
    for (const bus of buses) {
      horizSpan += bus.aabb.maxX - bus.aabb.minX
      vertSpan += bus.aabb.maxY - bus.aabb.minY
    }
    return vertSpan > horizSpan * 1.15 ? 'lr' : 'tb'
  }
  if (wires.length > 0) {
    let sumDx = 0
    let sumDy = 0
    for (const w of wires) {
      if (w.worldPoints.length < 2) continue
      const p0 = w.worldPoints[0]
      const pN = w.worldPoints[w.worldPoints.length - 1]
      sumDx += Math.abs(pN[0] - p0[0])
      sumDy += Math.abs(pN[1] - p0[1])
    }
    if (sumDx > sumDy * 1.15) return 'lr'
  }
  return 'tb'
}

/**
 * 解析全部导线端点、执行 Junction 星型簇收缩，并还原同层母联 `--` 语句。
 */
export function extractConnectionsAndTies(
  buses: readonly FlattenedBus[],
  devices: readonly FlattenedDevice[],
  junctions: readonly FlattenedJunction[],
  wires: readonly FlattenedWire[],
  direction: DslDirection
): {
  arrowEdges: ExtractedEdge[]
  tieLines: Array<{ sortKey: string; text: string }>
} {
  const busByUuid = new Map<string, FlattenedBus>(buses.map(b => [b.uuid, b]))
  const devByUuid = new Map<string, FlattenedDevice>(devices.map(d => [d.uuid, d]))
  const junctionByUuid = new Map<string, FlattenedJunction>(junctions.map(j => [j.uuid, j]))

  type ResolvedWireEnd =
    | { kind: 'terminal'; term: TerminalRef }
    | { kind: 'junction'; junctionIdx: number }

  const junctionIdxByUuid = new Map<string, number>()
  junctions.forEach((j, idx) => junctionIdxByUuid.set(j.uuid, idx))
  const junctionDsu = new DisjointSet(junctions.length)
  const pendingClusterAttachments: Array<{ junctionIdx: number; term: TerminalRef }> = []

  const rawEdges: ExtractedEdge[] = []
  const seenEdgeKeys = new Set<string>()

  const pushUniqueEdge = (a: TerminalRef, b: TerminalRef) => {
    if (a.uuid === b.uuid) return
    const [from, to] = orientPairByFlow(a, b, direction)
    const epFrom = formatTerminalEndpoint(from)
    const epTo = formatTerminalEndpoint(to)
    const undirectedKey = epFrom <= epTo ? `${epFrom}|${epTo}` : `${epTo}|${epFrom}`
    if (seenEdgeKeys.has(undirectedKey)) return
    seenEdgeKeys.add(undirectedKey)
    const prim = direction === 'tb' ? Math.round(from.aabb.cy / 20) : Math.round(from.aabb.cx / 20)
    const cross = direction === 'tb' ? Math.round(from.aabb.cx / 20) : Math.round(from.aabb.cy / 20)
    const sortKey = `${String(prim + 100000).padStart(7, '0')}:${String(cross + 100000).padStart(7, '0')}:${epFrom}->${epTo}`
    rawEdges.push({ from, to, sortKey })
  }

  const resolveEndpoint = (link: unknown): ResolvedWireEnd | null => {
    if (!isPlainObject(link) || typeof link.targetId !== 'string' || !link.targetId) return null
    const targetId = link.targetId
    const jIdx = junctionIdxByUuid.get(targetId)
    if (jIdx !== undefined && junctionByUuid.has(targetId)) {
      return { kind: 'junction', junctionIdx: jIdx }
    }
    const bus = busByUuid.get(targetId)
    if (bus) {
      return {
        kind: 'terminal',
        term: { kind: 'bus', uuid: bus.uuid, dslId: bus.dslId, aabb: bus.aabb }
      }
    }
    const dev = devByUuid.get(targetId)
    if (dev) {
      const portIndex =
        typeof link.portIndex === 'number' &&
        Number.isInteger(link.portIndex) &&
        link.portIndex >= 0
          ? link.portIndex
          : 0
      return {
        kind: 'terminal',
        term: {
          kind: 'device',
          uuid: dev.uuid,
          dslId: dev.dslId,
          portIndex,
          portCount: dev.portCount,
          effectiveRole: dev.effectiveRole,
          aabb: dev.aabb
        }
      }
    }
    return null
  }

  const sortedWires = [...wires].sort((a, b) => (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0))
  for (const w of sortedWires) {
    const ud = isPlainObject(w.node.userData) ? w.node.userData : {}
    const conns = isPlainObject(ud.connections) ? ud.connections : undefined
    if (!conns) continue
    const startEnd = resolveEndpoint(conns.start)
    const finishEnd = resolveEndpoint(conns.end)
    if (!startEnd || !finishEnd) continue

    if (startEnd.kind === 'terminal' && finishEnd.kind === 'terminal') {
      pushUniqueEdge(startEnd.term, finishEnd.term)
    } else if (startEnd.kind === 'junction' && finishEnd.kind === 'junction') {
      junctionDsu.union(startEnd.junctionIdx, finishEnd.junctionIdx)
    } else if (startEnd.kind === 'junction' && finishEnd.kind === 'terminal') {
      pendingClusterAttachments.push({ junctionIdx: startEnd.junctionIdx, term: finishEnd.term })
    } else if (startEnd.kind === 'terminal' && finishEnd.kind === 'junction') {
      pendingClusterAttachments.push({ junctionIdx: finishEnd.junctionIdx, term: startEnd.term })
    }
  }

  if (pendingClusterAttachments.length > 0) {
    const clusterTerms = new Map<number, Map<string, TerminalRef>>()
    for (const att of pendingClusterAttachments) {
      const root = junctionDsu.find(att.junctionIdx)
      let termMap = clusterTerms.get(root)
      if (!termMap) {
        termMap = new Map()
        clusterTerms.set(root, termMap)
      }
      const key =
        att.term.kind === 'bus'
          ? `bus:${att.term.uuid}`
          : `dev:${att.term.uuid}:${att.term.portIndex}`
      if (!termMap.has(key)) termMap.set(key, att.term)
    }

    const sortedRoots = [...clusterTerms.keys()].sort((a, b) => a - b)
    for (const root of sortedRoots) {
      const terms = [...clusterTerms.get(root)!.values()]
      if (terms.length < 2) continue
      const busTerms = terms
        .filter((t): t is Extract<TerminalRef, { kind: 'bus' }> => t.kind === 'bus')
        .sort(compareDeterministicOrder)
      if (busTerms.length > 0) {
        const hubBus = busTerms[0]
        for (const t of terms) {
          if (t.uuid !== hubBus.uuid) pushUniqueEdge(hubBus, t)
        }
      } else {
        terms.sort((a, b) => {
          const roleA = a.kind === 'device' ? a.effectiveRole : 'passthrough'
          const roleB = b.kind === 'device' ? b.effectiveRole : 'passthrough'
          if (roleA === 'source' && roleB !== 'source') return -1
          if (roleB === 'source' && roleA !== 'source') return 1
          const primA = direction === 'tb' ? a.aabb.cy : a.aabb.cx
          const primB = direction === 'tb' ? b.aabb.cy : b.aabb.cx
          if (Math.abs(primA - primB) > 12) return primA - primB
          return compareDeterministicOrder(a, b)
        })
        const trunk = terms[0]
        for (let i = 1; i < terms.length; i++) {
          if (terms[i].uuid !== trunk.uuid) pushUniqueEdge(trunk, terms[i])
        }
      }
    }
  }

  const incidentEdgeIndicesByDevUuid = new Map<string, number[]>()
  rawEdges.forEach((edge, idx) => {
    if (edge.from.kind === 'device') {
      const list = incidentEdgeIndicesByDevUuid.get(edge.from.uuid) ?? []
      list.push(idx)
      incidentEdgeIndicesByDevUuid.set(edge.from.uuid, list)
    }
    if (edge.to.kind === 'device') {
      const list = incidentEdgeIndicesByDevUuid.get(edge.to.uuid) ?? []
      list.push(idx)
      incidentEdgeIndicesByDevUuid.set(edge.to.uuid, list)
    }
  })

  const consumedTieEdgeIndices = new Set<number>()
  const tieLines: Array<{ sortKey: string; text: string }> = []

  for (const dev of devices) {
    if (dev.portCount !== 2 || dev.effectiveRole !== 'switch') continue
    const inc = incidentEdgeIndicesByDevUuid.get(dev.uuid)
    if (!inc || inc.length !== 2) continue
    const [eIdx1, eIdx2] = inc
    if (consumedTieEdgeIndices.has(eIdx1) || consumedTieEdgeIndices.has(eIdx2)) continue
    const e1 = rawEdges[eIdx1]
    const e2 = rawEdges[eIdx2]
    const peer1 = e1.from.uuid === dev.uuid ? e1.to : e1.from
    const peer2 = e2.from.uuid === dev.uuid ? e2.to : e2.from
    if (peer1.kind !== 'bus' || peer2.kind !== 'bus' || peer1.uuid === peer2.uuid) continue

    const selfSide1 = e1.from.uuid === dev.uuid ? e1.from : e1.to
    const selfSide2 = e2.from.uuid === dev.uuid ? e2.from : e2.to
    if (
      selfSide1.kind === 'device' &&
      selfSide2.kind === 'device' &&
      selfSide1.portIndex === selfSide2.portIndex
    ) {
      continue
    }

    const sameTier =
      direction === 'tb'
        ? Math.abs(peer1.aabb.cy - peer2.aabb.cy) <= 40
        : Math.abs(peer1.aabb.cx - peer2.aabb.cx) <= 40
    if (!sameTier) continue

    const firstIs1 =
      direction === 'tb' ? peer1.aabb.cx <= peer2.aabb.cx : peer1.aabb.cy <= peer2.aabb.cy
    const leftBus = firstIs1 ? peer1 : peer2
    const rightBus = firstIs1 ? peer2 : peer1

    consumedTieEdgeIndices.add(eIdx1)
    consumedTieEdgeIndices.add(eIdx2)
    tieLines.push({
      sortKey: `${leftBus.dslId}--${dev.dslId}--${rightBus.dslId}`,
      text: `${leftBus.dslId} -- ${dev.dslId} -- ${rightBus.dslId}`
    })
  }

  const arrowEdges = rawEdges
    .filter((_, idx) => !consumedTieEdgeIndices.has(idx))
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))
  tieLines.sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0))

  return { arrowEdges, tieLines }
}
