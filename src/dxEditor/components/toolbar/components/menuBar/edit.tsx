import { Divider } from 'antd'
import { useContext, useEffect, useReducer } from 'react'
import { AppstoreAddOutlined, GroupOutlined, UngroupOutlined } from '@ant-design/icons'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { groupSelection, ungroupSelection } from '@/dxEditor/grouping'
import { useShortcutHint } from '../../useShortcuts'

import 撤销 from '../../icons/撤销.svg?react'
import 重做 from '../../icons/重做.svg?react'
import 复制 from '../../icons/复制.svg?react'
import 剪切 from '../../icons/剪切.svg?react'
import 粘贴 from '../../icons/粘贴.svg?react'
import 删除 from '../../icons/删除.svg?react'
import 选择 from '../../icons/选择.svg?react'
import 拖拽 from '../../icons/拖拽.svg?react'
import 查找 from '../../icons/查找.svg?react'

type EditItem =
  | { type: 'divider' }
  | { name: string; icon: React.ComponentType; disabled?: boolean; title?: string; action: () => void }

export function EditMenuPanel({ onDone }: { onDone: () => void }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [, forceUpdate] = useReducer(v => v + 1, 0)

  useEffect(() => {
    if (!editor) return
    const sync = (event?: EditorEvent) => {
      if (event && (event.type === 'copy' || event.type === 'shear' || event.type === 'reset')) {
        editor.pastetype = event.type
      }
      forceUpdate()
    }
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, sync)
    editor.addEventListener(EditorEvent.VIEW_CHANGE, sync)
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, sync)
    editor.addEventListener(EditorEvent.PASTE_CHANGE, sync)
    return () => {
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, sync)
      editor.removeEventListener(EditorEvent.VIEW_CHANGE, sync)
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, sync)
      editor.removeEventListener(EditorEvent.PASTE_CHANGE, sync)
    }
  }, [editor])

  if (!editor) return null
  const hasSelection = editor.selector.list.length > 0
  const hasPaste = editor.pasteData.children.length > 0
  const canGroup = editor.selector.multiple
  const canUngroup = Boolean(editor.selector.single && editor.selector.element.tag === 'Group')

  const menus: EditItem[] = [
    { name: '撤销', icon: 撤销, disabled: !editor.history.undoName, action: editor.history.undo },
    { name: '重做', icon: 重做, disabled: !editor.history.redoName, action: editor.history.redo },
    { type: 'divider' },
    { name: '复制', icon: 复制, disabled: !hasSelection, action: () => { editor.keyboard.hotkeys.copy() } },
    { name: '剪切', icon: 剪切, disabled: !hasSelection, action: editor.keyboard.hotkeys.cut },
    {
      name: '粘贴',
      icon: 粘贴,
      disabled: !hasPaste,
      action: () => {
        if (editor.pasteData.children.length === 0) return
        editor.tool.setActiveTool('pasteGraph')
      }
    },
    { type: 'divider' },
    { name: '组合', icon: GroupOutlined, disabled: !canGroup, action: () => groupSelection(editor) },
    { name: '取消组合', icon: UngroupOutlined, disabled: !canUngroup, action: () => ungroupSelection(editor) },
    {
      name: '制作自定义图元',
      icon: AppstoreAddOutlined,
      disabled: !hasSelection,
      title: hasSelection ? '将当前选区烘焙为带端口的自定义图元' : '请先在画布中选择要制作自定义图元的图形',
      action: () => editor.dispatchEvent(EditorEvent.MAKE_SYMBOL, new EditorEvent('makeSymbol'))
    },
    { type: 'divider' },
    { name: '删除', icon: 删除, disabled: !hasSelection, action: editor.keyboard.hotkeys.deleteSelected },
    { name: '选择', icon: 选择, action: () => editor.tool.setActiveTool('operationGraph') },
    { name: '拖拽', icon: 拖拽, action: () => editor.tool.setActiveTool('dragCanvas') },
    { type: 'divider' },
    { name: '查找', icon: 查找, action: () => editor.dispatchEvent(EditorEvent.FIND, new EditorEvent('find')) }
  ]

  return (
    <div className="dx-menu-list">
      {menus.map((menu, index) =>
        'type' in menu ? (
          <Divider className="dx-menu-divider" key={index} />
        ) : (
          <button
            type="button"
            key={menu.name}
            disabled={menu.disabled}
            aria-label={menu.name}
            title={menu.title}
            className="dx-menu-item"
            onClick={() => {
              menu.action()
              onDone()
            }}
          >
            <span className="dx-menu-icon" aria-hidden="true"><menu.icon /></span>
            <span className="dx-menu-label">{menu.name}</span>
            <span aria-hidden="true" className="dx-key-hint">{hint(menu.name)}</span>
          </button>
        )
      )}
    </div>
  )
}

export default EditMenuPanel
