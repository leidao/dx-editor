import { Bounds, type Object2D } from '@dx/canvas'
import type { EnergizationResult, TopologyGraph } from '#core/topology/topologyEnergize'
import type { CanvasThemeProfile } from '@/shared/themeStore'
import type { MonitorBoardHost } from './boardTypes'
import {
  Presentation,
  type TopologyDeEnergizeDecoratorHandle,
  type TopologyNodeOverride
} from './presentation'
import { shown, visibleBounds } from './targets'

export interface MonitorBoardViewportHost extends MonitorBoardHost {
  readonly children: Object2D[]
  gridWorldBounds?: { minX: number; minY: number; maxX: number; maxY: number }
  canvasThemeProfile?: CanvasThemeProfile
  readonly topologyDecorator: TopologyDeEnergizeDecoratorHandle
  readonly fitPadding: number
  readonly isTinyContentFixture: boolean
  clearFocus(): void
}

export function computeBoardActiveFitGraph(
  host: Pick<MonitorBoardViewportHost, 'children' | 'effects'>
): Pick<Object2D, 'bounds'>[] {
  const items: Pick<Object2D, 'bounds'>[] = []
  for (const child of host.children) {
    const b = visibleBounds(child)
    if (b) items.push({ bounds: b })
  }
  const visibleEffects = host.effects.filter(eff => shown(eff.node))
  if (visibleEffects.length) {
    items.push({ bounds: Presentation.rotationBounds(visibleEffects) })
  }
  return items
}

export function refreshBoardContentBounds(host: MonitorBoardViewportHost) {
  const candidates = ['nm-bg-frame', 'scada-stage-bg', 'cj-25d-stage-bg']
  const bgFrame = candidates
    .map(id => host.getObjectById(id))
    .find(node => Boolean(node && shown(node)))
  if (bgFrame && Number.isFinite(bgFrame.bounds.minX) && Number.isFinite(bgFrame.bounds.maxX)) {
    host.gridWorldBounds = {
      minX: bgFrame.bounds.minX,
      minY: bgFrame.bounds.minY,
      maxX: bgFrame.bounds.maxX,
      maxY: bgFrame.bounds.maxY
    }
    return
  }
  const box = new Bounds()
  for (const item of host.activeFitGraph) box.include(item.bounds)
  if (Number.isFinite(box.minX) && Number.isFinite(box.maxX)) {
    host.gridWorldBounds = { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY }
  }
}

export function syncBoardGridCameraLimits(host: MonitorBoardViewportHost) {
  if (!host.boundsLimitEnabled || !host.gridWorldBounds || host.isTinyContentFixture) {
    host.controls.minZoom = 0.04
    host.controls.maxZoom = 16
    return
  }
  const { minX, minY, maxX, maxY } = host.gridWorldBounds
  const { viewportWidth, viewportHeight } = host.viewPort
  if (viewportWidth <= 20 || viewportHeight <= 20) return
  const mapW = Math.max(24, maxX - minX)
  const mapH = Math.max(24, maxY - minY)
  const pad = host.fitPadding * 2
  const rawFit = Math.min(
    Math.max(40, viewportWidth - pad) / mapW,
    Math.max(40, viewportHeight - pad) / mapH
  )
  const baseFit = Math.min(2.5, rawFit)
  if (host.gridMode) {
    host.controls.minZoom = Math.max(0.08, Number((rawFit * 0.85).toFixed(3)))
    host.controls.maxZoom = 3.2
  } else {
    host.controls.minZoom = Math.max(0.02, Math.min(0.08, Number((baseFit * 0.5).toFixed(3))))
    host.controls.maxZoom = Math.max(4.0, Number((baseFit * 8).toFixed(2)))
  }
  host.controls.applyClamp()
}

function getTopologyDeEnergizedColor(host: MonitorBoardViewportHost): string {
  if (!host.darkSurface) return '#8C8880'
  const songDarkActive = Boolean(
    !host.gridMode && host.canvasThemeProfile?.enabled && host.canvasThemeProfile.theme === 'dark'
  )
  return songDarkActive ? '#5D6B69' : '#566D82'
}

export function applyBoardTopologyVisuals(host: MonitorBoardViewportHost) {
  if (
    !host.topologySimActive ||
    !host.topologyGraph ||
    !host.topologyResult ||
    !host.topologyResult.hasSources
  ) {
    host.restoreTopologyVisuals()
    return
  }
  const deColor = getTopologyDeEnergizedColor(host)
  const { energizedUuids, switchStates } = host.topologyResult
  const deEnergizedMap = new Map<string, TopologyNodeOverride>()
  for (const [uuid] of host.topologyConductiveNodes) {
    const isEnergized = energizedUuids.has(uuid)
    const isDeEnergized = !isEnergized
    const targetAlpha = isDeEnergized ? (switchStates.has(uuid) ? 0.88 : 0.58) : 1
    const eff = host.presentationByUuid.get(uuid)
    if (eff) {
      eff.setTopologyState(isDeEnergized, isDeEnergized ? deColor : undefined, targetAlpha)
      continue
    }
    if (isDeEnergized) deEnergizedMap.set(uuid, { color: deColor, alpha: targetAlpha })
  }
  host.topologyDecorator.setDeEnergizedNodes(deEnergizedMap)
}

