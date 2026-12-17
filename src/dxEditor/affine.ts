import { Matrix3, type Object2D } from '@/dxCanvas'

export type Pose = {
  position: [number, number]
  scale: [number, number]
  rotate: number
}

const projectLimit = 1e9 // 与 monitor/document.ts 的工程数值范围一致
const tolerance = 1e-10
const lossy = '无法无损变换，请选择上级组合操作'

function checkRebuilt(expected: Matrix3, actual: Matrix3) {
  const e = expected.elements
  const r = actual.elements
  for (const i of [0, 3]) {
    const error = Math.hypot(r[i] - e[i], r[i + 1] - e[i + 1])
    if (error > tolerance * Math.hypot(e[i], e[i + 1])) throw new Error(lossy)
  }
  for (const i of [6, 7]) {
    if (Math.abs(r[i] - e[i]) > tolerance * Math.max(1, Math.abs(e[i]))) throw new Error(lossy)
  }
}

function compose(pose: Pose) {
  return new Matrix3().scale(...pose.scale).rotate(pose.rotate).translate(...pose.position)
}

/** v2 仅能保存平移、旋转及带符号的缩放。 */
export function poseFromMatrix(matrix: Matrix3): Pose {
  const [a, b, p, c, d, q, x, y, w] = matrix.elements
  // Matrix3.invert 的齐次分量由 det * (1 / det) 得到，可能差一个舍入单位。
  if (![a, b, c, d, x, y, w].every(Number.isFinite) || p !== 0 || q !== 0 || Math.abs(w - 1) > Number.EPSILON) {
    throw new Error('图形变换矩阵无效')
  }
  const width = Math.hypot(a, b)
  const height = Math.hypot(c, d)
  // 原分量严格限值，仅允许旋转后求轴长时的浮点舍入，输出仍限制在工程范围内。
  if (matrix.elements.some(n => Math.abs(n) > projectLimit) ||
      Math.max(width, height) > projectLimit * (1 + 2 * Number.EPSILON)) {
    throw new Error('图形位置或缩放超出工程允许范围')
  }
  if (!width || !height) throw new Error('图形变换矩阵不可逆')

  // 逐列归一化，避免大轴掩盖小轴上的错切，或极小缩放使行列式下溢。
  const ux = a / width, uy = b / width
  const vx = c / height, vy = d / height
  const det = ux * vy - uy * vx
  if (!det) throw new Error('图形变换矩阵不可逆')
  if (Math.abs(ux * vx + uy * vy) > tolerance) throw new Error(lossy)

  // 轴对齐的翻转直接保留符号，避免引入 sin(π) 在极端父缩放下放大的误差。
  const sx = b === 0 ? a : Math.sign(det) * Math.min(width, projectLimit)
  const sy = b === 0 ? d : Math.min(height, projectLimit)
  const rotate = b === 0 ? 0 : Math.atan2(b / sx, a / sx)
  const pose: Pose = { position: [x, y], scale: [sx, sy], rotate }
  checkRebuilt(matrix, compose(pose))
  return pose
}

function worldMatrices(node: Object2D) {
  const { minX, minY, maxX, maxY, x, y } = node.bounds
  if (![minX, minY, maxX, maxY, x, y].every(Number.isFinite) || minX > maxX || minY > maxY) {
    throw new Error('图形边界无效，无法变换空组或非法图形')
  }
  const parent = node.parent?.worldMatrix ?? new Matrix3()
  // Text.worldMatrix 和 Img.moMatrix 含绘制偏移，不能再把 offset 写入 position。
  const world = new Matrix3().multiplyMatrices(parent, node.matrix)
  return { parent, world }
}

export function worldPose(node: Object2D): Pose {
  return poseFromMatrix(worldMatrices(node).world)
}

export function transformedPose(node: Object2D, change: { rotate: number } | { flip: 'x' | 'y' }): Pose {
  const { parent, world } = worldMatrices(node)
  const det = parent.determinant()
  if (!Number.isFinite(det) || !det) throw new Error('父组变换矩阵不可逆')

  const { x, y } = node.bounds
  world.translate(-x, -y)
  if ('rotate' in change) world.rotate(change.rotate)
  else if (change.flip === 'x') world.scale(-1, 1)
  else world.scale(1, -1)
  world.translate(x, y)
  const pose = poseFromMatrix(parent.clone().invert().multiply(world))
  // 局部矩阵的舍入误差可能在非等比父组中被放大。
  checkRebuilt(world, parent.clone().multiply(compose(pose)))
  return pose
}
