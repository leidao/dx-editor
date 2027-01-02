import type { CoreSymbolDef } from '#core/symbol/catalog'
import type {
  Drawing,
  IObject,
  SymbolPortDir,
  TopologyRoleConfig
} from '#core/types'

export type PortDir = SymbolPortDir
export type QuarterTurns = 0 | 1 | 2 | 3

export const MAX_DSL_BYTES = 32 * 1024
export const MAX_DSL_LINES = 300
export const MAX_DSL_NODES = 120
export const MAX_DSL_EDGES = 200
export const MAX_DSL_ISSUES = 50
export const MAX_DSL_ID_LENGTH = 64
export const MAX_DSL_LABEL_LENGTH = 48

export type DslDirection = 'tb' | 'lr'

export type DslIssueCode =
  | 'EMPTY_DSL'
  | 'INPUT_TOO_LARGE'
  | 'TOO_MANY_LINES'
  | 'TOO_MANY_NODES'
  | 'TOO_MANY_EDGES'
  | 'INVALID_PAGE_NAME'
  | 'INVALID_DIRECTION'
  | 'INVALID_NODE_ID'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_SYMBOL'
  | 'UNKNOWN_NODE_REF'
  | 'SELF_LOOP'
  | 'PORT_OUT_OF_RANGE'
  | 'INVALID_PORT_SPEC'
  | 'INVALID_TIE_SYNTAX'
  | 'INVALID_TIE_ENDPOINT'
  | 'INVALID_TIE_SWITCH'
  | 'SYNTAX_ERROR'

export type DslIssue = {
  line: number
  code: DslIssueCode
  message: string
}

export type DslSwitchState = 'open' | 'closed'

export type DslBusDecl = {
  kind: 'bus'
  id: string
  label: string
  voltage?: string
  line: number
}

export type DslDeviceDecl = {
  kind: 'device'
  id: string
  symbolId: string
  label: string
  switchState?: DslSwitchState
  topologyRole?: TopologyRoleConfig
  line: number
}

export type DslDeclaration = DslBusDecl | DslDeviceDecl

export type DslEndpointRef = {
  nodeId: string
  /** 1-based 显式端口序号（例如 T1:1 -> 1） */
  portNumber?: number
  /** 显式方位提示（例如 T1.上 / T1.down） */
  portDir?: PortDir
}

export type DslEdgeDecl = {
  from: DslEndpointRef
  to: DslEndpointRef
  line: number
  isTieWire?: boolean
}

export type DslTieDecl = {
  busAId: string
  couplerId: string
  busBId: string
  line: number
}

export type ParsedDslAst = {
  pageName: string
  hasExplicitPageName: boolean
  direction: DslDirection
  buses: DslBusDecl[]
  devices: DslDeviceDecl[]
  declarations: DslDeclaration[]
  edges: DslEdgeDecl[]
  ties: DslTieDecl[]
}

export type ParseDslOptions = {
  customSymbols?: readonly CoreSymbolDef[]
}

export type ParseDslResult =
  | {
      ok: true
      ast: ParsedDslAst
      issues: []
    }
  | {
      ok: false
      issues: DslIssue[]
    }

export type CompileDslOptions = ParseDslOptions & {
  /** 可选外部文档规范化校验回调（如编辑器侧传入 normalizeDocument） */
  validateDrawing?: (drawing: Drawing) => Drawing
}

export type AabbBox = {
  uuid: string
  tag: string
  name: string
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type CompileDslSuccess = {
  ok: true
  drawing: Drawing
  children: IObject[]
  pageName: string
  direction: DslDirection
  ast: ParsedDslAst
  /** DSL 声明节点 ID -> 生成画布对象 uuid 映射 */
  nodeUuidById: Record<string, string>
  issues: []
}

export type CompileDslFailure = {
  ok: false
  issues: DslIssue[]
}

export type CompileDslResult = CompileDslSuccess | CompileDslFailure

export type SerializeDslOptions = {
  pageName?: string
  customSymbols?: readonly CoreSymbolDef[]
}

export type SerializeDslResult = {
  dsl: string
  nodeCount: number
  edgeCount: number
  skippedDecorativeCount: number
  skippedTypes: string[]
}
