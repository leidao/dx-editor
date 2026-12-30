import {
  MAX_PORT_NAME_LENGTH,
  MAX_SYMBOL_PORTS,
  MIN_PORT_DISTANCE_PX,
  isPortDir,
  round3,
  type CustomSymbolPort,
  type PortDir
} from './schema'

export type QuarterTurns = 0 | 1 | 2 | 3

export const SNAP_GUIDE_FRACTIONS = [0, 0.25, 0.5, 0.75, 1] as const
export type SnapGuideFraction = (typeof SNAP_GUIDE_FRACTIONS)[number]

export const MAX_MAKER_HISTORY_STEPS = 50

export type SnapPortGuideResult = {
  rx: number
  ry: number
  dir: PortDir
  snappedEdge?: PortDir
  snappedFraction?: SnapGuideFraction
}

export type DuplicatePortResult = {
  ok: boolean
  ports: CustomSymbolPort[]
  addedIndex: number
  port?: CustomSymbolPort
  warning?: string
}

export type MakerHistoryState<T = CustomSymbolPort[]> = {
  readonly past: readonly T[]
  readonly present: T
  readonly future: readonly T[]
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 10000) / 10000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function round6(value: number): number {
  if (!Number.isFinite(value)) return 0
  const rounded = Math.round(value * 1_000_000) / 1_000_000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function formatSelectionStripNotice(stats: {
  strippedWires: number
  strippedJunctions: number
  strippedBindings: number
}): string | undefined {
  const ignoredParts: string[] = []
  if (stats.strippedWires > 0) ignoredParts.push(`${stats.strippedWires} 条导线`)
  if (stats.strippedJunctions > 0) ignoredParts.push(`${stats.strippedJunctions} 个连接点`)

  if (ignoredParts.length > 0 && stats.strippedBindings > 0) {
    return `已自动忽略选中的 ${ignoredParts.join('、')} 并清除 ${stats.strippedBindings} 项原设备/测点绑定，仅保留纯矢量外观。`
  }
  if (ignoredParts.length > 0) {
    return `已自动忽略选中的 ${ignoredParts.join('、')}，仅保留纯矢量外观。`
  }
  if (stats.strippedBindings > 0) {
    return `已自动清除 ${stats.strippedBindings} 项原设备/测点绑定，仅保留纯矢量外观。`
  }
  return undefined
}

/**
 * 旧版预览点击四边 8px 吸附（保持 100% 向下兼容既有调用与单测）。
 */
export function snapPortOnPreview(
  rxRaw: number,
  ryRaw: number,
  boxWidthPx: number,
  boxHeightPx: number,
  options: { altKey?: boolean; snapThresholdPx?: number } = {}
): { rx: number; ry: number; snappedEdge?: PortDir } {
  let rx = clamp01(rxRaw)
  let ry = clamp01(ryRaw)
  if (options.altKey || boxWidthPx <= 0 || boxHeightPx <= 0) {
    return { rx: round4(rx), ry: round4(ry) }
  }

  const threshold = Math.min(
    options.snapThresholdPx ?? 8,
    Math.max(4, Math.min(boxWidthPx, boxHeightPx) * 0.25)
  )
  const candidates: Array<{ edge: PortDir; dist: number }> = [
    { edge: 'left', dist: rx * boxWidthPx },
    { edge: 'right', dist: (1 - rx) * boxWidthPx },
    { edge: 'up', dist: ry * boxHeightPx },
    { edge: 'down', dist: (1 - ry) * boxHeightPx }
  ]
  candidates.sort((a, b) => a.dist - b.dist)
  const nearest = candidates[0]
  if (nearest.dist > threshold) {
    return { rx: round4(rx), ry: round4(ry) }
  }

  if (nearest.edge === 'left') rx = 0
  else if (nearest.edge === 'right') rx = 1
  else if (nearest.edge === 'up') ry = 0
  else if (nearest.edge === 'down') ry = 1

  const horizontalSnap = nearest.edge === 'left' || nearest.edge === 'right'
  if (horizontalSnap) {
    if (ry * boxHeightPx <= threshold * 0.75) ry = 0
    else if ((1 - ry) * boxHeightPx <= threshold * 0.75) ry = 1
  } else {
    if (rx * boxWidthPx <= threshold * 0.75) rx = 0
    else if ((1 - rx) * boxWidthPx <= threshold * 0.75) rx = 1
  }

  return {
    rx: round4(rx),
    ry: round4(ry),
    snappedEdge: nearest.edge
  }
}

function safeBaseSize(baseSize: readonly [number, number]): [number, number] {
  const bw = Number.isFinite(baseSize[0]) && Math.abs(baseSize[0]) > 0 ? Math.abs(baseSize[0]) : 96
  const bh = Number.isFinite(baseSize[1]) && Math.abs(baseSize[1]) > 0 ? Math.abs(baseSize[1]) : 96
  return [bw, bh]
}

export function findNearestEdge(
  rx: number,
  ry: number,
  baseSize: readonly [number, number]
): PortDir {
  const [bw, bh] = safeBaseSize(baseSize)
  const cx = clamp01(rx)
  const cy = clamp01(ry)
  const candidates: Array<{ edge: PortDir; dist: number }> = [
    { edge: 'left', dist: cx * bw },
    { edge: 'right', dist: (1 - cx) * bw },
    { edge: 'up', dist: cy * bh },
    { edge: 'down', dist: (1 - cy) * bh }
  ]
  candidates.sort((a, b) => a.dist - b.dist)
  return candidates[0].edge
}

/**
 * v2 边缘等分点磁吸与 Alt 内部自由打点：
 * - allowInterior=false（默认）：贴合最近边并吸附 0 / 0.25 / 0.5 / 0.75 / 1.0 关键刻度点；
 * - allowInterior=true（按住 Alt）：允许 [0.05..0.95] 内部任意落点，仍赋最近边默认出线方向。
 */
export function snapPortWithGuides(
  rawRx: number,
  rawRy: number,
  baseSize: readonly [number, number],
  options: { allowInterior?: boolean; fractionThreshold?: number } = {}
): SnapPortGuideResult {
  const cx = Number.isFinite(rawRx) ? clamp01(rawRx) : 0.5
  const cy = Number.isFinite(rawRy) ? clamp01(rawRy) : 0.5
  const nearestEdge = findNearestEdge(cx, cy, baseSize)

  if (options.allowInterior) {
    const rx = round4(Math.max(0.05, Math.min(0.95, cx)))
    const ry = round4(Math.max(0.05, Math.min(0.95, cy)))
    return {
      rx,
      ry,
      dir: findNearestEdge(rx, ry, baseSize)
    }
  }

  const threshold =
    typeof options.fractionThreshold === 'number' && Number.isFinite(options.fractionThreshold)
      ? Math.max(0, Math.min(0.12, options.fractionThreshold))
      : 0.045

  let tangent = nearestEdge === 'left' || nearestEdge === 'right' ? cy : cx
  let bestFraction: SnapGuideFraction = SNAP_GUIDE_FRACTIONS[0]
  let bestDiff = Math.abs(tangent - bestFraction)
  for (let i = 1; i < SNAP_GUIDE_FRACTIONS.length; i++) {
    const f = SNAP_GUIDE_FRACTIONS[i]
    const diff = Math.abs(tangent - f)
    if (diff < bestDiff) {
      bestDiff = diff
      bestFraction = f
    }
  }

  let snappedFraction: SnapGuideFraction | undefined
  if (bestDiff <= threshold) {
    tangent = bestFraction
    snappedFraction = bestFraction
  } else {
    tangent = round4(tangent)
  }

  let rx = 0
  let ry = 0
  if (nearestEdge === 'left') {
    rx = 0
    ry = tangent
  } else if (nearestEdge === 'right') {
    rx = 1
    ry = tangent
  } else if (nearestEdge === 'up') {
    rx = tangent
    ry = 0
  } else {
    rx = tangent
    ry = 1
  }

  return {
    rx: round4(rx),
    ry: round4(ry),
    dir: nearestEdge,
    snappedEdge: nearestEdge,
    ...(snappedFraction !== undefined ? { snappedFraction } : {})
  }
}

export function hasPortCollision(
  ports: readonly CustomSymbolPort[],
  candidate: { rx: number; ry: number },
  baseSize: readonly [number, number],
  excludeIndex?: number
): boolean {
  const [w, h] = safeBaseSize(baseSize)
  for (let i = 0; i < ports.length; i++) {
    if (i === excludeIndex) continue
    const dx = (ports[i].rx - candidate.rx) * w
    const dy = (ports[i].ry - candidate.ry) * h
    if (Math.hypot(dx, dy) < MIN_PORT_DISTANCE_PX - 1e-6) {
      return true
    }
  }
  return false
}

function readPortItemName(item: CustomSymbolPort | string | undefined): string {
  if (typeof item === 'string') return item.trim()
  if (item && typeof item === 'object' && typeof item.name === 'string') {
    return item.name.trim()
  }
  return ''
}

function sanitizePrefix(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f) out += raw[i]
  }
  return out.trim()
}

