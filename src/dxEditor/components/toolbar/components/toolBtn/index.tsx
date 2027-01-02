import { Button, Divider, Popover, App as AntApp, Tooltip } from 'antd'
import { EllipsisOutlined } from '@ant-design/icons'
import { useContext, useEffect, useState } from 'react'
import { useCommandMenu, useShortcutHint } from '../../useShortcuts'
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
import 移到顶层 from '@/dxEditor/components/toolbar/icons/移到顶层.svg?react'
import 移到底层 from '@/dxEditor/components/toolbar/icons/移到底层.svg?react'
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
import { degToRad } from '@dx/canvas'
import { drawingTools, startPlacement } from '../../drawingTools'
import { TableInsert } from '../../../TablePicker'
import ToolPlaceBay from '@/dxEditor/tools/placeBay'
import ToolPlaceJunction from '@/dxEditor/tools/placeJunction'
import 连接点 from '../../icons/连接点.svg?react'
import 钢笔 from '../../icons/钢笔.svg?react'
import { useDesktopOverlayViewport } from '@/shared/overlays/useDesktopOverlayViewport'

type Tool = {
  name: string
  icon: React.ComponentType<{ className?: string }>
  keyboard?: string | string[]
  instance?: ToolBase
  disabled?: boolean
  action: () => void
}

const SECONDARY_DRAWING_TYPES = new Set(['drawStraight', 'drawCircle', 'drawArc', 'drawCurve', 'drawBtn', 'addPic'])

