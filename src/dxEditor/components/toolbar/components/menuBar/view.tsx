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
      overlayStyle={{ minWidth: '188px' }}
      overlayInnerStyle={{ padding: '4px' }}
      arrow={false}
      content={menus?.map((menu, index) => {
        return menu.type === 'divider' ?
          <Divider className='my-2px' key={index} /> :
          <button type="button" key={index} disabled={menu.disabled}
            className='w-100% flex items-center text-left hover:bg-#f5f5f5 p-6px rounded-6px border-0 bg-transparent' onClick={() => {
            menu.action()
            editor?.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
            setOpen(false);
          }} style={{ cursor: menu.disabled ? 'not-allowed' : 'pointer' }}>
            {menu.isShow() ? <menu.icon style={{ fill: menu.disabled ? '#ccc' : '#000' }} /> : <div className='w-16px h-16px' />}
            <span className='text-12px ml-14px flex-1' style={{ color: menu.disabled ? '#ccc' : '#000' }}>{menu.name}</span>
            <span aria-hidden="true" className="dx-key-hint">{hint(menu.name)}</span>
          </button>
      })}>
      <Button type="text">视图</Button>
    </Popover>
  )
}

export default View
