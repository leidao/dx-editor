import { ChildEvent } from '../event'
import { Bounds, generateUUID, type Matrix3, type Vector2 } from '../math'
import { TextStyle } from '../style'
import { Creator } from '../utils/Creator'
import { applyCanvasClipSpec, isPointInClipSpec } from '../vector/pathLabelLayout'
import type { ClipSpec } from '../vector/vectorSchema'
import { cloneJsonObject, type IObject, Object2D } from './Object2D'
import { DIRTY_BOUNDS, DIRTY_CHILD_BOUNDS } from './types'
import type { TextType } from './Text'

type GroupType = TextType & { hitChildren?: boolean; clipShape?: ClipSpec }

class Group extends Object2D {
  private _children: Object2D[] = []
  private _clipShape: ClipSpec | undefined
  override _style = new TextStyle()
  name = '组'
  hitChildren = true
  updatingChildren = false

  public override get tag() { return 'Group' }

  get clipShape(): ClipSpec | undefined { return this._clipShape }
  set clipShape(val: ClipSpec | undefined) {
    this._clipShape = val ? cloneJsonObject(val as unknown as Record<string, unknown>) as unknown as ClipSpec : undefined
    this.markBoundsDirty()
    this._notifyPaintDirty()
  }

  get children(): Object2D[] { return this._children }
  set children(next: Object2D[]) {
    const arr = Array.isArray(next) ? next : []
    this._children = arr
    this._markChildBoundsDirtyOnly()
    this.getScene()?._markSpatialStructureDirty?.()
  }

  constructor(attr: GroupType = {}) {
    super()
    this._bindStyle()
    this.setOption(attr)
  }

  protected _markChildBoundsDirtyOnly(): void {
    this._dirtyFlags |= DIRTY_CHILD_BOUNDS | DIRTY_BOUNDS
    this._notifySpatialDirty()
    this._propagateBoundsDirtyUp()
  }

  /* 添加元素 */
  add(...objs: Object2D[]) {
    if (objs.includes(this)) return this
    const previousParents = new Set<Group>()
    for (const obj of objs) {
      obj.parent?.removeChildren([obj], previousParents)
      obj.parent = this
      obj._markWorldAndSubtreeDirty()
      this.children.push(obj)
    }
    this._markChildBoundsDirtyOnly()
    this.getScene()?._markSpatialStructureDirty?.()
    // 挂接后世界矩阵才确定，包括已有子树中的图形。
    this.updateChildBounds(objs)
    previousParents.delete(this)
    for (const parent of previousParents) parent.computeBoundsBox()
    this.computeBoundsBox()
    this.sort()
    this.dispatchEvent(ChildEvent.ADD, new ChildEvent('add', { target: this, value: objs }))
    return this
  }

  /* 删除元素 */
  override remove(...objs: Object2D[]) {
    return this.removeChildren(objs)
  }

  // 递归移除和批量换组仍逐次发事件，仅合并受影响父组的边界更新。
  removeChildren(objs: Object2D[], pending?: Set<Group>) {
    const { children } = this
    const changed = pending ?? new Set<Group>()
    const scene = this.getScene()
    let removedHere = false
    for (const obj of objs) {
      const index = children.indexOf(obj)
      if (index !== -1) {
        scene?._notifyNodeRemoved?.(obj)
        obj.parent = undefined
        obj._markWorldAndSubtreeDirty()
        this.children.splice(index, 1)
        changed.add(this)
        removedHere = true
      } else {
        for (const child of children) {
          if (child instanceof Group) {
            child.removeChildren([obj], changed)
          }
        }
      }
    }
    if (removedHere) {
      this._markChildBoundsDirtyOnly()
      scene?._markSpatialStructureDirty?.()
    }
    if (!pending) {
      for (const parent of changed) parent.computeBoundsBox()
    }
    this.dispatchEvent(ChildEvent.REMOVE, new ChildEvent('remove', { target: this, value: objs }))
    return this
  }

  /* 清空 children */
  clear() {
    const scene = this.getScene()
    for (const obj of this.children) {
      scene?._notifyNodeRemoved?.(obj)
      obj.parent = undefined
      obj._markWorldAndSubtreeDirty()
    }
    const removed = this.children.slice()
    this.children = []
    this._markChildBoundsDirtyOnly()
    scene?._markSpatialStructureDirty?.()
    this.computeBoundsBox()
    this.dispatchEvent(ChildEvent.REMOVE, new ChildEvent('remove', { target: this, value: removed }))
    return this
  }

  /* 排序 */
  sort() {
    const { children } = this
    children.sort((a, b) => a.index - b.index)
    for (const child of children) {
      if (child instanceof Group) child.sort()
    }
    this.getScene()?._markSpatialStructureDirty?.()
  }

  getObjectByName(name: string) {
    return this.getObjectByProperty('name', name)
  }

  getObjectById(id: string) {
    return this.getObjectByProperty('uuid', id)
  }

  getObjectByProperty<T>(name: string, value: T): Object2D | undefined {
    const { children } = this
    for (let i = 0, l = children.length; i < l; i++) {
      const child = children[i]
      if ((child as unknown as Record<string, unknown>)[name] === value) {
        return child
      } else if (child instanceof Group) {
        const obj = child.getObjectByProperty<T>(name, value)
        if (obj) return obj
      }
    }
    return undefined
  }

  traverse(callback: (obj: Object2D) => void) {
    callback(this)
    for (const child of this.children) {
      if (child instanceof Group) child.traverse(callback)
      else callback(child)
    }
  }

