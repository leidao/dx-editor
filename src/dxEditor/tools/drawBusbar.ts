/*
 * @Description: 绘制母线
 * @Author: ldx
 * @Date: 2023-12-09 10:21:06
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-01 16:35:15
 */
import type { EditorView } from '../editorTypes'
import ToolBase from './toolBase'
import { getClosestTimesVal } from '@/dxEditor/utils'
import globalConfig from '@/dxEditor/config'
import { IPointerEvent, Line } from '@dx/canvas'
import { canonicalizeDraftObject, insertRecordsCommand } from '../commands/editorCommands'
import { getCommandHost } from '../commands/runtime'
import { KeyEvent, PointerEvent } from '@/dxEditor/event'
import { hasRoom } from '../design'
/** 绘制母线 */
export default class ToolDrawBusbar extends ToolBase {
  readonly = 'm'
  readonly type = 'drawBusbar'
  busbar: Line | null = null
  get pending() { return !!this.busbar }

  constructor(editor: EditorView) {
    super(editor)
  }
  onTap = (event: PointerEvent) => {
    // 获取world坐标
    const { clientX, clientY } = event.origin as IPointerEvent
    const pagePoint = this.editor.tree.getWorldByClient(clientX, clientY)
    // 获取网格的倍数坐标
    const x = getClosestTimesVal(pagePoint.x, globalConfig.moveSize)
    const y = getClosestTimesVal(pagePoint.y, globalConfig.moveSize)
    if (!this.busbar) {
      if (!hasRoom(this.editor)) return
      this.busbar = new Line({
        position: [x, y],
        name: '母线',
        points: [[0, 0]],
        style: {
          lineWidth: 6,
          lineCap: 'round',
          lineJoin: 'round',
          strokeStyle: '#2364BE',
        },
        hoverStyle: {
          strokeStyle: '#1767DD',
        },
        selectStyle: {
          strokeStyle: '#1767DD',
        },
        userData: {
          role: 'busbar',
          // 记录真实page点位坐标
          _points: [{ x, y }],
          _movePoints: [{ x, y }],
        },
      })
      // 未提交母线草稿驻留 sky 预览层，避免绘制移动期间重绘静态 tree 与触发全图拓扑计算
      this.editor.sky.add(this.busbar)
      this.editor.sky.render()
      this.pointsChanged()
    } else {
      if (x === this.busbar.position.x && y === this.busbar.position.y) return
      this.onMove(event)
      this.busbar.userData._points = (this.busbar.userData._movePoints ?? []).slice()
      const finished = this.busbar
      this.busbar = null
      this.editor.sky.remove(finished)
      const rec = canonicalizeDraftObject(finished)
      finished.destroy()
      insertRecordsCommand(getCommandHost(this.editor), [rec], { label: '添加' })
      this.editor.sky.render()
    }
  }
  onMove = (event: PointerEvent) => {
    if (this.busbar) {
      // 获取world坐标
      const { clientX, clientY } = event.origin as IPointerEvent
      const pagePoint = this.editor.tree.getWorldByClient(clientX, clientY)
      const x = getClosestTimesVal(pagePoint.x, globalConfig.moveSize)
      const y = getClosestTimesVal(pagePoint.y, globalConfig.moveSize)
      // diffX > diffY 判断导线方向
      this.busbar.userData._movePoints = (this.busbar.userData._points ?? []).concat({ x, y })
      // 根据_points点位减去x/y坐标得到points
      const { x: px, y: py } = this.busbar.position
      const points: [number, number][] = this.busbar.userData._movePoints.map(
        (point: { x: number; y: number }) => [point.x - px, point.y - py]
      )
      this.busbar.setPoints(points)
      this.editor.sky.render()
    }
  }
  onKeydown = (event: KeyEvent) => {
    const { code } = event.origin as KeyboardEvent
    switch (code) {
      case 'Escape':
        if (this.busbar) {
          this.discardDraft()
          this.pointsChanged()
        } else {
          this.editor.tool.setActiveTool('operationGraph')
        }
        break;
      default:
        break;
    }
  }

  private discardDraft() {
    if (!this.busbar) return
    const draft = this.busbar
    this.busbar = null
    if (draft.parent) draft.parent.remove(draft)
    else this.editor.sky.remove(draft)
    this.editor.sky.render()
  }

  active() {
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }
  inactive() {
    this.discardDraft()
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }

}

