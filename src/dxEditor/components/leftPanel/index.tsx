/*
 * @Description: 左侧资源面板（图元 / 图层 / 实体）
 * @Author: ldx
 * @Date: 2023-12-21 15:31:25
 */

import './index.scss'
import { useLayoutEffect, useMemo, useState } from 'react'
import { Tabs, TabsProps } from 'antd'

import type { EditorView } from '@/dxEditor'
import type { Inspection } from '@/monitor/inspection'
import type { LayerFocus, Locate } from '@/dxEditor/layerAccess'

import Assets, { WidgetKind } from './metafile'
import Layer from './layer'
import EntityList from './entity'

export type { WidgetKind }

export type LeftPanelProps = {
  editor: EditorView
  inspection: Inspection
  onManage: () => void
  onLocate: Locate
  layerFocus?: LayerFocus
  onClearFocus: () => void
  onWidget: (kind: WidgetKind) => void
  onBay: () => void
}

const LeftPanel: React.FC<LeftPanelProps> = ({ editor, inspection, onManage, onLocate, onWidget, onBay, layerFocus, onClearFocus }) => {
  const [tab, setTab] = useState('element')
  useLayoutEffect(() => {
    if (layerFocus) setTab('layer')
  }, [layerFocus])
  const items: TabsProps['items'] = useMemo(() => [
    {
      key: 'element',
      label: '图元',
      forceRender: true,
      children: <Assets editor={editor} onWidget={onWidget} onBay={onBay} />,
    },
    {
      key: 'layer',
      label: '图层',
      children: <Layer editor={editor} focus={layerFocus} onLocate={onLocate} onClear={onClearFocus} />,
    },
    {
      key: 'entity',
      label: '实体',
      children: (
        <EntityList
          editor={editor}
          inspection={inspection}
          onManage={onManage}
          onLocate={uuid => onLocate(uuid, {})}
        />
      ),
    },
  ], [editor, inspection, onManage, onLocate, onWidget, onBay, layerFocus, onClearFocus])

  return (
    <div className="dx-library">
      <Tabs
        className="dx-library-tabs"
        activeKey={tab}
        onChange={key => {
          setTab(key)
          if (key !== 'layer' && layerFocus) onClearFocus()
        }}
        items={items}
        size="small"
      />
    </div>
  )
}

export default LeftPanel
