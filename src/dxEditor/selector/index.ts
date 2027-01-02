/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-09-27 16:04:35
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-07 10:29:55
 */
import type { StopId } from '#core/doc/types'
import type { EditorView } from "../editorTypes"
import { translateNodesCommand, updateNodesCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { pendingShape } from '../design'
import { getClosestTimesVal } from "../utils"
import globalConfig from '../config'
import { Box, Group, Img, IObject, IPointerEvent, Object2D, Rect, Text } from '@dx/canvas'
import { PointerEvent, DragEvent, EditorEvent, KeyEvent } from '../event'
import { LeafList } from "./leafList"
import { EditToolCreator } from "./editTool/EditToolCreator"
import { VirtualGroup } from "./virtualGroup"
import EditOuter from "./editTool/editTool"
import ImgEditOuter from "./editOuter/imgEditOuter"
import TextEditInner from "./editInner/textEditInner"
import { SelectArea } from "./selectArea"
import BoxEditInner from "./editInner/boxEditInner"
import { isVisibleInTree } from "../visibility"


export default class Selector {
  hoverTarget: Object2D | null = null
  get target() { return this.leafList.length ? this.list : null }

  editToolList: IObject = {}

  // 列表
  get list(): Object2D[] { return this.leafList.list }
  leafList: LeafList = new LeafList()

  // 状态

  get multiple(): boolean { return this.leafList.length > 1 }
  get single(): boolean { return this.leafList.length === 1 }

  dragging: boolean = false
  editing = false
  /** 元素是否响应交互事件，默认为 true */
  hittable = true

  private downHit = false
  private beforeMarquee?: LeafList
  private childOnTap?: Object2D
  private dragStop?: StopId
  private dragStartPage?: { x: number; y: number }
  downData?: IPointerEvent
  selectArea!: SelectArea
  // 组件
  get element() {
    if (this.multiple) {
      this.simulateTarget.clear()
      this.simulateTarget.add(...this.list)
      return this.simulateTarget
    } else {
      return this.list[0] as Object2D
    }
  }
  simulateTarget = new VirtualGroup()
  needRemoveItem: Object2D | null = null


  constructor(public editor: EditorView) {
    this.listen()
    EditOuter.registerEditTool()
    ImgEditOuter.registerEditTool()
    Img.setEditOuter('ImgEditOuter')
    // TextEditOuter.registerEditTool()
    // Text.setEditOuter('TextEditOuter')
    TextEditInner.registerEditTool()
    Text.setEditInner('TextEditInner')
    BoxEditInner.registerEditTool()
    Box.setEditInner('BoxEditInner')

    this.selectArea = new SelectArea(editor)
  }


  // setHoverTarget(target?: Object2D) {
  //   if (!target) return
  //   if (this.hoverTarget) {
  //     this.app.emit('EditSelect.hover', { element: this.hoverTarget, type: 'hoverLeave', event: null })
  //   }
  //   this.app.emit('EditSelect.hover', { element: target, type: 'hoverEnter', event: null })
  //   this.hoverTarget = target
  // }
  // select 
  select(...targets: Object2D[]): void {
    if (this.editing) this.closeInnerEditor()
    const oldList = this.leafList.clone()
    this.leafList.reset()
    targets.forEach(item => this.addItem(item))
    this.compareSelectChange(this.leafList, oldList)
  }
  cancel(): void {
    if (this.editing) this.closeInnerEditor()
    const oldList = this.leafList.clone()
    this.leafList.reset()
    this.compareSelectChange(this.leafList, oldList)
  }

  // item
  public hasItem(item: Object2D): boolean {
    return this.leafList.has(item)
  }

  public addItem(item: Object2D): void {
    if (item === pendingShape(this.editor)) return
    for (let parent: Object2D | undefined = item; parent; parent = parent.parent) {
      if (!parent.visible || parent.locked || !parent.hittable || this.hasItem(parent)) return
    }
    if (item instanceof Group && this.leafList.length) {
      item.traverse(child => this.removeItem(child))
    }
    this.leafList.add(item)
  }

  public removeItem(item: Object2D): void {
    if (this.hasItem(item)) {
      this.leafList.remove(item)
    }
  }

  public shiftItem(item: Object2D): void {
    this.hasItem(item) ? this.removeItem(item) : this.addItem(item)
  }


  public findUI(event: PointerEvent | DragEvent): Object2D | null {
    const { clientX, clientY } = event.origin! as IPointerEvent
    const worldPoint = this.editor.tree.getWorldByClient(clientX, clientY)
    const obj = this.editor.tree.isPointInGraph(worldPoint)
    return obj?.hittable && obj.visible && !obj.locked ? obj : null
  }

  public isMultipleSelect(): boolean {
    return !!this.editor.shiftKey
  }

  // event
  onMove = (event: PointerEvent) => {
    // 在拖拽中或者不允许交互不进入判断
    if (this.editor.dragging || !this.hittable) return
    const find = this.findUI(event)
    // 元素存在并且不隐藏
    if (find) {
      if (find === this.hoverTarget) {
        // 在元素上移动
        this.editor.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hover', { target: find, origin: event }))
      } else {
        if (this.hoverTarget) {
          const prev = this.hoverTarget
          this.hoverTarget = null
          this.editor.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverLeave', { target: prev, origin: event }))
        }
        // 进入新的元素
        this.hoverTarget = find
        this.editor.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverEnter', { target: find, origin: event }))
        this.editor.sky?.render()
      }
    } else if (this.hoverTarget) {
      // 离开之前的元素
      const prev = this.hoverTarget
      this.hoverTarget = null
      this.editor.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverLeave', { target: prev, origin: event }))
      this.editor.sky?.render()
    }
  }

  onDown = (e: PointerEvent) => {
    this.beforeMarquee = undefined
    // 在编辑中或者不允许交互不进入判断
    if (this.editing || !this.hittable) return
    if (this.editor.vertexEditor?.capture(e)) return
    // const { app } = this
    const oldList = this.leafList.clone()
    const find = this.findUI(e)
    this.downHit = !!find
    this.downData = e.origin as IPointerEvent
    this.needRemoveItem = null
    this.childOnTap = undefined
    if (find) {
      this.editor.smartSnap?.warmupForGesture()
      // A selected group can be dragged by any child. A simple click drills
      // into it only after the pointer is released without a drag.
      let parent = find.parent
      while (parent && !this.hasItem(parent)) parent = parent.parent
      if (parent) {
        if (this.isMultipleSelect()) this.needRemoveItem = parent
        else this.childOnTap = find
        return
      }
      if (this.isMultipleSelect()) {
        if (this.hasItem(find)) {
          // 等待tap事件再实际移除
          this.needRemoveItem = find
        } else {
          this.addItem(find)
        }
      } else {
        if (!this.hasItem(find)) {
          this.leafList.reset()
          this.addItem(find)
        }
      }
    } else {
      this.beforeMarquee = oldList
      if (!this.isMultipleSelect()) {
        this.leafList.reset()
      }
    }
    this.compareSelectChange(this.leafList, oldList, e)
  }
  onTap = (e: PointerEvent) => {
    this.beforeMarquee = undefined
    // 不允许交互
    if (!this.hittable) return
    if (this.childOnTap) {
      this.select(this.childOnTap)
      this.childOnTap = undefined
      return
    }
    if (this.needRemoveItem) {
      // const { app } = this
      const oldList = this.leafList.clone()
      this.removeItem(this.needRemoveItem)
      this.needRemoveItem = null
      this.compareSelectChange(this.leafList, oldList, e)
    }
  }

  compareSelectChange(value: LeafList, oldValue: LeafList, event?: PointerEvent) {
    let changed = false
    for (const item of oldValue.data.values()) {
      if (value.has(item)) continue
      changed = true
      this.editor.dispatchEvent(EditorEvent.SELECT, new EditorEvent('unselect', { target: item, origin: event }))
    }
    for (const item of value.data.values()) {
      if (oldValue.has(item)) continue
      changed = true
      this.editor.dispatchEvent(EditorEvent.SELECT, new EditorEvent('select', { target: item, origin: event }))
    }
    if (changed) {
      this.editor.dispatchEvent(EditorEvent.SELECTION_CHANGE, new EditorEvent('update', { target: value.list, origin: event }))
    }
  }

  onDragStart = (event: DragEvent) => {
    // 不允许交互
    if (!this.hittable) return
    if (this.editor.vertexEditor?.capturing) return
    this.dragging = this.downHit
    this.childOnTap = undefined
    this.needRemoveItem = null
    this.downData ??= event.origin as IPointerEvent
    if (this.dragging) {
      this.dragStop = getCommandHost(this.editor).beginStop()
      if (this.downData) {
        this.dragStartPage = { x: this.downData.x, y: this.downData.y }
      }
      this.editor.smartSnap?.beginMoveSession(this.list)
      this.list.forEach(element => {
        const tag = element.editOuter as string
        const editTool = this.editToolList[tag] = this.editToolList[tag] || EditToolCreator.get(tag, this.editor)
        editTool?.onDragStart && editTool.onDragStart(event)
      })
    } else {
      const { clientX, clientY } = this.downData
      const worldPoint = this.editor.sky.getPageByClient(clientX, clientY)
      this.selectArea.setPoistion(worldPoint)
    }
    this.onDrag(event)
  }
  onDrag = (event: DragEvent) => {
    // 不允许交互
    if (!this.hittable) return
    if (this.editor.vertexEditor?.capturing) return
    if (this.dragging) {
      const { downData } = this
      if (!downData) return
      const origin = event.origin as IPointerEvent
      const { moveSize } = globalConfig
      const distance = this.editor.tree.getPageLenByWorld(moveSize, 0).x

      if (this.editor.smartSnap && this.dragStartPage) {
        const curX = getClosestTimesVal(origin!.x, distance)
        const curY = getClosestTimesVal(origin!.y, distance)
        const baseStartX = getClosestTimesVal(this.dragStartPage.x, distance)
        const baseStartY = getClosestTimesVal(this.dragStartPage.y, distance)
        const baseWorld = this.editor.tree.getWorldLenByPage(curX - baseStartX, curY - baseStartY)
        const altPressed = Boolean((origin as unknown as { altKey?: boolean })?.altKey || this.editor.altKey)
        const { stepX, stepY } = this.editor.smartSnap.computeMoveStep(baseWorld.x, baseWorld.y, altPressed)
        this.downData = origin
        if (Math.abs(stepX) > 1e-6 || Math.abs(stepY) > 1e-6) {
          translateNodesCommand(
            getCommandHost(this.editor),
            this.list.map(el => el.uuid),
            stepX,
            stepY,
            { label: '移动', interactive: true }
          )
          this.editor.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: this.list }))
        } else {
          this.editor.sky?.render?.()
        }
        return
      }

      const x = getClosestTimesVal(origin!.x, distance)
      const y = getClosestTimesVal(origin!.y, distance)
      const x2 = getClosestTimesVal(downData!.x, distance)
      const y2 = getClosestTimesVal(downData!.y, distance)
      event.moveX = x - x2
      event.moveY = y - y2
      if (event.moveX === 0 && event.moveY === 0) return
      this.downData = event.origin as IPointerEvent
      const coord = this.editor.tree.getWorldLenByPage(event.moveX, event.moveY)
      translateNodesCommand(
        getCommandHost(this.editor),
        this.list.map(el => el.uuid),
        coord.x,
        coord.y,
        { label: '移动', interactive: true }
      )
      this.editor.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: this.list }))
    } else {
      const { clientX, clientY } = event.origin as IPointerEvent
      const worldPoint = this.editor.sky.getPageByClient(clientX, clientY)
      this.selectArea.setRect(worldPoint)
    }
  }
  onDragEnd = (event: DragEvent) => {
    // 不允许交互
    if (!this.hittable) return
    if (this.editor.vertexEditor?.capturing) return
    const wasDragging = this.dragging
    const dragged = wasDragging ? this.list.slice() : []
    const stop = this.dragStop
    if (wasDragging) {
      dragged.forEach(element => {
        const tag = element.editOuter as string
        const editTool = this.editToolList[tag] = this.editToolList[tag] || EditToolCreator.get(tag, this.editor)
        editTool?.onDragEnd && editTool.onDragEnd({ ...event, target: element })
      })
    } else {
      this.selectArea.clear()
    }
    this.resetDrag()
    if (wasDragging) {
      if (stop !== undefined) {
        const folded = getCommandHost(this.editor).squashStop(
          stop,
          '移动',
          dragged.map(n => n.uuid)
        )
        if (!folded) {
          if (typeof this.editor.renderContent === 'function') this.editor.renderContent(false)
          else this.editor.render()
        }
      } else if (typeof this.editor.renderContent === 'function') {
        this.editor.renderContent(false)
      } else {
        this.editor.render()
      }
    }
  }

  cancelDrag() {
    const wasDragging = this.dragging
    const stop = this.dragStop
    const beforeMarquee = this.beforeMarquee
    // 先复位拖拽态再回滚停靠点，确保中断取消时恢复至起点并重绘非交互态完整跳弧
    this.resetDrag()
    if (wasDragging) {
      if (stop !== undefined) {
        getCommandHost(this.editor).rollbackStop(stop)
      } else if (typeof this.editor.renderContent === 'function') {
        this.editor.renderContent(false)
      } else {
        this.editor.render()
      }
      this.editor.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: this.list }))
    } else if (beforeMarquee) {
      this.selectArea.clear()
      this.select(...beforeMarquee.list)
    }
  }

  private resetDrag() {
    this.beforeMarquee = undefined
    this.dragStop = undefined
    this.dragStartPage = undefined
    this.childOnTap = undefined
    this.needRemoveItem = null
    this.dragging = false
    this.downData = undefined
    this.downHit = false
    this.editor.smartSnap?.endSession()
  }

  refreshAltSnap(altKey: boolean): void {
    if (!this.dragging || !this.editor.smartSnap) return
    const delta = this.editor.smartSnap.refreshAltModifier(altKey)
    if (delta && (Math.abs(delta.stepX) > 1e-6 || Math.abs(delta.stepY) > 1e-6)) {
      translateNodesCommand(
        getCommandHost(this.editor),
        this.list.map(el => el.uuid),
        delta.stepX,
        delta.stepY,
        { label: '移动', interactive: true }
      )
      this.editor.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: this.list }))
    } else {
      this.editor.sky?.render?.()
    }
  }
  onDoubleTap = (e: PointerEvent) => {
    // 不允许交互
    if (!this.hittable) return
    const find = this.findUI(e)
    if (find && find.visible) {
      if (find instanceof Rect && find.userData.table && find.editable && !find.locked) {
        this.select(find)
        const pointer = e.origin as IPointerEvent
        const local = this.editor.tree.getWorldByClient(pointer.clientX, pointer.clientY).applyMatrix3(find.worldMatrix.clone().invert())
        const cells = find.userData.table.cells
        const cell = {
          row: Math.min(cells.length - 1, Math.max(0, Math.floor(local.y / find.height * cells.length))),
          col: Math.min(cells[0].length - 1, Math.max(0, Math.floor(local.x / find.width * cells[0].length)))
        }
        this.editor.dispatchEvent(EditorEvent.EDIT_TABLE, new EditorEvent('editTable', { target: find, cell }))
        return
      }
      this.openInnerEditor()
    }
  }
  private inner?: { target: Object2D, tool: TextEditInner }

  openInnerEditor(target?: Object2D) {
    if (this.editing) this.closeInnerEditor()
    if (target) this.select(target)
    if (!this.single) return
    const current = this.list[0]
    const text = current instanceof Box ? current.children[0] : current
    if (!current.editable || !(text instanceof Text) || !text.visible) return
    const tag = current.editInner
    const tool = this.editToolList[tag] ??= EditToolCreator.get(tag, this.editor)
    if (!(tool instanceof TextEditInner)) return
    this.inner = { target: current, tool }
    this.editing = true
    tool.openInnerEditor(text)
    this.editor.dispatchEvent(EditorEvent.OPENINNEREDIT, new EditorEvent('openInnerEdit', { target: current }))
  }

  closeInnerEditor(cancel = false) {
    const inner = this.inner
    if (!inner) return
    this.inner = undefined
    this.editing = false
    const result = inner.tool.closeInnerEditor(cancel)
    if (!cancel && result && result.changed && getCommandHost(this.editor).getLiveNode(result.uuid)) {
      updateNodesCommand(
        getCommandHost(this.editor),
        [{ uuid: result.uuid, patch: { text: result.nextText } }],
        { label: '编辑文字' }
      )
    }
    const closeEvent = new EditorEvent('closeInnerEdit', { target: inner.target, cancel })
    this.editor.dispatchEvent(EditorEvent.CLOSEINNEREDIT, closeEvent)
  }

  onHover = (event: EditorEvent) => {
    const { type } = event
    const element = event.target!
    const tag = element.editOuter || 'EditTool'
    const editTool = this.editToolList[tag] = this.editToolList[tag] || EditToolCreator.get(tag, this.editor)
    switch (type) {
      case 'hoverEnter':
        editTool?.onHoverEnter && editTool.onHoverEnter(event)
        break;
      case 'hover':
        editTool?.onHover && editTool.onHover(event)
        break;
      case 'hoverLeave':
        editTool?.onHoverLeave && editTool.onHoverLeave(event)
        break;
      default:
        break;
    }
  }
  onSelect = (event: EditorEvent) => {
    const { type } = event
    const element = event.target!
    const tag = element.editOuter
    const editTool = this.editToolList[tag] = this.editToolList[tag] || EditToolCreator.get(tag, this.editor)
    switch (type) {
      case 'select':
        editTool?.onSelect && editTool.onSelect(event)
        break;
      case 'unselect':
        editTool?.onUnSelect && editTool.onUnSelect(event)
        break;
      default:
        break;
    }
  }

  private nudge?: { code: string, keys: string, group: symbol }
  onKeyDown = (event: KeyEvent) => {
    if (this.dragging || this.editing || !this.hittable || this.list.length === 0) return
    const movableList = this.list.filter(item => {
      if (!isVisibleInTree(item, this.editor.tree)) return false
      for (let cur: Object2D | undefined = item; cur && cur !== this.editor.tree; cur = cur.parent) {
        if (cur.locked || !cur.hittable) return false
      }
      return true
    })
    if (movableList.length === 0) return
    const origin = event.origin as KeyboardEvent
    if (origin.ctrlKey || origin.metaKey || origin.altKey) return
    const target = origin.target as HTMLElement | null
    if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
    const { code } = origin
    if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(code)) return
    origin.preventDefault()
    const keys = JSON.stringify(movableList.map(item => item.uuid))
    if (!origin.repeat || this.nudge?.code !== code || this.nudge.keys !== keys) {
      this.nudge = { code, keys, group: Symbol() }
    }
    const { moveSize } = globalConfig
    const distance = this.editor.tree.getPageLenByWorld(moveSize, 0).x
    switch (code) {
      case 'ArrowLeft':
        event.moveX = -distance
        break;
      case 'ArrowRight':
        event.moveX = distance
        break;
      case 'ArrowDown':
        event.moveY = distance
        break;
      case 'ArrowUp':
        event.moveY = -distance
        break;
      default:
        break;
    }
    const coord =
      typeof this.editor.tree?.getWorldLenByPage === 'function'
        ? this.editor.tree.getWorldLenByPage(event.moveX ?? 0, event.moveY ?? 0)
        : { x: event.moveX ?? 0, y: event.moveY ?? 0 }
    translateNodesCommand(
      getCommandHost(this.editor),
      movableList.map(item => item.uuid),
      coord.x,
      coord.y,
      { label: '移动', historyGroup: this.nudge.group }
    )
    this.editor.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: movableList }))
  }

  onKeyUp = (event: KeyEvent) => {
    const code = (event.origin as KeyboardEvent | undefined)?.code
    if (this.nudge && code === this.nudge.code) {
      const finishedGroup = this.nudge.group
      this.nudge = undefined
      getCommandHost(this.editor).endHistoryGroup?.(finishedGroup)
    }
  }


  listen() {
    this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.addEventListener(PointerEvent.DOWN, this.onDown)
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(DragEvent.START, this.onDragStart)
    this.editor.addEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.addEventListener(DragEvent.END, this.onDragEnd)
    this.editor.addEventListener(PointerEvent.DOUBLE_TAP, this.onDoubleTap)

    this.editor.addEventListener(EditorEvent.HOVER, this.onHover)
    this.editor.addEventListener(EditorEvent.SELECT, this.onSelect)

    this.editor.addEventListener(KeyEvent.DOWN, this.onKeyDown)
    this.editor.addEventListener(KeyEvent.UP, this.onKeyUp)
  }

  destroy() {
    this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.removeEventListener(PointerEvent.DOWN, this.onDown)
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(DragEvent.START, this.onDragStart)
    this.editor.removeEventListener(DragEvent.DRAG, this.onDrag)
    this.editor.removeEventListener(DragEvent.END, this.onDragEnd)
    this.editor.removeEventListener(PointerEvent.DOUBLE_TAP, this.onDoubleTap)

    this.editor.removeEventListener(EditorEvent.HOVER, this.onHover)
    this.editor.removeEventListener(EditorEvent.SELECT, this.onSelect)

    this.editor.removeEventListener(KeyEvent.DOWN, this.onKeyDown)
    this.editor.removeEventListener(KeyEvent.UP, this.onKeyUp)
    this.resetDrag()
    this.hoverTarget = null
    this.leafList.reset()
    this.simulateTarget.clear()
    this.selectArea.clear()
    this.editToolList = {}
  }


}
