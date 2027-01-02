import { buildLayoutGraph, type LayoutGraphData } from '#core/dsl/layoutGraph'
import type { TieChainGroup } from '#core/dsl/layoutModel'
import type { DslEdgeDecl, ParsedDslAst } from '#core/dsl/types'

export { buildLayoutGraph }
export type { LayoutGraphData }

export function buildTieChainGroups(ast: ParsedDslAst): TieChainGroup[] {
  if (ast.ties.length === 0) return []
  const nextByBus = new Map<string, { couplerId: string; nextBusId: string }>()
  const hasPrev = new Set<string>()

  for (const tie of ast.ties) {
    if (!nextByBus.has(tie.busAId) && tie.busAId !== tie.busBId) {
      nextByBus.set(tie.busAId, { couplerId: tie.couplerId, nextBusId: tie.busBId })
      hasPrev.add(tie.busBId)
    }
  }

  const visited = new Set<string>()
  const groups: TieChainGroup[] = []

  const collectFrom = (startBus: string) => {
    const busIds: string[] = [startBus]
    const couplersByLeftBus = new Map<string, string>()
    visited.add(startBus)
    let curr = startBus
    while (nextByBus.has(curr)) {
      const link = nextByBus.get(curr)!
      if (visited.has(link.nextBusId)) break
      couplersByLeftBus.set(curr, link.couplerId)
      busIds.push(link.nextBusId)
      visited.add(link.nextBusId)
      curr = link.nextBusId
    }
    if (busIds.length >= 2) {
      groups.push({ busIds, couplersByLeftBus })
    }
  }

  for (const bus of ast.buses) {
    if (!visited.has(bus.id) && nextByBus.has(bus.id) && !hasPrev.has(bus.id)) {
      collectFrom(bus.id)
    }
  }
  for (const bus of ast.buses) {
    if (!visited.has(bus.id) && nextByBus.has(bus.id)) {
      collectFrom(bus.id)
    }
  }
  return groups
}

export function assignNodeTiers(
  ast: ParsedDslAst,
  tieGroups: readonly TieChainGroup[],
  couplerIds: ReadonlySet<string>
): { tierById: Map<string, number>; maxTier: number } {
  const nonCouplerIds = ast.declarations.filter(d => !couplerIds.has(d.id)).map(d => d.id)
  const adj = new Map<string, DslEdgeDecl[]>()
  for (const id of nonCouplerIds) adj.set(id, [])
  for (const edge of ast.edges) {
    if (edge.isTieWire) continue
    if (couplerIds.has(edge.from.nodeId) || couplerIds.has(edge.to.nodeId)) continue
    adj.get(edge.from.nodeId)?.push(edge)
  }

  const color = new Map<string, 0 | 1 | 2>()
  const backEdges = new Set<DslEdgeDecl>()
  const dfs = (u: string) => {
    color.set(u, 1)
    for (const edge of adj.get(u) ?? []) {
      const v = edge.to.nodeId
      const c = color.get(v) ?? 0
      if (c === 1) backEdges.add(edge)
      else if (c === 0) dfs(v)
    }
    color.set(u, 2)
  }
  for (const id of nonCouplerIds) {
    if ((color.get(id) ?? 0) === 0) dfs(id)
  }

  const forwardEdges = ast.edges.filter(
    e =>
      !e.isTieWire &&
      !couplerIds.has(e.from.nodeId) &&
      !couplerIds.has(e.to.nodeId) &&
      !backEdges.has(e)
  )

  const tierById = new Map<string, number>()
  for (const id of nonCouplerIds) tierById.set(id, 0)

  const maxPasses = nonCouplerIds.length + 2
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false
    for (const edge of forwardEdges) {
      const tu = tierById.get(edge.from.nodeId) ?? 0
      const tv = tierById.get(edge.to.nodeId) ?? 0
      if (tv < tu + 1) {
        tierById.set(edge.to.nodeId, tu + 1)
        changed = true
      }
    }
    for (const group of tieGroups) {
      let maxT = 0
      for (const bId of group.busIds) maxT = Math.max(maxT, tierById.get(bId) ?? 0)
      for (const bId of group.busIds) {
        if ((tierById.get(bId) ?? 0) < maxT) {
          tierById.set(bId, maxT)
          changed = true
        }
      }
    }
    if (!changed) break
  }

  for (const tie of ast.ties) {
    tierById.set(tie.couplerId, tierById.get(tie.busAId) ?? 0)
  }

  let maxTier = 0
  for (const t of tierById.values()) {
    if (t > maxTier) maxTier = t
  }
  return { tierById, maxTier }
}

export function computeNodeSections(
  ast: ParsedDslAst,
  tieGroups: readonly TieChainGroup[],
  couplerIds: ReadonlySet<string>
): { sectionByNodeId: Map<string, number>; sectionCount: number } {
  const sectionByNodeId = new Map<string, number>()
  let sectionCount = 1

  if (tieGroups.length > 0) {
    let nextSec = 0
    for (const group of tieGroups) {
      group.busIds.forEach((bId, idx) => {
        if (!sectionByNodeId.has(bId)) sectionByNodeId.set(bId, nextSec + idx)
      })
      nextSec += group.busIds.length
    }
    sectionCount = Math.max(1, nextSec)

    const undirectedAdj = new Map<string, string[]>()
    for (const d of ast.declarations) undirectedAdj.set(d.id, [])
    for (const e of ast.edges) {
      if (e.isTieWire || couplerIds.has(e.from.nodeId) || couplerIds.has(e.to.nodeId)) continue
      undirectedAdj.get(e.from.nodeId)?.push(e.to.nodeId)
      undirectedAdj.get(e.to.nodeId)?.push(e.from.nodeId)
    }

    const bfsQueue: string[] = [...sectionByNodeId.keys()]
    let qHead = 0
    while (qHead < bfsQueue.length) {
      const curr = bfsQueue[qHead++]
      const sec = sectionByNodeId.get(curr)!
      for (const nb of undirectedAdj.get(curr) ?? []) {
        if (!sectionByNodeId.has(nb)) {
          sectionByNodeId.set(nb, sec)
          bfsQueue.push(nb)
        }
      }
    }
  }

  for (const d of ast.declarations) {
    if (!couplerIds.has(d.id) && !sectionByNodeId.has(d.id)) {
      sectionByNodeId.set(d.id, 0)
    }
  }
  return { sectionByNodeId, sectionCount }
}
