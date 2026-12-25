import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { Button, App as AntApp, Tooltip } from 'antd'
import {
  AppstoreOutlined, CheckCircleOutlined, ControlOutlined, DatabaseOutlined,
  ExclamationCircleOutlined, GithubOutlined, MenuFoldOutlined, MenuUnfoldOutlined,
  PlayCircleFilled, SaveOutlined, StarFilled
} from '@ant-design/icons'
import { OrbitEvent, Rect } from '@/dxCanvas'
import TableDialog, { type TableRequest } from '@/dxEditor/components/TableDialog'
import { EditorView } from '@/dxEditor'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import type { RoutingConfig } from '@/dxEditor/parallelLanes'
import { canResize } from '@/dxEditor/selector/resize'
import { blockedLayer, type LayerFocus, type Locate } from '@/dxEditor/layerAccess'
import LeftPanel, { type WidgetKind } from '@/dxEditor/components/leftPanel'
import RightPanel from '@/dxEditor/components/rightPanel'
import MenuBar from '@/dxEditor/components/toolbar/components/menuBar'
import ToolBar from '@/dxEditor/components/toolbar'
import { inspectDrawing, type Inspection } from '@/monitor/inspection'
import { normalizeDocument } from '@/monitor/document'
import { GITHUB_REPO_URL, type Binding, type Drawing } from '@/monitor/model'
import { insertWidget } from '@/monitor/widgets'
import DataManager, { type ManagerTab } from '@/monitor/manager'
import BayDialog from '@/monitor/bays/BayDialog'
import CheckDialog from '@/monitor/CheckDialog'
import Preview from '@/monitor/preview'
import { usePanel } from './usePanel'
import './App.scss'

type PanelRequest = { canvas: boolean, binding?: string, effect?: Binding['effect'] }
type ManagerRequest = { tab: ManagerTab, entityId?: string, pointId?: string, sourceId?: string }

const toolHints: Record<string, string> = {
  drawWire: '点击端口接线，单击添加折点　Enter 完成　Esc 取消',
  drawBusbar: '依次点击母线起点、终点　Esc 取消',
  drawStraight: '拖动或点击两端画直线　Shift 锁定 45° 倍角　Esc 取消',
  drawArc: '拖动绘制圆弧，或依次点起点、终点、弧上点　Esc 取消',
  drawCurve: '按住拖动手绘，或逐点单击后双击结束　Esc 取消',
  drawTable: '单击放置表格，或拖出所需大小　双击编辑',
  drawText: '单击放置文本　Ctrl / ⌘ + Enter 完成　Esc 取消',
  drawBtn: '单击放置标签，双击修改文字　Esc 退出',
  dragCanvas: '拖动画布平移　Esc 返回选择',
  drawRect: '拖动绘制矩形　Esc 取消',
  drawCircle: '拖动绘制圆　Esc 取消',
  drawEllipse: '拖动绘制椭圆　Esc 取消',
  addPic: '单击画布放置图元　Esc 取消',
  placeBay: '单击画布放置间隔　馈线和主变可吸附母线　Esc 取消',
  placeJunction: '单击导线插入连接点　按住 Shift 单击交点可一步连通交叉导线　空白处可独立放置',
  pasteGraph: '单击画布放置副本　Esc 取消'
}

