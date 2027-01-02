import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppstoreAddOutlined, DisconnectOutlined, GroupOutlined, UngroupOutlined } from '@ant-design/icons'
import { getLabelAnchor, withLabelAnchor } from '#core/doc/anchor'
import type { EditorView } from '@/dxEditor'
import { inspectSelectionForSymbol } from '@/dxEditor/customSymbol/selectionInspect'
import { EditorEvent, PointerEvent as MyPointerEvent } from '@/dxEditor/event'
import { groupSelection, ungroupSelection } from '@/dxEditor/grouping'
import { useShortcutHint } from './toolbar/useShortcuts'

type ContextMenuCoords = {
  x: number
  y: number
}

export default function CanvasContextMenu({ editor }: { editor?: EditorView }) {
  const [coords, setCoords] = useState<ContextMenuCoords | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const hint = useShortcutHint(editor ?? null)

  useEffect(() => {
    if (!editor) return
    const handleMenu = (event: MyPointerEvent) => {
      const origin = event.origin as MouseEvent | undefined
      if (!origin) return
      setCoords({ x: origin.clientX, y: origin.clientY })
    }
    const close = () => setCoords(null)

    editor.addEventListener(MyPointerEvent.MENU, handleMenu)
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, close)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, close)
    editor.addEventListener(EditorEvent.VIEW_CHANGE, close)
    return () => {
      editor.removeEventListener(MyPointerEvent.MENU, handleMenu)
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, close)
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, close)
      editor.removeEventListener(EditorEvent.VIEW_CHANGE, close)
    }
  }, [editor])

  useEffect(() => {
    if (!coords) return
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return
      setCoords(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setCoords(null)
      }
    }
    const onBlur = () => setCoords(null)

    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [coords])

  useLayoutEffect(() => {
    if (!coords || !menuRef.current) return
    const el = menuRef.current
    const rect = el.getBoundingClientRect()
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8)
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8)
    if (coords.x > maxLeft || coords.y > maxTop) {
      setCoords({
        x: Math.min(coords.x, maxLeft),
        y: Math.min(coords.y, maxTop)
      })
    }
  }, [coords])

  if (!editor || !coords) return null

  const selected = editor.selector.list
  const hasSelection = selected.length > 0
  const anchoredTargets = selected.filter(node => Boolean(getLabelAnchor(node)))
  const canDetachAnchor = anchoredTargets.length > 0
  const canBakeSymbol = hasSelection && inspectSelectionForSymbol(selected).ok
  const canGroup = editor.selector.multiple
  const canUngroup = Boolean(editor.selector.single && editor.selector.element.tag === 'Group')
  const hasPaste = editor.pasteData.children.length > 0
  const makeSymbolHint = hint('制作自定义图元') || '⌘⌥K'

  const runAndClose = (fn: () => void) => {
    setCoords(null)
    fn()
  }

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="画布上下文菜单"
      data-testid="canvas-context-menu"
      className="dx-canvas-context-menu"
      style={{ left: coords.x, top: coords.y }}
    >
      {canBakeSymbol && (
        <>
          <div className="dx-ctx-group" role="group" aria-label="图元制作">
            <button
              type="button"
              role="menuitem"
              className="dx-ctx-item is-accent"
              aria-label="制作自定义图元"
              onClick={() =>
                runAndClose(() =>
                  editor.dispatchEvent(
                    EditorEvent.MAKE_SYMBOL,
                    new EditorEvent('makeSymbol', { makerSource: 'selection' })
                  )
                )
              }
            >
              <AppstoreAddOutlined className="dx-ctx-icon" />
              <span>制作自定义图元</span>
              <kbd aria-hidden="true">{makeSymbolHint}</kbd>
            </button>
          </div>
          <div className="dx-ctx-sep" role="separator" />
        </>
      )}

      {hasSelection ? (
        <div className="dx-ctx-group" role="group" aria-label="选区操作">
          <button
            type="button"
            role="menuitem"
            className="dx-ctx-item"
            onClick={() => runAndClose(() => editor.keyboard.hotkeys.copy())}
          >
            <span>复制</span>
            <kbd aria-hidden="true">{hint('复制')}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="dx-ctx-item"
            onClick={() => runAndClose(() => editor.keyboard.hotkeys.cut())}
          >
            <span>剪切</span>
            <kbd aria-hidden="true">{hint('剪切')}</kbd>
          </button>
          {canGroup && (
            <button
              type="button"
              role="menuitem"
              className="dx-ctx-item"
              onClick={() => runAndClose(() => groupSelection(editor))}
            >
              <GroupOutlined className="dx-ctx-icon" />
              <span>组合</span>
              <kbd aria-hidden="true">{hint('组合')}</kbd>
            </button>
          )}
          {canUngroup && (
            <button
              type="button"
              role="menuitem"
              className="dx-ctx-item"
              onClick={() => runAndClose(() => ungroupSelection(editor))}
            >
              <UngroupOutlined className="dx-ctx-icon" />
              <span>取消组合</span>
              <kbd aria-hidden="true">{hint('取消组合')}</kbd>
            </button>
          )}
          {canDetachAnchor && (
            <button
              type="button"
              role="menuitem"
              className="dx-ctx-item"
              aria-label="拆分为独立文字"
              data-testid="ctx-detach-anchor"
              onClick={() =>
                runAndClose(() => {
                  const ids = anchoredTargets.map(n => n.uuid)
                  editor.transact(
                    '拆分为独立文字',
                    tx => {
                      for (const id of ids) {
                        const rec = tx.get(id)
                        if (rec && getLabelAnchor(rec)) {
                          tx.update(id, { userData: withLabelAnchor(rec.userData, null) })
                        }
                      }
                    },
                    { focusUuids: ids }
                  )
                  editor.render()
                })
              }
            >
              <DisconnectOutlined className="dx-ctx-icon" />
              <span>拆分为独立文字</span>
            </button>
          )}
          <div className="dx-ctx-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="dx-ctx-item is-danger"
            onClick={() => runAndClose(() => editor.keyboard.hotkeys.deleteSelected())}
          >
            <span>删除</span>
            <kbd aria-hidden="true">{hint('删除')}</kbd>
          </button>
        </div>
      ) : (
        <div className="dx-ctx-group" role="group" aria-label="画布操作">
          <button
            type="button"
            role="menuitem"
            className="dx-ctx-item"
            disabled={!hasPaste}
            onClick={() =>
              runAndClose(() => {
                if (editor.pasteData.children.length > 0) {
                  editor.tool.setActiveTool('pasteGraph')
                }
              })
            }
          >
            <span>粘贴</span>
            <kbd aria-hidden="true">{hint('粘贴')}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="dx-ctx-item"
            onClick={() => runAndClose(() => editor.keyboard.hotkeys.selectAll())}
          >
            <span>全选</span>
            <kbd aria-hidden="true">{hint('全选')}</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="dx-ctx-item"
            onClick={() => runAndClose(() => editor.keyboard.hotkeys.showAll())}
          >
            <span>适合窗口</span>
            <kbd aria-hidden="true">{hint('适合窗口')}</kbd>
          </button>
        </div>
      )}
    </div>
  )
}