/**
 * 智能前缀编号递增：兼容 `P1->P2`、`IN1->IN2`、`OUT03->OUT04` 等前缀+数字自动顺延，并避让已占用名称。
 */
export function allocateNextPortName(
  existing: readonly (CustomSymbolPort | string)[],
  preferredPrefix?: string
): string {
  const names = existing.map(readPortItemName).filter(Boolean)
  const takenUpper = new Set(names.map(n => n.toUpperCase()))

  let prefix = 'P'
  let padWidth = 1
  let startNum = 1

  const parseStemAndDigits = (text: string): { stem: string; digits: string } | null => {
    const m = /^([^\d]+?)(\d+)$/.exec(text)
    if (!m) return null
    const stem = sanitizePrefix(m[1])
    if (!stem) return null
    return { stem, digits: m[2] }
  }

  const cleanPreferred = typeof preferredPrefix === 'string' ? sanitizePrefix(preferredPrefix) : ''
  if (cleanPreferred) {
    const parsed = parseStemAndDigits(cleanPreferred)
    if (parsed) {
      prefix = parsed.stem
      padWidth = parsed.digits.length > 1 && parsed.digits.startsWith('0') ? parsed.digits.length : 1
      const firstKey = `${prefix}${String(1).padStart(padWidth, '0')}`.toUpperCase()
      const currentNum = Number.parseInt(parsed.digits, 10)
      startNum = takenUpper.has(firstKey) ? 1 : Math.max(1, (Number.isFinite(currentNum) ? currentNum : 0) + 1)
    } else {
      prefix = cleanPreferred
      const prefUpper = prefix.toUpperCase()
      for (let i = names.length - 1; i >= 0; i--) {
        const itemParsed = parseStemAndDigits(names[i])
        if (itemParsed && itemParsed.stem.toUpperCase() === prefUpper) {
          padWidth =
            itemParsed.digits.length > 1 && itemParsed.digits.startsWith('0')
              ? itemParsed.digits.length
              : 1
          const firstKey = `${prefix}${String(1).padStart(padWidth, '0')}`.toUpperCase()
          const lastVal = Number.parseInt(itemParsed.digits, 10)
          startNum = takenUpper.has(firstKey)
            ? 1
            : Math.max(1, (Number.isFinite(lastVal) ? lastVal : 0) + 1)
          break
        }
      }
    }
  } else {
    for (let i = names.length - 1; i >= 0; i--) {
      const parsed = parseStemAndDigits(names[i])
      if (parsed) {
        prefix = parsed.stem
        padWidth = parsed.digits.length > 1 && parsed.digits.startsWith('0') ? parsed.digits.length : 1
        const firstKey = `${prefix}${String(1).padStart(padWidth, '0')}`.toUpperCase()
        const lastVal = Number.parseInt(parsed.digits, 10)
        startNum = takenUpper.has(firstKey)
          ? 1
          : Math.max(1, (Number.isFinite(lastVal) ? lastVal : 0) + 1)
        break
      }
    }
  }

  let idx = startNum
  while (true) {
    const numStr = padWidth > 1 ? String(idx).padStart(padWidth, '0') : String(idx)
    const maxStemLen = Math.max(1, MAX_PORT_NAME_LENGTH - numStr.length)
    const candidate = `${prefix.slice(0, maxStemLen)}${numStr}`
    if (!takenUpper.has(candidate.toUpperCase())) {
      return candidate
    }
    idx += 1
  }
}

