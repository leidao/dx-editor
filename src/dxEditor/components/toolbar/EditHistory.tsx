import { Button, Popover } from 'antd'
import { HistoryOutlined } from '@ant-design/icons'
import type HistoryManager from '@/dxEditor/history/historyManager'
import { useCommandMenu } from './useShortcuts'
import './editHistory.scss'

export default function EditHistory({ history }: { history: HistoryManager }) {
  const [open, setOpen] = useCommandMenu()
  const { queue, current } = history
  const indices = open ? Object.keys(queue).map(Number).reverse() : []
  const start = (indices.at(-1) ?? 0) - 1
  return <Popover trigger="click" arrow={false} placement="bottom" transitionName="" destroyTooltipOnHide
    open={open} onOpenChange={setOpen} overlayInnerStyle={{padding:0}}
    content={<section className="dx-edit-history" aria-label="编辑历史">
      <header>编辑历史<small>最近 {indices.length} 步</small></header>
      <div onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = Array.from(event.currentTarget.querySelectorAll('button'))
        const index = items.indexOf(event.target as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
          index + (event.key === 'ArrowDown' ? 1 : -1)
        event.preventDefault()
        items[next]?.focus()
      }}>
        {[...indices, start].map(i => {
          const name = queue[i]?.label ?? (start < 0 ? '初始状态' : '最早保留状态')
          return <button key={i} type="button" title={name}
            autoFocus={open && i === current}
            aria-current={i === current ? 'step' : undefined} className={i > current ? 'future' : ''}
            onClick={() => { history.jump(i); setOpen(false) }}>
            <span>{String(i+1).padStart(2,'0')}</span><b>{name}</b>
            <small>{i === current ? '当前' : i > current ? '重做' : ''}</small>
          </button>
        })}
      </div>
      <p>选择一步回到当时的图纸。继续编辑会清除后面的重做记录。</p>
    </section>}>
    <Button aria-label="编辑历史" title="编辑历史" type="text" aria-expanded={open} icon={<HistoryOutlined />} />
  </Popover>
}
