import './index.scss'
import { useEffect, useState } from 'react'

import type { EditorView } from '@/dxEditor'
import type { Inspection } from '@/monitor/inspection'
import type { LayerFocus, Locate } from '@/dxEditor/layerAccess'

import Assets, { WidgetKind } from './metafile'
import Layer from './layer'
import EntityList from './entity'

export type { WidgetKind }
export type LeftTabKey = 'element' | 'layer' | 'entity'

export type LeftPanelProps = {
  editor: EditorView
  inspection: Inspection
  activeTab: LeftTabKey
  visible?: boolean
  onCollapse: () => void
  onManage: () => void
  onLocate: Locate
  layerFocus?: LayerFocus
  onClearFocus: () => void
  onWidget: (kind: WidgetKind) => void
  onBay: () => void
}

const LeftPanel: React.FC<LeftPanelProps> = ({
  editor,
  inspection,
  activeTab,
  visible = true,
  onCollapse,
  onManage,
  onLocate,
  onWidget,
  onBay,
  layerFocus,
  onClearFocus
}) => {
  const [visited, setVisited] = useState<Record<LeftTabKey, boolean>>(() => ({
    element: true,
    layer: activeTab === 'layer' || Boolean(layerFocus),
    entity: activeTab === 'entity'
  }))

  useEffect(() => {
    setVisited(prev => (prev[activeTab] ? prev : { ...prev, [activeTab]: true }))
  }, [activeTab])

  const headerTitle =
    activeTab === 'element'
      ? '图元库'
      : activeTab === 'layer'
        ? '图层结构'
        : '设备实体'

  const headerMeta =
    activeTab === 'element'
      ? '国标符号 · 组件'
      : activeTab === 'layer'
        ? `${inspection.objects} 项`
        : `${editor.project.entities.length} 台`

  return (
    <div className="dx-library">
      <header className="dx-drawer-header">
        <div className="dx-drawer-title">
          <span>{headerTitle}</span>
          <small className="dx-drawer-count">{headerMeta}</small>
        </div>
        <button
          type="button"
          className="dx-drawer-collapse-btn"
          aria-label="收起侧栏"
          title="收起抽屉"
          onClick={onCollapse}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
      </header>

      <div className="dx-library-slot" hidden={activeTab !== 'element'}>
        <Assets editor={editor} visible={visible && activeTab === 'element'} onWidget={onWidget} onBay={onBay} />
      </div>

      {(visited.layer || activeTab === 'layer' || Boolean(layerFocus)) && (
        <div className="dx-library-slot" hidden={activeTab !== 'layer'}>
          <Layer editor={editor} focus={layerFocus} onLocate={onLocate} onClear={onClearFocus} />
        </div>
      )}

      {(visited.entity || activeTab === 'entity') && (
        <div className="dx-library-slot" hidden={activeTab !== 'entity'}>
          <EntityList
            editor={editor}
            inspection={inspection}
            onManage={onManage}
            onLocate={uuid => onLocate(uuid, {})}
          />
        </div>
      )}
    </div>
  )
}

export default LeftPanel
