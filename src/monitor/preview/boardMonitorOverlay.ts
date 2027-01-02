import { type Bounds, Line, LOD_THRESHOLDS, type Object2D } from '@dx/canvas'
import { paintBoardGrid25DTechOverlay } from './boardGrid25DOverlay'
import { paintBoardGridHighlight } from './boardGridHighlight'
import { readBoardValidDirectPageLink } from './boardInteraction'
import { getLinePagePoints, type MonitorBoardHost, strokePagePolyline } from './boardTypes'
import { drawBadge } from './readout'
import { shown, visibleBounds } from './targets'

function isIso25DNode(node: Object2D): boolean {
  if (node.uuid.startsWith('25d-')) return true
  for (let cur: Object2D | undefined = node.parent; cur; cur = cur.parent) {
    if (cur.uuid === 'heat-view-25d') return true
  }
  return false
}

/**
 * 屏幕空间开关分合状态微标 HUD（仅拓扑仿真开启且存在电源时绘制）：
 * - zoom < 0.35（极小缩放全景态，如移动端 19% 全站适配）：改绘精致小圆点状态指示（合闸青绿实心圆、分闸中性灰空心环，不挤占密集馈线排）；
 * - zoom >= 0.35：展示完整「合」（宋韵青绿实心） / 「分」（中性灰空心，严禁用告警红）胶囊徽标。
 */
export function paintBoardTopologySwitchHud(
  host: MonitorBoardHost,
  ctx: CanvasRenderingContext2D
) {
  if (!host.topologyGraph || !host.topologyResult || !host.topologyResult.hasSources) return
  const zoom = host.camera.zoom
  const compactDot = zoom < 0.35
  const minPx = compactDot ? 2.5 : 7
  const { viewportWidth, viewportHeight } = host.viewPort
  const isDark = host.darkSurface

  ctx.save()
  ctx.setLineDash([])
  if (!compactDot) {
    ctx.font = '700 10px "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
  }

  for (const [uuid, isClosed] of host.topologyResult.switchStates) {
    const swNode = host.topologySwitchNodes.get(uuid)
    if (!swNode || !shown(swNode)) continue
    const b = visibleBounds(swNode)
    if (!b) continue
    const pMin = host.getPageByWorld(b.minX, b.minY)
    const pw = b.width * zoom
    const ph = b.height * zoom
    if (pw < minPx && ph < minPx) continue
    if (
      pMin.x + pw < -20 ||
      pMin.y + ph < -20 ||
      pMin.x > viewportWidth + 20 ||
      pMin.y > viewportHeight + 20
    ) {
      continue
    }

    const hasLink = Boolean(readBoardValidDirectPageLink(host, swNode))
    const isHovered = swNode === host.hoveredNode

    if (compactDot) {
      const r = isHovered ? 3.8 : 2.9
      const cx = pMin.x + pw - (hasLink ? r * 2.4 : r * 0.4)
      const cy = pMin.y + r * 0.4
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, Math.PI * 2)
      if (isClosed) {
        ctx.fillStyle = isDark ? '#55B4A6' : '#2A6B62'
        ctx.strokeStyle = isDark ? '#0E1716' : '#FBF9F4'
        ctx.lineWidth = 1.05
        ctx.fill()
        ctx.stroke()
      } else {
        ctx.fillStyle = isDark ? 'rgba(21, 36, 35, 0.94)' : 'rgba(251, 249, 244, 0.96)'
        ctx.strokeStyle = isDark ? '#9EB0AD' : '#6E6A63'
        ctx.lineWidth = 1.35
        ctx.fill()
        ctx.stroke()
      }
      continue
    }

    const size = isHovered ? 16 : 15
    const shiftLeft = hasLink ? size + 2 : 0
    const bx = Math.round(pMin.x + pw - size * 0.52 - shiftLeft)
    const by = Math.round(pMin.y - size * 0.38)

    if (isClosed) {
      // 实心宋韵青绿「合」微标（双主题文本对比度均 >= 6.1:1）
      ctx.fillStyle = isDark ? '#55B4A6' : '#2A6B62'
      ctx.strokeStyle = isDark ? '#0E1716' : '#FBF9F4'
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.roundRect(bx, by, size, size, 4)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = isDark ? '#0C1917' : '#FBF9F4'
      ctx.fillText('合', bx + size / 2, by + size / 2 + 0.5)
    } else {
      // 中性灰空心「分」微标（严禁用告警红）
      ctx.fillStyle = isDark ? 'rgba(21, 36, 35, 0.94)' : 'rgba(251, 249, 244, 0.96)'
      ctx.strokeStyle = isDark ? '#8E9E9B' : '#6E6A63'
      ctx.lineWidth = 1.3
      ctx.beginPath()
      ctx.roundRect(bx, by, size, size, 4)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = isDark ? '#D5DFDD' : '#43403B'
      ctx.fillText('分', bx + size / 2, by + size / 2 + 0.5)
    }
  }

  ctx.restore()
}

