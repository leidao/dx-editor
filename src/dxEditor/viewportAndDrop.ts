import { Text, type FitPadding, type Object2D } from '@dx/canvas'
import {
  canonicalizeDraftObject,
  insertRecordsCommand
} from './commands/editorCommands'
import globalConfig from './config'
import { instantiateCustomSymbol, type CustomSymbolDef } from './customSymbol/schema'
import { hasRoom } from './design'
import type {
  EditorRuntimeHost,
  EditorView,
  ViewportPaddingOverrides
} from './editorTypes'
import { cancelEditorResize } from './interactionController'
import { createSymbol } from './symbol'
import { getClosestTimesVal } from './utils'
import { getEditingTextUuid, isVisibleInTree, visibleBounds } from './visibility'

export function beginEditorSymbolDrag(
  host: EditorRuntimeHost,
  item: { url: string; name: string }
): void {
  host.finishTool()
  host.draggedSymbol = item
  host.domElement.addEventListener('dragenter', host.dragenter)
  host.domElement.addEventListener('dragover', host.dragover)
  host.domElement.addEventListener('drop', host.drop)
}

export function beginEditorCustomSymbolDrag(
  host: EditorRuntimeHost,
  def: CustomSymbolDef
): void {
  host.finishTool()
  host.draggedSymbol = { customSymbol: def }
  host.domElement.addEventListener('dragenter', host.dragenter)
  host.domElement.addEventListener('dragover', host.dragover)
  host.domElement.addEventListener('drop', host.drop)
}

export function placeEditorCustomSymbol(
  host: EditorRuntimeHost,
  def: CustomSymbolDef,
  worldCenter?: [number, number]
): Object2D | null {
  if (host.suspended || !hasRoom(host as unknown as EditorView)) return null
  try {
    const draft = instantiateCustomSymbol(def)
    const cx = worldCenter ? worldCenter[0] : host.camera.position.x
    const cy = worldCenter ? worldCenter[1] : host.camera.position.y
    draft.position.set(
      getClosestTimesVal(cx - draft.size.x / 2, globalConfig.moveSize),
      getClosestTimesVal(cy - draft.size.y / 2, globalConfig.moveSize)
    )
    const rec = canonicalizeDraftObject(draft)
    draft.destroy()
    const committed = insertRecordsCommand(host, [rec], { label: '添加' })
    if (!committed) return null
    const live = host.getLiveNode(rec.uuid) ?? null
    if (live) host.selector.select(live)
    return live
  } catch {
    host.reportError('无法放置自定义图元，请重试')
    return null
  }
}

export function endEditorSymbolDrag(host: EditorRuntimeHost): void {
  if (!host.draggedSymbol) return
  host.draggedSymbol = undefined
  host.domElement.removeEventListener('dragenter', host.dragenter)
  host.domElement.removeEventListener('dragover', host.dragover)
  host.domElement.removeEventListener('drop', host.drop)
}

export async function handleEditorDrop(host: EditorRuntimeHost, event: DragEvent): Promise<void> {
  event.preventDefault()
  const item = host.draggedSymbol
  endEditorSymbolDrag(host)
  if (host.suspended || !item) return
  if ('customSymbol' in item) {
    if (event.dataTransfer?.getData('customSymbolId') !== item.customSymbol.id) return
    const coord = host.tree.getWorldByClient(event.clientX, event.clientY)
    placeEditorCustomSymbol(host, item.customSymbol, [coord.x, coord.y])
    return
  }
  if (
    event.dataTransfer?.getData('img') !== item.url ||
    event.dataTransfer?.getData('name') !== item.name
  ) {
    return
  }
  const generation = host.generation
  const coord = host.tree.getWorldByClient(event.clientX, event.clientY)
  try {
    const draft = await createSymbol(item.url, item.name)
    if (generation !== host.generation || host.suspended || !hasRoom(host as unknown as EditorView)) {
      draft.destroy()
      return
    }
    draft.position.set(
      getClosestTimesVal(coord.x - draft.size.x / 2, globalConfig.moveSize),
      getClosestTimesVal(coord.y - draft.size.y / 2, globalConfig.moveSize)
    )
    const rec = canonicalizeDraftObject(draft)
    host.stagePreparedNode(draft)
    const committed = insertRecordsCommand(host, [rec], { label: '添加' })
    if (!committed) draft.destroy()
    const live = committed ? host.getLiveNode(rec.uuid) : undefined
    if (live) host.selector.select(live)
  } catch {
    if (generation === host.generation) host.reportError('无法加载图元，请重新拖入')
  }
}

export function findAllEditorObjects(host: EditorRuntimeHost, query: string): Object2D[] {
  const value = query.trim().toLocaleLowerCase()
  if (!value) return []
  const found: Object2D[] = []
  host.tree.traverse(item => {
    if (item === host.tree) return
    let ancestor: Object2D | undefined = item
    while (ancestor && ancestor !== host.tree) {
      if (!ancestor.visible || ancestor.locked) return
      ancestor = ancestor.parent
    }
    const content = item instanceof Text ? item.getText() : ''
    if (
      item.name.toLocaleLowerCase().includes(value) ||
      content.toLocaleLowerCase().includes(value)
    ) {
      found.push(item)
    }
  })
  return found
}

