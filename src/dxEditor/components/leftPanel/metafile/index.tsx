/*
 * @Description: 图元与实时组件库（含我的图元个人库、当前工程图元离线提取与图元包导入导出）
 * @Author: ldx
 * @Date: 2023-12-21 11:03:37
 */
import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { App as AntApp, Empty, Input } from 'antd'
import FileSaver from 'file-saver'
import {
  BarChartOutlined,
  BulbOutlined,
  DownOutlined,
  FieldNumberOutlined,
  LineChartOutlined,
  RightOutlined,
  PartitionOutlined,
  SearchOutlined
} from '@ant-design/icons'

import type { EditorView } from '@/dxEditor'
import { resolveCanvasThemeProfile, rewriteSvgDataUri } from '@/dxEditor/canvasThemeAdapter'
import EditorContext from '@/dxEditor/context'
import {
  dismissCorruptRecoveryNotice,
  extractProjectCustomSymbols,
  hasPendingCorruptRecoveryNotice,
  listCustomSymbols,
  loadCustomSymbolLibrary,
  removeCustomSymbol,
  serializeCustomSymbolPack,
  subscribeCustomSymbols,
  upsertCustomSymbol,
  type CustomSymbolDef
} from '@/dxEditor/customSymbol'
import SymbolPackImportModal from '@/dxEditor/customSymbol/SymbolPackImportModal'
import { EditorEvent } from '@/dxEditor/event'
import { getWorkbenchTheme, subscribeWorkbenchTheme } from '@/dxEditor/theme'

import imgGroups, { SymbolItem } from './imgs'

export type WidgetKind = 'readout' | 'lamp' | 'bar' | 'trend'

type Props = {
  editor?: EditorView
  onWidget?: (kind: WidgetKind) => void
  onBay?: () => void
  className?: string
}

const WIDGETS: { kind: WidgetKind; label: string; keywords: string; icon: React.ReactNode }[] = [
  { kind: 'readout', label: '数值', keywords: '数值 实时 读数 readout', icon: <FieldNumberOutlined /> },
  { kind: 'lamp', label: '指示灯', keywords: '指示灯 状态灯 信号 lamp', icon: <BulbOutlined /> },
  { kind: 'bar', label: '进度', keywords: '进度 进度条 负荷 bar', icon: <BarChartOutlined /> },
  { kind: 'trend', label: '趋势', keywords: '趋势 曲线 历史 trend', icon: <LineChartOutlined /> }
]

function matchesCustomSymbol(sym: CustomSymbolDef, term: string): boolean {
  if (!term) return true
  const fields = [sym.name, sym.category, ...sym.keywords]
  return fields.some(val => val && val.toLocaleLowerCase().includes(term))
}

