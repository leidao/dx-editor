import type { Img, Line, Object2D } from '@/dxCanvas'
import { getConnectionWorldPoint, type syncWireConnections, type WireConnection } from '@/dxEditor/wireConnections'

export type MovingEnd = {
  target: Img | Line, connection: WireConnection, wire: Line, root: Object2D, end: 'start' | 'end'
}

/** Preview topology is fixed. Index each end under the rotations which change
 * the transform between the wire and its target. Shared ancestors cancel out. */
export function attachMovingEnds(
  { targets, wires }: ReturnType<typeof syncWireConnections>,
  rotations: Map<Object2D, MovingEnd[]>
) {
  if (!rotations.size) return
  for (const wire of wires) {
    let root: Object2D = wire
    while (root.parent?.parent) root = root.parent
    for (const end of ['start', 'end'] as const) {
      const connection: WireConnection | undefined = wire.userData.connections?.[end]
      if (!connection) continue
      const target = targets.get(connection.targetId)
      if (!target) continue
      const affected = new Set<MovingEnd[]>()
      for (let node: Object2D | undefined = wire; node; node = node.parent) {
        const ends = rotations.get(node)
        if (ends) affected.add(ends)
      }
      for (let node: Object2D | undefined = target; node; node = node.parent) {
        const ends = rotations.get(node)
        if (ends && !affected.delete(ends)) affected.add(ends)
      }
      if (!affected.size) continue
      const link = { target, connection, wire, root, end }
      for (const ends of affected) ends.push(link)
    }
  }
}

export function alignMovingEnds(ends: Set<MovingEnd>, changedRoots: Set<Object2D>) {
  for (const { wire, end, target, connection, root } of ends) {
    const world = getConnectionWorldPoint(target, connection)
    if (!world) continue
    const matrix = wire.worldMatrix
    if (!matrix.determinant()) continue
    const local = world.applyMatrix3(matrix.invert())
    if (wire.moveEndpoint(end, local)) changedRoots.add(root)
  }
}
