/*
 * @Description: 图元与实时组件库
 * @Author: ldx
 * @Date: 2023-12-21 11:03:37
 */
import { useContext, useMemo, useState } from 'react'
import { Empty, Input } from 'antd'
import {
  BarChartOutlined,
  BulbOutlined,
  DownOutlined,
  FieldNumberOutlined,
  LineChartOutlined,
  RightOutlined,
  PartitionOutlined,
  SearchOutlined,
} from '@ant-design/icons'

import type { EditorView } from '@/dxEditor'
import EditorContext from '@/dxEditor/context'

import imgGroups, { SymbolItem } from './imgs'

export type WidgetKind = 'readout' | 'lamp' | 'bar' | 'trend'

type Props = {
  editor?: EditorView
  onWidget?: (kind: WidgetKind) => void
  onBay?: () => void
  className?: string
}

const WIDGETS: { kind: WidgetKind; label: string; keywords: string; icon: React.ReactNode }[] = [
  { kind: 'readout', label: '数值', keywords: '数值 实时 读数 readout', icon: <FieldNumberOutlined /> },
  { kind: 'lamp', label: '指示灯', keywords: '指示灯 状态灯 信号 lamp', icon: <BulbOutlined /> },
  { kind: 'bar', label: '进度', keywords: '进度 进度条 负荷 bar', icon: <BarChartOutlined /> },
  { kind: 'trend', label: '趋势', keywords: '趋势 曲线 历史 trend', icon: <LineChartOutlined /> },
]

const PicAssets: React.FC<Props> = ({ editor: editorProp, onWidget, onBay, className = '' }) => {
  const contextEditor = useContext(EditorContext)
  const editor = editorProp ?? contextEditor
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const term = query.trim().toLocaleLowerCase()

  const filteredWidgets = useMemo(() => {
    if (!term) return WIDGETS
    return WIDGETS.filter(item =>
      item.label.toLocaleLowerCase().includes(term) ||
      item.keywords.toLocaleLowerCase().includes(term)
    )
  }, [term])

  const filteredGroups = useMemo(() => {
    if (!term) return imgGroups
    return imgGroups
      .map(group => ({
        ...group,
        children: group.children.filter(img => [img.name, img.keywords].some(value => value?.toLocaleLowerCase().includes(term))),
      }))
      .filter(group => group.children.length > 0)
  }, [term])

  const dragstart = (event: React.DragEvent<HTMLElement>, item: SymbolItem) => {
    if (!editor) return
    editor.beginSymbolDrag(item)
    event.dataTransfer.setData('img', item.url)
    event.dataTransfer.setData('name', item.name)
    event.dataTransfer.effectAllowed = 'copy'
  }

  const toggleGroup = (key: string) => {
    setCollapsed(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const showBay = onBay && '典型间隔 馈线间隔 断路器 变压器间隔 母联间隔 模板 bay'.includes(term)
  const hasResults = showBay || filteredWidgets.length > 0 || filteredGroups.length > 0

  return (
    <div className={`dx-library-pane ${className}`}>
      <div className="dx-library-toolbar">
        <Input
          size="small"
          className="dx-library-search"
          prefix={<SearchOutlined className="dx-library-search-icon" />}
          placeholder="搜索图元或实时组件"
          aria-label="搜索图元"
          value={query}
          onChange={event => setQuery(event.target.value)}
          allowClear
        />
      </div>

      <div className="dx-library-scroll">
        {showBay && <button className="dx-library-bay" onClick={onBay} aria-label="典型间隔">
          <PartitionOutlined />
          <span>典型间隔</span>
          <small>馈线 · 主变 · 母联</small>
          <RightOutlined />
        </button>}
        {filteredWidgets.length > 0 && (
          <section className="dx-library-section" aria-label="实时组件">
            <div className="dx-library-section-title">实时组件</div>
            <div className="dx-library-widgets">
              {filteredWidgets.map(widget => (
                <button
                  key={widget.kind}
                  type="button"
                  className="dx-library-widget-btn"
                  title={widget.label}
                  onClick={() => onWidget?.(widget.kind)}
                >
                  <span className="dx-library-widget-icon" aria-hidden="true">{widget.icon}</span>
                  <span className="dx-library-widget-label" title={widget.label}>{widget.label}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {filteredGroups.map(group => {
          const isCollapsed = !term && !!collapsed[group.key]
          return (
            <section key={group.key} className="dx-library-section">
              <button
                type="button"
                className="dx-library-group-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(group.key)}
              >
                <span className="dx-library-group-caret">
                  {isCollapsed ? <RightOutlined /> : <DownOutlined />}
                </span>
                <span className="dx-library-group-name" title={group.name}>{group.name}</span>
                <span className="dx-library-group-count">{group.children.length}</span>
              </button>
              {!isCollapsed && (
                <div className="dx-library-grid">
                  {group.children.map(img => (
                    <button
                      key={img.id}
                      type="button"
                      draggable
                      aria-label={`放置${img.name}`}
                      title={`点击或拖拽放置${img.name}`}
                      className="dx-library-symbol-tile"
                      onDragStart={event => dragstart(event, img)}
                      onDragEnd={() => editor?.endSymbolDrag()}
                      onClick={() => editor?.tool.setActiveTool('addPic', { src: img.url, name: img.name })}
                    >
                      <span className="dx-library-symbol-preview">
                        <img
                          src={img.url}
                          alt={img.name}
                          draggable={false}
                          className="dx-library-symbol-icon"
                        />
                      </span>
                      <span className="dx-library-symbol-label" title={img.name}>{img.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )
        })}

        {!hasResults && (
          <div className="dx-library-empty">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配图元" />
          </div>
        )}
      </div>
    </div>
  )
}

export default PicAssets