function safePackFilename(base: string): string {
  const cleaned = base.trim().replace(/[\\/:*?"<>|\p{Cc}\p{Cs}]/gu, '_').trim() || '自定义图元包'
  return cleaned.endsWith('.json') ? cleaned : `${cleaned}.json`
}

const PicAssets: React.FC<Props> = ({ editor: editorProp, onWidget, onBay, className = '' }) => {
  const { message, modal } = AntApp.useApp()
  const contextEditor = useContext(EditorContext)
  const editor = editorProp ?? contextEditor
  const theme = useSyncExternalStore(subscribeWorkbenchTheme, getWorkbenchTheme)
  const themeProfile = useMemo(() => resolveCanvasThemeProfile(undefined, theme, true), [theme])

  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [selectedCategory, setSelectedCategory] = useState<string>('__all__')
  const [packImportOpen, setPackImportOpen] = useState(false)

  const [{ symbols: personalSymbols, recovered: corruptRecovered }, setLibraryState] = useState(() => {
    const loaded = loadCustomSymbolLibrary()
    return {
      symbols: loaded.symbols,
      recovered: loaded.recoveredFromCorrupt || hasPendingCorruptRecoveryNotice()
    }
  })

  const [projectSymbols, setProjectSymbols] = useState<CustomSymbolDef[]>(() =>
    editor ? extractProjectCustomSymbols(editor.tree) : []
  )

  useEffect(() => {
    return subscribeCustomSymbols(() => {
      setLibraryState({
        symbols: listCustomSymbols(),
        recovered: hasPendingCorruptRecoveryNotice()
      })
    })
  }, [])

  useEffect(() => {
    if (!editor) {
      setProjectSymbols([])
      return
    }
    const syncProjectSymbols = () => {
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

  const term = query.trim().toLocaleLowerCase()

  const personalCategories = useMemo(() => {
    const cats = new Set<string>()
    for (const sym of personalSymbols) {
      cats.add(sym.category.trim() || '我的图元')
    }
    return Array.from(cats)
  }, [personalSymbols])

  useEffect(() => {
    if (selectedCategory !== '__all__' && !personalCategories.includes(selectedCategory)) {
      setSelectedCategory('__all__')
    }
  }, [personalCategories, selectedCategory])

  const filteredPersonal = useMemo(() => {
    return personalSymbols.filter(sym => {
      if (term) return matchesCustomSymbol(sym, term)
      if (selectedCategory !== '__all__') {
        return (sym.category.trim() || '我的图元') === selectedCategory
      }
      return true
    })
  }, [personalSymbols, selectedCategory, term])

  const filteredProjectSymbols = useMemo(() => {
    return projectSymbols.filter(sym => matchesCustomSymbol(sym, term))
  }, [projectSymbols, term])

  const filteredWidgets = useMemo(() => {
    if (!term) return WIDGETS
    return WIDGETS.filter(
      item =>
        item.label.toLocaleLowerCase().includes(term) ||
        item.keywords.toLocaleLowerCase().includes(term)
    )
  }, [term])

  const filteredGroups = useMemo(() => {
    if (!term) return imgGroups
    return imgGroups
      .map(group => ({
        ...group,
        children: group.children.filter(img =>
          [img.name, img.keywords].some(value => value?.toLocaleLowerCase().includes(term))
        )
      }))
      .filter(group => group.children.length > 0)
  }, [term])

  const dragstart = (event: React.DragEvent<HTMLElement>, item: SymbolItem) => {
    if (!editor) return
    editor.beginSymbolDrag(item)
    event.dataTransfer.setData('img', item.url)
    event.dataTransfer.setData('name', item.name)
    event.dataTransfer.effectAllowed = 'copy'
  }

  const customDragStart = (event: React.DragEvent<HTMLElement>, def: CustomSymbolDef) => {
    if (!editor) return
    editor.beginCustomSymbolDrag(def)
    event.dataTransfer.setData('customSymbolId', def.id)
    event.dataTransfer.effectAllowed = 'copy'
  }

  const toggleGroup = (key: string) => {
    setCollapsed(prev => ({ ...prev, [key]: !prev[key] }))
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

  const showBay = onBay && '典型间隔 馈线间隔 断路器 变压器间隔 母联间隔 模板 bay'.includes(term)
  const showPersonalSection = !term || filteredPersonal.length > 0
  const showProjectSection = filteredProjectSymbols.length > 0
  const hasResults =
    showBay ||
    filteredPersonal.length > 0 ||
    filteredProjectSymbols.length > 0 ||
    filteredWidgets.length > 0 ||
    filteredGroups.length > 0

  const personalCollapsed = !term && !!collapsed.__personal__
  const projectCollapsed = !term && !!collapsed.__project__

  return (
    <div className={`dx-library-pane ${className}`}>
      <div className="dx-library-toolbar">
        <Input
          size="small"
          className="dx-library-search"
          prefix={<SearchOutlined className="dx-library-search-icon" />}
          placeholder="搜索图元或实时组件"
          aria-label="搜索图元"
          value={query}
          onChange={event => setQuery(event.target.value)}
          allowClear
        />
      </div>

      <div className="dx-library-scroll">
        {showBay && (
          <button className="dx-library-bay" onClick={onBay} aria-label="典型间隔">
            <PartitionOutlined />
            <span>典型间隔</span>
            <small>馈线 · 主变 · 母联</small>
            <RightOutlined />
          </button>
        )}

        {showPersonalSection && (
          <section className="dx-library-section" aria-label="我的图元">
            <button
              type="button"
              className="dx-library-group-header"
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

            {corruptRecovered && (
              <div
                className="dx-custom-corrupt-banner"
                role="status"
                data-testid="custom-symbol-corrupt-notice"
              >
                <span>本地图元库数据曾异常损坏，已自动备份原内容并重置为空库。</span>
                <button
                  type="button"
                  aria-label="关闭图元库恢复提示"
                  title="关闭提示"
                  onClick={() => dismissCorruptRecoveryNotice()}
                >
                  ×
                </button>
              </div>
            )}

            {!personalCollapsed && (
              <>
                <div className="dx-custom-toolbar">
                  <button
                    type="button"
                    className="dx-custom-mini-btn"
                    aria-label="新建自定义图元"
                    title="将画布当前选中图形制作为自定义图元"
                    onClick={() => editor?.dispatchEvent(EditorEvent.MAKE_SYMBOL, new EditorEvent('makeSymbol'))}
                  >
                    新建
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
                {!term && personalCategories.length > 1 && (
                  <div className="dx-custom-cats" role="tablist" aria-label="我的图元分类筛选">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selectedCategory === '__all__'}
                      title="全部"
                      className={`dx-custom-cat-pill${selectedCategory === '__all__' ? ' is-active' : ''}`}
                      onClick={() => setSelectedCategory('__all__')}
                    >
                      全部
                    </button>
                    {personalCategories.map(cat => (
                      <button
                        key={cat}
                        type="button"
                        role="tab"
                        aria-selected={selectedCategory === cat}
                        title={cat}
                        className={`dx-custom-cat-pill${selectedCategory === cat ? ' is-active' : ''}`}
                        onClick={() => setSelectedCategory(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                )}

                {filteredPersonal.length === 0 ? (
                  <p className="dx-custom-empty-hint">
                    框选画布图形点「新建」，或「导入」团队图元包。
                  </p>
                ) : (
                  <div className="dx-custom-grid">
                    {filteredPersonal.map(sym => (
                      <div key={sym.id} className="dx-custom-symbol-card" data-symbol-id={sym.id}>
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
                          <span className="dx-custom-symbol-preview">
                            <img
                              src={rewriteSvgDataUri(sym.svgSrc, themeProfile)}
                              alt={sym.name}
                              draggable={false}
                            />
                          </span>
                          <span className="dx-custom-symbol-label" title={sym.name}>
                            {sym.name}
                          </span>
                        </button>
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
                      </div>
                    ))}
                  </div>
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
                {filteredProjectSymbols.map(sym => (
                  <div key={sym.id} className="dx-custom-symbol-card" data-project-symbol-id={sym.id}>
                    <button
                      type="button"
                      draggable
                      aria-label={`放置${sym.name}`}
                      title={`点击或拖拽复用当前工程图元「${sym.name}」（${sym.ports.length} 个端口）`}
                      className="dx-custom-symbol-tile"
                      onDragStart={event => customDragStart(event, sym)}
                      onDragEnd={() => editor?.endSymbolDrag()}
                      onClick={() => editor?.tool.setActiveTool('addPic', { customSymbol: sym })}
                    >
                      <span className="dx-custom-symbol-preview">
                        <img
                          src={rewriteSvgDataUri(sym.svgSrc, themeProfile)}
                          alt={sym.name}
                          draggable={false}
                        />
                      </span>
                      <span className="dx-custom-symbol-label" title={sym.name}>
                        {sym.name}
                      </span>
                    </button>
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
                  </div>
                ))}
              </div>
              </>
            )}
          </section>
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

        {filteredGroups.map(group => {
          const isCollapsed = !term && !!collapsed[group.key]
          return (
            <section key={group.key} className="dx-library-section">
              <button
                type="button"
                className="dx-library-group-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(group.key)}
              >
                <span className="dx-library-group-caret">
                  {isCollapsed ? <RightOutlined /> : <DownOutlined />}
                </span>
                <span className="dx-library-group-name" title={group.name}>
                  {group.name}
                </span>
                <span className="dx-library-group-count">{group.children.length}</span>
              </button>
              {!isCollapsed && (
                <div className="dx-library-grid">
                  {group.children.map(img => (
                    <button
                      key={img.id}
                      type="button"
                      draggable
                      aria-label={`放置${img.name}`}
                      title={`点击或拖拽放置${img.name}`}
                      className="dx-library-symbol-tile"
                      onDragStart={event => dragstart(event, img)}
                      onDragEnd={() => editor?.endSymbolDrag()}
                      onClick={() => editor?.tool.setActiveTool('addPic', { src: img.url, name: img.name })}
                    >
                      <span className="dx-library-symbol-preview">
                        <img
                          src={img.url}
                          alt={img.name}
                          draggable={false}
                          className="dx-library-symbol-icon"
                        />
                      </span>
                      <span className="dx-library-symbol-label" title={img.name}>
                        {img.name}
                      </span>
                    </button>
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

      <SymbolPackImportModal open={packImportOpen} onClose={() => setPackImportOpen(false)} />
    </div>
  )
}

export default PicAssets
