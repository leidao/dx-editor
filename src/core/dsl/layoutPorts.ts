import type {
  EdgePortAssignment,
  PlacedBus,
  PlacedDevice,
  PlacedPort
} from '#core/dsl/layoutModel'
import type { DslEndpointRef, ParsedDslAst, PortDir } from '#core/dsl/types'

/**
 * 智能端口分配：同侧多口图元按对端副轴坐标排序无交叉分配独立端口。
 */
export function assignEdgePorts(
  ast: ParsedDslAst,
  placedDevices: ReadonlyMap<string, PlacedDevice>,
  busSpanMap: ReadonlyMap<string, PlacedBus>
): {
  edgePorts: EdgePortAssignment[]
  usedCountByPort: Map<string, number[]>
} {
  const dir = ast.direction
  const edgePorts: EdgePortAssignment[] = ast.edges.map(() => ({}))

  const getNodeCenter = (nodeId: string): [number, number] => {
    const dev = placedDevices.get(nodeId)
    if (dev) return [dev.cx, dev.cy]
    const bus = busSpanMap.get(nodeId)
    if (bus) {
      const mid = (bus.spanStart + bus.spanEnd) / 2
      return dir === 'tb' ? [mid, bus.fixedCoord] : [bus.fixedCoord, mid]
    }
    return [0, 0]
  }

  const desiredExitDir = (selfId: string, peerId: string, isTieWire?: boolean): PortDir => {
    const [sx, sy] = getNodeCenter(selfId)
    const [px, py] = getNodeCenter(peerId)
    if (isTieWire) {
      if (dir === 'tb') return px >= sx ? 'right' : 'left'
      return py >= sy ? 'down' : 'up'
    }
    if (dir === 'tb') {
      if (Math.abs(py - sy) > 1) return py > sy ? 'down' : 'up'
      return px >= sx ? 'right' : 'left'
    }
    if (Math.abs(px - sx) > 1) return px > sx ? 'right' : 'left'
    return py >= sy ? 'down' : 'up'
  }

  type PendingDeviceSideReq = {
    edgeIdx: number
    side: 'from' | 'to'
    peerCrossCoord: number
    peerPoint: [number, number]
    desiredDir: PortDir
    explicitDir?: PortDir
  }

  const requestsByDeviceDir = new Map<string, PendingDeviceSideReq[]>()

  ast.edges.forEach((edge, eIdx) => {
    const assignSide = (side: 'from' | 'to', ep: DslEndpointRef, peerEp: DslEndpointRef) => {
      const dev = placedDevices.get(ep.nodeId)
      if (!dev) return

      if (ep.portNumber !== undefined) {
        const idx = Math.max(0, Math.min(dev.ports.length - 1, ep.portNumber - 1))
        if (side === 'from') edgePorts[eIdx].fromPortIdx = idx
        else edgePorts[eIdx].toPortIdx = idx
        return
      }

      const wantDir = ep.portDir ?? desiredExitDir(ep.nodeId, peerEp.nodeId, edge.isTieWire)
      const [px, py] = getNodeCenter(peerEp.nodeId)
      const peerCross = dir === 'tb' ? px : py
      const key = `${dev.decl.id}|${wantDir}`
      if (!requestsByDeviceDir.has(key)) requestsByDeviceDir.set(key, [])
      requestsByDeviceDir.get(key)!.push({
        edgeIdx: eIdx,
        side,
        peerCrossCoord: peerCross,
        peerPoint: [px, py],
        desiredDir: wantDir,
        explicitDir: ep.portDir
      })
    }

    assignSide('from', edge.from, edge.to)
    assignSide('to', edge.to, edge.from)
  })

  const usedCountByPort = new Map<string, number[]>()
  for (const dev of placedDevices.values()) {
    usedCountByPort.set(dev.decl.id, new Array<number>(dev.ports.length).fill(0))
  }
  ast.edges.forEach((_, eIdx) => {
    const f = edgePorts[eIdx].fromPortIdx
    if (f !== undefined) {
      const counts = usedCountByPort.get(ast.edges[eIdx].from.nodeId)
      if (counts) counts[f]++
    }
    const t = edgePorts[eIdx].toPortIdx
    if (t !== undefined) {
      const counts = usedCountByPort.get(ast.edges[eIdx].to.nodeId)
      if (counts) counts[t]++
    }
  })

  for (const [key, reqs] of requestsByDeviceDir.entries()) {
    const sep = key.lastIndexOf('|')
    const devId = key.slice(0, sep)
    const wantDir = key.slice(sep + 1) as PortDir
    const dev = placedDevices.get(devId)!
    const counts = usedCountByPort.get(devId)!

    reqs.sort((a, b) => a.peerCrossCoord - b.peerCrossCoord || a.edgeIdx - b.edgeIdx)

    const matchingPorts = dev.ports
      .filter(p => p.worldDir === wantDir)
      .sort(
        (a, b) => (dir === 'tb' ? a.worldX - b.worldX : a.worldY - b.worldY) || a.index - b.index
      )

    if (matchingPorts.length > 0) {
      reqs.forEach((req, idx) => {
        let chosen: PlacedPort
        if (matchingPorts.length === 1) {
          chosen = matchingPorts[0]
        } else if (reqs.length === 1) {
          chosen = matchingPorts.reduce((best, cand) => {
            const dCand = Math.abs((dir === 'tb' ? cand.worldX : cand.worldY) - req.peerCrossCoord)
            const dBest = Math.abs((dir === 'tb' ? best.worldX : best.worldY) - req.peerCrossCoord)
            return dCand < dBest ? cand : best
          })
        } else if (reqs.length <= matchingPorts.length) {
          const slot = Math.round((idx * (matchingPorts.length - 1)) / (reqs.length - 1))
          chosen = matchingPorts[slot]
        } else {
          chosen = matchingPorts[idx % matchingPorts.length]
        }

        counts[chosen.index]++
        if (req.side === 'from') edgePorts[req.edgeIdx].fromPortIdx = chosen.index
        else edgePorts[req.edgeIdx].toPortIdx = chosen.index
      })
    } else {
      for (const req of reqs) {
        let bestPort = dev.ports[0]
        let bestScore = Infinity
        for (const cand of dev.ports) {
          const dist = Math.hypot(cand.worldX - req.peerPoint[0], cand.worldY - req.peerPoint[1])
          const score = dist + counts[cand.index] * 60
          if (score < bestScore) {
            bestScore = score
            bestPort = cand
          }
        }
        counts[bestPort.index]++
        if (req.side === 'from') edgePorts[req.edgeIdx].fromPortIdx = bestPort.index
        else edgePorts[req.edgeIdx].toPortIdx = bestPort.index
      }
    }
  }

  return { edgePorts, usedCountByPort }
}
