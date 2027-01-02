import { Object2D, Vector2 } from '@dx/canvas'
import { occupiedKey } from '@/shared/focus'
import globalConfig from './config'
import { pendingShape } from './design'
import {
  DESKTOP_DRAG_THRESHOLD_PX,
  TOUCH_DRAG_THRESHOLD_PX,
  type EditorRuntimeHost,
  type EditorView
} from './editorTypes'
import { EditorEvent, KeyEvent, MyDragEvent, MyPointerEvent } from './event'
import { ResizeGesture } from './selector/resize'

function applyEditorResizeSample(
  host: EditorRuntimeHost,
  clientX: number,
  clientY: number,
  shiftKey: boolean,
  altKey: boolean
): void {
  if (!host.resizing) return
  const { gesture } = host.resizing
  host.resizing.lastClient = { clientX, clientY, shiftKey }
  const rawPoint = host.tree.getWorldByClient(clientX, clientY)
  const { point, step } = host.smartSnap
    ? host.smartSnap.adjustResizeInput(rawPoint, gesture, altKey, globalConfig.moveSize)
    : { point: rawPoint, step: globalConfig.moveSize }
  const patch = gesture.computePatch(point, shiftKey, step)
  if (patch) {
    host.transact('调整尺寸', tx => tx.update(gesture.shape.uuid, patch), {
      interactive: true,
      focusUuids: [gesture.shape.uuid]
    })
  } else {
    host.sky?.render?.()
  }
  host.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: gesture.shape }))
}

export function resizeEditorAt(host: EditorRuntimeHost, event: PointerEvent): void {
  if (!host.resizing || host.resizing.pointer !== event.pointerId) return
  applyEditorResizeSample(
    host,
    event.clientX,
    event.clientY,
    event.shiftKey,
    Boolean(event.altKey || host.altKey)
  )
}

export function refreshEditorResizeAlt(host: EditorRuntimeHost, altKey: boolean, shiftKey?: boolean): void {
  if (!host.resizing) return
  const last = host.resizing.lastClient
  if (!last) {
    if (altKey) host.smartSnap?.endSession()
    host.sky?.render?.()
    return
  }
  applyEditorResizeSample(host, last.clientX, last.clientY, shiftKey ?? last.shiftKey, altKey)
  host.sky?.render?.()
}

export function cancelEditorResize(host: EditorRuntimeHost): void {
  if (!host.resizing) return
  const { gesture, stop } = host.resizing
  host.resizing = undefined
  host.smartSnap?.endSession()
  if (stop !== undefined) host.rollbackStop(stop)
  else {
    gesture.restore()
    host.renderContent(false)
  }
  host.cursor.setCursor('auto')
  host.dispatchEvent(EditorEvent.DRAG, new EditorEvent('drag', { target: gesture.shape }))
}

function isTouchOnSelectedTarget(host: EditorRuntimeHost, event: PointerEvent): boolean {
  const selectedLine = host.vertexEditor?.selectedLine
  if (selectedLine) {
    const click = host.tree.getWorldByClient(event.clientX, event.clientY)
    const matrix = selectedLine.worldMatrix
    const world = new Vector2()
    const maxSq = (12 / Math.max(0.01, host.camera.zoom)) ** 2
    let hitVertex = false
    selectedLine.forEachPoint((x, y) => {
      if (!hitVertex && world.set(x, y).applyMatrix3(matrix).distanceToSquared(click) <= maxSq) {
        hitVertex = true
      }
    })
    if (hitVertex) return true
  }
  const hitObj = host.selector?.findUI(new MyPointerEvent('down', event))
  if (!hitObj) return false
  for (let cur: Object2D | undefined = hitObj; cur && cur !== host.tree; cur = cur.parent) {
    if (host.selector.hasItem(cur)) return true
  }
  return false
}