/**
 * 沿端口所在边（或内部邻域）在最多 maxSteps 步内搜索最近的不碰撞落点。
 */
export function findNearestOpenPortSlot(
  existingPorts: readonly CustomSymbolPort[],
  candidate: { rx: number; ry: number; dir?: PortDir },
  baseSize: readonly [number, number],
  maxSteps = 32
): { rx: number; ry: number; shifted: boolean } | null {
  const cx = clamp01(candidate.rx)
  const cy = clamp01(candidate.ry)
  if (!hasPortCollision(existingPorts, { rx: cx, ry: cy }, baseSize)) {
    return { rx: round6(cx), ry: round6(cy), shifted: false }
  }

  const steps = Math.max(1, Math.min(64, Math.floor(maxSteps)))
  const onLeft = cx <= 1e-4
  const onRight = cx >= 1 - 1e-4
  const onTop = cy <= 1e-4
  const onBottom = cy >= 1 - 1e-4

  if (onLeft || onRight || onTop || onBottom) {
    const vertical = onLeft || onRight
    const fixed = onLeft || onTop ? 0 : 1
    const originT = vertical ? cy : cx
    const candidatesT: number[] = []
    for (let k = 1; k <= steps; k++) {
      candidatesT.push(k / (steps + 1))
    }
    candidatesT.sort((a, b) => Math.abs(a - originT) - Math.abs(b - originT))
    for (const t of candidatesT) {
      const pt = vertical ? { rx: fixed, ry: round6(t) } : { rx: round6(t), ry: fixed }
      if (!hasPortCollision(existingPorts, pt, baseSize)) {
        return { ...pt, shifted: true }
      }
    }
    return null
  }

  // 内部端口：沿所在方向或环形网格做最多 steps 步微移搜索
  const [bw, bh] = safeBaseSize(baseSize)
  const stepX = Math.max(0.04, (MIN_PORT_DISTANCE_PX + 1) / bw)
  const stepY = Math.max(0.04, (MIN_PORT_DISTANCE_PX + 1) / bh)
  let checked = 0
  for (let ring = 1; ring <= 8 && checked < steps; ring++) {
    const offsets: Array<[number, number]> = [
      [0, ring * stepY],
      [0, -ring * stepY],
      [ring * stepX, 0],
      [-ring * stepX, 0],
      [ring * stepX, ring * stepY],
      [-ring * stepX, ring * stepY],
      [ring * stepX, -ring * stepY],
      [-ring * stepX, -ring * stepY]
    ]
    for (const [ox, oy] of offsets) {
      if (checked >= steps) break
      checked += 1
      const pt = {
        rx: round6(Math.max(0.05, Math.min(0.95, cx + ox))),
        ry: round6(Math.max(0.05, Math.min(0.95, cy + oy)))
      }
      if (!hasPortCollision(existingPorts, pt, baseSize)) {
        return { ...pt, shifted: true }
      }
    }
  }
  return null
}