export function pruneEditorHiddenOverlays(host: EditorRuntimeHost): void {
  const editingUuid = getEditingTextUuid(host as unknown as EditorView)
  if (host.selector?.hoverTarget && !isVisibleInTree(host.selector.hoverTarget, host.tree, editingUuid)) {
    host.selector.hoverTarget = null
  }
  const activeLocate = host.locateHighlight?.activeTarget
  if (activeLocate && (!activeLocate.parent || !isVisibleInTree(activeLocate, host.tree, editingUuid))) {
    host.locateHighlight.clear()
  }
  if (host.resizing && !isVisibleInTree(host.resizing.gesture.shape, host.tree, editingUuid)) {
    cancelEditorResize(host)
  }
  const currentSelection = host.selector?.list ?? []
  if (currentSelection.length) {
    const visibleSelection = currentSelection.filter(item => {
      if (!isVisibleInTree(item, host.tree, editingUuid)) return false
      for (let cur: Object2D | undefined = item; cur && cur !== host.tree; cur = cur.parent) {
        if (cur.locked || !cur.hittable) return false
      }
      return true
    })
    if (visibleSelection.length !== currentSelection.length) {
      host.selector.select(...visibleSelection)
    }
  }
  host.sky?.render()
}

export function computeEditorViewportFitPadding(
  host: EditorRuntimeHost,
  base?: number,
  overrides?: ViewportPaddingOverrides
): Exclude<FitPadding, number> {
  const dom = host.domElement
  const stageRect =
    dom && typeof dom.getBoundingClientRect === 'function' ? dom.getBoundingClientRect() : null
  const stageWidth = Number(stageRect?.width) || 0
  const isDesktopMouseWindow =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    (navigator.maxTouchPoints ?? 0) === 0 &&
    typeof window.matchMedia === 'function' &&
    !window.matchMedia('(pointer: coarse)').matches
  const isCompactMobile =
    base === undefined && stageWidth > 0 && stageWidth < 480 && !isDesktopMouseWindow

  const safeBase =
    base !== undefined ? (Number.isFinite(base) ? Math.max(0, base) : 48) : isCompactMobile ? 12 : 48
  const rulerThickness = 20
  const rulerMinClearance = isCompactMobile ? 8 : 28
  const rulerVisible = Boolean(host.ruler?.visible)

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
        measuredLeft = rect && rect.width > 0 ? Math.max(0, rect.right - stageRect.left) : Math.max(0, leftSide.offsetWidth || 0)
      }
    }
    const rightSide = workArea.querySelector<HTMLElement>('.dx-property-side')
    if (rightSide && !rightSide.hidden) {
      const style = getComputedStyle(rightSide)
      if (style.display !== 'none' && style.position === 'absolute') {
        const rect = typeof rightSide.getBoundingClientRect === 'function' ? rightSide.getBoundingClientRect() : null
        measuredRight = rect && rect.width > 0 ? Math.max(0, stageRect.right - rect.left) : Math.max(0, rightSide.offsetWidth || 0)
      }
    }
    const dock = workArea.querySelector<HTMLElement>('.dx-floating-dock')
    if (dock && !dock.hidden && getComputedStyle(dock).display !== 'none') {
      const rect = typeof dock.getBoundingClientRect === 'function' ? dock.getBoundingClientRect() : null
      if (rect && rect.height > 0) measuredBottom = Math.max(0, stageRect.bottom - rect.top)
    }
    if (isCompactMobile) {
      const hud = workArea.querySelector<HTMLElement>('.dx-stage-hud')
      if (hud && !hud.hidden && getComputedStyle(hud).display !== 'none') {
        const hudRect = typeof hud.getBoundingClientRect === 'function' ? hud.getBoundingClientRect() : null
        if (hudRect && hudRect.height > 0) measuredBottom = Math.max(measuredBottom, stageRect.bottom - hudRect.top)
      }
    }
  }

  const leftOverlay = Math.max(0, overrides?.leftOverlay ?? measuredLeft)
  const rightOverlay = Math.max(0, overrides?.rightOverlay ?? measuredRight)
  const minWithRuler = Math.max(safeBase, rulerThickness + rulerMinClearance)
  const top = rulerVisible ? minWithRuler : safeBase
  const left =
    leftOverlay > 0
      ? Math.max(rulerVisible ? rulerThickness : 0, leftOverlay) + safeBase
      : rulerVisible
        ? minWithRuler
        : safeBase
  const right = rightOverlay > 0 ? rightOverlay + safeBase : safeBase
  const bottom = measuredBottom > 0 ? Math.max(safeBase, measuredBottom + (isCompactMobile ? 8 : 16)) : safeBase
  return { top, right, bottom, left }
}

export function focusEditorObject(
  host: EditorRuntimeHost,
  target: Object2D,
  options?: {
    select?: boolean
    highlight?: boolean
    paddingOverrides?: ViewportPaddingOverrides
  }
): void {
  if (options?.select !== false) host.selector.select(target)
  host.fitToWindow = false
  const b = visibleBounds(target, host.tree, getEditingTextUuid(host as unknown as EditorView))
  const fitTargets = b ? [{ bounds: b }] : [target]
  host.orbitControler.zoomGraph(
    fitTargets,
    computeEditorViewportFitPadding(host, 48, options?.paddingOverrides),
    1.6
  )
  host.render()
  if (options?.highlight !== false) host.locateHighlight?.highlight(target)
}
