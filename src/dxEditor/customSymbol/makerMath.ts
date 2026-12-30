import {
  MIN_PORT_DISTANCE_PX,
  type CustomSymbolPort,
  type PortDir
} from './schema'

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

export function round4(value: number): number {
  const rounded = Math.round(value * 10000) / 10000
  return Object.is(rounded, -0) ? 0 : rounded
}

export function snapPortOnPreview(
  rxRaw: number,
  ryRaw: number,
  boxWidthPx: number,
  boxHeightPx: number,
  options: { altKey?: boolean; snapThresholdPx?: number } = {}
): { rx: number; ry: number; snappedEdge?: PortDir } {
  let rx = Math.max(0, Math.min(1, rxRaw))
  let ry = Math.max(0, Math.min(1, ryRaw))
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

  // 若靠近四角，垂直方向的另一条边同时吸附到角点，方向取更贴近的边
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

export function hasPortCollision(
  ports: readonly CustomSymbolPort[],
  candidate: { rx: number; ry: number },
  baseSize: [number, number],
  excludeIndex?: number
): boolean {
  const [w, h] = baseSize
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

export function allocateNextPortName(ports: readonly CustomSymbolPort[]): string {
  const taken = new Set(ports.map(p => (p.name ?? '').trim().toUpperCase()).filter(Boolean))
  let idx = 1
  while (taken.has(`P${idx}`)) {
    idx += 1
  }
  return `P${idx}`
}
