import { Empty, Input } from 'antd'
import { SearchOutlined } from '@ant-design/icons'
import { useContext, useLayoutEffect, useMemo, useReducer, useState } from 'react'
import { Group, Object2D } from '@/dxCanvas'
import type { EditorView } from '@/dxEditor'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { blockedLayer, type LayerFocus, type Locate } from '@/dxEditor/layerAccess'
import { flattenLayers, useLayerWindow } from './useLayerWindow'
import { HideOutlined, LockFilled, ShowOutlined, UnlockFilled } from './icons'
import './index.scss'

type Props = {
  editor?: EditorView
  focus?: LayerFocus
  onLocate: Locate
  onClear: () => void
}

// Undo and reload may replace the graph while keeping the UUIDs. Check membership by identity.
function currentTarget(editor: EditorView | null, focus?: LayerFocus) {
  if (!editor || !focus) return
  for (let node: Object2D | undefined = focus.target; node; node = node.parent) {
    if (node === editor.tree) return focus.target
  }
}

const Layer: React.FC<Props> = ({ editor: editorProp, focus, onLocate, onClear }) => {
  const contextEditor = useContext(EditorContext)
  const editor = editorProp ?? contextEditor
  const [list, setList] = useState<Object2D[]>([])
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [renaming, setRenaming] = useState<Object2D | null>(null)
  const [name, setName] = useState('')
  const [dragged, setDragged] = useState<Object2D | null>(null)
  const [query, setQuery] = useState('')
  const [, refreshSelection] = useReducer(value => value + 1, 0)
  const term = query.trim().toLocaleLowerCase()
  const rows = useMemo(() => flattenLayers(list, collapsed, term), [list, collapsed, term])
  const target = currentTarget(editor, focus)
  const blocked = target && editor && blockedLayer(target, editor.tree)
  const highlight = blocked?.node ?? target
  const { ref, total, pitch, indices, setScrollTop, active } = useLayerWindow(rows, focus, highlight, renaming)

  useLayoutEffect(() => {
    if (!target) return
    setQuery('')
    setCollapsed(previous => {
      let next = previous
      for (let ancestor = target.parent; ancestor; ancestor = ancestor.parent) {
        if (!previous.has(ancestor.uuid)) continue
        if (next === previous) next = new Set(previous)
        next.delete(ancestor.uuid)
      }
      return next
    })
  }, [focus, target, highlight])

  useLayoutEffect(() => {
    if (!editor || !active) return
    const refresh = () => setList([...editor.tree.children])
    const events = [EditorEvent.ADD, EditorEvent.REMOVE, EditorEvent.UPDATE, EditorEvent.HISTORY_CHANGE]
    refresh()
    events.forEach(type => editor.addEventListener(type, refresh))
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, refreshSelection)
    return () => {
      events.forEach(type => editor.removeEventListener(type, refresh))
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, refreshSelection)
    }
  }, [editor, active])

  const groupIds = useMemo(() => {
    const ids: string[] = []
    const visit = (objects: Object2D[]) => objects.forEach(obj => {
      if (obj instanceof Group) { ids.push(obj.uuid); visit(obj.children) }
    })
    visit(list)
    return ids
  }, [list])

  const select = (obj: Object2D, shiftKey: boolean) => {
    if (!editor || !canSelect(obj)) return
    if (focus) onClear()
    if (!shiftKey) editor.selector.select(obj)
    else if (editor.selector.hasItem(obj)) editor.selector.select(...editor.selector.list.filter(item => item !== obj))
    else editor.selector.select(...editor.selector.list, obj)
  }

  const change = (obj: Object2D, attr: 'visible' | 'locked' | 'hittable') => {
    if (!editor) return
    obj[attr] = !obj[attr]
    if (!obj.visible || obj.locked || !obj.hittable) {
      const selection = editor.selector.list
      const remaining = selection.filter(canSelect)
      if (remaining.length !== selection.length) editor.selector.select(...remaining)
    }
    editor.pruneHiddenOverlays?.()
    editor.render()
    editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: obj }))
  }

  const canSelect = (obj: Object2D) => !!editor && !blockedLayer(obj, editor.tree)

  const commitName = (obj: Object2D, value: string) => {
    setRenaming(null)
    const next = value.trim()
    if (!editor || !next || next === obj.name) return
    obj.name = next
    editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: obj }))
  }

  const moveBefore = (target: Object2D) => {
    const source = dragged
    setDragged(null)
    if (!editor || !source || source === target || source.parent !== target.parent || !target.parent) return
    const siblings = target.parent.children
    siblings.splice(siblings.indexOf(source), 1)
    siblings.splice(siblings.indexOf(target) + 1, 0, source)
    siblings.forEach((item, index) => { item.index = index })
    target.parent.getScene()?.['_markSpatialStructureDirty']?.()
    editor.render()
    editor.dispatchEvent(EditorEvent.UPDATE, new EditorEvent('update', { target: source }))
  }

  const renderRow = (index: number) => {
    const { obj, depth } = rows[index]
    const selected = !!editor?.selector.hasItem(obj)
    return (
      <div
        key={obj.uuid}
        className={`dx-library-layer-row${selected ? ' is-selected' : ''}${!obj.visible ? ' is-hidden' : ''}`}
        aria-current={obj === highlight || undefined}
        style={{ top: index * pitch, paddingLeft: 8 + Math.min(depth, 6) * 12 }}
        draggable={canSelect(obj)}
        role="treeitem"
        tabIndex={0}
        aria-level={depth + 1}
        aria-selected={selected}
        aria-expanded={obj instanceof Group ? !!term || !collapsed.has(obj.uuid) : undefined}
        onDragStart={event => { event.stopPropagation(); setDragged(obj); event.dataTransfer.effectAllowed = 'move' }}
        onDragEnd={() => setDragged(null)}
        onDragOver={event => { if (dragged?.parent === obj.parent) event.preventDefault() }}
        onDrop={event => { event.preventDefault(); event.stopPropagation(); moveBefore(obj) }}
        onClick={event => select(obj, event.shiftKey)}
        onKeyDown={event => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            select(obj, event.shiftKey)
          }
          if (obj instanceof Group && !term && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
            event.preventDefault()
            setCollapsed(previous => {
              const next = new Set(previous)
              event.key === 'ArrowLeft' ? next.add(obj.uuid) : next.delete(obj.uuid)
              return next
            })
          }
        }}
        onDoubleClick={event => {
          event.stopPropagation()
          if (!canSelect(obj) || (event.target as HTMLElement).closest('button, input')) return
          setRenaming(obj)
          setName(obj.name)
        }}
      >
        {obj instanceof Group ? (
          <button
            type="button"
            disabled={!!term}
            className="dx-library-layer-toggle"
            aria-label={collapsed.has(obj.uuid) && !term ? '展开' : '折叠'}
            onClick={event => {
              event.stopPropagation()
              setCollapsed(previous => {
                const next = new Set(previous)
                next.has(obj.uuid) ? next.delete(obj.uuid) : next.add(obj.uuid)
                return next
              })
            }}
          >
            {collapsed.has(obj.uuid) && !term ? '▶' : '▼'}
          </button>
        ) : (
          <span className="dx-library-layer-spacer" />
        )}

        {renaming === obj ? (
          <input
            autoFocus
            className="dx-library-layer-input"
            value={name}
            onChange={event => setName(event.target.value)}
            onBlur={event => commitName(obj, event.currentTarget.value)}
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === 'Enter') event.currentTarget.blur()
              if (event.key === 'Escape') {
                event.currentTarget.value = obj.name
                setRenaming(null)
                event.currentTarget.blur()
              }
            }}
          />
        ) : (
          <span className="dx-library-layer-name" title={obj.name}>{obj.name}</span>
        )}

        <button
          type="button"
          className={`dx-library-icon-btn${obj.locked ? ' is-active' : ''}`}
          title={obj.locked ? '解锁' : '锁定'}
          aria-label={obj.locked ? '解锁' : '锁定'}
          onClick={event => { event.stopPropagation(); change(obj, 'locked') }}
        >
          {obj.locked ? <LockFilled /> : <UnlockFilled />}
        </button>
        <button
          type="button"
          className={`dx-library-icon-btn${!obj.visible ? ' is-active' : ''}`}
          title={obj.visible ? '隐藏' : '显示'}
          aria-label={obj.visible ? '隐藏' : '显示'}
          onClick={event => { event.stopPropagation(); change(obj, 'visible') }}
        >
          {obj.visible ? <ShowOutlined /> : <HideOutlined />}
        </button>
      </div>
    )
  }

  return (
    <div className="dx-library-pane">
      <div className="dx-library-toolbar dx-library-toolbar-row">
        <Input
          size="small"
          className="dx-library-search"
          prefix={<SearchOutlined className="dx-library-search-icon" />}
          placeholder="筛选图层"
          aria-label="筛选图层"
          value={query}
          onChange={event => setQuery(event.target.value)}
          allowClear
        />
        <button
          type="button"
          disabled={!!term || groupIds.length === 0}
          className="dx-library-text-btn"
          onClick={() => setCollapsed(new Set(groupIds))}
        >
          折叠
        </button>
        <button
          type="button"
          disabled={!!term || groupIds.length === 0}
          className="dx-library-text-btn"
          onClick={() => setCollapsed(new Set())}
        >
          展开
        </button>
      </div>
      {target && <div className="dx-library-layer-focus" role="status" aria-label="图层定位">
        <div>正在定位「{target.name}」</div>
        {blocked && <strong>「{blocked.node.name}」{blocked.reason}</strong>}
        <div className="dx-library-layer-actions">
          {blocked?.reason === '禁止选取' && <button type="button" onClick={() => change(blocked.node, 'hittable')}>允许选取</button>}
          {!blocked && <button type="button" onClick={() => onLocate(target.uuid, focus?.destination)}>定位图形</button>}
          <button type="button" onClick={onClear}>结束定位</button>
        </div>
      </div>}
      <div ref={ref} className="dx-library-scroll" role="tree" aria-label="图层" aria-multiselectable="true"
        onScroll={event => setScrollTop(event.currentTarget.scrollTop)}>
        {rows.length === 0 ? (
          <div className="dx-library-empty">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无图层" />
          </div>
        ) : (
          <div className="dx-library-layer-track" style={{ height: total }}>{indices.map(renderRow)}</div>
        )}
      </div>
    </div>
  )
}

export default Layer
