import type { IObject } from '#core/types'

export class DisjointSet {
  private parent: number[]
  constructor(size: number) {
    this.parent = Array.from({ length: size }, (_, i) => i)
  }
  find(x: number): number {
    let root = x
    while (this.parent[root] !== root) root = this.parent[root]
    let curr = x
    while (curr !== root) {
      const next = this.parent[curr]
      this.parent[curr] = root
      curr = next
    }
    return root
  }
  union(a: number, b: number) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[rb] = ra
  }
}

/** 2D 仿射矩阵 [a, b, c, d, tx, ty]，与 dxCanvas Matrix3 列主序变换完全一致 */
export type Affine2D = readonly [number, number, number, number, number, number]

export const IDENTITY_AFFINE: Affine2D = [1, 0, 0, 1, 0, 0]

export function localAffineOf(node: IObject): Affine2D {
  const [px, py] = Array.isArray(node.position) ? node.position : [0, 0]
  const [sx, sy] = Array.isArray(node.scale) ? node.scale : [1, 1]
  const rotate = typeof node.rotate === 'number' && Number.isFinite(node.rotate) ? node.rotate : 0
  if (rotate === 0) {
    return [sx, 0, 0, sy, px, py]
  }
  const c = Math.cos(rotate)
  const s = Math.sin(rotate)
  return [c * sx, s * sx, -s * sy, c * sy, px, py]
}

export function multiplyAffine(p: Affine2D, l: Affine2D): Affine2D {
  const [pa, pb, pc, pd, ptx, pty] = p
  const [la, lb, lc, ld, ltx, lty] = l
  return [
    pa * la + pc * lb,
    pb * la + pd * lb,
    pa * lc + pc * ld,
    pb * lc + pd * ld,
    pa * ltx + pc * lty + ptx,
    pb * ltx + pd * lty + pty
  ]
}

export function applyAffineToPoint(m: Affine2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}
