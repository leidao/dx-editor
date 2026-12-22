/*
 * @Description: 工具按钮
 * @Author: ldx
 * @Date: 2023-12-21 11:13:40
 * @LastEditors: ldx
 * @LastEditTime: 2024-11-04 15:15:26
 */

import { Button, App as AntApp, Tooltip } from 'antd'
import { useContext, useEffect, useState } from 'react'
import { useShortcutHint } from '../../useShortcuts'
import EditorContext from '@/dxEditor/context'

import 新建 from '@/dxEditor/components/toolbar/icons/新建.svg?react'
import 保存 from '@/dxEditor/components/toolbar/icons/保存.svg?react'
import 撤销 from '@/dxEditor/components/toolbar/icons/撤销.svg?react'
import 重做 from '@/dxEditor/components/toolbar/icons/重做.svg?react'
import 复制 from '@/dxEditor/components/toolbar/icons/复制.svg?react'
import 剪切 from '@/dxEditor/components/toolbar/icons/剪切.svg?react'
import 粘贴 from '@/dxEditor/components/toolbar/icons/粘贴.svg?react'
import 删除 from '@/dxEditor/components/toolbar/icons/删除.svg?react'
import 查找 from '@/dxEditor/components/toolbar/icons/查找.svg?react'
import 放大 from '@/dxEditor/components/toolbar/icons/放大.svg?react'
import 缩小 from '@/dxEditor/components/toolbar/icons/缩小.svg?react'
import 适合窗口 from '@/dxEditor/components/toolbar/icons/适合窗口.svg?react'
import 逆时针旋转90度 from '@/dxEditor/components/toolbar/icons/逆时针旋转90度.svg?react'
import 顺时针旋转90度 from '@/dxEditor/components/toolbar/icons/顺时针旋转90度.svg?react'
import 水平翻转 from '@/dxEditor/components/toolbar/icons/水平翻转.svg?react'
import 垂直翻转 from '@/dxEditor/components/toolbar/icons/垂直翻转.svg?react'
import 左对齐 from '@/dxEditor/components/toolbar/icons/左对齐.svg?react'
import 右对齐 from '@/dxEditor/components/toolbar/icons/右对齐.svg?react'
import 顶对齐 from '@/dxEditor/components/toolbar/icons/顶对齐.svg?react'
import 底对齐 from '@/dxEditor/components/toolbar/icons/底对齐.svg?react'
import 水平居中对齐 from '@/dxEditor/components/toolbar/icons/水平居中对齐.svg?react'
import 垂直居中对齐 from '@/dxEditor/components/toolbar/icons/垂直居中对齐.svg?react'
import 水平等距分布 from '@/dxEditor/components/toolbar/icons/水平等距分布.svg?react'
import 垂直等距分布 from '@/dxEditor/components/toolbar/icons/垂直等距分布.svg?react'
import 拖拽 from '@/dxEditor/components/toolbar/icons/拖拽.svg?react'
import 选择 from '@/dxEditor/components/toolbar/icons/选择.svg?react'
import 导线 from '@/dxEditor/components/toolbar/icons/导线.svg?react'
import 母线 from '@/dxEditor/components/toolbar/icons/母线.svg?react'
import 按钮 from '@/dxEditor/components/toolbar/icons/按钮.svg?react'

import ToolDrawWire from '@/dxEditor/tools/drawWire'
import ToolBase from '@/dxEditor/tools/toolBase'
import ToolDragCanvas from '@/dxEditor/tools/dragCanvas'
import ToolOperationGraph from '@/dxEditor/tools/operationGraph'
import ToolDrawBusbar from '@/dxEditor/tools/drawBusbar'
import ToolDrawBtn from '@/dxEditor/tools/drawBtn'
import ToolPasteGraph from '@/dxEditor/tools/pasteGraph'
import { EditorEvent } from '@/dxEditor/event'
import { degToRad } from '@/dxCanvas'
import { drawingTools, startPlacement } from '../../drawingTools'
import { TableInsert } from '../../../TablePicker'
import EditHistory from '../../EditHistory'
import ToolPlaceBay from '@/dxEditor/tools/placeBay'
import ToolPlaceJunction from '@/dxEditor/tools/placeJunction'
import 连接点 from '../../icons/连接点.svg?react'

