import { Box, Group, Line, type Object2D, Rect, Text } from '@dx/canvas'
import type { Grid25DVfxMeta, GridLabelLodEntry } from '#core/plugins/gridNodeMapPlugin'
import type { MonitorBoardHost } from './boardTypes'

/** 为省级主干电网节点地图挂载智能标签抽稀（LOD）、一度拓扑透视降暗、220kV 分级潮流与 2.5D 全息光效层 */
export function configureBoardGridMap(
  host: MonitorBoardHost,
  config: {
    labelEntries: GridLabelLodEntry[]
    sub220EdgeIds: ReadonlySet<string>
    vfx25d?: Grid25DVfxMeta
  }
) {
  host.gridMode = true
  host.svgRasterService.setActive(false)
  host.labelEntries = config.labelEntries
  host.sub220EdgeIds = config.sub220EdgeIds
  host.vfx25d = config.vfx25d
  host.restoreTopologyVisuals()
  host.topologyConductiveNodes.clear()
  host.topologySwitchNodes.clear()
  host.topologySwitchPaintList = []
  host.presentationByUuid.clear()
  host.labelNodeByUuid.clear()
  host.effectsByEntity.clear()
  host.staticNodesByEntity.clear()

  const presentationNodes = new Set<Object2D>()
  for (const eff of host.effects) {
    presentationNodes.add(eff.node)
    if (eff.node.uuid) {
      host.presentationByUuid.set(eff.node.uuid, eff)
    }
    const eid = eff.node.userData?.entityId
    if (typeof eid === 'string' && eid) {
      const list = host.effectsByEntity.get(eid) ?? []
      list.push(eff)
      host.effectsByEntity.set(eid, list)
    }
  }

  const label220Group = host.getObjectById('layer-220kv-labels')
  if (label220Group) label220Group.visible = true

  host.traverse(node => {
    if (node === (host.sceneRef as unknown as Object2D) || (node instanceof Group && node.tag === 'Group')) {
      return
    }
    if (node.uuid.startsWith('label-')) {
      host.labelNodeByUuid.set(node.uuid, node)
      return
    }
    if (node.uuid.startsWith('corridor-title-')) {
      const edgeId = node.uuid.slice('corridor-title-'.length)
      const list = host.staticNodesByEntity.get(edgeId) ?? []
      list.push({ node, baseAlpha: 1 })
      host.staticNodesByEntity.set(edgeId, list)
      return
    }
    if (node.uuid.startsWith('shadow-')) {
      const raw = node.uuid.slice('shadow-'.length)
      const edgeId = raw.endsWith('-river') ? raw.slice(0, -'-river'.length) : raw
      const list = host.staticNodesByEntity.get(edgeId) ?? []
      const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.14
      list.push({ node, baseAlpha })
      host.staticNodesByEntity.set(edgeId, list)
      return
    }
    if (node.uuid.startsWith('river-span-')) {
      const edgeId = node.uuid.slice('river-span-'.length)
      const list = host.staticNodesByEntity.get(edgeId) ?? []
      const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.92
      list.push({ node, baseAlpha })
      host.staticNodesByEntity.set(edgeId, list)
      return
    }
    if (node.uuid.startsWith('pylon-')) {
      const rest = node.uuid.slice('pylon-'.length)
      const cut = rest.lastIndexOf('-')
      const edgeId = cut > 0 ? rest.slice(0, cut) : rest
      const list = host.staticNodesByEntity.get(edgeId) ?? []
      const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.58
      list.push({ node, baseAlpha })
      host.staticNodesByEntity.set(edgeId, list)
      return
    }
    if (node.uuid.startsWith('portal-mast-')) {
      const nodeId = node.uuid.slice('portal-mast-'.length)
      const list = host.staticNodesByEntity.get(nodeId) ?? []
      const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 0.7
      list.push({ node, baseAlpha })
      host.staticNodesByEntity.set(nodeId, list)
      return
    }
    const eid = node.userData?.entityId
    if (typeof eid === 'string' && eid && !presentationNodes.has(node)) {
      const list = host.staticNodesByEntity.get(eid) ?? []
      const baseAlpha = typeof node.style.globalAlpha === 'number' ? node.style.globalAlpha : 1
      list.push({ node, baseAlpha })
      host.staticNodesByEntity.set(eid, list)
    }
  })

  host.refreshContentBounds()
  host.syncGridCameraLimits()
  if (host.fitToWindow) {
    host.controls.zoomGraph(host.area ?? host.activeFitGraph, host.fitBoxPadding, 2.5)
  }
  if (host.boundsLimitEnabled) host.controls.applyClamp()

  syncBoardFlowSuppression(host)
  updateBoardLabelLod(host)
  host.syncAnimationLoop()
  host.render()
}

