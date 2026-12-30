
/*
 * @Description: 
 * @Author: ldx
 * @Date: 2024-08-20 14:50:58
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-06 17:33:02
 */


import _ from 'lodash'
import globalConfig from './config'
import { getClosestTimesVal } from './utils'
import { createSymbol } from './symbol'
import { instantiateCustomSymbol, type CustomSymbolDef } from './customSymbol'
import { designChildren, hasRoom, pendingShape, snapshotChildren } from './design'
import { OrbitEvent, OrbitControler, Camera, Scene, IObject, Group, Text, Object2D, Vector2, type FitPadding } from '@/dxCanvas'
import { Ruler, Grid, Guideline } from './objects'
import { getEditingTextUuid, isVisibleInTree, visibleBounds } from './visibility'
import { EventDispatcher, IPointerEvent } from '@/dxCanvas/event'
import Selector from './selector'
import { LocateHighlightLayer } from './selector/locateHighlightLayer'
import { SelectionLayer } from './selector/selectionLayer'
import { ResizeGesture } from './selector/resize'
import { occupiedKey } from './keybord/focus'
import { MyPointerEvent, MyDragEvent, KeyEvent, EditorEvent } from './event'
import ToolManager from './tools/toolManager'
import KeybordManger from './keybord/keybordManger'
import HistoryManager from './history/historyManager'
import CursorManger from './cursor/cursorManager'
import { Creator } from '@/dxCanvas/utils'
import { assertFileSize, copyProject, normalizeDocument } from '@/monitor/document'
import { readDrawingFile } from '@/monitor/openFile'
import { emptyProject, SCHEMA_VERSION, type Drawing, type Project } from '@/monitor/model'
import { assertBindings } from '@/monitor/validation'
import { chengjiangStation } from '@/monitor/chengjiang/drawing'
import { syncWireConnections } from './wireConnections'
import {
  DEFAULT_ROUTING_CONFIG,
  resolveRoutingConfig,
  syncWireJumpArcs,
  type ParallelLaneOptions,
  type ParallelLaneResult,
  type RoutingConfig
} from './wireTopology'
import type { PartialRoutingConfig } from './parallelLanes'
import DocumentSession from './documentSession'
import LineVertexEditor from './lineVertexEditor'
import { installSceneThemeAdapter, resolveCanvasThemeProfile, subscribeCanvasFollowTheme } from './canvasThemeAdapter'
import { subscribeWorkbenchTheme } from './theme'

type Option = {
  container: HTMLDivElement
  reportError?: (message: string) => void
  requestDiscard: (backupName?: string) => Promise<boolean>
}
export class EditorView extends EventDispatcher {
  suspended = false
  fitToWindow = false
  private resizeWorkspace?: ResizeObserver
  private generation = 0
  /** 仅在导入/新建/切换工程时自增，用于通知检索弹窗等只读辅助层重置跨工程过滤状态 */
  documentGeneration = 0
  reportError: (message: string) => void = console.warn
  domElement!: HTMLDivElement
  /** 相机 */
  camera!: Camera
  /** 背景层 */
  ground!: Scene
  /** 内容层 */
  tree!: Scene
  private renderTreeRaw?: () => void
  private detachTreeTheme?: () => void
  private unsubscribeTheme?: () => void
  private unsubscribeFollowTheme?: () => void
  /** 变化层 */
  sky!: Scene
  /** 控制器 */
  orbitControler!: OrbitControler
  guideline = new Guideline({
    visible: false,
    style: {
      lineWidth: 1,
      strokeStyle: globalConfig.guidelineColor,
      lineDash: [5, 5],
    }
  })
  grid = new Grid()
  ruler!:Ruler
  selector = new Selector(this)
  private selectionLayer = new SelectionLayer(this)
  private locateHighlight = new LocateHighlightLayer(this)
  private resizing?: { pointer: number, gesture: ResizeGesture }
  downing: boolean = false
  dragging: boolean = false
  shiftKey: boolean = false
  ctrlKey: boolean = false
  altKey: boolean = false
  private pointer?: { id: number, x: number, y: number }
  private drawingPointer?: MouseEvent
  private lastTap?: { x: number, y: number, at: number }
  private static readonly DESKTOP_DRAG_THRESHOLD_PX = 2
  private static readonly TOUCH_DRAG_THRESHOLD_PX = 8
  private touchPointers = new Map<number, PointerEvent>()
  private touchPinch?: { anchor: Vector2; distance: number; zoom: number }
  private touchPendingPanOrTap?: {
    pointerId: number
    startX: number
    startY: number
    downEvent: PointerEvent
  }
  private touchPanning = false
  private touchGestureMoved = false
  private pendingTouchMoves = new Map<number, PointerEvent>()
  private touchMoveRaf: number | null = null
  tool = new ToolManager(this)
  keybord = new KeybordManger(this)
  project: Project = emptyProject()
  history = new HistoryManager(this)
  documentSession!: DocumentSession
  vertexEditor!: LineVertexEditor
  cursor = new CursorManger(this)
  pastetype = ''
  pasteData = new Group({ name: '粘贴组', hitBounds: false, style: { globalAlpha: 0.3 } })
  lastParallelLanes?: ParallelLaneResult
  constructor(option: Option) {
    super()
    if (!option.container) return
    // 场景相关
    this.domElement = option.container
    if (this.domElement.style) {
      this.domElement.style.touchAction = 'none'
    }
    if (option.reportError) this.reportError = option.reportError
    this.camera = new Camera()
    this.ground = new Scene({ container: this.domElement, camera: this.camera })
    this.tree = new Scene({ container: this.domElement, camera: this.camera })
    this.detachTreeTheme = installSceneThemeAdapter(this.tree, () => resolveCanvasThemeProfile(this.project?.background))
    // 统一收口所有直接调用 tree.render() 的内容编辑路径，自动同步跨线跳弧；
    // 镜头平移/缩放走 renderLayers() -> renderTreeRaw()，避免冗余重算。
    const rawTreeRender = this.tree.render
    this.renderTreeRaw = rawTreeRender
    this.tree.render = () => {
      this.renderTree()
    }
    this.sky = new Scene({ container: this.domElement, camera: this.camera })
    // 控制器相关
    this.orbitControler = new OrbitControler(this.tree)
    this.orbitControler.maxZoom = 50
    // 窄屏及省级主干电网大图幅也要能在「适合窗口」时完整收纳全图边界。
    this.orbitControler.minZoom = 0.04

    this.ground.add(this.grid)
    this.addEventListener(EditorEvent.HISTORY_CHANGE, () => this.grid.adaptTo(this.project.background))
    this.ruler = new Ruler(this)
    this.sky.add(this.guideline, this.selectionLayer, this.locateHighlight)
    this.vertexEditor = new LineVertexEditor(this)

    this.importJson(chengjiangStation())

    this.documentSession = new DocumentSession(this, option.requestDiscard)

    this.listen()

  }
  isInteractiveTransform(): boolean {
    const active = this.tool?.activeTool
    const drawingPreview = Boolean(
      active && (
        ('wire' in active && (active as { wire?: unknown }).wire) ||
        ('busbar' in active && (active as { busbar?: unknown }).busbar)
      )
    )
    return Boolean(this.resizing || this.dragging || this.selector?.dragging || this.vertexEditor?.capturing || drawingPreview)
  }

