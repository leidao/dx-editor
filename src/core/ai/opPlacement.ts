import type { EditOpSide } from '#core/ai/ops'
import { computeAnchorOffsetForSide, type AnchorSide } from '#core/doc/anchor'
import type { DocIndex } from '#core/doc/types'
import {
  boxesOverlap,
  computeIndexedWorldAabb,
  computeRecordWorldAabb,
  type WorldAabb
} from '#core/geometry/bounds2d'
import {
  computeBusbarWorldPoint,
  getAnchorWorldMatrix,
  invertAffine
} from '#core/geometry/transform2d'
import { round3 } from '#core/symbol/imageSafety'
import { isEffectiveBusbar } from '#core/topology/lineRole'
import { isBusbarConnection } from '#core/topology/wireData'
import { getSymbolPorts, isPlainObject, type IObject } from '#core/types'

const LABEL_FONT = 'Arial, PingFang SC, sans-serif'
const LABEL_FONT_SIZE = 14

export function isDarkProjectBackground(bg: unknown): boolean {
  if (typeof bg !== 'string') return false
  const m = /^#([0-9a-fA-F]{6})$/.exec(bg.trim())
  if (!m) return false
  const r = parseInt(m[1].slice(0, 2), 16)
  const g = parseInt(m[1].slice(2, 4), 16)
  const b = parseInt(m[1].slice(4, 6), 16)
  return 0.299 * r + 0.587 * g + 0.114 * b < 128
}

function isCollisionCandidate(record: IObject): boolean {
  if (record.visible === false || record.hittable === false) return false
  if (record.tag === 'Group' || record.tag === 'Box') return false
  if (record.tag === 'Line') return isEffectiveBusbar(record)
  if (record.tag === 'Rect') {
    const isBgPanel =
      typeof record.index === 'number' &&
      record.index < 0 &&
      !record.userData?.widget &&
      !record.userData?.table
    return !isBgPanel
  }
  return record.tag === 'Img' || record.tag === 'Ellipse' || record.tag === 'Text'
}

/** 在指定页面内查找与 candidateBox 发生实质重叠的首个既有有效图元 */
export function findOverlappingObstacle(
  index: DocIndex,
  pageId: string,
  candidateBox: WorldAabb,
  excludeUuids: ReadonlySet<string>
): IObject | null {
  for (const [uuid, entry] of index.byUuid.entries()) {
    if (entry.pageId !== pageId || excludeUuids.has(uuid)) continue
    if (!isCollisionCandidate(entry.record)) continue
    const otherBox = computeIndexedWorldAabb(index, uuid, entry.record.tag === 'Line')
    if (otherBox && boxesOverlap(candidateBox, otherBox, 0)) {
      return entry.record
    }
  }
  return null
}

function makeCenteredBox(cx: number, cy: number, w: number, h: number): WorldAabb {
  return {
    minX: cx - w / 2,
    minY: cy - h / 2,
    maxX: cx + w / 2,
    maxY: cy + h / 2,
    cx,
    cy,
    width: w,
    height: h
  }
}

function collectBusbarTapCoords(index: DocIndex, busUuid: string, axis: 'x' | 'y'): number[] {
  const wireIds = index.wiresByBusbar.get(busUuid)
  if (!wireIds || wireIds.size === 0) return []
  const busEntry = index.byUuid.get(busUuid)
  const busMat = busEntry ? getAnchorWorldMatrix(index, busUuid) : null
  if (!busEntry || !busMat) return []
  const coords: number[] = []
  for (const wId of wireIds) {
    const wRec = index.byUuid.get(wId)?.record
    const rawConn = isPlainObject(wRec?.userData?.connections) ? wRec!.userData.connections : null
    if (!rawConn) continue
    for (const side of ['start', 'end'] as const) {
      const link = rawConn[side]
      if (isBusbarConnection(link) && link.targetId === busUuid) {
        const pt = computeBusbarWorldPoint(busEntry.record, busMat, link.segmentIndex, link.ratio)
        if (pt) coords.push(axis === 'x' ? pt[0] : pt[1])
      }
    }
  }
  return coords.sort((a, b) => a - b)
}