export function applyBoardFocusAlpha(host: MonitorBoardHost) {
  if (!host.gridMode) return
  const active = host.focusEntities
  const hoverEid = host.hoveredEntityId
  // 背景降暗保持温和退后（0.28），既凸显一度拓扑又不让周围网架变成突兀白板
  const dimFactor = 0.28

  for (const [eid, list] of host.effectsByEntity) {
    const isFocused = !active || active.has(eid)
    const isHovered = Boolean(hoverEid && eid === hoverEid)
    const alpha = isFocused ? 1 : isHovered ? 0.72 : dimFactor
    const highlight220 = Boolean(
      ((active && active.size <= 45 && isFocused) || isHovered) && host.sub220EdgeIds.has(eid)
    )
    const base220 = host.gridThemeMode === 'light' ? '#CBD5E1' : host.vfx25d ? '#254C78' : '#4A6991'
    const active220 = host.gridThemeMode === 'light' ? '#64748B' : host.vfx25d ? '#38BDF8' : '#7C9CBF'
    for (const eff of list) {
      eff.setDimAlpha(alpha)
      if (host.sub220EdgeIds.has(eid)) {
        eff.setBaseStroke(highlight220 ? active220 : base220)
      }
    }
  }
  for (const [eid, list] of host.staticNodesByEntity) {
    const focused = !active || active.has(eid)
    const isHovered = Boolean(hoverEid && eid === hoverEid)
    for (const item of list) {
      const nextAlpha = focused
        ? item.baseAlpha
        : isHovered
          ? Math.max(0.72, item.baseAlpha * 0.72)
          : Number((item.baseAlpha * dimFactor).toFixed(3))
      const style = { ...item.node.style, globalAlpha: nextAlpha }
      item.node.style = style
      item.node._style.setOption(style)
    }
  }
  const uhvLayer = host.getObjectById('layer-uhv-river-lines')
  if (uhvLayer instanceof Group) {
    for (const child of uhvLayer.children) {
      if (!child.uuid.startsWith('rail-')) continue
      const rest = child.uuid.slice('rail-'.length)
      const parts = rest.split('-')
      const edgeId = parts.length >= 3 ? parts.slice(0, -2).join('-') : parts[0]
      const focused = !active || Boolean(edgeId && (active.has(edgeId) || edgeId === hoverEid))
      const style = { ...child.style, globalAlpha: focused ? 1 : dimFactor }
      child.style = style
      child._style.setOption(style)
    }
  }
}

