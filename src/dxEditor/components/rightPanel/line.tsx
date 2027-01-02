import { Collapse, ColorPicker, Select } from 'antd'
import { useContext } from 'react'
import type { Line, StandStyleType } from '@dx/canvas'
import { updateNodesCommand } from '@/dxEditor/commands/editorCommands'
import EditorContext from '@/dxEditor/context'
import { MAX_DRAWING_NUMBER } from '@/monitor/model'
import { getLineRole } from '@/shared/wireConnections'
import NumberInput from '@/shared/components/numberInput'
import LineVertices from './lineVertices'
import { sharedValue } from './sharedValue'
import { kindOf } from '@/monitor/references'

const patternOptions = [
  { value: 'solid', label: '实线' },
  { value: 'dash', label: '虚线' }
]

export default function LineSetting({ selectList }: { selectList: Line[] }) {
  const editor = useContext(EditorContext)
  const selectionKey = selectList.map(line => line.uuid).join(',')
  const role = sharedValue(selectList, getLineRole)
  const label = role === 'drawing' ? sharedValue(selectList, kindOf) ?? '手绘线条'
    : role === 'busbar' ? '母线' : role === 'wire' ? '导线'
      : selectList.some(line => getLineRole(line) === 'drawing') ? '线条' : '导线与母线'
  const color = sharedValue(selectList, line => typeof line.style.strokeStyle === 'string' ? line.style.strokeStyle : undefined)
  const width = sharedValue(selectList, line => line.style.lineWidth ?? 1)
  const pattern = sharedValue(selectList, line => line.style.lineDash?.some(n => n > 0) ? 'dash' : 'solid')

  const change = (style: StandStyleType) => {
    if (!editor) return
    updateNodesCommand(
      editor,
      selectList.map(line => {
        const nextStyle: Record<string, unknown> = { ...line.style, ...style }
        if (style.lineDash === undefined && 'lineDash' in style) delete nextStyle.lineDash
        return { uuid: line.uuid, patch: { style: nextStyle } }
      }),
      { label: '修改外观' }
    )
    editor.render()
  }

  return <>
    <Collapse defaultActiveKey={['line']} ghost expandIconPosition="end" items={[{
      key: 'line', label,
      children: <>
        <div className="dx-prop-row">颜色
          <ColorPicker className="dx-prop-control" size="small" value={color}
            showText={() => color || '混合'}
            onChangeComplete={next => change({ strokeStyle: next.toHexString() })} />
        </div>
        <div className="dx-prop-row">线宽
          <NumberInput aria-label="线宽" resetKey={selectionKey} className="dx-prop-control" value={width} min={0.5} max={MAX_DRAWING_NUMBER} placeholder="混合"
            onChange={lineWidth => change({ lineWidth })} />
        </div>
        <div className="dx-prop-row">样式
          <Select aria-label="线型" value={pattern} className="dx-prop-control" size="small"
            options={patternOptions} placeholder="混合"
            onChange={value => change({ lineDash: value === 'solid' ? undefined : [20, 10], lineDashOffset: 0 })} />
        </div>
      </>
    }]} />
    <LineVertices key={selectionKey} selectList={selectList} />
  </>
}