type Tool = {
  name: string
  icon: any
  keyboard?: string | string[],
  instance?: ToolBase
  disabled?: boolean
  action: () => void
}
const ToolBtn = () => {
  const { message } = AntApp.useApp()
  const [selectedName, setSelectedName] = useState('')
  const [tools, setTools] = useState<Array<Tool[]>>([])
  const editor = useContext(EditorContext)
  const hint = useShortcutHint(editor)

  useEffect(() => {
    if (!editor) return

    const tools: Array<Tool[]> = [
      [
        {
          name: '新建',
          icon: 新建,
          action: async () => {
            if (!await editor.documentSession.confirmDiscard()) return
            editor.importJson({ children: [] })
          }
        },
        {
          name: '保存',
          icon: 保存,
          keyboard: 'ctrl+s',
          action: () => editor.dispatchEvent(EditorEvent.SAVE, new EditorEvent('save'))
        }
      ],
      [
        {
          name: '撤销',
          icon: 撤销,
          keyboard: 'ctrl+z',
          disabled: true,
          action: editor.history.undo
        },
        {
          name: '重做',
          icon: 重做,
          keyboard: ['ctrl+shift+z', 'ctrl+y'],
          disabled: true,
          action: editor.history.redo
        },
        {
          name: '复制',
          icon: 复制,
          keyboard: 'ctrl+c',
          disabled: true,
          action: editor.keybord.hotkeys.copy
        },
        {
          name: '剪切',
          icon: 剪切,
          keyboard: 'ctrl+x',
          disabled: true,
          action: editor.keybord.hotkeys.cut
        },
        {
          name: '粘贴',
          icon: 粘贴,
          keyboard: 'ctrl+v',
          disabled: true,
          instance: new ToolPasteGraph(editor),
          action: () => {
            if (editor.pasteData.children.length === 0) return
            editor.tool.setActiveTool('pasteGraph')
          }
        },
        {
          name: '删除',
          icon: 删除,
          disabled: true,
          keyboard: ['delete', 'backspace'],
          action: editor.keybord.hotkeys.deleteSelected
        }
      ],
      [
        {
          name: '查找',
          icon: 查找,
          keyboard: ['ctrl+f', 'ctrl+k'],
          // disabled:true,
          action: () => editor.dispatchEvent(EditorEvent.FIND, new EditorEvent('find'))
        },
        {
          name: '放大',
          icon: 放大,
          keyboard: 'ctrl+=',
          action: editor.keybord.hotkeys.zoomIn
        },
        {
          name: '缩小',
          icon: 缩小,
          keyboard: 'ctrl+-',
          action: editor.keybord.hotkeys.zoomOut
        },
        {
          name: '适合窗口',
          icon: 适合窗口,
          keyboard: 'ctrl+1',
          action: editor.keybord.hotkeys.showAll
        },
      ],
      [
        {
          name: '逆时针旋转90度',
          icon: 逆时针旋转90度,
          keyboard: 'ctrl+arrowleft',
          disabled: true,
          action: () => editor.keybord.hotkeys.rotate(degToRad(-90))
        },
        {
          name: '顺时针旋转90度',
          icon: 顺时针旋转90度,
          keyboard: 'ctrl+arrowright',
          disabled: true,
          action: () => editor.keybord.hotkeys.rotate(degToRad(90))
        },
        {
          name: '水平翻转',
          icon: 水平翻转,
          keyboard: 'x',
          disabled: true,
          action: () => editor.keybord.hotkeys.flip('x')
        },
        {
          name: '垂直翻转',
          icon: 垂直翻转,
          keyboard: 'y',
          disabled: true,
          action: () => editor.keybord.hotkeys.flip('y')
        },
        {
          name: '左对齐',
          icon: 左对齐,
          keyboard: 'ctrl+shift+l',
          disabled: true,
          action: editor.keybord.hotkeys.alignLeft
        },
        {
          name: '右对齐',
          icon: 右对齐,
          keyboard: 'ctrl+shift+r',
          disabled: true,
          action: editor.keybord.hotkeys.alignRight
        },
        {
          name: '顶对齐',
          icon: 顶对齐,
          keyboard: 'ctrl+shift+t',
          disabled: true,
          action: editor.keybord.hotkeys.alignTop
        },
        {
          name: '底对齐',
          icon: 底对齐,
          keyboard: 'ctrl+shift+b',
          disabled: true,
          action: editor.keybord.hotkeys.alignBottom
        },
        {
          name: '水平居中对齐',
          icon: 水平居中对齐,
          keyboard: 'ctrl+shift+h',
          disabled: true,
          action: editor.keybord.hotkeys.horizontalCenter
        },
        {
          name: '垂直居中对齐',
          icon: 垂直居中对齐,
          keyboard: 'ctrl+shift+e',
          disabled: true,
          action: editor.keybord.hotkeys.verticalCenter
        },
        {
          name: '水平等距分布',
          icon: 水平等距分布,
          keyboard: 'ctrl+alt+h',
          disabled: true,
          action: editor.keybord.hotkeys.horizontalEquidistance
        },
        {
          name: '垂直等距分布',
          icon: 垂直等距分布,
          keyboard: 'ctrl+alt+e',
          disabled: true,
          action: editor.keybord.hotkeys.verticalEquidistance
        },
      ],
      [
        {
          name: '选择',
          icon: 选择,
          keyboard: 'a',
          instance: new ToolOperationGraph(editor),
          action: () => {
            editor.tool.setActiveTool('operationGraph')
          }
        },
        {
          name: '拖拽',
          icon: 拖拽,
          keyboard: 'h',
          instance: new ToolDragCanvas(editor),
          action: () => {
            editor.tool.setActiveTool('dragCanvas')
          }
        },
        {
          name: '导线',
          icon: 导线,
          keyboard: 'l',
          instance: new ToolDrawWire(editor),
          action: () => {
            editor.tool.setActiveTool('drawWire')
          }
        },
        {
          name: '母线',
          icon: 母线,
          keyboard: 'm',
          instance: new ToolDrawBusbar(editor),
          action: () => {
            editor.tool.setActiveTool('drawBusbar')
          }
        },
        {
          name: '连接点',
          icon: 连接点,
          instance: new ToolPlaceJunction(editor),
          action: () => editor.tool.setActiveTool('placeJunction')
        },
        {
          name: '按钮',
          icon: 按钮,
          keyboard: 'b',
          instance: new ToolDrawBtn(editor),
          action: () => {
            editor.tool.setActiveTool('drawBtn')
          }
        },
        ...drawingTools.map(item => ({
          name: item.name, icon: item.icon, keyboard: item.keyboard,
          instance: item.instance(editor), action: () => startPlacement(editor, item.type)
        }))
      ],
    ]
    tools.flat().forEach(tool => {
      tool.instance && editor.tool.register(tool.instance)
      tool.keyboard && editor.keybord.register({
        keyboard: tool.keyboard,
        name: tool.name,
        action: tool.action
      })
    })
    editor.tool.register(new ToolPlaceBay(editor))
    editor.tool.setSelectedName = setSelectedName
    editor.tool.setActiveTool('operationGraph')
    setTools(tools)
    // 存储栈发生变化
    const historyChange = () => {
      const { undoName: undoCmd, redoName: redoCmd } = editor.history
      const 撤销 = tools.flat().find(tool => tool.name === '撤销')
      撤销 && (撤销.disabled = !undoCmd)
      const 重做 = tools.flat().find(tool => tool.name === '重做')
      重做 && (重做.disabled = !redoCmd)
      setTools(tools.slice())
    }
    const paste = (event: EditorEvent) => {
      editor.pastetype = event.type
      const 粘贴 = tools.flat().find(tool => tool.name === '粘贴')
      粘贴 && (粘贴.disabled = !(editor.pasteData.children.length > 0))
      setTools(tools.slice())
    }
    const selectChange = () => {
      // 元素选中发生变化
      const 复制 = tools.flat().find(tool => tool.name === '复制')
      复制 && (复制.disabled = !(editor.selector.list.length > 0))
      const 剪切 = tools.flat().find(tool => tool.name === '剪切')
      剪切 && (剪切.disabled = !(editor.selector.list.length > 0))
      const 删除 = tools.flat().find(tool => tool.name === '删除')
      删除 && (删除.disabled = !(editor.selector.list.length > 0))
      const 逆时针旋转90度 = tools.flat().find(tool => tool.name === '逆时针旋转90度')
      逆时针旋转90度 && (逆时针旋转90度.disabled = !(editor.selector.list.length > 0))
      const 顺时针旋转90度 = tools.flat().find(tool => tool.name === '顺时针旋转90度')
      顺时针旋转90度 && (顺时针旋转90度.disabled = !(editor.selector.list.length > 0))
      const 水平翻转 = tools.flat().find(tool => tool.name === '水平翻转')
      水平翻转 && (水平翻转.disabled = !(editor.selector.list.length > 0))
      const 垂直翻转 = tools.flat().find(tool => tool.name === '垂直翻转')
      垂直翻转 && (垂直翻转.disabled = !(editor.selector.list.length > 0))
      const 左对齐 = tools.flat().find(tool => tool.name === '左对齐')
      左对齐 && (左对齐.disabled = !(editor.selector.list.length > 1))
      const 右对齐 = tools.flat().find(tool => tool.name === '右对齐')
      右对齐 && (右对齐.disabled = !(editor.selector.list.length > 1))
      const 顶对齐 = tools.flat().find(tool => tool.name === '顶对齐')
      顶对齐 && (顶对齐.disabled = !(editor.selector.list.length > 1))
      const 底对齐 = tools.flat().find(tool => tool.name === '底对齐')
      底对齐 && (底对齐.disabled = !(editor.selector.list.length > 1))
      const 水平居中对齐 = tools.flat().find(tool => tool.name === '水平居中对齐')
      水平居中对齐 && (水平居中对齐.disabled = !(editor.selector.list.length > 1))
      const 垂直居中对齐 = tools.flat().find(tool => tool.name === '垂直居中对齐')
      垂直居中对齐 && (垂直居中对齐.disabled = !(editor.selector.list.length > 1))
      const 水平等距分布 = tools.flat().find(tool => tool.name === '水平等距分布')
      水平等距分布 && (水平等距分布.disabled = !(editor.selector.list.length > 1))
      const 垂直等距分布 = tools.flat().find(tool => tool.name === '垂直等距分布')
      垂直等距分布 && (垂直等距分布.disabled = !(editor.selector.list.length > 1))
      setTools(tools.slice())
    }
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, historyChange)
    editor.addEventListener(EditorEvent.VIEW_CHANGE, historyChange)
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, selectChange)
    editor.addEventListener(EditorEvent.PASTE_CHANGE, paste)
    return () => {
      editor.tool.setSelectedName = undefined
      editor.tool.unRegister('placeBay')
      tools.flat().forEach(tool => {
        tool.instance && editor.tool.unRegister(tool.instance.type)
        tool.keyboard && editor.keybord.unRegister(tool.name)
      })

      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, historyChange)
      editor.removeEventListener(EditorEvent.VIEW_CHANGE, historyChange)
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, selectChange)
      editor.removeEventListener(EditorEvent.PASTE_CHANGE, paste)
    }
  }, [editor])


  const byName = new Map(tools.flat().map(tool => [tool.name, tool]))
  const groups = {
    history: ['撤销', '重做'],
    pointer: ['选择', '拖拽'],
    electric: ['导线', '母线', '连接点'],
    drawing: drawingTools.map(item => item.name),
    edit: ['复制', '粘贴', '删除'],
    arrange: ['顺时针旋转90度', '水平翻转', '左对齐', '水平居中对齐', '水平等距分布'],
    find: ['查找']
  }
  const labels = [...groups.pointer, ...groups.electric]
  return <div className="dx-tool-buttons" role="toolbar" aria-label="绘图工具">
    {Object.entries(groups).map(([id, group]) => <div key={id} className={'dx-tool-cluster dx-tools-' + id}>
      {group.map(name => {
        const tool = byName.get(name)
        if (!tool) return null
        if (name === '表格' && editor) return <TableInsert key={name} editor={editor}>
          <Button id="dx-insert-table" type="text" aria-label={name} title={name + ' ' + hint(name)}
            aria-haspopup="grid" aria-pressed={selectedName === 'drawTable'} icon={<tool.icon />} />
        </TableInsert>
        const detail = name === '撤销' ? editor?.history.undoName : name === '重做'
          ? editor?.history.redoName : name === '图片' ? 'SVG、PNG、JPEG、WebP' : ''
        return <Tooltip key={name} placement="bottom" title={[[name,detail].filter(Boolean).join(' · '), hint(name)].filter(Boolean).join(' ')} arrow={false} mouseEnterDelay={0.5}>
          <Button disabled={tool.disabled} type="text" aria-label={name} onClick={tool.action}
            aria-pressed={tool.instance ? tool.instance.type === selectedName : undefined}
            icon={<tool.icon style={{ fill: 'currentColor' }} />}>
            {labels.includes(name) && <span className="dx-tool-caption">{name === '拖拽' ? '平移' : name}</span>}
          </Button>
        </Tooltip>
      })}
      {id === 'history' && editor && <EditHistory history={editor.history} />}
    </div>)}
    <input hidden id="dx-drawing-image" type="file" accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
      onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (!file) return
        if (file.size > 2 * 1024 * 1024) message.error('请选择不超过 2 MB 的图片')
        else if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') {
          editor?.tool.setActiveTool('addPic', { src: URL.createObjectURL(file), name: file.name.replace(/\.svg$/i, '') })
        } else editor?.tool.setActiveTool('addPic', file)
      }} />
  </div>
}

export default ToolBtn
