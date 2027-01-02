import {
  AimOutlined,
  ArrowLeftOutlined,
  CaretRightOutlined,
  CloseOutlined,
  DownloadOutlined,
  EllipsisOutlined,
  ExpandOutlined,
  FireOutlined,
  FolderOpenOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  GithubOutlined,
  GoldOutlined,
  MinusOutlined,
  OrderedListOutlined,
  PauseOutlined,
  PlusOutlined,
  SearchOutlined,
  StarFilled,
  SwapOutlined
} from '@ant-design/icons'
import { App as AntApp } from 'antd'
import FileSaver from 'file-saver'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { getWorkbenchTheme, subscribeWorkbenchTheme, toggleWorkbenchTheme } from '@/shared/themeStore'
import { GITHUB_REPO_URL } from '@/monitor/model'
import { loadGridDatasetFromFile, loadInitialGridDataset } from './dataLoader'
import { buildSyntheticGridPayload } from './demoData'
import { NodeMapBoard, type HoverSnapshot } from './NodeMapBoard'
import { EDGE_CATEGORY_LABELS, NODE_CATEGORY_LABELS, parseGridDataset, RAW_BIZ_TYPE_LABELS } from './parser'
import { buildGridSearchIndex, formatEdgeTideSummary, queryGridSearch, type SearchResultEntry } from './search'
import { NODE_MAP_THEMES } from './theme'
import { convertGridToDxDrawing } from './toDrawing'
import {
  TIDE_REGIMES,
  type EdgeCategory,
  type GridDataset,
  type GridEdgeRecord,
  type GridNodeRecord,
  type MapSelection,
  type NodeCategory,
  type NodeMapTheme,
  type TideRegimeKey
} from './types'
import './nodemap.scss'

const ALL_NODE_CATS: readonly NodeCategory[] = [
  'gasTurbine',
  'powerPlant',
  'converterStation',
  'storageStation',
  'substation',
  'switchStation',
  'offshoreWind',
  'onshoreWind',
  'solarStation',
  'externalNode',
  'linkPoint'
]

const ALL_EDGE_CATS: readonly EdgeCategory[] = [
  'uhv1000',
  'hvdc1011',
  'riverPurple1013',
  'riverRed1012',
  'keyChannel1014',
  'main500',
  'sub220'
]

const QUICK_SEARCH_PRESETS = [
  { label: '全部燃机', query: '燃机', gas: true },
  { label: '换流站', query: '换流站' },
  { label: '过江通道', query: '过江' },
  { label: '特高压 / 直流', query: '1000kv' },
  { label: '海上风电', query: '海上风电' },
  { label: '抽水蓄能', query: '抽蓄' },
  { label: '江北燃机', query: '江北 燃机', gas: true },
  { label: '江南燃机', query: '江南 燃机', gas: true }
]

type NodeMapWorkspaceProps = {
  onExit?: () => void
  exitLabel?: string
  onSelectMode?: (mode: 'edit' | 'monitor' | 'nodemap' | 'ledger') => void
}

type OverviewTab = 'gas' | 'corridors' | 'topFlow'

