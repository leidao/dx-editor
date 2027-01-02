import { assignNodeIdsAndFilterLabels } from '#core/dsl/serializerIdsAndLabels'
import {
  classifyDecorativeCategory,
  computeImgWorldAabb,
  computePointsAabb,
  localMatrixOf,
  type FlattenedBus,
  type FlattenedDevice,
  type FlattenedJunction,
  type FlattenedTextCandidate,
  type FlattenedWire,
  type SkippedItem
} from '#core/dsl/serializerModel'
import { buildFlattenedDevice } from '#core/dsl/serializerSymbol'
import { sanitizeDslLabel } from '#core/dsl/textSanitizer'
import {
  applyAffineToPoint,
  IDENTITY_AFFINE,
  multiplyAffine,
  type Affine2D
} from '#core/geometry/transform2d'
import { extractEmbeddedSymbolsFromNodes, type CoreSymbolDef } from '#core/symbol/catalog'
import { getEffectiveLineRole } from '#core/topology/lineRole'
import { isPlainObject, type IObject, type Project } from '#core/types'

const VOLTAGE_TOKEN_RE = /(\d+(?:\.\d+)?\s*(?:kV|V|MV))\b/i

export type FlattenedScene = {
  buses: FlattenedBus[]
  devices: FlattenedDevice[]
  junctions: FlattenedJunction[]
  wires: FlattenedWire[]
  skippedItems: SkippedItem[]
}

function preScanReferencedTargets(items: readonly IObject[], out: Set<string>): void {
  for (const item of items) {
    if (!item || typeof item !== 'object' || item.visible === false) continue
    if (item.tag === 'Line' && getEffectiveLineRole(item) === 'wire') {
      const conns =
        isPlainObject(item.userData) && isPlainObject(item.userData.connections)
          ? item.userData.connections
          : undefined
      if (conns) {
        for (const side of ['start', 'end'] as const) {
          const link = conns[side]
          if (isPlainObject(link) && typeof link.targetId === 'string' && link.targetId) {
            out.add(link.targetId)
          }
        }
      }
    }
    if (Array.isArray(item.children) && item.children.length > 0) {
      preScanReferencedTargets(item.children, out)
    }
  }
}

