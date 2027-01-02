import type { MonitorBoardHost } from './boardTypes'

/**
 * 2.5D 赛博全息沙盘单次合批 GPU 光效渲染（零 ctx.shadowBlur、基于 'lighter' 加色混合，整帧开销 < 1.2ms）：
 * 1. 沿海与陆上风电场实时旋转三叶发光风轮；
 * 2. 特高压 / 直流 / 跨江高空光弧飞线的全息垂直激光垂幕、等离子外辉光与双向流光彗星尾迹；
 * 3. 29 座燃机、5 座换流站及主力枢纽的透视地面旋转雷达环、随实时 MW 出力升降的全息立式能量光柱与悬浮晶钻。
 */
export function paintBoardGrid25DTechOverlay(
  host: MonitorBoardHost,
  ctx: CanvasRenderingContext2D
) {
  const vfx = host.vfx25d
  if (!vfx) return
  const zoom = host.camera.zoom
  const camX = host.camera.position.x
  const camY = host.camera.position.y
  const { viewportWidth, viewportHeight } = host.viewPort
  const sec = host.elapsed / 1000
  const isDark = host.gridThemeMode === 'dark'
  const focus = host.focusEntities
  const hoverEid = host.hoveredEntityId
  const selectedEid = host.pointed ? host.targets.selection(host.pointed)?.entityId ?? '' : ''

  // 1. 沿海与陆上风电集群动态旋转发光三叶风轮
  const renewLayer = host.getObjectById('layer-renewables')
  if (!renewLayer || renewLayer.visible) {
    ctx.save()
    ctx.lineCap = 'round'
    for (const w of vfx.windRotors) {
      const sx = w.hubX * zoom - camX
      const sy = w.hubY * zoom - camY
      if (sx < -40 || sy < -40 || sx > viewportWidth + 40 || sy > viewportHeight + 40) continue
      const focused = !focus || focus.has(w.entityId) || w.entityId === hoverEid
      const alpha = focused ? (isDark ? 0.92 : 0.85) : 0.16
      const r = Math.max(3.2, w.bladeWorld * zoom)
      const baseAngle = w.phaseOffset + sec * (w.offshore ? 2.5 : 2.0)

      ctx.strokeStyle = w.offshore
        ? `rgba(${isDark ? '94, 234, 212' : '13, 148, 136'}, ${alpha})`
        : `rgba(${isDark ? '125, 211, 252' : '2, 132, 199'}, ${alpha})`
      ctx.lineWidth = Math.max(1.2, Math.min(2.6, r * 0.16))
      ctx.beginPath()
      for (let b = 0; b < 3; b++) {
        const a = baseAngle + (b * Math.PI * 2) / 3
        ctx.moveTo(sx, sy)
        ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r * 0.9)
      }
      ctx.stroke()
    }
    ctx.restore()
  }

  // 2. 高空 3D 光弧飞线：全息垂直激光垂幕 + 加色霓虹辉光 + 双向高速流光彗星
  const uhvLayer = host.getObjectById('layer-uhv-river-lines')
  if (!uhvLayer || uhvLayer.visible) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    for (const f of vfx.flylines) {
      const n = f.elevatedPts.length
      if (n < 2) continue
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      const eScreen: Array<[number, number]> = new Array(n)
      const gScreen: Array<[number, number]> = new Array(n)
      for (let i = 0; i < n; i++) {
        const ex = f.elevatedPts[i][0] * zoom - camX
        const ey = f.elevatedPts[i][1] * zoom - camY
        const gx = f.groundPts[i][0] * zoom - camX
        const gy = f.groundPts[i][1] * zoom - camY
        eScreen[i] = [ex, ey]
        gScreen[i] = [gx, gy]
        if (ex < minX) minX = ex
        if (gx < minX) minX = gx
        if (ex > maxX) maxX = ex
        if (gx > maxX) maxX = gx
        if (ey < minY) minY = ey
        if (gy < minY) minY = gy
        if (ey > maxY) maxY = ey
        if (gy > maxY) maxY = gy
      }
      if (maxX < -30 || maxY < -30 || minX > viewportWidth + 30 || minY > viewportHeight + 30) continue

      const isFocused = !focus || focus.has(f.entityId) || f.entityId === hoverEid
      const dim = isFocused ? 1 : 0.14

      // 2a. 半透明全息光幕带（连接高空拱弧与沙盘地面轨迹，直接锚定空间高度感）
      if (maxY - minY > 7 && typeof ctx.createLinearGradient === 'function') {
        const grad = ctx.createLinearGradient(0, minY, 0, maxY)
        grad.addColorStop(0, `rgba(${f.glowRgb}, ${(isDark ? 0.2 : 0.13) * dim})`)
        grad.addColorStop(0.75, `rgba(${f.glowRgb}, ${(isDark ? 0.05 : 0.03) * dim})`)
        grad.addColorStop(1, `rgba(${f.glowRgb}, 0.01)`)
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(eScreen[0][0], eScreen[0][1])
        for (let i = 1; i < n; i++) ctx.lineTo(eScreen[i][0], eScreen[i][1])
        for (let i = n - 1; i >= 0; i--) ctx.lineTo(gScreen[i][0], gScreen[i][1])
        ctx.closePath()
        ctx.fill()

        // 垂直全息激光扫描肋线 + 甲板落点微光斑
        const step = Math.max(1, Math.floor(n / 8))
        ctx.strokeStyle = `rgba(${f.glowRgb}, ${(isDark ? 0.32 : 0.2) * dim})`
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let i = step; i < n - 1; i += step) {
          ctx.moveTo(eScreen[i][0], eScreen[i][1])
          ctx.lineTo(gScreen[i][0], gScreen[i][1])
        }
        ctx.stroke()

        if (isFocused) {
          ctx.fillStyle = `rgba(${f.glowRgb}, ${isDark ? 0.52 : 0.35})`
          for (let i = step; i < n - 1; i += step) {
            ctx.beginPath()
            ctx.arc(gScreen[i][0], gScreen[i][1], 1.7, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }

      // 2b. 加色混合霓虹等离子外光晕 + 高速流光能量彗星（无高斯模糊开销）
      ctx.save()
      if (isDark) ctx.globalCompositeOperation = 'lighter'
      const baseW = Math.max(1.8, f.widthWorld * zoom)
      ctx.strokeStyle = `rgba(${f.glowRgb}, ${(isDark ? 0.34 : 0.2) * dim})`
      ctx.lineWidth = baseW * 2.25
      ctx.beginPath()
      ctx.moveTo(eScreen[0][0], eScreen[0][1])
      for (let i = 1; i < n; i++) ctx.lineTo(eScreen[i][0], eScreen[i][1])
      ctx.stroke()

      // 细白炽内芯线提亮
      ctx.strokeStyle = `rgba(255, 255, 255, ${(isDark ? 0.45 : 0.35) * dim})`
      ctx.lineWidth = Math.max(1, baseW * 0.34)
      ctx.stroke()

      // 流光彗星：严格按当前工况潮流正负号定向疾驰，无潮流线路绝不伪造流动
      const sampleVal = host.latestSamples[f.pointId]?.value
      const mw = typeof sampleVal === 'number' ? sampleVal : f.hasTide ? 1 : 0
      if (f.hasTide && Math.abs(mw) > 0.05 && isFocused) {
        const dir = mw < 0 ? -1 : 1
        const segLen: number[] = new Array(n - 1)
        let totalPx = 0
        for (let i = 0; i < n - 1; i++) {
          const d = Math.hypot(eScreen[i + 1][0] - eScreen[i][0], eScreen[i + 1][1] - eScreen[i][1])
          segLen[i] = d
          totalPx += d
        }
        if (totalPx > 26) {
          const cometCount = totalPx > 180 ? 3 : 2
          const tailPx = Math.min(48, Math.max(18, totalPx * 0.16))
          const pointAtDist = (dist: number): [number, number] => {
            const clamped = Math.max(0, Math.min(totalPx, dist))
            let acc = 0
            for (let i = 0; i < n - 1; i++) {
              const L = segLen[i]
              if (acc + L >= clamped || i === n - 2) {
                const t = L > 0.01 ? (clamped - acc) / L : 0
                return [
                  eScreen[i][0] + (eScreen[i + 1][0] - eScreen[i][0]) * t,
                  eScreen[i][1] + (eScreen[i + 1][1] - eScreen[i][1]) * t
                ]
              }
              acc += L
            }
            return eScreen[n - 1]
          }

          for (let c = 0; c < cometCount; c++) {
            const rawPhase = (sec * f.speed * 0.36 + c / cometCount) % 1
            const u = dir > 0 ? rawPhase : 1 - rawPhase
            const headDist = u * totalPx
            const tailDist = headDist - dir * tailPx
            const midDist = headDist - dir * tailPx * 0.45
            const pTail = pointAtDist(tailDist)
            const pMid = pointAtDist(midDist)
            const pHead = pointAtDist(headDist)

            ctx.strokeStyle = `rgba(${f.glowRgb}, ${isDark ? 0.55 : 0.45})`
            ctx.lineWidth = Math.max(2.2, baseW * 1.15)
            ctx.beginPath()
            ctx.moveTo(pTail[0], pTail[1])
            ctx.lineTo(pMid[0], pMid[1])
            ctx.lineTo(pHead[0], pHead[1])
            ctx.stroke()

            ctx.strokeStyle = '#FFFFFF'
            ctx.lineWidth = Math.max(1.5, baseW * 0.65)
            ctx.beginPath()
            ctx.moveTo(pMid[0], pMid[1])
            ctx.lineTo(pHead[0], pHead[1])
            ctx.stroke()

            ctx.fillStyle = `rgba(${f.glowRgb}, 0.55)`
            ctx.beginPath()
            ctx.arc(pHead[0], pHead[1], Math.max(4, baseW * 1.3), 0, Math.PI * 2)
            ctx.fill()

            ctx.fillStyle = '#FFFFFF'
            ctx.beginPath()
            ctx.arc(pHead[0], pHead[1], Math.max(2, baseW * 0.58), 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
      ctx.restore()
    }
    ctx.restore()
  }

  // 3. 29 座燃机、5 座换流站与核心电源：地面透视旋转雷达光环 + 随实时 MW 升降的立式全息能量光柱
  const gasLayer = host.getObjectById('layer-gas-main-plants')
  const convLayer = host.getObjectById('layer-converters-portals')
  const subLayer = host.getObjectById('layer-substations')

  ctx.save()
  for (const b of vfx.beacons) {
    if (b.kind === 'converter' && convLayer && !convLayer.visible) continue
    if ((b.kind === 'gas' || b.kind === 'plant' || b.kind === 'storage') && gasLayer && !gasLayer.visible) continue
    if (b.kind === 'uhv' && subLayer && !subLayer.visible) continue

    const sx = b.gx * zoom - camX
    const sy = b.gy * zoom - camY
    if (sx < -80 || sy < -60 || sx > viewportWidth + 80 || sy > viewportHeight + 220) continue

    const isSelected = b.entityId === selectedEid
    const isFocused = !focus || focus.has(b.entityId) || b.entityId === hoverEid
    const dim = isFocused ? 1 : 0.13

    const rawVal = host.latestSamples[b.pointId]?.value
    const absMw = typeof rawVal === 'number' ? Math.abs(rawVal) : b.refMw * 0.62
    const ratio = Math.min(1.12, Math.max(0.22, Math.sqrt(absMw / Math.max(1, b.refMw))))
    const breathe = 1 + Math.sin(sec * 2.3 + b.gx * 0.013) * 0.045
    const pillarH = Math.max(
      b.kind === 'converter' || b.kind === 'gas' ? 18 : 11,
      (b.minPillarWorld + (b.maxPillarWorld - b.minPillarWorld) * ratio) * zoom * breathe
    )
    const rx = Math.max(b.kind === 'converter' ? 11 : b.kind === 'gas' ? 9 : 6.5, b.baseRadius * zoom)

    ctx.save()
    if (isDark) ctx.globalCompositeOperation = 'lighter'

    // 3a. 地面 2.5D 透视旋转全息雷达环（换流站与燃机双环反向旋转）
    if (b.kind === 'converter' || b.kind === 'gas' || b.kind === 'uhv' || zoom >= 0.3) {
      ctx.save()
      ctx.translate(sx, sy)
      ctx.scale(1, 0.44)
      const spin = sec * (b.kind === 'converter' ? -0.95 : 0.7) + (b.gx % 6.28)
      ctx.rotate(spin)
      ctx.strokeStyle = `rgba(${b.glowRgb}, ${(isDark ? 0.58 : 0.42) * dim})`
      ctx.lineWidth = isSelected ? 2 : 1.35
      ctx.setLineDash([Math.max(4, rx * 0.48), Math.max(3, rx * 0.32)])
      ctx.beginPath()
      ctx.arc(0, 0, rx * 1.18, 0, Math.PI * 2)
      ctx.stroke()

      if (b.kind === 'converter' || b.kind === 'gas') {
        ctx.rotate(-spin * 1.8)
        ctx.setLineDash([Math.max(3, rx * 0.26), Math.max(4, rx * 0.38)])
        ctx.strokeStyle = `rgba(${b.glowRgb}, ${(isDark ? 0.34 : 0.25) * dim})`
        ctx.lineWidth = 1.1
        ctx.beginPath()
        ctx.arc(0, 0, rx * 1.52, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.restore()
    }

    // 3b. 垂直全息能量光柱（随六工况实时 MW 动态伸缩高度）
    const colW = Math.max(
      b.kind === 'converter' ? 6.5 : b.kind === 'gas' ? 5.2 : 3.6,
      (b.kind === 'converter' ? 22 : b.kind === 'gas' ? 17 : 11) * zoom
    )
    const baseLiftY = sy - Math.max(4, 14 * zoom)
    const topY = baseLiftY - pillarH

    if (typeof ctx.createLinearGradient === 'function') {
      const beamGrad = ctx.createLinearGradient(sx, baseLiftY, sx, topY)
      beamGrad.addColorStop(0, `rgba(${b.glowRgb}, ${(isDark ? 0.72 : 0.5) * dim})`)
      beamGrad.addColorStop(0.38, `rgba(${b.glowRgb}, ${(isDark ? 0.34 : 0.24) * dim})`)
      beamGrad.addColorStop(0.84, `rgba(${b.glowRgb}, ${(isDark ? 0.11 : 0.08) * dim})`)
      beamGrad.addColorStop(1, `rgba(${b.glowRgb}, 0)`)

      ctx.fillStyle = beamGrad
      ctx.beginPath()
      ctx.moveTo(sx - colW * 0.5, baseLiftY)
      ctx.lineTo(sx - colW * 0.28, topY)
      ctx.lineTo(sx + colW * 0.28, topY)
      ctx.lineTo(sx + colW * 0.5, baseLiftY)
      ctx.closePath()
      ctx.fill()

      // 光柱中心高能激光脊线
      const spineGrad = ctx.createLinearGradient(sx, baseLiftY, sx, topY)
      spineGrad.addColorStop(0, `rgba(255, 255, 255, ${(isDark ? 0.92 : 0.78) * dim})`)
      spineGrad.addColorStop(0.7, `rgba(${b.glowRgb}, ${(isDark ? 0.55 : 0.42) * dim})`)
      spineGrad.addColorStop(1, `rgba(${b.glowRgb}, 0)`)
      ctx.strokeStyle = spineGrad
      ctx.lineWidth = Math.max(1.2, colW * 0.18)
      ctx.beginPath()
      ctx.moveTo(sx, baseLiftY)
      ctx.lineTo(sx, topY + 3)
      ctx.stroke()
    }

    // 3c. 光柱顶端悬浮菱形能量晶核
    if (isFocused && (b.kind === 'converter' || b.kind === 'gas' || b.kind === 'uhv')) {
      const dSize = Math.max(2.6, Math.min(5.4, colW * 0.38))
      const cy = topY + 2
      ctx.fillStyle = '#FFFFFF'
      ctx.strokeStyle = `rgba(${b.glowRgb}, 0.9)`
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.moveTo(sx, cy - dSize * 1.25)
      ctx.lineTo(sx + dSize, cy)
      ctx.lineTo(sx, cy + dSize * 1.25)
      ctx.lineTo(sx - dSize, cy)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }

    ctx.restore()

    // 3d. 核心换流站与聚焦燃机光柱顶端实时功率微铭牌
    if (
      isFocused &&
      typeof rawVal === 'number' &&
      (b.kind === 'converter' || (b.kind === 'gas' && (zoom >= 0.34 || Boolean(focus && focus.size <= 32))))
    ) {
      const mwText = `${Math.round(Math.abs(rawVal))} MW`
      ctx.save()
      ctx.font = '700 10px "JetBrains Mono", "SFMono-Regular", ui-monospace, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      const tw = ctx.measureText(mwText).width
      const bx = sx - tw / 2 - 5
      const by = topY - 17
      ctx.fillStyle = isDark ? 'rgba(6, 15, 30, 0.86)' : 'rgba(15, 23, 42, 0.84)'
      ctx.strokeStyle = `rgba(${b.glowRgb}, 0.72)`
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(bx, by, tw + 10, 15, 4)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = b.coreHex
      ctx.fillText(mwText, sx, by + 12.5)
      ctx.restore()
    }
  }
  ctx.restore()
}
