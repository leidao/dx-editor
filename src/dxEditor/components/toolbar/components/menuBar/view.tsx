/*
 * @Description: 视图
 * @Author: ldx
 * @Date: 2023-12-21 11:13:40
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-05 16:15:39
 */
import globalConfig from '@/dxEditor/config'
import { Button, Divider, Popover } from 'antd'
import { useCommandMenu, useShortcutHint } from '../../useShortcuts'
import { useContext, useEffect, useState } from 'react'

import { EditorEvent } from '@/dxEditor/event'
import EditorContext from '@/dxEditor/context'

import 适合窗口 from '@/dxEditor/components/toolbar/icons/适合窗口.svg?react'
import { CheckOutlined } from '../../icons/check-outlined'
import { getPreviewBoundsLimit, setPreviewBoundsLimit } from '@/monitor/preview/preferences'

const View = () => {
  const [open, setOpen] = useCommandMenu()
  const [menus, setMenus] = useState<any[]>([])
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)

  useEffect(() => {
    if (!editor) return
    const menus = [
      {
        name: '适合窗口',
        icon: 适合窗口,
        isShow: () => true,
        action: editor.keybord.hotkeys.showAll
      },
      {
        type: 'divider',
      },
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
        name: '预览视野限位',
        icon: CheckOutlined,
        isShow: () => getPreviewBoundsLimit(),
        action: () => {
          setPreviewBoundsLimit(!getPreviewBoundsLimit())
        }
      },
    ];
    setMenus(menus)
  }, [editor])


  return (
    <Popover
      trigger="click"
      open={open}
      onOpenChange={(newOpen) => setOpen(newOpen)}
      placement="bottomLeft"
      overlayClassName="dx-menu-popover"
      arrow={false}
      content={menus?.map((menu, index) => {
        return menu.type === 'divider' ?
          <Divider className="dx-menu-divider" key={index} /> :
          <button type="button" key={index} disabled={menu.disabled}
            className="dx-menu-item" onClick={() => {
            menu.action()
            editor?.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
            setOpen(false)
          }}>
            {menu.isShow() ? <menu.icon /> : <span className="dx-menu-icon-spacer" aria-hidden="true" />}
            <span className="dx-menu-label">{menu.name}</span>
            <span aria-hidden="true" className="dx-key-hint">{hint(menu.name)}</span>
          </button>
      })}>
      <Button type="text">视图</Button>
    </Popover>
  )
}

export default View
