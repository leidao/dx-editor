import { Line, type Object2D, type Vector2 } from '@dx/canvas'
import type { Binding, PageLink } from '../model'
import { readObjectPageLink } from '../pages'
import { kindOf } from '../references'
import type { CoLocatedState, HoverTopologySwitchInfo, MonitorBoardHost } from './boardTypes'
import { shown, visibleBounds } from './targets'

export function readBoardValidDirectPageLink(
  host: MonitorBoardHost,
  node: Object2D
): PageLink | undefined {
  if (!host.multiPageStage || !host.validPageLinkIds) return undefined
  const sel = host.targets.selection(node)
  if (sel?.pageLink) return sel.pageLink
  for (
    let cur: Object2D | undefined = node;
    cur && cur !== (host.sceneRef as unknown as Object2D);
    cur = cur.parent
  ) {
    const link = readObjectPageLink(cur)
    if (
      link &&
      host.validPageLinkIds.has(link.targetPageId) &&
      link.targetPageId !== host.currentStagePageId
    ) {
      return link
    }
  }
  return undefined
}

export function hitBoardTopologySwitchAt(
  host: MonitorBoardHost,
  worldPt: Vector2
): { node: Object2D; exact: boolean } | undefined {
  if (!host.topologySimActive || !host.topologySwitchPaintList.length) return undefined
  const zoom = Math.max(0.04, host.camera.zoom)
  const pagePt = host.getPageByWorld(worldPt.x, worldPt.y)
  const marginWorld = 10 / zoom

  let bestMarginHit: { node: Object2D; distPx: number } | undefined

  for (let i = host.topologySwitchPaintList.length - 1; i >= 0; i--) {
    const swNode = host.topologySwitchPaintList[i]
    if (!shown(swNode)) continue
    let hittable = true
    for (let cur: Object2D | undefined = swNode; cur; cur = cur.parent) {
      if (!cur.visible || !cur.hittable) {
        hittable = false
        break
      }
    }
    if (!hittable) continue

    const b = swNode.bounds
    if (
      worldPt.x < b.minX - marginWorld ||
      worldPt.x > b.maxX + marginWorld ||
      worldPt.y < b.minY - marginWorld ||
      worldPt.y > b.maxY + marginWorld
    ) {
      continue
    }

    if (swNode.isPointInBounds(worldPt) && swNode.isPointInGraph(worldPt)) {
      return { node: swNode, exact: true }
    }

    const pMin = host.getPageByWorld(b.minX, b.minY)
    const pMax = host.getPageByWorld(b.maxX, b.maxY)
    const dx = Math.max(0, pMin.x - pagePt.x, pagePt.x - pMax.x)
    const dy = Math.max(0, pMin.y - pagePt.y, pagePt.y - pMax.y)
    const distPx = Math.hypot(dx, dy)
    if (distPx <= 7.5 && (!bestMarginHit || distPx < bestMarginHit.distPx)) {
      bestMarginHit = { node: swNode, distPx }
    }
  }

  return bestMarginHit ? { node: bestMarginHit.node, exact: false } : undefined
}

export function hitBoardAt(host: MonitorBoardHost, event: PointerEvent, cycleIndex = 0) {
  const worldPt = host.getWorldByClient(event.clientX, event.clientY)
  const base = host.targets.hitAt(worldPt, host.sceneRef, cycleIndex)
  if (!host.topologySimActive) return base
  const swHit = hitBoardTopologySwitchAt(host, worldPt)
  if (!swHit) return base
  if (base.target && host.topologySwitchNodes.has(base.target.uuid)) return base
  if (!base.target || base.target instanceof Line || swHit.exact) {
    return { target: swHit.node, candidates: [swHit.node] }
  }
  return base
}

