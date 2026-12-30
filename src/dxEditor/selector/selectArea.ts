import { Bounds, Rect, Vector2 } from "@/dxCanvas";
import { EditorView } from "..";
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
    this.editor.tree.children.forEach(item => {
      const itemBounds = visibleBounds(item, this.editor.tree, editingUuid)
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