export default function NodeMapWorkspace({ onExit, exitLabel = '返回', onSelectMode }: NodeMapWorkspaceProps) {
  const { message } = AntApp.useApp()
  const rootRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const boardRef = useRef<NodeMapBoard | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchWrapRef = useRef<HTMLDivElement>(null)
  const layerWrapRef = useRef<HTMLDivElement>(null)
  const moreWrapRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const zoomOutputRef = useRef<HTMLOutputElement>(null)
  const zoomSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const composingRef = useRef(false)
  const lastPointerPosRef = useRef<{ x: number; y: number }>({ x: -1, y: -1 })

  const [dataset, setDataset] = useState<GridDataset>(() => parseGridDataset(buildSyntheticGridPayload()))
  const [loadingData, setLoadingData] = useState(true)
  const theme: NodeMapTheme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const [regime, setRegime] = useState<TideRegimeKey>('sp')
  const [motion, setMotion] = useState(() => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [showAll220Flow, setShowAll220Flow] = useState(false)
  const [zoom, setZoom] = useState(0.35)

  const [enabledNodes, setEnabledNodes] = useState<Set<NodeCategory>>(() => new Set(ALL_NODE_CATS))
  const [enabledEdges, setEnabledEdges] = useState<Set<EdgeCategory>>(() => new Set(ALL_EDGE_CATS))

  const [selection, setSelection] = useState<MapSelection | null>(null)
  const [hover, setHover] = useState<HoverSnapshot | null>(null)
  const [overviewOpen, setOverviewOpen] = useState(false)
  const [overviewTab, setOverviewTab] = useState<OverviewTab>('gas')

  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [activeSearchIdx, setActiveSearchIdx] = useState(0)
  const [batchCount, setBatchCount] = useState(0)

  const [layerOpen, setLayerOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [draggingFile, setDraggingFile] = useState(false)

  // 初始化画布控制器（严格成对销毁，兼容 StrictMode 双挂载）
  useLayoutEffect(() => {
    if (!stageRef.current) return
    const board = new NodeMapBoard(stageRef.current, dataset, {
      onSelect: next => {
        setSelection(next)
        if (next) setBatchCount(0)
      },
      onHover: setHover,
      onZoomChange: nextZoom => {
        const pctText = `${Math.round(nextZoom * 100)}%`
        if (zoomOutputRef.current && zoomOutputRef.current.textContent !== pctText) {
          zoomOutputRef.current.textContent = pctText
        }
        if (zoomSyncTimerRef.current !== null) {
          clearTimeout(zoomSyncTimerRef.current)
        }
        zoomSyncTimerRef.current = setTimeout(() => {
          zoomSyncTimerRef.current = null
          setZoom(prev => (Math.round(prev * 100) === Math.round(nextZoom * 100) ? prev : nextZoom))
        }, 120)
      }
    })
    board.setTheme(getWorkbenchTheme())
    boardRef.current = board
    // 暴露只读调试/测试句柄供 Playwright 零信任断言检查命中率与粒子状态
    ;(window as unknown as { __dxNodeMapBoard?: NodeMapBoard }).__dxNodeMapBoard = board
    return () => {
      if (zoomSyncTimerRef.current !== null) {
        clearTimeout(zoomSyncTimerRef.current)
        zoomSyncTimerRef.current = null
      }
      if ((window as unknown as { __dxNodeMapBoard?: NodeMapBoard }).__dxNodeMapBoard === board) {
        delete (window as unknown as { __dxNodeMapBoard?: NodeMapBoard }).__dxNodeMapBoard
      }
      board.destroy()
      boardRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 异步分包加载全量脱敏合成主网拓扑（2,500+ 图元）
  useEffect(() => {
    const ctrl = new AbortController()
    setLoadingData(true)
    loadInitialGridDataset(ctrl.signal)
      .then(loaded => {
        setDataset(loaded)
        boardRef.current?.setDataset(loaded)
      })
      .catch(err => {
        if ((err as Error)?.name !== 'AbortError') {
          message.warning('加载本地电网拓扑失败，已启用内置示范拓扑')
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingData(false)
      })
    return () => ctrl.abort()
  }, [message])

  // 同步控制状态到画布引擎
  const drawerVisible = Boolean(selection) || overviewOpen
  useEffect(() => {
    boardRef.current?.setRightInset(drawerVisible && window.innerWidth > 900 ? 392 : 0)
  }, [drawerVisible])

  useEffect(() => { boardRef.current?.setTheme(theme) }, [theme])
  useEffect(() => { boardRef.current?.setRegime(regime) }, [regime])
  useEffect(() => { boardRef.current?.setMotionEnabled(motion) }, [motion])
  useEffect(() => { boardRef.current?.setShowAll220Flow(showAll220Flow) }, [showAll220Flow])
  useEffect(() => {
    boardRef.current?.setCategoryVisibility(enabledNodes, enabledEdges)
  }, [enabledNodes, enabledEdges])

  // 搜索索引与实时查询
  const searchIndex = useMemo(() => buildGridSearchIndex(dataset), [dataset])
  const searchResult = useMemo(() => queryGridSearch(searchIndex, searchQuery, 80), [searchIndex, searchQuery])

  useEffect(() => {
    setActiveSearchIdx(0)
  }, [searchQuery])

  // 全局快捷键（⌘K / Ctrl+K 唤起搜索，Esc 逐层退出，不抢输入框按键）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (lower === 'k' || lower === 'f')) {
        e.preventDefault()
        setSearchOpen(true)
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }
      if (e.key === 'Escape') {
        if (composingRef.current) return
        if (searchOpen || layerOpen || moreOpen) {
          setSearchOpen(false)
          setLayerOpen(false)
          setMoreOpen(false)
          searchInputRef.current?.blur()
          return
        }
        if (selection || batchCount > 0) {
          boardRef.current?.clearSelection()
          setBatchCount(0)
          return
        }
        if (overviewOpen) {
          setOverviewOpen(false)
        }
      }
    }
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (searchWrapRef.current && !searchWrapRef.current.contains(target)) setSearchOpen(false)
      if (layerWrapRef.current && !layerWrapRef.current.contains(target)) setLayerOpen(false)
      if (moreWrapRef.current && !moreWrapRef.current.contains(target)) setMoreOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('fullscreenchange', onFsChange)
    document.addEventListener('mousedown', onDocDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('fullscreenchange', onFsChange)
      document.removeEventListener('mousedown', onDocDown)
    }
  }, [searchOpen, layerOpen, moreOpen, selection, batchCount, overviewOpen])

  const jumpToEntry = useCallback((entry: SearchResultEntry) => {
    setSearchOpen(false)
    setBatchCount(0)
    boardRef.current?.selectItem({ kind: entry.kind, id: entry.id }, true)
  }, [])

  const applyBatchHighlight = useCallback(() => {
    if (!searchResult.allMatchedRefs.length) return
    setSearchOpen(false)
    setSelection(null)
    setBatchCount(searchResult.allMatchedRefs.length)
    boardRef.current?.setBatchHighlight(searchResult.allMatchedRefs)
    boardRef.current?.fitAll(true)
    message.success({
      key: 'nm-batch',
      content: `已在地图高亮全部 ${searchResult.allMatchedRefs.length} 个「${searchResult.query}」命中项`,
      duration: 2.2
    })
  }, [searchResult, message])

  const toggleNodeCat = (cat: NodeCategory) => {
    setEnabledNodes(prev => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  const toggleEdgeCat = (cat: EdgeCategory) => {
    setEnabledEdges(prev => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return
    try {
      const next = await loadGridDatasetFromFile(file)
      setDataset(next)
      boardRef.current?.setDataset(next)
      message.success(`已加载「${next.name}」（${next.diagnostics.renderableNodes} 座厂站，${next.diagnostics.totalEdges} 条线路）`)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导入拓扑 JSON 失败')
    }
  }

  const handleExportViewportPng = () => {
    setMoreOpen(false)
    const board = boardRef.current
    if (!board) return
    const baseCanvas = board._canvas
    const out = document.createElement('canvas')
    out.width = baseCanvas.width
    out.height = baseCanvas.height
    const ctx = out.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = NODE_MAP_THEMES[theme].background
    ctx.fillRect(0, 0, out.width, out.height)
    ctx.drawImage(baseCanvas, 0, 0)
    out.toBlob(blob => {
      if (blob) FileSaver.saveAs(blob, `${dataset.name}-${regime.toUpperCase()}.png`)
    })
  }

  const handleExportDxSubgraph = () => {
    setMoreOpen(false)
    const focusNodeId =
      selection?.kind === 'node'
        ? selection.id
        : selection?.kind === 'edge'
          ? dataset.edgeById.get(selection.id)?.resolvedStartNodeIds[0]
          : dataset.renderableNodes.find(n => n.isGasTurbine || n.category === 'converterStation')?.id
    const { drawing, exportedNodeCount, exportedEdgeCount } = convertGridToDxDrawing(dataset, {
      focusNodeId,
      hops: focusNodeId ? 2 : 1,
      regime,
      theme
    })
    const blob = new Blob([JSON.stringify(drawing, null, 2)], { type: 'application/json;charset=utf-8' })
    FileSaver.saveAs(blob, `${drawing.project.name}.dx.json`)
    message.success(
      `已导出 DX v2 工程副本（含 ${exportedNodeCount} 座厂站、${exportedEdgeCount} 条线路），可在 DX 编辑器中打开自由编辑`
    )
  }

  const toggleFullscreen = async () => {
    setMoreOpen(false)
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await rootRef.current?.requestFullscreen()
    } catch {
      // 浏览器策略限制时静默忽略
    }
  }

  // 概览榜单数据（100% 源于当前真实拓扑与六工况潮流，零伪造字段）
  const gasTurbineList = useMemo(
    () => dataset.renderableNodes.filter(n => n.isGasTurbine).sort((a, b) => b.connectedEdgeIds.length - a.connectedEdgeIds.length),
    [dataset]
  )
  const keyCorridorList = useMemo(
    () =>
      dataset.edges.filter(e =>
        e.category === 'hvdc1011' || e.category === 'riverRed1012' || e.category === 'riverPurple1013' || e.category === 'uhv1000'
      ),
    [dataset]
  )
  const topFlowList = useMemo(() => {
    return dataset.edges
      .filter(e => e.tide[regime] !== null)
      .sort((a, b) => Math.abs(b.tide[regime] ?? 0) - Math.abs(a.tide[regime] ?? 0))
      .slice(0, 30)
  }, [dataset, regime])

  const selectedNode: GridNodeRecord | undefined =
    selection?.kind === 'node' ? dataset.nodeById.get(selection.id) : undefined
  const selectedEdge: GridEdgeRecord | undefined =
    selection?.kind === 'edge' ? dataset.edgeById.get(selection.id) : undefined

  const hoverFlowText = useMemo(() => {
    if (!hover) return ''
    if (hover.candidate.kind === 'edge') {
      const edge = dataset.edgeById.get(hover.candidate.id)
      return edge ? formatEdgeTideSummary(edge, regime) : ''
    }
    const node = dataset.nodeById.get(hover.candidate.id)
    if (!node) return ''
    return [
      node.zone,
      node.unitCapacity ? `装机 ${node.unitCapacity} MW` : '',
      node.transformerVolume ? `主变 ${node.transformerVolume} MVA` : '',
      `${node.connectedEdgeIds.length} 回关联线`
    ].filter(Boolean).join(' · ')
  }, [hover, dataset, regime])

  const handleModeSwitch = (mode: 'edit' | 'monitor' | 'nodemap' | 'ledger') => {
    if (mode === 'nodemap') return
    if (onSelectMode) {
      onSelectMode(mode)
      return
    }
    if (mode === 'edit' && onExit) {
      onExit()
      return
    }
    if (mode === 'monitor') {
      window.location.assign('./?mode=viewer#nodemap')
      return
    }
    window.location.assign('./')
  }

  const palette = NODE_MAP_THEMES[theme]

  return (
    <div
      ref={rootRef}
      className={'dx-nodemap' + (theme === 'light' ? ' is-light' : '')}
      onDragOver={e => {
        e.preventDefault()
        if (e.dataTransfer.types.includes('Files')) setDraggingFile(true)
      }}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingFile(false)
      }}
      onDrop={e => {
        e.preventDefault()
        setDraggingFile(false)
        void handleImportFile(e.dataTransfer.files?.[0])
      }}
    >
      {/* 0. 40px 宋韵一体化顶栏（朱砂方印 + 宋体站名 + 四段模式切换器 + 视图/主题联动） */}
      <header className="dx-nm-topbar" aria-label="节点地图顶栏">
        <div className="dx-nm-topbar-left">
          <span className="dx-nm-seal" aria-hidden="true">
            <img src={import.meta.env.BASE_URL + 'dx.svg'} alt="" />
          </span>
          {onExit && (
            <button type="button" className="dx-nm-back" onClick={onExit} title={exitLabel}>
              <ArrowLeftOutlined />
              <span>{exitLabel}</span>
            </button>
          )}
          <span className="dx-nm-topbar-sep" aria-hidden="true" />
          <strong className="dx-nm-title" title={dataset.name}>
            {dataset.name}
          </strong>
        </div>

        <nav className="dx-nm-mode-switch" aria-label="工作模式切换">
          <button type="button" className="dx-nm-mode-btn" aria-pressed={false} onClick={() => handleModeSwitch('edit')}>
            <span>编辑</span>
          </button>
          <button type="button" className="dx-nm-mode-btn" aria-pressed={false} onClick={() => handleModeSwitch('monitor')}>
            <span>监控</span>
          </button>
          <button type="button" className="dx-nm-mode-btn is-active" aria-pressed={true}>
            <span>节点地图</span>
          </button>
          <button type="button" className="dx-nm-mode-btn" aria-pressed={false} onClick={() => handleModeSwitch('ledger')}>
            <span>数据台账</span>
          </button>
        </nav>

        <div className="dx-nm-topbar-right" role="toolbar" aria-label="视图控制">
          <button
            type="button"
            className={'dx-nm-top-btn' + (overviewOpen && !selection ? ' is-active' : '')}
            title="燃机、大通道与潮流排行总览"
            onClick={() => {
              if (selection) boardRef.current?.clearSelection()
              setOverviewOpen(v => (selection ? true : !v))
            }}
          >
            <OrderedListOutlined />
            <span className="dx-nm-btn-label">全网榜单</span>
          </button>

          <div className="dx-nm-zoom-group">
            <button type="button" title="缩小视图" aria-label="缩小" onClick={() => boardRef.current?.zoomBy(0.78)}>
              <MinusOutlined />
            </button>
            <output ref={zoomOutputRef} aria-label="缩放比例">{Math.round(zoom * 100)}%</output>
            <button type="button" title="放大视图" aria-label="放大" onClick={() => boardRef.current?.zoomBy(1.28)}>
              <PlusOutlined />
            </button>
            <button type="button" title="回到全网中心视图" aria-label="回到全网全景" onClick={() => boardRef.current?.fitAll(true)}>
              <AimOutlined />
            </button>
          </div>

          <button
            type="button"
            className="dx-nm-top-btn dx-nm-theme-btn"
            title={theme === 'dark' ? '切换至宣纸青绿白日主题' : '切换至深黛玄墨夜间主题'}
            aria-label="切换明暗主题"
            onClick={() => toggleWorkbenchTheme()}
          >
            {theme === 'light' ? (
              <svg className="dx-nm-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            ) : (
              <svg className="dx-nm-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            )}
            <span className="dx-nm-btn-label">{theme === 'light' ? '宣纸' : '玄墨'}</span>
          </button>

          <a
            className="dx-nm-top-btn dx-nm-github"
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="前往 GitHub 仓库点 Star"
            title="前往 GitHub 查看源码并点 Star"
          >
            <GithubOutlined aria-hidden />
            <StarFilled className="dx-nm-star" aria-hidden />
            <span className="dx-nm-btn-label">Star</span>
          </a>

          <div ref={moreWrapRef} className="dx-nm-more-wrap">
            <button type="button" className="dx-nm-top-btn dx-nm-icon-only" aria-label="更多操作" title="导出与工具" onClick={() => setMoreOpen(v => !v)}>
              <EllipsisOutlined />
            </button>
            {moreOpen && (
              <div className="dx-nm-more-menu" role="menu">
                <button type="button" onClick={handleExportViewportPng}>
                  <DownloadOutlined />
                  <span>导出当前视图高清 PNG</span>
                </button>
                <button type="button" onClick={handleExportDxSubgraph}>
                  <ExpandOutlined />
                  <span>导出拓扑子图为 DX 工程</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false)
                    fileInputRef.current?.click()
                  }}
                >
                  <FolderOpenOutlined />
                  <span>导入本地拓扑 JSON…</span>
                </button>
                <button type="button" onClick={() => void toggleFullscreen()}>
                  {isFullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                  <span>{isFullscreen ? '退出全屏' : '全屏显示'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div ref={stageRef} className="dx-nodemap-stage" aria-label="电网节点拓扑交互画布" />

      {/* 1. 左上锚点：多维任意内容搜索 + 图例与图层开关 */}
      <div className="dx-nm-topleft">

        <div ref={searchWrapRef} className="dx-nm-search-box">
          <div className="dx-nm-search-bar">
            <SearchOutlined className="dx-nm-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              aria-label="全局搜索厂站、燃机、机组、线路、电压或分区"
              placeholder="搜厂站 / 燃机 / #机组 / 线路 / 电压 / 江北…"
              onFocus={() => setSearchOpen(true)}
              onCompositionStart={() => { composingRef.current = true }}
              onCompositionEnd={e => {
                composingRef.current = false
                setSearchQuery(e.currentTarget.value)
              }}
              onChange={e => {
                setSearchQuery(e.target.value)
                setSearchOpen(true)
              }}
              onKeyDown={e => {
                if (composingRef.current || e.nativeEvent.isComposing) return
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  if (searchResult.items.length) {
                    setActiveSearchIdx(i => (i + 1) % searchResult.items.length)
                  }
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  if (searchResult.items.length) {
                    setActiveSearchIdx(i => (i - 1 + searchResult.items.length) % searchResult.items.length)
                  }
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  const picked = searchResult.items[activeSearchIdx]
                  if (picked) jumpToEntry(picked)
                }
              }}
            />
            {searchQuery ? (
              <button
                type="button"
                className="dx-nm-icon-clear"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchQuery('')
                  setBatchCount(0)
                  boardRef.current?.setBatchHighlight([])
                  searchInputRef.current?.focus()
                }}
              >
                <CloseOutlined className="dx-nm-clear-icon" />
              </button>
            ) : (
              <kbd>⌘K</kbd>
            )}
          </div>

          {searchOpen && (
            <div className="dx-nm-search-panel" role="listbox" aria-label="搜索建议与匹配结果">
              <div className="dx-nm-quick-tags">
                {QUICK_SEARCH_PRESETS.map(preset => (
                  <button
                    key={preset.label}
                    type="button"
                    className={preset.gas ? 'is-gas' : ''}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => {
                      setSearchQuery(preset.query)
                      setSearchOpen(true)
                    }}
                  >
                    {preset.gas && <FireOutlined className="dx-nm-inline-icon" />}
                    {preset.label}
                  </button>
                ))}
              </div>

              {searchQuery.trim() ? (
                <>
                  <div className="dx-nm-search-summary">
                    <span>
                      命中 <strong>{searchResult.totalMatched}</strong> 项（厂站 {searchResult.countsByKind.nodes} · 线路{' '}
                      {searchResult.countsByKind.edges}
                      {searchResult.countsByKind.gasTurbines ? ` · 燃机 ${searchResult.countsByKind.gasTurbines}` : ''}）
                    </span>
                    {searchResult.totalMatched > 1 && (
                      <button type="button" onMouseDown={e => e.preventDefault()} onClick={applyBatchHighlight}>
                        地图高亮全部 ({searchResult.totalMatched})
                      </button>
                    )}
                  </div>
                  {searchResult.items.length > 0 ? (
                    <div className="dx-nm-search-list">
                      {searchResult.items.map((item, idx) => (
                        <button
                          key={item.key}
                          type="button"
                          role="option"
                          aria-selected={idx === activeSearchIdx}
                          className={'dx-nm-search-item' + (idx === activeSearchIdx ? ' is-active' : '')}
                          onMouseMove={e => {
                            if (e.clientX !== lastPointerPosRef.current.x || e.clientY !== lastPointerPosRef.current.y) {
                              lastPointerPosRef.current = { x: e.clientX, y: e.clientY }
                              if (activeSearchIdx !== idx) setActiveSearchIdx(idx)
                            }
                          }}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => jumpToEntry(item)}
                        >
                          <div className="dx-nm-item-main">
                            <div className="dx-nm-item-title">{item.title}</div>
                            <div className="dx-nm-item-sub">{item.subtitle}</div>
                          </div>
                          <span className={'dx-nm-badge' + (item.isGasTurbine ? ' is-gas' : item.kind === 'edge' ? ' is-accent' : '')}>
                            {item.badge}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="dx-nm-search-empty">
                      未找到与「{searchQuery.trim()}」匹配的厂站、机组或线路，试试输入简拼、电压等级或“燃机”。
                    </div>
                  )}
                </>
              ) : (
                <div className="dx-nm-search-empty">
                  支持搜厂站名、简拼/全拼（如 <code>glrj</code> → 广陵燃机）、机组号（<code>#1机</code>）、电压（<code>1000kV</code>）或空格组合（<code>江北 燃机</code>）。
                </div>
              )}
            </div>
          )}
        </div>

        <div ref={layerWrapRef} className="dx-nm-layer-wrap">
          <button
            type="button"
            className={'dx-nm-pill-btn' + (layerOpen ? ' is-open' : '')}
            aria-expanded={layerOpen}
            onClick={() => setLayerOpen(v => !v)}
          >
            <GoldOutlined />
            <span>图例 · 图层</span>
          </button>

          {layerOpen && (
            <div className="dx-nm-layer-popover" aria-label="设备与线路图层过滤">
              <h4>
                <span>厂站与电源图层 ({dataset.diagnostics.renderableNodes})</span>
                <button
                  type="button"
                  onClick={() =>
                    setEnabledNodes(prev =>
                      prev.size === ALL_NODE_CATS.length ? new Set(['gasTurbine', 'converterStation']) : new Set(ALL_NODE_CATS)
                    )
                  }
                >
                  {enabledNodes.size === ALL_NODE_CATS.length ? '仅看燃机/换流' : '全部显示'}
                </button>
              </h4>
              <div className="dx-nm-layer-grid">
                {ALL_NODE_CATS.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    className={'dx-nm-layer-chip' + (enabledNodes.has(cat) ? '' : ' is-off')}
                    onClick={() => toggleNodeCat(cat)}
                  >
                    <i style={{ background: palette.nodes[cat].fill }} />
                    <span>{NODE_CATEGORY_LABELS[cat]}</span>
                    <small>{dataset.categoryCounts[cat]}</small>
                  </button>
                ))}
              </div>

              <h4>
                <span>电网通道与线路图层 ({dataset.diagnostics.totalEdges})</span>
                <button
                  type="button"
                  onClick={() =>
                    setEnabledEdges(prev =>
                      prev.size === ALL_EDGE_CATS.length
                        ? new Set(ALL_EDGE_CATS.filter(c => c !== 'sub220'))
                        : new Set(ALL_EDGE_CATS)
                    )
                  }
                >
                  {enabledEdges.has('sub220') ? '隐藏 220kV 底网' : '恢复全电压'}
                </button>
              </h4>
              <div className="dx-nm-layer-grid">
                {ALL_EDGE_CATS.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    className={'dx-nm-layer-chip' + (enabledEdges.has(cat) ? '' : ' is-off')}
                    onClick={() => toggleEdgeCat(cat)}
                  >
                    <i className="dx-nm-edge-swatch" style={{ background: palette.edges[cat].stroke }} />
                    <span>{EDGE_CATEGORY_LABELS[cat]}</span>
                    <small>{dataset.edgeCategoryCounts[cat]}</small>
                  </button>
                ))}
              </div>

              <div className="dx-nm-layer-extra">
                <label>
                  <input
                    type="checkbox"
                    checked={showAll220Flow}
                    onChange={e => setShowAll220Flow(e.target.checked)}
                  />
                  <span>常驻显示视口内 220kV 实测潮流粒子</span>
                </label>
              </div>
            </div>
          )}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept="application/json,.json"
        onChange={e => {
          void handleImportFile(e.target.files?.[0])
          e.target.value = ''
        }}
      />

      {/* 3. 底部居中锚点：潮流播放/暂停 + 六大典型工况一键切换 + 数据源标识 */}
      <div className="dx-nm-bottombar" role="region" aria-label="典型工况与潮流动效控制">
        <button
          type="button"
          className={'dx-nm-play-btn' + (motion ? '' : ' is-paused')}
          onClick={() => setMotion(m => !m)}
          aria-pressed={motion}
        >
          {motion ? <PauseOutlined /> : <CaretRightOutlined />}
          <span>{motion ? '潮流动效中' : '动效已暂停'}</span>
        </button>

        <div className="dx-nm-regimes" role="tablist" aria-label="六大典型运行工况">
          {TIDE_REGIMES.map(item => (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={regime === item.key}
              className={regime === item.key ? 'is-active' : ''}
              onClick={() => setRegime(item.key)}
            >
              {item.shortLabel}
            </button>
          ))}
        </div>

        <span
          className={'dx-nm-source-tag' + (dataset.synthetic ? ' is-synthetic' : '')}
          title={`当前加载全量脱敏合成网架：${dataset.diagnostics.renderableNodes} 厂站 · ${dataset.diagnostics.totalEdges} 线路 · ${dataset.diagnostics.edgesWithTide} 条六工况潮流`}
        >
          <i />
          <span>
            {loadingData
              ? '正在加载网架…'
              : `脱敏合成网架 · ${dataset.diagnostics.renderableNodes}站 / ${dataset.diagnostics.totalEdges}线`}
          </span>
        </span>

        {batchCount > 0 && (
          <button
            type="button"
            className="dx-nm-play-btn"
            onClick={() => {
              setBatchCount(0)
              boardRef.current?.clearSelection()
            }}
          >
            <span>清除批量高亮 ({batchCount})</span>
            <CloseOutlined className="dx-nm-clear-icon" />
          </button>
        )}
      </div>

      {/* 4. 鼠标悬停瞬时轻量浮标 */}
      {hover && (
        <div
          className="dx-nm-tooltip"
          style={{
            left: Math.min(window.innerWidth - 292, hover.clientX + 14),
            top: Math.max(48, hover.clientY - 64)
          }}
        >
          <div className="dx-nm-tt-head">
            <span>{hover.candidate.label}</span>
          </div>
          <div className="dx-nm-tt-sub">{hover.candidate.sublabel}</div>
          {hoverFlowText && <div className="dx-nm-tt-flow">{hoverFlowText}</div>}
        </div>
      )}

      {/* 5. 右侧单层详情与全网榜单滑出面板 */}
      {selectedNode && (
        <NodeDetailDrawer
          node={selectedNode}
          dataset={dataset}
          regime={regime}
          candidates={selection?.candidates}
          onSelect={(sel, fly) => boardRef.current?.selectItem(sel, fly)}
          onFlyCenter={() => boardRef.current?.flyToNode(selectedNode.id, true)}
          onClose={() => boardRef.current?.clearSelection()}
        />
      )}

      {selectedEdge && (
        <EdgeDetailDrawer
          edge={selectedEdge}
          dataset={dataset}
          regime={regime}
          candidates={selection?.candidates}
          onChangeRegime={setRegime}
          onSelect={(sel, fly) => boardRef.current?.selectItem(sel, fly)}
          onFlyFullLine={() => boardRef.current?.flyToEdge(selectedEdge.id, true)}
          onHighlightSameCategory={() => {
            const same = dataset.edges
              .filter(e => e.category === selectedEdge.category)
              .map(e => ({ kind: 'edge' as const, id: e.id }))
            setSelection(null)
            setBatchCount(same.length)
            boardRef.current?.setBatchHighlight(same)
            boardRef.current?.fitAll(true)
          }}
          onClose={() => boardRef.current?.clearSelection()}
        />
      )}

      {!selection && overviewOpen && (
        <aside className="dx-nm-drawer" aria-label="全网核心电源与大通道榜单">
          <div className="dx-nm-drawer-head">
            <div>
              <h2>{dataset.name}</h2>
              <div className="dx-nm-head-tags">
                <span className="dx-nm-badge is-gas">燃机 {dataset.categoryCounts.gasTurbine} 座</span>
                <span className="dx-nm-badge is-accent">换流站 {dataset.categoryCounts.converterStation} 座</span>
                <span className="dx-nm-badge">实测潮流 {dataset.diagnostics.edgesWithTide} 条</span>
              </div>
            </div>
            <button type="button" className="dx-nm-close-btn" aria-label="关闭榜单" onClick={() => setOverviewOpen(false)}>
              <CloseOutlined />
            </button>
          </div>
          <div className="dx-nm-drawer-body">
            <div className="dx-nm-board-tabs" role="tablist">
              <button
                type="button"
                className={overviewTab === 'gas' ? 'is-active' : ''}
                onClick={() => setOverviewTab('gas')}
              >
                燃机总览 ({gasTurbineList.length})
              </button>
              <button
                type="button"
                className={overviewTab === 'corridors' ? 'is-active' : ''}
                onClick={() => setOverviewTab('corridors')}
              >
                跨江 / 直流 ({keyCorridorList.length})
              </button>
              <button
                type="button"
                className={overviewTab === 'topFlow' ? 'is-active' : ''}
                onClick={() => setOverviewTab('topFlow')}
              >
                潮流 Top30
              </button>
            </div>

            {overviewTab === 'gas' && (
              <div className="dx-nm-peer-list">
                {gasTurbineList.map(node => (
                  <button
                    key={node.id}
                    type="button"
                    className="dx-nm-peer-item"
                    onClick={() => boardRef.current?.selectItem({ kind: 'node', id: node.id }, true)}
                  >
                    <div>
                      <div className="dx-nm-peer-title">{node.name}</div>
                      <div className="dx-nm-peer-meta">
                        {node.zone || '主网'} · {node.voltageLabel}
                        {node.rawBizType === 'substation' ? ' · 燃机并网变' : ' · 燃机电厂'}
                      </div>
                    </div>
                    <span className="dx-nm-peer-mw">{node.connectedEdgeIds.length} 回线</span>
                  </button>
                ))}
              </div>
            )}

            {overviewTab === 'corridors' && (
              <div className="dx-nm-peer-list">
                {keyCorridorList.map(edge => (
                  <button
                    key={edge.id}
                    type="button"
                    className="dx-nm-peer-item"
                    onClick={() => boardRef.current?.selectItem({ kind: 'edge', id: edge.id }, true)}
                  >
                    <div>
                      <div className="dx-nm-peer-title">{edge.name}</div>
                      <div className="dx-nm-peer-meta">
                        {EDGE_CATEGORY_LABELS[edge.category]} · {edge.fromLabel} → {edge.toLabel}
                      </div>
                    </div>
                    <span className="dx-nm-peer-mw">
                      {edge.tide[regime] !== null ? `${Math.round(Math.abs(edge.tide[regime]!))} MW` : edge.zone}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {overviewTab === 'topFlow' && (
              <div className="dx-nm-peer-list">
                {topFlowList.map((edge, idx) => {
                  const mw = edge.tide[regime] ?? 0
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      className="dx-nm-peer-item"
                      onClick={() => boardRef.current?.selectItem({ kind: 'edge', id: edge.id }, true)}
                    >
                      <div>
                        <div className="dx-nm-peer-title">
                          #{idx + 1} {edge.name}
                        </div>
                        <div className="dx-nm-peer-meta">
                          {edge.voltageLabel} · {mw >= 0 ? `${edge.fromLabel} → ${edge.toLabel}` : `${edge.toLabel} → ${edge.fromLabel}`}
                        </div>
                      </div>
                      <span className="dx-nm-peer-mw">{Math.abs(mw).toFixed(1)} MW</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </aside>
      )}

      {draggingFile && (
        <div className="dx-nm-drop-mask">
          <FolderOpenOutlined className="dx-nm-drop-icon" />
          <span>松开以加载电网节点拓扑 JSON 文件</span>
        </div>
      )}
    </div>
  )
}

/* ── 厂站（燃机 / 电厂 / 换流站 / 变电站 / 外送端点）专属详情抽屉 ── */

function NodeDetailDrawer({
  node,
  dataset,
  regime,
  candidates,
  onSelect,
  onFlyCenter,
  onClose
}: {
  node: GridNodeRecord
  dataset: GridDataset
  regime: TideRegimeKey
  candidates?: MapSelection['candidates']
  onSelect: (sel: MapSelection, fly: boolean) => void
  onFlyCenter: () => void
  onClose: () => void
}) {
  const connectedEdges = useMemo(() => {
    return node.connectedEdgeIds
      .map(id => dataset.edgeById.get(id))
      .filter((e): e is GridEdgeRecord => Boolean(e))
      .sort((a, b) => {
        const va = a.category === 'uhv1000' ? 4 : a.category === 'main500' ? 2 : a.category === 'sub220' ? 0 : 3
        const vb = b.category === 'uhv1000' ? 4 : b.category === 'main500' ? 2 : b.category === 'sub220' ? 0 : 3
        if (va !== vb) return vb - va
        return Math.abs(b.tide[regime] ?? 0) - Math.abs(a.tide[regime] ?? 0)
      })
  }, [node, dataset, regime])

  const colocatedPeers = useMemo(
    () => node.colocatedIds.map(id => dataset.nodeById.get(id)).filter((n): n is GridNodeRecord => Boolean(n)),
    [node, dataset]
  )

  const counterpart = node.counterpartNodeId ? dataset.nodeById.get(node.counterpartNodeId) : undefined

  const isGenerator =
    node.isGasTurbine ||
    node.category === 'powerPlant' ||
    node.category === 'offshoreWind' ||
    node.category === 'onshoreWind' ||
    node.category === 'solarStation' ||
    node.category === 'storageStation'

  const totalConnectedAbsMw = connectedEdges.reduce((acc, e) => acc + Math.abs(e.tide[regime] ?? 0), 0)
  const edgesWithTideCount = connectedEdges.filter(e => e.tide[regime] !== null).length

  const switchCandidates =
    candidates && candidates.length > 1
      ? candidates
      : colocatedPeers.length > 0
        ? [
            { kind: 'node' as const, id: node.id, label: node.name, sublabel: '', distancePx: 0, priority: 1 },
            ...colocatedPeers.map(p => ({ kind: 'node' as const, id: p.id, label: p.name, sublabel: '', distancePx: 0, priority: 0 }))
          ]
        : undefined

  return (
    <aside className="dx-nm-drawer" aria-label="厂站拓扑与运行详情">
      {switchCandidates && switchCandidates.length > 1 && (
        <div className="dx-nm-colocated-bar">
          <span>同位置 {switchCandidates.length} 项：</span>
          {switchCandidates.map(c => (
            <button
              key={`${c.kind}:${c.id}`}
              type="button"
              className={c.kind === 'node' && c.id === node.id ? 'is-active' : ''}
              onClick={() => onSelect({ kind: c.kind, id: c.id, candidates: switchCandidates }, false)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      <div className="dx-nm-drawer-head">
        <div>
          <h2>{node.name}</h2>
          <div className="dx-nm-head-tags">
            {node.isGasTurbine && (
              <span className="dx-nm-badge is-gas">
                <FireOutlined className="dx-nm-inline-icon" />
                {node.rawBizType === 'substation' ? '燃机接入站' : '燃机电厂'}
              </span>
            )}
            <span className="dx-nm-badge is-accent">
              {RAW_BIZ_TYPE_LABELS[node.rawBizType] ?? NODE_CATEGORY_LABELS[node.category]}
            </span>
            <span className="dx-nm-badge">{node.voltageLabel}</span>
            {node.zone && <span className="dx-nm-badge">{node.zone}</span>}
          </div>
        </div>
        <button type="button" className="dx-nm-close-btn" aria-label="关闭详情并还原全景" onClick={onClose}>
          <CloseOutlined />
        </button>
      </div>

      <div className="dx-nm-drawer-body">
        {/* 首屏 4 项关键指标 */}
        <dl className="dx-nm-metrics-grid">
          <div className="dx-nm-metric-card">
            <dt>{isGenerator ? '装机 / 机组规模' : '主变台数与容量'}</dt>
            <dd>
              {isGenerator
                ? node.unitCapacity
                  ? `${node.unitCapacity} MW${node.unitCount ? ` (${node.unitCount}台)` : ''}`
                  : node.units.length
                    ? `已登记 ${node.units.length} 台/组`
                    : '—'
                : node.transformerVolume
                  ? `${node.transformerVolume} MVA${node.transformerNum ? ` × ${node.transformerNum}台` : ''}`
                  : node.transformerNum
                    ? `${node.transformerNum} 台主变`
                    : '—'}
            </dd>
          </div>
          <div className="dx-nm-metric-card">
            <dt>一度拓扑连接</dt>
            <dd>
              {connectedEdges.length} 回线 · {node.neighborNodeIds.length} 对端站
            </dd>
          </div>
          <div className="dx-nm-metric-card">
            <dt>当前工况断面有功合計</dt>
            <dd>{edgesWithTideCount > 0 ? `${totalConnectedAbsMw.toFixed(1)} MW` : '暂无实测潮流'}</dd>
          </div>
          <div className="dx-nm-metric-card">
            <dt>所属集团 / 投运状态</dt>
            <dd>{node.affiliatedCompanies || node.operationStatus || '在运并网'}</dd>
          </div>
        </dl>

        <div className="dx-nm-action-row">
          <button type="button" className="is-primary" onClick={onFlyCenter}>
            <AimOutlined />
            <span>镜头聚焦本站</span>
          </button>
          {counterpart && (
            <button
              type="button"
              className="is-primary"
              onClick={() => onSelect({ kind: 'node', id: counterpart.id }, true)}
            >
              <SwapOutlined />
              <span>跨江飞往：{counterpart.name}</span>
            </button>
          )}
          <button type="button" onClick={onClose}>
            <span>退出一度聚焦</span>
          </button>
        </div>

        {node.units.length > 0 && (
          <section className="dx-nm-section">
            <h3>
              <span>旗下机组 / 并网单元清单</span>
              <small>{node.units.length} 项</small>
            </h3>
            <div className="dx-nm-unit-chips">
              {node.units.map(unit => (
                <span key={unit}>{unit}</span>
              ))}
            </div>
          </section>
        )}

        <section className="dx-nm-section">
          <h3>
            <span>直连进出线与对端厂站（点击飞往）</span>
            <small>{connectedEdges.length} 回</small>
          </h3>
          {connectedEdges.length > 0 ? (
            <div className="dx-nm-peer-list">
              {connectedEdges.map(edge => {
                const mw = edge.tide[regime]
                const peerIds = [...edge.resolvedStartNodeIds, ...edge.resolvedEndNodeIds].filter(id => id !== node.id)
                const primaryPeer = peerIds.length ? dataset.nodeById.get(peerIds[0]) : undefined
                return (
                  <div key={edge.id} className="dx-nm-peer-row">
                    <button
                      type="button"
                      className="dx-nm-peer-item dx-nm-peer-item--main"
                      onClick={() => onSelect({ kind: 'edge', id: edge.id }, true)}
                    >
                      <div>
                        <div className="dx-nm-peer-title">{edge.name}</div>
                        <div className="dx-nm-peer-meta">
                          {edge.voltageLabel} ·{' '}
                          {mw !== null
                            ? mw >= 0
                              ? `${edge.fromLabel} → ${edge.toLabel}`
                              : `${edge.toLabel} → ${edge.fromLabel}`
                            : `${edge.fromLabel} — ${edge.toLabel}`}
                        </div>
                      </div>
                      <span className="dx-nm-peer-mw">{mw !== null ? `${Math.abs(mw).toFixed(1)} MW` : '无工况值'}</span>
                    </button>
                    {primaryPeer && (
                      <button
                        type="button"
                        className="dx-nm-peer-item dx-nm-peer-item--jump"
                        title={`直接飞往对端厂站：${primaryPeer.name}`}
                        onClick={() => onSelect({ kind: 'node', id: primaryPeer.id }, true)}
                      >
                        <span className="dx-nm-peer-title">→ {primaryPeer.name}</span>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="dx-nm-search-empty">该端点无直连拓扑折线记录。</div>
          )}
        </section>
      </div>
    </aside>
  )
}

/* ── 线路 / 跨江通道 / 特高压直流专属详情抽屉（含六工况交互对比图） ── */

function EdgeDetailDrawer({
  edge,
  dataset,
  regime,
  candidates,
  onChangeRegime,
  onSelect,
  onFlyFullLine,
  onHighlightSameCategory,
  onClose
}: {
  edge: GridEdgeRecord
  dataset: GridDataset
  regime: TideRegimeKey
  candidates?: MapSelection['candidates']
  onChangeRegime: (next: TideRegimeKey) => void
  onSelect: (sel: MapSelection, fly: boolean) => void
  onFlyFullLine: () => void
  onHighlightSameCategory: () => void
  onClose: () => void
}) {
  const currentMw = edge.tide[regime]
  const maxAbs = useMemo(() => {
    const vals = TIDE_REGIMES.map(r => Math.abs(edge.tide[r.key] ?? 0))
    return Math.max(1, ...vals)
  }, [edge])

  const startStation = edge.resolvedStartNodeIds.length ? dataset.nodeById.get(edge.resolvedStartNodeIds[0]) : undefined
  const endStation = edge.resolvedEndNodeIds.length ? dataset.nodeById.get(edge.resolvedEndNodeIds[0]) : undefined
  const sendingStation = currentMw !== null && currentMw < 0 ? endStation : startStation
  const receivingStation = currentMw !== null && currentMw < 0 ? startStation : endStation

  const flowDirectionText =
    currentMw === null
      ? `${edge.fromLabel} — ${edge.toLabel}`
      : currentMw >= 0
        ? `${edge.fromLabel} → ${edge.toLabel}`
        : `${edge.toLabel} → ${edge.fromLabel}`

  return (
    <aside className="dx-nm-drawer" aria-label="输电线路与通道运行详情">
      {candidates && candidates.length > 1 && (
        <div className="dx-nm-colocated-bar">
          <span>重叠命中 {candidates.length} 项：</span>
          {candidates.map(c => (
            <button
              key={`${c.kind}:${c.id}`}
              type="button"
              className={c.kind === 'edge' && c.id === edge.id ? 'is-active' : ''}
              onClick={() => onSelect({ kind: c.kind, id: c.id, candidates }, false)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      <div className="dx-nm-drawer-head">
        <div>
          <h2>{edge.name}</h2>
          <div className="dx-nm-head-tags">
            <span className="dx-nm-badge is-accent">{EDGE_CATEGORY_LABELS[edge.category]}</span>
            <span className="dx-nm-badge">{edge.zone}</span>
            <span className="dx-nm-badge">{edge.lineState}</span>
            {edge.inferredEndpoint && <span className="dx-nm-badge">锚点穿透连通</span>}
          </div>
        </div>
        <button type="button" className="dx-nm-close-btn" aria-label="关闭线路详情" onClick={onClose}>
          <CloseOutlined />
        </button>
      </div>

      <div className="dx-nm-drawer-body">
        <dl className="dx-nm-metrics-grid">
          <div className="dx-nm-metric-card dx-nm-metric-card--span">
            <dt>首末厂站与当前流向</dt>
            <dd>{flowDirectionText}</dd>
          </div>
          <div className="dx-nm-metric-card">
            <dt>当前工况实测潮流</dt>
            <dd>{currentMw !== null ? `${Math.abs(currentMw).toFixed(1)} MW` : '暂无工况数据'}</dd>
          </div>
          <div className="dx-nm-metric-card">
            <dt>六工况峰值有功</dt>
            <dd>{edge.hasTide ? `${maxAbs.toFixed(1)} MW` : '—'}</dd>
          </div>
        </dl>

        <div className="dx-nm-action-row">
          {sendingStation && (
            <button
              type="button"
              className="is-primary"
              onClick={() => onSelect({ kind: 'node', id: sendingStation.id }, true)}
            >
              <span>{currentMw !== null ? '送端' : '一端'}：{sendingStation.name}</span>
            </button>
          )}
          {receivingStation && (
            <button
              type="button"
              className="is-primary"
              onClick={() => onSelect({ kind: 'node', id: receivingStation.id }, true)}
            >
              <span>{currentMw !== null ? '受端' : '对端'}：{receivingStation.name}</span>
            </button>
          )}
          <button type="button" onClick={onFlyFullLine}>
            <AimOutlined />
            <span>居中全线</span>
          </button>
          {edge.category !== 'sub220' && edge.category !== 'main500' && (
            <button type="button" onClick={onHighlightSameCategory}>
              <span>高亮同类大通道</span>
            </button>
          )}
        </div>

        <section className="dx-nm-section">
          <h3>
            <span>六大典型工况潮流对比（点击切换全图工况）</span>
            <small>{edge.hasTide ? '单位 MW' : '无实测数据'}</small>
          </h3>
          {edge.hasTide ? (
            <div className="dx-nm-tide-chart">
              {TIDE_REGIMES.map(item => {
                const val = edge.tide[item.key]
                const ratio = val !== null ? Math.min(100, Math.max(4, (Math.abs(val) / maxAbs) * 100)) : 0
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={'dx-nm-tide-row' + (regime === item.key ? ' is-current' : '')}
                    onClick={() => onChangeRegime(item.key)}
                  >
                    <span className="dx-nm-tide-label">{item.shortLabel}</span>
                    <span className="dx-nm-tide-track">
                      {val !== null && (
                        <i
                          className={val < 0 ? 'is-reverse' : ''}
                          style={{ width: `${ratio}%` }}
                        />
                      )}
                    </span>
                    <span className="dx-nm-tide-val">
                      {val !== null ? `${val < 0 ? '← ' : ''}${Math.abs(val).toFixed(1)}` : '—'}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="dx-nm-search-empty">
              原始数据集中该通道未包含六工况（夏峰~冬谷）有功潮流记录，系统严格不绘制随机伪造粒子。
            </div>
          )}
        </section>

        {edge.circuits.length > 1 && (
          <section className="dx-nm-section">
            <h3>
              <span>共架 / 同通道回路明细</span>
              <small>{edge.circuits.length} 回</small>
            </h3>
            <div className="dx-nm-unit-chips">
              {edge.circuits.map(c => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  )
}
