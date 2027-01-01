import {
  isPlainObject,
  type Binding,
  type Entity,
  type IObject,
  type Point,
  type Project,
  type TopologyRoleConfig,
  type TopologyRoleKind
} from '#core/types'
import type {
  InferredTopologyRole,
  InferTopologyRoleOptions
} from '#core/topology/energizeTypes'
import { isEffectiveBusbar } from '#core/topology/lineRole'
import {
  BOOLEAN_SWITCH_POINT_ID_RE,
  classifySwitchKind,
  isIsolateDevice,
  isMicrogridSourceCandidate,
  isPrimarySourceDevice,
  isSwitchDevice,
  isTieOrCouplerSwitch,
  VALID_TOPOLOGY_ROLES
} from '#core/topology/roleKeywords'

export function readExplicitTopologyRole(obj: IObject): TopologyRoleConfig | null {
  if (!isPlainObject(obj.userData) || !Object.hasOwn(obj.userData, 'topologyRole')) return null
  const raw = obj.userData.topologyRole
  if (!isPlainObject(raw) || !Object.hasOwn(raw, 'role')) return null
  const role = raw.role
  if (typeof role !== 'string' || !VALID_TOPOLOGY_ROLES.has(role as TopologyRoleKind)) return null
  const typedRole = role as TopologyRoleKind
  if (Object.hasOwn(raw, 'defaultClosed') && typeof raw.defaultClosed === 'boolean') {
    return { role: typedRole, defaultClosed: raw.defaultClosed }
  }
  return { role: typedRole }
}

export function resolveClosedPointId(
  obj: IObject,
  pointsById?: ReadonlyMap<string, Point>
): string | undefined {
  if (!isPlainObject(obj.userData) || !Array.isArray(obj.userData.bindings)) return undefined
  const bindings = obj.userData.bindings as Binding[]
  if (bindings.length === 0) return undefined

  if (pointsById && pointsById.size > 0) {
    let fallbackBoolId: string | undefined
    for (let i = 0; i < bindings.length; i++) {
      const rule = bindings[i]
      if (!isPlainObject(rule)) continue
      const pointId = typeof rule.pointId === 'string' ? rule.pointId : ''
      if (pointId) {
        const pt = pointsById.get(pointId)
        if (pt?.type === 'boolean') {
          if (rule.effect === 'color' || rule.when === 'on' || rule.when === 'off') {
            return pointId
          }
          fallbackBoolId ??= pointId
        } else if (!pt && (rule.when === 'on' || rule.when === 'off')) {
          fallbackBoolId ??= pointId
        }
      }
      const closedId = typeof rule.closedPointId === 'string' ? rule.closedPointId : ''
      if (closedId) {
        const closedPt = pointsById.get(closedId)
        if (!closedPt || closedPt.type === 'boolean') {
          fallbackBoolId ??= closedId
        }
      }
    }
    return fallbackBoolId
  }

  for (let i = 0; i < bindings.length; i++) {
    const rule = bindings[i]
    if (!isPlainObject(rule)) continue
    if (
      typeof rule.pointId === 'string' &&
      rule.pointId &&
      (rule.when === 'on' || rule.when === 'off')
    ) {
      return rule.pointId
    }
  }
  for (let i = 0; i < bindings.length; i++) {
    const rule = bindings[i]
    if (!isPlainObject(rule)) continue
    if (typeof rule.closedPointId === 'string' && rule.closedPointId) {
      return rule.closedPointId
    }
    if (
      typeof rule.pointId === 'string' &&
      rule.pointId &&
      BOOLEAN_SWITCH_POINT_ID_RE.test(rule.pointId)
    ) {
      return rule.pointId
    }
  }
  return undefined
}

