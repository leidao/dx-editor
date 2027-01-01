import type { TopologyRoleKind } from '#core/types'

export type TopologySourceTier = 'explicit' | 'primary' | 'microgrid' | 'none'

export type TopologySwitchKind = 'breaker' | 'isolator' | 'grounding' | 'nonElectrical'

export type TopologyEquipmentCategory =
  | 'source'
  | 'transformer'
  | 'motor'
  | 'reactive'
  | 'load'
  | 'switch'
  | 'busbar'
  | 'wire'
  | 'passive'

export type TopologySwitchMeta = {
  uuid: string
  name: string
  switchKind: TopologySwitchKind
  closedPointId?: string
  defaultClosed: boolean
  autoDetected: boolean
  isGroundingSwitch?: boolean
}

export type InferredTopologyRole = {
  role: TopologyRoleKind
  autoDetected: boolean
  defaultClosed?: boolean
  closedPointId?: string
  sourceTier: TopologySourceTier
  switchKind?: TopologySwitchKind
  isGroundingSwitch?: boolean
  microgridCandidate?: boolean
}

export type InferTopologyRoleOptions = {
  allowMicrogridSource?: boolean
}

export type TopologyGraph = {
  vertexCount: number
  vertexKeys: readonly string[]
  vertexIndexByKey: ReadonlyMap<string, number>
  conductiveUuids: Set<string>
  switches: Map<string, TopologySwitchMeta>
  sources: Set<string>
  sourceTier: TopologySourceTier
  nodeRoles: Map<string, InferredTopologyRole>
  nodeEquipmentCategories: ReadonlyMap<string, TopologyEquipmentCategory>
  vertexOwnerUuids: readonly (string | undefined)[]
  switchTerminalSides: ReadonlyMap<string, readonly number[]>
  entityRepresentativeUuids: ReadonlyMap<string, readonly string[]>
  readonly _csr: {
    headOffset: Int32Array
    edgeTo: Int32Array
    edgeSwitchIdx: Int32Array
    sourceSeedVertices: Int32Array
    switchList: readonly TopologySwitchMeta[]
    switchClosedBuf: Uint8Array
    conductiveUuidList: readonly string[]
    conductiveRepVertex: Int32Array
    visitedBuf: Uint8Array
    queueBuf: Int32Array
  }
}

export type EnergizationResult = {
  energizedUuids: Set<string>
  deEnergizedUuids: Set<string>
  switchStates: Map<string, boolean>
  sourceCount: number
  energizedCount: number
  totalConductiveCount: number
  hasSources: boolean
}
