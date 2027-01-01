export interface SpatialBoundsLike {
  readonly min: { readonly x: number; readonly y: number }
  readonly max: { readonly x: number; readonly y: number }
}

export interface SpatialNode {
  readonly tag: string
  readonly bounds: SpatialBoundsLike
  readonly parent?: SpatialNode
  readonly children?: readonly SpatialNode[]
  _paintOrder: number
  _lastQueryTag: number
  _gridSpan: [number, number, number, number, number] | null
}

const INV_CELL = 1 / 128
const MAX_CELL_SPAN = 64
const COORD_LIM = 33554431
const KEY_OFF = 33554432
const KEY_STRIDE = 67108864

function cellKey(cx: number, cy: number): number {
  return (cx + KEY_OFF) * KEY_STRIDE + (cy + KEY_OFF)
}

function compareRealTreeOrderDesc(a: SpatialNode, b: SpatialNode): number {
  if (a === b) return 0
  let da = 0, db = 0
  for (let p = a.parent; p; p = p.parent) da++
  for (let p = b.parent; p; p = p.parent) db++
  const origDa = da, origDb = db
  let ca: SpatialNode = a, cb: SpatialNode = b
  while (da > db) { ca = ca.parent!; da-- }
  while (db > da) { cb = cb.parent!; db-- }
  if (ca === cb) return origDb - origDa
  while (ca.parent && ca.parent !== cb.parent) {
    ca = ca.parent
    cb = cb.parent!
  }
  const siblings = ca.parent?.children
  if (Array.isArray(siblings)) {
    const ia = siblings.indexOf(ca), ib = siblings.indexOf(cb)
    if (ia !== -1 && ib !== -1 && ia !== ib) return ib - ia
  }
  return b._paintOrder - a._paintOrder
}

function sortRealTreeDesc<T extends SpatialNode>(arr: T[]): T[] {
  const len = arr.length
  if (len <= 1) return arr
  if (len <= 16) {
    for (let i = 1; i < len; i++) {
      const cur = arr[i]
      let j = i - 1
      while (j >= 0 && compareRealTreeOrderDesc(arr[j], cur) > 0) { arr[j + 1] = arr[j]; j-- }
      arr[j + 1] = cur
    }
    return arr
  }
  return arr.sort(compareRealTreeOrderDesc)
}

function sortDesc<T extends SpatialNode>(arr: T[]): T[] {
  const len = arr.length
  if (len <= 1) return arr
  if (len <= 24) {
    for (let i = 1; i < len; i++) {
      const cur = arr[i], order = cur._paintOrder
      let j = i - 1
      while (j >= 0 && arr[j]._paintOrder < order) { arr[j + 1] = arr[j]; j-- }
      arr[j + 1] = cur
    }
    return arr
  }
  return arr.sort((a, b) => b._paintOrder - a._paintOrder)
}

function isValidBox(b: SpatialBoundsLike): boolean {
  const { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } } = b
  return x0 <= x1 && y0 <= y1 && Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(x1) && Number.isFinite(y1)
}

/** 128px 世界坐标均匀空间哈希网格（零依赖，缓存整数跨度 + 差集更新 + oversizedSet） */
export class SpatialHashGrid<TNode extends SpatialNode> {
  private readonly cells = new Map<number, Set<TNode>>()
  private readonly oversizedSet = new Set<TNode>()
  private readonly indexedSet = new Set<TNode>()
  private readonly dirtyNodes = new Set<TNode>()
  private structureDirty = true
  private queryEpoch = 0
  private _bucketMutations = 0

  constructor(private readonly root?: { readonly children: readonly TNode[] }) {}

  get bucketMutationCount(): number { return this._bucketMutations }
  get oversizedCount(): number { return this.oversizedSet.size }
  get activeCellCount(): number { return this.cells.size }

  markStructureDirty(): void { this.structureDirty = true }
  markNodeDirty(node: TNode): void { if (this.indexedSet.has(node)) this.dirtyNodes.add(node) }

