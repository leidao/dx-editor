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
import { IPointerEvent, Img, Line, OrbitEvent, radToDeg, Vector2 } from '@/dxCanvas'
import { WireSnapMarker } from '../selector/selectionLayer'
import { EditorEvent, KeyEvent, PointerEvent } from '../event'
import {
  collectWirePortIndex,
  findWirePort,
  findWirePortFromIndex,
  getPortWorldDirection,
  isPortConnection,
  isSameConnection,
  syncWireConnections,
  type PortDir,
  type WirePort,
  type WirePortIndex
} from '../wireConnections'
import { renderEditorTree } from '../wireTopology'
import { hasRoom } from '../design'

function appendUniquePoint(points: { x: number; y: number }[], next: { x: number; y: number }) {
  const prev = points[points.length - 1]
  if (prev && prev.x === next.x && prev.y === next.y) return
  points.push(next)
}

/**
 * 首段端口出线正交引导：
 * - 鼠标离开起点 < gridSize 时不干预；
 * - 终点在出线方向前方（along > 0）时，首段严格沿出线方向走正交 L 折线；
 * - 起止间距 < 2 * gridSize 或终点处于 180° 同轴反向（perp === 0）时，完全尊重用户落点不死板折返；
 * - 终点在端口侧后方且距离 >= 2 * gridSize 时，沿出线方向引出 2 * gridSize 后正交绕行。
 */
export function computeGuidedFirstWirePoints(
  start: { x: number; y: number },
  end: { x: number; y: number },
  exitDir: PortDir,
  gridSize: number
): { x: number; y: number }[] | null {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const distance = Math.hypot(dx, dy)
  if (distance < gridSize) return null

  const ux = exitDir === 'right' ? 1 : exitDir === 'left' ? -1 : 0
  const uy = exitDir === 'down' ? 1 : exitDir === 'up' ? -1 : 0
  const along = dx * ux + dy * uy
  const perp = ux !== 0 ? dy : dx

  if (along > 0) {
    const points = [{ x: start.x, y: start.y }]
    const elbow = ux !== 0 ? { x: end.x, y: start.y } : { x: start.x, y: end.y }
    appendUniquePoint(points, elbow)
    appendUniquePoint(points, { x: end.x, y: end.y })
    return points
  }

  if (distance < 2 * gridSize || perp === 0) {
    return null
  }

  const lead = 2 * gridSize
  const points = [{ x: start.x, y: start.y }]
  const p1 = { x: start.x + ux * lead, y: start.y + uy * lead }
  const p2 = ux !== 0 ? { x: p1.x, y: end.y } : { x: end.x, y: p1.y }
  appendUniquePoint(points, p1)
  appendUniquePoint(points, p2)
  appendUniquePoint(points, { x: end.x, y: end.y })
  return points
}

/** 绘制导线 */
export default class ToolDrawWire extends ToolBase {
  readonly type = 'drawWire'
  wire: Line | null = null
  /** 重新计算 */
  resetCalculation = true
  private activePort: WirePort | null = null
  private readonly snapIndicator = new WireSnapMarker()
  /** 单次绘制会话内缓存的候选端口/母线段世界坐标快照，结构或视口变更时立即失效 */
  private portIndex: WirePortIndex | null = null
  private activeSession = false
  private angle = 0
  private cuts: number[] = []
  private undone: { x: number, y: number }[][] = []
  get pending() { return !!this.wire }
  get canRedoPoint() { return !!this.wire && this.undone.length > 0 }
  get hint() {
    if (this.wire) return '单击加点　撤销可退回上个落点　Enter 完成　Esc 取消'
  }

  private invalidatePortIndex = () => {
    this.portIndex = null
  }

  private discardDraft() {
    if (!this.wire) return
    const draft = this.wire
    this.wire = null
    if (draft.parent) draft.parent.remove(draft)
    else this.editor.sky.remove(draft)
    this.resetCalculation = true
    this.activePort = null
    this.snapIndicator.point = undefined
    this.invalidatePortIndex()
    this.editor.sky.render()
  }