export function flushBoardHover(host: MonitorBoardHost) {
  const pending = host.pendingHover
  host.pendingHover = undefined
  if (!pending || host.controls.isGestureActive) return
  const worldPt = host.getWorldByClient(pending.clientX, pending.clientY)
  let { target, candidates } = host.targets.hitAt(worldPt, host.sceneRef, 0)
  if (host.topologySimActive) {
    const swHit = hitBoardTopologySwitchAt(host, worldPt)
    if (
      swHit &&
      !(target && host.topologySwitchNodes.has(target.uuid)) &&
      (!target || target instanceof Line || swHit.exact)
    ) {
      target = swHit.node
      candidates = [swHit.node]
    }
  }
  host.container.style.cursor = target ? 'pointer' : 'grab'
  const sel = target ? host.targets.selection(target) : undefined
  const swMeta =
    host.topologySimActive && target && host.topologyGraph
      ? host.topologyGraph.switches.get(target.uuid)
      : undefined
  const nextHoverId = sel?.entityId ?? ''
  if (nextHoverId !== host.hoveredEntityId || target !== host.hoveredNode) {
    host.hoveredEntityId = nextHoverId
    host.hoveredNode = target
    if (host.gridMode) {
      if (host.focusEntities) host.applyFocusAlpha()
      host.syncFlowSuppression()
      host.updateLabelLod()
      host.invalidateBaseLayer()
      host.syncAnimationLoop()
      host.pendingBaseFlush = true
    } else {
      host.pendingOverlayFlush = true
    }
  }
  if (host.onHover) {
    const effectivePageLink = target
      ? sel?.pageLink ?? readBoardValidDirectPageLink(host, target)
      : undefined
    const topologySwitch: HoverTopologySwitchInfo | undefined = swMeta
      ? {
          uuid: swMeta.uuid,
          name: swMeta.name,
          closed: host.topologyResult?.switchStates.get(swMeta.uuid) ?? swMeta.defaultClosed,
          hasPageLink: Boolean(effectivePageLink)
        }
      : undefined
    if (target && (sel?.entityId || effectivePageLink || topologySwitch)) {
      const rect = host.container.getBoundingClientRect()
      host.onHover({
        entityId: sel?.entityId ?? '',
        pointId: sel?.pointId,
        pageLink: effectivePageLink,
        topologySwitch,
        objectName: target.name || kindOf(target),
        kind: kindOf(target),
        clientX: pending.clientX,
        clientY: pending.clientY,
        candidateCount: candidates.length,
        mapRight: rect.right,
        mapBottom: rect.bottom
      })
    } else {
      host.onHover(undefined)
    }
  }
}

export function handleBoardPointerLeave(host: MonitorBoardHost) {
  host.cancelHoverFrame()
  if (host.hoveredEntityId || host.hoveredNode) {
    host.hoveredEntityId = ''
    host.hoveredNode = undefined
    if (host.gridMode) {
      if (host.focusEntities) host.applyFocusAlpha()
      host.syncFlowSuppression()
      host.updateLabelLod()
      host.invalidateBaseLayer()
      host.render()
    } else {
      host.scheduleBoardOverlayRender()
    }
  }
  host.onHover?.(undefined)
}

export function handleBoardDblClick(host: MonitorBoardHost, event: MouseEvent) {
  if (!host.gridMode) return
  const worldPt = host.getWorldByClient(event.clientX, event.clientY)
  const { target } = host.targets.hitAt(worldPt, host.sceneRef, 0)
  if (target) return
  const pagePt = host.getPageByClient(event.clientX, event.clientY)
  const nextZoom = Math.min(host.controls.maxZoom, host.camera.zoom * 1.8)
  host.fitToWindow = false
  host.pinned = false
  host.controls.flyTo(
    { zoom: nextZoom, x: worldPt.x * nextZoom - pagePt.x, y: worldPt.y * nextZoom - pagePt.y },
    { durationMs: 240 }
  )
}