function hasAnyInternalCollision(
  ports: readonly CustomSymbolPort[],
  baseSize: readonly [number, number]
): boolean {
  const [w, h] = safeBaseSize(baseSize)
  for (let i = 0; i < ports.length; i++) {
    for (let j = i + 1; j < ports.length; j++) {
      const dx = (ports[i].rx - ports[j].rx) * w
      const dy = (ports[i].ry - ports[j].ry) * h
      if (Math.hypot(dx, dy) < MIN_PORT_DISTANCE_PX - 1e-6) {
        return true
      }
    }
  }
  return false
}

/**
 * 同侧等距复制：
 * - 沿选中端口所在边按固定步距复制下一个并自动编号 +1；
 * - 超出边长或发生 <6px 碰撞时自动回缩或在同侧重新等分防重叠，且严守 32 端口上限。
 */
export function duplicatePortOnSameEdge(
  ports: readonly CustomSymbolPort[],
  sourceIndex: number,
  baseSize: readonly [number, number]
): DuplicatePortResult {
  const cloned = ports.map(p => ({ ...p }))
  if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= cloned.length) {
    return {
      ok: false,
      ports: cloned,
      addedIndex: -1,
      warning: '未找到要复制的源端口'
    }
  }
  if (cloned.length >= MAX_SYMBOL_PORTS) {
    return {
      ok: false,
      ports: cloned,
      addedIndex: -1,
      warning: `单个自定义图元最多支持 ${MAX_SYMBOL_PORTS} 个端口`
    }
  }

  const [bw, bh] = safeBaseSize(baseSize)
  const source = cloned[sourceIndex]
  const nearestEdge = findNearestEdge(source.rx, source.ry, baseSize)
  const vertical = nearestEdge === 'left' || nearestEdge === 'right'
  const edgeFixed = nearestEdge === 'left' || nearestEdge === 'up' ? 0 : 1
  const onBoundary = vertical
    ? source.rx <= 1e-4 || source.rx >= 1 - 1e-4
    : source.ry <= 1e-4 || source.ry >= 1 - 1e-4
  const perpCoord = onBoundary ? edgeFixed : round6(vertical ? source.rx : source.ry)
  const sourceT = vertical ? source.ry : source.rx
  const edgeLenPx = vertical ? bh : bw

  const sameLineIndices: number[] = []
  for (let i = 0; i < cloned.length; i++) {
    const pPerp = vertical ? cloned[i].rx : cloned[i].ry
    if (Math.abs(pPerp - perpCoord) <= 1e-3) {
      sameLineIndices.push(i)
    }
  }
  sameLineIndices.sort((a, b) => {
    const ta = vertical ? cloned[a].ry : cloned[a].rx
    const tb = vertical ? cloned[b].ry : cloned[b].rx
    return ta - tb
  })

  const minSafeStep = Math.min(0.45, Math.max(0.08, (MIN_PORT_DISTANCE_PX + 2) / edgeLenPx))
  let step = Math.max(0.2, minSafeStep)
  if (sameLineIndices.length >= 2) {
    const pos = sameLineIndices.indexOf(sourceIndex)
    const refDelta =
      pos > 0
        ? (vertical ? cloned[sameLineIndices[pos]].ry : cloned[sameLineIndices[pos]].rx) -
          (vertical ? cloned[sameLineIndices[pos - 1]].ry : cloned[sameLineIndices[pos - 1]].rx)
        : (vertical ? cloned[sameLineIndices[1]].ry : cloned[sameLineIndices[1]].rx) -
          (vertical ? cloned[sameLineIndices[0]].ry : cloned[sameLineIndices[0]].rx)
    if (refDelta >= minSafeStep && refDelta <= 0.45) {
      step = refDelta
    }
  }

  const nextName = allocateNextPortName(cloned, source.name)
  const nextDir: PortDir = source.dir ?? nearestEdge

  const makePortAt = (t: number): CustomSymbolPort => ({
    rx: vertical ? perpCoord : round6(clamp01(t)),
    ry: vertical ? round6(clamp01(t)) : perpCoord,
    name: nextName,
    dir: nextDir
  })

  // 1) 正向步进
  if (sourceT + step <= 1 + 1e-6) {
    const forward = makePortAt(Math.min(1, sourceT + step))
    if (!hasPortCollision(cloned, forward, baseSize)) {
      const nextPorts = [...cloned, forward]
      return { ok: true, ports: nextPorts, addedIndex: nextPorts.length - 1, port: forward }
    }
  }

  // 2) 越界或前方碰撞时自动反向回缩
  if (sourceT - step >= -1e-6) {
    const backward = makePortAt(Math.max(0, sourceT - step))
    if (!hasPortCollision(cloned, backward, baseSize)) {
      const nextPorts = [...cloned, backward]
      return { ok: true, ports: nextPorts, addedIndex: nextPorts.length - 1, port: backward }
    }
  }

  // 3) 沿同侧搜索最近空位
  const openSlot = findNearestOpenPortSlot(
    cloned,
    { rx: vertical ? perpCoord : sourceT, ry: vertical ? sourceT : perpCoord, dir: nextDir },
    baseSize,
    32
  )
  if (openSlot && !hasPortCollision(cloned, openSlot, baseSize)) {
    const slotted: CustomSymbolPort = {
      rx: openSlot.rx,
      ry: openSlot.ry,
      name: nextName,
      dir: nextDir
    }
    const nextPorts = [...cloned, slotted]
    return { ok: true, ports: nextPorts, addedIndex: nextPorts.length - 1, port: slotted }
  }

  // 4) 同侧整体重新等分排布防重叠
  const totalSameLine = sameLineIndices.length + 1
  if (edgeLenPx / (totalSameLine + 1) >= MIN_PORT_DISTANCE_PX - 1e-6) {
    const redistributed = cloned.map(p => ({ ...p }))
    const appended: CustomSymbolPort = {
      rx: vertical ? perpCoord : sourceT,
      ry: vertical ? sourceT : perpCoord,
      name: nextName,
      dir: nextDir
    }
    redistributed.push(appended)
    const allIndices = [...sameLineIndices, redistributed.length - 1]
    allIndices.forEach((portIdx, orderIdx) => {
      const evenT = round6((orderIdx + 1) / (totalSameLine + 1))
      if (vertical) {
        redistributed[portIdx] = { ...redistributed[portIdx], rx: perpCoord, ry: evenT }
      } else {
        redistributed[portIdx] = { ...redistributed[portIdx], rx: evenT, ry: perpCoord }
      }
    })
    if (!hasAnyInternalCollision(redistributed, baseSize)) {
      return {
        ok: true,
        ports: redistributed,
        addedIndex: redistributed.length - 1,
        port: redistributed[redistributed.length - 1]
      }
    }
  }

  return {
    ok: false,
    ports: cloned,
    addedIndex: -1,
    warning: '当前边端口间距已达上限，无法继续不重叠复制'
  }
}

