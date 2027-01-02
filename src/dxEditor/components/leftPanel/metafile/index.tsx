/*
 * @Description: 图元与实时组件库（置顶我的图元个人库、62 纯矢量内置图元、一键定制、行业示例包、两级斜杠分组、悬停端口透视、损坏备份下载、当前工程离线提取与图元包导入导出）
 * @Author: ldx
 * @Date: 2023-12-21 11:03:37
 */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { App as AntApp, Empty, Input } from 'antd'
import FileSaver from 'file-saver'
import {
  BarChartOutlined,
  BulbOutlined,
  DownOutlined,
  FieldNumberOutlined,
  LineChartOutlined,
  PartitionOutlined,
  PlusOutlined,
  RightOutlined,
  SearchOutlined,
  UploadOutlined
} from '@ant-design/icons'

import type { EditorView } from '@/dxEditor'
import { resolveCanvasThemeProfile, rewriteSvgDataUri } from '@/dxEditor/canvasThemeAdapter'
import EditorContext from '@/dxEditor/context'
import { getBuiltinSymbolGroups } from '@/dxEditor/customSymbol/builtinSymbols'
import {
  extractCategoryFromName,
  extractProjectCustomSymbols,
  type CustomSymbolDef
} from '@/dxEditor/customSymbol/schema'
import { inspectSelectionForSymbol } from '@/dxEditor/customSymbol/selectionInspect'
import {
  clearCorruptSymbolBackup,
  dismissCorruptRecoveryNotice,
  hasPendingCorruptRecoveryNotice,
  importCustomSymbolPack,
  listCustomSymbols,
  loadCustomSymbolLibrary,
  readCorruptSymbolBackup,
  removeCustomSymbol,
  serializeCustomSymbolPack,
  subscribeCustomSymbols,
  upsertCustomSymbol
} from '@/dxEditor/customSymbol/store'
import LazyChunkBoundary, { lazyRecoverable } from '@/shared/components/LazyChunkBoundary'
const SymbolPackImportModal = lazyRecoverable(() => import('@/dxEditor/customSymbol/SymbolPackImportModal'))
import { EditorEvent } from '@/dxEditor/event'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/shared/themeStore'

export type WidgetKind = 'readout' | 'lamp' | 'bar' | 'trend'

type Props = {
  editor?: EditorView
  visible?: boolean
  onWidget?: (kind: WidgetKind) => void
  onBay?: () => void
  className?: string
}

const MAX_THEMED_SYMBOL_URI_CACHE = 256
const themedSymbolUriCache = new Map<string, string>()

function getCachedThemedSymbolUri(
  svgSrc: string,
  profile: ReturnType<typeof resolveCanvasThemeProfile>
): string {
  const key = `${profile.enabled ? profile.cacheKey : 'raw'}|${svgSrc}`
  const hit = themedSymbolUriCache.get(key)
  if (hit !== undefined) return hit
  const next = rewriteSvgDataUri(svgSrc, profile)
  if (themedSymbolUriCache.size >= MAX_THEMED_SYMBOL_URI_CACHE) {
    themedSymbolUriCache.clear()
  }
  themedSymbolUriCache.set(key, next)
  return next
}

type EnrichedSymbolItem = {
  sym: CustomSymbolDef
  displayName: string
  category: string
  group: string
  subgroup?: string
}

type CategoryGroupBucket = {
  group: string
  directItems: EnrichedSymbolItem[]
  subgroups: Array<{
    subgroup: string
    items: EnrichedSymbolItem[]
  }>
  totalCount: number
}

type BuiltinContextMenuState = {
  x: number
  y: number
  symbol: CustomSymbolDef
  groupName: string
  openedAt: number
}

const WIDGETS: { kind: WidgetKind; label: string; keywords: string; icon: React.ReactNode }[] = [
  { kind: 'readout', label: '数值', keywords: '数值 实时 读数 readout', icon: <FieldNumberOutlined /> },
  { kind: 'lamp', label: '指示灯', keywords: '指示灯 状态灯 信号 lamp', icon: <BulbOutlined /> },
  { kind: 'bar', label: '进度', keywords: '进度 进度条 负荷 bar', icon: <BarChartOutlined /> },
  { kind: 'trend', label: '趋势', keywords: '趋势 曲线 历史 trend', icon: <LineChartOutlined /> }
]

