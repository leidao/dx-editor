/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-10-13 19:14:05
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 09:18:51
 */


import { ChildEvent } from "../event";
import { generateUUID, Vector2 } from "../math";
import { TextStyle } from "../style";
import { Creator } from "../utils";
import { IObject, Object2D } from "./Object2D";
import { TextType } from "./Text";

type GroupType = TextType & { hitChildren?: boolean }

class Group extends Object2D {
  // 子集
  children: Object2D[] = []
  _style = new TextStyle()
  /** 名称 */
  name = '组'
  /** 子元素是否响应交互事件，默认为 true */
  hitChildren = true
  /** 类型 */
  public get tag() { return 'Group' }
  constructor(attr: GroupType = {}) {
    super()
    this.setOption(attr)
  }

  /* 添加元素 */
  add(...objs: Object2D[]) {
    if (objs.includes(this)) return this
    const previousParents = new Set<Group>()
    for (const obj of objs) {
      obj.parent?.removeChildren([obj], previousParents)
      obj.parent = this
      this.children.push(obj)
    }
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
  remove(...objs: Object2D[]) {
    return this.removeChildren(objs)
  }

  // 递归移除和批量换组仍逐次发事件，仅合并受影响父组的边界更新。
  private removeChildren(objs: Object2D[], pending?: Set<Group>) {
    const { children } = this
    const changed = pending ?? new Set<Group>()
    for (const obj of objs) {
      const index = children.indexOf(obj)
      if (index !== -1) {
        obj.parent = undefined
        this.children.splice(index, 1)
        changed.add(this)
      } else {
        for (const child of children) {
          if (child instanceof Group) {
            child.removeChildren([obj], changed)
          }
        }
      }
    }
    if (!pending) {
      for (const parent of changed) parent.computeBoundsBox()
    }
    this.dispatchEvent(ChildEvent.REMOVE, new ChildEvent('remove', { target: this, value: objs }))
    return this
  }
  /* 清空children */
  // TODO 可以做销毁，目前是浅清空
  clear() {
    for (const obj of this.children) {
      obj.parent = undefined
    }
    const removed = this.children.slice()
    this.children = []
    this.computeBoundsBox()
    this.dispatchEvent(ChildEvent.REMOVE, new ChildEvent('remove', { target: this, value: removed }))
    return this
  }

  /* 排序 */
  sort() {
    const { children } = this
    children.sort((a, b) => {
      return a.index - b.index
    })
    for (const child of children) {
      child instanceof Group && child.sort()
    }
  }

  /* 根据名称获取元素 */
  getObjectByName(name: string) {
    return this.getObjectByProperty('name', name)
  }
  /* 根据id获取元素 */
  getObjectById(id: string) {
    return this.getObjectByProperty('uuid', id)
  }

  /* 根据某个属性的值获取子对象 */
  getObjectByProperty<T>(name: string, value: T): Object2D | undefined {
    const { children } = this
    for (let i = 0, l = children.length; i < l; i++) {
      const child = children[i]
      if (child[name] === value) {
        return child
      } else if (child instanceof Group) {
        const obj = child.getObjectByProperty<T>(name, value)
        if (obj) {
          return obj
        }
      }
    }
    return undefined
  }

  /* 遍历元素 */
  traverse(callback: (obj: Object2D) => void) {
    callback(this)
    const { children } = this
    for (const child of children) {
      if (child instanceof Group) {
        child.traverse(callback)
      } else {
        callback(child)
      }
    }
  }

  /* 遍历可见元素 */
  traverseVisible(callback: (obj: Object2D) => void) {
    if (!this.visible) {
      return
    }
    callback(this)
    const { children } = this
    for (const child of children) {
      if (!child.visible) {
        continue
      }
      if (child instanceof Group) {
        child.traverseVisible(callback)
      } else {
        callback(child)
      }
    }
  }

  /* 绘图 */
  drawShape(ctx: CanvasRenderingContext2D) {
    const { children } = this
    // 应用样式
    this.applyStyle(ctx)
    /* 绘制子对象 */
    for (const obj of children) {
      obj.draw(ctx)
    }
  }

  private updatingChildren = false
  private updateChildBounds(children: Object2D[]) {
    this.updatingChildren = true
    try {
      // 叶子传 false 阻止向上更新，组传 true 递归刷新子树。
      for (const child of children) child.computeBoundsBox(child instanceof Group)
    } finally {
      this.updatingChildren = false
    }
  }

  protected mergeChildBounds() {
    const { children, bounds } = this
    bounds.clear()
    for (const { bounds: child } of children) {
      // 空组的 min/max 为正负无穷，不能作为两个端点合入父组。
      bounds.include(child)
    }
  }

  computeBoundsBox = (updateChildBoundsBox = false) => {
    if (this.updatingChildren) return
    if (updateChildBoundsBox) this.updateChildBounds(this.children)
    // 等整批子树更新完成，将包含 Box 内边距的最终边界向上传播一次。
    this.mergeChildBounds()
    if (this.parent && !this.parent.updatingChildren) this.parent.computeBoundsBox()
  }

  /** 点位是否在图形中 */
  isPointInGraph(mp: Vector2) {
    if (!this.visible || this.locked || !this.hittable) return false
    const { children, hitChildren } = this
    for (const obj of [...children].reverse()) {
      if (!obj.visible || obj.locked || !obj.hittable) continue
      const child = obj.isPointInGraph(mp)
      if (child) return hitChildren ? child : this
    }
    return false
  }

  // Snapshot only this container. Cloning and serialization each traverse
  // children once, including for a Box nested inside another Box.
  protected groupData() {
    const object = super.toJSON();
    if (!this.hitChildren) object.hitChildren = false
    return object
  }

  toJSON() {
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
    group.add(...data.children.map((item: IObject) => Creator.get(item.tag).one(item)))
    return group
  }


  destroy() {
    for (const obj of [...this.children]) obj.destroy()
    super.destroy()
  }



}
Creator.register(Group)
export { Group }
