import { parseEndpointSpec } from '#core/dsl/attrParser'
import type { IssuePusher } from '#core/dsl/parserBusAndLines'
import {
  MAX_DSL_EDGES,
  MAX_DSL_ISSUES,
  type DslDeclaration,
  type DslEdgeDecl,
  type DslEndpointRef,
  type DslIssue,
  type DslTieDecl
} from '#core/dsl/types'
import { getBuiltinSymbolById, type CoreSymbolDef } from '#core/symbol/catalog'

export type PendingChain = {
  line: number
  endpoints: DslEndpointRef[]
}

export type PendingTie = {
  line: number
  parts: string[]
}

/**
 * 第二遍语义校验：检查连线链与横向母联引用完整性、自环、端口越界及边数硬上限。
 */
export function validateConnectionsAndTies(
  pendingChains: readonly PendingChain[],
  pendingTies: readonly PendingTie[],
  declById: ReadonlyMap<string, DslDeclaration>,
  customById: ReadonlyMap<string, CoreSymbolDef>,
  issues: readonly DslIssue[],
  pushIssue: IssuePusher
): { edges: DslEdgeDecl[]; ties: DslTieDecl[] } {
  const edges: DslEdgeDecl[] = []
  const ties: DslTieDecl[] = []

  const validateEndpointAgainstDecl = (ep: DslEndpointRef, lineNo: number): boolean => {
    const decl = declById.get(ep.nodeId)
    if (!decl) {
      pushIssue(lineNo, 'UNKNOWN_NODE_REF', `第 ${lineNo} 行：引用了未声明的节点 ID「${ep.nodeId}」`)
      return false
    }
    if (ep.portNumber !== undefined) {
      if (decl.kind === 'bus') {
        pushIssue(
          lineNo,
          'PORT_OUT_OF_RANGE',
          `第 ${lineNo} 行：母线「${ep.nodeId}」按比例自动挂接，不支持指定固定端口号 :${ep.portNumber}`
        )
        return false
      }
      const def = getBuiltinSymbolById(decl.symbolId) ?? customById.get(decl.symbolId)
      const portCount = def ? def.ports.length : 0
      if (ep.portNumber < 1 || ep.portNumber > portCount) {
        pushIssue(
          lineNo,
          'PORT_OUT_OF_RANGE',
          `第 ${lineNo} 行：设备「${ep.nodeId}」（${decl.symbolId}）仅有 ${portCount} 个端口，端口 :${ep.portNumber} 越界`
        )
        return false
      }
    }
    return true
  }

  for (const chain of pendingChains) {
    if (issues.length >= MAX_DSL_ISSUES) break
    let allValid = true
    for (const ep of chain.endpoints) {
      if (!validateEndpointAgainstDecl(ep, chain.line)) allValid = false
    }
    if (!allValid) continue
    for (let i = 0; i < chain.endpoints.length - 1; i++) {
      const from = chain.endpoints[i]
      const to = chain.endpoints[i + 1]
      if (from.nodeId === to.nodeId) {
        pushIssue(
          chain.line,
          'SELF_LOOP',
          `第 ${chain.line} 行：禁止节点自环连线 \`${from.nodeId} -> ${to.nodeId}\``
        )
        continue
      }
      if (edges.length >= MAX_DSL_EDGES) {
        pushIssue(
          chain.line,
          'TOO_MANY_EDGES',
          `第 ${chain.line} 行：连线总数超过 ${MAX_DSL_EDGES} 条硬上限`
        )
        break
      }
      edges.push({ from, to, line: chain.line })
    }
  }

  for (const tie of pendingTies) {
    if (issues.length >= MAX_DSL_ISSUES) break
    const epA = parseEndpointSpec(tie.parts[0])
    const epMid = parseEndpointSpec(tie.parts[1])
    const epB = parseEndpointSpec(tie.parts[2])
    if (!epA.ok) {
      pushIssue(tie.line, epA.code, `第 ${tie.line} 行：${epA.message}`)
      continue
    }
    if (!epMid.ok) {
      pushIssue(tie.line, epMid.code, `第 ${tie.line} 行：${epMid.message}`)
      continue
    }
    if (!epB.ok) {
      pushIssue(tie.line, epB.code, `第 ${tie.line} 行：${epB.message}`)
      continue
    }

    const okA = validateEndpointAgainstDecl(epA.endpoint, tie.line)
    const okMid = validateEndpointAgainstDecl(epMid.endpoint, tie.line)
    const okB = validateEndpointAgainstDecl(epB.endpoint, tie.line)
    if (!okA || !okMid || !okB) continue

    const busA = declById.get(epA.endpoint.nodeId)!
    const mid = declById.get(epMid.endpoint.nodeId)!
    const busB = declById.get(epB.endpoint.nodeId)!
    if (busA.id === busB.id || busA.id === mid.id || busB.id === mid.id) {
      pushIssue(tie.line, 'SELF_LOOP', `第 ${tie.line} 行：横向母联两端母线及联络开关不能指向同一节点`)
      continue
    }
    if (busA.kind !== 'bus' || busB.kind !== 'bus') {
      pushIssue(
        tie.line,
        'INVALID_TIE_ENDPOINT',
        `第 ${tie.line} 行：横向母联 \`--\` 两端必须为已声明的母线节点（${busA.id}、${busB.id}）`
      )
      continue
    }
    if (mid.kind !== 'device') {
      pushIssue(
        tie.line,
        'INVALID_TIE_SWITCH',
        `第 ${tie.line} 行：横向母联中间节点「${mid.id}」必须为设备/开关图元`
      )
      continue
    }
    if (edges.length + 2 > MAX_DSL_EDGES) {
      pushIssue(
        tie.line,
        'TOO_MANY_EDGES',
        `第 ${tie.line} 行：连线总数超过 ${MAX_DSL_EDGES} 条硬上限`
      )
      break
    }
    if (!mid.switchState && !mid.topologyRole) {
      mid.topologyRole = { role: 'switch', defaultClosed: false }
    }
    ties.push({ busAId: busA.id, couplerId: mid.id, busBId: busB.id, line: tie.line })
    edges.push(
      { from: { nodeId: busA.id }, to: { nodeId: mid.id }, line: tie.line, isTieWire: true },
      { from: { nodeId: mid.id }, to: { nodeId: busB.id }, line: tie.line, isTieWire: true }
    )
  }

  return { edges, ties }
}
