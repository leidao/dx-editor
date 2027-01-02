import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ComponentType } from 'react'
import { App as AntApp, Tooltip } from 'antd'
import {
  CheckCircleOutlined,
  ControlOutlined,
  ExclamationCircleOutlined,
  GithubOutlined,
  MenuUnfoldOutlined,
  SaveOutlined
} from '@ant-design/icons'
import { OrbitEvent, Rect, Text, Group, type Object2D } from '@dx/canvas'
import CanvasContextMenu from '@/dxEditor/components/CanvasContextMenu'
import LazyChunkBoundary, { lazyRecoverable } from '@/shared/components/LazyChunkBoundary'
import type { InkMarkupHandle } from '@/shared/overlays/InkMarkupSession'
import {
  isDesktopOverlayViewport,
  useDesktopOverlayViewport
} from '@/shared/overlays/useDesktopOverlayViewport'
import PageTabsBar from '@/dxEditor/components/pageTabs/PageTabsBar'
import type { TableRequest } from '@/dxEditor/components/TableDialog'
import type { CustomSymbolDef } from '@/dxEditor/customSymbol/schema'
import { allocateUniqueSymbolName, listCustomSymbols } from '@/dxEditor/customSymbol/store'
import type { SymbolMakerRequest } from '@/dxEditor/customSymbol/SymbolMakerModal'
import { EditorView } from '@/dxEditor'
import EditorContext from '@/dxEditor/context'
import { EditorEvent } from '@/dxEditor/event'
import { getWorkbenchTheme, subscribeWorkbenchTheme, toggleWorkbenchTheme } from '@/shared/themeStore'
import { getCanvasFollowTheme, resolveCanvasBackground, subscribeCanvasFollowTheme } from '@/dxEditor/canvasThemeAdapter'
import type { RoutingConfig } from '#core/topology/parallelLanes'
import { canResize } from '@/dxEditor/selector/resize'
import { blockedLayer, type LayerFocus, type Locate } from '@/dxEditor/layerAccess'
import LeftPanel, { type LeftTabKey, type WidgetKind } from '@/dxEditor/components/leftPanel'
import RightPanel from '@/dxEditor/components/rightPanel'
import MenuBar, { ExportQuickButton, useFileController } from '@/dxEditor/components/toolbar/components/menuBar'
import EditHistory from '@/dxEditor/components/toolbar/EditHistory'
import { useShortcutHint } from '@/dxEditor/components/toolbar/useShortcuts'
import { FloatingDock, SearchDialog, ZoomCapsule } from '@/dxEditor/components/toolbar'
import 撤销 from '@/dxEditor/components/toolbar/icons/撤销.svg?react'
import 重做 from '@/dxEditor/components/toolbar/icons/重做.svg?react'
import { inspectDrawing, type Inspection } from '@/monitor/inspection'
import { normalizeDocument } from '@/monitor/document'
import { GITHUB_REPO_URL, type Binding, type Drawing } from '@/monitor/model'
import { findObjectPage } from '@/monitor/pages'
import { registerGridNodeMapPluginLoader } from '#core/plugins/gridNodeMapPlugin'
import { insertWidget } from '@/dxEditor/commands/insertWidget'
import type { ManagerTab } from '@/monitor/manager'
import { usePanel } from './usePanel'
import './App.scss'

registerGridNodeMapPluginLoader(async () => (await import('@/nodemap/dxDrawingCase')).gridNodeMapPlugin)

const DataManager = lazyRecoverable(() => import('@/monitor/manager'))
const Preview = lazyRecoverable(() => import('@/monitor/preview'))
const TableDialog = lazyRecoverable(() => import('@/dxEditor/components/TableDialog'))
const SymbolMakerModal = lazyRecoverable(() => import('@/dxEditor/customSymbol/SymbolMakerModal'))
const DeliveryModal = lazyRecoverable(() => import('@/dxEditor/delivery/DeliveryModal'))
const AiAssistantDrawer = lazyRecoverable(() => import('@/dxEditor/ai/AiAssistantDrawer'))
const BayDialog = lazyRecoverable(() => import('@/monitor/bays/BayDialog'))
const CheckDialog = lazyRecoverable(() => import('@/monitor/CheckDialog'))
const MinimapFloatingCard = lazyRecoverable(() => import('@/shared/overlays/MinimapFloatingCard'))
const InkMarkupSession = lazyRecoverable(() => import('@/shared/overlays/InkMarkupSession'))

type PanelRequest = { canvas: boolean; binding?: string; effect?: Binding['effect'] }
type ManagerRequest = { tab: ManagerTab; entityId?: string; pointId?: string; sourceId?: string }
type NodeMapOverlayComponent = ComponentType<{
  onExit?: () => void
  exitLabel?: string
  onSelectMode?: (mode: 'edit' | 'monitor' | 'nodemap' | 'ledger') => void
}>

const emptyDraftSubscribe = () => () => {}
const idleDraftSnapshot = () => 'idle' as const

function allocateDefaultCustomSymbolName(existingSymbols: readonly CustomSymbolDef[]): string {
  const existingNames = new Set(existingSymbols.map(s => s.name.trim()))
  let index = existingSymbols.length + 1
  while (existingNames.has(`自定义图元 ${index}`)) {
    index += 1
  }
  return `自定义图元 ${index}`
}

function findFirstShortSelectionText(nodes: readonly Object2D[]): string | null {
  for (const node of nodes) {
    if (!node.visible) continue
    if (node instanceof Text) {
      const firstLine = node
        .getText()
        .split(/\r?\n/)
        .map(line => line.trim())
        .find(Boolean)
      if (firstLine && firstLine.length <= 24) {
        return firstLine
      }
    }
    if (node instanceof Group && node.children.length > 0) {
      const nested = findFirstShortSelectionText(node.children)
      if (nested) return nested
    }
  }
  return null
}

function deriveSelectionSymbolName(
  drawableNodes: readonly Object2D[],
  existingSymbols: readonly CustomSymbolDef[]
): string {
  const shortText = findFirstShortSelectionText(drawableNodes)
  if (shortText) {
    return allocateUniqueSymbolName(
      shortText,
      existingSymbols.map(s => s.name)
    )
  }
  return allocateDefaultCustomSymbolName(existingSymbols)
}