export function setBoardTopologySimulation(
  host: MonitorBoardViewportHost,
  graph: TopologyGraph | null,
  result: EnergizationResult | null
) {
  if (graph !== host.topologyGraph) {
    host.restoreTopologyVisuals()
    host.topologyConductiveNodes.clear()
    host.topologySwitchNodes.clear()
    host.topologySwitchPaintList = []
    if (graph) {
      host.traverse(node => {
        if (node === (host.sceneRef as unknown as Object2D) || !node.uuid) return
        if (graph.conductiveUuids.has(node.uuid)) {
          host.topologyConductiveNodes.set(node.uuid, node)
        }
        if (graph.switches.has(node.uuid)) {
          host.topologySwitchNodes.set(node.uuid, node)
          host.topologySwitchPaintList.push(node)
        }
      })
    }
  }
  host.topologyGraph = graph
  host.topologyResult = result
  host.topologySimActive = Boolean(graph && result)
  applyBoardTopologyVisuals(host)
  host.invalidateBaseLayer()
  host.syncAnimationLoop()
  host.render()
}

export function setBoardLayerVisible(
  host: MonitorBoardViewportHost,
  layerUuid: string,
  visible: boolean
) {
  if (layerUuid === 'station-labels') {
    host.labelsEnabled = visible
    const g1 = host.getObjectById('layer-backbone-labels')
    const g2 = host.getObjectById('layer-220kv-labels')
    if (g1) g1.visible = visible
    if (g2) g2.visible = visible
    if (visible) host.updateLabelLod()
    host.render()
    return
  }
  const layer = host.getObjectById(layerUuid)
  if (layer) {
    layer.visible = visible
    refreshBoardContentBounds(host)
    syncBoardGridCameraLimits(host)
    if (host.boundsLimitEnabled) host.controls.applyClamp()
    host.syncAnimationLoop()
    host.render()
  }
}

export function fitBoardView(host: MonitorBoardViewportHost, smooth = false) {
  host.controls.cancelFly()
  host.area = undefined
  host.fitToWindow = true
  host.clearFocus()
  const fitTargets = host.activeFitGraph
  if (smooth) {
    host.controls.fitBounds(fitTargets, {
      padding: 44,
      maxZoom: 2.2,
      minBoxSize: 40,
      animate: true,
      durationMs: 340
    })
    return
  }
  host.controls.zoomGraph(fitTargets, host.fitBoxPadding, 2.5)
  if (host.gridMode) host.updateLabelLod()
  host.render()
}

export function fitBoardArea(
  host: MonitorBoardViewportHost,
  include: (node: Object2D) => boolean,
  smooth = false
): boolean {
  const nodes: Object2D[] = []
  host.traverse(node => {
    if (node !== (host.sceneRef as unknown as Object2D) && include(node) && visibleBounds(node)) {
      nodes.push(node)
    }
  })
  if (!nodes.length) return false
  host.clearFocus()
  host.fitToWindow = true
  host.area = nodes
  if (smooth) {
    host.controls.fitBounds(nodes, {
      padding: 44,
      maxZoom: 2.2,
      minBoxSize: 40,
      animate: true,
      durationMs: 340
    })
    return true
  }
  host.controls.zoomGraph(nodes, host.fitBoxPadding, 2.5)
  if (host.gridMode) host.updateLabelLod()
  host.render()
  return true
}

export function zoomBoardBy(host: MonitorBoardViewportHost, factor: number) {
  host.controls.cancelFly()
  host.fitToWindow = false
  host.pinned = false
  if (host.gridMode) {
    const { viewportWidth, viewportHeight } = host.viewPort
    const cx = viewportWidth / 2
    const cy = viewportHeight / 2
    const nextZoom = Math.max(
      host.controls.minZoom,
      Math.min(host.controls.maxZoom, host.camera.zoom * factor)
    )
    if (Math.abs(nextZoom - host.camera.zoom) < 1e-4) return
    const worldX = (host.camera.position.x + cx) / host.camera.zoom
    const worldY = (host.camera.position.y + cy) / host.camera.zoom
    host.controls.flyTo(
      { zoom: nextZoom, x: worldX * nextZoom - cx, y: worldY * nextZoom - cy },
      { durationMs: 150 }
    )
    return
  }
  host.controls.zoom(factor)
}

export function centerBoardOn(host: MonitorBoardViewportHost, bounds: Bounds) {
  const { viewportWidth, viewportHeight } = host.viewPort
  host.camera.position.set(
    bounds.x * host.camera.zoom - viewportWidth / 2,
    bounds.y * host.camera.zoom - viewportHeight / 2
  )
  if (host.boundsLimitEnabled) host.controls.applyClamp()
  if (host.gridMode) host.updateLabelLod()
  host.render()
}
