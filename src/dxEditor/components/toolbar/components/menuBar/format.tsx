import { Divider } from 'antd'
import { useContext, useEffect, useReducer } from 'react'
import { degToRad } from '@dx/canvas'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { useShortcutHint } from '../../useShortcuts'

import 逆时针旋转90度 from '@/dxEditor/components/toolbar/icons/逆时针旋转90度.svg?react'
import 顺时针旋转90度 from '@/dxEditor/components/toolbar/icons/顺时针旋转90度.svg?react'
import 水平翻转 from '@/dxEditor/components/toolbar/icons/水平翻转.svg?react'
import 垂直翻转 from '@/dxEditor/components/toolbar/icons/垂直翻转.svg?react'
import 左对齐 from '@/dxEditor/components/toolbar/icons/左对齐.svg?react'
import 右对齐 from '@/dxEditor/components/toolbar/icons/右对齐.svg?react'
import 顶对齐 from '@/dxEditor/components/toolbar/icons/顶对齐.svg?react'
import 底对齐 from '@/dxEditor/components/toolbar/icons/底对齐.svg?react'
import 水平居中对齐 from '@/dxEditor/components/toolbar/icons/水平居中对齐.svg?react'
import 垂直居中对齐 from '@/dxEditor/components/toolbar/icons/垂直居中对齐.svg?react'
import 水平等距分布 from '@/dxEditor/components/toolbar/icons/水平等距分布.svg?react'
import 垂直等距分布 from '@/dxEditor/components/toolbar/icons/垂直等距分布.svg?react'
import 移到顶层 from '@/dxEditor/components/toolbar/icons/移到顶层.svg?react'
import 移到底层 from '@/dxEditor/components/toolbar/icons/移到底层.svg?react'

type FormatItem =
  | { type: 'divider' }
  | { name: string; icon: React.ComponentType; disabled: boolean; action: () => void }

export function FormatMenuPanel({ onDone }: { onDone: () => void }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [, forceUpdate] = useReducer(v => v + 1, 0)

  useEffect(() => {
    if (!editor) return
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, forceUpdate)
    return () => {
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, forceUpdate)
    }
  }, [editor])

  if (!editor) return null
  const count = editor.selector.list.length
  const singleOrMore = count > 0
  const multi = count > 1

  const menus: FormatItem[] = [
    { name: '逆时针旋转90度', icon: 逆时针旋转90度, disabled: !singleOrMore, action: () => editor.keyboard.hotkeys.rotate(degToRad(-90)) },
    { name: '顺时针旋转90度', icon: 顺时针旋转90度, disabled: !singleOrMore, action: () => editor.keyboard.hotkeys.rotate(degToRad(90)) },
    { name: '水平翻转', icon: 水平翻转, disabled: !singleOrMore, action: () => editor.keyboard.hotkeys.flip('x') },
    { name: '垂直翻转', icon: 垂直翻转, disabled: !singleOrMore, action: () => editor.keyboard.hotkeys.flip('y') },
    { name: '左对齐', icon: 左对齐, disabled: !multi, action: editor.keyboard.hotkeys.alignLeft },
    { name: '右对齐', icon: 右对齐, disabled: !multi, action: editor.keyboard.hotkeys.alignRight },
    { name: '顶对齐', icon: 顶对齐, disabled: !multi, action: editor.keyboard.hotkeys.alignTop },
    { name: '底对齐', icon: 底对齐, disabled: !multi, action: editor.keyboard.hotkeys.alignBottom },
    { name: '水平居中对齐', icon: 水平居中对齐, disabled: !multi, action: editor.keyboard.hotkeys.horizontalCenter },
    { name: '垂直居中对齐', icon: 垂直居中对齐, disabled: !multi, action: editor.keyboard.hotkeys.verticalCenter },
    { name: '水平等距分布', icon: 水平等距分布, disabled: !multi, action: editor.keyboard.hotkeys.horizontalEquidistance },
    { name: '垂直等距分布', icon: 垂直等距分布, disabled: !multi, action: editor.keyboard.hotkeys.verticalEquidistance },
    { type: 'divider' },
    { name: '移到顶层', icon: 移到顶层, disabled: !singleOrMore, action: () => editor.moveSelectionToEdge('top') },
    { name: '移到底层', icon: 移到底层, disabled: !singleOrMore, action: () => editor.moveSelectionToEdge('bottom') }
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

export default FormatMenuPanel
