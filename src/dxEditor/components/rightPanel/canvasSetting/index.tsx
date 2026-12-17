import { useReducer } from 'react'
import { ColorPicker, InputNumber, Switch } from 'antd'
import type { EditorView } from '@/dxEditor'
import globalConfig from '@/dxEditor/config'

export default function CanvasSettings({ editor }: { editor: EditorView }) {
  const [, update] = useReducer(value => value + 1, 0)
  const render = () => {
    editor.ground.render()
    editor.ruler.drawShape()
    update()
  }
  return <div className="dx-property-section">
    <h3>画布辅助</h3>
    <div className="dx-prop-row">显示网格
      <Switch size="small" aria-label="显示网格" checked={editor.grid.visible}
        onChange={value => { editor.grid.visible = value; render() }} />
    </div>
    <div className="dx-prop-row">网格间距
      <InputNumber aria-label="网格间距" min={2} max={200} size="small" precision={1}
        value={globalConfig.gridSize} addonAfter="px" onChange={value => {
          if (value == null || value < 2 || value > 200) return
          globalConfig.gridSize = value
          if (globalConfig.isAdsorb) globalConfig.moveSize = value / 2
          render()
        }} />
    </div>
    <div className="dx-prop-row">网格吸附
      <Switch size="small" aria-label="网格吸附" checked={!!globalConfig.isAdsorb}
        onChange={value => {
          globalConfig.isAdsorb = Number(value)
          globalConfig.moveSize = value ? globalConfig.gridSize / 2 : 0.5
          render()
        }} />
    </div>
    <div className="dx-prop-row">显示标尺
      <Switch size="small" aria-label="显示标尺" checked={editor.ruler.visible}
        onChange={value => { editor.ruler.visible = value; render() }} />
    </div>
    <div className="dx-prop-row">十字光标
      <Switch size="small" aria-label="十字光标" checked={globalConfig.guidelineVisible}
        onChange={value => { globalConfig.guidelineVisible = value; render() }} />
    </div>
    <h3>辅助线样式</h3>
    {([['gridColor', '网格颜色'], ['rulerBgColor', '标尺底色'], ['rulerTextColor', '标尺文字']] as const)
      .map(([field, title]) => <div key={field} className="dx-prop-row">{title}
        <ColorPicker size="small" showText disabledAlpha value={field === 'gridColor' ? editor.grid.color : globalConfig[field]}
          onChange={value => { globalConfig[field] = value.toHexString(); render() }} />
      </div>)}
    <p className="dx-helper">网格默认随工程底色切换，手动选色后保持自定颜色。辅助线只用于编辑。</p>
  </div>
}
