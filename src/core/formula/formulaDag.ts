import type { Point } from '#core/types'
import { parseFormula } from '#core/formula/formulaParser'
import type { CompiledFormula } from '#core/formula/formulaTypes'

export type FormulaTopologyPlan = {
  readonly ordered: readonly {
    readonly point: Point
    readonly compiled: CompiledFormula
  }[]
  readonly invalidPointIds: ReadonlySet<string>
  readonly cyclePointIds: readonly string[]
}

/**
 * 基于 Kahn 拓扑排序构建工程计算点求值顺序并精准剥离循环依赖环节点。
 */
export function buildFormulaExecutionPlan(points: readonly Point[]): FormulaTopologyPlan {
  const pointById = new Map<string, Point>()
  for (const pt of points) {
    if (pt && typeof pt.id === 'string') {
      pointById.set(pt.id, pt)
    }
  }

  const parsedMap = new Map<string, { point: Point; compiled: CompiledFormula }>()
  const invalidIds = new Set<string>()

  for (const pt of points) {
    if (!pt || typeof pt.formula !== 'string' || pt.formula.trim().length === 0) continue
    const res = parseFormula(pt.formula)
    if (!res.ok) {
      invalidIds.add(pt.id)
      continue
    }
    let missingRef = false
    for (const depId of res.dependencies) {
      if (!pointById.has(depId)) {
        missingRef = true
        break
      }
    }
    if (missingRef) {
      invalidIds.add(pt.id)
      continue
    }
    parsedMap.set(pt.id, { point: pt, compiled: res })
  }

  const inDegree = new Map<string, number>()
  const downstream = new Map<string, string[]>()

  for (const id of parsedMap.keys()) {
    inDegree.set(id, 0)
    downstream.set(id, [])
  }

  for (const [id, entry] of parsedMap.entries()) {
    for (const depId of entry.compiled.dependencies) {
      if (parsedMap.has(depId)) {
        inDegree.set(id, (inDegree.get(id) ?? 0) + 1)
        downstream.get(depId)!.push(id)
      }
    }
  }

  const queue: string[] = []
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id)
  }

  const ordered: { point: Point; compiled: CompiledFormula }[] = []
  let qHead = 0
  while (qHead < queue.length) {
    const u = queue[qHead++]
    const item = parsedMap.get(u)!
    const hasInvalidDep = item.compiled.dependencies.some(depId => invalidIds.has(depId))
    if (hasInvalidDep) {
      invalidIds.add(u)
    } else {
      ordered.push(item)
    }
    for (const v of downstream.get(u)!) {
      const nextDeg = (inDegree.get(v) ?? 0) - 1
      inDegree.set(v, nextDeg)
      if (nextDeg === 0) queue.push(v)
    }
  }

  const remaining = new Set<string>()
  for (const [id, deg] of inDegree.entries()) {
    if (deg > 0) {
      remaining.add(id)
      invalidIds.add(id)
    }
  }

  const cycleSet = new Set<string>(remaining)
  let stripped = true
  while (stripped && cycleSet.size > 0) {
    stripped = false
    for (const id of Array.from(cycleSet)) {
      const hasDownstreamInCycle = (downstream.get(id) ?? []).some(nextId => cycleSet.has(nextId))
      if (!hasDownstreamInCycle) {
        cycleSet.delete(id)
        stripped = true
      }
    }
  }

  const cyclePointIds = points.map(p => p.id).filter(id => cycleSet.has(id))

  return {
    ordered,
    invalidPointIds: invalidIds,
    cyclePointIds
  }
}