export function abortEditorSinglePointerAction(host: EditorRuntimeHost, resetTool = true): void {
  host.lastTap = undefined
  host.shiftKey = host.ctrlKey = host.altKey = false
  cancelEditorResize(host)
  if (!host.downing) {
    if (
      resetTool &&
      (pendingShape(host as unknown as EditorView) || host.tool.activeTool?.pending) &&
      host.tool.toolMap.has('operationGraph')
    ) {
      host.tool.setActiveTool('operationGraph')
    }
    return
  }
  const wasDragging = host.dragging
  host.pointer = undefined
  host.downing = false
  host.dragging = false
  host.vertexEditor.cancel()
  host.selector.cancelDrag()
  host.orbitControler?.pointerup?.()
  if (wasDragging && host.lastParallelLanes?.degraded) host.render()
  if (
    resetTool &&
    host.tool.toolMap.has('operationGraph') &&
    host.tool.getActiveToolName() !== 'operationGraph'
  ) {
    host.tool.setActiveTool('operationGraph')
  }
}

export function classifyEditorPointerDown(
  host: EditorRuntimeHost,
  event: PointerEvent
): 'pan' | 'passthrough' | 'ignore' {
  if (event.pointerType !== 'touch' && (host.downing || host.resizing)) return 'ignore'
  if (host.selector.editing) host.selector.closeInnerEditor()
  const corner = host.selectionLayer.hit(event)
  if (corner) {
    host.lastTap = undefined
    host.smartSnap?.warmupForGesture()
    const point = host.tree.getWorldByClient(event.clientX, event.clientY)
    host.resizing = {
      pointer: event.pointerId,
      gesture: new ResizeGesture(corner.shape, corner.index, point),
      stop: host.beginStop(),
      lastClient: { clientX: event.clientX, clientY: event.clientY, shiftKey: event.shiftKey }
    }
    host.cursor.setCursor(corner.cursor)
    return 'passthrough'
  }
  if (
    event.pointerType === 'touch' &&
    host.tool.getActiveToolName() === 'operationGraph' &&
    !isTouchOnSelectedTarget(host, event)
  ) {
    return 'pan'
  }
  host.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY }
  host.downing = true
  host.dispatchEvent(MyPointerEvent.DOWN, new MyPointerEvent('down', event))
  return 'passthrough'
}

export function handleEditorHoverMove(host: EditorRuntimeHost, event: PointerEvent): void {
  if (host.resizing) {
    resizeEditorAt(host, event)
    return
  }
  host.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', event))
  if (!host.downing) {
    const corner = host.selectionLayer.hit(event)
    if (corner) host.cursor.setCursor(corner.cursor)
    else if (host.cursor.getCursor()?.endsWith('-resize')) {
      host.cursor.setCursor(host.selector.hoverTarget ? 'move' : 'auto')
    }
  }
}

export function handleEditorPassthroughMove(host: EditorRuntimeHost, event: PointerEvent): void {
  if (host.resizing) {
    resizeEditorAt(host, event)
    return
  }
  if (host.pointer && host.pointer.id !== event.pointerId) return
  if (event.pointerType !== 'touch') {
    host.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', event))
  }
  if (host.downing) {
    if (!host.dragging) {
      const dist = host.pointer
        ? Math.hypot(event.clientX - host.pointer.x, event.clientY - host.pointer.y)
        : 0
      const isTouch = event.pointerType === 'touch'
      if (isTouch ? dist <= TOUCH_DRAG_THRESHOLD_PX : dist < DESKTOP_DRAG_THRESHOLD_PX) return
      host.lastTap = undefined
      host.dragging = true
      host.dispatchEvent(MyDragEvent.START, new MyDragEvent('start', event))
    } else {
      host.dispatchEvent(MyDragEvent.DRAG, new MyDragEvent('drag', event))
    }
  }
}