/**
 * 多选端口均分：至少选中 3 个端口时按首尾区间均匀分布（< 3 个保持原位），自动防 NaN 与越界 [0..1]。
 */
export function distributeSelectedPorts(
  ports: readonly CustomSymbolPort[],
  selectedIndices: readonly number[],
  axis: 'horizontal' | 'vertical',
  baseSize: readonly [number, number]
): CustomSymbolPort[] {
  const cloned = ports.map(p => ({ ...p, rx: clamp01(p.rx), ry: clamp01(p.ry) }))
  const uniqueIndices = Array.from(
    new Set(
      selectedIndices.filter(
        idx => Number.isInteger(idx) && idx >= 0 && idx < cloned.length
      )
    )
  )
  if (uniqueIndices.length < 3) {
    return cloned
  }

  const [bw, bh] = safeBaseSize(baseSize)
  const edgePx = axis === 'horizontal' ? bw : bh
  const key = axis === 'horizontal' ? 'rx' : 'ry'
  uniqueIndices.sort((a, b) => {
    const diff = cloned[a][key] - cloned[b][key]
    return Math.abs(diff) > 1e-9 ? diff : a - b
  })

  let minVal = clamp01(cloned[uniqueIndices[0]][key])
  let maxVal = clamp01(cloned[uniqueIndices[uniqueIndices.length - 1]][key])
  const count = uniqueIndices.length
  let span = maxVal - minVal

  if (span < 1e-6) {
    const minBound = 0.08
    const maxBound = 0.92
    const center = (minVal + maxVal) / 2
    const safeStep = Math.max(0.08, MIN_PORT_DISTANCE_PX / Math.max(1, edgePx))
    const desiredSpan = Math.min(maxBound - minBound, safeStep * (count - 1))
    let start = center - desiredSpan / 2
    let end = center + desiredSpan / 2
    if (start < minBound) {
      end = Math.min(maxBound, end + (minBound - start))
      start = minBound
    } else if (end > maxBound) {
      start = Math.max(minBound, start - (end - maxBound))
      end = maxBound
    }
    minVal = start
    maxVal = end
    span = maxVal - minVal
  }

  for (let i = 0; i < count; i++) {
    const targetIdx = uniqueIndices[i]
    const nextCoord = round6(clamp01(minVal + (span * i) / (count - 1)))
    cloned[targetIdx] = {
      ...cloned[targetIdx],
      [key]: nextCoord
    }
  }

  return cloned
}

