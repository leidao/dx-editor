import type { AnchorSide, LabelAnchor } from '#core/doc/anchor'
import type { Binding, SymbolPortData, TopologyRoleKind } from '#core/types'

export interface DeviceAnchoredLabelItem {
  readonly uuid: string
  readonly text: string
  readonly side: AnchorSide
}

export interface SummarizeDrawingOptions {
  readonly pageId?: string
  readonly selectedUuids?: readonly string[]
}

export interface PageSummaryItem {
  readonly id: string
  readonly name: string
  readonly active: boolean
}

export interface DeviceSummaryItem {
  readonly uuid: string
  readonly name: string
  readonly symbol: string
  readonly entityId?: string
  readonly role: TopologyRoleKind
  readonly closed?: boolean
  readonly box: readonly [number, number, number, number]
  readonly ports: readonly number[]
  readonly labels?: readonly string[]
  readonly anchoredLabels?: readonly DeviceAnchoredLabelItem[]
}

export interface BusbarSummaryItem {
  readonly uuid: string
  readonly name: string
  readonly from: readonly [number, number]
  readonly to: readonly [number, number]
}

export interface WireSummaryItem {
  readonly uuid: string
  readonly from: string | null
  readonly to: string | null
}

export interface DrawingSummary {
  readonly projectName: string
  readonly pageId: string
  readonly pageName: string
  readonly pages: readonly PageSummaryItem[]
  readonly busbars: readonly BusbarSummaryItem[]
  readonly devices: readonly DeviceSummaryItem[]
  readonly wires: readonly WireSummaryItem[]
  readonly selected?: readonly string[]
}

export interface ReadNodeDetailsOptions {
  readonly includeImageSrc?: boolean
}

export interface NodeDetailItem {
  readonly uuid: string
  readonly pageId: string
  readonly parentUuid: string | null
  readonly tag: string
  readonly name: string
  readonly position: readonly [number, number]
  readonly size?: readonly [number, number]
  readonly width?: number
  readonly height?: number
  readonly offset?: readonly [number, number]
  readonly scale?: readonly [number, number]
  readonly rotate: number
  readonly worldBox: readonly [number, number, number, number] | null
  readonly text?: string
  readonly points?: readonly (readonly [number, number])[]
  readonly ports?: readonly SymbolPortData[]
  readonly anchor?: LabelAnchor
  readonly anchoredLabelIds?: readonly string[]
  readonly entityId?: string
  readonly widget?: string
  readonly topologyRole?: unknown
  readonly bindings?: readonly Binding[]
  readonly connections?: unknown
  readonly connectedWireIds?: readonly string[]
  readonly style?: Record<string, unknown>
  readonly hasEmbeddedSrc?: boolean
  readonly src?: string
}