function enrichCustomSymbol(sym: CustomSymbolDef): EnrichedSymbolItem {
  const extracted = extractCategoryFromName(sym.name, sym.category)
  return {
    sym,
    displayName: extracted.displayName,
    category: extracted.category,
    group: extracted.group,
    subgroup: extracted.subgroup
  }
}

function matchesEnrichedSymbol(item: EnrichedSymbolItem, term: string): boolean {
  if (!term) return true
  const fields = [
    item.sym.name,
    item.displayName,
    item.sym.category,
    item.category,
    item.group,
    item.subgroup ?? '',
    ...item.sym.keywords
  ]
  return fields.some(val => val && val.toLocaleLowerCase().includes(term))
}

function safePackFilename(base: string): string {
  const cleaned = base.trim().replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]/gu, '_').trim() || '自定义图元包'
  return cleaned.endsWith('.json') ? cleaned : `${cleaned}.json`
}

function computeFittedThumbSize(baseSize: readonly [number, number]): [number, number] {
  const bw = Math.max(1, Number.isFinite(baseSize[0]) ? baseSize[0] : 96)
  const bh = Math.max(1, Number.isFinite(baseSize[1]) ? baseSize[1] : 96)
  const maxW = 54
  const maxH = 34
  const scale = Math.min(maxW / bw, maxH / bh)
  return [Math.max(14, Math.round(bw * scale)), Math.max(14, Math.round(bh * scale))]
}

