import { useContext } from 'react'
import EditorContext from '@/dxEditor/context'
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
  const sections = [
    { name: '电气接线', items: electrical },
    { name: '手动绘图', items: [...drawingTools, { name: '按钮', icon: 按钮, type: 'drawBtn' }] }
  ]
  return (
    <div className="dx-insert-menu">
      {sections.map(section => (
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
        </section>
      ))}
    </div>
  )
}

export default InsertMenuPanel
