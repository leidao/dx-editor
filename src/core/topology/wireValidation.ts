import type { Drawing } from '#core/types'
import { buildDocIndex } from '#core/doc/indexBuilder'
import type { DocIndex } from '#core/doc/types'
import { applyAffineToPoint, getAnchorWorldMatrix } from '#core/geometry/transform2d'
import {
  resolveConnectionWorldPoint,
  type WireEndpointDiagnostic
} from '#core/topology/wireConnectCore'

export const DEFAULT_WIRE_ENDPOINT_TOLERANCE = 1e-6

/**
 * 加载时只读校验 DocIndex 中所有带连接的导线端点一致性与连接有效性。
 * 严格零副作用：绝不静默清空断链或改写原存档 points[]。
 */
export function validateIndexWireEndpoints(
  index: DocIndex,
  tolerance = DEFAULT_WIRE_ENDPOINT_TOLERANCE
): WireEndpointDiagnostic[] {
  const diagnostics: WireEndpointDiagnostic[] = []

  for (const entry of index.byUuid.values()) {
    const record = entry.record
    if (record.tag !== 'Line') continue
    const rawConn = record.userData?.connections
    if (!rawConn || typeof rawConn !== 'object' || Array.isArray(rawConn)) continue

    const wireId = String(record.uuid ?? '')
    const rawPoints = record.points
    if (!Array.isArray(rawPoints) || rawPoints.length < 2) {
      diagnostics.push({
        code: 'WIRE_TOO_FEW_POINTS',
        pageId: entry.pageId,
        wireId,
        message: `导线 "${wireId}" 顶点数量不足 2 个，必须保留首尾端点`
      })
      continue
    }

    const wireAnchor = getAnchorWorldMatrix(index, wireId)
    if (!wireAnchor) {
      diagnostics.push({
        code: 'WIRE_SINGULAR_MATRIX',
        pageId: entry.pageId,
        wireId,
        message: `导线 "${wireId}" 世界变换矩阵无法计算`
      })
      continue
    }

    const connObj = rawConn as Record<string, unknown>
    for (const side of ['start', 'end'] as const) {
      const link = connObj[side]
      if (link === undefined || link === null) continue
      const resolved = resolveConnectionWorldPoint(index, entry.pageId, wireId, link)
      if (!resolved.ok) {
        diagnostics.push({
          code: resolved.code,
          pageId: entry.pageId,
          wireId,
          side,
          targetId: resolved.targetId,
          message: resolved.message
        })
        continue
      }

      const rawPt = rawPoints[side === 'start' ? 0 : rawPoints.length - 1]
      const storedWorld = applyAffineToPoint(wireAnchor, Number(rawPt[0]), Number(rawPt[1]))
      const drift = Math.hypot(
        storedWorld[0] - resolved.world[0],
        storedWorld[1] - resolved.world[1]
      )
      if (!Number.isFinite(drift) || drift > tolerance) {
        const targetId = String((link as { targetId?: unknown }).targetId ?? '')
        diagnostics.push({
          code: 'WIRE_ENDPOINT_DRIFT',
          pageId: entry.pageId,
          wireId,
          side,
          targetId,
          storedWorld,
          expectedWorld: resolved.world,
          drift,
          message: `导线 "${wireId}" ${side} 端已存坐标与目标 "${targetId}" 端口世界坐标偏差 ${drift.toExponential(3)} 超过阈值 ${tolerance}`
        })
      }
    }
  }

  return diagnostics
}

/** 对整份 Drawing（含多页工程所有页面）执行只读导线连接与端点精度诊断 */
export function validateDrawingWireEndpoints(
  doc: Drawing,
  tolerance = DEFAULT_WIRE_ENDPOINT_TOLERANCE
): WireEndpointDiagnostic[] {
  return validateIndexWireEndpoints(buildDocIndex(doc), tolerance)
}