/**
 * 多选端口方向键像素级微调：按像素步长（如 1px / 5px）换算为归一化偏移并钳制 [0..1]。
 */
export function nudgeSelectedPorts(
  ports: readonly CustomSymbolPort[],
  selectedIndices: readonly number[],
  dxPx: number,
  dyPx: number,
  baseSize: readonly [number, number]
): CustomSymbolPort[] {
  const [bw, bh] = safeBaseSize(baseSize)
  const safeDx = Number.isFinite(dxPx) ? dxPx : 0
  const safeDy = Number.isFinite(dyPx) ? dyPx : 0
  const drx = safeDx / bw
  const dry = safeDy / bh
  const selected = new Set(
    selectedIndices.filter(idx => Number.isInteger(idx) && idx >= 0 && idx < ports.length)
  )

  return ports.map((port, idx) => {
    const baseRx = clamp01(port.rx)
    const baseRy = clamp01(port.ry)
    if (!selected.has(idx)) {
      return { ...port, rx: baseRx, ry: baseRy }
    }
    return {
      ...port,
      rx: round6(clamp01(baseRx + drx)),
      ry: round6(clamp01(baseRy + dry))
    }
  })
}

function cloneSnapshot<T>(snapshot: T): T {
  if (Array.isArray(snapshot)) {
    return snapshot.map(item => cloneSnapshot(item)) as unknown as T
  }
  if (snapshot && typeof snapshot === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(snapshot as Record<string, unknown>)) {
      out[k] = cloneSnapshot(v)
    }
    return out as T
  }
  return snapshot
}

