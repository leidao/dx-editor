import { useMemo, useRef, useState } from 'react'
import { Input, Modal, Pagination } from 'antd'
import { RightOutlined, SearchOutlined } from '@ant-design/icons'
import type { CanvasRef } from './references'
import './reference-picker.scss'

type ReferencePickerProps = {
  targets: CanvasRef[]
  entityId: string
  label: string
  onLocate: (uuid: string) => void
  className?: string
  children: React.ReactNode
}

const PAGE_SIZE = 20

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

function ReferenceList({ targets, entityId, onLocate }: Pick<ReferencePickerProps, 'targets' | 'entityId' | 'onLocate'>) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useRef<HTMLDivElement>(null)
  const filtered = useMemo(() => {
    const term = normalize(query)
    if (!term) return targets
    return targets.filter(({ name, kind, path, position, pageName }) =>
      normalize(`${pageName || ''} ${path || '画布'} / ${name} · ${kind} · 局部 (${position.join(', ')})`).includes(term)
    )
  }, [query, targets])
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)))
  const start = (current - 1) * PAGE_SIZE

  function changePage(next: number) {
    setPage(next)
    list.current?.scrollTo({ top: 0 })
  }

  return <div className="dx-reference-picker">
    <Input autoFocus allowClear aria-label="搜索关联图形" placeholder="搜索图形名、角色、路径或坐标"
      prefix={<SearchOutlined />} value={query}
      onChange={event => { setQuery(event.target.value); changePage(1) }} />
    <div className="dx-reference-results" ref={list}>
      {!filtered.length && <p>没有匹配的图形，请尝试其他关键词。</p>}
      {filtered.slice(start, start + PAGE_SIZE).map(target => (
        <button type="button" key={target.pageId ? `${target.pageId}:${target.uuid}` : target.uuid} onClick={() => onLocate(target.uuid)}>
          <span className="dx-reference-heading">
            {target.pageName && (
              <span className="dx-reference-page" title={target.pageName}>{target.pageName}</span>
            )}
            <span className="dx-reference-kind">{target.kind}</span>
            <strong>{target.name}</strong>
            <span className="dx-reference-action">
              {target.restriction ? '查看图层' : '定位'} <RightOutlined aria-hidden />
            </span>
          </span>
          <span>{target.path || '画布'} · 局部 ({target.position.join(', ')})</span>
          {target.entityId !== entityId && <span className="dx-reference-relation">
            {target.entityId ? '跨设备引用' : '无归属设备 · 通过测点关联'}
          </span>}
          {target.restriction && <span className="dx-reference-restriction">{target.restriction}</span>}
        </button>
      ))}
    </div>
    <div className="dx-reference-pages">
      <span role="status">匹配 {filtered.length} / 共 {targets.length} 个图形</span>
      {filtered.length > PAGE_SIZE && <Pagination size="small" current={current} pageSize={PAGE_SIZE}
        total={filtered.length} showSizeChanger={false} showLessItems onChange={changePage} />}
    </div>
  </div>
}

export default function ReferencePicker({ targets, entityId, label, onLocate, className, children }: ReferencePickerProps) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  function close() {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  return <>
    <button type="button" ref={trigger} className={className} aria-label={label} title={label}
      aria-haspopup={targets.length > 1 ? 'dialog' : undefined} disabled={!targets.length}
      onClick={event => {
        event.stopPropagation()
        if (targets.length === 1) onLocate(targets[0].uuid)
        else setOpen(true)
      }}>
      {children}
    </button>
    {/* Portal 事件仍沿 React 树冒泡，在内层弹窗处理完 Tab 和 Esc 后拦截。 */}
    {open && <span className="dx-reference-portal-guard" onClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}>
      <Modal open centered title="选择关联图形" width={580} footer={null} onCancel={close}>
        <ReferenceList targets={targets} entityId={entityId} onLocate={uuid => {
          close()
          onLocate(uuid)
        }} />
      </Modal>
    </span>}
  </>
}
