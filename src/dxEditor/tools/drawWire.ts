/*
 * @Description: 绘制导线
 * @Author: ldx
 * @Date: 2023-12-09 10:21:06
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 17:44:58
 */
import { EditorView } from '@/dxEditor'
import ToolBase from './toolBase'
import { getClosestTimesVal } from '@/dxEditor/utils'
import globalConfig from '@/dxEditor/config'
import { IPointerEvent, Line, radToDeg, Vector2 } from '@/dxCanvas'
import { WireSnapMarker } from '../selector/selectionLayer'
import { EditorEvent, KeyEvent, PointerEvent } from '../event'
import { findWirePort, isSameConnection, WirePort } from '../wireConnections'
import { syncWireJumpArcs } from '../wireTopology'
import { hasRoom } from '../design'

function appendUniquePoint(points: { x: number; y: number }[], next: { x: number; y: number }) {
  const prev = points[points.length - 1]
  if (prev && prev.x === next.x && prev.y === next.y) return
  points.push(next)
}

/** 绘制导线 */
export default class ToolDrawWire extends ToolBase {
  readonly type = 'drawWire'
  wire: Line | null = null
  /** 重新计算 */
  resetCalculation = true
  private activePort: WirePort | null = null
  private readonly snapIndicator = new WireSnapMarker()
  private angle = 0
  private cuts: number[] = []
  private undone: { x: number, y: number }[][] = []
  get pending() { return !!this.wire }
  get canRedoPoint() { return !!this.wire && this.undone.length > 0 }
  get hint() {
    if (this.wire) return '单击加点　撤销可退回上个落点　Enter 完成　Esc 取消'
  }

  // One click may commit both an automatic elbow and the chosen point.
  undoPoint() {
    const from = this.cuts.pop()
    if (!this.wire || from === undefined) return this.editor.finishTool()
    this.undone.push(this.wire.userData._points.splice(from))
    this.showCommitted(this.wire)
  }

  redoPoint() {
    const next = this.undone.pop()
    if (!this.wire || !next) return
    const points = this.wire.userData._points
    this.cuts.push(points.length)
    points.push(...next)
    this.showCommitted(this.wire)
  }

  private showCommitted(wire: Line) {
    const { x, y } = wire.position
    const points: { x: number, y: number }[] = wire.userData._points
    wire.userData._movePoints = points.slice()
    wire.setPoints(points.map(point => [point.x - x, point.y - y]))
    this.activePort = null
    this.snapIndicator.point = undefined
    this.resetCalculation = true
    this.editor.render()
    this.pointsChanged()
  }
  constructor(editor: EditorView) {
    super(editor)
  }