/**
 * 制作器局部不可变 Undo/Redo 历史栈（容量上限 50 步，完全独立于主画布 HistoryManager）。
 */
export function createMakerHistory<T = CustomSymbolPort[]>(
  initial: T
): MakerHistoryState<T> {
  return {
    past: [],
    present: cloneSnapshot(initial),
    future: []
  }
}

export function pushMakerSnapshot<T = CustomSymbolPort[]>(
  history: MakerHistoryState<T>,
  nextSnapshot: T,
  maxSteps = MAX_MAKER_HISTORY_STEPS
): MakerHistoryState<T> {
  const cap = Math.max(1, Math.min(MAX_MAKER_HISTORY_STEPS, Math.floor(maxSteps)))
  if (JSON.stringify(history.present) === JSON.stringify(nextSnapshot)) {
    return history
  }
  const appendedPast = [...history.past, cloneSnapshot(history.present)]
  const boundedPast =
    appendedPast.length > cap ? appendedPast.slice(appendedPast.length - cap) : appendedPast
  return {
    past: boundedPast,
    present: cloneSnapshot(nextSnapshot),
    future: []
  }
}

export function undoMakerHistory<T = CustomSymbolPort[]>(
  history: MakerHistoryState<T>
): MakerHistoryState<T> {
  if (history.past.length === 0) return history
  const previous = history.past[history.past.length - 1]
  const nextPast = history.past.slice(0, -1)
  const nextFuture = [cloneSnapshot(history.present), ...history.future].slice(
    0,
    MAX_MAKER_HISTORY_STEPS
  )
  return {
    past: nextPast,
    present: cloneSnapshot(previous),
    future: nextFuture
  }
}

