import { OrbitEvent } from '@/dxCanvas'
import type { IPointerEvent } from '@/dxCanvas/event'
import { subscribeCanvasFollowTheme, subscribeWorkbenchTheme } from '@/shared/themeStore'
import globalConfig from './config'
import type { EditorRuntimeHost } from './editorTypes'
import { EditorEvent, MyPointerEvent } from './event'
import { getClosestTimesVal } from './utils'

export function setEditorSuspended(host: EditorRuntimeHost, value: boolean): void {
  if (host.suspended === value) return
  host.suspended = value
  if (!value) {
    host.sky?.render?.()
    return
  }
  if (host.selector?.hoverTarget) {
    const prev = host.selector.hoverTarget
    host.selector.hoverTarget = null
    host.dispatchEvent(EditorEvent.HOVER, new EditorEvent('hoverLeave', { target: prev }))
  }
  host.locateHighlight?.clear()
  host.overlayLayer?.clearAll()
  host.sky?.render?.()
  host.finishTool()
  host.endSymbolDrag()
  host.generation++
  host.downing = host.dragging = false
  host.shiftKey = host.ctrlKey = host.altKey = false
  host.orbitControler.pointerup()
}

export function attachEditorListeners(host: EditorRuntimeHost): void {
  host.orbitControler.attach(host.domElement)
  host.addEventListener(EditorEvent.VIEW_CHANGE, () => {
    host.drawingPointer = undefined
    host.sky.render()
  })
  host.addEventListener(EditorEvent.OPENINNEREDIT, host.sky.render)
  host.addEventListener(EditorEvent.CLOSEINNEREDIT, host.sky.render)
  host.addEventListener(EditorEvent.SELECTION_CHANGE, () => host.sky?.render?.())
  host.addEventListener(EditorEvent.HOVER, () => host.sky?.render?.())
  host.addEventListener(EditorEvent.PAGE_CHANGE, () => host.sky?.render?.())
  host.domElement.addEventListener('contextmenu', host.onContextMenu)
  host.domElement.addEventListener('pointerleave', host.onDomPointerLeave)
  window.addEventListener('keydown', host.onKeyDown)
  window.addEventListener('keyup', host.onKeyUp)
  window.addEventListener('blur', host.onWindowBlur)

  host.addEventListener(MyPointerEvent.MOVE, event => {
    if (!host.guideline.visible) return
    const origin = event.origin as IPointerEvent
    host.drawingPointer =
      origin.target instanceof Node && host.domElement.contains(origin.target) ? origin : undefined
    if (!globalConfig.guidelineVisible) return
    const worldPoint = host.sky.getWorldByClient(origin.clientX, origin.clientY)
    const x = getClosestTimesVal(worldPoint.x, globalConfig.moveSize)
    const y = getClosestTimesVal(worldPoint.y, globalConfig.moveSize)
    const pagePoint = host.sky.getPageByWorld(x, y)
    const pageX = Math.min(host.sky.viewPort.viewportWidth, Math.max(20, pagePoint.x))
    const pageY = Math.min(host.sky.viewPort.viewportHeight, Math.max(20, pagePoint.y))
    host.guideline.coord.set(pageX, pageY)
    host.sky.render()
  })

  let previous = host.tree.viewPort
  host.resizeWorkspace = new ResizeObserver(() => {
    const next = host.tree.viewPort
    const dx = previous.viewportWidth - next.viewportWidth
    const dy = previous.viewportHeight - next.viewportHeight
    if (!next.viewportWidth || !next.viewportHeight || (!dx && !dy)) return
    previous = next
    if (host.fitToWindow && host.tree.children.length) {
      host.keybord.hotkeys.showAll()
    } else {
      if (host.tree.children.length) {
        host.camera.position.x += dx / 2
        host.camera.position.y += dy / 2
      }
      host.orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('resize'))
    }
  })
  host.resizeWorkspace.observe(host.domElement)
  host.tree.watchFonts(() => {
    if (host.fitToWindow) host.keybord.hotkeys.showAll()
    host.sky.render()
  })

  host.orbitControler.addEventListener(OrbitEvent.CHANGE, event => {
    const isPanOrZoom = event.type === 'move' || event.type === 'wheel'
    if (isPanOrZoom) host.fitToWindow = false
    if (
      host.drawingPointer &&
      host.guideline.visible &&
      !host.suspended &&
      !host.downing &&
      !host.resizing
    ) {
      host.dispatchEvent(MyPointerEvent.MOVE, new MyPointerEvent('move', host.drawingPointer))
    }
    host.renderLayers(isPanOrZoom)
  })

  const refreshThemeLayers = () => host.renderLayers()
  host.unsubscribeTheme = subscribeWorkbenchTheme(refreshThemeLayers)
  host.unsubscribeFollowTheme = subscribeCanvasFollowTheme(refreshThemeLayers)
}