  private _addCell(cx: number, cy: number, node: TNode): void {
    const key = cellKey(cx, cy)
    let bucket = this.cells.get(key)
    if (!bucket) { bucket = new Set<TNode>(); this.cells.set(key, bucket) }
    bucket.add(node)
    this._bucketMutations++
  }

  private _delCell(cx: number, cy: number, node: TNode): void {
    const key = cellKey(cx, cy)
    const bucket = this.cells.get(key)
    if (bucket && bucket.delete(node)) {
      this._bucketMutations++
      if (bucket.size === 0) this.cells.delete(key)
    }
  }

  private _removeFromBuckets(node: TNode): void {
    const span = node._gridSpan
    if (!span || span[4] === 0) return
    if (span[4] === 2) {
      if (this.oversizedSet.delete(node)) this._bucketMutations++
    } else if (span[4] === 1) {
      for (let cx = span[0]; cx <= span[2]; cx++) {
        for (let cy = span[1]; cy <= span[3]; cy++) this._delCell(cx, cy, node)
      }
    }
    span[4] = 0
  }

  private _rebuildStructure(): void {
    this.structureDirty = false
    if (!this.root) return
    const nextIndexed = new Set<TNode>()
    let order = 0
    const walk = (list: readonly TNode[]) => {
      for (let i = 0; i < list.length; i++) {
        const node = list[i]
        node._paintOrder = ++order
        nextIndexed.add(node)
        if (!this.indexedSet.has(node)) this.dirtyNodes.add(node)
        if (node.tag === 'Group' && Array.isArray(node.children)) {
          walk(node.children)
        }
      }
    }
    walk(this.root.children)
    for (const old of this.indexedSet) {
      if (!nextIndexed.has(old)) {
        this._removeFromBuckets(old)
        old._gridSpan = null
        this.dirtyNodes.delete(old)
      }
    }
    this.indexedSet.clear()
    for (const n of nextIndexed) this.indexedSet.add(n)
  }

