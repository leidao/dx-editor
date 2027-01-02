import { executeMoveLabelInTx } from '#core/ai/opLabelMove'
import {
  buildAnchoredDeviceLabelRecord,
  collectMoveExcludeUuids,
  collectSubtreeAttachedWires,
  computeRelativeDevicePlacement,
  isDarkProjectBackground,
  worldDeltaToParentLocalDelta
} from '#core/ai/opPlacement'
import { validateSingleEditOp, type EditOp, type EditOpIssue } from '#core/ai/ops'
import {
  buildConnectedWireRecord,
  parseConnectEndpoint,
  resolveBothWireEndpoints,
  resolveNodeInPage,
  resolveWireInPage
} from '#core/ai/opWiring'
import { removeNodesWithAnchoredLabelsInTx, syncAffectedAnchorsInTx } from '#core/doc/anchor'
import { getActivePageIdOf, resolveDrawingPages } from '#core/doc/indexBuilder'
import type { DocIndex, Tx } from '#core/doc/types'
import { computeIndexedWorldAabb } from '#core/geometry/bounds2d'
import { resolveCoreSymbolDef, type CoreSymbolDef } from '#core/symbol/catalog'
import { round3 } from '#core/symbol/imageSafety'
import {
  isPlainObject,
  type Binding,
  type BindingCondition,
  type BindingEffect,
  type IObject,
  type Point
} from '#core/types'

export interface CompileEditOpsOptions {
  readonly pageId?: string
  readonly customSymbols?: readonly CoreSymbolDef[]
}

const VALID_EFFECTS = new Set<BindingEffect>([
  'value', 'color', 'flow', 'blink', 'visible', 'rotate', 'bar'
])

function allocFreshUuid(index: DocIndex, base: string): string {
  if (!index.byUuid.has(base)) return base
  let seq = 2
  while (index.byUuid.has(`${base}-${seq}`)) seq++
  return `${base}-${seq}`
}

function buildDefaultBinding(point: Point, record: IObject, rawEffect?: string): Binding | null {
  const defaultEff: BindingEffect =
    point.type === 'boolean' ? 'color' : record.tag === 'Line' ? 'flow' : 'value'
  const effect = (rawEffect ?? defaultEff) as BindingEffect
  if (!VALID_EFFECTS.has(effect)) return null
  const when: BindingCondition =
    point.type === 'boolean'
      ? 'on'
      : effect === 'color' || effect === 'blink'
        ? point.high !== undefined || point.low !== undefined
          ? 'alarm'
          : 'positive'
        : 'always'
  return {
    pointId: point.id,
    effect,
    when,
    threshold: 0,
    activeColor: effect === 'blink' ? '#CE5B18' : '#008879',
    inactiveColor: '#8193A7',
    speed: 1,
    prefix: '',
    reverse: false
  }
}

