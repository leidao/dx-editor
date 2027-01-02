import { Bounds, Rect, Vector2 } from "@dx/canvas";
import type { EditorView } from "../editorTypes";
import { getEditingTextUuid, visibleBounds } from "../visibility";

export class SelectArea {
  fillArea = new Rect({
    hittable: false,
    enableCamera: false,
    style: { fillStyle: '#3B82F6', globalAlpha: 0.18 }
  })
  strokeArea = new Rect({
    hittable: false,
    enableCamera: false,
    style: { strokeStyle: '#3B82F6', lineWidth: 1.15, globalAlpha: 0.72 }
  })
  bounds = new Bounds
  constructor(public editor: EditorView) { }

  setPoistion(position: Vector2) {
    this.fillArea.position.copy(position)
    this.strokeArea.position.copy(position)
    this.editor.sky.add(this.fillArea)
    this.editor.sky.add(this.strokeArea)
  }
  setRect(pagePoint: Vector2) {
    const { x, y } = pagePoint.sub(this.fillArea.position)
    this.fillArea.setRect(x, y)
    this.strokeArea.setRect(x, y)
    this.bounds.min = this.editor.sky.getWorldByPage(this.fillArea.bounds.minX,this.fillArea.bounds.minY)
    this.bounds.max= this.editor.sky.getWorldByPage(this.fillArea.bounds.maxX,this.fillArea.bounds.maxY)
    const editingUuid = getEditingTextUuid(this.editor)
    let oldList: ReturnType<typeof this.editor.selector.leafList.clone> | undefined
    const tree = this.editor.tree
    if (typeof tree.queryBounds === 'function') {
      const candidates = tree.queryBounds(this.bounds)
      const topSeen = new Set<typeof tree.children[number]>()
      const topCandidates: Array<typeof tree.children[number]> = []
      for (let i = 0; i < candidates.length; i++) {
        let cur = candidates[i]
        while (cur.parent && cur.parent !== tree) {
          cur = cur.parent
        }
        if (cur.parent === tree && !topSeen.has(cur)) {
          topSeen.add(cur)
          topCandidates.push(cur)
        }
      }
      topCandidates.sort((a, b) => a._paintOrder - b._paintOrder)
      const hitTopSet = new Set<typeof tree.children[number]>()
      const hitTopList: Array<typeof tree.children[number]> = []
      for (let i = 0; i < topCandidates.length; i++) {
        const item = topCandidates[i]
        const itemBounds = visibleBounds(item, tree, editingUuid)
        if (itemBounds && this.bounds.hit(itemBounds)) {
          hitTopSet.add(item)
          hitTopList.push(item)
        }
      }
      for (const selected of [...this.editor.selector.leafList.data.values()]) {
        if (selected.parent === tree && !hitTopSet.has(selected)) {
          oldList ??= this.editor.selector.leafList.clone()
          this.editor.selector.removeItem(selected)
        }
      }
      for (let i = 0; i < hitTopList.length; i++) {
        const item = hitTopList[i]
        if (!this.editor.selector.hasItem(item)) {
          oldList ??= this.editor.selector.leafList.clone()
          this.editor.selector.addItem(item)
        }
      }
    } else {
      tree.children.forEach(item => {
        const itemBounds = visibleBounds(item, tree, editingUuid)
        const flag = Boolean(itemBounds && this.bounds.hit(itemBounds))
        const had = this.editor.selector.hasItem(item)
        if (flag && !had) {
          oldList ??= this.editor.selector.leafList.clone()
          this.editor.selector.addItem(item)
        } else if (!flag && had) {
          oldList ??= this.editor.selector.leafList.clone()
          this.editor.selector.removeItem(item)
        }
      })
    }
    if (oldList) {
      this.editor.selector.compareSelectChange(this.editor.selector.leafList, oldList)
    }
    this.editor.sky.render()
  }
  clear() {
    this.fillArea.setRect(0, 0)
    this.strokeArea.setRect(0, 0)
    this.editor.sky.remove(this.fillArea)
    this.editor.sky.remove(this.strokeArea)
    this.editor.sky.render()
  }
}