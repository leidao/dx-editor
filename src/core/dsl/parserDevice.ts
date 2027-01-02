import {
  isTieKeywordInLabel,
  parseDeviceBracketAttr,
  parseRoleAttributeValue,
  parseSwitchStateWord
} from '#core/dsl/attrParser'
import type { LexToken } from '#core/dsl/lexer'
import type { IssuePusher } from '#core/dsl/parserBusAndLines'
import { validateDslSymbolDef } from '#core/dsl/symbolValidator'
import { isValidDslNodeId, resolveDslSymbolDef, sanitizeDslLabel } from '#core/dsl/textSanitizer'
import {
  MAX_DSL_NODES,
  type DslDeclaration,
  type DslDeviceDecl,
  type DslSwitchState
} from '#core/dsl/types'
import type { CoreSymbolDef } from '#core/symbol/catalog'
import type { TopologyRoleConfig, TopologyRoleKind } from '#core/types'

/**
 * 解析设备节点声明（同时支持显式关键字 `node/节点/设备/device` 与省略关键字形式）。
 */
export function parseDeviceDeclarationTokens(
  tokens: readonly LexToken[],
  content: string,
  lineNo: number,
  customSymbols: readonly CoreSymbolDef[] | undefined,
  declById: ReadonlyMap<string, DslDeclaration>,
  currentDeclCount: number,
  pushIssue: IssuePusher
): DslDeviceDecl | null {
  const headWord = tokens[0].kind === 'word' ? tokens[0].value : ''
  const headLower = headWord.toLowerCase()
  const isExplicitNodeKw =
    headLower === 'node' || headLower === 'device' || headWord === '节点' || headWord === '设备'

  let nodeId = ''
  let rawSymbolType = ''
  let symbolDef: CoreSymbolDef | undefined
  let restStartIdx = 0

  if (isExplicitNodeKw) {
    if (tokens.length < 3) {
      pushIssue(
        lineNo,
        'SYNTAX_ERROR',
        `第 ${lineNo} 行：设备声明格式不完整，应为 \`node <ID> <图元类型> ["显示名"]\``
      )
      return null
    }
    nodeId = tokens[1].value.trim()
    if (
      tokens.length >= 4 &&
      tokens[2].kind === 'word' &&
      tokens[3].kind === 'word' &&
      resolveDslSymbolDef(`${tokens[2].value} ${tokens[3].value}`, customSymbols)
    ) {
      rawSymbolType = `${tokens[2].value} ${tokens[3].value}`
      symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
      restStartIdx = 4
    } else {
      rawSymbolType = tokens[2].value.trim()
      symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
      restStartIdx = 3
    }
  } else if (
    tokens.length >= 3 &&
    tokens[0].kind === 'word' &&
    tokens[1].kind === 'word' &&
    resolveDslSymbolDef(`${tokens[0].value} ${tokens[1].value}`, customSymbols)
  ) {
    rawSymbolType = `${tokens[0].value} ${tokens[1].value}`
    symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
    nodeId = tokens[2].value.trim()
    restStartIdx = 3
  } else {
    rawSymbolType = tokens[0].value.trim()
    symbolDef = resolveDslSymbolDef(rawSymbolType, customSymbols)
    if (!symbolDef) {
      if (tokens.length === 1 && tokens[0].kind === 'word') {
        pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：无法解析的语句「${content}」`)
      } else {
        pushIssue(
          lineNo,
          'UNKNOWN_SYMBOL',
          `第 ${lineNo} 行：未知图元类型「${rawSymbolType}」，请使用内置 62 种图元名称、标准别名或已注册的自定义图元`
        )
      }
      return null
    }
    if (tokens.length < 2 || tokens[1].kind === 'bracket') {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：图元「${rawSymbolType}」后缺少设备 ID`)
      return null
    }
    nodeId = tokens[1].value.trim()
    restStartIdx = 2
  }

  if (!symbolDef) {
    pushIssue(
      lineNo,
      'UNKNOWN_SYMBOL',
      `第 ${lineNo} 行：未知图元类型「${rawSymbolType}」，请使用内置 62 种图元名称、标准别名或已注册的自定义图元`
    )
    return null
  }

  const symErr = validateDslSymbolDef(symbolDef)
  if (symErr !== null) {
    pushIssue(lineNo, 'UNKNOWN_SYMBOL', `第 ${lineNo} 行：${symErr}`)
    return null
  }

  if (!isValidDslNodeId(nodeId)) {
    pushIssue(
      lineNo,
      'INVALID_NODE_ID',
      `第 ${lineNo} 行：设备 ID「${nodeId}」包含非法字符或为保留字`
    )
    return null
  }
  if (declById.has(nodeId)) {
    pushIssue(lineNo, 'DUPLICATE_ID', `第 ${lineNo} 行：节点 ID「${nodeId}」重复声明`)
    return null
  }
  if (currentDeclCount >= MAX_DSL_NODES) {
    pushIssue(
      lineNo,
      'TOO_MANY_NODES',
      `第 ${lineNo} 行：声明节点总数超过 ${MAX_DSL_NODES} 个硬上限`
    )
    return null
  }

  let label: string | undefined
  let switchState: DslSwitchState | undefined
  let explicitRole: TopologyRoleKind | undefined

  for (let t = restStartIdx; t < tokens.length; t++) {
    const tok = tokens[t]
    if (tok.kind === 'bracket') {
      const parsedAttr = parseDeviceBracketAttr(tok.value)
      if (parsedAttr.ok) {
        if (parsedAttr.switchState) switchState = parsedAttr.switchState
        if (parsedAttr.explicitRole) explicitRole = parsedAttr.explicitRole
      } else {
        pushIssue(
          lineNo,
          'SYNTAX_ERROR',
          `第 ${lineNo} 行：不支持的属性标记「[${tok.value}]」，支持 [合闸]/[分闸] 或 [角色=电源|开关|隔离|负荷|接地]`
        )
        return null
      }
      continue
    }
    if (tok.kind === 'string') {
      if (label === undefined) {
        label = sanitizeDslLabel(tok.value) || nodeId
      } else {
        pushIssue(
          lineNo,
          'SYNTAX_ERROR',
          `第 ${lineNo} 行：设备「${nodeId}」包含多余的名称字符串`
        )
        return null
      }
      continue
    }
    const parsedState = parseSwitchStateWord(tok.value)
    const parsedRole = parseRoleAttributeValue(tok.value)
    if (parsedState) {
      switchState = parsedState
    } else if (parsedRole) {
      explicitRole = parsedRole
    } else if (label === undefined) {
      label = sanitizeDslLabel(tok.value) || nodeId
    } else {
      pushIssue(lineNo, 'SYNTAX_ERROR', `第 ${lineNo} 行：无法识别的设备参数「${tok.raw}」`)
      return null
    }
  }

  const finalLabel = label ?? (sanitizeDslLabel(nodeId) || nodeId)
  let topologyRole: TopologyRoleConfig | undefined
  if (explicitRole) {
    if (explicitRole === 'switch') {
      const defaultClosed =
        switchState === 'open'
          ? false
          : switchState === 'closed'
            ? true
            : isTieKeywordInLabel(finalLabel) || isTieKeywordInLabel(nodeId)
              ? false
              : undefined
      topologyRole =
        defaultClosed !== undefined ? { role: 'switch', defaultClosed } : { role: 'switch' }
    } else {
      topologyRole = { role: explicitRole }
    }
  } else if (switchState === 'open') {
    topologyRole = { role: 'switch', defaultClosed: false }
  } else if (switchState === 'closed') {
    topologyRole = { role: 'switch', defaultClosed: true }
  } else if (isTieKeywordInLabel(finalLabel) || isTieKeywordInLabel(nodeId)) {
    topologyRole = { role: 'switch', defaultClosed: false }
  }

  return {
    kind: 'device',
    id: nodeId,
    symbolId: symbolDef.id,
    label: finalLabel,
    ...(switchState ? { switchState } : {}),
    ...(topologyRole ? { topologyRole } : {}),
    line: lineNo
  }
}
