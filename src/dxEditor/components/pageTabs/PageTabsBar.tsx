import { useCallback, useEffect, useRef, useState } from 'react'
import { App as AntApp, Dropdown, Popover, Tooltip, type MenuProps } from 'antd'
import {
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  EllipsisOutlined,
  HomeOutlined,
  PlusOutlined
} from '@ant-design/icons'
import type { EditorPageSummary, EditorView } from '@/dxEditor'
import { EditorEvent } from '@/dxEditor/event'
import { MAX_PAGE_NAME_LENGTH, MAX_PAGES } from '@/monitor/model'
import './pageTabs.scss'

function useIsCompactMobile(): boolean {
  const [mobile, setMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  )
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const sync = () => setMobile(mq.matches || window.innerWidth < 768)
    sync()
    mq.addEventListener('change', sync)
    window.addEventListener('resize', sync)
    return () => {
      mq.removeEventListener('change', sync)
      window.removeEventListener('resize', sync)
    }
  }, [])
  return mobile
}

export default function PageTabsBar({ editor }: { editor?: EditorView }) {
  const { message, modal } = AntApp.useApp()
  const isMobile = useIsCompactMobile()
  const [pages, setPages] = useState<EditorPageSummary[]>([])
  const [activeId, setActiveId] = useState<string>('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetRenaming, setSheetRenaming] = useState(false)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const skipBlurCommitRef = useRef(false)
  const activeTabElRef = useRef<HTMLDivElement>(null)

  const syncPages = useCallback(() => {
    if (!editor) return
    setPages(editor.getPageSummaries())
    setActiveId(editor.getActivePageId())
  }, [editor])

  useEffect(() => {
    if (!editor) return
    syncPages()
    const events = [
      EditorEvent.PAGE_CHANGE,
      EditorEvent.HISTORY_CHANGE,
      EditorEvent.ADD,
      EditorEvent.REMOVE
    ]
    for (const ev of events) editor.addEventListener(ev, syncPages)
    return () => {
      for (const ev of events) editor.removeEventListener(ev, syncPages)
    }
  }, [editor, syncPages])

  useEffect(() => {
    if (renamingId) {
      const timer = window.setTimeout(() => {
        renameInputRef.current?.focus()
        renameInputRef.current?.select()
      }, 0)
      return () => window.clearTimeout(timer)
    }
  }, [renamingId])

  useEffect(() => {
    activeTabElRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId, pages.length])

  if (!editor || pages.length === 0) return null

  const activeIndex = Math.max(0, pages.findIndex(p => p.id === activeId))
  const activePage = pages[activeIndex] ?? pages[0]
  const atMaxPages = pages.length >= MAX_PAGES
  const isSinglePage = pages.length === 1
  const maxLimitTip = `单工程最多支持 ${MAX_PAGES} 个页面`

  const handleSwitch = (pageId: string) => {
    if (pageId === activeId) return
    try {
      editor.switchPage(pageId)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '切换页面失败')
    }
  }

  const handleAddPage = () => {
    if (atMaxPages) {
      message.warning(maxLimitTip)
      return
    }
    try {
      editor.addPage()
    } catch (err) {
      message.error(err instanceof Error ? err.message : '新建页面失败')
    }
  }

  const startInlineRename = (target: EditorPageSummary) => {
    skipBlurCommitRef.current = false
    setRenamingId(target.id)
    setRenameDraft(target.name)
  }

  const commitRename = (pageId: string, rawName: string) => {
    const trimmed = rawName.trim()
    setRenamingId(null)
    setSheetRenaming(false)
    if (!trimmed) return
    const existing = pages.find(p => p.id === pageId)
    if (existing && existing.name === trimmed) return
    try {
      editor.renamePage(pageId, trimmed)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '重命名页面失败')
    }
  }

  const handleDuplicate = (target: EditorPageSummary) => {
    if (atMaxPages) {
      message.warning(maxLimitTip)
      return
    }
    try {
      editor.duplicatePage(target.id)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '复制页面失败')
    }
  }

  const handleSetHome = (target: EditorPageSummary) => {
    try {
      editor.setHomePage(target.id)
    } catch (err) {
      message.error(err instanceof Error ? err.message : '设为首页失败')
    }
  }

  const handleDelete = (target: EditorPageSummary) => {
    if (pages.length <= 1) return
    const executeDelete = () => {
      try {
        editor.deletePage(target.id)
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除页面失败')
      }
    }
    if (target.objectCount > 0) {
      modal.confirm({
        title: `确认删除页面「${target.name}」？`,
        content: `该页面包含 ${target.objectCount} 个图元。删除后将移除该页全部图元，并自动清理其他页面指向该页的下钻链接。`,
        okText: '确认删除',
        cancelText: '取消',
        okButtonProps: { danger: true },
        autoFocusButton: 'cancel',
        centered: true,
        onOk: executeDelete
      })
      return
    }
    executeDelete()
  }

  const buildPageActionMenu = (target: EditorPageSummary, index: number): MenuProps => ({
    items: [
      {
        key: 'rename',
        icon: <EditOutlined />,
        label: '重命名',
        onClick: () => startInlineRename(target)
      },
      {
        key: 'duplicate',
        icon: <CopyOutlined />,
        label: atMaxPages ? `复制页面（已达 ${MAX_PAGES} 页上限）` : '复制页面',
        disabled: atMaxPages,
        onClick: () => handleDuplicate(target)
      },
      {
        key: 'home',
        icon: <HomeOutlined />,
        label: index === 0 ? '设为首页（当前已是首页）' : '设为首页',
        disabled: index === 0,
        onClick: () => handleSetHome(target)
      },
      { type: 'divider' },
      {
        key: 'delete',
        icon: <DeleteOutlined />,
        danger: true,
        label: '删除页面',
        disabled: pages.length <= 1,
        onClick: () => handleDelete(target)
      }
    ]
  })

  const sheetContent = (
    <div className="dx-page-sheet" role="region" aria-label="全部页面列表">
      <div className="dx-page-sheet__head">
        <span>页面导航 ({pages.length}/{MAX_PAGES})</span>
        <Tooltip title={atMaxPages ? maxLimitTip : undefined} arrow={false}>
          <span className="dx-page-tabs__add-wrap" title={atMaxPages ? maxLimitTip : '新建页面'}>
            <button
              type="button"
              className="dx-page-sheet__add"
              aria-label="在列表中新建页面"
              disabled={atMaxPages}
              onClick={() => {
                handleAddPage()
                if (!isMobile) setSheetOpen(false)
              }}
            >
              <PlusOutlined />
              <span>新建页</span>
            </button>
          </span>
        </Tooltip>
      </div>
      <div className="dx-page-sheet__list" role="listbox" aria-label="选择切换页面">
        {pages.map((p, idx) => {
          const current = p.id === activeId
          return (
            <div key={p.id} className={'dx-page-sheet__row' + (current ? ' is-active' : '')}>
              <button
                type="button"
                role="option"
                aria-selected={current}
                className="dx-page-sheet__select"
                title={p.name}
                onClick={() => {
                  handleSwitch(p.id)
                  setSheetOpen(false)
                  setSheetRenaming(false)
                }}
              >
                <span className="dx-page-sheet__idx">{idx + 1}.</span>
                <span className="dx-page-sheet__title">{p.name}</span>
                {idx === 0 && <span className="dx-page-sheet__home-tag">首页</span>}
              </button>
            </div>
          )
        })}
      </div>
      {isMobile && !sheetRenaming && (
        <div className="dx-page-sheet__actions">
          <button
            type="button"
            onClick={() => {
              setRenameDraft(activePage.name)
              setSheetRenaming(true)
            }}
          >
            重命名当前页
          </button>
          <button
            type="button"
            disabled={atMaxPages}
            title={atMaxPages ? maxLimitTip : '复制当前页面'}
            onClick={() => {
              handleDuplicate(activePage)
              setSheetOpen(false)
            }}
          >
            复制页面
          </button>
          <button
            type="button"
            disabled={activeIndex === 0}
            onClick={() => {
              handleSetHome(activePage)
              setSheetOpen(false)
            }}
          >
            设为首页
          </button>
          <button
            type="button"
            className="is-danger"
            disabled={pages.length <= 1}
            onClick={() => {
              setSheetOpen(false)
              handleDelete(activePage)
            }}
          >
            删除页面
          </button>
        </div>
      )}
      {isMobile && sheetRenaming && (
        <form
          className="dx-page-sheet__rename-bar"
          onSubmit={e => {
            e.preventDefault()
            commitRename(activePage.id, renameDraft)
          }}
        >
          <input
            aria-label="输入页面名称"
            maxLength={MAX_PAGE_NAME_LENGTH}
            value={renameDraft}
            autoFocus
            onChange={e => setRenameDraft(e.target.value)}
          />
          <button type="submit">确定</button>
        </form>
      )}
    </div>
  )

  // 移动端 < 768px：折叠为单触控下拉胶囊（当前页名 (1/2) ▾）
  if (isMobile) {
    return (
      <nav className="dx-page-tabs is-mobile" aria-label="工程页面导航">
        <Popover
          trigger="click"
          open={sheetOpen}
          onOpenChange={next => {
            setSheetOpen(next)
            if (!next) setSheetRenaming(false)
          }}
          placement="bottomLeft"
          overlayClassName="dx-page-popover"
          arrow={false}
          content={sheetContent}
        >
          <button
            type="button"
            className="dx-page-tabs__mobile-trigger"
            aria-label="切换或管理页面"
            aria-expanded={sheetOpen}
            title={`${activePage.name} (${activeIndex + 1}/${pages.length})`}
          >
            <span className="dx-page-tabs__mobile-name">{activePage.name}</span>
            <span className="dx-page-tabs__mobile-count">
              ({activeIndex + 1}/{pages.length})
            </span>
            <DownOutlined aria-hidden="true" />
          </button>
        </Popover>
      </nav>
    )
  }

  // 桌面单页默认态：极简轻胶囊「主画面 · + 加页」
  if (isSinglePage && renamingId !== activePage.id) {
    return (
      <nav className="dx-page-tabs is-single" aria-label="工程页面导航">
        <Dropdown trigger={['contextMenu']} menu={buildPageActionMenu(activePage, 0)}>
          <span
            className="dx-page-tabs__single-name"
            title={`${activePage.name}（双击重命名 · 右键更多操作）`}
            onDoubleClick={() => startInlineRename(activePage)}
          >
            {activePage.name}
          </span>
        </Dropdown>
        <span className="dx-page-tabs__dot" aria-hidden="true">·</span>
        <button
          type="button"
          className="dx-page-tabs__quick-add"
          aria-label="新建页面"
          title="新建子画面页面"
          onClick={handleAddPage}
        >
          + 加页
        </button>
      </nav>
    )
  }

  // 桌面多页态（或单页原地重命名态）
  return (
    <nav className="dx-page-tabs is-multi" aria-label="工程页面导航">
      <div className="dx-page-tabs__scroll" role="tablist" aria-label="页面页签">
        {pages.map((page, index) => {
          const isActive = page.id === activeId
          const isRenaming = renamingId === page.id
          return (
            <Dropdown key={page.id} trigger={['contextMenu']} menu={buildPageActionMenu(page, index)}>
              <div
                ref={isActive ? activeTabElRef : undefined}
                className={'dx-page-tabs__item' + (isActive ? ' is-active' : '')}
              >
                {isRenaming ? (
                  <input
                    ref={renameInputRef}
                    className="dx-page-tabs__rename-input"
                    aria-label="重命名页面"
                    maxLength={MAX_PAGE_NAME_LENGTH}
                    value={renameDraft}
                    onChange={e => setRenameDraft(e.target.value)}
                    onBlur={() => {
                      if (skipBlurCommitRef.current) {
                        skipBlurCommitRef.current = false
                        return
                      }
                      commitRename(page.id, renameDraft)
                    }}
                    onKeyDown={e => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        e.currentTarget.blur()
                      } else if (e.key === 'Escape') {
                        e.preventDefault()
                        skipBlurCommitRef.current = true
                        setRenamingId(null)
                      }
                    }}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className="dx-page-tabs__tab-btn"
                      title={
                        index === 0
                          ? `${page.name}（首页 · 双击重命名）`
                          : `${page.name}（双击重命名）`
                      }
                      onClick={() => handleSwitch(page.id)}
                      onDoubleClick={() => startInlineRename(page)}
                    >
                      {index === 0 && <i className="dx-page-tabs__home-dot" aria-hidden="true" />}
                      <span className="dx-page-tabs__tab-label">{page.name}</span>
                    </button>
                    {isActive && (
                      <Dropdown trigger={['click']} menu={buildPageActionMenu(page, index)}>
                        <button
                          type="button"
                          className="dx-page-tabs__more-btn"
                          aria-label={`页面操作 ${page.name}`}
                          title="页面操作（重命名 / 复制 / 设为首页 / 删除）"
                          onClick={e => e.stopPropagation()}
                        >
                          <EllipsisOutlined />
                        </button>
                      </Dropdown>
                    )}
                  </>
                )}
              </div>
            </Dropdown>
          )
        })}
      </div>

      <div className="dx-page-tabs__tools">
        <Tooltip title={atMaxPages ? maxLimitTip : '新建页面'} arrow={false}>
          <span
            className="dx-page-tabs__add-wrap"
            title={atMaxPages ? maxLimitTip : '新建页面'}
          >
            <button
              type="button"
              className="dx-page-tabs__icon-btn"
              aria-label="新建页面"
              disabled={atMaxPages}
              onClick={handleAddPage}
            >
              <PlusOutlined />
            </button>
          </span>
        </Tooltip>

        {pages.length > 1 && (
          <Popover
            trigger="click"
            open={sheetOpen}
            onOpenChange={setSheetOpen}
            placement="bottomLeft"
            overlayClassName="dx-page-popover"
            arrow={false}
            content={sheetContent}
          >
            <button
              type="button"
              className="dx-page-tabs__jump-btn"
              aria-label="全部页面"
              aria-expanded={sheetOpen}
              title={`全部页面 (${activeIndex + 1}/${pages.length})`}
            >
              <span>全部页面</span>
              <DownOutlined aria-hidden="true" />
            </button>
          </Popover>
        )}
      </div>
    </nav>
  )
}
