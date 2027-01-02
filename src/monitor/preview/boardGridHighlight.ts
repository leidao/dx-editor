import { Box, Line, shouldSkipShadowForLod, type Vector2 } from '@dx/canvas'
import type { Binding } from '../model'
import { getLinePagePoints, type MonitorBoardHost, strokePagePolyline } from './boardTypes'
import { paintFlow } from './flow'
import { shown, visibleBounds } from './targets'

/** 无边框纸质光晕地图文字（替代突兀的方框胶囊按钮，保持干净可读且不抢夺图元焦点） */
function drawHaloLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  isLight: boolean,
  color?: string,
  bold = false
) {
  if (!text) return
  ctx.save()
  const fontSize = bold ? 12.5 : 11.5
  ctx.font = `${bold ? 650 : 550} ${fontSize}px "Inter", "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = isLight ? 'rgba(248, 250, 252, 0.96)' : 'rgba(17, 29, 46, 0.94)'
  ctx.lineWidth = 3.8
  ctx.strokeText(text, cx, cy)
  ctx.fillStyle = color ?? (isLight ? '#1E293B' : '#E2E8F0')
  ctx.fillText(text, cx, cy)
  ctx.restore()
}

/**
 * 克制低饱和的地图级悬停与选中反馈（不改图元固有电压语义色、不堆蓝色胶囊方框、不抢夺视觉重心）：
 * - 悬停：紧贴图元边缘的浅墨灰柔晕 + 1.2px 半透明石板灰细线圈；折线保持原电压色仅略微加粗 0.7px；
 * - 选中：厂站采用 1.8px 白边 + 1.6px 深石板灰精密细环（对端关联站不额外套圈）；线路采用 1.1px 白边间隔 + 原电压色 + 3px 小端点；
 * - 标签：采用无框纸质光晕文字自动避让出线方向，彻底消除刺眼浮框感。
 */
export function paintBoardGridHighlight(host: MonitorBoardHost, ctx: CanvasRenderingContext2D) {
  const zoom = host.camera.zoom
  const isLight = host.gridThemeMode === 'light'
  const skipShadow = shouldSkipShadowForLod(host.renderPassState.lod)

  // 1. 悬停微反馈（克制低饱和墨灰晕，零艳色干扰）
  const hovered = host.hoveredNode
  if (hovered && hovered !== host.pointed && shown(hovered)) {
    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (hovered instanceof Line) {
      const pts = getLinePagePoints(host, hovered)
      const basePx = Math.max(1.6, Number(hovered.style.lineWidth ?? 2.2) * zoom)
      const rawStroke = typeof hovered.style.strokeStyle === 'string' ? hovered.style.strokeStyle : '#64748B'
      const hoverColor =
        rawStroke === '#CBD5E1' || rawStroke === '#4A6991'
          ? isLight ? '#64748B' : '#94A3B8'
          : rawStroke
      if (!skipShadow) {
        ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.14)' : 'rgba(2, 8, 23, 0.45)'
        ctx.shadowBlur = 4
      }
      ctx.strokeStyle = hoverColor
      ctx.lineWidth = Math.min(6.4, Math.max(2.2, basePx + 0.75))
      strokePagePolyline(ctx, pts)
    } else {
      const hb = visibleBounds(hovered)
      if (hb) {
        const pMin = host.getPageByWorld(hb.minX, hb.minY)
        const pw = hb.width * zoom
        const ph = hb.height * zoom
        const cx = pMin.x + pw / 2
        const cy = pMin.y + ph / 2
        if (hovered instanceof Box) {
          ctx.strokeStyle = isLight ? 'rgba(71, 85, 105, 0.52)' : 'rgba(203, 213, 225, 0.55)'
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.roundRect(pMin.x - 1.8, pMin.y - 1.8, pw + 3.6, ph + 3.6, 7)
          ctx.stroke()
        } else if (hovered.uuid.startsWith('25d-node-')) {
          const baseY = pMin.y + ph * 0.8
          const rx = Math.max(5.5, pw * 0.56)
          const ry = Math.max(3.4, rx * 0.48)
          ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(186, 230, 253, 0.14)'
          ctx.beginPath()
          ctx.ellipse(cx, baseY, rx + 3, ry + 1.8, 0, 0, Math.PI * 2)
          ctx.fill()

          ctx.strokeStyle = isLight ? 'rgba(51, 65, 85, 0.55)' : 'rgba(186, 230, 253, 0.62)'
          ctx.lineWidth = 1.3
          ctx.beginPath()
          ctx.ellipse(cx, baseY, rx + 1, ry + 0.6, 0, 0, Math.PI * 2)
          ctx.stroke()
        } else {
          const actualR = Math.max(3, Math.max(pw, ph) / 2)
          ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.065)' : 'rgba(226, 232, 240, 0.12)'
          ctx.beginPath()
          ctx.arc(cx, cy, actualR + 4, 0, Math.PI * 2)
          ctx.fill()

          ctx.strokeStyle = isLight ? 'rgba(71, 85, 105, 0.48)' : 'rgba(203, 213, 225, 0.52)'
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.arc(cx, cy, actualR + 1.8, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
    }
    ctx.restore()
  }

  // 2. 选中态克制聚焦
  const selected = host.pointed
  const targetBounds = selected && visibleBounds(selected)
  if (!selected || !targetBounds) return

  const primaryEid = host.targets.selection(selected)?.entityId ?? ''
  const remaining = host.pulseUntil - performance.now()
  const pulseProgress = remaining > 0 ? Math.min(1, Math.max(0, 1 - remaining / host.pulseDuration)) : -1
  const pulseFade = pulseProgress >= 0 ? 1 - pulseProgress * pulseProgress : 0
  const slateRing = isLight ? '#334155' : '#CBD5E1'

  ctx.save()
  ctx.setLineDash([])
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  let selectedLinePts: Vector2[] | undefined
  let selectedLineLabelColor = isLight ? '#1E293B' : '#F1F5F9'

  if (selected instanceof Line) {
    const pts = getLinePagePoints(host, selected)
    selectedLinePts = pts
    const basePx = Math.max(1.8, Number(selected.style.lineWidth ?? 2.6) * zoom)
    const rawStroke = typeof selected.style.strokeStyle === 'string' ? selected.style.strokeStyle : '#475569'
    const baseColor =
      rawStroke === '#CBD5E1' || rawStroke === '#4A6991'
        ? isLight ? '#475569' : '#94A3B8'
        : rawStroke
    selectedLineLabelColor = isLight ? '#1E293B' : '#F1F5F9'
    const corePx = Math.min(7.2, Math.max(3.1, basePx + 0.85))

    if (pulseFade > 0) {
      ctx.save()
      ctx.globalAlpha = 0.22 * pulseFade
      ctx.strokeStyle = slateRing
      ctx.lineWidth = corePx + 4 + pulseProgress * 7
      strokePagePolyline(ctx, pts)
      ctx.restore()
    }

    // 柔和中性纸面投影 + 1.1px 细白纸切边（衬托原色线路而不发艳）
    ctx.save()
    ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(2, 8, 23, 0.5)'
    ctx.shadowBlur = 5
    ctx.strokeStyle = isLight ? '#FFFFFF' : '#0F172A'
    ctx.lineWidth = corePx + 2.2
    strokePagePolyline(ctx, pts)
    ctx.restore()

    ctx.strokeStyle = baseColor
    ctx.lineWidth = corePx
    strokePagePolyline(ctx, pts)

    const lineEff = primaryEid ? host.effectsByEntity.get(primaryEid)?.find(e => e.node === selected) : undefined
    const rawBindings = (selected.userData?.bindings ?? []) as Binding[]
    const flowRule = rawBindings.find(b => b.effect === 'flow')
    if (lineEff && flowRule && lineEff.animated) {
      ctx.save()
      host.camera.transformInvert(ctx)
      selected.transform(ctx)
      const dir = (lineEff as unknown as { direction?: number }).direction ?? 1
      if (dir !== 0) {
        paintFlow(ctx, selected, { ...flowRule, activeColor: '#FFFFFF' }, host.elapsed / 1000, dir)
      }
      ctx.restore()
    }

    if (pts.length >= 2) {
      for (const endPt of [pts[0], pts[pts.length - 1]]) {
        ctx.fillStyle = '#FFFFFF'
        ctx.strokeStyle = baseColor
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.arc(endPt.x, endPt.y, 3.1, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }

    // 若关联端点包含跨江/外送竖排胶囊 Box（如“至溪坞”），置顶重绘胶囊实体，防止选中线段压住文字
    if (host.focusEntities && host.focusEntities.size <= 24) {
      for (const eid of host.focusEntities) {
        if (eid === primaryEid) continue
        const portalBox = host.staticNodesByEntity.get(eid)?.find(s => s.node instanceof Box)?.node
        if (!portalBox || !shown(portalBox)) continue
        ctx.save()
        host.camera.transformInvert(ctx)
        portalBox.draw(ctx)
        ctx.restore()
      }
    }
  } else if (selected instanceof Box) {
    const pos = host.getPageByWorld(targetBounds.minX, targetBounds.minY)
    const pw = targetBounds.width * zoom
    const ph = targetBounds.height * zoom
    ctx.save()
    ctx.shadowColor = 'rgba(15, 23, 42, 0.14)'
    ctx.shadowBlur = 6
    ctx.strokeStyle = slateRing
    ctx.lineWidth = 1.75
    ctx.beginPath()
    ctx.roundRect(pos.x - 2.5, pos.y - 2.5, pw + 5, ph + 5, 8)
    ctx.stroke()
    ctx.restore()

    if (pulseFade > 0) {
      const exp = 4 + pulseProgress * 9
      ctx.globalAlpha = 0.36 * pulseFade
      ctx.strokeStyle = slateRing
      ctx.lineWidth = 1.4
      ctx.beginPath()
      ctx.roundRect(pos.x - exp, pos.y - exp, pw + exp * 2, ph + exp * 2, 10)
      ctx.stroke()
    }
  } else if (selected.uuid.startsWith('25d-node-')) {
    const pos = host.getPageByWorld(targetBounds.minX, targetBounds.minY)
    const pw = targetBounds.width * zoom
    const ph = targetBounds.height * zoom
    const cx = pos.x + pw / 2
    const baseY = pos.y + ph * 0.8
    const rx = Math.max(7, pw * 0.56)
    const ry = Math.max(4.2, rx * 0.48)

    ctx.save()
    ctx.strokeStyle = isLight ? '#FFFFFF' : '#0F172A'
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.ellipse(cx, baseY, rx + 1.6, ry + 1, 0, 0, Math.PI * 2)
    ctx.stroke()

    ctx.strokeStyle = slateRing
    ctx.lineWidth = 1.7
    ctx.beginPath()
    ctx.ellipse(cx, baseY, rx + 2.2, ry + 1.35, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    if (pulseFade > 0) {
      const expX = rx + 4 + pulseProgress * 12
      const expY = ry + 2.2 + pulseProgress * 6.5
      ctx.globalAlpha = 0.38 * pulseFade
      ctx.strokeStyle = slateRing
      ctx.lineWidth = 1.35
      ctx.beginPath()
      ctx.ellipse(cx, baseY, expX, expY, 0, 0, Math.PI * 2)
      ctx.stroke()
    }
  } else {
    const pos = host.getPageByWorld(targetBounds.minX, targetBounds.minY)
    const pw = targetBounds.width * zoom
    const ph = targetBounds.height * zoom
    const cx = pos.x + pw / 2
    const cy = pos.y + ph / 2
    const actualR = Math.max(4, Math.max(pw, ph) / 2)

    ctx.save()
    ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(2, 8, 23, 0.5)'
    ctx.shadowBlur = 6
    ctx.strokeStyle = isLight ? '#FFFFFF' : '#0F172A'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    ctx.arc(cx, cy, actualR + 1.8, 0, Math.PI * 2)
    ctx.stroke()

    ctx.shadowBlur = 0
    ctx.strokeStyle = slateRing
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.arc(cx, cy, actualR + 2.4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    if (pulseFade > 0) {
      const expR = actualR + 4 + pulseProgress * 11
      ctx.globalAlpha = 0.38 * pulseFade
      ctx.strokeStyle = slateRing
      ctx.lineWidth = 1.35
      ctx.beginPath()
      ctx.arc(cx, cy, expR, 0, Math.PI * 2)
      ctx.stroke()
    }
  }

  // 3. 聚焦集合站名与选中线路名采用无框纸质光晕排版（干净避让不遮线，无刺眼胶囊方框）
  if (host.labelsEnabled && host.focusEntities && host.focusEntities.size <= 24) {
    for (const item of host.labelEntries) {
      if (!host.focusEntities.has(item.entityId)) continue
      const statics = host.staticNodesByEntity.get(item.entityId)
      const stationNode =
        statics?.find(s => s.node.tag === 'Img')?.node ??
        host.effectsByEntity.get(item.entityId)?.find(e => e.node.tag === 'Img')?.node
      const sb = stationNode && visibleBounds(stationNode)
      const centerWorldX = sb ? sb.x : item.x
      const centerWorldY = sb ? sb.y : item.y
      const sc = host.getPageByWorld(centerWorldX, centerWorldY)
      const iconR = sb ? Math.max(4, (Math.max(sb.width, sb.height) * zoom) / 2) : 4.5

      const isPrimary = item.entityId === primaryEid
      let placeAbove = false
      if (selectedLinePts && selectedLinePts.length >= 2) {
        const p0 = selectedLinePts[0]
        const p1 = selectedLinePts[1]
        const pLast = selectedLinePts[selectedLinePts.length - 1]
        const pPrev = selectedLinePts[selectedLinePts.length - 2]
        if (Math.hypot(sc.x - p0.x, sc.y - p0.y) < 18 && p1.y > p0.y + 6) {
          placeAbove = true
        } else if (Math.hypot(sc.x - pLast.x, sc.y - pLast.y) < 18 && pPrev.y > pLast.y + 6) {
          placeAbove = true
        }
      } else if (isPrimary && host.focusEntities) {
        let belowCount = 0
        let aboveCount = 0
        for (const peer of host.labelEntries) {
          if (peer.entityId === item.entityId || !host.focusEntities.has(peer.entityId)) continue
          if (peer.y > centerWorldY + 24) belowCount++
          else if (peer.y < centerWorldY - 24) aboveCount++
        }
        if (belowCount > aboveCount) placeAbove = true
      }

      const gap = isPrimary ? 13 : 11
      const halfH = sb ? Math.max(4, (sb.height * zoom) / 2) : iconR
      const labelY = placeAbove ? sc.y - halfH - gap : sc.y + halfH + gap
      drawHaloLabel(
        ctx,
        item.text,
        sc.x,
        labelY,
        isLight,
        isPrimary ? (isLight ? '#0F172A' : '#FFFFFF') : isLight ? '#334155' : '#CBD5E1',
        isPrimary
      )
    }

    if (selected instanceof Line && selectedLinePts && selectedLinePts.length >= 2 && selected.name) {
      const midIdx = Math.floor((selectedLinePts.length - 1) / 2)
      const a = selectedLinePts[midIdx]
      const b = selectedLinePts[Math.min(selectedLinePts.length - 1, midIdx + 1)]
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      const dx = b.x - a.x
      const dy = b.y - a.y
      const segLen = Math.hypot(dx, dy) || 1
      const isVertical = Math.abs(dy) > Math.abs(dx) * 1.15
      const labelX = isVertical ? mx + (mx > host.viewPort.viewportWidth * 0.58 ? -64 : 64) : mx
      const labelY = isVertical ? my : my - 15
      if (segLen > 36) {
        drawHaloLabel(ctx, selected.name, labelX, labelY, isLight, selectedLineLabelColor, true)
      }
    }
  }

  ctx.restore()
}
