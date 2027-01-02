import {
  GRID_NODEMAP_SOURCE_ID,
  type Grid25DBundle,
  type GridLocalSampler,
  type GridNodeMapMeta,
  type GridOverrideMap,
  type TideRegimeKey
} from '#core/plugins/gridNodeMapTypes'
import type { Project, Scalar } from '#core/types'

export * from '#core/plugins/gridNodeMapTypes'

export interface GridNodeMapPlugin {
  getCachedMeta(): GridNodeMapMeta | undefined
  ensureMeta(): Promise<GridNodeMapMeta>
  load25DBuilder(): Promise<(dataset: any, project: Project) => Grid25DBundle>
}

export function isGridNodeMap(project?: Partial<Project> | null): boolean {
  if (!project || !Array.isArray(project.sources) || project.sources.length !== 1) return false
  const [source] = project.sources
  return Boolean(source && source.kind === 'sim' && source.id === GRID_NODEMAP_SOURCE_ID)
}

function roundTenth(val: number): number {
  const r = Math.round(val * 10) / 10
  return Object.is(r, -0) ? 0 : r
}

export function createGridNodeMapSampler(
  regime: TideRegimeKey,
  meta?: GridNodeMapMeta
): GridLocalSampler {
  return (elapsed: number, overrides: GridOverrideMap = {}) => {
    const activeMeta = meta ?? registeredPlugin?.getCachedMeta()
    if (!activeMeta) return {}
    const out: Record<string, Scalar | null> = {}
    const wave = Math.sin((elapsed * 2 * Math.PI) / 24000) * 0.012
    const stationMap = activeMeta.stationBaseMwByRegime[regime]

    for (const node of activeMeta.dataset.renderableNodes) {
      const base = stationMap.get(node.id) ?? 0
      out[`${node.id}-power`] = roundTenth(base * (1 + wave))
    }
    for (const edge of activeMeta.dataset.edges) {
      const pid = `${edge.id}-flow`
      if (!edge.hasTide) {
        out[pid] = '在运 · 无历史工况潮流'
        continue
      }
      const raw = edge.tide[regime]
      out[pid] = raw === null ? 0 : roundTenth(raw * (1 + wave))
    }
    for (const [id, override] of Object.entries(overrides)) {
      out[id] = override.value
    }
    return out
  }
}

let registeredPlugin: GridNodeMapPlugin | null = null
let registeredLoader: (() => Promise<GridNodeMapPlugin>) | null = null
let pendingPluginLoad: Promise<GridNodeMapPlugin | null> | null = null

export function registerGridNodeMapPlugin(plugin: GridNodeMapPlugin): void {
  registeredPlugin = plugin
}

export function registerGridNodeMapPluginLoader(loader: () => Promise<GridNodeMapPlugin>): void {
  registeredLoader = loader
}

export function getRegisteredGridNodeMapPlugin(): GridNodeMapPlugin | null {
  return registeredPlugin
}

export async function loadGridNodeMapPlugin(): Promise<GridNodeMapPlugin | null> {
  if (registeredPlugin) return registeredPlugin
  if (!registeredLoader) return null
  if (!pendingPluginLoad) {
    const loader = registeredLoader
    pendingPluginLoad = loader()
      .then(plugin => {
        registeredPlugin = plugin
        return plugin
      })
      .finally(() => {
        pendingPluginLoad = null
      })
  }
  return pendingPluginLoad
}

export function resetGridNodeMapPluginForTests(): void {
  registeredPlugin = null
  registeredLoader = null
  pendingPluginLoad = null
}