export function handleBoardCanvasTap(host: MonitorBoardHost, event: PointerEvent) {
  host.pinned = false
  const sameSpot =
    host.lastClickSpot &&
    Math.hypot(event.clientX - host.lastClickSpot.x, event.clientY - host.lastClickSpot.y) <= 6
  const nextCycle = sameSpot ? host.lastClickSpot!.cycle + 1 : 0
  const { target, candidates } = hitBoardAt(host, event, nextCycle)
  host.lastClickSpot = target ? { x: event.clientX, y: event.clientY, cycle: nextCycle } : undefined
  host.pointed = target
  host.setLocation(undefined)

  if (host.pointed) {
    const swMeta =
      host.topologySimActive && host.topologyGraph
        ? host.topologyGraph.switches.get(host.pointed.uuid)
        : undefined
    if (swMeta && host.onTopologySwitchClick) {
      const sel = host.targets.selection(host.pointed)
      const effectiveLink = sel?.pageLink ?? readBoardValidDirectPageLink(host, host.pointed)
      const closed = host.topologyResult?.switchStates.get(swMeta.uuid) ?? swMeta.defaultClosed
      const containerRect = host.container.getBoundingClientRect()
      const b = visibleBounds(host.pointed)
      const pMin = b
        ? host.getPageByWorld(b.minX, b.minY)
        : { x: event.clientX - containerRect.left, y: event.clientY - containerRect.top }
      const pMax = b ? host.getPageByWorld(b.maxX, b.maxY) : pMin
      host.onTopologySwitchClick({
        uuid: swMeta.uuid,
        name: swMeta.name,
        closed,
        shiftKey: event.shiftKey,
        clientX: event.clientX,
        clientY: event.clientY,
        anchorLeft: containerRect.left + Math.min(pMin.x, pMax.x),
        anchorTop: containerRect.top + Math.min(pMin.y, pMax.y),
        anchorRight: containerRect.left + Math.max(pMin.x, pMax.x),
        anchorBottom: containerRect.top + Math.max(pMin.y, pMax.y),
        pageLink: effectiveLink
      })
      if (sel?.entityId) {
        host.selectEntity(sel)
      }
      host.onCoLocated?.(undefined)
      host.startPulse(900)
      host.render()
      return
    }

    host.onViewportInteract?.()
    const w = host.pointed.userData?.widget
    const sel = host.targets.selection(host.pointed)!
    const isSwitchControl =
      w === 'breaker' || w === 'tie' || w === 'actionOn' || w === 'actionOff' || w === 'actionToggle'
    if (sel.pageLink && !isSwitchControl && host.onPageLink) {
      host.pointed = undefined
      host.hoveredNode = undefined
      host.hoveredEntityId = ''
      host.onHover?.(undefined)
      host.onCoLocated?.(undefined)
      host.onPageLink(sel.pageLink)
      return
    }
    if (host.onControlAction && (w === 'actionOn' || w === 'actionOff' || w === 'actionToggle')) {
      const actionRule = ((host.pointed.userData?.bindings ?? []) as Binding[]).find(b =>
        Boolean(b.pointId)
      )
      if (actionRule) {
        host.onControlAction(
          actionRule.pointId,
          w === 'actionOn' ? 'on' : w === 'actionOff' ? 'off' : 'toggle'
        )
      }
    }
    host.selectEntity(sel)
    if (host.onCoLocated) {
      if (candidates.length > 1) {
        const entities = candidates
          .map(node => {
            const s = host.targets.selection(node)
            return s
              ? { entityId: s.entityId, label: node.name || s.entityId, pointId: s.pointId, node }
              : undefined
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
        const activeIndex = Math.max(
          0,
          entities.findIndex(e => e.entityId === sel.entityId)
        )
        host.onCoLocated(entities.length > 1 ? { entities, activeIndex } : undefined)
      } else {
        host.onCoLocated(undefined)
      }
    }
    host.startPulse(1100)
  } else {
    host.onViewportInteract?.()
    host.onCoLocated?.(undefined)
    if (host.gridMode) {
      host.selectEntity({ entityId: '' })
    }
  }
  if (host.gridMode) host.updateLabelLod()
  host.render()
}

export function focusBoardEntity(
  host: MonitorBoardHost,
  entityId: string,
  pointId?: string,
  step = 0,
  minZoom = 0,
  smooth = false,
  pulseMs = 0
) {
  const { status, nodes, fallback } = host.targets.resolve(entityId, pointId)
  if (!nodes.length) return status
  const previous = host.pointed ? nodes.indexOf(host.pointed) : -1
  const index = step && previous >= 0 ? (previous + step + nodes.length) % nodes.length : 0
  const match = nodes[index]
  const bounds = visibleBounds(match)
  if (!bounds) return 'empty' as const
  host.fitToWindow = false
  host.pinned = true
  host.pointed = match
  host.setLocation({ entityId, pointId, index, total: nodes.length, kind: kindOf(match), fallback })

  if (smooth) {
    const { viewportWidth, viewportHeight } = host.viewPort
    const padTop = host.gridMode ? 96 : 70
    const padBottom = host.gridMode ? 88 : 70
    const padSide = host.gridMode ? 96 : 70
    const usableW = Math.max(80, viewportWidth - padSide * 2)
    const usableH = Math.max(80, viewportHeight - padTop - padBottom)
    const safeCenterY = padTop + usableH / 2
    let desiredZoom: number
    if (match instanceof Line && (bounds.width > 80 || bounds.height > 80)) {
      const fitZ = Math.min(
        usableW / Math.max(60, bounds.width),
        usableH / Math.max(60, bounds.height),
        1.35
      )
      desiredZoom = Math.max(0.22, Math.min(1.35, fitZ))
    } else {
      desiredZoom = Math.max(host.camera.zoom, minZoom || 0.72)
    }
    host.startPulse(pulseMs || 1600)
    host.controls.flyTo(
      { zoom: desiredZoom, x: bounds.x * desiredZoom - viewportWidth / 2, y: bounds.y * desiredZoom - safeCenterY },
      { durationMs: 300 }
    )
    return 'ready' as const
  }

  if (pulseMs > 0) host.startPulse(pulseMs)
  if (host.camera.zoom < minZoom) host.controls.zoom(minZoom / host.camera.zoom)
  host.centerOn(bounds)
  return 'ready' as const
}

export function focusBoardObjectById(
  host: MonitorBoardHost,
  uuid: string,
  entityId?: string,
  pointId?: string,
  minZoom = 0.92,
  smooth = false
) {
  const match = host.getObjectById(uuid)
  if (!match) {
    if (entityId) return focusBoardEntity(host, entityId, pointId, 0, minZoom, smooth)
    return 'missing' as const
  }
  const bounds = visibleBounds(match)
  if (!bounds) return shown(match) ? ('empty' as const) : ('hidden' as const)
  host.fitToWindow = false
  host.pinned = true
  host.pointed = match
  const { viewportWidth, viewportHeight } = host.viewPort
  const padTop = host.gridMode ? 96 : 48
  const padBottom = host.gridMode ? 88 : 48
  const padSide = host.gridMode ? 96 : 48
  const usableW = Math.max(80, viewportWidth - padSide * 2)
  const usableH = Math.max(80, viewportHeight - padTop - padBottom)
  const safeCenterY = padTop + usableH / 2
  const fitZoom = Math.min(
    bounds.width > 0 ? usableW / bounds.width : Infinity,
    bounds.height > 0 ? usableH / bounds.height : Infinity,
    1.6
  )
  const desired = Number.isFinite(fitZoom)
    ? match instanceof Line && (bounds.width > 90 || bounds.height > 90)
      ? Math.max(0.22, fitZoom)
      : Math.min(fitZoom, Math.max(host.camera.zoom, minZoom))
    : Math.max(host.camera.zoom, minZoom)

  if (entityId) {
    host.setLocation({ entityId, pointId, index: 0, total: 1, kind: kindOf(match), fallback: false })
  } else {
    host.setLocation(undefined)
  }
  host.startPulse()

  if (smooth) {
    host.controls.flyTo(
      { zoom: desired, x: bounds.x * desired - viewportWidth / 2, y: bounds.y * desired - safeCenterY },
      { durationMs: 300 }
    )
    return 'ready' as const
  }

  if (desired > host.camera.zoom) {
    host.controls.zoom(desired / host.camera.zoom)
  }
  host.centerOn(bounds)
  return 'ready' as const
}

export function selectBoardCandidateAt(
  host: MonitorBoardHost,
  index: number,
  candidates: CoLocatedState['entities']
) {
  const item = candidates[index]
  if (!item) return
  host.pointed = item.node
  host.onCoLocated?.({ entities: candidates, activeIndex: index })
  host.selectEntity({ entityId: item.entityId, pointId: item.pointId })
  if (host.gridMode) host.updateLabelLod()
  host.startPulse(1100)
  host.render()
}