export function flattenAndAssignScene(
  rawChildren: readonly IObject[],
  project: Project | undefined,
  explicitCustomSymbols: readonly CoreSymbolDef[] | undefined
): FlattenedScene {
  const explicitCustomIds = new Set<string>()
  const customById = new Map<string, CoreSymbolDef>()
  if (Array.isArray(explicitCustomSymbols)) {
    for (const sym of explicitCustomSymbols) {
      if (sym && typeof sym.id === 'string' && sym.id) {
        customById.set(sym.id, sym)
        explicitCustomIds.add(sym.id)
      }
    }
  }
  for (const extracted of extractEmbeddedSymbolsFromNodes(rawChildren)) {
    if (!customById.has(extracted.id)) {
      customById.set(extracted.id, extracted)
    }
  }

  const pointsById = project?.points?.length
    ? new Map(project.points.map(pt => [pt.id, pt]))
    : undefined
  const entitiesById = project?.entities?.length
    ? new Map(project.entities.map(ent => [ent.id, ent]))
    : undefined

  const referencedTargetUuids = new Set<string>()
  preScanReferencedTargets(rawChildren, referencedTargetUuids)

  const buses: FlattenedBus[] = []
  const devices: FlattenedDevice[] = []
  const junctions: FlattenedJunction[] = []
  const wires: FlattenedWire[] = []
  const textCandidates: FlattenedTextCandidate[] = []
  const skippedItems: SkippedItem[] = []

  const walk = (items: readonly IObject[], parentMatrix: Affine2D, depth: number) => {
    if (depth > 24) return
    for (const node of items) {
      if (!node || typeof node !== 'object') continue
      if (node.visible === false) continue
      if (depth === 0 && node.enableCamera === false) continue

      const worldMat = multiplyAffine(parentMatrix, localMatrixOf(node))
      const uuid = typeof node.uuid === 'string' ? node.uuid : ''
      const ud = isPlainObject(node.userData) ? node.userData : {}

      if (node.tag === 'Group') {
        if (Array.isArray(node.children) && node.children.length > 0) {
          walk(node.children, worldMat, depth + 1)
        }
        continue
      }

      if (node.tag === 'Box') {
        const firstChild = Array.isArray(node.children) ? node.children[0] : undefined
        if (Array.isArray(node.children) && node.children.length === 1 && firstChild?.tag === 'Text') {
          const hasBindingsOrWidget =
            Boolean(ud.widget) ||
            (Array.isArray(ud.bindings) && ud.bindings.length > 0) ||
            (isPlainObject(firstChild.userData) &&
              (Boolean(firstChild.userData.widget) ||
                (Array.isArray(firstChild.userData.bindings) &&
                  firstChild.userData.bindings.length > 0)))
          const off = Array.isArray(firstChild.offset) ? firstChild.offset : [0, 0]
          const pos = Array.isArray(firstChild.position) ? firstChild.position : [0, 0]
          const [wx, wy] = applyAffineToPoint(
            worldMat,
            (Number(pos[0]) || 0) + (Number(off[0]) || 0),
            (Number(pos[1]) || 0) + (Number(off[1]) || 0)
          )
          textCandidates.push({
            node,
            uuid,
            text: typeof firstChild.text === 'string' ? firstChild.text : '',
            wx,
            wy,
            hasBindingsOrWidget,
            entityId: typeof ud.entityId === 'string' ? ud.entityId : ''
          })
        } else if (Array.isArray(node.children) && node.children.length > 0) {
          walk(node.children, worldMat, depth + 1)
        } else {
          skippedItems.push({ category: classifyDecorativeCategory(node) })
        }
        continue
      }

      if (node.tag === 'Line') {
        const role = getEffectiveLineRole(node)
        if (role === 'drawing') {
          skippedItems.push({ category: classifyDecorativeCategory(node) })
          continue
        }
        const rawPts = Array.isArray(node.points) ? node.points : []
        const worldPoints: [number, number][] = []
        for (const pt of rawPts) {
          if (!Array.isArray(pt) || pt.length < 2) continue
          worldPoints.push(applyAffineToPoint(worldMat, Number(pt[0]) || 0, Number(pt[1]) || 0))
        }
        if (role === 'busbar') {
          if (!uuid || worldPoints.length < 2) continue
          const rawName = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : '母线'
          let voltage: string | undefined
          const entId = typeof ud.entityId === 'string' ? ud.entityId : ''
          const ent = entId ? entitiesById?.get(entId) : undefined
          if (ent?.voltage && ent.voltage !== '—') {
            voltage = sanitizeDslLabel(ent.voltage.replace(/\s+/g, ''), 24) || undefined
          }
          if (!voltage) {
            const vm = VOLTAGE_TOKEN_RE.exec(rawName)
            if (vm) voltage = sanitizeDslLabel(vm[1].replace(/\s+/g, ''), 24) || undefined
          }
          buses.push({
            node,
            uuid,
            rawName,
            worldPoints,
            aabb: computePointsAabb(worldPoints),
            dslId: '',
            label: sanitizeDslLabel(rawName) || '母线',
            voltage
          })
        } else if (uuid) {
          wires.push({ node, uuid, worldPoints })
        }
        continue
      }

      if (node.tag === 'Img') {
        if (!uuid) continue
        const aabb = computeImgWorldAabb(node, worldMat)
        if (ud.junction === true) {
          junctions.push({ node, uuid, aabb })
          continue
        }
        const dev = buildFlattenedDevice(
          node,
          uuid,
          aabb,
          referencedTargetUuids,
          customById,
          explicitCustomIds,
          project,
          pointsById
        )
        if (dev === 'decorative_bitmap') skippedItems.push({ category: '装饰图片' })
        else devices.push(dev)
        continue
      }

      if (node.tag === 'Text') {
        const off = Array.isArray(node.offset) ? node.offset : [0, 0]
        const [wx, wy] = applyAffineToPoint(worldMat, Number(off[0]) || 0, Number(off[1]) || 0)
        const hasBindingsOrWidget =
          Boolean(ud.widget) || (Array.isArray(ud.bindings) && ud.bindings.length > 0)
        textCandidates.push({
          node,
          uuid,
          text: typeof node.text === 'string' ? node.text : '',
          wx,
          wy,
          hasBindingsOrWidget,
          entityId: typeof ud.entityId === 'string' ? ud.entityId : ''
        })
        continue
      }

      skippedItems.push({ category: classifyDecorativeCategory(node) })
    }
  }

  walk(rawChildren, IDENTITY_AFFINE, 0)
  assignNodeIdsAndFilterLabels(buses, devices, textCandidates, skippedItems)

  return { buses, devices, junctions, wires, skippedItems }
}