const ToolBtn = () => {
  const { message } = AntApp.useApp()
  const [selectedName, setSelectedName] = useState('')
  const [tools, setTools] = useState<Array<Tool[]>>([])
  const [moreOpen, setMoreOpen] = useCommandMenu()
  const isDesktop = useDesktopOverlayViewport()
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
          action: () => { editor.keyboard.hotkeys.copy() }
        },
        {
          name: '剪切',
          icon: 剪切,
          keyboard: 'ctrl+x',
          disabled: true,
          action: editor.keyboard.hotkeys.cut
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
          action: editor.keyboard.hotkeys.deleteSelected
        }
      ],
      [
        {
          name: '查找',
          icon: 查找,
          keyboard: ['ctrl+f', 'ctrl+k'],
          action: () => editor.dispatchEvent(EditorEvent.FIND, new EditorEvent('find'))
        },
        {
          name: '放大',
          icon: 放大,
          keyboard: 'ctrl+=',
          action: editor.keyboard.hotkeys.zoomIn
        },
        {
          name: '缩小',
          icon: 缩小,
          keyboard: 'ctrl+-',
          action: editor.keyboard.hotkeys.zoomOut
        },
        {
          name: '适合窗口',
          icon: 适合窗口,
          keyboard: 'ctrl+1',
          action: editor.keyboard.hotkeys.showAll
        }
      ],
      [
        {
          name: '逆时针旋转90度',
          icon: 逆时针旋转90度,
          keyboard: 'ctrl+arrowleft',
          disabled: true,
          action: () => editor.keyboard.hotkeys.rotate(degToRad(-90))
        },
        {
          name: '顺时针旋转90度',
          icon: 顺时针旋转90度,
          keyboard: 'ctrl+arrowright',
          disabled: true,
          action: () => editor.keyboard.hotkeys.rotate(degToRad(90))
        },
        {
          name: '水平翻转',
          icon: 水平翻转,
          keyboard: 'x',
          disabled: true,
          action: () => editor.keyboard.hotkeys.flip('x')
        },
        {
          name: '垂直翻转',
          icon: 垂直翻转,
          keyboard: 'y',
          disabled: true,
          action: () => editor.keyboard.hotkeys.flip('y')
        },
        {
          name: '左对齐',
          icon: 左对齐,
          keyboard: 'ctrl+shift+l',
          disabled: true,
          action: editor.keyboard.hotkeys.alignLeft
        },
        {
          name: '右对齐',
          icon: 右对齐,
          keyboard: 'ctrl+shift+r',
          disabled: true,
          action: editor.keyboard.hotkeys.alignRight
        },
        {
          name: '顶对齐',
          icon: 顶对齐,
          keyboard: 'ctrl+shift+t',
          disabled: true,
          action: editor.keyboard.hotkeys.alignTop
        },
        {
          name: '底对齐',
          icon: 底对齐,
          keyboard: 'ctrl+shift+b',
          disabled: true,
          action: editor.keyboard.hotkeys.alignBottom
        },
        {
          name: '水平居中对齐',
          icon: 水平居中对齐,
          keyboard: 'ctrl+shift+h',
          disabled: true,
          action: editor.keyboard.hotkeys.horizontalCenter
        },
        {
          name: '垂直居中对齐',
          icon: 垂直居中对齐,
          keyboard: 'ctrl+shift+e',
          disabled: true,
          action: editor.keyboard.hotkeys.verticalCenter
        },
        {
          name: '水平等距分布',
          icon: 水平等距分布,
          keyboard: 'ctrl+alt+h',
          disabled: true,
          action: editor.keyboard.hotkeys.horizontalEquidistance
        },
        {
          name: '垂直等距分布',
          icon: 垂直等距分布,
          keyboard: 'ctrl+alt+e',
          disabled: true,
          action: editor.keyboard.hotkeys.verticalEquidistance
        },
        {
          name: '移到顶层',
          icon: 移到顶层,
          disabled: true,
          action: () => editor.moveSelectionToEdge('top')
        },
        {
          name: '移到底层',
          icon: 移到底层,
          disabled: true,
          action: () => editor.moveSelectionToEdge('bottom')
        }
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
          keyboard: 'shift+b',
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
          name: item.name,
          icon: item.icon,
          keyboard: item.keyboard,
          instance: item.instance(editor),
          action: () => startPlacement(editor, item.type)
        }))
      ]
    ]

    tools.flat().forEach(tool => {
      if (tool.instance) editor.tool.register(tool.instance)
      if (tool.keyboard) {
        editor.keyboard.register({
          keyboard: tool.keyboard,
          name: tool.name,
          action: tool.action
        })
      }
    })
    editor.tool.register(new ToolPlaceBay(editor))
    editor.keyboard.register({
      name: '制作自定义图元',
      keyboard: 'ctrl+alt+k',
      action: () => {
        editor.dispatchEvent(
          EditorEvent.MAKE_SYMBOL,
          new EditorEvent('makeSymbol', { makerSource: 'shortcut' })
        )
      }
    })
    editor.tool.setSelectedName = setSelectedName
    editor.tool.setActiveTool('operationGraph')
    setTools(tools)

    const historyChange = () => {
      const { undoName: undoCmd, redoName: redoCmd } = editor.history
      const all = tools.flat()
      const undoTool = all.find(tool => tool.name === '撤销')
      if (undoTool) undoTool.disabled = !undoCmd
      const redoTool = all.find(tool => tool.name === '重做')
      if (redoTool) redoTool.disabled = !redoCmd
      setTools(tools.slice())
    }
    const paste = (event: EditorEvent) => {
      editor.pastetype = event.type
      const pasteTool = tools.flat().find(tool => tool.name === '粘贴')
      if (pasteTool) pasteTool.disabled = !(editor.pasteData.children.length > 0)
      setTools(tools.slice())
    }
    const selectChange = () => {
      const all = tools.flat()
      const count = editor.selector.list.length
      const singleNames = ['复制', '剪切', '删除', '逆时针旋转90度', '顺时针旋转90度', '水平翻转', '垂直翻转', '移到顶层', '移到底层']
      const multiNames = ['左对齐', '右对齐', '顶对齐', '底对齐', '水平居中对齐', '垂直居中对齐', '水平等距分布', '垂直等距分布']
      for (const n of singleNames) {
        const t = all.find(item => item.name === n)
        if (t) t.disabled = !(count > 0)
      }
      for (const n of multiNames) {
        const t = all.find(item => item.name === n)
        if (t) t.disabled = !(count > 1)
      }
      setTools(tools.slice())
    }

    historyChange()
    selectChange()
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, historyChange)
    editor.addEventListener(EditorEvent.VIEW_CHANGE, historyChange)
    editor.addEventListener(EditorEvent.SELECTION_CHANGE, selectChange)
    editor.addEventListener(EditorEvent.PASTE_CHANGE, paste)
    return () => {
      editor.tool.setSelectedName = undefined
      editor.tool.unRegister('placeBay')
      editor.keyboard.unRegister('制作自定义图元')
      tools.flat().forEach(tool => {
        if (tool.instance) editor.tool.unRegister(tool.instance.type)
        if (tool.keyboard) editor.keyboard.unRegister(tool.name)
      })
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, historyChange)
      editor.removeEventListener(EditorEvent.VIEW_CHANGE, historyChange)
      editor.removeEventListener(EditorEvent.SELECTION_CHANGE, selectChange)
      editor.removeEventListener(EditorEvent.PASTE_CHANGE, paste)
    }
  }, [editor])

  const byName = new Map(tools.flat().map(tool => [tool.name, tool]))

  const primaryGroups = {
    pointer: ['选择', '拖拽'],
    electric: ['导线', '母线', '连接点'],
    drawing: ['矩形', '椭圆', '文本', '表格'],
    quick: ['粘贴', '查找']
  }

  const moreShapeNames = ['直线', '圆', '圆弧', '曲线', '图片', '按钮']
  const moreTransformNames = ['复制', '剪切', '删除', '逆时针旋转90度', '顺时针旋转90度', '水平翻转', '垂直翻转']
  const moreAlignNames = ['左对齐', '水平居中对齐', '右对齐', '顶对齐', '垂直居中对齐', '底对齐', '水平等距分布', '垂直等距分布', '移到顶层', '移到底层']

  const labeledNames = new Set(['选择', '导线', '母线'])
  const secondaryActive = SECONDARY_DRAWING_TYPES.has(selectedName)

  const renderMoreButton = (name: string) => {
    const tool = byName.get(name)
    if (!tool) return null
    const active = Boolean(tool.instance && tool.instance.type === selectedName)
    return (
      <button
        key={name}
        type="button"
        disabled={tool.disabled}
        aria-label={name}
        aria-pressed={tool.instance ? active : undefined}
        className={'dx-more-tool-btn' + (active ? ' is-active' : '')}
        title={[name, hint(name)].filter(Boolean).join(' ')}
        onClick={() => {
          tool.action()
          setMoreOpen(false)
        }}
      >
        <tool.icon className="dx-tool-icon" />
        <span>{name}</span>
      </button>
    )
  }

  return (
    <div className="dx-tool-buttons" role="toolbar" aria-label="绘图工具">
      {Object.entries(primaryGroups).map(([id, group]) => (
        <div key={id} className={'dx-tool-cluster dx-tools-' + id}>
          {group.map(name => {
            const tool = byName.get(name)
            if (!tool) return null
            if (name === '表格' && editor) {
              return (
                <TableInsert key={name} editor={editor}>
                  <Button
                    id="dx-insert-table"
                    type="text"
                    aria-label={name}
                    title={[name, hint(name)].filter(Boolean).join(' ')}
                    aria-haspopup="grid"
                    aria-pressed={selectedName === 'drawTable'}
                    icon={<tool.icon />}
                  />
                </TableInsert>
              )
            }
            const detail = name === '图片' ? 'SVG、PNG、JPEG、WebP' : ''
            return (
              <Tooltip
                key={name}
                placement="top"
                title={[[name, detail].filter(Boolean).join(' · '), hint(name)].filter(Boolean).join(' ')}
                arrow={false}
                mouseEnterDelay={0.5}
              >
                <Button
                  disabled={tool.disabled}
                  type="text"
                  aria-label={name}
                  onClick={tool.action}
                  aria-pressed={tool.instance ? tool.instance.type === selectedName : undefined}
                  icon={<tool.icon className="dx-tool-icon" />}
                >
                  {labeledNames.has(name) && <span className="dx-tool-caption">{name}</span>}
                  {name === '查找' && <kbd className="dx-dock-kbd" aria-hidden="true">⌘K</kbd>}
                </Button>
              </Tooltip>
            )
          })}
          {id === 'drawing' && (
            <Popover
              trigger="click"
              open={moreOpen}
              onOpenChange={setMoreOpen}
              placement="top"
              overlayClassName="dx-more-tools-popover"
              arrow={false}
              transitionName=""
              content={
                <div className="dx-more-tools" role="group" aria-label="扩展绘图与对齐工具">
                  <div className="dx-more-section-title">扩展图形</div>
                  <div className="dx-more-grid is-cols-2">
                    {moreShapeNames.map(renderMoreButton)}
                  </div>
                  <Divider className="dx-menu-divider" />
                  <div className="dx-more-section-title">编辑与旋转翻转</div>
                  <div className="dx-more-grid is-cols-2">
                    {moreTransformNames.map(renderMoreButton)}
                  </div>
                  <Divider className="dx-menu-divider" />
                  <div className="dx-more-section-title">对齐、分布与层级</div>
                  <div className="dx-more-grid is-cols-2">
                    {moreAlignNames.map(renderMoreButton)}
                  </div>
                  {isDesktop && editor && (
                    <>
                      <Divider className="dx-menu-divider" />
                      <div className="dx-more-grid is-cols-2">
                        <button
                          type="button"
                          aria-label="临时批注"
                          data-testid="dock-more-ink-markup"
                          className={
                            'dx-more-tool-btn' +
                            ((editor as unknown as { __inkActive?: boolean }).__inkActive ? ' is-active' : '')
                          }
                          onClick={() => {
                            editor.dispatchEvent(EditorEvent.TOGGLE_INK_MARKUP, new EditorEvent('update'))
                            setMoreOpen(false)
                          }}
                        >
                          <钢笔 className="dx-tool-icon" />
                          <span>临时批注</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              }
            >
              <Button
                type="text"
                aria-label="更多工具"
                aria-expanded={moreOpen}
                aria-pressed={secondaryActive}
                title="更多绘图、旋转翻转与对齐工具"
                icon={<EllipsisOutlined />}
              />
            </Popover>
          )}
        </div>
      ))}
      <input
        hidden
        id="dx-drawing-image"
        type="file"
        accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (!file) return
          if (file.size > 2 * 1024 * 1024) message.error('请选择不超过 2 MB 的图片')
          else if (/\.svg$/i.test(file.name) || file.type === 'image/svg+xml') {
            editor?.tool.setActiveTool('addPic', { src: URL.createObjectURL(file), name: file.name.replace(/\.svg$/i, '') })
          } else {
            editor?.tool.setActiveTool('addPic', file)
          }
        }}
      />
    </div>
  )
}

export default ToolBtn
