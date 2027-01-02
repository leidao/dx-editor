import globalConfig from '@/dxEditor/config'
import { Divider } from 'antd'
import { useContext, useEffect, useReducer } from 'react'
import { EditorEvent } from '@/dxEditor/event'
import EditorContext from '@/dxEditor/context'
import { useShortcutHint } from '../../useShortcuts'
import 适合窗口 from '@/dxEditor/components/toolbar/icons/适合窗口.svg?react'
import { CheckOutlined } from '../../icons/check-outlined'
import { getPreviewBoundsLimit, setPreviewBoundsLimit } from '@/monitor/preview/preferences'
import { getSmartSnapEnabled, setSmartSnapEnabled, subscribeSmartSnapEnabled } from '@/dxEditor/smartSnapPrefs'
import { useDesktopOverlayViewport } from '@/shared/overlays/useDesktopOverlayViewport'

type ViewItem =
  | { type: 'divider' }
  | { name: string; testId?: string; icon: React.ComponentType; isShow: () => boolean; action: () => void }

export function ViewMenuPanel({ onDone }: { onDone: () => void }) {
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)
  const isDesktop = useDesktopOverlayViewport()
  const [, forceUpdate] = useReducer(v => v + 1, 0)

  useEffect(() => {
    if (!editor) return
    editor.addEventListener(EditorEvent.VIEW_CHANGE, forceUpdate)
    const unsubSnap = subscribeSmartSnapEnabled(forceUpdate)
    return () => {
      editor.removeEventListener(EditorEvent.VIEW_CHANGE, forceUpdate)
      unsubSnap()
    }
  }, [editor])

  if (!editor) return null

  const menus: ViewItem[] = [
    {
      name: '适合窗口',
      icon: 适合窗口,
      isShow: () => true,
      action: editor.keyboard.hotkeys.showAll
    },
    { type: 'divider' },
    {
      name: '显示标尺',
      icon: CheckOutlined,
      isShow: () => editor.ruler.visible,
      action: () => {
        editor.ruler.visible = !editor.ruler.visible
        editor.sky.render()
      }
    },
    {
      name: '显示网格',
      icon: CheckOutlined,
      isShow: () => editor.grid.visible,
      action: () => {
        editor.grid.visible = !editor.grid.visible
        editor.ground.render()
      }
    },
    {
      name: '十字光标',
      icon: CheckOutlined,
      isShow: () => globalConfig.guidelineVisible,
      action: () => {
        globalConfig.guidelineVisible = !globalConfig.guidelineVisible
        editor.sky.render()
      }
    },
    {
      name: '平行连线分离',
      icon: CheckOutlined,
      isShow: () => editor.getRoutingConfig().separateParallelConnectors,
      action: () => {
        const current = editor.getRoutingConfig().separateParallelConnectors
        editor.setRoutingConfig({ separateParallelConnectors: !current })
      }
    },
    {
      name: '智能对齐参考线',
      testId: 'view-toggle-smart-snap',
      icon: CheckOutlined,
      isShow: () => getSmartSnapEnabled(),
      action: () => {
        setSmartSnapEnabled(!getSmartSnapEnabled())
      }
    },
    {
      name: '预览视野限位',
      icon: CheckOutlined,
      isShow: () => getPreviewBoundsLimit(),
      action: () => {
        setPreviewBoundsLimit(!getPreviewBoundsLimit())
      }
    },
    ...(isDesktop
      ? ([
          { type: 'divider' as const },
          {
            name: '鹰眼小地图',
            testId: 'view-toggle-minimap',
            icon: CheckOutlined,
            isShow: () => Boolean((editor as unknown as { __minimapOpen?: boolean }).__minimapOpen),
            action: () => {
              editor.dispatchEvent(EditorEvent.TOGGLE_MINIMAP, new EditorEvent('update'))
            }
          },
          {
            name: '临时批注',
            testId: 'view-toggle-ink-markup',
            icon: CheckOutlined,
            isShow: () => Boolean((editor as unknown as { __inkActive?: boolean }).__inkActive),
            action: () => {
              editor.dispatchEvent(EditorEvent.TOGGLE_INK_MARKUP, new EditorEvent('update'))
            }
          }
        ] as ViewItem[])
      : [])
  ]

  return (
    <div className="dx-menu-list">
      {menus.map((menu, index) =>
        'type' in menu ? (
          <Divider className="dx-menu-divider" key={index} />
        ) : (
          <button
            type="button"
            key={menu.name}
            data-testid={menu.testId}
            className="dx-menu-item"
            onClick={() => {
              menu.action()
              editor.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
              onDone()
            }}
          >
            {menu.isShow() ? (
              <span className="dx-menu-icon" aria-hidden="true"><menu.icon /></span>
            ) : (
              <span className="dx-menu-icon-spacer" aria-hidden="true" />
            )}
            <span className="dx-menu-label">{menu.name}</span>
            <span aria-hidden="true" className="dx-key-hint">{hint(menu.name)}</span>
          </button>
        )
      )}
    </div>
  )
}

export default ViewMenuPanel
