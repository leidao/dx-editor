import { useMemo, useRef, useState } from 'react'
import { Empty, Input } from 'antd'
import { AimOutlined, DatabaseOutlined, SearchOutlined } from '@ant-design/icons'

import type { EditorView } from '@/dxEditor'
import ReferencePicker from '@/monitor/ReferencePicker'
import type { Inspection } from '@/monitor/inspection'

const PAGE_SIZE = 50

type Props = {
  editor: EditorView
  inspection: Inspection
  onManage: () => void
  onLocate: (uuid: string) => void
}

const EntityList: React.FC<Props> = ({ editor, inspection, onManage, onLocate }) => {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useRef<HTMLDivElement>(null)
  const { entityPoints, entityObjects } = inspection.references
  const { entities } = editor.project

  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    if (!term) return entities
    return entities.filter(entity =>
      entity.name.toLocaleLowerCase().includes(term) ||
      entity.code.toLocaleLowerCase().includes(term) ||
      entity.kind.toLocaleLowerCase().includes(term) ||
      entity.voltage.toLocaleLowerCase().includes(term) ||
      entity.location.toLocaleLowerCase().includes(term)
    )
  }, [entities, query])

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const current = Math.min(page, pages)
  const start = (current - 1) * PAGE_SIZE
  function changePage(next: number) {
    setPage(next)
    list.current?.scrollTo({ top: 0 })
  }

  return (
    <div className="dx-library-pane">
      <div className="dx-library-toolbar dx-library-toolbar-row">
        <Input
          size="small"
          className="dx-library-search"
          prefix={<SearchOutlined className="dx-library-search-icon" />}
          placeholder="名称、编码或位置"
          aria-label="筛选实体"
          value={query}
          onChange={event => { setQuery(event.target.value); changePage(1) }}
          allowClear
        />
        <button
          type="button"
          className="dx-library-manage-btn"
          title="打开数据管理"
          onClick={onManage}
        >
          <DatabaseOutlined />
          <span>管理</span>
        </button>
      </div>

      <div ref={list} className="dx-library-scroll" role="list" aria-label="实体列表">
        {filtered.length === 0 ? (
          <div className="dx-library-empty">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={entities.length === 0 ? '暂无设备实体' : '未找到匹配实体'}
            />
            {entities.length === 0 && (
              <button type="button" className="dx-library-empty-action" onClick={onManage}>
                配置实体与测点
              </button>
            )}
          </div>
        ) : (
          filtered.slice(start, start + PAGE_SIZE).map(entity => {
            const targets = entityObjects.get(entity.id) ?? []
            const pointCount = entityPoints.get(entity.id)?.length ?? 0
            const linked = targets.length > 0
            const meta = [entity.kind, entity.voltage].filter(Boolean).join(' · ')
            return (
              <div key={entity.id} className="dx-library-entity-row" role="listitem">
                <div className="dx-library-entity-main">
                  <div className="dx-library-entity-top">
                    <span className="dx-library-entity-name" title={entity.name}>{entity.name}</span>
                    <span className="dx-library-entity-code" title={entity.code}>{entity.code}</span>
                  </div>
                  {entity.location && <span className="dx-library-entity-meta" title={entity.location}>{entity.location}</span>}
                  <div className="dx-library-entity-sub">
                    <span className="dx-library-entity-meta" title={`${meta || '设备'} · ${pointCount}点`}>
                      {meta || '设备'} · {pointCount}点
                    </span>
                    {linked ? (
                      <ReferencePicker
                        targets={targets} entityId={entity.id} onLocate={onLocate}
                        label={`定位设备 ${entity.code} 的关联图形`} className="dx-library-locate-btn"
                      >
                        <AimOutlined />
                        <span>{targets.length > 1 ? `定位(${targets.length})` : '定位'}</span>
                      </ReferencePicker>
                    ) : (
                      <span className="dx-library-unlinked">未关联</span>
                    )}
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
      {pages > 1 && <div className="dx-library-entity-pages">
        <button type="button" disabled={current === 1} onClick={() => changePage(current - 1)}>上一页</button>
        <span>{current} / {pages} · {filtered.length} 台</span>
        <button type="button" disabled={current === pages} onClick={() => changePage(current + 1)}>下一页</button>
      </div>}
    </div>
  )
}

export default EntityList