function buildBusSpanCandidates(minSpan: number, maxSpan: number, existingTaps: readonly number[]): number[] {
  if (minSpan > maxSpan) return [(minSpan + maxSpan) / 2]
  const out: number[] = []
  const pushIfInRange = (v: number) => {
    const r = round3(v)
    if (r >= minSpan && r <= maxSpan && !out.some(x => Math.abs(x - r) < 4)) out.push(r)
  }
  if (existingTaps.length >= 1) {
    const last = existingTaps[existingTaps.length - 1]
    const step =
      existingTaps.length >= 2
        ? Math.max(96, existingTaps[existingTaps.length - 1] - existingTaps[existingTaps.length - 2])
        : 140
    pushIfInRange(last + step)
    pushIfInRange(maxSpan)
    pushIfInRange(maxSpan - 16)
    pushIfInRange(existingTaps[0] - step)
  }
  pushIfInRange((minSpan + maxSpan) / 2)
  for (let pos = maxSpan; pos >= minSpan; pos -= 20) pushIfInRange(pos)
  return out
}

export type PlacementComputation =
  | { readonly ok: true; readonly position: [number, number]; readonly box: WorldAabb }
  | { readonly ok: false; readonly conflict: IObject }

/** 计算新设备或移动设备在 near 图元指定 side + gap 处的精确位置并执行包围盒碰撞检测 */
export function computeRelativeDevicePlacement(
  index: DocIndex,
  pageId: string,
  nearUuid: string,
  side: EditOpSide,
  explicitGap: number | undefined,
  devSize: readonly [number, number],
  excludeUuids: ReadonlySet<string>,
  isTextTarget = false
): PlacementComputation {
  const nearEntry = index.byUuid.get(nearUuid)!
  const isBus = isEffectiveBusbar(nearEntry.record)
  const nearBox = computeIndexedWorldAabb(index, nearUuid, isBus)!
  const [devW, devH] = devSize
  const gap = explicitGap ?? (isTextTarget ? 8 : isBus ? 24 : 48)

  if (isBus && nearBox.width >= nearBox.height && (side === 'bottom' || side === 'top')) {
    const cy = side === 'bottom' ? nearBox.maxY + gap + devH / 2 : nearBox.minY - gap - devH / 2
    const taps = collectBusbarTapCoords(index, nearUuid, 'x')
    const xs = buildBusSpanCandidates(nearBox.minX, nearBox.maxX, taps)
    let firstConflict: IObject | null = null
    let fallbackValid: { position: [number, number]; box: WorldAabb } | null = null
    const corridorW = Math.max(devW, 56)
    for (const cx of xs) {
      const box = makeCenteredBox(cx, cy, devW, devH)
      const hit = findOverlappingObstacle(index, pageId, box, excludeUuids)
      if (hit) {
        firstConflict ??= hit
        continue
      }
      const pos: [number, number] = [round3(cx - devW / 2), round3(cy - devH / 2)]
      fallbackValid ??= { position: pos, box }
      const corridorCy = side === 'bottom' ? nearBox.maxY + gap + 110 : nearBox.minY - gap - 110
      const corridorBox = makeCenteredBox(cx, corridorCy, corridorW, 220)
      if (!findOverlappingObstacle(index, pageId, corridorBox, excludeUuids)) {
        return { ok: true, position: pos, box }
      }
    }
    if (fallbackValid) return { ok: true, ...fallbackValid }
    return { ok: false, conflict: firstConflict! }
  }

  if (isBus && nearBox.height > nearBox.width && (side === 'left' || side === 'right')) {
    const cx = side === 'right' ? nearBox.maxX + gap + devW / 2 : nearBox.minX - gap - devW / 2
    const taps = collectBusbarTapCoords(index, nearUuid, 'y')
    const ys = buildBusSpanCandidates(nearBox.minY + devH / 2, nearBox.maxY - devH / 2, taps)
    let firstConflict: IObject | null = null
    for (const cy of ys) {
      const box = makeCenteredBox(cx, cy, devW, devH)
      const hit = findOverlappingObstacle(index, pageId, box, excludeUuids)
      if (!hit) return { ok: true, position: [round3(cx - devW / 2), round3(cy - devH / 2)], box }
      firstConflict ??= hit
    }
    return { ok: false, conflict: firstConflict! }
  }

  let cx = nearBox.cx
  let cy = nearBox.cy
  if (side === 'bottom') cy = nearBox.maxY + gap + devH / 2
  else if (side === 'top') cy = nearBox.minY - gap - devH / 2
  else if (side === 'right') cx = nearBox.maxX + gap + devW / 2
  else cx = nearBox.minX - gap - devW / 2

  const candidateBox = makeCenteredBox(cx, cy, devW, devH)
  const conflict = findOverlappingObstacle(index, pageId, candidateBox, excludeUuids)
  if (conflict) return { ok: false, conflict }
  return { ok: true, position: [round3(cx - devW / 2), round3(cy - devH / 2)], box: candidateBox }
}

