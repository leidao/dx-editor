import { AimOutlined } from '@ant-design/icons'
import { EFFECTS } from '../model'
import ReferencePicker from '../ReferencePicker'
import type { CanvasRef, PointBindingRef } from '../references'

type Props = {
  entries: CanvasRef[] | PointBindingRef[]
  entityId: string
  onLocate: (uuid: string) => void
}

function target(item: CanvasRef | PointBindingRef) {
  return 'ref' in item ? item.ref : item
}

const LIMIT = 6

export default function ReferenceSummary({ entries, entityId, onLocate }: Props) {
  return <div className="dx-data-manager__ref-list">
    {entries.slice(0, LIMIT).map(entry => {
      const ref = target(entry)
      const relation = ref.entityId === entityId ? '' : ref.entityId ? '跨设备引用' : '通过测点关联'
      const effects = 'effects' in entry ? entry.effects.map(key => EFFECTS[key]).join('、') : ''
      const path = [ref.path || '画布', `局部 (${ref.position.join(', ')})`, ref.restriction].filter(Boolean).join(' · ')
      const extra = [relation, effects].filter(Boolean).join(' · ')
      return <div key={ref.pageId ? `${ref.pageId}:${ref.uuid}` : ref.uuid} className="dx-data-manager__ref-item">
        <div className="dx-data-manager__ref-item-info">
          <div className="dx-data-manager__ref-head" title={`${ref.pageName ? `[${ref.pageName}] ` : ''}${ref.kind} · ${ref.name}`}>
            {ref.pageName && (
              <span className="dx-data-manager__badge dx-data-manager__badge--blue" title={ref.pageName}>
                {ref.pageName}
              </span>
            )}
            <span>{ref.kind} · {ref.name}</span>
          </div>
          <div title={path}>{path}</div>
          {extra && <div title={extra}>{extra}</div>}
        </div>
        <button type="button" className="dx-data-manager__icon-btn" onClick={() => onLocate(ref.uuid)}>
          <AimOutlined />
          <span>{ref.restriction ? '查看图层' : '定位'}</span>
        </button>
      </div>
    })}
    {entries.length > LIMIT && <ReferencePicker targets={entries.map(target)} entityId={entityId}
      onLocate={onLocate} className="dx-data-manager__icon-btn" label="查看全部关联图形">
      查看全部 {entries.length} 个图形
    </ReferencePicker>}
  </div>
}