  traverseVisible(callback: (obj: Object2D) => void) {
    if (!this.visible) return
    callback(this)
    for (const child of this.children) {
      if (!child.visible) continue
      if (child instanceof Group) child.traverseVisible(callback)
      else callback(child)
    }
  }

  isWorldPointInClip(mp: Vector2): boolean {
    if (!this._clipShape) return true
    const e = this.anchorWorldMatrixRef.elements
    const a = e[0], b = e[1], c = e[3], d = e[4], tx = e[6], ty = e[7]
    const det = a * d - b * c
    if (det === 0) return false
    const invDet = 1 / det
    const dx = mp.x - tx
    const dy = mp.y - ty
    const lx = (d * dx - c * dy) * invDet
    const ly = (-b * dx + a * dy) * invDet
    return isPointInClipSpec(this._clipShape, lx, ly)
  }

  drawGeometry(ctx: CanvasRenderingContext2D) {
    this.applyStyle(ctx)
    if (this._clipShape) {
      ctx.save()
      try {
        applyCanvasClipSpec(ctx, this._clipShape)
        for (const obj of this.children) obj.draw(ctx)
      } finally {
        ctx.restore()
      }
      return
    }
    for (const obj of this.children) {
      obj.draw(ctx)
    }
  }

  private updateChildBounds(children: Object2D[]) {
    this.updatingChildren = true
    try {
      for (const child of children) child.computeBoundsBox(child instanceof Group)
    } finally {
      this.updatingChildren = false
    }
  }

  protected mergeChildBounds() {
    const { children } = this
    const bounds = this._bounds
    bounds.clear()
    for (let i = 0; i < children.length; i++) {
      bounds.include(children[i].bounds)
    }
  }

  override getLocalContentBounds(out: Bounds = new Bounds()): Bounds {
    out.clear()
    for (let i = 0; i < this.children.length; i++) {
      const child = this.children[i]
      child.expandTransformedContentBounds(out, child.localMatrixRef)
    }
    return out
  }

  override expandTransformedContentBounds(target: Bounds, matrix: Matrix3): void {
    for (let i = 0; i < this.children.length; i++) {
      const child = this.children[i]
      if (child.bounds.minX > child.bounds.maxX) continue
      child.expandTransformedContentBounds(target, matrix.clone().multiply(child.localMatrixRef))
    }
  }

  protected override _refreshBoundsOnly(): void {
    if (this.updatingChildren) return
    void this.anchorWorldMatrixRef
    const worldChanged = this._boundsWorldVersion !== this._worldVersion
    if (!worldChanged && (this._dirtyFlags & (DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS)) === 0) {
      return
    }
    this.mergeChildBounds()
    this._boundsWorldVersion = this._worldVersion
    this._dirtyFlags &= ~(DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS)
    this._notifySpatialDirty()
  }

  override computeBoundsBox = (updateChildBoundsBox = false) => {
    if (this.updatingChildren) return
    void this.anchorWorldMatrixRef
    this._dirtyFlags |= DIRTY_BOUNDS
    const worldChanged = this._boundsWorldVersion !== this._worldVersion
    if (updateChildBoundsBox || worldChanged) {
      this.updateChildBounds(this._children)
    }
    const x0 = this._bounds.min.x, y0 = this._bounds.min.y, x1 = this._bounds.max.x, y1 = this._bounds.max.y
    this.mergeChildBounds()
    this._boundsWorldVersion = this._worldVersion
    this._dirtyFlags &= ~(DIRTY_BOUNDS | DIRTY_CHILD_BOUNDS)
    this._notifySpatialDirty()
    if (x0 !== this._bounds.min.x || y0 !== this._bounds.min.y || x1 !== this._bounds.max.x || y1 !== this._bounds.max.y) {
      this._propagateBoundsDirtyUp()
    }
    if (this.parent && !this.parent.updatingChildren) {
      this.parent.computeBoundsBox()
    }
  }

  /** 点位是否在图形中（零数组分配倒序遍历） */
  isPointInGraph(mp: Vector2): Object2D | boolean {
    if (!this.visible || this.locked || !this.hittable) return false
    if (!this.isWorldPointInClip(mp)) return false
    const { children, hitChildren } = this
    for (let i = children.length - 1; i >= 0; i--) {
      const obj = children[i]
      if (!obj.visible || obj.locked || !obj.hittable) continue
      const child = (obj as Group).isPointInGraph?.(mp)
      if (child) return hitChildren ? child : this
    }
    return false
  }

  protected groupData() {
    const object = super.toJSON()
    if (!this.hitChildren) object.hitChildren = false
    if (this._clipShape !== undefined) {
      object.clipShape = cloneJsonObject(this._clipShape as unknown as Record<string, unknown>)
    }
    return object
  }

  override toJSON() {
    const object = this.groupData()
    object.children = this.children.map(item => item.toJSON())
    return object
  }

  clone(): Group {
    const group = new Group({ ...this.groupData(), uuid: generateUUID() })
    return group.add(...this.children.map(item => item.clone()))
  }

  static one(data: IObject): Group {
    const group = new Group(data)
    group.children = []
    group.add(...data.children.map((item: IObject) => (Creator.get(item.tag) as unknown as typeof Group).one(item)))
    return group
  }

  override destroy() {
    for (const obj of [...this.children]) obj.destroy()
    super.destroy()
  }
}

export { Group }