export function inferRoleInternal(
  obj: IObject,
  pointsById: ReadonlyMap<string, Point> | undefined,
  entitiesById: ReadonlyMap<string, Entity> | undefined,
  allowMicrogridSource: boolean
): InferredTopologyRole | null {
  if (!obj || typeof obj !== 'object') return null

  const explicit = readExplicitTopologyRole(obj)
  const isImg = obj.tag === 'Img'
  const isBusbar = isEffectiveBusbar(obj)

  if (!isImg && !(isBusbar && explicit !== null)) {
    return null
  }

  const userData = isPlainObject(obj.userData) ? obj.userData : {}
  const ports = isImg && Array.isArray(userData.ellipseData) ? userData.ellipseData : []
  if (isImg && ports.length === 0 && explicit === null) {
    return null
  }

  const symbolId = typeof userData.symbolId === 'string' ? userData.symbolId.trim() : ''
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  const widget = typeof userData.widget === 'string' ? userData.widget.trim() : ''
  const entityId = typeof userData.entityId === 'string' ? userData.entityId.trim() : ''
  const entity = entityId ? entitiesById?.get(entityId) : undefined
  const switchKindCandidate = isImg ? classifySwitchKind(widget, symbolId, name, entity) : 'breaker'
  const grounding = isImg && switchKindCandidate === 'grounding'

  if (explicit !== null) {
    if (explicit.role === 'switch') {
      const closedPointId = resolveClosedPointId(obj, pointsById)
      const heuristicDefault =
        grounding || isTieOrCouplerSwitch(widget, symbolId, name) ? false : true
      const defaultClosed =
        typeof explicit.defaultClosed === 'boolean' ? explicit.defaultClosed : heuristicDefault
      return {
        role: 'switch',
        autoDetected: false,
        defaultClosed,
        ...(closedPointId ? { closedPointId } : {}),
        sourceTier: 'none',
        switchKind: isImg ? switchKindCandidate : 'breaker',
        ...(grounding ? { isGroundingSwitch: true } : {})
      }
    }
    if (explicit.role === 'source') {
      if (grounding) {
        const closedPointId = resolveClosedPointId(obj, pointsById)
        return {
          role: 'switch',
          autoDetected: false,
          defaultClosed: typeof explicit.defaultClosed === 'boolean' ? explicit.defaultClosed : false,
          ...(closedPointId ? { closedPointId } : {}),
          sourceTier: 'none',
          switchKind: 'grounding',
          isGroundingSwitch: true
        }
      }
      return {
        role: 'source',
        autoDetected: false,
        sourceTier: 'explicit'
      }
    }
    return {
      role: explicit.role,
      autoDetected: false,
      sourceTier: 'none'
    }
  }

  if (userData.junction === true) {
    return {
      role: 'passthrough',
      autoDetected: true,
      sourceTier: 'none'
    }
  }

  if (isIsolateDevice(symbolId, name)) {
    return {
      role: 'isolate',
      autoDetected: true,
      sourceTier: 'none'
    }
  }

  if (
    grounding ||
    switchKindCandidate === 'isolator' ||
    switchKindCandidate === 'nonElectrical' ||
    isSwitchDevice(widget, symbolId, name)
  ) {
    const defaultClosed =
      grounding || isTieOrCouplerSwitch(widget, symbolId, name) ? false : true
    const closedPointId = resolveClosedPointId(obj, pointsById)
    return {
      role: 'switch',
      autoDetected: true,
      defaultClosed,
      ...(closedPointId ? { closedPointId } : {}),
      sourceTier: 'none',
      switchKind: switchKindCandidate,
      ...(grounding ? { isGroundingSwitch: true } : {})
    }
  }

  if (isPrimarySourceDevice(symbolId, name, entityId, ports.length, entitiesById)) {
    return {
      role: 'source',
      autoDetected: true,
      sourceTier: 'primary'
    }
  }

  if (isMicrogridSourceCandidate(symbolId, name)) {
    if (allowMicrogridSource) {
      return {
        role: 'source',
        autoDetected: true,
        sourceTier: 'microgrid',
        microgridCandidate: true
      }
    }
    return {
      role: 'passthrough',
      autoDetected: true,
      sourceTier: 'none',
      microgridCandidate: true
    }
  }

  return {
    role: 'passthrough',
    autoDetected: true,
    sourceTier: 'none'
  }
}

export function inferTopologyRole(
  obj: IObject,
  project?: Project,
  options?: InferTopologyRoleOptions
): InferredTopologyRole | null {
  const pointsById = project?.points?.length
    ? new Map(project.points.map(pt => [pt.id, pt]))
    : undefined
  const entitiesById = project?.entities?.length
    ? new Map(project.entities.map(ent => [ent.id, ent]))
    : undefined
  return inferRoleInternal(
    obj,
    pointsById,
    entitiesById,
    Boolean(options?.allowMicrogridSource)
  )
}