  private _syncNode(node: TNode): void {
    const b = node.bounds
    if (!isValidBox(b)) { this._removeFromBuckets(node); return }
    const minCx = Math.floor(b.min.x * INV_CELL), minCy = Math.floor(b.min.y * INV_CELL)
    const maxCx = Math.floor(b.max.x * INV_CELL), maxCy = Math.floor(b.max.y * INV_CELL)
    const spanCells = (maxCx - minCx + 1) * (maxCy - minCy + 1)
    const oversized = spanCells > MAX_CELL_SPAN || minCx < -COORD_LIM || maxCx > COORD_LIM || minCy < -COORD_LIM || maxCy > COORD_LIM
    const span = node._gridSpan

    if (span !== null) {
      if (oversized && span[4] === 2) return
      if (!oversized && span[4] === 1) {
        const [o0, o1, o2, o3] = span
        if (o0 === minCx && o1 === minCy && o2 === maxCx && o3 === maxCy) return
        for (let cx = o0; cx <= o2; cx++) {
          for (let cy = o1; cy <= o3; cy++) {
            if (cx < minCx || cx > maxCx || cy < minCy || cy > maxCy) this._delCell(cx, cy, node)
          }
        }
        for (let cx = minCx; cx <= maxCx; cx++) {
          for (let cy = minCy; cy <= maxCy; cy++) {
            if (cx < o0 || cx > o2 || cy < o1 || cy > o3) this._addCell(cx, cy, node)
          }
        }
        span[0] = minCx; span[1] = minCy; span[2] = maxCx; span[3] = maxCy
        return
      }
    }

    this._removeFromBuckets(node)
    const target = span ?? (node._gridSpan = [0, 0, 0, 0, 0])
    if (oversized) {
      this.oversizedSet.add(node)
      this._bucketMutations++
      target[4] = 2
    } else {
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cy = minCy; cy <= maxCy; cy++) this._addCell(cx, cy, node)
      }
      target[0] = minCx; target[1] = minCy; target[2] = maxCx; target[3] = maxCy; target[4] = 1
    }
  }

  /** 帧级绘制顺序同步：零分配刷新 _paintOrder，若检测到绕过 add/remove 的成员变更则自动标记结构脏 */
  syncPaintOrder(): void {
    if (this.structureDirty || !this.root) return
    let order = 0
    let count = 0
    const walk = (list: readonly TNode[]): boolean => {
      for (let i = 0; i < list.length; i++) {
        const node = list[i]
        if (!this.indexedSet.has(node)) { this.structureDirty = true; return false }
        node._paintOrder = ++order
        count++
        if (node.tag === 'Group' && Array.isArray(node.children)) {
          if (!walk(node.children)) return false
        }
      }
      return true
    }
    if (walk(this.root.children) && count !== this.indexedSet.size) {
      this.structureDirty = true
    }
  }

  flush(): void {
    if (this.structureDirty) this._rebuildStructure()
    if (this.dirtyNodes.size === 0) return
    for (const node of this.dirtyNodes) {
      if (this.indexedSet.has(node)) this._syncNode(node)
    }
    this.dirtyNodes.clear()
  }

  queryPoint(wx: number, wy: number): TNode[] {
    this.flush()
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return []
    const res: TNode[] = []
    const cx = Math.floor(wx * INV_CELL), cy = Math.floor(wy * INV_CELL)
    if (cx >= -COORD_LIM && cx <= COORD_LIM && cy >= -COORD_LIM && cy <= COORD_LIM) {
      const bucket = this.cells.get(cellKey(cx, cy))
      if (bucket) {
        for (const node of bucket) {
          if (node.tag === 'Group') continue
          const b = node.bounds
          if (wx >= b.min.x && wx <= b.max.x && wy >= b.min.y && wy <= b.max.y) res.push(node)
        }
      }
    }
    for (const node of this.oversizedSet) {
      if (node.tag === 'Group') continue
      const b = node.bounds
      if (wx >= b.min.x && wx <= b.max.x && wy >= b.min.y && wy <= b.max.y) res.push(node)
    }
    return sortRealTreeDesc(res)
  }

  queryBounds(bounds: SpatialBoundsLike): TNode[] {
    this.flush()
    if (!isValidBox(bounds)) return []
    const qx0 = bounds.min.x, qy0 = bounds.min.y, qx1 = bounds.max.x, qy1 = bounds.max.y
    const minCx = Math.floor(qx0 * INV_CELL), minCy = Math.floor(qy0 * INV_CELL)
    const maxCx = Math.floor(qx1 * INV_CELL), maxCy = Math.floor(qy1 * INV_CELL)
    const res: TNode[] = []

    if ((maxCx - minCx + 1) * (maxCy - minCy + 1) > this.indexedSet.size * 2 ||
        minCx < -COORD_LIM || maxCx > COORD_LIM || minCy < -COORD_LIM || maxCy > COORD_LIM) {
      for (const node of this.indexedSet) {
        const b = node.bounds
        if (b.min.x <= qx1 && b.max.x >= qx0 && b.min.y <= qy1 && b.max.y >= qy0) res.push(node)
      }
      return sortDesc(res)
    }

    const tag = ++this.queryEpoch
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const bucket = this.cells.get(cellKey(cx, cy))
        if (!bucket) continue
        for (const node of bucket) {
          if (node._lastQueryTag === tag) continue
          node._lastQueryTag = tag
          const b = node.bounds
          if (b.min.x <= qx1 && b.max.x >= qx0 && b.min.y <= qy1 && b.max.y >= qy0) res.push(node)
        }
      }
    }
    for (const node of this.oversizedSet) {
      if (node._lastQueryTag === tag) continue
      node._lastQueryTag = tag
      const b = node.bounds
      if (b.min.x <= qx1 && b.max.x >= qx0 && b.min.y <= qy1 && b.max.y >= qy0) res.push(node)
    }
    return sortDesc(res)
  }

  clear(): void {
    for (const node of this.indexedSet) node._gridSpan = null
    this.cells.clear(); this.oversizedSet.clear(); this.indexedSet.clear(); this.dirtyNodes.clear()
    this.structureDirty = true
  }
}