/**
 * 通用监控预览克制悬停与选中渲染（延续节点地图的低干扰美学，自动适配深色大屏与浅色变电单线图）：
 * - 管线/导线（Line）：沿真实折线路径微提线宽与对比衬边，绝不套突兀的矩形大虚线框；
 * - 2.5D 轴测立体设备：在设备底座贴地绘制 30° 等轴测菱形取景脚印与四角折角，不套平面正交方框；
 * - 2D 设备与卡片：外缘绘制精密四角 L 型取景折角 + 极细参考边，绝不涂抹图元内部色彩像素。
 */
export function paintBoardMonitorHighlight(
  host: MonitorBoardHost,
  ctx: CanvasRenderingContext2D
) {
  const zoom = host.camera.zoom
  const isDark = host.darkSurface

  const drawCornerBrackets = (x: number, y: number, w: number, h: number, arm: number) => {
    ctx.beginPath()
    ctx.moveTo(x, y + arm); ctx.lineTo(x, y); ctx.lineTo(x + arm, y)
    ctx.moveTo(x + w - arm, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + arm)
    ctx.moveTo(x + w, y + h - arm); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - arm, y + h)
    ctx.moveTo(x + arm, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - arm)
    ctx.stroke()
  }

  const drawIsoFootprint = (
    cx: number,
    baseY: number,
    rx: number,
    ry: number,
    mode: 'hover' | 'select',
    pulseProgress: number
  ) => {
    const top = { x: cx, y: baseY - ry }
    const right = { x: cx + rx, y: baseY }
    const bottom = { x: cx, y: baseY + ry }
    const left = { x: cx - rx, y: baseY }

    ctx.save()
    if (mode === 'hover') {
      ctx.fillStyle = isDark ? 'rgba(125, 211, 252, 0.09)' : 'rgba(51, 65, 85, 0.07)'
      ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.52)' : 'rgba(71, 85, 105, 0.48)'
      ctx.lineWidth = 1.25
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(top.x, top.y)
      ctx.lineTo(right.x, right.y)
      ctx.lineTo(bottom.x, bottom.y)
      ctx.lineTo(left.x, left.y)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.restore()
      return
    }

    ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.28)' : 'rgba(51, 65, 85, 0.26)'
    ctx.lineWidth = 1
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.moveTo(top.x, top.y)
    ctx.lineTo(right.x, right.y)
    ctx.lineTo(bottom.x, bottom.y)
    ctx.lineTo(left.x, left.y)
    ctx.closePath()
    ctx.stroke()

    ctx.setLineDash([])
    const t = 0.24
    const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, k: number) => ({
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k
    })
    const corners: Array<[{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }]> = [
      [lerp(top, left, t), top, lerp(top, right, t)],
      [lerp(right, top, t), right, lerp(right, bottom, t)],
      [lerp(bottom, right, t), bottom, lerp(bottom, left, t)],
      [lerp(left, bottom, t), left, lerp(left, top, t)]
    ]

    for (const pass of ['back', 'front'] as const) {
      ctx.strokeStyle =
        pass === 'back'
          ? isDark ? 'rgba(4, 10, 20, 0.85)' : 'rgba(255, 255, 255, 0.92)'
          : isDark ? '#BAE6FD' : '#334155'
      ctx.lineWidth = pass === 'back' ? 3 : 1.75
      ctx.beginPath()
      for (const [p1, apex, p2] of corners) {
        ctx.moveTo(p1.x, p1.y)
        ctx.lineTo(apex.x, apex.y)
        ctx.lineTo(p2.x, p2.y)
      }
      ctx.stroke()
    }

    if (pulseProgress >= 0) {
      const fade = 1 - pulseProgress * pulseProgress
      const scale = 1 + 0.22 * pulseProgress
      ctx.globalAlpha = 0.36 * fade
      ctx.strokeStyle = isDark ? '#7DD3FC' : '#475569'
      ctx.lineWidth = 1.35
      ctx.beginPath()
      ctx.moveTo(cx, baseY - ry * scale)
      ctx.lineTo(cx + rx * scale, baseY)
      ctx.lineTo(cx, baseY + ry * scale)
      ctx.lineTo(cx - rx * scale, baseY)
      ctx.closePath()
      ctx.stroke()
    }
    ctx.restore()
  }

  const drawDrilldownCornerBadge = (rightX: number, topY: number, emphasized: boolean) => {
    const size = emphasized ? 16 : 14
    const bx = rightX - size * 0.55
    const by = topY - size * 0.45
    ctx.save()
    ctx.setLineDash([])
    ctx.fillStyle = isDark
      ? emphasized ? '#245850' : 'rgba(25, 58, 53, 0.88)'
      : emphasized ? '#2C5E58' : 'rgba(44, 94, 88, 0.86)'
    ctx.strokeStyle = isDark ? 'rgba(142, 212, 196, 0.85)' : 'rgba(251, 249, 244, 0.92)'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.roundRect(bx, by, size, size, 4)
    ctx.fill()
    ctx.stroke()

    const cx = bx + size / 2
    const cy = by + size / 2
    const d = size * 0.22
    ctx.strokeStyle = '#FBF9F4'
    ctx.lineWidth = 1.35
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(cx - d, cy + d)
    ctx.lineTo(cx + d, cy - d)
    ctx.moveTo(cx - d * 0.25, cy - d)
    ctx.lineTo(cx + d, cy - d)
    ctx.lineTo(cx + d, cy + d * 0.25)
    ctx.stroke()
    ctx.restore()
  }

  // 0. 移动端/触控屏可下钻图元角落轻量 ↗ 提示标
  const showTouchDrillHint =
    host.targets.pageLinkNodes.length > 0 &&
    (host.viewPort.viewportWidth < 768 ||
      (typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches)))
  if (showTouchDrillHint) {
    for (const linkNode of host.targets.pageLinkNodes) {
      if (!shown(linkNode) || linkNode === host.hoveredNode) continue
      const lb = visibleBounds(linkNode)
      if (!lb) continue
      const pMin = host.getPageByWorld(lb.minX, lb.minY)
      const pw = lb.width * zoom
      const ph = lb.height * zoom
      if (pw < 10 && ph < 10) continue
      drawDrilldownCornerBadge(pMin.x + pw, pMin.y, false)
    }
  }

  // 1. 悬停态微反馈（带有效 pageLink 时呈现宋韵青绿微描边高亮）
  const hovered = host.hoveredNode
  const hoverHasPageLink = Boolean(hovered && host.targets.selection(hovered)?.pageLink)
  if (hovered && (hovered !== host.pointed || hoverHasPageLink) && shown(hovered)) {
    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (hovered instanceof Line) {
      const pts = getLinePagePoints(host, hovered)
      const basePx = Math.max(1.8, Number(hovered.style.lineWidth ?? 2.4) * zoom)
      const rawStroke = typeof hovered.style.strokeStyle === 'string' ? hovered.style.strokeStyle : '#64748B'
      ctx.strokeStyle = hoverHasPageLink
        ? isDark ? 'rgba(126, 200, 183, 0.46)' : 'rgba(44, 94, 88, 0.28)'
        : isDark ? 'rgba(186, 230, 253, 0.38)' : 'rgba(15, 23, 42, 0.18)'
      ctx.lineWidth = Math.min(14, basePx + 3.2)
      strokePagePolyline(ctx, pts)

      ctx.strokeStyle = rawStroke
      ctx.lineWidth = Math.min(11, basePx + 0.8)
      strokePagePolyline(ctx, pts)
    } else {
      const hb = visibleBounds(hovered)
      if (hb) {
        const pMin = host.getPageByWorld(hb.minX, hb.minY)
        const pw = hb.width * zoom
        const ph = hb.height * zoom
        if (isIso25DNode(hovered)) {
          const rx = Math.max(18, pw * 0.56)
          const ry = Math.max(10, rx * 0.52)
          drawIsoFootprint(pMin.x + pw / 2, pMin.y + ph - Math.min(14, ph * 0.14), rx, ry, 'hover', -1)
        } else if (hoverHasPageLink) {
          const pad = 4
          ctx.fillStyle = isDark ? 'rgba(126, 200, 183, 0.11)' : 'rgba(44, 94, 88, 0.07)'
          ctx.strokeStyle = isDark ? 'rgba(126, 200, 183, 0.88)' : 'rgba(44, 94, 88, 0.82)'
          ctx.lineWidth = 1.65
          ctx.beginPath()
          ctx.roundRect(pMin.x - pad, pMin.y - pad, pw + pad * 2, ph + pad * 2, 6)
          ctx.fill()
          ctx.stroke()
          drawDrilldownCornerBadge(pMin.x + pw + pad * 0.5, pMin.y - pad * 0.5, true)
        } else {
          const pad = 3.5
          ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.50)' : 'rgba(71, 85, 105, 0.46)'
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.roundRect(pMin.x - pad, pMin.y - pad, pw + pad * 2, ph + pad * 2, 5)
          ctx.stroke()
        }
      }
    }
    ctx.restore()
  }

  // 2. 选中态克制取景反馈
  const selected = host.pointed
  const target = selected && visibleBounds(selected)
  if (!selected || !target) return

  const remaining = host.pulseUntil - performance.now()
  const pulseProgress = remaining > 0 ? Math.min(1, Math.max(0, 1 - remaining / host.pulseDuration)) : -1
  const pulseFade = pulseProgress >= 0 ? 1 - pulseProgress * pulseProgress : 0
  const primaryAccent = isDark ? '#BAE6FD' : '#334155'
  const backingColor = isDark ? 'rgba(4, 10, 20, 0.88)' : 'rgba(255, 255, 255, 0.94)'

  ctx.save()
  ctx.setLineDash([])
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  if (selected instanceof Line) {
    const pts = getLinePagePoints(host, selected)
    const basePx = Math.max(2, Number(selected.style.lineWidth ?? 2.6) * zoom)
    const rawStroke = typeof selected.style.strokeStyle === 'string' ? selected.style.strokeStyle : primaryAccent
    const corePx = Math.min(12, Math.max(3, basePx + 0.85))

    if (pulseFade > 0) {
      ctx.save()
      ctx.globalAlpha = 0.26 * pulseFade
      ctx.strokeStyle = primaryAccent
      ctx.lineWidth = corePx + 4 + pulseProgress * 8
      strokePagePolyline(ctx, pts)
      ctx.restore()
    }

    ctx.strokeStyle = backingColor
    ctx.lineWidth = corePx + 2.6
    strokePagePolyline(ctx, pts)

    ctx.strokeStyle = rawStroke
    ctx.lineWidth = corePx
    strokePagePolyline(ctx, pts)

    if (pts.length >= 2) {
      for (const endPt of [pts[0], pts[pts.length - 1]]) {
        ctx.fillStyle = isDark ? '#0B1526' : '#FFFFFF'
        ctx.strokeStyle = primaryAccent
        ctx.lineWidth = 1.65
        ctx.beginPath()
        ctx.arc(endPt.x, endPt.y, 3.2, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }
    ctx.restore()
    return
  }

  const pos = host.getPageByWorld(target.minX, target.minY)
  const pw = target.width * zoom
  const ph = target.height * zoom

  if (isIso25DNode(selected)) {
    const rx = Math.max(20, pw * 0.58)
    const ry = Math.max(11, rx * 0.52)
    drawIsoFootprint(pos.x + pw / 2, pos.y + ph - Math.min(14, ph * 0.14), rx, ry, 'select', pulseProgress)
    ctx.restore()
    return
  }

  const pad = 4.5
  const bx = pos.x - pad
  const by = pos.y - pad
  const bw = pw + pad * 2
  const bh = ph + pad * 2
  const arm = Math.min(10, Math.max(4.5, Math.min(bw, bh) * 0.26))

  ctx.strokeStyle = isDark ? 'rgba(148, 197, 245, 0.22)' : 'rgba(51, 65, 85, 0.20)'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  ctx.strokeRect(bx, by, bw, bh)

  ctx.setLineDash([])
  ctx.strokeStyle = backingColor
  ctx.lineWidth = 3
  drawCornerBrackets(bx, by, bw, bh, arm)

  ctx.strokeStyle = primaryAccent
  ctx.lineWidth = 1.7
  drawCornerBrackets(bx, by, bw, bh, arm)

  if (pulseFade > 0) {
    const exp = 4 + pulseProgress * 10
    ctx.globalAlpha = 0.36 * pulseFade
    ctx.strokeStyle = primaryAccent
    ctx.lineWidth = 1.35
    drawCornerBrackets(bx - exp, by - exp, bw + exp * 2, bh + exp * 2, arm + 2)
  }
  ctx.restore()
}

export function paintBoardOverlayPass(
  host: MonitorBoardHost,
  ctx: CanvasRenderingContext2D
) {
  ctx.save()
  ctx.scale(host.dpr, host.dpr)
  for (const eff of host.effects) {
    eff.paintOverlayInWorld(ctx, host.sceneRef)
  }
  ctx.textBaseline = 'middle'
  ctx.font = '600 12px Arial, sans-serif'
  const viewport = host.viewPort
  const zoom = host.camera.zoom
  const lod = host.renderPassState.lod
  const inView = (bounds: Bounds) => {
    const p = host.getPageByWorld(bounds.x, bounds.y)
    return p.x >= 0 && p.y >= 0 && p.x <= viewport.viewportWidth && p.y <= viewport.viewportHeight
  }
  for (const { node, badge, badgeColor, flowFaultId } of host.effects) {
    if (!badge || !shown(node) || !Number.isFinite(node.bounds.x) || !Number.isFinite(node.bounds.maxY)) {
      continue
    }
    const sw = node.bounds.width * zoom
    const sh = node.bounds.height * zoom
    if (lod === 2 && Math.max(sw, sh) < LOD_THRESHOLDS.lod2MinImagePx) continue
    if (flowFaultId && host.targets.hasReadout(flowFaultId, node.userData.entityId, inView)) continue
    const pos = host.getPageByWorld(node.bounds.x, node.bounds.maxY)
    drawBadge(ctx, badge, { x: pos.x, bottom: pos.y, width: sw, height: sh }, viewport, badgeColor)
  }
  if (host.gridMode) {
    if (host.vfx25d) paintBoardGrid25DTechOverlay(host, ctx)
    paintBoardGridHighlight(host, ctx)
    ctx.restore()
    return
  }
  if (host.topologySimActive) {
    paintBoardTopologySwitchHud(host, ctx)
  }
  paintBoardMonitorHighlight(host, ctx)
  ctx.restore()
}