  private commitDraft(finished: Line) {
    this.wire = null
    this.resetCalculation = true
    this.activePort = null
    this.snapIndicator.point = undefined
    this.invalidatePortIndex()
    if (finished.parent) finished.parent.remove(finished)
    else this.editor.sky.remove(finished)
    this.editor.tree.add(finished)
    if (typeof this.editor.tree?.traverse === 'function') {
      syncWireConnections(this.editor.tree)
    }
    renderEditorTree(this.editor, false)
    this.editor.sky.render()
    /** 触发撤销回退栈的收集 */
    this.editor.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: finished }))
  }

  // One click may commit both an automatic elbow and the chosen point.
  undoPoint() {
    const from = this.cuts.pop()
    if (!this.wire || from === undefined) return this.editor.finishTool()
    const pts = this.wire.userData._points ?? []
    this.undone.push(pts.splice(from))
    this.showCommitted(this.wire)
  }

  redoPoint() {
    const next = this.undone.pop()
    if (!this.wire || !next) return
    const points = (this.wire.userData._points ??= [])
    this.cuts.push(points.length)
    points.push(...next)
    this.showCommitted(this.wire)
  }

  private showCommitted(wire: Line) {
    const { x, y } = wire.position
    const points = wire.userData._points ?? []
    wire.userData._movePoints = points.slice()
    wire.setPoints(points.map(point => [point.x - x, point.y - y]))
    this.activePort = null
    this.snapIndicator.point = undefined
    this.resetCalculation = true
    this.editor.sky.render()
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
      // 未提交草稿驻留 sky 预览层（默认 enableCamera=true 随相机变换对齐），严禁污染静态 tree
      this.editor.sky.add(this.wire)
      this.cuts = []
      this.undone = []
      this.editor.sky.render()
      this.pointsChanged()
    } else {
      const committed = (this.wire.userData._movePoints ?? []).slice()
      const curPts = (this.wire.userData._points ??= [])
      if (committed.length > curPts.length) {
        this.cuts.push(curPts.length)
        this.undone = []
        this.wire.userData._points = committed
        this.pointsChanged()
      }
      this.resetCalculation = true
      if (this.activePort && (this.wire.userData._points?.length ?? 0) >= 2) {
        ;(this.wire.userData.connections ??= {}).end = this.activePort.connection
        this.commitDraft(this.wire)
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
      const basePoints = this.wire.userData._points ?? []
      const lastPoint = basePoints[basePoints.length - 1]
      if (!lastPoint) return
      let guidedPoints: { x: number; y: number }[] | null = null
      if (basePoints.length === 1) {
        const startConn = this.wire.userData.connections?.start
        if (isPortConnection(startConn)) {
          const startTarget = this.editor.tree.getObjectById?.(startConn.targetId)
          if (startTarget instanceof Img) {
            const exitDir = getPortWorldDirection(startTarget, startConn.portIndex)
            if (exitDir) {
              guidedPoints = computeGuidedFirstWirePoints(
                lastPoint,
                { x, y },
                exitDir,
                globalConfig.gridSize
              )
            }
          }
        }
      }

      if (guidedPoints) {
        this.resetCalculation = true
        this.wire.userData._movePoints = guidedPoints
      } else {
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
        const nextPoints = basePoints.slice()
        appendUniquePoint(nextPoints, { x: moveX, y: moveY })
        appendUniquePoint(nextPoints, { x, y })
        this.wire.userData._movePoints = nextPoints
      }
      // 根据_points点位减去x/y坐标得到points
      const { x: px, y: py } = this.wire.position
      const points: [number, number][] = (this.wire.userData._movePoints ?? []).map(
        (point: { x: number; y: number }) => [point.x - px, point.y - py]
      )
      this.wire.setPoints(points)
      // 预览移动阶段仅刷新 sky 交互层，静态 tree 与 ground 保持 0 次重绘、0 次全图拓扑计算
      this.editor.sky.render()
    }
  }

  onKeydown = (event: KeyEvent) => {
    const { code } = event.origin as KeyboardEvent
    switch (code) {
      case 'Enter':
        if (this.wire) {
          const committed = this.wire.userData._points as { x: number; y: number }[]
          if (committed.length < 2) {
            this.discardDraft()
            this.pointsChanged()
            break
          }
          const { x: px, y: py } = this.wire.position
          const points = committed.map((point) => ([point.x - px, point.y - py] as [number, number]))
          this.wire.setPoints(points)
          this.commitDraft(this.wire)
        }
        break;
      case 'Escape':
        if (this.wire) {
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

  calculatedAdsorptionEffect(point: Vector2) {
    const tolerance = this.editor.tree.getWorldLenByPage(8, 0).x
    let found: WirePort | null
    if (this.activeSession) {
      this.portIndex ??= collectWirePortIndex(this.editor.tree)
      found = findWirePortFromIndex(this.portIndex, point, tolerance)
    } else {
      const excludeIds = this.wire ? [this.wire.uuid] : undefined
      found = findWirePort(this.editor.tree, point, tolerance, excludeIds)
    }
    if (found && this.wire && isSameConnection(this.wire.userData.connections?.start, found.connection)) {
      found = null
    }
    this.activePort = found
    this.snapIndicator.point = found?.position
    this.editor.sky.render()
  }

  active() {
    this.activeSession = true
    this.invalidatePortIndex()
    this.editor.selector.hittable = false
    this.editor.guideline.visible = true
    this.editor.sky.add(this.snapIndicator)
    this.editor.sky.render()
    this.editor.addEventListener(PointerEvent.TAP, this.onTap)
    this.editor.addEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
    this.editor.addEventListener(EditorEvent.HISTORY_CHANGE, this.invalidatePortIndex)
    this.editor.addEventListener(EditorEvent.ADD, this.invalidatePortIndex)
    this.editor.addEventListener(EditorEvent.REMOVE, this.invalidatePortIndex)
    this.editor.addEventListener(EditorEvent.UPDATE, this.invalidatePortIndex)
    this.editor.orbitControler?.addEventListener(OrbitEvent.CHANGE, this.invalidatePortIndex)
  }
  inactive() {
    this.activeSession = false
    this.cuts = []
    this.undone = []
    this.discardDraft()
    this.resetCalculation = true
    this.snapIndicator.point = undefined
    this.activePort = null
    this.invalidatePortIndex()
    this.editor.sky.remove(this.snapIndicator)
    this.editor.selector.hittable = true
    this.editor.guideline.visible = false
    this.editor.sky.render()
    this.editor.removeEventListener(PointerEvent.TAP, this.onTap)
    this.editor.removeEventListener(PointerEvent.MOVE, this.onMove)
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
    this.editor.removeEventListener(EditorEvent.HISTORY_CHANGE, this.invalidatePortIndex)
    this.editor.removeEventListener(EditorEvent.ADD, this.invalidatePortIndex)
    this.editor.removeEventListener(EditorEvent.REMOVE, this.invalidatePortIndex)
    this.editor.removeEventListener(EditorEvent.UPDATE, this.invalidatePortIndex)
    this.editor.orbitControler?.removeEventListener(OrbitEvent.CHANGE, this.invalidatePortIndex)
  }
}