  getRoutingConfig(): RoutingConfig {
    // 严格读取当前工程配置，未含 routing 的旧工程回退不可变默认配置，杜绝跨工程全局配置污染
    return resolveRoutingConfig(this.project?.routing, DEFAULT_ROUTING_CONFIG)
  }

  getRoutingOptions(interactive = this.isInteractiveTransform()): ParallelLaneOptions {
    return {
      ...this.getRoutingConfig(),
      interactive
    }
  }

  setRoutingConfig(patch: PartialRoutingConfig) {
    const current = this.getRoutingConfig()
    const next = resolveRoutingConfig(patch, current)
    if (_.isEqual(current, next) && (this.project?.routing === undefined || _.isEqual(this.project.routing, next))) {
      return
    }
    this.updateProject({ ...(this.project ?? emptyProject()), routing: next })
    this.renderContent(false)
    this.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
  }

  private syncWireVisuals(interactive = this.isInteractiveTransform()) {
    const res = syncWireJumpArcs(this.tree, this.getRoutingOptions(interactive))
    this.lastParallelLanes = res.parallelLanes
    return res
  }

  /** 仅纯视觉重绘 tree 画布，不触发全图连线拓扑、平行车道或跨线跳弧重算（供 Hover/选中态切换使用） */
  renderTreeVisualOnly() {
    if (this.renderTreeRaw) this.renderTreeRaw()
    else this.tree.render()
  }

  /** 同步连线与跳弧后仅重绘 tree 与 sky，避免画布视口未移动时无谓重绘静止的 ground 网格层 */
  renderContent(interactive = this.isInteractiveTransform()) {
    syncWireConnections(this.tree)
    this.syncWireVisuals(interactive)
    this.renderTreeVisualOnly()
    this.sky.render()
  }

  /** 统一收口单帧内容层同步与渲染，避免包装钩子触发重复全图计算。 */
  renderTree(interactive = this.isInteractiveTransform()) {
    this.syncWireVisuals(interactive)
    this.renderTreeVisualOnly()
  }

  render = () => {
    syncWireConnections(this.tree)
    this.syncWireVisuals()
    this.renderLayers()
  }

  private renderLayers() {
    this.ground.render()
    this.renderTreeVisualOnly()
    this.sky.render()
  }

  onWheel = (event: WheelEvent) => {
    if (this.suspended) return
    event.preventDefault()
    if (this.resizing || this.downing) return
    if (this.guideline.visible) this.drawingPointer = event
    if (event.ctrlKey || event.metaKey) {
      this.orbitControler.wheel(event)
    } else {
      if (!this.orbitControler.enablePan) return
      const down = new PointerEvent('pointerdown', { clientX: 0, clientY: 0 })
      this.orbitControler.pointerdown(down)
      const move = new PointerEvent('pointermove', {
        clientX: -event.deltaX,
        clientY: -event.deltaY
      })
      this.orbitControler.pointermove(move)
      this.orbitControler.pointerup()
    }
  }