function StatusBar({ editor, inspection, onCheck }: {
  editor: EditorView, inspection: Inspection, onCheck: () => void
}) {
  const cursor = useRef<HTMLOutputElement>(null)
  const session = editor.documentSession
  const state = useSyncExternalStore(session.subscribe, session.getDraftState)
  useEffect(() => {
    let pointer: { x: number, y: number } | undefined
    const refresh = () => {
      if (!cursor.current) return
      const point = pointer && editor.tree.getWorldByClient(pointer.x, pointer.y)
      cursor.current.value = point ? 'X ' + Math.round(point.x) + '   Y ' + Math.round(point.y) : 'X —   Y —'
    }
    const update = (event: PointerEvent) => {
      pointer = { x: event.clientX, y: event.clientY }
      refresh()
    }
    const clear = () => {
      pointer = undefined
      refresh()
    }
    editor.domElement.addEventListener('pointermove', update)
    editor.domElement.addEventListener('pointerleave', clear)
    editor.orbitControler.addEventListener(OrbitEvent.CHANGE, refresh)
    return () => {
      editor.domElement.removeEventListener('pointermove', update)
      editor.domElement.removeEventListener('pointerleave', clear)
      editor.orbitControler.removeEventListener(OrbitEvent.CHANGE, refresh)
    }
  }, [editor])
  const count = inspection.findings.length
  const single = editor.selector.single && editor.selector.list[0]
  const selectionHint = !single ? '滚轮平移　Ctrl / ⌘ + 滚轮缩放　Esc 退出工具'
    : single.userData?.table ? '双击编辑表格　拖动角柄调整尺寸'
    : single.userData?.junction ? '用导线从连接点拉出支路　移动连接点可带动已接导线'
    : single.userData?.role === 'drawing' ? '拖动蓝色控制点调整线条　手绘线不参与电气接线'
    : canResize(single) ? '拖动角柄调整尺寸　Shift 等比　Esc 取消'
      : single.tag === 'Line' ? '拖动蓝色节点修改线路　Esc 取消'
        : single.tag === 'Text' || single.tag === 'Box' ? '双击修改文字　Esc 取消'
          : single.tag === 'Group' ? '拖动组合整体移动　单击内部图形可分别编辑' : '方向键微调位置　Esc 取消选择'
  const currentTool = editor.tool.getActiveToolName() || ''
  const hint = editor.tool.activeTool?.hint || toolHints[currentTool] || selectionHint
  const drawing = currentTool.startsWith('draw') || currentTool === 'placeJunction'
  return <footer className="dx-status">
    <span><i />编辑模式</span>
    <button className={count ? 'warn' : ''} onClick={onCheck}>
      {count ? <ExclamationCircleOutlined /> : <CheckCircleOutlined />}
      {count ? count + ' 项待检查' : '检查通过'}
    </button>
    <span>{inspection.objects} 个图形</span>
    <span>{editor.selector.list.length ? '已选择 ' + editor.selector.list.length + ' 个' : '未选择图形'}</span>
    {state !== 'idle' && <span className={'dx-draft-status ' + state} role="status"
      title="草稿保存在当前浏览器。请下载 JSON 文件长期保管。">
      {{ writing: '草稿暂存中', saved: '草稿已暂存', failed: '草稿暂存失败' }[state]}
    </span>}
    <span className={'dx-status-hint' + (drawing ? ' drawing' : '')}>{hint}</span>
    <output ref={cursor}>X —   Y —</output>
  </footer>
}

