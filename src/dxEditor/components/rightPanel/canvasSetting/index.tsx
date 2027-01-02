import { useEffect, useReducer } from 'react'
import { ColorPicker, InputNumber, Switch } from 'antd'
import type { EditorView } from '@/dxEditor'
import {
  getCanvasFollowTheme,
  resolveCanvasBackground,
  setCanvasFollowTheme,
  subscribeCanvasFollowTheme,
  toOpaqueColorHex
} from '@/dxEditor/canvasThemeAdapter'
import globalConfig from '@/dxEditor/config'
import { EditorEvent } from '@/dxEditor/event'
import { resolveRulerPalette } from '@/dxEditor/objects'
import { ROUTING_LIMITS } from '#core/topology/parallelLanes'
import { subscribeWorkbenchTheme } from '@/shared/themeStore'

export default function CanvasSettings({ editor }: { editor: EditorView }) {
  const [, update] = useReducer(value => value + 1, 0)
  useEffect(() => {
    editor.addEventListener(EditorEvent.VIEW_CHANGE, update)
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, update)
    const unsubscribeTheme = subscribeWorkbenchTheme(update)
    const unsubscribeFollow = subscribeCanvasFollowTheme(update)
    return () => {
      unsubscribeFollow()
      unsubscribeTheme()
      editor.removeEventListener(EditorEvent.VIEW_CHANGE, update)
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, update)
    }
  }, [editor])
  const render = () => {
    editor.ground.render()
    editor.ruler.drawShape()
    update()
  }
  const routing = editor.getRoutingConfig()
  const rulerPalette = resolveRulerPalette()
  const followTheme = getCanvasFollowTheme()
  const effectiveBg = resolveCanvasBackground(editor.project?.background)
  return <div className="dx-property-section">
    <h3>主题协调</h3>
    <div className="dx-prop-row">画布跟随主题
      <Switch size="small" aria-label="画布跟随主题" checked={followTheme}
        onChange={value => {
          setCanvasFollowTheme(value)
          editor.renderTreeVisualOnly()
          render()
        }} />
    </div>
    <p className="dx-helper">自动协调宣纸/玄墨底色与可读性，不改原图纸数据</p>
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
    <h3>正交连线通道</h3>
    <div className="dx-prop-row">平行连线分离
      <Switch size="small" aria-label="平行连线分离" checked={routing.separateParallelConnectors}
        onChange={value => { editor.setRoutingConfig({ separateParallelConnectors: value }) }} />
    </div>
    <div className="dx-prop-row">车道间距
      <InputNumber aria-label="车道间距" min={ROUTING_LIMITS.minSpacing} max={ROUTING_LIMITS.maxSpacing}
        size="small" precision={0} disabled={!routing.separateParallelConnectors}
        value={routing.parallelLaneSpacing} addonAfter="px" onChange={value => {
          if (value == null || value < ROUTING_LIMITS.minSpacing || value > ROUTING_LIMITS.maxSpacing) return
          editor.setRoutingConfig({ parallelLaneSpacing: value })
        }} />
    </div>
    <div className="dx-prop-row">单通道上限
      <InputNumber aria-label="单通道上限" min={ROUTING_LIMITS.minMaxLaneEdges} max={ROUTING_LIMITS.maxMaxLaneEdges}
        size="small" precision={0} disabled={!routing.separateParallelConnectors}
        value={routing.maxLaneEdges} onChange={value => {
          if (value == null || value < ROUTING_LIMITS.minMaxLaneEdges || value > ROUTING_LIMITS.maxMaxLaneEdges) return
          editor.setRoutingConfig({ maxLaneEdges: value })
        }} />
    </div>
    <p className="dx-helper">自动分离共线重叠的平行正交导线，保持首尾端口不变并与跨线跳弧联动。</p>
    <h3>辅助线样式</h3>
    {([['gridColor', '网格颜色'], ['rulerBgColor', '标尺底色'], ['rulerTextColor', '标尺文字']] as const)
      .map(([field, title]) => {
        const rawColor = field === 'gridColor'
          ? editor.grid.color
          : field === 'rulerBgColor'
            ? rulerPalette.bg
            : rulerPalette.text
        const resolvedColor = toOpaqueColorHex(rawColor, effectiveBg)
        return <div key={field} className="dx-prop-row">{title}
          <ColorPicker size="small" showText disabledAlpha value={resolvedColor}
            onChange={value => { globalConfig[field] = value.toHexString(); render() }} />
        </div>
      })}
    <p className="dx-helper">网格默认随工程底色切换，标尺默认随工作台亮暗主题同步，手动选色后保持自定颜色。</p>
  </div>
}