function allocateForkCustomSymbolName(
  source: CustomSymbolDef,
  existingSymbols: readonly CustomSymbolDef[]
): string {
  const groupPrefix = source.category.trim() || '内置图元'
  const baseLeaf = `${source.name.trim() || '图元'}-定制`
  const takenNames = new Set(existingSymbols.map(s => s.name.trim()))
  if (!takenNames.has(baseLeaf)) {
    return `${groupPrefix}/${baseLeaf}`
  }
  let idx = 2
  while (takenNames.has(`${baseLeaf} ${idx}`)) {
    idx += 1
  }
  return `${groupPrefix}/${baseLeaf} ${idx}`
}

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

function StatusBar({
  editor,
  inspection,
  onCheck
}: {
  editor: EditorView
  inspection: Inspection
  onCheck: () => void
}) {
  const cursorX = useRef<HTMLElement>(null)
  const cursorY = useRef<HTMLElement>(null)
  const session = editor.documentSession
  const state = useSyncExternalStore(session.subscribe, session.getDraftState)
  useEffect(() => {
    let pointer: { x: number; y: number } | undefined
    const isCoordHidden = () =>
      !cursorX.current || !cursorY.current || cursorX.current.offsetParent === null
    const refresh = () => {
      if (isCoordHidden()) return
      const point = pointer && editor.tree.getWorldByClient(pointer.x, pointer.y)
      cursorX.current!.textContent = point ? String(Math.round(point.x)) : '—'
      cursorY.current!.textContent = point ? String(Math.round(point.y)) : '—'
    }
    const update = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      pointer = { x: event.clientX, y: event.clientY }
      if (isCoordHidden()) return
      refresh()
    }
    const clear = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      pointer = undefined
      refresh()
    }
    editor.domElement.addEventListener('pointermove', update, { passive: true })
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
  const selectionHint = !single
    ? '滚轮平移　Ctrl / ⌘ + 滚轮缩放　Esc 退出工具'
    : single.userData?.table
      ? '双击编辑表格　拖动角柄调整尺寸'
      : single.userData?.junction
        ? '用导线从连接点拉出支路　移动连接点可带动已接导线'
        : single.userData?.role === 'drawing'
          ? '拖动蓝色控制点调整线条　手绘线不参与电气接线'
          : canResize(single)
            ? '拖动角柄调整尺寸　Shift 等比　Esc 取消'
            : single.tag === 'Line'
              ? '拖动蓝色节点修改线路　Esc 取消'
              : single.tag === 'Text' || single.tag === 'Box'
                ? '双击修改文字　Esc 取消'
                : single.tag === 'Group'
                  ? '拖动组合整体移动　单击内部图形可分别编辑'
                  : '方向键微调位置　Esc 取消选择'
  const currentTool = editor.tool.getActiveToolName() || ''
  const hint = editor.tool.activeTool?.hint || toolHints[currentTool] || selectionHint
  const drawing = currentTool.startsWith('draw') || currentTool === 'placeJunction' || currentTool === 'placeBay' || currentTool === 'addPic' || currentTool === 'pasteGraph'

  return (
    <footer className="dx-status">
      <div className="dx-status-capsule">
        <span className="dx-status-mode"><i aria-hidden="true" />编辑模式</span>
        <button type="button" className={count ? 'warn' : ''} onClick={onCheck}>
          {count ? <ExclamationCircleOutlined /> : <CheckCircleOutlined />}
          {count ? count + ' 项待检查' : '检查通过'}
        </button>
        <span className="dx-status-objects">{inspection.objects} 个图形</span>
        <span className="dx-status-selection">
          {editor.selector.list.length ? '已选择 ' + editor.selector.list.length + ' 个' : '未选择图形'}
        </span>
        {state !== 'idle' && (
          <span
            className={'dx-draft-status ' + state}
            role="status"
            title="草稿保存在当前浏览器。请下载 JSON 文件长期保管。"
          >
            {{ writing: '草稿暂存中', saved: '草稿已暂存', failed: '草稿暂存失败' }[state]}
          </span>
        )}
        <span className="dx-capsule-sep" aria-hidden="true" />
        <output className="dx-status-coords">
          X <em className="dx-coord-slot" ref={cursorX}>—</em>{' '}
          Y <em className="dx-coord-slot" ref={cursorY}>—</em>
        </output>
      </div>
      <span className={'dx-status-hint' + (drawing ? ' drawing' : '')}>{hint}</span>
    </footer>
  )
}

