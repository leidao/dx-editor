import { Group, Img, Line, type Object2D } from '@dx/canvas'
import { getLineRole, isBusbar, isBusbarConnection, isPortConnection, type WireConnections } from '@/shared/wireConnections'

export type TracePort = { target: Img, portIndex: number }
export type OpenEnd = { wire: Line, side: 'start' | 'end' }
export type CircuitTrace = { wires: Line[], busbars: Line[], ports: TracePort[], open: OpenEnd[] }

type Join = { pin: TracePort | Line, wires: Line[] }

/** Follow only explicit drawing connections. A tap anywhere along one bus
 * joins the whole bus. Two pins on a device are always separate, even if a
 * monitoring point currently says the switch is closed. */
export function traceCircuit(root: Group, start: Object2D, portIndex = 0): CircuitTrace {
  const result: CircuitTrace = { wires:[], busbars:[], ports:[], open:[] }
  const targets = new Map<string, Img | Line>()
  const ports = new Map<Img | Line, Map<number, Join>>()
  const ends = new Map<Line, { start?: Join, end?: Join }>()
  root.traverse(node => {
    if (node instanceof Img || isBusbar(node)) targets.set(node.uuid, node)
    else if (node instanceof Line && getLineRole(node) === 'wire') ends.set(node, {})
  })
  function join(target: Img | Line, index: number): Join {
    let device = ports.get(target)
    if (!device) ports.set(target, device = new Map())
    let entry = device.get(index)
    if (!entry) {
      entry = { pin: target instanceof Img ? {target,portIndex:index} : target, wires:[] }
      device.set(index,entry)
    }
    return entry
  }
  for (const [wire, pair] of ends) {
    const links: WireConnections = wire.userData.connections ?? {}
    for (const side of ['start','end'] as const) {
      const link = links[side]
      if (!link) continue
      const target = targets.get(link.targetId)
      if (target instanceof Img && isPortConnection(link) && target.userData.ellipseData?.[link.portIndex]) {
        pair[side] = join(target,link.portIndex)
      } else if (target instanceof Line && isBusbarConnection(link) && link.segmentIndex + 1 < target.pointCount) {
        pair[side] = join(target,0)
      }
      pair[side]?.wires.push(wire)
    }
  }

  const seen = new Set<Join>()
  const pending = new Set<Line>()
  function visit(at: Join) {
    if (seen.has(at)) return
    seen.add(at)
    if (at.pin instanceof Line) result.busbars.push(at.pin)
    else result.ports.push(at.pin)
    for (const wire of at.wires) pending.add(wire)
  }
  if (start instanceof Img && start.userData.ellipseData?.[portIndex]) visit(join(start,portIndex))
  else if (isBusbar(start)) visit(join(start,0))
  else if (start instanceof Line && ends.has(start)) pending.add(start)

  // Set iterators also visit newly added entries. This handles large loops
  // without recursion or repeated scans of a common bus.
  for (const wire of pending) {
    result.wires.push(wire)
    const pair = ends.get(wire)!
    for (const side of ['start','end'] as const) {
      const at = pair[side]
      if (at) visit(at)
      else result.open.push({wire,side})
    }
  }
  return result
}