export function redoMakerHistory<T = CustomSymbolPort[]>(
  history: MakerHistoryState<T>
): MakerHistoryState<T> {
  if (history.future.length === 0) return history
  const next = history.future[0]
  const nextFuture = history.future.slice(1)
  const appendedPast = [...history.past, cloneSnapshot(history.present)]
  const boundedPast =
    appendedPast.length > MAX_MAKER_HISTORY_STEPS
      ? appendedPast.slice(appendedPast.length - MAX_MAKER_HISTORY_STEPS)
      : appendedPast
  return {
    past: boundedPast,
    present: cloneSnapshot(next),
    future: nextFuture
  }
}

export function canUndoMakerHistory<T>(history: MakerHistoryState<T>): boolean {
  return history.past.length > 0
}

export function canRedoMakerHistory<T>(history: MakerHistoryState<T>): boolean {
  return history.future.length > 0
}

/**
 * 选区智能默认双端口：
 * - 横宽/方形（height <= width * 1.25）生成左右 50% P1/P2；
 * - 竖高（height > width * 1.25）生成上下 50% P1/P2。
 */
export function buildSmartDefaultPorts(
  baseSize: readonly [number, number]
): CustomSymbolPort[] {
  const [w, h] = safeBaseSize(baseSize)
  if (h > w * 1.25) {
    if (h < MIN_PORT_DISTANCE_PX) {
      return [{ rx: 0.5, ry: 0, name: 'P1', dir: 'up' }]
    }
    return [
      { rx: 0.5, ry: 0, name: 'P1', dir: 'up' },
      { rx: 0.5, ry: 1, name: 'P2', dir: 'down' }
    ]
  }
  if (w < MIN_PORT_DISTANCE_PX) {
    return [{ rx: 0, ry: 0.5, name: 'P1', dir: 'left' }]
  }
  return [
    { rx: 0, ry: 0.5, name: 'P1', dir: 'left' },
    { rx: 1, ry: 0.5, name: 'P2', dir: 'right' }
  ]
}

const CLOCKWISE_PORT_DIRS: readonly PortDir[] = ['up', 'right', 'down', 'left']

function normalizeQuarterTurns(quarterTurns: QuarterTurns | number): QuarterTurns {
  if (!Number.isFinite(quarterTurns)) return 0
  return ((((Math.trunc(quarterTurns) % 4) + 4) % 4) as QuarterTurns)
}

/**
 * 试拉连线沙箱旋转尺寸映射：顺时针旋转 90°/270° 时宽高互换，0°/180° 保持原宽高。
 */
export function rotateSize(
  size: readonly [number, number],
  quarterTurns: QuarterTurns
): [number, number] {
  const [w, h] = safeBaseSize(size)
  const turns = normalizeQuarterTurns(quarterTurns)
  return turns % 2 === 1 ? [round3(h), round3(w)] : [round3(w), round3(h)]
}

/**
 * 试拉连线沙箱归一化端口顺时针 0°/90°/180°/270° 变换：
 * 位置与出线方向均与主画布 Img.rotate = quarterTurns * (Math.PI / 2) + getPortWorldDirection 数学恒等。
 */
export function rotateNormalizedPort(
  port: CustomSymbolPort,
  quarterTurns: QuarterTurns
): CustomSymbolPort {
  const turns = normalizeQuarterTurns(quarterTurns)
  const rx = clamp01(port.rx)
  const ry = clamp01(port.ry)

  let nextRx = rx
  let nextRy = ry
  if (turns === 1) {
    nextRx = 1 - ry
    nextRy = rx
  } else if (turns === 2) {
    nextRx = 1 - rx
    nextRy = 1 - ry
  } else if (turns === 3) {
    nextRx = ry
    nextRy = 1 - rx
  }

  let nextDir: PortDir | undefined
  if (isPortDir(port.dir)) {
    const dirIdx = CLOCKWISE_PORT_DIRS.indexOf(port.dir)
    nextDir = CLOCKWISE_PORT_DIRS[(dirIdx + turns) % 4]
  }

  return {
    rx: round6(clamp01(nextRx)),
    ry: round6(clamp01(nextRy)),
    ...(port.name !== undefined ? { name: port.name } : {}),
    ...(nextDir !== undefined ? { dir: nextDir } : {})
  }
}