const PicAssets: React.FC<Props> = ({ editor: editorProp, visible = true, onWidget, onBay, className = '' }) => {
  const { message, modal } = AntApp.useApp()
  const contextEditor = useContext(EditorContext)
  const editor = editorProp ?? contextEditor
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const projectSymbolsDirtyRef = useRef(false)
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const themeProfile = useMemo(() => resolveCanvasThemeProfile(undefined, theme, true), [theme])
  const builtinGroups = useMemo(() => getBuiltinSymbolGroups(), [])

  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [packImportOpen, setPackImportOpen] = useState(false)
  const [builtinCtxMenu, setBuiltinCtxMenu] = useState<BuiltinContextMenuState | null>(null)
  const builtinMenuRef = useRef<HTMLDivElement>(null)

  const [{ symbols: personalSymbols, recovered: corruptRecovered, corruptRaw }, setLibraryState] =
    useState(() => {
      const loaded = loadCustomSymbolLibrary()
      return {
        symbols: loaded.symbols,
        recovered: loaded.recoveredFromCorrupt || hasPendingCorruptRecoveryNotice(),
        corruptRaw: readCorruptSymbolBackup()
      }
    })

  const [projectSymbols, setProjectSymbols] = useState<CustomSymbolDef[]>(() =>
    editor ? extractProjectCustomSymbols(editor.tree) : []
  )

  useEffect(() => {
    return subscribeCustomSymbols(() => {
      setLibraryState({
        symbols: listCustomSymbols(),
        recovered: hasPendingCorruptRecoveryNotice(),
        corruptRaw: readCorruptSymbolBackup()
      })
    })
  }, [])

  useEffect(() => {
    if (!editor) {
      projectSymbolsDirtyRef.current = false
      setProjectSymbols([])
      return
    }
    const syncProjectSymbols = () => {
      if (!visibleRef.current) {
        projectSymbolsDirtyRef.current = true
        return
      }
      projectSymbolsDirtyRef.current = false
      setProjectSymbols(extractProjectCustomSymbols(editor.tree))
    }
    syncProjectSymbols()
    editor.addEventListener(EditorEvent.HISTORY_CHANGE, syncProjectSymbols)
    editor.addEventListener(EditorEvent.ADD, syncProjectSymbols)
    editor.addEventListener(EditorEvent.REMOVE, syncProjectSymbols)
    editor.addEventListener(EditorEvent.UPDATE, syncProjectSymbols)
    return () => {
      editor.removeEventListener(EditorEvent.HISTORY_CHANGE, syncProjectSymbols)
      editor.removeEventListener(EditorEvent.ADD, syncProjectSymbols)
      editor.removeEventListener(EditorEvent.REMOVE, syncProjectSymbols)
      editor.removeEventListener(EditorEvent.UPDATE, syncProjectSymbols)
    }
  }, [editor])

  useEffect(() => {
    if (visible && editor && projectSymbolsDirtyRef.current) {
      projectSymbolsDirtyRef.current = false
      setProjectSymbols(extractProjectCustomSymbols(editor.tree))
    }
  }, [visible, editor])

  useEffect(() => {
    if (!visible) {
      setBuiltinCtxMenu(null)
    }
  }, [visible])

  useEffect(() => {
    if (!builtinCtxMenu) return
    const closeMenu = () => setBuiltinCtxMenu(null)
    const onPointerDown = (event: PointerEvent) => {
      if (builtinMenuRef.current?.contains(event.target as Node)) return
      setBuiltinCtxMenu(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBuiltinCtxMenu(null)
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('resize', closeMenu)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('resize', closeMenu)
    }
  }, [builtinCtxMenu])

  useLayoutEffect(() => {
    if (!builtinCtxMenu || !builtinMenuRef.current || typeof window === 'undefined') return
    const rect = builtinMenuRef.current.getBoundingClientRect()
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8)
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8)
    const nextX = Math.max(8, Math.min(builtinCtxMenu.x, maxLeft))
    const nextY = Math.max(8, Math.min(builtinCtxMenu.y, maxTop))
    if (nextX !== builtinCtxMenu.x || nextY !== builtinCtxMenu.y) {
      setBuiltinCtxMenu(prev => (prev ? { ...prev, x: nextX, y: nextY } : null))
    }
  }, [builtinCtxMenu])

  const term = query.trim().toLocaleLowerCase()

  const enrichedPersonal = useMemo(
    () => personalSymbols.map(enrichCustomSymbol),
    [personalSymbols]
  )

  const filteredPersonal = useMemo(
    () => enrichedPersonal.filter(item => matchesEnrichedSymbol(item, term)),
    [enrichedPersonal, term]
  )

  const categoryBuckets = useMemo<CategoryGroupBucket[]>(() => {
    const groupMap = new Map<
      string,
      {
        directItems: EnrichedSymbolItem[]
        subgroupMap: Map<string, EnrichedSymbolItem[]>
        totalCount: number
      }
    >()

    for (const item of filteredPersonal) {
      let bucket = groupMap.get(item.group)
      if (!bucket) {
        bucket = { directItems: [], subgroupMap: new Map(), totalCount: 0 }
        groupMap.set(item.group, bucket)
      }
      bucket.totalCount += 1
      if (item.subgroup) {
        const subList = bucket.subgroupMap.get(item.subgroup) ?? []
        subList.push(item)
        bucket.subgroupMap.set(item.subgroup, subList)
      } else {
        bucket.directItems.push(item)
      }
    }

    return Array.from(groupMap.entries(), ([group, data]) => ({
      group,
      directItems: data.directItems,
      subgroups: Array.from(data.subgroupMap.entries(), ([subgroup, items]) => ({
        subgroup,
        items
      })),
      totalCount: data.totalCount
    }))
  }, [filteredPersonal])

  const showCategoryFolders = useMemo(() => {
    if (categoryBuckets.length > 1) return true
    if (categoryBuckets.length === 1) {
      const only = categoryBuckets[0]
      return only.group !== '我的图元' || only.subgroups.length > 0
    }
    return false
  }, [categoryBuckets])

  const filteredProjectSymbols = useMemo(
    () =>
      projectSymbols
        .map(enrichCustomSymbol)
        .filter(item => matchesEnrichedSymbol(item, term)),
    [projectSymbols, term]
  )

  const filteredWidgets = useMemo(() => {
    if (!term) return WIDGETS
    return WIDGETS.filter(
      item =>
        item.label.toLocaleLowerCase().includes(term) ||
        item.keywords.toLocaleLowerCase().includes(term)
    )
  }, [term])

  const filteredBuiltinGroups = useMemo(() => {
    if (!term) return builtinGroups
    return builtinGroups
      .map(group => ({
        ...group,
        symbols: group.symbols.filter(sym =>
          [sym.name, ...sym.keywords].some(value => value?.toLocaleLowerCase().includes(term))
        )
      }))
      .filter(group => group.symbols.length > 0)
  }, [builtinGroups, term])

  const customDragStart = (event: React.DragEvent<HTMLElement>, def: CustomSymbolDef) => {
    if (!editor) return
    editor.beginCustomSymbolDrag(def)
    event.dataTransfer.setData('customSymbolId', def.id)
    event.dataTransfer.effectAllowed = 'copy'
  }

  const toggleGroup = (key: string, defaultCollapsed = false) => {
    setCollapsed(prev => {
      const cur = key in prev ? prev[key] : defaultCollapsed
      return { ...prev, [key]: !cur }
    })
  }

  const triggerForkBuiltin = (sym: CustomSymbolDef, groupName: string) => {
    if (!editor) return
    setBuiltinCtxMenu(null)
    editor.finishTool()
    editor.dispatchEvent(
      EditorEvent.MAKE_SYMBOL,
      new EditorEvent('makeSymbol', {
        forkSymbol: {
          ...sym,
          category: groupName || sym.category
        }
      })
    )
  }

  const handleBuiltinContextMenu = (
    event: React.MouseEvent<HTMLElement>,
    sym: CustomSymbolDef,
    groupName: string
  ) => {
    event.preventDefault()
    event.stopPropagation()
    setBuiltinCtxMenu({
      x: Math.max(8, event.clientX),
      y: Math.max(8, event.clientY),
      symbol: sym,
      groupName,
      openedAt: performance.now()
    })
  }

  const handleLoadStarterPack = async () => {
    editor?.finishTool()
    try {
      const { buildStarterCustomSymbolPack } = await import('@/dxEditor/customSymbol/starterPack')
      const pack = buildStarterCustomSymbolPack()
      const payload = serializeCustomSymbolPack(pack.symbols)
      const res = importCustomSymbolPack(payload, 'skip')
      if (!res.ok) {
        message.error(res.message ?? '加载示例图元包失败')
        return
      }
      if (res.imported > 0) {
        message.success({
          key: 'starter-pack-loaded',
          content:
            res.skipped > 0
              ? `已补充加载 ${res.imported} 个示例图元（跳过 ${res.skipped} 个同名项）`
              : `已加载 ${res.imported} 个多行业复合示例图元`,
          duration: 2.2
        })
      } else {
        message.info({
          key: 'starter-pack-loaded',
          content: `示例图元包（${res.skipped} 个）已存在于我的图元，已自动跳过重复项`,
          duration: 2.2
        })
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '加载示例图元包失败')
    }
  }

  const handlePrimaryCreate = (forceTemplate = false) => {
    if (!editor) return
    if (forceTemplate) {
      editor.dispatchEvent(
        EditorEvent.MAKE_SYMBOL,
        new EditorEvent('makeSymbol', { makerSource: 'template' })
      )
      return
    }
    const selected = editor.selector.list
    const hasBakeableSelection =
      selected.length > 0 && inspectSelectionForSymbol(selected).ok
    editor.dispatchEvent(
      EditorEvent.MAKE_SYMBOL,
      new EditorEvent('makeSymbol', {
        makerSource: hasBakeableSelection ? 'selection' : 'template'
      })
    )
  }

  const handleExportPack = (items: readonly CustomSymbolDef[], defaultFile: string) => {
    if (!items.length) return
    try {
      const payload = serializeCustomSymbolPack(items)
      const blob = new Blob([payload], { type: 'application/json;charset=utf-8' })
      FileSaver.saveAs(blob, safePackFilename(defaultFile))
      message.success({
        key: 'symbol-pack-exported',
        content: `已导出 ${items.length} 个自定义图元`,
        duration: 2
      })
    } catch (error) {
      message.error(error instanceof Error ? error.message : '导出图元包失败')
    }
  }

  const handleDownloadCorruptBackup = () => {
    const raw = readCorruptSymbolBackup()
    if (!raw) {
      message.info('当前没有可下载的损坏备份数据')
      return
    }
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' })
    FileSaver.saveAs(blob, 'dx-custom-symbols-corrupt-backup.json')
    message.success({
      key: 'corrupt-backup-downloaded',
      content: '已下载损坏图元库原始备份 (.json)',
      duration: 2.2
    })
  }

  const handleClearCorruptBackup = () => {
    clearCorruptSymbolBackup()
    dismissCorruptRecoveryNotice()
  }

  const handleDeletePersonal = (sym: CustomSymbolDef) => {
    modal.confirm({
      title: `从个人图元库移除「${sym.name}」？`,
      content: '仅从个人图元库移除，当前图纸及历史工程中已放置的该图元不受影响。',
      okText: '确认移除',
      cancelText: '取消',
      okButtonProps: { danger: true },
      centered: true,
      onOk: () => {
        const res = removeCustomSymbol(sym.id)
        if (!res.ok) {
          message.error(res.message)
          return
        }
        message.success({
          key: 'custom-symbol-removed',
          content: `已从个人图元库移除「${sym.name}」`,
          duration: 2
        })
      }
    })
  }

  const handleSaveProjectSymbolToPersonal = (sym: CustomSymbolDef) => {
    const res = upsertCustomSymbol(
      {
        ...sym,
        category: '我的图元',
        updatedAt: Date.now()
      },
      { strategy: 'keepBoth' }
    )
    if (!res.ok) {
      message.error(res.message)
      return
    }
    message.success({
      key: 'project-symbol-saved',
      content: `已存入我的图元「${res.symbol.name}」`,
      duration: 2.2
    })
  }

  const renderSymbolCard = (
    item: EnrichedSymbolItem,
    mode: 'personal' | 'project'
  ) => {
    const { sym, displayName } = item
    const [fitW, fitH] = computeFittedThumbSize(sym.baseSize)
    const portCountText = `${sym.ports.length}口`

    return (
      <div
        key={sym.id}
        className="dx-custom-symbol-card"
        data-symbol-id={mode === 'personal' ? sym.id : undefined}
        data-project-symbol-id={mode === 'project' ? sym.id : undefined}
      >
        <button
          type="button"
          draggable
          aria-label={`放置${sym.name}`}
          title={`点击或拖拽放置「${sym.name}」（${sym.ports.length} 个端口）`}
          className="dx-custom-symbol-tile"
          onDragStart={event => customDragStart(event, sym)}
          onDragEnd={() => editor?.endSymbolDrag()}
          onClick={() => editor?.tool.setActiveTool('addPic', { customSymbol: sym })}
        >
          <span className="dx-custom-port-slot">
            <span
              className="dx-custom-port-badge"
              data-testid={`symbol-port-badge-${sym.id}`}
              aria-hidden="true"
            >
              {portCountText}
            </span>
          </span>
          <span className="dx-custom-symbol-preview">
            <span
              className="dx-custom-symbol-canvas"
              style={{ width: fitW, height: fitH }}
            >
              <img
                src={getCachedThemedSymbolUri(sym.svgSrc, themeProfile)}
                alt={sym.name}
                decoding="async"
                loading="lazy"
                draggable={false}
              />
              <span
                className="dx-custom-xray-overlay"
                data-testid={`symbol-xray-ports-${sym.id}`}
                aria-hidden="true"
              >
                {sym.ports.map((port, idx) => (
                  <i
                    key={idx}
                    className="dx-custom-xray-dot"
                    style={{
                      left: `${port.rx * 100}%`,
                      top: `${port.ry * 100}%`
                    }}
                  />
                ))}
              </span>
            </span>
          </span>
          <span className="dx-custom-symbol-label" title={sym.name}>
            {displayName}
          </span>
        </button>

        {mode === 'personal' ? (
          <div className="dx-custom-symbol-actions">
            <button
              type="button"
              aria-label={`编辑${sym.name}`}
              title={`编辑「${sym.name}」`}
              onClick={() =>
                editor?.dispatchEvent(
                  EditorEvent.MAKE_SYMBOL,
                  new EditorEvent('makeSymbol', { symbolId: sym.id })
                )
              }
            >
              编辑
            </button>
            <button
              type="button"
              className="is-danger"
              aria-label={`删除${sym.name}`}
              title={`从个人图元库移除「${sym.name}」`}
              onClick={() => handleDeletePersonal(sym)}
            >
              删除
            </button>
          </div>
        ) : (
          <div className="dx-custom-symbol-actions">
            <button
              type="button"
              aria-label={`存入我的图元 ${sym.name}`}
              title={`将「${sym.name}」存入本地我的图元`}
              onClick={() => handleSaveProjectSymbolToPersonal(sym)}
            >
              存入我的图元
            </button>
          </div>
        )}
      </div>
    )
  }

  const showBay = onBay && '典型间隔 馈线间隔 断路器 变压器间隔 母联间隔 模板 bay'.includes(term)
  const showPersonalSection = !term || filteredPersonal.length > 0
  const showProjectSection = filteredProjectSymbols.length > 0
  const showCorruptBanner = corruptRecovered
  const hasResults =
    showBay ||
    filteredPersonal.length > 0 ||
    filteredProjectSymbols.length > 0 ||
    filteredWidgets.length > 0 ||
    filteredBuiltinGroups.length > 0

  const personalCollapsed = !term && !!collapsed.__personal__
  const projectCollapsed = !term && !!collapsed.__project__

  return (
    <div className={`dx-library-pane ${className}`}>
      <div className="dx-library-toolbar">
        <Input
          size="small"
          className="dx-library-search"
          prefix={<SearchOutlined className="dx-library-search-icon" />}
          placeholder="搜索图元、分类或实时组件"
          aria-label="搜索图元"
          value={query}
          onChange={event => setQuery(event.target.value)}
          allowClear
        />
      </div>

      <div
        className="dx-library-scroll"
        onScroll={() => {
          if (builtinCtxMenu && performance.now() - builtinCtxMenu.openedAt > 160) {
            setBuiltinCtxMenu(null)
          }
        }}
      >
        {/* 王牌主入口 1：置顶第一位「我的图元」+ 宋韵青绿主按钮「+ 新建图元」 */}
        {showPersonalSection && (
          <section className="dx-library-section dx-personal-top" aria-label="我的图元">
            <div className="dx-personal-header-row">
              <button
                type="button"
                className="dx-library-group-header is-flex"
                aria-expanded={!personalCollapsed}
                onClick={() => toggleGroup('__personal__')}
              >
                <span className="dx-library-group-caret">
                  {personalCollapsed ? <RightOutlined /> : <DownOutlined />}
                </span>
                <span className="dx-library-group-name" title="我的图元">
                  我的图元
                </span>
                <span className="dx-library-group-count">{personalSymbols.length}</span>
              </button>

              {personalSymbols.length === 0 && (
                <button
                  type="button"
                  className="dx-custom-header-import"
                  aria-label="导入图元包"
                  title="导入自定义图元包 (.json)"
                  onClick={() => {
                    editor?.finishTool()
                    setPackImportOpen(true)
                  }}
                >
                  <UploadOutlined />
                </button>
              )}

              <button
                type="button"
                className="dx-custom-primary-create"
                data-testid="library-create-symbol-btn"
                title="新建自定义图元（⌘⌥K）"
                onClick={() => handlePrimaryCreate(false)}
              >
                <PlusOutlined />
                <span>新建图元</span>
              </button>
            </div>

            {showCorruptBanner && (
              <div
                className="dx-custom-corrupt-banner"
                role="status"
                data-testid="custom-symbol-corrupt-notice"
              >
                <div className="dx-corrupt-head">
                  <span>本地图元库数据曾异常损坏，已自动备份原内容并重置为空库。</span>
                  <button
                    type="button"
                    className="dx-corrupt-close"
                    aria-label="关闭图元库恢复提示"
                    title="关闭提示"
                    onClick={() => dismissCorruptRecoveryNotice()}
                  >
                    ×
                  </button>
                </div>
                <div className="dx-corrupt-actions">
                  {corruptRaw && (
                    <button
                      type="button"
                      className="dx-corrupt-btn is-download"
                      onClick={handleDownloadCorruptBackup}
                    >
                      下载损坏备份 (.json)
                    </button>
                  )}
                  <button
                    type="button"
                    className="dx-corrupt-btn"
                    onClick={handleClearCorruptBackup}
                  >
                    清除备份提示
                  </button>
                </div>
              </div>
            )}

            {!personalCollapsed && (
              <>
                {personalSymbols.length === 0 ? (
                  <div
                    className="dx-custom-empty-guide"
                    data-testid="custom-symbol-empty-guide"
                  >
                    <span className="dx-custom-empty-text">暂无自造图元</span>
                    <span className="dx-custom-empty-dot" aria-hidden="true">·</span>
                    <button
                      type="button"
                      className="dx-custom-empty-import-btn"
                      data-testid="load-starter-symbol-pack"
                      aria-label="导入示例"
                      title="加载 6 个行业示例自定义图元包"
                      onClick={handleLoadStarterPack}
                    >
                      导入示例
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="dx-custom-toolbar">
                      <button
                        type="button"
                        className="dx-custom-mini-btn"
                        data-testid="load-starter-symbol-pack"
                        aria-label="加载示例图元包"
                        title="加载 6 个行业示例自定义图元包（已存在项自动跳过）"
                        onClick={handleLoadStarterPack}
                      >
                        示例包
                      </button>
                      <button
                        type="button"
                        className="dx-custom-mini-btn"
                        aria-label="导入图元包"
                        title="导入自定义图元包 (.json)"
                        onClick={() => {
                          editor?.finishTool()
                          setPackImportOpen(true)
                        }}
                      >
                        导入包
                      </button>
                      <button
                        type="button"
                        className="dx-custom-mini-btn"
                        aria-label="导出图元包"
                        title="导出我的图元包 (.json)"
                        disabled={personalSymbols.length === 0}
                        onClick={() => handleExportPack(personalSymbols, '我的自定义图元包.json')}
                      >
                        导出包
                      </button>
                    </div>

                    {showCategoryFolders ? (
                      <div className="dx-custom-folders">
                        {categoryBuckets.map(bucket => {
                          const catKey = `__cat__:${bucket.group}`
                          const catCollapsed = !term && !!collapsed[catKey]
                          return (
                            <div
                              key={bucket.group}
                              className="dx-custom-folder"
                              data-testid={`custom-category-group-${bucket.group}`}
                            >
                              <button
                                type="button"
                                className="dx-custom-folder-head"
                                aria-expanded={!catCollapsed}
                                onClick={() => toggleGroup(catKey)}
                              >
                                <span className="dx-library-group-caret">
                                  {catCollapsed ? <RightOutlined /> : <DownOutlined />}
                                </span>
                                <span className="dx-custom-folder-title" title={bucket.group}>
                                  {bucket.group}
                                </span>
                                <span className="dx-library-group-count">{bucket.totalCount}</span>
                              </button>

                              {!catCollapsed && (
                                <div className="dx-custom-folder-body">
                                  {bucket.directItems.length > 0 && (
                                    <div className="dx-custom-grid">
                                      {bucket.directItems.map(item => renderSymbolCard(item, 'personal'))}
                                    </div>
                                  )}
                                  {bucket.subgroups.map(sub => (
                                    <div
                                      key={sub.subgroup}
                                      className="dx-custom-subfolder"
                                      data-testid={`custom-subcategory-${bucket.group}-${sub.subgroup}`}
                                    >
                                      <div className="dx-custom-subfolder-head" title={`${bucket.group} / ${sub.subgroup}`}>
                                        <span>{sub.subgroup}</span>
                                        <small>{sub.items.length}</small>
                                      </div>
                                      <div className="dx-custom-grid">
                                        {sub.items.map(item => renderSymbolCard(item, 'personal'))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="dx-custom-grid">
                        {filteredPersonal.map(item => renderSymbolCard(item, 'personal'))}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        )}

        {showProjectSection && (
          <section className="dx-library-section" aria-label="当前工程图元">
            <button
              type="button"
              className="dx-library-group-header"
              aria-expanded={!projectCollapsed}
              onClick={() => toggleGroup('__project__')}
            >
              <span className="dx-library-group-caret">
                {projectCollapsed ? <RightOutlined /> : <DownOutlined />}
              </span>
              <span className="dx-library-group-name" title="当前工程图元">
                当前工程图元
              </span>
              <span className="dx-library-group-count">{filteredProjectSymbols.length}</span>
            </button>

            {!projectCollapsed && (
              <>
                <div className="dx-custom-toolbar">
                  <button
                    type="button"
                    className="dx-custom-mini-btn"
                    aria-label="导出工程图元包"
                    title="将当前工程使用的自定义图元导出为 .json 图元包"
                    onClick={() =>
                      handleExportPack(
                        projectSymbols,
                        `${editor?.project.name || '当前工程'}-图元包.json`
                      )
                    }
                  >
                    导出当前工程图元包
                  </button>
                </div>
                <div className="dx-custom-grid">
                  {filteredProjectSymbols.map(item => renderSymbolCard(item, 'project'))}
                </div>
              </>
            )}
          </section>
        )}

        {showBay && (
          <button className="dx-library-bay" onClick={onBay} aria-label="典型间隔">
            <PartitionOutlined />
            <span>典型间隔</span>
            <small>馈线 · 主变 · 母联</small>
            <RightOutlined />
          </button>
        )}

        {filteredWidgets.length > 0 && (
          <section className="dx-library-section" aria-label="实时组件">
            <div className="dx-library-section-title">实时组件</div>
            <div className="dx-library-widgets">
              {filteredWidgets.map(widget => (
                <button
                  key={widget.kind}
                  type="button"
                  className="dx-library-widget-btn"
                  title={widget.label}
                  onClick={() => onWidget?.(widget.kind)}
                >
                  <span className="dx-library-widget-icon" aria-hidden="true">
                    {widget.icon}
                  </span>
                  <span className="dx-library-widget-label" title={widget.label}>
                    {widget.label}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {filteredBuiltinGroups.map(group => {
          const isCollapsed =
            !term &&
            (group.key in collapsed ? collapsed[group.key] : group.defaultCollapsed)
          return (
            <section
              key={group.key}
              className="dx-library-section"
              data-testid={`builtin-group-${group.key}`}
            >
              <button
                type="button"
                className="dx-library-group-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(group.key, group.defaultCollapsed)}
              >
                <span className="dx-library-group-caret">
                  {isCollapsed ? <RightOutlined /> : <DownOutlined />}
                </span>
                <span className="dx-library-group-name" title={group.name}>
                  {group.name}
                </span>
                <span className="dx-library-group-count">{group.symbols.length}</span>
              </button>

              {!isCollapsed && (
                <div className="dx-library-grid">
                  {group.symbols.map(sym => (
                    <div
                      key={sym.id}
                      className="dx-library-tile-wrap"
                      onContextMenu={event =>
                        handleBuiltinContextMenu(event, sym, group.name)
                      }
                    >
                      <button
                        type="button"
                        draggable
                        aria-label={`放置${sym.name}`}
                        title={`点击或拖拽放置${sym.name}（右键可复制定制）`}
                        className="dx-library-symbol-tile"
                        onDragStart={event => customDragStart(event, sym)}
                        onDragEnd={() => editor?.endSymbolDrag()}
                        onClick={() =>
                          editor?.tool.setActiveTool('addPic', { customSymbol: sym })
                        }
                      >
                        <span className="dx-library-symbol-preview">
                          <img
                            src={getCachedThemedSymbolUri(sym.svgSrc, themeProfile)}
                            alt={sym.name}
                            decoding="async"
                            loading="lazy"
                            draggable={false}
                            className="dx-library-symbol-icon is-pure-vector"
                          />
                        </span>
                        <span className="dx-library-symbol-label" title={sym.name}>
                          {sym.name}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="dx-library-tile-fork"
                        data-testid={`fork-builtin-${sym.id}`}
                        aria-label={`定制${sym.name}`}
                        title="复制并定制端口/外观"
                        onClick={event => {
                          event.stopPropagation()
                          triggerForkBuiltin(sym, group.name)
                        }}
                      >
                        <svg viewBox="0 0 16 16" aria-hidden="true">
                          <path
                            d="M11.6 2.2L13.8 4.4L5.6 12.6L2.5 13.5L3.4 10.4Z M9.9 3.9L12.1 6.1"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )
        })}

        {!hasResults && (
          <div className="dx-library-empty">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未找到匹配图元" />
          </div>
        )}
      </div>

      {builtinCtxMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={builtinMenuRef}
            role="menu"
            aria-label={`内置图元操作 · ${builtinCtxMenu.symbol.name}`}
            data-testid="builtin-symbol-context-menu"
            className="dx-builtin-context-menu"
            style={{
              left: builtinCtxMenu.x,
              top: builtinCtxMenu.y
            }}
          >
            <button
              type="button"
              role="menuitem"
              className="dx-builtin-context-item"
              onClick={() =>
                triggerForkBuiltin(builtinCtxMenu.symbol, builtinCtxMenu.groupName)
              }
            >
              复制并送入制作器定制
            </button>
          </div>,
          document.body
        )}

      {packImportOpen && (
        <LazyChunkBoundary onError={() => setPackImportOpen(false)}>
          <SymbolPackImportModal
            open={packImportOpen}
            onClose={() => setPackImportOpen(false)}
          />
        </LazyChunkBoundary>
      )}
    </div>
  )
}

export default PicAssets