  private resizeAt(event: PointerEvent) {
    if (!this.resizing || this.resizing.pointer !== event.pointerId) return
    const { gesture } = this.resizing
    const point = this.tree.getWorldByClient(event.clientX, event.clientY)
    gesture.apply(point, event.shiftKey, globalConfig.moveSize)
    this.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: gesture.shape }))
    this.renderContent(true)
  }

  private cancelResize = () => {
    if (!this.resizing) return
    const { gesture } = this.resizing
    this.resizing = undefined
    gesture.restore()
    this.cursor.setCursor('auto')
    this.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: gesture.shape }))
    this.renderContent(false)
  }

  private getTouchPair() {
    const [a, b] = this.touchPointers.values()
    const center = this.tree.getPageByClient((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
    const distance = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY))
    return { center, distance }
  }

  private isTouchOnSelectedTarget(event: PointerEvent): boolean {
    const selectedLine = this.vertexEditor?.selectedLine
    if (selectedLine) {
      const click = this.tree.getWorldByClient(event.clientX, event.clientY)
      const matrix = selectedLine.worldMatrix
      const world = new Vector2()
      const maxSq = (12 / Math.max(0.01, this.camera.zoom)) ** 2
      let hitVertex = false
      selectedLine.forEachPoint((x, y) => {
        if (!hitVertex && world.set(x, y).applyMatrix3(matrix).distanceToSquared(click) <= maxSq) {
          hitVertex = true
        }
      })
      if (hitVertex) return true
    }
    const hitObj = this.selector?.findUI(new MyPointerEvent('down', event))
    if (!hitObj) return false
    for (let cur: Object2D | undefined = hitObj; cur && cur !== this.tree; cur = cur.parent) {
      if (this.selector.hasItem(cur)) return true
    }
    return false
  }

  /** 立即同步消费尚未派发的触控 pointermove，防止在 pointerup / pointercancel / cancelPointer 丢失最后一帧坐标 */
  flushPendingTouchMove = () => {
    this.doFlushPendingTouchMove()
  }

  private doFlushPendingTouchMove() {
    if (this.touchMoveRaf != null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.touchMoveRaf)
      this.touchMoveRaf = null
    }
    if (!this.pendingTouchMoves?.size) return
    const moves = Array.from(this.pendingTouchMoves.values())
    this.pendingTouchMoves.clear()
    if (this.suspended) return

    if (this.touchPinch && (this.touchPointers?.size ?? 0) >= 2) {
      let lastMatched: PointerEvent | undefined
      for (const ev of moves) {
        if (this.touchPointers.has(ev.pointerId)) {
          this.touchPointers.set(ev.pointerId, ev)
          lastMatched = ev
        }
      }
      if (lastMatched) {
        this.applyTouchPinch(lastMatched)
      }
      return
    }

    for (const ev of moves) {
      this.processTouchMove(ev)
    }
  }

  private applyTouchPinch(event: PointerEvent) {
    if (!this.touchPinch || (this.touchPointers?.size ?? 0) < 2) return
    const { center, distance } = this.getTouchPair()
    const { minZoom, maxZoom } = this.orbitControler
    const { anchor, zoom } = this.touchPinch
    const nextZoom = Math.max(minZoom, Math.min(maxZoom, (zoom * distance) / this.touchPinch.distance))
    if (!Number.isFinite(nextZoom) || nextZoom <= 0) return
    this.fitToWindow = false
    this.touchGestureMoved = true
    this.lastTap = undefined
    this.camera.zoom = nextZoom
    this.camera.position.set(anchor.x * nextZoom - center.x, anchor.y * nextZoom - center.y)
    this.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('move', event))
  }

  private processTouchMove(event: PointerEvent) {
    if (this.suspended) return
    if (this.touchPointers?.has(event.pointerId)) {
      this.touchPointers.set(event.pointerId, event)
    }
    if (this.touchPinch && (this.touchPointers?.size ?? 0) >= 2) {
      this.applyTouchPinch(event)
      return
    }
    if (this.touchPanning) {
      this.fitToWindow = false
      this.touchGestureMoved = true
      this.orbitControler.pointermove(event)
      return
    }
    if (this.touchPendingPanOrTap && this.touchPendingPanOrTap.pointerId === event.pointerId) {
      const dist = Math.hypot(
        event.clientX - this.touchPendingPanOrTap.startX,
        event.clientY - this.touchPendingPanOrTap.startY
      )
      if (dist <= EditorView.TOUCH_DRAG_THRESHOLD_PX) return
      const downEv = this.touchPendingPanOrTap.downEvent
      this.touchPendingPanOrTap = undefined
      this.touchPanning = true
      this.touchGestureMoved = true
      this.fitToWindow = false
      this.lastTap = undefined
      this.selector.hoverTarget = null
      this.orbitControler.pointerdown(downEv)
      this.orbitControler.pointermove(event)
      return
    }
    if (this.resizing) {
      this.touchGestureMoved = true
      this.resizeAt(event)
      return
    }
    if (this.pointer && this.pointer.id !== event.pointerId) return
    if (this.downing) {
      if (!this.dragging) {
        if (
          this.pointer &&
          Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) <=
            EditorView.TOUCH_DRAG_THRESHOLD_PX
        ) {
          return
        }
        this.lastTap = undefined
        this.dragging = true
        this.touchGestureMoved = true
        this.dispatchEvent(MyDragEvent.START, new MyDragEvent('start', event))
      } else {
        this.dispatchEvent(MyDragEvent.DRAG, new MyDragEvent('drag', event))
      }
    }
  }

  private abortSinglePointerAction(resetTool = true) {
    this.lastTap = undefined
    this.shiftKey = this.ctrlKey = this.altKey = false
    this.touchPendingPanOrTap = undefined
    if (this.touchPanning) {
      this.touchPanning = false
      this.orbitControler.pointerup()
    }
    this.cancelResize()
    if (!this.downing) {
      // A wire or busbar remains live between pointer presses.
      if (resetTool && (pendingShape(this) || this.tool.activeTool?.pending) && this.tool.toolMap.has('operationGraph')) {
        this.tool.setActiveTool('operationGraph')
      }
      return
    }
    const wasDragging = this.dragging
    this.pointer = undefined
    this.downing = false
    // 先清交互标志再执行还原与渲染，确保中断取消时以 interactive=false 恢复完整平行通道与跳弧
    this.dragging = false
    this.vertexEditor.cancel()
    this.selector.cancelDrag()
    this.orbitControler.pointerup()
    if (wasDragging && this.lastParallelLanes?.degraded) {
      this.render()
    }
    if (resetTool && this.tool.toolMap.has('operationGraph') && this.tool.getActiveToolName() !== 'operationGraph') {
      this.tool.setActiveTool('operationGraph')
    }
  }

  private cancelPointer = () => {
    this.doFlushPendingTouchMove()
    this.abortSinglePointerAction(true)
    this.touchPointers?.clear()
    this.touchPinch = undefined
    this.touchGestureMoved = false
  }

  onPointercancel = (event: PointerEvent) => {
    this.doFlushPendingTouchMove()
    if (
      event?.pointerType === 'touch' &&
      !this.touchPointers?.has(event.pointerId) &&
      this.pointer?.id !== event.pointerId &&
      this.resizing?.pointer !== event.pointerId
    ) {
      return
    }
    this.cancelPointer()
  }

  onPointerdown = (event: PointerEvent) => {
    if (this.suspended || event.button !== 0) return

    // 触控专属分流（双指捏合缩放 + 选择工具单指防误触平移）；桌面 mouse / pen 路径 100% 原样保留
    if (event.pointerType === 'touch') {
      const touchPointers = (this.touchPointers ??= new Map())
      this.doFlushPendingTouchMove()
      if (touchPointers.size >= 2) {
        this.cancelPointer()
        return
      }
      touchPointers.set(event.pointerId, event)
      this.domElement?.setPointerCapture?.(event.pointerId)

      // 第 2 指按下：立即撤销第 1 指未提交动作，无缝进入双指世界锚点捏合缩放 + 平移
      if (touchPointers.size === 2) {
        this.abortSinglePointerAction(true)
        this.touchGestureMoved = true
        this.selector.hoverTarget = null
        const { center, distance } = this.getTouchPair()
        this.touchPinch = {
          anchor: this.tree.getWorldByPage(center.x, center.y),
          distance,
          zoom: this.camera.zoom
        }
        return
      }

      // 第 1 指按下
      this.touchPinch = undefined
      this.touchPanning = false
      this.touchPendingPanOrTap = undefined
      this.touchGestureMoved = false
      if (this.selector.editing) this.selector.closeInnerEditor()

      const corner = this.selectionLayer.hit(event)
      if (corner) {
        this.lastTap = undefined
        const point = this.tree.getWorldByClient(event.clientX, event.clientY)
        this.resizing = { pointer: event.pointerId, gesture: new ResizeGesture(corner.shape, corner.index, point) }
        this.cursor.setCursor(corner.cursor)
        return
      }

      const isSelectTool = this.tool.getActiveToolName() === 'operationGraph'
      if (isSelectTool && !this.isTouchOnSelectedTarget(event)) {
        // 按在空白处或未选中图形上：超过 8px 直接平移画布相机，<= 8px 抬起才按 tap 触发点选
        this.touchPendingPanOrTap = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          downEvent: event
        }
        return
      }

      this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
      this.downing = true
      this.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', event))
      return
    }

    // 忽略非主指针及并发重入，确保桌面单手势单指针原子语义
    if (event.isPrimary === false || this.downing || this.resizing) return
    if (this.selector.editing) this.selector.closeInnerEditor()
    const corner = this.selectionLayer.hit(event)
    if (corner) {
      this.lastTap = undefined
      const point = this.tree.getWorldByClient(event.clientX, event.clientY)
      this.resizing = { pointer: event.pointerId, gesture: new ResizeGesture(corner.shape, corner.index, point) }
      this.cursor.setCursor(corner.cursor)
      return
    }
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
    this.downing = true
    this.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', event))
  }

  onPointermove = (event: PointerEvent) => {
    if (this.suspended) return
    if (event.pointerType === 'touch') {
      if (
        !this.touchPointers?.has(event.pointerId) &&
        this.pointer?.id !== event.pointerId &&
        this.resizing?.pointer !== event.pointerId
      ) {
        return
      }
      ;(this.pendingTouchMoves ??= new Map()).set(event.pointerId, event)
      if (this.touchMoveRaf == null) {
        if (typeof requestAnimationFrame === 'function') {
          this.touchMoveRaf = requestAnimationFrame(() => {
            this.touchMoveRaf = null
            this.doFlushPendingTouchMove()
          })
        } else {
          this.doFlushPendingTouchMove()
        }
      }
      return
    }

    if (this.resizing) return this.resizeAt(event)
    if (this.pointer && this.pointer.id !== event.pointerId) return
    this.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', event))
    if (!this.downing) {
      const corner = this.selectionLayer.hit(event)
      if (corner) this.cursor.setCursor(corner.cursor)
      else if (this.cursor.getCursor()?.endsWith('-resize')) {
        this.cursor.setCursor(this.selector.hoverTarget ? 'move' : 'auto')
      }
    }
    if (this.downing) {
      if (!this.dragging) {
        if (
          this.pointer &&
          Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) <
            EditorView.DESKTOP_DRAG_THRESHOLD_PX
        ) {
          return
        }
        this.lastTap = undefined
        this.dragging = true
        this.dispatchEvent(MyDragEvent.START, new MyDragEvent('start', event))
      } else {
        this.dispatchEvent(MyDragEvent.DRAG, new MyDragEvent('drag', event))
      }
    }
  }

  onPointerup = (event: PointerEvent) => {
    if (this.suspended) return
    if (event.pointerType === 'touch') {
      this.doFlushPendingTouchMove()
      const hadTouch = Boolean(this.touchPointers?.delete(event.pointerId))
      if ((this.touchPointers?.size ?? 0) > 0) {
        const [remaining] = this.touchPointers.values()
        if (remaining) {
          this.touchPinch = undefined
          this.touchPendingPanOrTap = undefined
          this.touchPanning = true
          this.touchGestureMoved = true
          this.orbitControler.pointerdown(remaining)
        }
        return
      }
      if (this.touchPinch || this.touchPanning) {
        this.touchPinch = undefined
        this.touchPanning = false
        this.touchPendingPanOrTap = undefined
        this.touchGestureMoved = false
        this.orbitControler.pointerup()
        return
      }
      if (this.touchPendingPanOrTap && this.touchPendingPanOrTap.pointerId === event.pointerId) {
        const pending = this.touchPendingPanOrTap
        const moved = this.touchGestureMoved
        this.touchPendingPanOrTap = undefined
        this.touchGestureMoved = false
        if (!moved) {
          this.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', pending.downEvent))
          this.dispatchEvent(MyPointerEvent.UP, new MyPointerEvent('up', event))
          this.vertexEditor.cancel()
          if (!event.target || (this.domElement?.contains?.(event.target as Node) ?? true)) {
            this.onTap(event)
          }
        }
        return
      }
      if (hadTouch && this.touchGestureMoved && !this.resizing && !this.downing) {
        this.touchGestureMoved = false
        return
      }
      this.touchGestureMoved = false
    }

    if (this.resizing) {
      if (this.resizing.pointer !== event.pointerId) return
      const { gesture } = this.resizing
      this.resizeAt(event)
      this.resizing = undefined
      // 缩放结束补齐非交互终态平行车道分离与跳弧同步（视口未变，不重绘 ground 网格层）
      this.renderContent(false)
      if (gesture.changed) this.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: gesture.shape }))
      return
    }
    if (!this.downing || this.pointer?.id !== event.pointerId || event.button !== 0) return
    this.pointer = undefined
    this.downing = false
    this.dispatchEvent(MyPointerEvent.UP, new MyPointerEvent('up', event))
    if (this.dragging) {
      this.dragging = false
      this.dispatchEvent(MyDragEvent.END, new MyDragEvent('end', event))
    } else {
      this.vertexEditor.cancel()
      if (event.target && this.domElement.contains(event.target as Node)) this.onTap(event)
    }
  }
  onTap = (event: PointerEvent) => {
    // Each drawing click is a vertex. Only nearby clicks in selection mode
    // can open a text editor, and no delayed tap may leak into a new tool.
    const previous = this.lastTap
    const { clientX: x, clientY: y, timeStamp: at } = event
    const selecting = this.tool.getActiveToolName() === 'operationGraph' && !event.ctrlKey && !event.metaKey && !event.shiftKey
    const doubleTapRadius = event.pointerType === 'touch' ? 16 : 5
    this.lastTap = undefined
    if (selecting && previous && at - previous.at < 350 && Math.hypot(x - previous.x, y - previous.y) <= doubleTapRadius) {
      this.dispatchEvent(MyPointerEvent.DOUBLE_TAP, new MyPointerEvent('double_tap', event))
      return
    }
    if (selecting) this.lastTap = { x, y, at }
    this.dispatchEvent(MyPointerEvent.TAP, new MyPointerEvent('tap', event))
  }

  /** 右键事件 */
  onContextMenu = (event: MouseEvent) => {
    if (this.suspended) return
    event.preventDefault()
    this.dispatchEvent(MyPointerEvent.MENU, new MyPointerEvent('menu', event))
  }

  onKeyDown = (event: KeyboardEvent) => {
    if (!this.acceptsKey(event)) return
    if (this.resizing || this.downing) {
      if (event.key === 'Escape') this.cancelPointer()
      event.preventDefault()
      return
    }
    if (event.key === 'Escape' && !this.selector.editing) {
      const tool = this.tool.activeTool
      const pending = tool && (('wire' in tool && tool.wire) || ('busbar' in tool && tool.busbar))
      if (!pending) {
        if (tool?.type === 'operationGraph') this.selector.cancel()
        else this.finishTool()
        event.preventDefault()
        return
      }
    }
    const { shiftKey, altKey, ctrlKey, metaKey } = event
    this.ctrlKey = ctrlKey || metaKey
    this.shiftKey = shiftKey
    this.altKey = altKey
    this.dispatchEvent(KeyEvent.DOWN, new KeyEvent('down', event))
    if (!event.repeat) {
      this.dispatchEvent(KeyEvent.HOLD, new KeyEvent('hold', event))
    }
  }
  onKeyUp = (event: KeyboardEvent) => {
    if (!this.acceptsKey(event)) return
    const { shiftKey, altKey, ctrlKey, metaKey } = event
    this.ctrlKey = ctrlKey || metaKey
    this.shiftKey = shiftKey
    this.altKey = altKey
    this.dispatchEvent(KeyEvent.UP, new KeyEvent('up', event))
  }


  private draggedSymbol?: { url: string; name: string } | { customSymbol: CustomSymbolDef }

  beginSymbolDrag(item: { url: string, name: string }) {
    this.finishTool()
    this.draggedSymbol = item
    this.domElement.addEventListener('dragenter', this.dragenter)
    this.domElement.addEventListener('dragover', this.dragover)
    this.domElement.addEventListener('drop', this.drop)
  }

  beginCustomSymbolDrag(def: CustomSymbolDef) {
    this.finishTool()
    this.draggedSymbol = { customSymbol: def }
    this.domElement.addEventListener('dragenter', this.dragenter)
    this.domElement.addEventListener('dragover', this.dragover)
    this.domElement.addEventListener('drop', this.drop)
  }

  placeCustomSymbol(def: CustomSymbolDef, worldCenter?: [number, number]) {
    if (this.suspended || !hasRoom(this)) return null
    try {
      const image = instantiateCustomSymbol(def)
      const cx = worldCenter ? worldCenter[0] : this.camera.position.x
      const cy = worldCenter ? worldCenter[1] : this.camera.position.y
      image.position.set(
        getClosestTimesVal(cx - image.size.x / 2, globalConfig.moveSize),
        getClosestTimesVal(cy - image.size.y / 2, globalConfig.moveSize)
      )
      image.computeBoundsBox(false)
      this.tree.add(image)
      this.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: image }))
      this.selector.select(image)
      this.render()
      return image
    } catch {
      this.reportError('无法放置自定义图元，请重试')
      return null
    }
  }

  endSymbolDrag() {
    if (!this.draggedSymbol) return
    this.draggedSymbol = undefined
    this.domElement.removeEventListener('dragenter', this.dragenter)
    this.domElement.removeEventListener('dragover', this.dragover)
    this.domElement.removeEventListener('drop', this.drop)
  }

  dragenter = (event: DragEvent) => {
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }
  dragover = (event: DragEvent) => {
    event.preventDefault()
    this.dragenter(event)
  }
  drop = async (event: DragEvent) => {
    event.preventDefault()
    const item = this.draggedSymbol
    this.endSymbolDrag()
    if (this.suspended || !item) return
    if ('customSymbol' in item) {
      if (event.dataTransfer?.getData('customSymbolId') !== item.customSymbol.id) return
      const coord = this.tree.getWorldByClient(event.clientX, event.clientY)
      this.placeCustomSymbol(item.customSymbol, [coord.x, coord.y])
      return
    }
    if (event.dataTransfer?.getData('img') !== item.url ||
      event.dataTransfer?.getData('name') !== item.name) return
    const generation = this.generation
    const coord = this.tree.getWorldByClient(event.clientX, event.clientY)
    try {
      // Never fetch a URL supplied only by the OS or another browser tab.
      const image = await createSymbol(item.url, item.name)
      if (generation !== this.generation || this.suspended || !hasRoom(this)) return
      image.position.set(
        getClosestTimesVal(coord.x - image.size.x / 2, globalConfig.moveSize),
        getClosestTimesVal(coord.y - image.size.y / 2, globalConfig.moveSize)
      )
      this.tree.add(image)
      this.dispatchEvent(EditorEvent.ADD, new EditorEvent('add', { target: image }))
      this.selector.select(image)
      this.render()
    } catch {
      if (generation === this.generation) this.reportError('无法加载图元，请重新拖入')
    }
  }

  private finishInput() {
    if (
      this.downing ||
      this.resizing ||
      (this.touchPointers?.size ?? 0) > 0 ||
      this.touchPendingPanOrTap ||
      this.touchPanning ||
      (this.pendingTouchMoves?.size ?? 0) > 0
    ) {
      this.cancelPointer()
    }
    this.lastTap = undefined
    if (this.selector?.editing) this.selector.closeInnerEditor()
  }

  finishTool() {
    this.finishInput()
    if (this.tool.toolMap.has('operationGraph') && this.tool.getActiveToolName() !== 'operationGraph') {
      this.tool.setActiveTool('operationGraph')
    }
  }

  setSuspended(value: boolean) {
    if (this.suspended === value) return
    this.suspended = value
    if (!value) return
    this.locateHighlight?.clear()
    this.finishTool()
    this.endSymbolDrag()
    this.generation++
    this.downing = this.dragging = false
    this.shiftKey = this.ctrlKey = this.altKey = false
    this.orbitControler.pointerup()
  }

  private acceptsKey(event: KeyboardEvent) {
    if (this.suspended || occupiedKey(event)) return false
    return !(event.target instanceof HTMLElement && event.target.closest('[role="dialog"]'))
  }

  getDocument(): Drawing {
    const active = this.selector?.editing ? this.selector.element : null
    const editing = active && 'uuid' in active ? active.children?.[0] ?? active : null
    const children = snapshotChildren(designChildren(this), editing?.uuid)
    return { schemaVersion: SCHEMA_VERSION, project: _.cloneDeep(this.project ?? emptyProject()), children }
  }

  updateProject(next: Project) {
    const project = copyProject(next)
    if (_.isEqual(project, this.project)) return
    const snapshot = this.getDocument()
    assertBindings(snapshot.children, project)
    assertFileSize(JSON.stringify({ ...snapshot, project }))
    this.project = project
    this.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update'))
  }

  private prepareChildren(children: IObject[]): Object2D[] {
    const prepared: Object2D[] = []
    try {
      for (const item of children) prepared.push(Creator.get(item.tag).one(item))
      // Compute geometry before touching the open document. Invalid nested data can throw here.
      const staging = new Group()
      staging.add(...prepared)
      syncWireConnections(staging)
      staging.clear()
      return prepared
    } catch (error) {
      for (const node of prepared) node.destroy()
      throw error
    }
  }

  private replaceChildren(children: Object2D[]) {
    this.locateHighlight?.clear()
    const previous = [...this.tree.children]
    this.tree.clear()
    for (const node of previous) node.destroy()
    this.tree.add(...children)
    this.renderTree(false)
  }

  exportJson(children: IObject[]) {
    this.replaceChildren(this.prepareChildren(children))
  }

  async openFile(file: File, signal: AbortSignal) {
    const generation = this.generation
    const stale = () => signal.aborted || generation !== this.generation || this.suspended
    let drawing: Drawing
    try { drawing = await readDrawingFile(file, signal) }
    catch (error) {
      if (stale()) return
      throw error
    }
    if (stale()) return
    const prepared = this.stageDocument(drawing)
    if (await this.documentSession.confirmDiscard() && !stale()) {
      this.applyDocument(prepared, drawing.project)
    } else {
      for (const node of prepared) node.destroy()
    }
  }

  importJson(data: unknown) {
    const drawing = normalizeDocument(data)
    this.applyDocument(this.stageDocument(drawing), drawing.project)
  }

  private stageDocument({ children, project }: Drawing) {
    const prepared = this.prepareChildren(children)
    try {
      // Legacy files can grow during migration. Refuse before disturbing the
      // active drawing if the resulting v2 file could not be saved and reopened.
      assertFileSize(JSON.stringify({ schemaVersion: SCHEMA_VERSION, project, children: snapshotChildren(prepared) }))
      return prepared
    } catch (error) {
      for (const node of prepared) node.destroy()
      throw error
    }
  }

  private applyDocument(prepared: Object2D[], project: Project) {
    if (this.downing || this.resizing) this.cancelPointer()
    this.locateHighlight?.clear()
    this.endSymbolDrag()
    this.generation++
    this.documentGeneration++
    this.lastTap = undefined
    if (this.selector.editing) this.selector.closeInnerEditor(true)
    if (this.tool.toolMap.has('operationGraph')) this.tool.setActiveTool('operationGraph')
    this.selector.cancel()
    this.selector.hoverTarget = null
    // Clipboard links belong to this project's entity and point IDs. Keep the
    // clipboard intact on validation errors, discard it on actual replacement.
    if (this.pasteData?.children.length) {
      const staleClipboard = [...this.pasteData.children]
      this.pasteData.clear()
      for (const node of staleClipboard) node.destroy()
      this.dispatchEvent(EditorEvent.PASTE_CHANGE, new EditorEvent('reset'))
    }
    this.project = project
    this.replaceChildren(prepared)
    this.documentSession?.markSaved()
    this.history.reset()
    if (this.keybord) {
      if (prepared.length) this.keybord.hotkeys.showAll()
      else {
        this.fitToWindow = false
        this.camera.zoom = 1
        this.camera.position.set(0, 0)
        this.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('change'))
      }
    }
    this.render()
  }

  moveSelectionToEdge(edge: 'top' | 'bottom') {
    const selected = new Set(this.selector.list)
    const parents = new Set(this.selector.list.map(item => item.parent).filter(Boolean))
    let changed = false
    for (const parent of parents) {
      if (!parent) continue
      const moving = parent.children.filter(item => selected.has(item))
      const remaining = parent.children.filter(item => !selected.has(item))
      if (moving.length === 0 || remaining.length === 0) continue
      const order = edge === 'top' ? [...remaining, ...moving] : [...moving, ...remaining]
      if (order.every((item, index) => item === parent.children[index])) continue
      parent.children = order
      order.forEach((item, index) => { item.index = index })
      changed = true
    }
    if (changed) {
      this.renderTree(false)
      this.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update'))
    }
  }

  findAll(query: string): Object2D[] {
    const value = query.trim().toLocaleLowerCase()
    if (!value) return []
    const found: Object2D[] = []
    this.tree.traverse(item => {
      if (item === this.tree) return
      let ancestor: Object2D | undefined = item
      while (ancestor && ancestor !== this.tree) {
        if (!ancestor.visible || ancestor.locked) return
        ancestor = ancestor.parent
      }
      const content = item instanceof Text ? item.getText() : ''
      if (item.name.toLocaleLowerCase().includes(value) || content.toLocaleLowerCase().includes(value)) found.push(item)
    })
    return found
  }

  highlightObject(target: Object2D, durationMs?: number) {
    this.locateHighlight?.highlight(target, durationMs)
  }

  /**
   * 清理已变为隐藏/锁定/禁选状态的选区、悬停预览、缩放手势与脉冲定位高亮，
   * 确保隐藏图元或其父级组合后 sky 覆盖层零幽灵残留。
   */
  pruneHiddenOverlays() {
    const editingUuid = getEditingTextUuid(this)
    if (this.selector?.hoverTarget && !isVisibleInTree(this.selector.hoverTarget, this.tree, editingUuid)) {
      this.selector.hoverTarget = null
    }
    const activeLocate = this.locateHighlight?.activeTarget
    if (activeLocate && (!activeLocate.parent || !isVisibleInTree(activeLocate, this.tree, editingUuid))) {
      this.locateHighlight.clear()
    }
    if (this.resizing && !isVisibleInTree(this.resizing.gesture.shape, this.tree, editingUuid)) {
      this.cancelResize()
    }
    const currentSelection = this.selector?.list ?? []
    if (currentSelection.length) {
      const visibleSelection = currentSelection.filter(item => {
        if (!isVisibleInTree(item, this.tree, editingUuid)) return false
        for (let cur: Object2D | undefined = item; cur && cur !== this.tree; cur = cur.parent) {
          if (cur.locked || !cur.hittable) return false
        }
        return true
      })
      if (visibleSelection.length !== currentSelection.length) {
        this.selector.select(...visibleSelection)
      }
    }
    this.sky?.render()
  }

  /**
   * 计算扣除 20px 标尺（桌面最小安全净距保底 20+28=48px；未显式传 base 且 <480px 窄屏收窄为 12px 基础留白、标尺侧 28px）
   * 与窄屏悬浮侧栏（<=990px 右栏 284px、<=820px 左栏 213px）遮挡后的四边非对称 FitView 内边距。
   */
  getViewportFitPadding(
    base?: number,
    overrides?: { leftOverlay?: number; rightOverlay?: number }
  ): Exclude<FitPadding, number> {
    const dom = this.domElement
    const stageRect =
      dom && typeof dom.getBoundingClientRect === 'function' ? dom.getBoundingClientRect() : null
    const stageWidth = Number(stageRect?.width) || 0
    const isCompactMobile = base === undefined && stageWidth > 0 && stageWidth < 480

    const safeBase =
      base !== undefined ? (Number.isFinite(base) ? Math.max(0, base) : 48) : isCompactMobile ? 12 : 48
    const rulerThickness = 20
    const rulerMinClearance = isCompactMobile ? 8 : 28
    const rulerVisible = Boolean(this.ruler?.visible)

    let measuredLeft = 0
    let measuredRight = 0
    let measuredBottom = 0
    const workArea = dom && typeof dom.closest === 'function' ? dom.closest('.dx-work-area') : null
    if (workArea && stageRect && typeof getComputedStyle === 'function') {
      const leftSide = workArea.querySelector<HTMLElement>('.dx-library-side')
      if (leftSide && !leftSide.hidden) {
        const style = getComputedStyle(leftSide)
        if (style.display !== 'none' && style.position === 'absolute') {
          const rect = typeof leftSide.getBoundingClientRect === 'function' ? leftSide.getBoundingClientRect() : null
          measuredLeft = rect && rect.width > 0
            ? Math.max(0, rect.right - stageRect.left)
            : Math.max(0, leftSide.offsetWidth || 0)
        }
      }
      const rightSide = workArea.querySelector<HTMLElement>('.dx-property-side')
      if (rightSide && !rightSide.hidden) {
        const style = getComputedStyle(rightSide)
        if (style.display !== 'none' && style.position === 'absolute') {
          const rect = typeof rightSide.getBoundingClientRect === 'function' ? rightSide.getBoundingClientRect() : null
          measuredRight = rect && rect.width > 0
            ? Math.max(0, stageRect.right - rect.left)
            : Math.max(0, rightSide.offsetWidth || 0)
        }
      }
      const dock = workArea.querySelector<HTMLElement>('.dx-floating-dock')
      if (dock && !dock.hidden) {
        const style = getComputedStyle(dock)
        if (style.display !== 'none') {
          const rect = typeof dock.getBoundingClientRect === 'function' ? dock.getBoundingClientRect() : null
          if (rect && rect.height > 0) {
            measuredBottom = Math.max(0, stageRect.bottom - rect.top)
          }
        }
      }
      if (isCompactMobile) {
        const hud = workArea.querySelector<HTMLElement>('.dx-stage-hud')
        if (hud && !hud.hidden) {
          const hudStyle = getComputedStyle(hud)
          if (hudStyle.display !== 'none') {
            const hudRect = typeof hud.getBoundingClientRect === 'function' ? hud.getBoundingClientRect() : null
            if (hudRect && hudRect.height > 0) {
              measuredBottom = Math.max(measuredBottom, stageRect.bottom - hudRect.top)
            }
          }
        }
      }
    }

    const leftOverlay = Math.max(0, overrides?.leftOverlay ?? measuredLeft)
    const rightOverlay = Math.max(0, overrides?.rightOverlay ?? measuredRight)
    const minWithRuler = Math.max(safeBase, rulerThickness + rulerMinClearance)

    const top = rulerVisible ? minWithRuler : safeBase
    const left = leftOverlay > 0
      ? Math.max(rulerVisible ? rulerThickness : 0, leftOverlay) + safeBase
      : rulerVisible
        ? minWithRuler
        : safeBase
    const right = rightOverlay > 0 ? rightOverlay + safeBase : safeBase
    const bottom = measuredBottom > 0 ? Math.max(safeBase, measuredBottom + (isCompactMobile ? 8 : 16)) : safeBase

    return { top, right, bottom, left }
  }

  focusObject(
    target: Object2D,
    options?: {
      select?: boolean
      highlight?: boolean
      paddingOverrides?: { leftOverlay?: number; rightOverlay?: number }
    }
  ) {
    if (options?.select !== false) this.selector.select(target)
    this.fitToWindow = false
    const b = visibleBounds(target, this.tree, getEditingTextUuid(this))
    const fitTargets = b ? [{ bounds: b }] : [target]
    this.orbitControler.zoomGraph(fitTargets, this.getViewportFitPadding(48, options?.paddingOverrides), 1.6)
    this.render()
    if (options?.highlight !== false) this.locateHighlight?.highlight(target)
  }

  find(query: string) {
    const found = this.findAll(query)[0]
    if (!found) return false
    this.focusObject(found)
    return true
  }

  listen() {
    /* 滑动滚轮缩放 */
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false })
    this.domElement.addEventListener('pointerdown', this.onPointerdown)
    window.addEventListener('pointermove', this.onPointermove, { passive: true })
    window.addEventListener('pointerup', this.onPointerup)
    window.addEventListener('pointercancel', this.onPointercancel)
    window.addEventListener('blur', this.cancelPointer)
    this.addEventListener(EditorEvent.VIEW_CHANGE, () => {
      this.drawingPointer = undefined
      this.sky.render()
    })
    this.addEventListener(EditorEvent.OPENINNEREDIT, this.sky.render)
    this.addEventListener(EditorEvent.CLOSEINNEREDIT, this.sky.render)
    this.domElement.addEventListener('contextmenu', this.onContextMenu)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)

    this.addEventListener(MyPointerEvent.MOVE, (event) => {
      if (!this.guideline.visible) return
      const origin = event.origin as IPointerEvent
      this.drawingPointer = origin.target instanceof Node && this.domElement.contains(origin.target) ? origin : undefined
      if (!globalConfig.guidelineVisible) return
      const worldPoint = this.sky.getWorldByClient(origin.clientX, origin.clientY)
      const x = getClosestTimesVal(worldPoint.x, globalConfig.moveSize)
      const y = getClosestTimesVal(worldPoint.y, globalConfig.moveSize)
      const pagePoint = this.sky.getPageByWorld(x, y)
      let pageX = pagePoint.x, pageY = pagePoint.y
      if (pagePoint.x <= 20) pageX = 20
      if (pagePoint.x >= this.sky.viewPort.viewportWidth) pageX = this.sky.viewPort.viewportWidth
      if (pagePoint.y <= 20) pageY = 20
      if (pagePoint.y >= this.sky.viewPort.viewportHeight) pageY = this.sky.viewPort.viewportHeight
      this.guideline.coord.set(pageX, pageY)
      this.sky.render()
    })

    // Scene observers run first. Project into their new size once per resize.
    let previous = this.tree.viewPort
    this.resizeWorkspace = new ResizeObserver(() => {
      const next = this.tree.viewPort
      const dx = previous.viewportWidth - next.viewportWidth
      const dy = previous.viewportHeight - next.viewportHeight
      if (!next.viewportWidth || !next.viewportHeight || (!dx && !dy)) return
      previous = next
      if (this.fitToWindow && this.tree.children.length) {
        this.keybord.hotkeys.showAll()
      } else {
        if (this.tree.children.length) {
          this.camera.position.x += dx / 2
          this.camera.position.y += dy / 2
        }
        this.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('resize'))
      }
    })
    this.resizeWorkspace.observe(this.domElement)
    this.tree.watchFonts(() => {
      if (this.fitToWindow) this.keybord.hotkeys.showAll()
      this.sky.render()
    })

    this.orbitControler.addEventListener(OrbitEvent.CHANGE, (event) => {
      if (event.type === 'move' || event.type === 'wheel') this.fitToWindow = false
      // A wheel pan changes the world point under a stationary pointer.
      // Reuse the active tool's move logic, without starting a drag or a tap.
      if (this.drawingPointer && this.guideline.visible && !this.suspended && !this.downing && !this.resizing) {
        this.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', this.drawingPointer))
      }
      this.renderLayers()
    })

    const refreshThemeLayers = () => this.renderLayers()
    this.unsubscribeTheme = subscribeWorkbenchTheme(refreshThemeLayers)
    this.unsubscribeFollowTheme = subscribeCanvasFollowTheme(refreshThemeLayers)
  }

  destroy() {
    this.endSymbolDrag()
    this.generation++
    this.finishInput()
    this.resizeWorkspace?.disconnect()
    this.documentSession?.destroy()
    this.vertexEditor?.destroy()
    this.tool.activeTool?.inactive()
    this.tool.destroy()
    this.keybord.destroy()
    this.history.destroy()
    /* 滑动滚轮缩放 */
    this.domElement.removeEventListener('wheel', this.onWheel)
    this.domElement.removeEventListener('pointerdown', this.onPointerdown)
    window.removeEventListener('pointermove', this.onPointermove)
    window.removeEventListener('pointerup', this.onPointerup)
    window.removeEventListener('pointercancel', this.onPointercancel)
    window.removeEventListener('blur', this.cancelPointer)
    this.domElement.removeEventListener('contextmenu', this.onContextMenu)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    this.selector.destroy()
    this.pasteData?.destroy()
    this.selectionLayer?.destroy()
    this.locateHighlight?.destroy()
    this.unsubscribeTheme?.()
    this.unsubscribeTheme = undefined
    this.unsubscribeFollowTheme?.()
    this.unsubscribeFollowTheme = undefined
    this.detachTreeTheme?.()
    this.detachTreeTheme = undefined
    this.ground.destroy()
    this.tree.destroy()
    this.sky.destroy()
    this.guideline.destroy()
    this.ruler.destroy()

    this.removeAllListeners()
    this.orbitControler.removeAllListeners()
  }


}
