import {
  getApplicableSwitchingTickets,
  type SwitchingTicket
} from '#core/interlock/switchingTicket'
import type { TopologyGraph, TopologySwitchMeta } from '#core/topology/topologyEnergize'
import type { DrawingPage, PageLink, Project, RuntimeSnapshot } from '../model'
import type { DeviceTagEntry } from '../tagSearch'
import type { HoverPreviewInfo } from './board'
import { readingLabel } from './readout'

export const MAX_DRILLDOWN_DEPTH = 10
export const DRILLDOWN_CAP_MESSAGE = '已达最大下钻深度（10 层），请返回上级画面或通过页面下拉直切'
export const INTERLOCK_BANNER_DURATION_MS = 6000
export const INTERLOCK_LOG_LIMIT = 50

export type PreviewTab = 'values' | 'alarms' | 'sources'

export type PendingPostMountTarget =
  | { kind: 'entity'; entityId: string; pointId?: string; pulseMs?: number }
  | { kind: 'object'; entry: DeviceTagEntry }

export interface InterlockBlockBannerData {
  ruleName: string
  message: string
  suggestion: string
  switchUuid: string
  switchName: string
}

export interface LoopConfirmBannerData {
  switchUuid: string
  switchName: string
  nextClosed: boolean
  ruleName: string
  message: string
  suggestion: string
  fromTicket: boolean
}

export interface SwitchPopoverData {
  uuid: string
  name: string
  anchorLeft: number
  anchorTop: number
  anchorRight: number
  anchorBottom: number
  pageLink: PageLink
}

export interface GenericHoverSummary {
  title: string
  badge: string
  sub: string
  readings: Array<{ name: string; val: string }>
  switchHint?: string
  switchClosed?: boolean
  drilldownTarget?: string
  drilldownFocus?: string
}

export function resolveApplicableOrFallbackTickets(
  graph: TopologyGraph | null,
  pageTitle: string
): SwitchingTicket[] {
  if (!graph) return []
  const matched = getApplicableSwitchingTickets(graph)
  if (matched.length > 0) return matched
  const sw =
    graph._csr.switchList.find(item => item.switchKind !== 'nonElectrical') ??
    graph._csr.switchList[0]
  if (!sw) return []
  const initClosed = sw.defaultClosed
  return [
    {
      id: `auto-ticket-${sw.uuid}`,
      name: `${pageTitle || '当前画面'} · 开关倒闸巡检票`,
      scenario: 'custom',
      description: `针对开关「${sw.name}」执行一次规范分合演练。`,
      initialSwitchStates: { [sw.uuid]: initClosed },
      steps: [
        {
          id: 'auto-step-1',
          index: 1,
          title: `${initClosed ? '断开' : '合上'} ${sw.name}`,
          targetSwitchId: sw.uuid,
          targetSwitchLabel: sw.name,
          expectedClosed: !initClosed
        },
        {
          id: 'auto-step-2',
          index: 2,
          title: `${initClosed ? '恢复合上' : '恢复断开'} ${sw.name}`,
          targetSwitchId: sw.uuid,
          targetSwitchLabel: sw.name,
          expectedClosed: initClosed
        }
      ]
    }
  ]
}

export function resolveEffectiveSwitchClosed(
  sw: TopologySwitchMeta,
  samples: RuntimeSnapshot['samples'],
  localOverrides: Record<string, boolean>
): boolean {
  if (sw.closedPointId) {
    const sample = samples[sw.closedPointId]
    if (sample?.quality === 'good' && typeof sample.value === 'boolean') {
      return sample.value
    }
  }
  if (Object.hasOwn(localOverrides, sw.uuid)) {
    return localOverrides[sw.uuid]
  }
  return sw.defaultClosed
}

export function resolveDrilldownPath(
  stack: readonly string[],
  targetPageId: string
): { ok: true; nextStack: string[] } | { ok: false } {
  const existingIdx = stack.indexOf(targetPageId)
  if (existingIdx >= 0) {
    return { ok: true, nextStack: stack.slice(0, existingIdx + 1) }
  }
  if (stack.length >= MAX_DRILLDOWN_DEPTH) {
    return { ok: false }
  }
  return { ok: true, nextStack: [...stack, targetPageId] }
}

export function computeTooltipPos(info: HoverPreviewInfo, tooltipW = 224) {
  const rightBound = info.mapRight ?? window.innerWidth
  const bottomBound = info.mapBottom ?? window.innerHeight
  const preferLeft = info.clientX + 16 + tooltipW > rightBound - 12
  const left = preferLeft
    ? Math.max(12, info.clientX - tooltipW - 14)
    : Math.max(12, info.clientX + 14)
  const top = Math.min(bottomBound - 92, Math.max(66, info.clientY - 14))
  return { left, top }
}

export function buildGenericHoverSummary(
  hoverInfo: HoverPreviewInfo | undefined,
  project: Project,
  samples: RuntimeSnapshot['samples'],
  pageById: ReadonlyMap<string, DrawingPage>
): GenericHoverSummary | undefined {
  if (!hoverInfo) return undefined
  const entity = hoverInfo.entityId ? project.entities.find(e => e.id === hoverInfo.entityId) : undefined
  const entityPoints = hoverInfo.entityId
    ? project.points.filter(p => p.entityId === hoverInfo.entityId)
    : []
  const primaryPoint = hoverInfo.pointId
    ? project.points.find(p => p.id === hoverInfo.pointId)
    : entityPoints[0]
  const secondaryPoint = entityPoints.find(p => p.id !== primaryPoint?.id)
  const read = (pt?: typeof primaryPoint) => {
    if (!pt) return undefined
    const val = readingLabel(pt, samples[pt.id])
    return val ? { name: pt.name, val } : undefined
  }
  const r1 = read(primaryPoint)
  const r2 = read(secondaryPoint)
  const targetPage = hoverInfo.pageLink ? pageById.get(hoverInfo.pageLink.targetPageId) : undefined
  const focusEntity = hoverInfo.pageLink?.focusEntityId
    ? project.entities.find(e => e.id === hoverInfo.pageLink?.focusEntityId)
    : undefined
  const sw = hoverInfo.topologySwitch
  const switchHint = sw
    ? `${sw.name} · ${sw.closed ? '合闸' : '分闸'} · ${sw.hasPageLink ? '点击操作开关或下钻' : '点击切换'}`
    : undefined
  return {
    title: entity?.name || hoverInfo.objectName,
    badge:
      entity?.code ||
      entity?.kind ||
      (sw ? (sw.closed ? '合闸' : '分闸') : targetPage ? '页面下钻' : hoverInfo.kind),
    sub: [
      entity?.location,
      entity?.voltage && entity.voltage !== '—' ? entity.voltage : ''
    ]
      .filter(Boolean)
      .join(' · '),
    readings: [r1, r2].filter((x): x is { name: string; val: string } => Boolean(x)),
    switchHint,
    switchClosed: sw?.closed,
    drilldownTarget: targetPage?.name,
    drilldownFocus: focusEntity ? `${focusEntity.name} (${focusEntity.code})` : undefined
  }
}
