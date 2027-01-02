import { DisjointSet } from '#core/topology/topologyCore'
import { getSymbolPorts, Group, Img, Line, type Object2D } from '@dx/canvas'
import {
  getLineRole,
  isBusbar,
  isBusbarConnection,
  isPortConnection,
  type WireConnections
} from './wirePortSpatial'

export type ElectricalNet = {
  id: number
  wires: Line[]
  busbars: Line[]
}

export type WireTopology = {
  nets: ElectricalNet[]
  wireNet: Map<Line, number>
  busbarNet: Map<Line, number>
  wireCount: number
  busbarCount: number
}

export function isWorldVisibleInRoot(node: Object2D, root: Group): boolean {
  let curr: Object2D | undefined = node
  while (curr && curr !== root) {
    if (!curr.visible) return false
    if (curr.parent === root && !curr.enableCamera) return false
    curr = curr.parent
  }
  return true
}

/**
 * 仅依据显式电气连接（设备端口、母线挂点、显式连接点）划分全图电气网络。
 * 视觉交叉、损坏引用及手绘线条绝不合并网络；设备不同端口保持独立。
 */
export function buildElectricalNets(root: Group): WireTopology {
  const targets = new Map<string, Img | Line>()
  const wires: Line[] = []
  const busbars: Line[] = []

  root.traverse(node => {
    if (node instanceof Img) {
      targets.set(node.uuid, node)
    } else if (node instanceof Line) {
      const role = getLineRole(node)
      if (role === 'busbar') {
        targets.set(node.uuid, node)
        busbars.push(node)
      } else if (role === 'wire') {
        wires.push(node)
      }
    }
  })

  const busbarIndex = new Map<Line, number>()
  busbars.forEach((bus, i) => busbarIndex.set(bus, wires.length + i))

  const pinIds = new Map<string, number>()
  let totalNodes = wires.length + busbars.length
  const edges: Array<[number, number]> = []

  for (let i = 0; i < wires.length; i++) {
    const wire = wires[i]
    const links: WireConnections = wire.userData?.connections ?? {}
    for (const side of ['start', 'end'] as const) {
      const link = links[side]
      if (!link) continue
      const target = targets.get(link.targetId)
      if (target instanceof Img && isPortConnection(link) && getSymbolPorts(target)[link.portIndex]) {
        const key = `${target.uuid}:${link.portIndex}`
        let pin = pinIds.get(key)
        if (pin === undefined) {
          pin = totalNodes++
          pinIds.set(key, pin)
        }
        edges.push([i, pin])
      } else if (
        target instanceof Line &&
        isBusbar(target) &&
        isBusbarConnection(link) &&
        link.segmentIndex + 1 < target.pointCount
      ) {
        const busIdx = busbarIndex.get(target)
        if (busIdx !== undefined) edges.push([i, busIdx])
      }
    }
  }

  const dsu = new DisjointSet(totalNodes)
  for (const [a, b] of edges) dsu.union(a, b)

  const netMap = new Map<number, ElectricalNet>()
  const wireNet = new Map<Line, number>()
  const busbarNet = new Map<Line, number>()
  let nextNetId = 1

  const getNet = (rootIdx: number) => {
    let net = netMap.get(rootIdx)
    if (!net) {
      net = { id: nextNetId++, wires: [], busbars: [] }
      netMap.set(rootIdx, net)
    }
    return net
  }

  for (let i = 0; i < wires.length; i++) {
    const net = getNet(dsu.find(i))
    net.wires.push(wires[i])
    wireNet.set(wires[i], net.id)
  }
  for (let i = 0; i < busbars.length; i++) {
    const bus = busbars[i]
    const net = getNet(dsu.find(wires.length + i))
    net.busbars.push(bus)
    busbarNet.set(bus, net.id)
  }

  return {
    nets: Array.from(netMap.values()),
    wireNet,
    busbarNet,
    wireCount: wires.length,
    busbarCount: busbars.length
  }
}