  onTap = (event: PointerEvent) => {
    this.onMove(event)
    // 获取world坐标
    const { clientX, clientY } = event.origin as IPointerEvent
    const pagePoint = this.editor.tree.getWorldByClient(clientX, clientY)
    // 获取网格的倍数坐标
    const x = this.activePort?.position.x ?? getClosestTimesVal(pagePoint.x, globalConfig.moveSize)
    const y = this.activePort?.position.y ?? getClosestTimesVal(pagePoint.y, globalConfig.moveSize)
    if (!this.wire) {
      if (!hasRoom(this.editor)) return
      this.resetCalculation = true
      this.wire = new Line({
        position: [x, y],
        name: '导线',
        points: [[0, 0]],
        style: {
          lineWidth: 2,
          lineCap: 'round',
          lineJoin: 'round',
          strokeStyle: '#254F82',
        },
        hoverStyle: {
          strokeStyle: '#1767DD',
        },
        selectStyle: {
          strokeStyle: '#1767DD',
        },
        userData: {
          role: 'wire',
          // 记录真实page点位坐标
          _points: [{ x, y }],
          _movePoints: [{ x, y }],
          connections: this.activePort ? { start: this.activePort.connection } : {},
        },
      })
      this.editor.tree.add(this.wire)
      this.cuts = []
      this.undone = []
      this.pointsChanged()
    } else {
      const committed = this.wire.userData._movePoints.slice()
      if (committed.length > this.wire.userData._points.length) {
        this.cuts.push(this.wire.userData._points.length)
        this.undone = []
        this.wire.userData._points = committed
        this.pointsChanged()
      }
      this.resetCalculation = true
      if (this.activePort && this.wire.userData._points.length >= 2) {
        this.wire.userData.connections.end = this.activePort.connection
        const finished = this.wire
        this.wire = null
        syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(false))
        this.editor.tree.render()
        /** 触发撤销回退栈栈的收集 */
        this.editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: finished }))
      }
    }
  }

  onMove = (event: PointerEvent) => {
    const { clientX, clientY } = event.origin as IPointerEvent
    const worldPoint = this.editor.tree.getWorldByClient(clientX, clientY)
    this.calculatedAdsorptionEffect(worldPoint)
    const x = this.activePort?.position.x ?? getClosestTimesVal(worldPoint.x, globalConfig.moveSize)
    const y = this.activePort?.position.y ?? getClosestTimesVal(worldPoint.y, globalConfig.moveSize)

    if (this.wire) {
      const lastPoint = this.wire.userData._points[this.wire.userData._points.length - 1]
      // 计算当前鼠标位置和上一个点位的距离，判断是否进行导线方向计算还是重置之前计算
      const distance = new Vector2(x, y).distanceTo(new Vector2(lastPoint.x, lastPoint.y))
      // 计算当前鼠标位置和上一个点位的角度，得出导线生成方向
      const angle = radToDeg(new Vector2(x, y).sub(new Vector2(lastPoint.x, lastPoint.y)).angle())
      if (distance < globalConfig.gridSize || [90, 180, 270, 360].includes(angle)) {
        this.resetCalculation = true
      } else {
        if (this.resetCalculation) {
          this.resetCalculation = false
          this.angle = angle
        }
      }
      let moveX = lastPoint.x, moveY = lastPoint.y
      if (this.angle >= 315 || this.angle < 45) {
        moveX = x
      } else if (this.angle >= 45 && this.angle < 135) {
        moveY = y
      } else if (this.angle >= 135 && this.angle < 225) {
        moveX = x
      } else if (this.angle >= 225 && this.angle < 315) {
        moveY = y
      }
      const nextPoints = this.wire.userData._points.slice()
      appendUniquePoint(nextPoints, { x: moveX, y: moveY })
      appendUniquePoint(nextPoints, { x, y })
      this.wire.userData._movePoints = nextPoints
      // 根据_points点位减去x/y坐标得到points
      const { x: px, y: py } = this.wire.position
      const points = this.wire.userData._movePoints.map((point: { x: number, y: number }) => ([point.x - px, point.y - py]))
      this.wire.setPoints(points)
      syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(true))
      this.editor.tree.render()
    }
  }

  onKeydown = (event: KeyEvent) => {
    const { code } = event.origin as KeyboardEvent
    switch (code) {
      case 'Enter':
        if (this.wire) {
          const committed = this.wire.userData._points as { x: number; y: number }[]
          if (committed.length < 2) {
            this.editor.tree.remove(this.wire)
            this.wire = null
            this.resetCalculation = true
            syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(false))
            this.editor.tree.render()
            this.pointsChanged()
            break
          }
          const { x: px, y: py } = this.wire.position
          const points = committed.map((point) => ([point.x - px, point.y - py] as [number, number]))
          this.wire.setPoints(points)
          const finished = this.wire
          this.wire = null
          this.resetCalculation = true
          syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(false))
          this.editor.tree.render()
          /** 触发撤销回退栈栈的收集 */
          this.editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: finished }))
        }
        break;
      case 'Escape':
        if (this.wire) {
          this.editor.tree.remove(this.wire)
          this.wire = null
          this.resetCalculation = true
          syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(false))
          this.editor.tree.render()
          this.pointsChanged()
        } else {
          this.editor.tool.setActiveTool('operationGraph')
        }
        break;
      default:
        break;
    }
  }

  calculatedAdsorptionEffect(point: Vector2) {
    const tolerance = this.editor.tree.getWorldLenByPage(8, 0).x
    const excludeIds = this.wire ? [this.wire.uuid] : undefined
    let found = findWirePort(this.editor.tree, point, tolerance, excludeIds)
    if (found && this.wire && isSameConnection(this.wire.userData.connections?.start, found.connection)) {
      found = null
    }
    this.activePort = found
    this.snapIndicator.point = found?.position
    this.editor.sky.render()
  }

  active() {
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.sky.add(this.snapIndicator)
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }
  inactive() {
    this.cuts = []
    this.undone = []
    if (this.wire) {
      this.editor.tree.remove(this.wire)
      this.wire = null
      syncWireJumpArcs(this.editor.tree, this.editor.getRoutingOptions?.(false))
      this.editor.tree.render()
    }
    this.resetCalculation = true
    this.snapIndicator.point = undefined
    this.activePort = null
    this.editor.sky.remove(this.snapIndicator)
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
  }
}
