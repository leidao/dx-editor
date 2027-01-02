import { solveAxisCoordinates } from '#core/dsl/layoutAxisCoords'
import { precomputeDeviceGeometry } from '#core/dsl/layoutDeviceGeom'
import { computeObjectAabb, estimateDslTextWidth } from '#core/dsl/layoutModel'
import { instantiateBusesAndDevices } from '#core/dsl/layoutNodes'
import { assignEdgePorts } from '#core/dsl/layoutPorts'
import {
  assignNodeTiers,
  buildLayoutGraph,
  buildTieChainGroups,
  computeNodeSections
} from '#core/dsl/layoutTiers'
import { instantiateWires } from '#core/dsl/layoutWires'
import { parseDsl } from '#core/dsl/parser'
import type {
  AabbBox,
  CompileDslFailure,
  CompileDslOptions,
  CompileDslResult,
  CompileDslSuccess,
  DslBusDecl,
  DslDeviceDecl,
  DslIssue,
  ParsedDslAst
} from '#core/dsl/types'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import {
  emptyProject,
  isPlainObject,
  SCHEMA_VERSION,
  type Drawing,
  type IObject,
  type Project
} from '#core/types'

export { computeObjectAabb, estimateDslTextWidth }
export type {
  AabbBox,
  CompileDslFailure,
  CompileDslOptions,
  CompileDslResult,
  CompileDslSuccess
}

function normalizeProjectForCore(project?: Project, fallbackName = '未命名工程'): Project {
  if (!project || !isPlainObject(project)) {
    return emptyProject(fallbackName)
  }
  const cloned = JSON.parse(JSON.stringify(project)) as Project
  if (Array.isArray(cloned.points)) {
    for (const pt of cloned.points) {
      if (typeof pt.formula === 'string' && pt.formula.trim() === '') {
        delete pt.formula
      }
      if (pt.zeroWhenDeenergized === false) {
        delete pt.zeroWhenDeenergized
      }
    }
  }
  return cloned
}

/**
 * 将已通过语法/语义校验的 ParsedDslAst 排版编译为纯数据标准 Schema v2 Drawing。
 */
export function layoutDslAst(
  ast: ParsedDslAst,
  project?: Project,
  options?: CompileDslOptions
): CompileDslSuccess {
  const customMap = new Map<string, CoreSymbolDef>()
  if (Array.isArray(options?.customSymbols)) {
    for (const sym of options.customSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customMap.set(sym.id, sym)
      }
    }
  }

  const tieGroups = buildTieChainGroups(ast)
  const couplerIds = new Set<string>(ast.ties.map(t => t.couplerId))
  const busById = new Map<string, DslBusDecl>(ast.buses.map(b => [b.id, b]))
  const deviceById = new Map<string, DslDeviceDecl>(ast.devices.map(d => [d.id, d]))

  const { tierById, maxTier } = assignNodeTiers(ast, tieGroups, couplerIds)
  const { sectionByNodeId, sectionCount } = computeNodeSections(ast, tieGroups, couplerIds)
  const { turnsByDeviceId, dimsByDeviceId, defByDeviceId } = precomputeDeviceGeometry(
    ast.devices,
    ast.direction,
    couplerIds,
    customMap
  )

  const graph = buildLayoutGraph(
    ast,
    couplerIds,
    busById,
    tierById,
    sectionByNodeId,
    dimsByDeviceId
  )

  const { itemCoord, busSpanMap, couplerPlacementInfo, tierPrimaryCoord, tierHalfPrimary } =
    solveAxisCoordinates(
      ast,
      maxTier,
      sectionCount,
      tieGroups,
      couplerIds,
      busById,
      deviceById,
      tierById,
      sectionByNodeId,
      dimsByDeviceId,
      graph
    )

  const { children, nodeUuidById, placedDevices, nextUuidSeq } = instantiateBusesAndDevices(
    ast,
    couplerIds,
    tierById,
    graph.itemByNodeId,
    itemCoord,
    busSpanMap,
    couplerPlacementInfo,
    tierPrimaryCoord,
    turnsByDeviceId,
    defByDeviceId
  )

  const { edgePorts, usedCountByPort } = assignEdgePorts(ast, placedDevices, busSpanMap)

  instantiateWires(
    ast,
    maxTier,
    tierById,
    graph.itemById,
    graph.itemByNodeId,
    graph.dummyIdsByEdgeIdx,
    itemCoord,
    tierPrimaryCoord,
    tierHalfPrimary,
    placedDevices,
    busSpanMap,
    edgePorts,
    usedCountByPort,
    nextUuidSeq,
    children
  )

  const baseProject = normalizeProjectForCore(project, ast.pageName)
  const clonedChildren = JSON.parse(JSON.stringify(children)) as IObject[]
  const rawDrawing: Drawing = {
    schemaVersion: SCHEMA_VERSION,
    project: baseProject,
    children: clonedChildren
  }
  const finalDrawing = options?.validateDrawing ? options.validateDrawing(rawDrawing) : rawDrawing

  return {
    ok: true,
    drawing: finalDrawing,
    children: finalDrawing.children,
    pageName: ast.pageName,
    direction: ast.direction,
    ast,
    nodeUuidById,
    issues: []
  }
}

function extractDiagnosticIssues(error: unknown): DslIssue[] | null {
  if (!error || typeof error !== 'object') return null
  const maybeIssues = (error as { issues?: unknown }).issues
  if (!Array.isArray(maybeIssues) || maybeIssues.length === 0) return null
  const mapped: DslIssue[] = []
  for (const item of maybeIssues) {
    if (item && typeof item === 'object' && typeof (item as { message?: unknown }).message === 'string') {
      mapped.push({
        line: 1,
        code: 'SYNTAX_ERROR',
        message: (item as { message: string }).message
      })
    }
  }
  return mapped.length > 0 ? mapped : null
}

/**
 * 编译声明式文本 DSL 为纯数据标准 Drawing（永不抛未捕获异常）。
 */
export function compileDslToDrawing(
  source: string,
  project?: Project,
  options?: CompileDslOptions
): CompileDslResult {
  const parsed = parseDsl(source, options)
  if (!parsed.ok) {
    return {
      ok: false,
      issues: parsed.issues
    }
  }

  try {
    return layoutDslAst(parsed.ast, project, options)
  } catch (error) {
    const diagIssues = extractDiagnosticIssues(error)
    if (diagIssues) {
      return { ok: false, issues: diagIssues }
    }
    return {
      ok: false,
      issues: [
        {
          line: 1,
          code: 'SYNTAX_ERROR',
          message: error instanceof Error ? error.message : 'DSL 编译生成图纸校验失败'
        }
      ]
    }
  }
}