/** 在当前事务 Tx 上逐条执行并严格校验 EditOp 批次；任一条失败立即返回首个精确 Issue */
export function executeEditOpsInTx(
  tx: Tx,
  rawOps: readonly EditOp[],
  options: CompileEditOpsOptions = {}
): EditOpIssue | null {
  const pages = resolveDrawingPages(tx.doc)
  const pageId = options.pageId ?? getActivePageIdOf(tx.doc)
  if (!pages.some(p => p.id === pageId)) {
    return { opIndex: 1, code: 'OP_TARGET_NOT_FOUND', targetId: pageId, message: `目标页面 "${pageId}" 不存在` }
  }
  const darkBg = isDarkProjectBackground(tx.doc.project?.background)
  let wireSeq = 1

  for (let i = 0; i < rawOps.length; i++) {
    const opIndex = i + 1
    const checked = validateSingleEditOp(rawOps[i], opIndex)
    if (!checked.ok) return checked.issue
    const op = checked.value

    if (op.op === 'addDevice') {
      if (tx.index.byUuid.has(op.id)) {
        return { opIndex, code: 'OP_DUPLICATE_ID', targetId: op.id, message: `第 ${opIndex} 条操作：设备 ID "${op.id}" 已存在` }
      }
      const nearEntry = resolveNodeInPage(tx.index, pageId, op.near)
      if (!nearEntry) {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.near, message: `第 ${opIndex} 条操作：参考图元 "${op.near}" 不存在` }
      }
      const symRes = resolveCoreSymbolDef(op.symbol, { customSymbols: options.customSymbols, doc: tx.doc })
      if (!symRes.ok) {
        return { opIndex, code: symRes.code, targetId: op.symbol, message: `第 ${opIndex} 条操作：${symRes.message}` }
      }
      const { def } = symRes
      const [w, h] = def.baseSize
      const placed = computeRelativeDevicePlacement(tx.index, pageId, nearEntry.record.uuid, op.side, op.gap, [w, h], new Set())
      if (!placed.ok) {
        const cId = String(placed.conflict.uuid ?? '')
        const cName = String(placed.conflict.name || cId)
        return {
          opIndex,
          code: 'OP_OVERLAP_CONFLICT',
          targetId: op.id,
          conflictWithId: cId,
          message: `第 ${opIndex} 条操作：新设备 "${op.id}" 与既有图元 "${cId}"（${cName}）外框发生重叠冲突`
        }
      }
      const ellipseData = def.ports.map(p => ({
        x: round3(p.rx * w),
        y: round3(p.ry * h),
        ...(p.name ? { name: p.name } : {}),
        ...(p.dir ? { dir: p.dir } : {})
      }))
      const deviceRecord: IObject = {
        tag: 'Img',
        uuid: op.id,
        name: op.name,
        position: placed.position,
        size: [w, h],
        offset: [0, 0],
        rotate: 0,
        index: 2,
        src: def.svgSrc,
        userData: { symbolId: def.id, portSize: [w, h], ellipseData }
      }
      const labelUuid = allocFreshUuid(tx.index, `${op.id}-label`)
      const labelRecord = buildAnchoredDeviceLabelRecord(tx.index, pageId, deviceRecord, labelUuid, op.name, darkBg)
      tx.insert(deviceRecord, { pageId })
      tx.insert(labelRecord, { pageId })
    } else if (op.op === 'connect') {
      if (op.wireId && tx.index.byUuid.has(op.wireId)) {
        return { opIndex, code: 'OP_DUPLICATE_ID', targetId: op.wireId, message: `第 ${opIndex} 条操作：导线 ID "${op.wireId}" 已存在` }
      }
      const fromRes = parseConnectEndpoint(tx.index, pageId, op.from, opIndex)
      if (!fromRes.ok) return fromRes.issue
      const toRes = parseConnectEndpoint(tx.index, pageId, op.to, opIndex)
      if (!toRes.ok) return toRes.issue
      if (fromRes.ep.uuid === toRes.ep.uuid) {
        return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: fromRes.ep.uuid, message: `第 ${opIndex} 条操作：禁止将图元 "${fromRes.ep.uuid}" 连接到自身` }
      }
      const resolved = resolveBothWireEndpoints(tx.index, fromRes.ep, toRes.ep)
      if (!resolved) {
        return { opIndex, code: 'OP_INVALID_PORT', message: `第 ${opIndex} 条操作：无法解析连接端点世界坐标` }
      }
      const wireUuid = op.wireId ?? allocFreshUuid(tx.index, `wire-${fromRes.ep.uuid}-${toRes.ep.uuid}-${wireSeq++}`)
      const wireRec = buildConnectedWireRecord(
        wireUuid,
        op.name ?? `${fromRes.ep.uuid}-${toRes.ep.uuid}`,
        resolved.start.world,
        resolved.end.world,
        resolved.start.conn,
        resolved.end.conn,
        darkBg
      )
      tx.insert(wireRec, { pageId })
    } else if (op.op === 'disconnect') {
      const wireEntry = resolveWireInPage(tx.index, pageId, op.wire)
      if (!wireEntry) {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.wire, message: `第 ${opIndex} 条操作：未找到导线 "${op.wire}"` }
      }
      removeNodesWithAnchoredLabelsInTx(tx, [wireEntry.record.uuid])
    } else if (op.op === 'delete') {
      const targetEntry = resolveNodeInPage(tx.index, pageId, op.id)
      if (!targetEntry) {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.id, message: `第 ${opIndex} 条操作：未找到待删除图元 "${op.id}"` }
      }
      const rootId = targetEntry.record.uuid
      const attachedWires = new Set<string>()
      collectSubtreeAttachedWires(tx.index, targetEntry.record, attachedWires)
      removeNodesWithAnchoredLabelsInTx(tx, [rootId, ...attachedWires])
    } else if (op.op === 'rename') {
      const targetEntry = resolveNodeInPage(tx.index, pageId, op.id)
      if (!targetEntry) {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.id, message: `第 ${opIndex} 条操作：未找到待重命名图元 "${op.id}"` }
      }
      const patch: Record<string, unknown> = { name: op.name }
      if (targetEntry.record.tag === 'Text') patch.text = op.name
      tx.update(targetEntry.record.uuid, patch)
      for (const lblId of tx.index.labelsByHost.get(targetEntry.record.uuid) ?? []) {
        const lblRec = tx.get(lblId)
        if (lblRec?.tag === 'Text' && !lblRec.userData?.widget && !lblRec.userData?.bindings?.length) {
          tx.update(lblId, { name: op.name, text: op.name })
        }
      }
    } else if (op.op === 'setState') {
      const targetEntry = resolveNodeInPage(tx.index, pageId, op.id)
      if (!targetEntry || targetEntry.record.tag !== 'Img') {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.id, message: `第 ${opIndex} 条操作：未找到开关设备 "${op.id}"` }
      }
      const prevUd = isPlainObject(targetEntry.record.userData) ? targetEntry.record.userData : {}
      tx.update(targetEntry.record.uuid, {
        userData: { ...prevUd, topologyRole: { role: 'switch', defaultClosed: op.closed } }
      })
    } else if (op.op === 'move') {
      const targetEntry = resolveNodeInPage(tx.index, pageId, op.id)
      const nearEntry = resolveNodeInPage(tx.index, pageId, op.near)
      if (!targetEntry || !nearEntry) {
        const missing = !targetEntry ? op.id : op.near
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: missing, message: `第 ${opIndex} 条操作：未找到图元 "${missing}"` }
      }
      if (targetEntry.record.uuid === nearEntry.record.uuid) {
        return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: op.id, message: `第 ${opIndex} 条操作：移动参考目标不能为自身` }
      }
      const curBox = computeIndexedWorldAabb(tx.index, targetEntry.record.uuid)
      if (!curBox) {
        return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: op.id, message: `第 ${opIndex} 条操作：无法计算图元 "${op.id}" 外框` }
      }
      const exclude = new Set<string>()
      collectMoveExcludeUuids(tx.index, targetEntry.record, exclude)
      const placed = computeRelativeDevicePlacement(
        tx.index,
        pageId,
        nearEntry.record.uuid,
        op.side,
        op.gap,
        [curBox.width, curBox.height],
        exclude,
        targetEntry.record.tag === 'Text'
      )
      if (!placed.ok) {
        const cId = String(placed.conflict.uuid ?? '')
        const cName = String(placed.conflict.name || cId)
        return {
          opIndex,
          code: 'OP_OVERLAP_CONFLICT',
          targetId: targetEntry.record.uuid,
          conflictWithId: cId,
          message: `第 ${opIndex} 条操作：移动图元 "${targetEntry.record.uuid}" 与既有图元 "${cId}"（${cName}）外框重叠`
        }
      }
      const rawPos = targetEntry.record.position
      const prevX = Array.isArray(rawPos) && typeof rawPos[0] === 'number' && Number.isFinite(rawPos[0]) ? rawPos[0] : 0
      const prevY = Array.isArray(rawPos) && typeof rawPos[1] === 'number' && Number.isFinite(rawPos[1]) ? rawPos[1] : 0
      const dx = placed.box.cx - curBox.cx
      const dy = placed.box.cy - curBox.cy
      const localDelta = worldDeltaToParentLocalDelta(tx.index, targetEntry.parentUuid, dx, dy)
      if (!localDelta) {
        return {
          opIndex,
          code: 'OP_INVALID_PAYLOAD',
          targetId: targetEntry.record.uuid,
          message: `第 ${opIndex} 条操作：父组合变换矩阵奇异，无法移动子图元 "${targetEntry.record.uuid}"`
        }
      }
      tx.update(targetEntry.record.uuid, {
        position: [round3(prevX + localDelta[0]), round3(prevY + localDelta[1])]
      })
      syncAffectedAnchorsInTx({
        tx,
        added: new Set(),
        changed: new Set([targetEntry.record.uuid]),
        removed: new Set(),
        pagesChanged: false,
        projectChanged: false
      })
    } else if (op.op === 'moveLabel') {
      const issue = executeMoveLabelInTx(tx, pageId, op, opIndex)
      if (issue) return issue
    } else if (op.op === 'bindPoint') {
      const targetEntry = resolveNodeInPage(tx.index, pageId, op.id)
      if (!targetEntry) {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.id, message: `第 ${opIndex} 条操作：未找到图元 "${op.id}"` }
      }
      const pt = (tx.doc.project?.points ?? []).find(p => p.id === op.point)
      if (!pt) {
        return { opIndex, code: 'OP_TARGET_NOT_FOUND', targetId: op.point, message: `第 ${opIndex} 条操作：工程点表中不存在测点 "${op.point}"` }
      }
      const binding = buildDefaultBinding(pt, targetEntry.record, op.effect)
      if (!binding) {
        return { opIndex, code: 'OP_INVALID_PAYLOAD', targetId: op.effect, message: `第 ${opIndex} 条操作：不支持的绑定效果 "${String(op.effect)}"` }
      }
      const prevUd = isPlainObject(targetEntry.record.userData) ? targetEntry.record.userData : {}
      const prevBindings = Array.isArray(prevUd.bindings) ? (prevUd.bindings as Binding[]) : []
      const filtered = prevBindings.filter(b => !(b.pointId === binding.pointId && b.effect === binding.effect))
      tx.update(targetEntry.record.uuid, {
        userData: {
          ...prevUd,
          ...(prevUd.entityId ? {} : pt.entityId ? { entityId: pt.entityId } : {}),
          bindings: [...filtered, binding]
        }
      })
    }
  }
  return null
}