export function setBoardGridTheme(host: MonitorBoardHost, theme: 'dark' | 'light') {
  host.gridThemeMode = theme
  const isLight = theme === 'light'
  const haloStroke = isLight ? '#F8FAFC' : '#0E1716'
  const frame = host.getObjectById('nm-bg-frame')
  if (frame instanceof Rect) {
    const hiddenFrame = frame.style.globalAlpha === 0
    frame.style = {
      ...frame.style,
      fillStyle: isLight ? '#F8FAFC' : '#132220',
      ...(hiddenFrame ? {} : { strokeStyle: isLight ? '#CBD5E1' : '#243F3B' })
    }
    frame._style.setOption(frame.style)
  }
  const slabLight = host.getObjectById('nm-25d-slab-light')
  const slabDark = host.getObjectById('nm-25d-slab-dark')
  if (slabLight) slabLight.visible = isLight
  if (slabDark) slabDark.visible = !isLight
  const shadowLayer = host.getObjectById('layer-uhv-shadows')
  if (shadowLayer instanceof Group) {
    for (const item of shadowLayer.children) {
      if (!(item instanceof Line)) continue
      if (item.uuid.startsWith('shadow-')) {
        const raw = item.uuid.slice('shadow-'.length)
        const edgeId = raw.endsWith('-river') ? raw.slice(0, -'-river'.length) : raw
        const nextAlpha = host.vfx25d ? (isLight ? 0.22 : 0.28) : isLight ? 0.15 : 0.44
        item.style = {
          ...item.style,
          ...(host.vfx25d ? {} : { strokeStyle: isLight ? '#0F172A' : '#020610' }),
          globalAlpha: nextAlpha
        }
        item._style.setOption(item.style)
        const tracked = host.staticNodesByEntity.get(edgeId)?.find(entry => entry.node === item)
        if (tracked) tracked.baseAlpha = nextAlpha
      } else if (item.uuid.startsWith('pylon-')) {
        const rest = item.uuid.slice('pylon-'.length)
        const cut = rest.lastIndexOf('-')
        const edgeId = cut > 0 ? rest.slice(0, cut) : rest
        const nextAlpha = isLight ? 0.58 : 0.52
        item.style = { ...item.style, strokeStyle: isLight ? '#64748B' : '#7DD3FC', globalAlpha: nextAlpha }
        item._style.setOption(item.style)
        const tracked = host.staticNodesByEntity.get(edgeId)?.find(entry => entry.node === item)
        if (tracked) tracked.baseAlpha = nextAlpha
      } else if (item.uuid.startsWith('portal-mast-')) {
        item.style = { ...item.style, strokeStyle: isLight ? '#3B82F6' : '#60A5FA' }
        item._style.setOption(item.style)
      }
    }
  }
  const riverBed = host.getObjectById('nm-river-bed')
  if (riverBed instanceof Line) {
    riverBed.style = { ...riverBed.style, strokeStyle: isLight ? '#DBEAFE' : '#1B3F6B' }
    riverBed._style.setOption(riverBed.style)
  }
  const riverCore = host.getObjectById('nm-river-core')
  if (riverCore instanceof Line) {
    riverCore.style = { ...riverCore.style, strokeStyle: isLight ? '#BFDBFE' : '#285994' }
    riverCore._style.setOption(riverCore.style)
  }
  for (const zoneId of ['nm-zone-north', 'nm-zone-south']) {
    const z = host.getObjectById(zoneId)
    if (z instanceof Text) {
      z.style = {
        ...z.style,
        fillStyle: isLight ? '#64748B' : '#8AA9CF',
        ...(z.style.order === 0 ? { strokeStyle: haloStroke } : {})
      }
      z._style.setOption(z.style)
    }
  }
  const riverZone = host.getObjectById('nm-zone-river')
  if (riverZone instanceof Text) {
    riverZone.style = {
      ...riverZone.style,
      fillStyle: isLight ? '#1D4ED8' : '#7DD3FC',
      ...(riverZone.style.order === 0 ? { strokeStyle: haloStroke } : {})
    }
    riverZone._style.setOption(riverZone.style)
  }
  const layer220 = host.getObjectById('layer-220kv-lines')
  if (layer220 instanceof Group) {
    const stroke = isLight ? '#CBD5E1' : host.vfx25d ? '#254C78' : '#4A6991'
    for (const line of layer220.children) {
      if (!(line instanceof Line)) continue
      line.style = { ...line.style, strokeStyle: stroke }
      line._style.setOption(line.style)
      const eid = line.userData?.entityId
      const effs = eid ? host.effectsByEntity.get(eid) : undefined
      if (effs) {
        for (const eff of effs) eff.setBaseStroke(stroke)
      }
    }
  }
  const portals = host.getObjectById('layer-converters-portals')
  if (portals instanceof Group) {
    for (const item of portals.children) {
      if (!(item instanceof Box)) continue
      item.style = {
        ...item.style,
        fillStyle: isLight ? '#FFFFFF' : '#1E3350',
        strokeStyle: isLight ? '#3B82F6' : '#60A5FA'
      }
      item._style.setOption(item.style)
      for (const child of item.children) {
        if (child instanceof Text) {
          child.style = { ...child.style, fillStyle: isLight ? '#0F172A' : '#F1F5F9' }
          child._style.setOption(child.style)
        }
      }
    }
  }
  const uhvLayer = host.getObjectById('layer-uhv-river-lines')
  if (uhvLayer instanceof Group) {
    for (const item of uhvLayer.children) {
      if (item instanceof Text && item.uuid.startsWith('corridor-title-')) {
        item.style = {
          ...item.style,
          fillStyle: isLight ? '#1E40AF' : '#93C5FD',
          ...(item.style.order === 0
            ? { strokeStyle: haloStroke }
            : { shadowColor: isLight ? '#FFFFFF' : '#111D2E' })
        }
        item._style.setOption(item.style)
      }
    }
  }
  for (const groupUuid of ['layer-backbone-labels', 'layer-220kv-labels']) {
    const grp = host.getObjectById(groupUuid)
    if (!(grp instanceof Group)) continue
    for (const lbl of grp.children) {
      if (!(lbl instanceof Text)) continue
      const isHub = groupUuid === 'layer-backbone-labels'
      const isGas = lbl.name.includes('燃')
      const isConv = lbl.name.includes('换流')
      const color = isLight
        ? isGas ? '#9A3412' : isConv ? '#0E7490' : isHub ? '#0F172A' : '#475569'
        : isGas ? '#FDE68A' : isConv ? '#A5F3FC' : isHub ? '#F1F5F9' : '#B4C6DC'
      lbl.style = {
        ...lbl.style,
        fillStyle: color,
        ...(lbl.style.order === 0
          ? { strokeStyle: haloStroke }
          : { shadowColor: isLight ? '#FFFFFF' : '#111D2E', shadowBlur: 5 })
      }
      lbl._style.setOption(lbl.style)
    }
  }
  if (host.focusEntities) applyBoardFocusAlpha(host)
  host.invalidateBaseLayer()
  host.render()
}