export default function App() {
  const { message, modal } = AntApp.useApp()
  const ui = useRef({ message, modal })
  const [editor, setEditor] = useState<EditorView>()
  const container = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const [revision, revise] = useReducer(value => value + 1, 0)
  const [, refresh] = useReducer(value => value + 1, 0)
  const [preview, setPreview] = useState<{ drawing: Drawing, routing: RoutingConfig }>()
  const [manager, setManager] = useState<ManagerRequest>()
  const [checking, setChecking] = useState(false)
  const [bayOpen, setBayOpen] = useState(false)
  const [table, setTable] = useState<TableRequest>()
  const [layerFocus, setLayerFocus] = useState<LayerFocus>()
  const [left, setLeft] = usePanel(880, 820)
  const [right, setRight] = usePanel(1060, 990)
  const panelsRef = useRef({ left, right })
  const [panel, resetPanel] = useReducer(
    (value: PanelRequest & { version: number }, next: PanelRequest) =>
      ({ version: value.version + 1, ...next }),
    { version: 0, canvas: false }
  )

  // Updating the notification provider must not recreate the open drawing.
  useLayoutEffect(() => { ui.current = { message, modal } }, [message, modal])
  useLayoutEffect(() => {
    const view = new EditorView({
      container: container.current!,
      reportError: text => { ui.current.message.error(text) },
      requestDiscard: async name => await ui.current.modal.confirm({
        title: '当前工程有未保存的修改',
        content: name ? <>恢复「{name}」将放弃当前工程的修改。要继续吗？</> : '继续操作会放弃当前工程的修改。要继续吗？',
        okText: name ? '放弃修改并恢复' : '放弃修改', cancelText: '继续编辑',
        okButtonProps: { danger: true }, autoFocusButton: 'cancel', centered: true
      })
    })
    setEditor(view)
    view.addEventListener(EditorEvent.HISTORY_CHANGE, revise)
    view.addEventListener(EditorEvent.SELECTION_CHANGE, refresh)
    view.addEventListener(EditorEvent.SAVED, refresh)
    view.addEventListener(EditorEvent.VIEW_CHANGE, refresh)
    view.addEventListener(EditorEvent.EDIT_TABLE, event => {
      const target = event.target
      if (!(target instanceof Rect) || !target.userData.table) return
      const nextRow = event.cell?.row ?? 0
      const nextCol = event.cell?.col ?? 0
      setTable(prev => (prev?.target === target && prev.row === nextRow && prev.col === nextCol
        ? prev : { target, row: nextRow, col: nextCol }))
    })
    void view.documentSession.restoreDraft(async name => await ui.current.modal.confirm({
      title: '发现上次未保存的工程草稿',
      content: <>要恢复「{name}」吗？选择稍后恢复，可从「文件 → 恢复本地草稿」找回。</>,
      okText: '立即恢复', cancelText: '稍后恢复', centered: true
    }))
    return () => view.destroy()
  }, [])
  // The editor mutates in place. Reinspect on history revisions, not on every selection or pan.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const inspection = useMemo(() => editor && inspectDrawing(editor.getDocument()), [editor, revision])
  const blocked = !!(manager || preview || checking || bayOpen || table)
  useLayoutEffect(() => {
    editor?.setSuspended(blocked)
    if (workspace.current) workspace.current.inert = !!preview
  }, [editor, blocked, preview])
  useLayoutEffect(() => {
    const changed = panelsRef.current.left !== left || panelsRef.current.right !== right
    panelsRef.current = { left, right }
    if (changed && editor?.fitToWindow && editor.tree.children.length) {
      editor.keybord.hotkeys.showAll()
    }
  }, [editor, left, right])
  useEffect(() => {
    if (editor) document.title = editor.project.name + ' · DX 电力组态'
  }, [editor, revision])

  const manage = (tab: ManagerTab, entityId?: string, pointId?: string) => setManager({ tab, entityId, pointId })
  const locate: Locate = (uuid, destination) => {
    if (!editor) return
    const target = editor.tree.getObjectById(uuid)
    if (!target) { message.info('该图形已不存在，请重新选择'); return }
    setManager(undefined)
    editor.finishTool()
    if (blockedLayer(target, editor.tree)) {
      editor.selector.cancel()
      setLayerFocus({ target, destination })
      setLeft(true)
      if (window.innerWidth < 880) setRight(false)
      return
    }
    setLayerFocus(undefined)
    if (destination && 'endpoint' in destination) {
      editor.selector.select(target)
      editor.vertexEditor.focusEndpoint(destination.endpoint)
      resetPanel({ canvas: false })
      setRight(true)
    } else {
      const nextRight = Boolean(destination) || right
      const nextLeft = window.innerWidth < 880 ? false : left
      const paddingOverrides = {
        leftOverlay: nextLeft && window.innerWidth <= 820 ? undefined : 0,
        rightOverlay: nextRight && window.innerWidth <= 990
          ? (inspector.current && !inspector.current.hidden && inspector.current.offsetWidth > 0
              ? inspector.current.offsetWidth
              : 284)
          : 0
      }
      editor.focusObject(target, { paddingOverrides })
      if (destination) {
        const rules: Binding[] = target.userData.bindings ?? []
        const effect = destination.effect ?? rules.find(rule => rule.pointId === destination.pointId ||
          rule.closedPointId && rule.closedPointId === destination.pointId)?.effect
        resetPanel({ canvas: false, binding: target.uuid, effect })
        setRight(true)
      }
    }
    if (window.innerWidth < 880) setLeft(false)
  }
  const widget = (kind: WidgetKind, pointId?: string) => {
    if (!editor) return
    setManager(undefined)
    if (window.innerWidth < 880) setLeft(false)
    insertWidget(editor, kind, editor.project.points.find(point => point.id === pointId))
    setRight(true)
  }
  const run = () => {
    if (!editor || preview) return
    try {
      editor.finishTool()
      setPreview({
        drawing: normalizeDocument(editor.getDocument()),
        routing: editor.getRoutingConfig()
      })
    } catch (error) { message.error('预览失败，' + (error as Error).message) }
  }
  const check = () => setChecking(true)
  const openPanel = (canvas: boolean) => {
    editor?.finishTool()
    editor?.selector.cancel()
    resetPanel({ canvas })
    setRight(true)
    if (window.innerWidth < 880) setLeft(false)
  }
  const toggleLeft = () => {
    if (!left && window.innerWidth < 880) setRight(false)
    setLeft(!left)
  }
  const toggleRight = () => {
    if (!right && window.innerWidth < 880) setLeft(false)
    setRight(!right)
  }
  const project = editor?.project
  const dirty = editor?.documentSession.dirty
  const finishLabel = () => {
    if (editor?.selector.editing) editor.selector.closeInnerEditor()
  }
  return <EditorContext.Provider value={editor ?? null}>
    <div className="dx-workbench" ref={workspace}>
      <header className="dx-header">
        <div className="dx-brand"><img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
          <span>DX <b>电力组态</b></span>
        </div>
        <MenuBar onCanvas={() => openPanel(true)} />
        <button className="dx-project-title" onClick={() => openPanel(false)} title="查看工程属性">
          <span>{project?.name}</span>{dirty && <i aria-label="未保存" title="有未保存的修改" />}
        </button>
        <div className="dx-actions">
          <Tooltip title="前往 GitHub 查看源码并点 Star">
            <Button
              className="dx-github-btn"
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="前往 GitHub 仓库点 Star"
              icon={<GithubOutlined />}
            >
              Star <StarFilled className="dx-star-icon" aria-hidden />
            </Button>
          </Tooltip>
          <Button aria-label="数据管理" icon={<DatabaseOutlined />} onClick={() => manage('entities')}>数据管理</Button>
          <Button aria-label="保存工程" icon={<SaveOutlined />}
            onClick={() => editor?.dispatchEvent(EditorEvent.SAVE, new EditorEvent('save'))}>保存</Button>
          <Button type="primary" icon={<PlayCircleFilled />} aria-label="运行预览" onClick={run}>运行预览</Button>
        </div>
      </header>
      <div className="dx-toolbar">
        <Tooltip title={left ? '收起图元库' : '展开图元库'}>
          <Button type="text" aria-label="图元库" aria-pressed={left} onClick={toggleLeft}
            icon={left ? <MenuFoldOutlined /> : <AppstoreOutlined />} />
        </Tooltip>
        <ToolBar onLocate={locate} />
        <Tooltip title={right ? '收起属性面板' : '展开属性面板'}>
          <Button type="text" aria-label="属性面板" aria-pressed={right} onClick={toggleRight}
            icon={right ? <MenuUnfoldOutlined /> : <ControlOutlined />} />
        </Tooltip>
      </div>
      <main className="dx-work-area">
        <aside hidden={!left} className="dx-library-side" aria-label="图元与图层"
          onPointerDownCapture={finishLabel} onFocusCapture={finishLabel}>
          {editor && inspection && <LeftPanel editor={editor} inspection={inspection}
            layerFocus={layerFocus} onClearFocus={() => setLayerFocus(undefined)}
            onLocate={locate} onManage={() => manage('entities')} onWidget={widget} onBay={() => setBayOpen(true)} />}
        </aside>
        <div className="dx-stage">
          <div id="dx_container" aria-label="编辑画布" ref={container} style={{ backgroundColor: project?.background }}
            onPointerDownCapture={event => {
              // The canvas changes selection on pointerdown, before native blur on mousedown.
              const field = event.currentTarget.ownerDocument.activeElement
              if (event.button === 0 && field instanceof HTMLElement && inspector.current?.contains(field)) field.blur()
            }} />
          {inspection && !inspection.objects && editor?.tool.getActiveToolName() === 'operationGraph' && <div className="dx-blank">
            <b>开始绘制接线图</b><span>从图元库拖入设备，或选择上方工具绘制线路。</span>
          </div>}
        </div>
        <aside hidden={!right} className="dx-property-side" aria-label="属性" ref={inspector}
          onPointerDownCapture={finishLabel} onFocusCapture={finishLabel}>
          {editor && inspection && <RightPanel showCanvas={panel.canvas} bindingFor={panel.binding} initialEffect={panel.effect}
            revision={revision} suspended={blocked || !right}
            key={panel.version + ':' + editor.selector.list.map(node => node.uuid).join(',')}
            editor={editor} inspection={inspection} onManage={manage} onCheck={check} />}
        </aside>
      </main>
      {editor && inspection && <StatusBar editor={editor} inspection={inspection} onCheck={check} />}
    </div>
    {table && editor && <TableDialog editor={editor} request={table} onClose={() => setTable(undefined)} />}
    {bayOpen && editor && <BayDialog project={editor.project} onCancel={() => setBayOpen(false)} onPlace={input => {
      setBayOpen(false)
      if (window.innerWidth < 880) setLeft(false)
      editor.tool.setActiveTool('placeBay', input)
    }} />}
    {manager && editor && <DataManager editor={editor} initialTab={manager.tab} initialEntityId={manager.entityId}
      initialPointId={manager.pointId} initialSourceId={manager.sourceId}
      onClose={() => setManager(undefined)} onLocate={(id, pointId) => locate(id, { pointId })}
      onInsert={id => widget('readout', id)} />}
    {checking && inspection && <CheckDialog inspection={inspection} onClose={() => setChecking(false)}
      onResolve={item => {
        setChecking(false)
        if (item.uuid) {
          if (item.endpoint) locate(item.uuid, { endpoint: item.endpoint })
          else if (item.action === 'binding') locate(item.uuid, { pointId: item.pointId, effect: item.effect })
          else locate(item.uuid)
        } else if (item.tab) setManager({ tab: item.tab, entityId: item.entityId, sourceId: item.sourceId })
      }} />}
    {preview && <Preview drawing={preview.drawing} routing={preview.routing} onExit={() => setPreview(undefined)} />}
  </EditorContext.Provider>
}
