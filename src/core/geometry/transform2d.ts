import { getSymbolPorts, type IObject, type SymbolPortDir } from '#core/types'
import type { DocIndex } from '#core/doc/types'
import { isEffectiveBusbar } from '#core/topology/lineRole'

/**
 * 2D 仿射矩阵 6 元组 [a, b, c, d, tx, ty]，对应 dxCanvas Matrix3 列主序元素：
 * [ e[0]=a, e[1]=b, 0,  e[3]=c, e[4]=d, 0,  e[6]=tx, e[7]=ty, 1 ]
 * 点变换公式：wx = a * x + c * y + tx,  wy = b * x + d * y + ty
 */
export type Affine2D = readonly [number, number, number, number, number, number]

export const IDENTITY_AFFINE: Affine2D = [1, 0, 0, 1, 0, 0]

const PORT_DIR_VECTORS: Record<SymbolPortDir, readonly [number, number]> = {
  up: [0, -1],
  right: [1, 0],
  down: [0, 1],
  left: [-1, 0]
}

const PORT_DIR_ANGLES: Record<SymbolPortDir, number> = {
  right: 0,
  down: 90,
  left: 180,
  up: 270
}

/** 严格复刻 dxCanvas Matrix3.compose(px, py, rotate, sx, sy) */
export function composeAffine(
  px: number,
  py: number,
  rotate: number,
  sx: number,
  sy: number
): Affine2D {
  if (rotate === 0) return [sx, 0, 0, sy, px, py]
  const c = Math.cos(rotate)
  const s = Math.sin(rotate)
  return [c * sx, s * sx, -s * sy, c * sy, px, py]
}

/** 严格复刻 dxCanvas Matrix3.multiplyMatrices(a, b) */
export function multiplyAffine(a: Affine2D, b: Affine2D): Affine2D {
  const [a0, a1, a2, a3, a4, a5] = a
  const [b0, b1, b2, b3, b4, b5] = b
  return [
    a0 * b0 + a2 * b1,
    a1 * b0 + a3 * b1,
    a0 * b2 + a2 * b3,
    a1 * b2 + a3 * b3,
    a0 * b4 + a2 * b5 + a4,
    a1 * b4 + a3 * b5 + a5
  ]
}

/** 右乘平移矩阵 m * Translate(ox, oy)（对应 Img/Text 的 contentWorldMatrixRef） */
export function translateAffine(m: Affine2D, ox: number, oy: number): Affine2D {
  return [
    m[0],
    m[1],
    m[2],
    m[3],
    m[0] * ox + m[2] * oy + m[4],
    m[1] * ox + m[3] * oy + m[5]
  ]
}

export function determinantAffine(m: Affine2D): number {
  return m[0] * m[3] - m[1] * m[2]
}

/** 严格复刻 dxCanvas Matrix3.invert() 的浮点运算次序；奇异矩阵返回 null */
export function invertAffine(m: Affine2D): Affine2D | null {
  const n11 = m[0]
  const n21 = m[1]
  const n12 = m[2]
  const n22 = m[3]
  const n13 = m[4]
  const n23 = m[5]
  const t11 = n22
  const t12 = -n12
  const t13 = n23 * n12 - n22 * n13
  const det = n11 * t11 + n21 * t12
  if (det === 0 || !Number.isFinite(det)) return null
  const detInv = 1 / det
  return [
    t11 * detInv,
    -n21 * detInv,
    t12 * detInv,
    n11 * detInv,
    t13 * detInv,
    (n21 * n13 - n23 * n11) * detInv
  ]
}

