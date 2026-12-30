import { useEffect, useMemo, useRef, useState } from 'react'
import { Input, Modal, type InputRef } from 'antd'
import { SearchOutlined } from '@ant-design/icons'
import {
  filterDeviceTagEntries,
  type BindingHealth,
  type BindingHealthFilter,
  type DeviceTagEntry
} from './tagSearch'
import './tag-search.scss'

export type TagSearchDialogProps = {
  open: boolean
  onClose: () => void
  entries: DeviceTagEntry[]
  mode: 'editor' | 'viewer'
  resetKey?: string | number
  onLocate: (entry: DeviceTagEntry) => void
}

const HEALTH_TABS: Array<{ key: BindingHealthFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'bound', label: '已绑定' },
  { key: 'unbound', label: '未绑定' },
  { key: 'issue', label: '绑定异常' }
]

const HEALTH_LABELS: Record<BindingHealth, string> = {
  bound: '已绑定',
  unbound: '未绑定',
  issue: '绑定异常'
}

function summarizeBindings(entry: DeviceTagEntry): string {
  if (!entry.bindings.length) {
    return entry.entityName ? `已关联实体「${entry.entityName}」· 未绑定测点` : '未绑定测点'
  }
  const first = entry.bindings[0]
  const label = first.pointKey ? `${first.pointName} (${first.pointKey})` : first.pointName
  if (entry.bindings.length === 1) return `测点：${label}`
  return `测点：${label} 等 ${entry.bindings.length} 项`
}

export default function TagSearchDialog({ open, onClose, entries, mode, resetKey, onLocate }: TagSearchDialogProps) {
  const [query, setQuery] = useState('')
  const [health, setHealth] = useState<BindingHealthFilter>('all')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<InputRef>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setQuery('')
    setHealth('all')
    setActiveIndex(0)
  }, [resetKey])

  const { items, matchedCounts } = useMemo(
    () => filterDeviceTagEntries(entries, { query, health }),
    [entries, query, health]
  )

  useEffect(() => {
    if (!open) return
    setActiveIndex(0)
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (activeIndex >= items.length) {
      setActiveIndex(items.length > 0 ? items.length - 1 : 0)
    }
  }, [items.length, activeIndex])

  useEffect(() => {
    if (!open || items.length === 0) return
    const activeEl = listRef.current?.children[activeIndex] as HTMLElement | undefined
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, items.length])

  const triggerLocate = (entry: DeviceTagEntry) => {
    onLocate(entry)
    onClose()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onClose()
      return
    }
    if (!items.length) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex(prev => (prev + 1) % items.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(prev => (prev - 1 + items.length) % items.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const target = items[activeIndex] ?? items[0]
      if (target) triggerLocate(target)
    }
  }

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={520}
      zIndex={1200}
      destroyOnClose
      className="dx-tag-search-modal"
      title={
        <div className="dx-tag-search-header">
          <span>设备与测点检索</span>
          <span className={`dx-tag-search-mode ${mode === 'viewer' ? 'is-viewer' : ''}`}>
            {mode === 'viewer' ? '只读定位' : '画布定位'}
          </span>
        </div>
      }
    >
      <div onKeyDown={handleKeyDown}>
        <Input
          ref={inputRef}
          allowClear
          prefix={<SearchOutlined />}
          aria-label="搜索设备或测点"
          placeholder="搜索设备名、ID、类型或测点名（支持空格多词）"
          value={query}
          onChange={event => {
            setQuery(event.target.value)
            setActiveIndex(0)
          }}
        />
        <div className="dx-tag-search-filters" role="group" aria-label="绑定健康度筛选">
          {HEALTH_TABS.map(tab => (
            <button
              key={tab.key}
              type="button"
              className={`dx-tag-search-pill is-${tab.key}`}
              aria-pressed={health === tab.key}
              onClick={() => {
                setHealth(tab.key)
                setActiveIndex(0)
              }}
            >
              <span>{tab.label}</span>
              <em>{matchedCounts[tab.key]}</em>
            </button>
          ))}
        </div>
        <div className="dx-tag-search-summary">
          <span role="status">
            {`共命中 ${items.length} 项`}
          </span>
          <span className="dx-tag-search-kbd">↑↓ 选择 · Enter 定位 · Esc 关闭</span>
        </div>
        <div
          ref={listRef}
          className="dx-tag-search-list"
          role="listbox"
          aria-label="设备与测点检索结果"
        >
          {items.length === 0 ? (
            <div className="dx-tag-search-empty">
              {entries.length === 0 ? '当前图纸暂无可检索的设备或绑定图元' : '未找到匹配的设备或测点'}
            </div>
          ) : (
            items.map((entry, idx) => {
              const isActive = idx === activeIndex
              const summary = summarizeBindings(entry)
              const locationInfo = [entry.location, entry.path].filter(Boolean).join(' · ')
              const metaText = [summary, locationInfo, entry.restricted ? entry.restrictionText : '']
                .filter(Boolean)
                .join(' · ')
              return (
                <button
                  key={entry.pageId ? `${entry.pageId}:${entry.uuid}` : entry.uuid}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-uuid={entry.uuid}
                  data-page-id={entry.pageId}
                  data-health={entry.health}
                  className={`dx-tag-search-item ${isActive ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => triggerLocate(entry)}
                >
                  <div className="dx-tag-search-row-top">
                    {entry.pageName && (
                      <span className="dx-tag-search-page" title={entry.pageName}>{entry.pageName}</span>
                    )}
                    <span className="dx-tag-search-name" title={entry.name}>{entry.name}</span>
                    {entry.entityCode && (
                      <span className="dx-tag-search-code" title={entry.entityId}>{entry.entityCode}</span>
                    )}
                    <span className="dx-tag-search-kind">{entry.kind}</span>
                    <span className={`dx-tag-search-badge is-${entry.health}`}>
                      {HEALTH_LABELS[entry.health]}
                    </span>
                  </div>
                  <div className="dx-tag-search-meta" title={metaText}>
                    {metaText}
                  </div>
                  {entry.issues.length > 0 && (
                    <div className="dx-tag-search-issue" title={entry.issues.map(i => i.message).join('；')}>
                      {entry.issues[0].message}
                      {entry.issues.length > 1 ? ` 等 ${entry.issues.length} 项异常` : ''}
                    </div>
                  )}
                </button>
              )
            })
          )}
        </div>
      </div>
    </Modal>
  )
}