export function handleEditorPassthroughUp(host: EditorRuntimeHost, event: PointerEvent): void {
  if (host.resizing) {
    if (host.resizing.pointer !== event.pointerId) return
    const { gesture, stop } = host.resizing
    resizeEditorAt(host, event)
    host.resizing = undefined
    host.smartSnap?.endSession()
    if (stop !== undefined) {
      if (!host.squashStop(stop, '调整尺寸', [gesture.shape.uuid])) host.renderContent(false)
    } else {
      host.renderContent(false)
    }
    return
  }
  if (!host.downing || host.pointer?.id !== event.pointerId) return
  host.pointer = undefined
  host.downing = false
  host.dispatchEvent(MyPointerEvent.UP, new MyPointerEvent('up', event))
  if (host.dragging) {
    host.dragging = false
    host.dispatchEvent(MyDragEvent.END, new MyDragEvent('end', event))
  } else {
    host.vertexEditor.cancel()
    const hitInside =
      event.pointerType === 'touch'
        ? !event.target || (host.domElement?.contains?.(event.target as Node) ?? true)
        : Boolean(event.target && host.domElement.contains(event.target as Node))
    if (hitInside) host.onTap(event)
  }
}

export function handleEditorTap(host: EditorRuntimeHost, event: PointerEvent): void {
  const previous = host.lastTap
  const { clientX: x, clientY: y, timeStamp: at } = event
  const selecting =
    host.tool.getActiveToolName() === 'operationGraph' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  const doubleTapRadius = event.pointerType === 'touch' ? 16 : 5
  host.lastTap = undefined
  if (
    selecting &&
    previous &&
    at - previous.at < 350 &&
    Math.hypot(x - previous.x, y - previous.y) <= doubleTapRadius
  ) {
    host.dispatchEvent(MyPointerEvent.DOUBLE_TAP, new MyPointerEvent('double_tap', event))
    return
  }
  if (selecting) host.lastTap = { x, y, at }
  host.dispatchEvent(MyPointerEvent.TAP, new MyPointerEvent('tap', event))
}

function acceptsEditorKey(host: EditorRuntimeHost, event: KeyboardEvent): boolean {
  if (host.suspended || occupiedKey(event)) return false
  return !(event.target instanceof HTMLElement && event.target.closest('[role="dialog"]'))
}

export function handleEditorKeyDown(host: EditorRuntimeHost, event: KeyboardEvent): void {
  if (!acceptsEditorKey(host, event)) return
  if (host.resizing || host.downing) {
    host.altKey = event.altKey
    host.shiftKey = event.shiftKey
    if (event.key === 'Alt') {
      if (host.resizing) refreshEditorResizeAlt(host, true, event.shiftKey)
      else host.selector?.refreshAltSnap?.(true)
    } else if (event.key === 'Escape') {
      host.clearAiPreviewOverlay(true)
      host.cancelPointer()
    }
    event.preventDefault()
    return
  }
  if (event.key === 'Escape' && !host.selector.editing) {
    host.clearAiPreviewOverlay(true)
    const tool = host.tool.activeTool
    const pending = tool && (('wire' in tool && tool.wire) || ('busbar' in tool && tool.busbar))
    if (!pending) {
      if (tool?.type === 'operationGraph') host.selector.cancel()
      else host.finishTool()
      host.onDomPointerLeave()
      host.sky?.render?.()
      event.preventDefault()
      return
    }
  }
  const { shiftKey, altKey, ctrlKey, metaKey } = event
  host.ctrlKey = ctrlKey || metaKey
  host.shiftKey = shiftKey
  host.altKey = altKey
  host.dispatchEvent(KeyEvent.DOWN, new KeyEvent('down', event))
  if (!event.repeat) host.dispatchEvent(KeyEvent.HOLD, new KeyEvent('hold', event))
}

export function handleEditorKeyUp(host: EditorRuntimeHost, event: KeyboardEvent): void {
  if (!acceptsEditorKey(host, event)) return
  const { shiftKey, altKey, ctrlKey, metaKey } = event
  host.ctrlKey = ctrlKey || metaKey
  host.shiftKey = shiftKey
  host.altKey = altKey
  if (event.key === 'Alt') {
    if (host.resizing) refreshEditorResizeAlt(host, false, shiftKey)
    else if (host.downing) host.selector?.refreshAltSnap?.(false)
  }
  host.dispatchEvent(KeyEvent.UP, new KeyEvent('up', event))
}
