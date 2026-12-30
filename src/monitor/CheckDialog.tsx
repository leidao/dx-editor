import { useMemo, useRef, useState } from 'react'
import { Input, Modal, Pagination } from 'antd'
import { CheckCircleFilled, RightOutlined, SearchOutlined } from '@ant-design/icons'
import { filterFindings, type Finding, type Inspection } from './inspection'
import './preflight.scss'

const PAGE_SIZE = 50
const levels = ['all', 'error', 'warning', 'info'] as const
const labels = { all: '全部', error: '配置异常', warning: '待完善', info: '提示' }
const destinations = { binding: '数据绑定', wiring: '接线端点', entities: '设备台账', points: '测点管理', sources: '数据源' }

function destination(item: Finding) {
  if (item.restriction) return '查看图层'
  const target = item.action || item.tab
  return target ? destinations[target] : '定位图形'
}

export default function CheckDialog({ inspection, onClose, onResolve }: {
  inspection: Inspection, onClose: () => void, onResolve: (item: Finding) => void
}) {
  const { findings, objects, used, rules } = inspection
  const [level, setLevel] = useState<typeof levels[number]>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const list = useRef<HTMLDivElement>(null)
  const counts = useMemo(() => {
    const totals = { all: findings.length, error: 0, warning: 0, info: 0 }
    for (const item of findings) totals[item.level]++
    return totals
  }, [findings])
  const filtered = useMemo(() => filterFindings(findings, level, query), [findings, level, query])
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)))
  const start = (current - 1) * PAGE_SIZE
  function changePage(next: number) {
    setPage(next)
    list.current?.scrollTo({ top: 0 })
  }

  return <Modal open title="工程检查" centered width={680} footer={null} onCancel={onClose}>
    <div className="dx-check-dialog">
      <div className="dx-preflight">
        {!findings.length && <h3><CheckCircleFilled />未发现配置问题</h3>}
        <p>已检查 {objects} 个图形、{used} 个已用测点和 {rules} 条绑定规则。</p>
        <p>检查结果不影响保存和预览。静态图元可以保留。</p>
      </div>
      {!!findings.length && <>
        <div className="dx-check-levels" role="group" aria-label="按等级筛选">
          {levels.map(value => <button type="button" key={value} aria-pressed={level === value}
            onClick={() => { setLevel(value); changePage(1) }}>
            {labels[value]} <strong>{counts[value]}</strong>
          </button>)}
        </div>
        <Input aria-label="搜索检查结果" prefix={<SearchOutlined />} allowClear value={query}
          placeholder="搜索图形、设备、图层或测点路径、原因"
          onChange={event => { setQuery(event.target.value); changePage(1) }} />
        <div className="dx-findings" ref={list}>
          {!filtered.length && <p>没有匹配的检查结果，请调整等级或搜索词。</p>}
          {filtered.slice(start, start + PAGE_SIZE).map((item, index) =>
            <button type="button" key={start + index} onClick={() => onResolve(item)}>
              <span className="dx-check-heading">
                <span className={`dx-check-badge ${item.level}`}>{labels[item.level]}</span>
                {item.pageName && (
                  <span className="dx-check-page-badge" title={item.pageName}>{item.pageName}</span>
                )}
                <strong title={item.label}>{item.label}</strong>
                <span className="dx-check-target">{destination(item)} <RightOutlined /></span>
              </span>
              <span>{item.reason}</span>
              {item.position && <span className="dx-check-context">
                {item.path && item.path + ' · '}局部 ({item.position.join(', ')})
              </span>}
              {item.detail && <span className="dx-check-context">{item.detail}</span>}
              {item.restriction && <span className="dx-check-restriction">{item.restriction}</span>}
            </button>
          )}
        </div>
        <div className="dx-check-pages">
          <span role="status">匹配 {filtered.length} / 共 {findings.length} 项</span>
          {filtered.length > PAGE_SIZE && <Pagination size="small" current={current} pageSize={PAGE_SIZE}
            total={filtered.length} showSizeChanger={false} showLessItems onChange={changePage} />}
        </div>
      </>}
    </div>
  </Modal>
}
