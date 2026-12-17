import { Line, type Object2D } from '@/dxCanvas'
import type { Pose } from './affine'

export function applyPose(node: Object2D, pose: Pose) {
  node.position.fromArray(pose.position)
  node.scale.fromArray(pose.scale)
  node.rotate = pose.rotate
  node.computeBoundsBox(true)
}

/** Translate by a world-space vector, even when the owning group is rotated. */
export function translateWorld(node: Object2D, dx: number, dy: number) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return
  const links = node.userData.connections
  // A fully anchored two-point wire has no free control point. Sync moves it with its terminals.
  if (node instanceof Line && links?.start && links?.end && node.getPoints().length === 2) return
  if (node.parent && node.parent.tag !== 'Scene') {
    const [a, b, , c, d] = node.parent.worldMatrix.clone().invert().elements
    node.position.x += a * dx + c * dy
    node.position.y += b * dx + d * dy
  } else {
    node.position.x += dx
    node.position.y += dy
  }
  node.computeBoundsBox(true)
}