export function syncBoardFlowSuppression(host: MonitorBoardHost) {
  if (!host.gridMode) return
  const focus = host.focusEntities
  for (const eid of host.sub220EdgeIds) {
    const effs = host.effectsByEntity.get(eid)
    if (!effs) continue
    const allow = host.full220Flow || eid === host.hoveredEntityId || Boolean(focus && focus.has(eid))
    for (const eff of effs) eff.setFlowSuppressed(!allow)
  }
}

/** O(N) 屏幕像素网格防重叠标签抽稀 + 屏幕字号自适应补偿：鸟瞰全景下核心燃机/换流站站名依然清晰可读且互不压盖 */
export function updateBoardLabelLod(host: MonitorBoardHost) {
  if (!host.gridMode || !host.labelsEnabled || !host.labelEntries.length) return
  const zoom = host.camera.zoom
  const camX = host.camera.position.x
  const camY = host.camera.position.y
  const { viewportWidth, viewportHeight } = host.viewPort
  const selectedEid = host.pointed ? host.targets.selection(host.pointed)?.entityId ?? '' : ''
  const focus = host.focusEntities
  const textScale = Math.max(0.88, Math.min(4.6, 0.86 / Math.max(0.08, zoom)))

  // 同步补偿特高压/直流走廊铭牌字号（选中线路改由顶层无框描边文字避让渲染）
  const uhvLayer = host.getObjectById('layer-uhv-river-lines')
  if (uhvLayer instanceof Group) {
    const corridorScale = Math.max(0.9, Math.min(3.6, 0.8 / Math.max(0.08, zoom)))
    for (const child of uhvLayer.children) {
      if (child.uuid.startsWith('corridor-title-')) {
        const edgeId = child.uuid.slice('corridor-title-'.length)
        if (edgeId === selectedEid && host.pointed instanceof Line) {
          child.visible = false
          continue
        }
        child.visible =
          (zoom >= 0.22 && (!focus || focus.has(edgeId))) ||
          edgeId === host.hoveredEntityId ||
          Boolean(focus && focus.size <= 36 && focus.has(edgeId))
        if (child.visible) child.scale.set(corridorScale, corridorScale)
      }
    }
  }

  const cellW = 58
  const cellH = 24
  const occupied = new Set<number>()
  const nextVisible = new Set<string>()

  const markAndCheck = (sx: number, sy: number, halfW: number, halfH: number, force: boolean): boolean => {
    const c0 = Math.floor((sx - halfW) / cellW)
    const c1 = Math.floor((sx + halfW) / cellW)
    const r0 = Math.floor((sy - halfH) / cellH)
    const r1 = Math.floor((sy + halfH) / cellH)
    if (!force) {
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          if (occupied.has((r + 4096) * 16384 + (c + 4096))) return false
        }
      }
    }
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        occupied.add((r + 4096) * 16384 + (c + 4096))
      }
    }
    return true
  }

  // 第一遍：强制显示选中、悬停及当前一度拓扑小集合内的全部厂站名（聚焦数 <= 24 时由高亮层做无框纸质光晕避让排版）
  const topHaloManaged = Boolean(focus && focus.size > 0 && focus.size <= 24 && selectedEid)
  const forceUnconditional = (eid: string) =>
    eid === selectedEid || eid === host.hoveredEntityId || Boolean(focus && focus.size <= 45 && focus.has(eid))

  for (const item of host.labelEntries) {
    if (!forceUnconditional(item.entityId)) continue
    const node = host.labelNodeByUuid.get(item.uuid)
    if (!node) continue
    node.scale.set(textScale, textScale)
    const sx = item.x * zoom - camX
    const sy = item.y * zoom - camY
    const screenFont = item.fontSize * textScale * zoom
    const halfW = Math.max(24, item.text.length * screenFont * 0.56 + 8)
    markAndCheck(sx, sy, halfW, screenFont * 0.65 + 3, true)
    node.visible = !(topHaloManaged && Boolean(focus?.has(item.entityId)))
    nextVisible.add(item.uuid)
  }

  // 第二遍：按优先级与缩放阈值进行防碰撞排布（带迟滞防抖，避免缩放临界点闪烁）
  for (const item of host.labelEntries) {
    if (nextVisible.has(item.uuid)) continue
    const node = host.labelNodeByUuid.get(item.uuid)
    if (!node) continue

    const inLargeFocus = Boolean(focus && focus.size > 45 && focus.has(item.entityId))
    if (focus && !focus.has(item.entityId)) {
      node.visible = false
      continue
    }

    const wasVisible = host.prevVisibleLabels.has(item.uuid)
    const threshold = inLargeFocus ? item.minZoom * 0.55 : wasVisible ? item.minZoom * 0.86 : item.minZoom
    if (zoom < threshold) {
      node.visible = false
      continue
    }

    const sx = item.x * zoom - camX
    const sy = item.y * zoom - camY
    if (sx < -120 || sy < -40 || sx > viewportWidth + 120 || sy > viewportHeight + 40) {
      node.visible = false
      continue
    }

    const screenFont = item.fontSize * textScale * zoom
    const halfW = item.text.length * screenFont * 0.58 + 10
    const halfH = screenFont * 0.68 + 4
    if (markAndCheck(sx, sy, halfW, halfH, false)) {
      node.scale.set(textScale, textScale)
      node.visible = true
      nextVisible.add(item.uuid)
    } else {
      node.visible = false
    }
  }

  host.prevVisibleLabels = nextVisible
}
