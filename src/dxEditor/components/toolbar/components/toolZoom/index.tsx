import { Button, Dropdown, Tooltip } from 'antd'
import { DownOutlined, ExpandOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { useContext, useEffect, useState } from 'react'
import EditorContext from '@/dxEditor/context'
import { useShortcutHint } from '../../useShortcuts'
import { OrbitEvent } from '@/dxCanvas'

export default function ToolZoom() {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [zoom, setZoom] = useState(100)
  useEffect(() => {
    if (!editor) return
    const zoomChange = () => setZoom(Math.round(editor.camera.zoom * 100))
    zoomChange()
    editor.orbitControler.addEventListener(OrbitEvent.CHANGE, zoomChange)
    const { keybord } = editor
    keybord.register({ keyboard: 'ctrl+2', name: 'showSelectGraph', action: keybord.hotkeys.showSelectGraph })
    keybord.register({ keyboard: 'ctrl+0', name: '100%', action: keybord.hotkeys['100%'] })
    return () => {
      editor.orbitControler.removeEventListener(OrbitEvent.CHANGE, zoomChange)
      keybord.unRegister('showSelectGraph')
      keybord.unRegister('100%')
    }
  }, [editor])

  if (!editor) return null
  const { hotkeys } = editor.keybord
  const label = (text: string, id = text) => (
    <span>
      {text}<span aria-hidden="true" className="dx-key-hint">{hint(id)}</span>
    </span>
  )
  const items = [
    { key: 'fit', label: label('适合窗口'), onClick: hotkeys.showAll },
    { key: 'select', label: label('显示选中内容', 'showSelectGraph'), onClick: hotkeys.showSelectGraph },
    ...[50, 75, 100, 150, 200].map(percent => ({
      key: String(percent),
      label: percent === 100 ? label('100%') : percent + '%',
      onClick: () => editor.orbitControler.zoom(percent / 100 / editor.camera.zoom)
    }))
  ]
  return (
    <div className="dx-tool-zoom" aria-label="视图缩放">
      <Tooltip placement="top" title={`缩小 ${hint('缩小')}`}>
        <Button type="text" aria-label="缩小" onClick={hotkeys.zoomOut} icon={<MinusOutlined />} />
      </Tooltip>
      <Dropdown menu={{ items }} trigger={['click']} placement="topRight">
        <Button type="text" aria-label="缩放比例">{zoom}% <DownOutlined /></Button>
      </Dropdown>
      <Tooltip placement="top" title={`放大 ${hint('放大')}`}>
        <Button type="text" aria-label="放大" onClick={hotkeys.zoomIn} icon={<PlusOutlined />} />
      </Tooltip>
      <Tooltip placement="top" title={`适合窗口 ${hint('适合窗口')}`}>
        <Button type="text" aria-label="适合窗口" onClick={hotkeys.showAll} icon={<ExpandOutlined />} />
      </Tooltip>
    </div>
  )
}
