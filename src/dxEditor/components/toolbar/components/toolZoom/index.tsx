import { Button, Dropdown, Tooltip } from 'antd'
import { DownOutlined, ExpandOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { useContext, useEffect, useRef, useState } from 'react'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { MinimapToggleButton } from '@/shared/overlays/MinimapToggleButton'
import { useShortcutHint } from '../../useShortcuts'
import { OrbitEvent } from '@dx/canvas'

const ZOOM_STATE_SYNC_IDLE_MS = 120

export default function ToolZoom({ minimapOpen = false }: { minimapOpen?: boolean }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const [zoom, setZoom] = useState(100)
  const zoomTextRef = useRef<HTMLSpanElement>(null)
  const lastPctRef = useRef<number>(100)
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!editor) return
    const clearSyncTimer = () => {
      if (syncTimerRef.current !== null) {
        clearTimeout(syncTimerRef.current)
        syncTimerRef.current = null
      }
    }
    const initPct = Math.round(editor.camera.zoom * 100)
    lastPctRef.current = initPct
    if (zoomTextRef.current) zoomTextRef.current.textContent = `${initPct}%`
    setZoom(initPct)

    const zoomChange = () => {
      const pct = Math.round(editor.camera.zoom * 100)
      if (pct !== lastPctRef.current) {
        lastPctRef.current = pct
        if (zoomTextRef.current) {
          zoomTextRef.current.textContent = `${pct}%`
        }
      }
      clearSyncTimer()
      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null
        setZoom(prev => (prev === lastPctRef.current ? prev : lastPctRef.current))
      }, ZOOM_STATE_SYNC_IDLE_MS)
    }

    editor.orbitControler.addEventListener(OrbitEvent.CHANGE, zoomChange)
    const { keyboard } = editor
    keyboard.register({ keyboard: 'ctrl+2', name: 'showSelectGraph', action: keyboard.hotkeys.showSelectGraph })
    keyboard.register({ keyboard: 'ctrl+0', name: '100%', action: keyboard.hotkeys['100%'] })
    return () => {
      clearSyncTimer()
      editor.orbitControler.removeEventListener(OrbitEvent.CHANGE, zoomChange)
      keyboard.unRegister('showSelectGraph')
      keyboard.unRegister('100%')
    }
  }, [editor])

  if (!editor) return null
  const { hotkeys } = editor.keyboard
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
        <Button type="text" aria-label="缩放比例"><span ref={zoomTextRef}>{zoom}%</span> <DownOutlined /></Button>
      </Dropdown>
      <Tooltip placement="top" title={`放大 ${hint('放大')}`}>
        <Button type="text" aria-label="放大" onClick={hotkeys.zoomIn} icon={<PlusOutlined />} />
      </Tooltip>
      <Tooltip placement="top" title={`适合窗口 ${hint('适合窗口')}`}>
        <Button type="text" aria-label="适合窗口" onClick={hotkeys.showAll} icon={<ExpandOutlined />} />
      </Tooltip>
      <MinimapToggleButton
        open={minimapOpen}
        shortcutHint={hint('鹰眼小地图') || 'M'}
        onToggle={() => editor.dispatchEvent(EditorEvent.TOGGLE_MINIMAP, new EditorEvent('update'))}
      />
    </div>
  )
}
