import { useContext, useEffect, useReducer } from 'react'
import { AppstoreAddOutlined, CodeOutlined } from '@ant-design/icons'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { useShortcutHint } from '../../useShortcuts'
import { drawingTools, startPlacement } from '../../drawingTools'
import 导线 from '../../icons/导线.svg?react'
import 母线 from '../../icons/母线.svg?react'
import 连接点 from '../../icons/连接点.svg?react'
import 按钮 from '../../icons/按钮.svg?react'

const electrical = [
  { name: '导线', icon: 导线, type: 'drawWire' },
  { name: '母线', icon: 母线, type: 'drawBusbar' },
  { name: '连接点', icon: 连接点, type: 'placeJunction' }
]

export function InsertMenuPanel({ onDone }: { onDone: () => void }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [, forceUpdate] = useReducer(v => v + 1, 0)

  useEffect(() => {
    if (!editor) return
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, forceUpdate)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, forceUpdate)
    return () => {
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, forceUpdate)
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, forceUpdate)
    }
  }, [editor])

  const hasSelection = Boolean(editor && editor.selector.list.length > 0)
  const sections = [
    { name: '电气接线', items: electrical },
    { name: '手动绘图', items: [...drawingTools, { name: '按钮', icon: 按钮, type: 'drawBtn' }] }
  ]
  return (
    <div className="dx-insert-menu">
      {sections.map((section, idx) => (
        <section key={section.name}>
          <h4>{section.name}</h4>
          {section.items.map(item => (
            <button
              type="button"
              key={item.name}
              onClick={() => {
                if (!editor) return
                onDone()
                startPlacement(editor, item.type)
              }}
            >
              <item.icon />
              <span>{item.name}</span>
              <small aria-hidden="true">{hint(item.name)}</small>
            </button>
          ))}
          {idx === 0 && (
            <>
              <button
                type="button"
                disabled={!hasSelection}
                aria-label="制作自定义图元"
                title={hasSelection ? '将当前选中图形制作为自定义图元与端口' : '请先在画布中选择要制作自定义图元的图形'}
                onClick={() => {
                  if (!editor) return
                  onDone()
                  editor.dispatchEvent(EditorEvent.MAKE_SYMBOL, new EditorEvent('makeSymbol'))
                }}
              >
                <AppstoreAddOutlined />
                <span>自定义图元</span>
              </button>
              <button
                type="button"
                aria-label="智能出图"
                title="打开智能出图抽屉（AI 局部改图 / 整页生成 / 文本代码）"
                onClick={() => {
                  if (!editor) return
                  onDone()
                  editor.dispatchEvent(EditorEvent.OPEN_DSL, new EditorEvent('openDsl'))
                }}
              >
                <CodeOutlined />
                <span>智能出图</span>
                <small aria-hidden="true">{hint('智能出图')}</small>
              </button>
            </>
          )}
        </section>
      ))}
    </div>
  )
}

export default InsertMenuPanel