function WorkbenchTopbar({
  editor,
  inspection,
  rightOpen,
  activeMode,
  onToggleRight,
  onOpenCanvasSettings,
  onOpenProjectProps,
  onCheck,
  onRunPreview,
  onSelectMode
}: {
  editor?: EditorView
  inspection?: Inspection
  rightOpen: boolean
  activeMode: 'edit' | 'monitor' | 'nodemap' | 'ledger'
  onToggleRight: () => void
  onOpenCanvasSettings: () => void
  onOpenProjectProps: () => void
  onCheck: () => void
  onRunPreview: () => void
  onSelectMode: (mode: 'edit' | 'monitor' | 'nodemap' | 'ledger') => void
}) {
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const fileController = useFileController()
  const hint = useShortcutHint(editor ?? null)
  const session = editor?.documentSession
  const draftState = useSyncExternalStore(
    session?.subscribe ?? emptyDraftSubscribe,
    session?.getDraftState ?? idleDraftSnapshot
  )

  const project = editor?.project
  const dirty = Boolean(session?.dirty)
  const undoName = editor?.history.undoName
  const redoName = editor?.history.redoName
  const findingCount = inspection?.findings.length ?? 0
  const objectCount = inspection?.objects ?? 0
  const pointCount = project?.points.length ?? 0

  const draftLabel =
    draftState === 'writing'
      ? '暂存中'
      : draftState === 'saved'
        ? '已暂存'
        : draftState === 'failed'
          ? '暂存失败'
          : dirty
            ? '未保存'
            : '已就绪'

  return (
    <header className="dx-header" aria-label="工作台顶栏">
      <div className="dx-header-left">
        <div className="dx-brand" title="DX 电力组态工作台">
          <span className="dx-brand-seal" aria-hidden="true">
            <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
          </span>
          <span className="dx-brand-name">DX <b>电力组态</b></span>
        </div>

        <MenuBar fileController={fileController} onCanvas={onOpenCanvasSettings} />

        <span className="dx-topbar-sep" aria-hidden="true" />

        <div className="dx-doc-cluster">
          <button
            type="button"
            className="dx-project-title"
            onClick={onOpenProjectProps}
            title={project?.name ? `${project.name}（点击查看工程属性）` : '查看工程属性'}
          >
            <span>{project?.name}</span>
            {dirty && <i aria-label="未保存" title="有未保存的修改" />}
          </button>
          <span className={'dx-save-pill is-' + (dirty ? 'dirty' : draftState)} aria-hidden="true">
            <em />
            {draftLabel}
          </span>
        </div>

        <div className="dx-topbar-history" role="group" aria-label="撤销与重做">
          <Tooltip title={['撤销', undoName, hint('撤销')].filter(Boolean).join(' · ')} arrow={false} mouseEnterDelay={0.5}>
            <button
              type="button"
              className="dx-topbar-icon-btn"
              aria-label="撤销"
              disabled={!undoName}
              onClick={() => editor?.history.undo()}
            >
              <撤销 />
            </button>
          </Tooltip>
          <Tooltip title={['重做', redoName, hint('重做')].filter(Boolean).join(' · ')} arrow={false} mouseEnterDelay={0.5}>
            <button
              type="button"
              className="dx-topbar-icon-btn"
              aria-label="重做"
              disabled={!redoName}
              onClick={() => editor?.history.redo()}
            >
              <重做 />
            </button>
          </Tooltip>
          {editor && <EditHistory history={editor.history} />}
        </div>
      </div>

      <nav className="dx-mode-switch" aria-label="工作模式切换">
        <button
          type="button"
          className={'dx-mode-btn' + (activeMode === 'edit' ? ' is-active' : '')}
          aria-pressed={activeMode === 'edit'}
          onClick={() => onSelectMode('edit')}
        >
          <span>编辑</span>
        </button>
        <button
          type="button"
          className={'dx-mode-btn' + (activeMode === 'monitor' ? ' is-active' : '')}
          aria-pressed={activeMode === 'monitor'}
          onClick={() => onSelectMode('monitor')}
        >
          <span>监控</span>
        </button>
        <button
          type="button"
          className={'dx-mode-btn' + (activeMode === 'nodemap' ? ' is-active' : '')}
          aria-pressed={activeMode === 'nodemap'}
          onClick={() => onSelectMode('nodemap')}
        >
          <span>节点地图</span>
        </button>
        <button
          type="button"
          className={'dx-mode-btn' + (activeMode === 'ledger' ? ' is-active' : '')}
          aria-label="数据台账 · 数据管理"
          aria-pressed={activeMode === 'ledger'}
          onClick={() => onSelectMode('ledger')}
        >
          <span>数据台账</span>
          {pointCount > 0 && <small className="dx-mode-badge" aria-hidden="true">{pointCount}</small>}
        </button>
      </nav>

      <div className="dx-actions">
        <button
          type="button"
          className={'dx-preflight-pill' + (findingCount > 0 ? ' is-warn' : ' is-ok')}
          aria-label="工程预检"
          title="查看工程预检详情"
          onClick={onCheck}
        >
          {findingCount > 0 ? <ExclamationCircleOutlined /> : <CheckCircleOutlined />}
          <span className="dx-preflight-text">
            {findingCount > 0 ? `${findingCount} 项待检` : `预检通过 · ${objectCount}`}
          </span>
        </button>

        <button
          type="button"
          className="dx-topbar-ghost-btn dx-theme-toggle"
          aria-label={theme === 'light' ? '切换暗色主题' : '切换亮色主题'}
          title={theme === 'light' ? '切换至深黛玄墨夜间主题' : '切换至宣纸青绿白日主题'}
          onClick={() => toggleWorkbenchTheme()}
        >
          {theme === 'light' ? (
            <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          ) : (
            <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
          )}
          <span className="dx-topbar-btn-label">{theme === 'light' ? '宣纸' : '玄墨'}</span>
        </button>

        <Tooltip title={['保存工程', hint('保存')].filter(Boolean).join(' ')} arrow={false}>
          <button
            type="button"
            className="dx-topbar-icon-btn"
            aria-label="保存工程"
            onClick={() => editor?.dispatchEvent(EditorEvent.SAVE, new EditorEvent('save'))}
          >
            <SaveOutlined />
          </button>
        </Tooltip>

        <ExportQuickButton controller={fileController} />

        <Tooltip title="前往 GitHub 查看源码并点 Star" arrow={false}>
          <a
            className="dx-topbar-icon-btn dx-github-btn"
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="前往 GitHub 仓库点 Star"
          >
            <GithubOutlined />
          </a>
        </Tooltip>

        <Tooltip title={rightOpen ? '收起属性面板' : '展开属性面板'} arrow={false}>
          <button
            type="button"
            className="dx-topbar-icon-btn"
            aria-label="属性面板"
            aria-pressed={rightOpen}
            onClick={onToggleRight}
          >
            {rightOpen ? <MenuUnfoldOutlined /> : <ControlOutlined />}
          </button>
        </Tooltip>

        <button
          type="button"
          className="dx-cta-btn"
          aria-label="运行预览"
          onClick={onRunPreview}
        >
          <svg className="dx-cta-play" viewBox="0 0 24 24" aria-hidden="true">
            <polygon points="6 4 20 12 6 20 6 4" />
          </svg>
          <span>运行预览</span>
        </button>
      </div>
      {fileController.hostElements}
    </header>
  )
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
  const [preview, setPreview] = useState<{ drawing: Drawing; routing: RoutingConfig }>()
  const [manager, setManager] = useState<ManagerRequest>()
  const [nodemapOpen, setNodemapOpen] = useState(false)
  const [NodeMapView, setNodeMapView] = useState<NodeMapOverlayComponent | null>(null)
  const [checking, setChecking] = useState(false)
  const [bayOpen, setBayOpen] = useState(false)
  const [table, setTable] = useState<TableRequest>()
  const [symbolMaker, setSymbolMaker] = useState<SymbolMakerRequest>()
  const [deliveryOpen, setDeliveryOpen] = useState(false)
  const isDesktopOverlay = useDesktopOverlayViewport()
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [inkMounted, setInkMounted] = useState(false)
  const [inkActive, setInkActive] = useState(false)
  const inkActiveRef = useRef(false)
  inkActiveRef.current = inkActive
  const inkMountedRef = useRef(false)
  inkMountedRef.current = inkMounted
  const inkStrokeCountRef = useRef(0)
  const inkHandleRef = useRef<InkMarkupHandle | null>(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [mountedAi, setMountedAi] = useState(false)
  const [smartDrawerReq, setSmartDrawerReq] = useState<{
    seq: number
    tab: 'ai' | 'dsl'
    dslSource?: string
  } | null>(null)
  const savedRightBeforeAiRef = useRef<boolean | null>(null)
  const smartDrawerSeqRef = useRef(0)
  const [layerFocus, setLayerFocus] = useState<LayerFocus>()
  const [left, setLeft] = usePanel(880, 820)
  const [leftTab, setLeftTab] = useState<LeftTabKey>('element')
  const [right, setRight] = usePanel(1060, 990)
  const [mountedLeft, setMountedLeft] = useState(
    () => left || (typeof window !== 'undefined' && window.innerWidth >= 880)
  )
  const [mountedRight, setMountedRight] = useState(
    () => right || (typeof window !== 'undefined' && window.innerWidth >= 880)
  )
  useLayoutEffect(() => {
    if (left && !mountedLeft) setMountedLeft(true)
  }, [left, mountedLeft])
  useLayoutEffect(() => {
    if (right && !mountedRight) setMountedRight(true)
  }, [right, mountedRight])
  useLayoutEffect(() => {
    if (aiOpen && !mountedAi) setMountedAi(true)
  }, [aiOpen, mountedAi])
  const panelsRef = useRef({ left, right, aiOpen })
  const panelActionsRef = useRef({ setLeft, setRight })
  panelActionsRef.current = { setLeft, setRight }
  const [panel, resetPanel] = useReducer(
    (value: PanelRequest & { version: number }, next: PanelRequest) =>
      ({ version: value.version + 1, ...next }),
    { version: 0, canvas: false }
  )

  useLayoutEffect(() => { ui.current = { message, modal } }, [message, modal])

  const clearEditorInkSilently = (notify = true) => {
    const hadStrokes = inkStrokeCountRef.current > 0 || (inkHandleRef.current?.strokeCount ?? 0) > 0
    const wasOpen = inkActiveRef.current || inkMountedRef.current
    inkHandleRef.current?.clear()
    inkStrokeCountRef.current = 0
    inkActiveRef.current = false
    inkMountedRef.current = false
    setInkActive(false)
    setInkMounted(false)
    if (notify && (hadStrokes || wasOpen)) {
      ui.current.message.info({ key: 'dx-ink-cleared', content: '已自动清空临时批注' })
    }
  }
  const clearInkRef = useRef(clearEditorInkSilently)
  clearInkRef.current = clearEditorInkSilently

  useEffect(() => {
    if (!isDesktopOverlay) {
      setMinimapOpen(false)
      if (inkActiveRef.current || inkMountedRef.current) clearInkRef.current(false)
    }
  }, [isDesktopOverlay])

  useEffect(() => {
    if (!editor) return
    const flagged = editor as unknown as { __minimapOpen?: boolean; __inkActive?: boolean }
    flagged.__minimapOpen = isDesktopOverlay && minimapOpen
    flagged.__inkActive = isDesktopOverlay && inkActive
  }, [editor, isDesktopOverlay, minimapOpen, inkActive])
  useLayoutEffect(() => {
    const view = new EditorView({
      container: container.current!,
      reportError: text => { ui.current.message.error(text) },
      requestDiscard: async name => await ui.current.modal.confirm({
        title: '当前工程有未保存的修改',
        content: name ? <>恢复「{name}」将放弃当前工程的修改。要继续吗？</> : '继续操作会放弃当前工程的修改。要继续吗？',
        okText: name ? '放弃修改并恢复' : '放弃修改',
        cancelText: '继续编辑',
        okButtonProps: { danger: true },
        autoFocusButton: 'cancel',
        centered: true
      })
    })
    setEditor(view)
    view.addEventListener(EditorEvent.HISTORY_CHANGE, revise)
    view.addEventListener(EditorEvent.PAGE_CHANGE, () => {
      clearInkRef.current(true)
      revise()
    })
    view.addEventListener(EditorEvent.CLEAR_INK_MARKUP, () => {
      clearInkRef.current(true)
    })
    view.addEventListener(EditorEvent.TOGGLE_MINIMAP, () => {
      if (isDesktopOverlayViewport()) setMinimapOpen(prev => !prev)
    })
    view.addEventListener(EditorEvent.TOGGLE_INK_MARKUP, () => {
      if (!isDesktopOverlayViewport()) return
      if (inkActiveRef.current) {
        inkHandleRef.current?.clear()
        inkStrokeCountRef.current = 0
        inkActiveRef.current = false
        inkMountedRef.current = false
        setInkActive(false)
        setInkMounted(false)
      } else {
        if (view.selector.editing) view.selector.closeInnerEditor()
        view.finishTool()
        view.selector.cancel()
        inkMountedRef.current = true
        setInkMounted(true)
        inkActiveRef.current = true
        setInkActive(true)
      }
      view.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
    })
    view.addEventListener(EditorEvent.SELECTION_CHANGE, refresh)
    view.addEventListener(EditorEvent.SAVED, refresh)
    view.addEventListener(EditorEvent.VIEW_CHANGE, refresh)
    view.addEventListener(EditorEvent.PINCH_START, () => {
      if (typeof window !== 'undefined' && window.innerWidth < 820) {
        panelActionsRef.current.setLeft(false)
        panelActionsRef.current.setRight(false)
      }
    })
    view.addEventListener(EditorEvent.EDIT_TABLE, event => {
      const target = event.target
      if (!(target instanceof Rect) || !target.userData.table) return
      const nextRow = event.cell?.row ?? 0
      const nextCol = event.cell?.col ?? 0
      setTable(prev => (prev?.target === target && prev.row === nextRow && prev.col === nextCol
        ? prev
        : { target, row: nextRow, col: nextCol }))
    })
    view.addEventListener(EditorEvent.MAKE_SYMBOL, event => {
      const existingSymbols = listCustomSymbols()
      if (event.forkSymbol) {
        const src: CustomSymbolDef = event.forkSymbol
        const clonedSource: CustomSymbolDef = {
          ...src,
          keywords: [...src.keywords],
          baseSize: [src.baseSize[0], src.baseSize[1]],
          ports: src.ports.map(p => ({ ...p })),
          ...(src.template ? { template: { ...src.template } } : {})
        }
        setSymbolMaker({
          mode: 'fork',
          sourceSymbol: clonedSource,
          defaultName: allocateForkCustomSymbolName(clonedSource, existingSymbols)
        })
        return
      }

      if (event.symbolId) {
        const existing = existingSymbols.find(item => item.id === event.symbolId)
        if (!existing) {
          ui.current.message.warning('该自定义图元已不在本地图元库中')
          return
        }
        setSymbolMaker({ mode: 'edit', symbol: existing })
        return
      }

      if (view.selector.editing) view.selector.closeInnerEditor()
      const selectedNodes = [...view.selector.list]

      // 显式打开「从模板新建」或快捷键在空选区下触发：1 秒直达模板制作器
      if (
        event.makerSource === 'template' ||
        (event.makerSource === 'shortcut' && selectedNodes.length === 0)
      ) {
        setSymbolMaker({
          mode: 'template',
          defaultName: allocateDefaultCustomSymbolName(existingSymbols)
        })
        return
      }

      void Promise.all([
        import('@/dxEditor/customSymbol/bakeSvg'),
        import('@/dxEditor/customSymbol/portOps')
      ]).then(([{ inspectSelectionForSymbol, bakeSelectionToSvg }, { formatSelectionStripNotice }]) => {
        const inspected = inspectSelectionForSymbol(selectedNodes)
        if (!inspected.ok) {
          ui.current.message.warning(inspected.message)
          return
        }
        const baked = bakeSelectionToSvg(selectedNodes)
        if (!baked.ok) {
          ui.current.message.warning(baked.message)
          return
        }
        const defaultName = deriveSelectionSymbolName(inspected.drawableNodes, existingSymbols)
        setSymbolMaker({
          mode: 'selection',
          svgSrc: baked.svgSrc,
          baseSize: baked.baseSize,
          defaultName,
          stripNotice: formatSelectionStripNotice(baked)
        })
      }).catch(error => {
        ui.current.message.error('打开图元制作器失败，' + (error as Error).message)
      })
    })
    view.addEventListener(EditorEvent.OPEN_DSL, (event: EditorEvent & { initialTab?: 'ai' | 'dsl' }) => {
      if (view.selector.editing) view.selector.closeInnerEditor()
      view.finishTool()
      if (typeof window !== 'undefined' && window.innerWidth >= 768) {
        if (!panelsRef.current.aiOpen) {
          savedRightBeforeAiRef.current = panelsRef.current.right
          if (panelsRef.current.right) panelActionsRef.current.setRight(false)
        }
      } else {
        panelActionsRef.current.setLeft(false)
        panelActionsRef.current.setRight(false)
      }
      setSmartDrawerReq({ seq: ++smartDrawerSeqRef.current, tab: event.initialTab ?? 'ai' })
      setMountedAi(true)
      setAiOpen(true)
    })
    view.addEventListener(EditorEvent.OPEN_DELIVERY, () => {
      clearInkRef.current(true)
      if (view.selector.editing) view.selector.closeInnerEditor()
      view.finishTool()
      setDeliveryOpen(true)
    })
    void view.documentSession.restoreDraft(async name => await ui.current.modal.confirm({
      title: '发现上次未保存的工程草稿',
      content: <>要恢复「{name}」吗？选择稍后恢复，可从「工程菜单 → 文件 → 恢复本地草稿」找回。</>,
      okText: '立即恢复',
      cancelText: '稍后恢复',
      centered: true
    }))
    return () => view.destroy()
  }, [])

  // 首帧挂载完成悬浮抽屉与底部工具岛后，若处于自适应窗口模式则按真实悬浮边距校准一次居中
  useLayoutEffect(() => {
    if (editor && editor.fitToWindow && editor.tree.children.length) {
      editor.keyboard.hotkeys.showAll()
    }
  }, [editor])

  // The editor mutates in place. Reinspect on history revisions, not on every selection or pan.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const inspection = useMemo(() => editor && inspectDrawing(editor.docStore.doc), [editor, revision])
  const blocked = !!(
    manager ||
    preview ||
    nodemapOpen ||
    checking ||
    bayOpen ||
    table ||
    symbolMaker ||
    deliveryOpen ||
    (isDesktopOverlay && inkActive)
  )
  useLayoutEffect(() => {
    editor?.setSuspended(blocked)
    if (workspace.current) workspace.current.inert = !!(preview || nodemapOpen)
  }, [editor, blocked, preview, nodemapOpen])
  useLayoutEffect(() => {
    const changed =
      panelsRef.current.left !== left ||
      panelsRef.current.right !== right ||
      panelsRef.current.aiOpen !== aiOpen
    panelsRef.current = { left, right, aiOpen }
    if (changed && editor?.fitToWindow && editor.tree.children.length) {
      editor.keyboard.hotkeys.showAll()
    }
  }, [editor, left, right, aiOpen])

  const openSmartDrawer = (tab: 'ai' | 'dsl' = 'ai', dslSource?: string) => {
    if (editor?.selector.editing) editor.selector.closeInnerEditor()
    if (!aiOpen) {
      if (typeof window !== 'undefined' && window.innerWidth >= 768) {
        savedRightBeforeAiRef.current = right
        if (right) setRight(false)
      } else {
        setLeft(false)
        setRight(false)
      }
    }
    setSmartDrawerReq({ seq: ++smartDrawerSeqRef.current, tab, dslSource })
    setMountedAi(true)
    setAiOpen(true)
  }

  const closeAiDrawer = () => {
    if (!aiOpen) return
    editor?.setAiPreviewOverlay(null)
    setAiOpen(false)
    if (
      typeof window !== 'undefined' &&
      window.innerWidth >= 768 &&
      savedRightBeforeAiRef.current !== null
    ) {
      const restoreRight = savedRightBeforeAiRef.current
      savedRightBeforeAiRef.current = null
      setRight(restoreRight)
    } else {
      savedRightBeforeAiRef.current = null
    }
  }

  const toggleAiDrawer = () => {
    if (aiOpen) closeAiDrawer()
    else openSmartDrawer('ai')
  }

  const toggleAiRef = useRef(toggleAiDrawer)
  toggleAiRef.current = toggleAiDrawer
  const blockedRef = useRef(blocked)
  blockedRef.current = blocked

  useEffect(() => {
    if (!editor) return
    editor.keyboard.register({
      name: '智能出图',
      keyboard: 'ctrl+j',
      action: () => {
        if (!blockedRef.current && !editor.selector.editing) toggleAiRef.current()
      }
    })
    editor.keyboard.register({
      name: '鹰眼小地图',
      keyboard: 'm',
      action: () => {
        if (!blockedRef.current && !editor.selector.editing && isDesktopOverlayViewport()) {
          setMinimapOpen(prev => !prev)
          editor.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
        }
      }
    })
    return () => {
      editor.keyboard.unRegister('智能出图')
      editor.keyboard.unRegister('鹰眼小地图')
    }
  }, [editor])
  useEffect(() => {
    if (editor) document.title = editor.project.name + ' · DX 电力组态'
  }, [editor, revision])

  const manage = (tab: ManagerTab, entityId?: string, pointId?: string) => {
    clearEditorInkSilently(true)
    setManager({ tab, entityId, pointId })
  }

  const locate: Locate = (uuid, destination) => {
    if (!editor) return
    let target = editor.tree.getObjectById(uuid)
    if (!target) {
      const targetPage = findObjectPage(editor.docStore.doc, uuid)
      if (targetPage && targetPage.id !== editor.getActivePageId()) {
        editor.switchPage(targetPage.id)
        target = editor.tree.getObjectById(uuid)
      }
    }
    if (!target) {
      message.info('该图形已不存在，请重新选择')
      return
    }
    setManager(undefined)
    editor.finishTool()
    if (blockedLayer(target, editor.tree)) {
      editor.selector.cancel()
      setLayerFocus({ target, destination })
      setLeftTab('layer')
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
          (rule.closedPointId && rule.closedPointId === destination.pointId))?.effect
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
      clearEditorInkSilently(true)
      editor.finishTool()
      setNodemapOpen(false)
      setManager(undefined)
      setPreview({
        drawing: normalizeDocument(editor.getDocument()),
        routing: editor.getRoutingConfig()
      })
    } catch (error) {
      message.error('预览失败，' + (error as Error).message)
    }
  }

  const openNodeMap = async () => {
    clearEditorInkSilently(true)
    editor?.finishTool()
    setManager(undefined)
    setPreview(undefined)
    if (!NodeMapView) {
      try {
        const mod = await import('./nodemap')
        setNodeMapView(() => mod.default)
      } catch (error) {
        message.error('无法加载节点地图，' + (error as Error).message)
        return
      }
    }
    setNodemapOpen(true)
  }

  const handleSelectMode = (mode: 'edit' | 'monitor' | 'nodemap' | 'ledger') => {
    if (mode === 'edit') {
      setPreview(undefined)
      setNodemapOpen(false)
      setManager(undefined)
      return
    }
    if (mode === 'monitor') {
      run()
      return
    }
    if (mode === 'nodemap') {
      void openNodeMap()
      return
    }
    if (mode === 'ledger') {
      setPreview(undefined)
      setNodemapOpen(false)
      manage('entities')
    }
  }

  const check = () => setChecking(true)
  const openPanel = (canvas: boolean) => {
    editor?.finishTool()
    editor?.selector.cancel()
    if (aiOpen && typeof window !== 'undefined' && window.innerWidth >= 768) {
      savedRightBeforeAiRef.current = null
      setAiOpen(false)
    }
    resetPanel({ canvas })
    setRight(true)
    if (window.innerWidth < 880) setLeft(false)
  }

  const handleRailClick = (targetTab: LeftTabKey) => {
    if (left && leftTab === targetTab) {
      setLeft(false)
      return
    }
    if (!left && window.innerWidth < 880) setRight(false)
    setLeftTab(targetTab)
    setLeft(true)
    if (targetTab !== 'layer' && layerFocus) setLayerFocus(undefined)
  }

  const toggleRight = () => {
    const nextRight = !right
    if (nextRight) {
      if (window.innerWidth < 880) setLeft(false)
      if (aiOpen) {
        savedRightBeforeAiRef.current = null
        setAiOpen(false)
      }
    }
    setRight(nextRight)
  }

  const project = editor?.project
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const followCanvasTheme = useSyncExternalStore(subscribeCanvasFollowTheme, getCanvasFollowTheme)
  const stageBackground = resolveCanvasBackground(project?.background, theme, followCanvasTheme)
  const finishLabel = () => {
    if (editor?.selector.editing) editor.selector.closeInnerEditor()
  }

  const activeMode: 'edit' | 'monitor' | 'nodemap' | 'ledger' = preview
    ? 'monitor'
    : nodemapOpen
      ? 'nodemap'
      : manager
        ? 'ledger'
        : 'edit'

  const fullScreenOverlay = Boolean(preview || nodemapOpen)
  const shouldRenderLeft = mountedLeft || left
  const shouldRenderRight = mountedRight || right

  return (
    <EditorContext.Provider value={editor ?? null}>
      <div
        className="dx-workbench"
        ref={workspace}
        style={fullScreenOverlay ? { visibility: 'hidden' } : undefined}
      >
        <WorkbenchTopbar
          editor={editor}
          inspection={inspection}
          rightOpen={right}
          activeMode={activeMode}
          onToggleRight={toggleRight}
          onOpenCanvasSettings={() => openPanel(true)}
          onOpenProjectProps={() => openPanel(false)}
          onCheck={check}
          onRunPreview={run}
          onSelectMode={handleSelectMode}
        />

        <main
          className={
            'dx-work-area' +
            (right ? ' is-right-open' : '') +
            (aiOpen ? ' is-ai-open' : '')
          }
        >
          <nav className="dx-rail" aria-label="资源导航栏" onPointerDownCapture={finishLabel}>
            <Tooltip placement="right" title={left && leftTab === 'element' ? '收起图元库' : '图元库'} arrow={false}>
              <button
                type="button"
                className="dx-rail-btn"
                aria-label="图元库"
                aria-pressed={left && leftTab === 'element'}
                onClick={() => handleRailClick('element')}
              >
                <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
                  <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
                  <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
                  <circle cx="17.25" cy="17.25" r="3.75" />
                </svg>
              </button>
            </Tooltip>

            <Tooltip placement="right" title={left && leftTab === 'layer' ? '收起图层' : '图层结构'} arrow={false}>
              <button
                type="button"
                className="dx-rail-btn"
                aria-label="图层"
                aria-pressed={left && leftTab === 'layer'}
                onClick={() => handleRailClick('layer')}
              >
                <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                  <polygon points="12 3 2 8 12 13 22 8 12 3" />
                  <polyline points="2 13 12 18 22 13" />
                  <polyline points="2 17.5 12 22.5 22 17.5" />
                </svg>
              </button>
            </Tooltip>

            <Tooltip placement="right" title={left && leftTab === 'entity' ? '收起设备实体' : '设备实体'} arrow={false}>
              <button
                type="button"
                className="dx-rail-btn"
                aria-label="实体"
                aria-pressed={left && leftTab === 'entity'}
                onClick={() => handleRailClick('entity')}
              >
                <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                  <ellipse cx="12" cy="5.5" rx="8" ry="3" />
                  <path d="M4 5.5v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
                  <path d="M4 11.5v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
                </svg>
              </button>
            </Tooltip>

            <span className="dx-rail-spacer" aria-hidden="true" />
            <span className="dx-rail-divider" aria-hidden="true" />

            <Tooltip placement="right" title={aiOpen ? '收起智能出图 (Ctrl/⌘+J)' : '智能出图 (Ctrl/⌘+J)'} arrow={false}>
              <button
                type="button"
                className="dx-rail-btn dx-rail-ai-btn"
                aria-label="智能出图"
                data-testid="rail-ai-assistant-btn"
                aria-pressed={aiOpen}
                onClick={toggleAiDrawer}
              >
                <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 3l2.2 5.3L19.5 10.5l-5.3 2.2L12 18l-2.2-5.3L4.5 10.5l5.3-2.2L12 3z" />
                  <path d="M18.5 16.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" />
                </svg>
              </button>
            </Tooltip>
          </nav>

          <aside
            hidden={!left}
            className="dx-library-side"
            aria-label="图元与图层"
            onPointerDownCapture={finishLabel}
            onFocusCapture={finishLabel}
          >
            {shouldRenderLeft && editor && inspection && (
              <LeftPanel
                editor={editor}
                inspection={inspection}
                activeTab={leftTab}
                visible={left}
                onCollapse={() => setLeft(false)}
                layerFocus={layerFocus}
                onClearFocus={() => setLayerFocus(undefined)}
                onLocate={locate}
                onManage={() => manage('entities')}
                onWidget={widget}
                onBay={() => setBayOpen(true)}
              />
            )}
          </aside>

          <div className="dx-stage">
            <div
              id="dx_container"
              aria-label="编辑画布"
              ref={container}
              style={{ backgroundColor: stageBackground }}
              onPointerDownCapture={event => {
                // The canvas changes selection on pointerdown, before native blur on mousedown.
                const field = event.currentTarget.ownerDocument.activeElement
                if (event.button === 0 && field instanceof HTMLElement && inspector.current?.contains(field)) field.blur()
              }}
            />

            <PageTabsBar editor={editor} />

            {isDesktopOverlay && (inkMounted || inkActive) && editor && (
              <LazyChunkBoundary
                onError={() => {
                  setInkActive(false)
                  setInkMounted(false)
                }}
              >
                <InkMarkupSession
                  scene={editor.tree}
                  active={inkActive}
                  handleRef={inkHandleRef}
                  onStrokeCountChange={c => {
                    inkStrokeCountRef.current = c
                  }}
                  onExitActive={() => {
                    inkHandleRef.current?.clear()
                    inkStrokeCountRef.current = 0
                    inkActiveRef.current = false
                    inkMountedRef.current = false
                    setInkActive(false)
                    setInkMounted(false)
                    editor.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
                  }}
                />
              </LazyChunkBoundary>
            )}

            {isDesktopOverlay && minimapOpen && editor && (
              <LazyChunkBoundary onError={() => setMinimapOpen(false)}>
                <MinimapFloatingCard
                  scene={editor.tree}
                  viewportController={editor.orbitControler}
                  contentRevision={revision}
                  onNavigate={() => {
                    editor.fitToWindow = false
                    editor.renderLayers()
                  }}
                  onClose={() => {
                    setMinimapOpen(false)
                    editor.dispatchEvent(EditorEvent.VIEW_CHANGE, new EditorEvent('update'))
                  }}
                />
              </LazyChunkBoundary>
            )}

            {inspection && editor && editor.getActivePageSnapshot().children.length === 0 && editor.tool.getActiveToolName() === 'operationGraph' && (
              <div className="dx-blank">
                <b>开始绘制接线图</b>
                <span>从左侧图元库拖入设备，或选择底部工具岛绘制线路。</span>
                <div className="dx-blank-actions">
                  <button
                    type="button"
                    className="dx-blank-dsl-btn"
                    data-testid="blank-open-dsl"
                    onPointerDown={event => event.stopPropagation()}
                    onClick={() => {
                      editor.finishTool()
                      openSmartDrawer('dsl')
                    }}
                  >
                    智能出图（AI / 文本代码）
                  </button>
                </div>
              </div>
            )}

            <div className="dx-stage-hud">
              {editor && inspection && <StatusBar editor={editor} inspection={inspection} onCheck={check} />}
              <FloatingDock />
              <ZoomCapsule minimapOpen={isDesktopOverlay && minimapOpen} />
            </div>
            <SearchDialog onLocate={locate} />
            <CanvasContextMenu editor={editor} />
          </div>

          <aside
            hidden={!right}
            className="dx-property-side"
            aria-label="属性"
            ref={inspector}
            onPointerDownCapture={finishLabel}
            onFocusCapture={finishLabel}
          >
            {shouldRenderRight && editor && inspection && (
              <RightPanel
                showCanvas={panel.canvas}
                bindingFor={panel.binding}
                initialEffect={panel.effect}
                revision={revision}
                suspended={blocked || !right}
                key={panel.version}
                editor={editor}
                inspection={inspection}
                onManage={manage}
                onCheck={check}
              />
            )}
          </aside>

          {(mountedAi || aiOpen) && editor && (
            <LazyChunkBoundary onError={() => closeAiDrawer()}>
              <AiAssistantDrawer
                editor={editor}
                open={aiOpen}
                revision={revision}
                openRequest={smartDrawerReq}
                onClose={closeAiDrawer}
                onOpenSymbolMaker={stagedSym => {
                  const existingLib = listCustomSymbols()
                  const savedMatch = existingLib.find(item => item.id === stagedSym.id)
                  if (savedMatch) {
                    setSymbolMaker({ mode: 'edit', symbol: savedMatch })
                    return
                  }
                  const cloned: CustomSymbolDef = {
                    ...stagedSym,
                    keywords: [...stagedSym.keywords],
                    baseSize: [stagedSym.baseSize[0], stagedSym.baseSize[1]],
                    ports: stagedSym.ports.map(p => ({ ...p })),
                    ...(stagedSym.template ? { template: { ...stagedSym.template } } : {})
                  }
                  setSymbolMaker({
                    mode: 'fork',
                    sourceSymbol: cloned,
                    defaultName: allocateUniqueSymbolName(
                      cloned.name,
                      existingLib.map(s => s.name)
                    )
                  })
                }}
              />
            </LazyChunkBoundary>
          )}
        </main>
      </div>

      {table && editor && (
        <LazyChunkBoundary onError={() => setTable(undefined)}>
          <TableDialog editor={editor} request={table} onClose={() => setTable(undefined)} />
        </LazyChunkBoundary>
      )}
      {symbolMaker && (
        <LazyChunkBoundary onError={() => setSymbolMaker(undefined)}>
          <SymbolMakerModal
            request={symbolMaker}
            onClose={() => setSymbolMaker(undefined)}
            onSaved={() => {
              if (symbolMaker.mode !== 'edit') {
                setLeftTab('element')
                setLeft(true)
              }
            }}
          />
        </LazyChunkBoundary>
      )}
      {deliveryOpen && editor && (
        <LazyChunkBoundary onError={() => setDeliveryOpen(false)}>
          <DeliveryModal editor={editor} onClose={() => setDeliveryOpen(false)} />
        </LazyChunkBoundary>
      )}
      {bayOpen && editor && (
        <LazyChunkBoundary onError={() => setBayOpen(false)}>
          <BayDialog
            project={editor.project}
            onCancel={() => setBayOpen(false)}
            onPlace={input => {
              setBayOpen(false)
              if (window.innerWidth < 880) setLeft(false)
              editor.tool.setActiveTool('placeBay', input)
            }}
          />
        </LazyChunkBoundary>
      )}
      {manager && editor && (
        <LazyChunkBoundary onError={() => setManager(undefined)}>
          <DataManager
            editor={editor}
            initialTab={manager.tab}
            initialEntityId={manager.entityId}
            initialPointId={manager.pointId}
            initialSourceId={manager.sourceId}
            onClose={() => setManager(undefined)}
            onLocate={(id, pointId) => locate(id, { pointId })}
            onInsert={id => widget('readout', id)}
          />
        </LazyChunkBoundary>
      )}
      {checking && inspection && (
        <LazyChunkBoundary onError={() => setChecking(false)}>
          <CheckDialog
            inspection={inspection}
            onClose={() => setChecking(false)}
            onResolve={item => {
              setChecking(false)
              if (item.uuid) {
                if (item.endpoint) locate(item.uuid, { endpoint: item.endpoint })
                else if (item.action === 'binding') locate(item.uuid, { pointId: item.pointId, effect: item.effect })
                else locate(item.uuid)
              } else if (item.tab) setManager({ tab: item.tab, entityId: item.entityId, sourceId: item.sourceId })
            }}
          />
        </LazyChunkBoundary>
      )}
      {nodemapOpen && NodeMapView && (
        <div className="dx-nodemap-overlay" role="dialog" aria-modal="true" aria-label="电网节点地图">
          <NodeMapView onExit={() => setNodemapOpen(false)} exitLabel="返回编辑" onSelectMode={handleSelectMode} />
        </div>
      )}
      {preview && (
        <LazyChunkBoundary onError={() => setPreview(undefined)}>
          <Preview drawing={preview.drawing} routing={preview.routing} onExit={() => setPreview(undefined)} />
        </LazyChunkBoundary>
      )}
    </EditorContext.Provider>
  )
}