export function applyAffineToPoint(m: Affine2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/** 提取纯数据图元的局部变换矩阵（对应 Object2D.localMatrixRef） */
export function getNodeLocalMatrix(record: IObject): Affine2D {
  const px = Array.isArray(record.position) && typeof record.position[0] === 'number' ? record.position[0] : 0
  const py = Array.isArray(record.position) && typeof record.position[1] === 'number' ? record.position[1] : 0
  const sx = Array.isArray(record.scale) && typeof record.scale[0] === 'number' ? record.scale[0] : 1
  const sy = Array.isArray(record.scale) && typeof record.scale[1] === 'number' ? record.scale[1] : 1
  const rotate = typeof record.rotate === 'number' ? record.rotate : 0
  return composeAffine(px, py, rotate, sx, sy)
}

/** 仅 Img 与 Text 具有生效的内容绘制偏移（Ellipse 等历史废弃 offset 在 dxCanvas 中显式忽略） */
export function getNodeContentOffset(record: IObject): [number, number] {
  if ((record.tag === 'Img' || record.tag === 'Text') && Array.isArray(record.offset)) {
    const ox = typeof record.offset[0] === 'number' ? record.offset[0] : 0
    const oy = typeof record.offset[1] === 'number' ? record.offset[1] : 0
    return [ox, oy]
  }
  return [0, 0]
}

/** 由锚点世界矩阵推导内容世界矩阵（anchorWorldMatrix * Translate(offset)） */
export function getContentMatrixFromAnchor(record: IObject, anchorWorldMatrix: Affine2D): Affine2D {
  if (record.tag !== 'Img' && record.tag !== 'Text') return anchorWorldMatrix
  const [ox, oy] = getNodeContentOffset(record)
  return translateAffine(anchorWorldMatrix, ox, oy)
}

/**
 * 利用 DocIndex.byUuid 的 parentUuid 链以 O(嵌套深度) 精确计算节点 anchorWorldMatrix。
 * 严格遵循从顶层父组到子节点的左结合乘序 ((G1 * G2) * ... * Node)，与 Object2D.anchorWorldMatrixRef 逐位一致。
 */
export function getAnchorWorldMatrix(index: DocIndex, uuid: string): Affine2D | null {
  const entry = index.byUuid.get(uuid)
  if (!entry) return null
  if (entry.parentUuid === null) return getNodeLocalMatrix(entry.record)

  const chain: IObject[] = [entry.record]
  let curr: string | null = entry.parentUuid
  let depthGuard = 0
  while (curr !== null) {
    if (++depthGuard > 64) return null
    const anc = index.byUuid.get(curr)
    if (!anc) return null
    chain.push(anc.record)
    curr = anc.parentUuid
  }

  let mat = getNodeLocalMatrix(chain[chain.length - 1])
  for (let i = chain.length - 2; i >= 0; i--) {
    mat = multiplyAffine(mat, getNodeLocalMatrix(chain[i]))
  }
  return mat
}

/** 计算节点内容世界矩阵（对应 Object2D.contentWorldMatrixRef / Img.moMatrix） */
export function getContentWorldMatrix(index: DocIndex, uuid: string): Affine2D | null {
  const entry = index.byUuid.get(uuid)
  if (!entry) return null
  const anchor = getAnchorWorldMatrix(index, uuid)
  return anchor ? getContentMatrixFromAnchor(entry.record, anchor) : null
}

/** 读取 Img 尺寸（缺省 [300, 150]，严格对齐 dxCanvas Img._size 默认值） */
export function getImgSize(record: IObject): [number, number] {
  const sx = Array.isArray(record.size) && typeof record.size[0] === 'number' ? record.size[0] : 300
  const sy = Array.isArray(record.size) && typeof record.size[1] === 'number' ? record.size[1] : 150
  return [sx, sy]
}

/** 纯数据计算 Img 图元指定端口的世界坐标（严格对齐 getPortWorldPoint 与 getSymbolPorts 规矩） */
export function computePortWorldPoint(
  record: IObject,
  anchorWorldMatrix: Affine2D,
  portIndex: number
): [number, number] | null {
  if (record.tag !== 'Img' || !Number.isInteger(portIndex) || portIndex < 0) return null
  const port = getSymbolPorts(record)[portIndex]
  if (
    !port ||
    typeof port.x !== 'number' ||
    typeof port.y !== 'number' ||
    !Number.isFinite(port.x) ||
    !Number.isFinite(port.y)
  ) {
    return null
  }
  const [sizeX, sizeY] = getImgSize(record)
  const rawPortSize = record.userData?.portSize
  const baseWidth =
    Array.isArray(rawPortSize) && typeof rawPortSize[0] === 'number' && Number.isFinite(rawPortSize[0])
      ? rawPortSize[0]
      : sizeX
  const baseHeight =
    Array.isArray(rawPortSize) && typeof rawPortSize[1] === 'number' && Number.isFinite(rawPortSize[1])
      ? rawPortSize[1]
      : sizeY
  const x = baseWidth > 0 ? (port.x * sizeX) / baseWidth : port.x
  const y = baseHeight > 0 ? (port.y * sizeY) / baseHeight : port.y
  const contentMat = getContentMatrixFromAnchor(record, anchorWorldMatrix)
  return applyAffineToPoint(contentMat, x, y)
}

export function getPortWorldPointById(
  index: DocIndex,
  targetUuid: string,
  portIndex: number
): [number, number] | null {
  const entry = index.byUuid.get(targetUuid)
  if (!entry || entry.record.tag !== 'Img') return null
  const anchor = getAnchorWorldMatrix(index, targetUuid)
  return anchor ? computePortWorldPoint(entry.record, anchor, portIndex) : null
}

/** 纯数据计算端口在世界变换下的量化正交出线方向 */
export function computePortWorldDirection(
  record: IObject,
  anchorWorldMatrix: Affine2D,
  portIndex: number
): SymbolPortDir | undefined {
  if (record.tag !== 'Img' || !Number.isInteger(portIndex) || portIndex < 0) return undefined
  const dir = getSymbolPorts(record)[portIndex]?.dir
  if (dir !== 'up' && dir !== 'right' && dir !== 'down' && dir !== 'left') return undefined
  const [dx, dy] = PORT_DIR_VECTORS[dir]
  const [a, b, c, d] = anchorWorldMatrix
  const [sizeX, sizeY] = getImgSize(record)
  const sx = sizeX < 0 ? -1 : 1
  const sy = sizeY < 0 ? -1 : 1
  const wx = a * (dx * sx) + c * (dy * sy)
  const wy = b * (dx * sx) + d * (dy * sy)
  if (!Number.isFinite(wx) || !Number.isFinite(wy) || (Math.abs(wx) < 1e-12 && Math.abs(wy) < 1e-12)) {
    return undefined
  }
  return Math.abs(wx) >= Math.abs(wy) ? (wx >= 0 ? 'right' : 'left') : (wy >= 0 ? 'down' : 'up')
}

export function computePortWorldAngle(
  record: IObject,
  anchorWorldMatrix: Affine2D,
  portIndex: number
): number | undefined {
  const dir = computePortWorldDirection(record, anchorWorldMatrix, portIndex)
  return dir ? PORT_DIR_ANGLES[dir] : undefined
}

/** 纯数据计算有效母线（isEffectiveBusbar）指定线段比例处的世界坐标 */
export function computeBusbarWorldPoint(
  record: IObject,
  anchorWorldMatrix: Affine2D,
  segmentIndex: number,
  ratio: number
): [number, number] | null {
  if (!isEffectiveBusbar(record)) return null
  if (
    !Number.isInteger(segmentIndex) ||
    segmentIndex < 0 ||
    !Number.isFinite(ratio) ||
    ratio < 0 ||
    ratio > 1
  ) {
    return null
  }
  const pts = record.points
  if (!Array.isArray(pts) || segmentIndex + 1 >= pts.length) return null
  const pa = pts[segmentIndex]
  const pb = pts[segmentIndex + 1]
  if (
    !Array.isArray(pa) ||
    !Array.isArray(pb) ||
    typeof pa[0] !== 'number' ||
    typeof pa[1] !== 'number' ||
    typeof pb[0] !== 'number' ||
    typeof pb[1] !== 'number' ||
    !Number.isFinite(pa[0]) ||
    !Number.isFinite(pa[1]) ||
    !Number.isFinite(pb[0]) ||
    !Number.isFinite(pb[1])
  ) {
    return null
  }
  const wa = applyAffineToPoint(anchorWorldMatrix, pa[0], pa[1])
  const wb = applyAffineToPoint(anchorWorldMatrix, pb[0], pb[1])
  return [wa[0] + (wb[0] - wa[0]) * ratio, wa[1] + (wb[1] - wa[1]) * ratio]
}

export function getBusbarWorldPointById(
  index: DocIndex,
  targetUuid: string,
  segmentIndex: number,
  ratio: number
): [number, number] | null {
  const entry = index.byUuid.get(targetUuid)
  if (!entry || !isEffectiveBusbar(entry.record)) return null
  const anchor = getAnchorWorldMatrix(index, targetUuid)
  return anchor ? computeBusbarWorldPoint(entry.record, anchor, segmentIndex, ratio) : null
}