/** 为新设备构建自动避让端口与邻近图元的显式挂靠名称标签 */
export function buildAnchoredDeviceLabelRecord(
  index: DocIndex,
  pageId: string,
  deviceRecord: IObject,
  labelUuid: string,
  labelText: string,
  darkBg: boolean
): IObject {
  const ports = getSymbolPorts(deviceRecord)
  const hasBottomPort = ports.some(p => p.dir === 'down')
  const hasTopPort = ports.some(p => p.dir === 'up')
  const preferredSides: AnchorSide[] =
    !hasBottomPort && hasTopPort
      ? ['bottom', 'right', 'left', 'top']
      : hasBottomPort || hasTopPort
        ? ['right', 'left', 'bottom', 'top']
        : ['bottom', 'top', 'right', 'left']

  const hostBox = computeRecordWorldAabb(deviceRecord)!
  const fill = darkBg ? '#EFF7FF' : '#183452'
  const exclude = new Set<string>([String(deviceRecord.uuid)])

  let chosen: IObject | null = null
  for (const side of preferredSides) {
    const align = side === 'right' ? 'left' : side === 'left' ? 'right' : 'center'
    const draft: IObject = {
      tag: 'Text',
      uuid: labelUuid,
      name: labelText,
      text: labelText,
      position: [0, 0],
      offset: [0, 0],
      rotate: 0,
      index: 4,
      style: {
        fontSize: LABEL_FONT_SIZE,
        fontWeight: 600,
        fillStyle: fill,
        fontFamily: LABEL_FONT,
        textAlign: align,
        textBaseline: 'middle'
      },
      userData: {}
    }
    const { dx, dy } = computeAnchorOffsetForSide(deviceRecord, draft, side, 8, index)
    draft.position = [round3(hostBox.cx + dx), round3(hostBox.cy + dy)]
    draft.userData = { anchor: { id: String(deviceRecord.uuid), dx, dy } }
    chosen ??= draft
    const lblBox = computeRecordWorldAabb(draft)
    if (lblBox && !findOverlappingObstacle(index, pageId, lblBox, exclude)) {
      return draft
    }
  }
  return chosen!
}

/** 递归收集待删除节点（含 Group 子树内设备与母线）关联的全部导线 UUID */
export function collectSubtreeAttachedWires(index: DocIndex, node: IObject, out: Set<string>): void {
  const id = typeof node.uuid === 'string' ? node.uuid : ''
  if (id) {
    for (const w of index.wiresByDevice.get(id) ?? []) out.add(w)
    for (const w of index.wiresByBusbar.get(id) ?? []) out.add(w)
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectSubtreeAttachedWires(index, node.children[i], out)
    }
  }
}

/** 递归收集移动节点（含 Group 全部子孙及各自挂靠标签）在碰撞检测中应排除的 UUID */
export function collectMoveExcludeUuids(index: DocIndex, node: IObject, out: Set<string>): void {
  const id = typeof node.uuid === 'string' ? node.uuid : ''
  if (id) {
    out.add(id)
    for (const lblId of index.labelsByHost.get(id) ?? []) out.add(lblId)
  }
  if (Array.isArray(node.children)) {
    for (let i = 0; i < node.children.length; i++) {
      collectMoveExcludeUuids(index, node.children[i], out)
    }
  }
}

/** 将世界坐标位移向量 (dx, dy) 通过父容器逆矩阵线性部分换算为父组局部坐标增量 */
export function worldDeltaToParentLocalDelta(
  index: DocIndex,
  parentUuid: string | null,
  dx: number,
  dy: number
): [number, number] | null {
  if (parentUuid === null) return [dx, dy]
  const parentMat = getAnchorWorldMatrix(index, parentUuid)
  const inv = parentMat ? invertAffine(parentMat) : null
  if (!inv) return null
  return [inv[0] * dx + inv[2] * dy, inv[1] * dx + inv[3] * dy]
}
