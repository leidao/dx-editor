import { DownOutlined } from '@ant-design/icons'
import type { RefObject } from 'react'
import type { DrawingPage } from '../model'

export interface PreviewPageNavProps {
  pages: DrawingPage[]
  pageById: ReadonlyMap<string, DrawingPage>
  currentPage: DrawingPage
  navStack: string[]
  pageMenuOpen: boolean
  pageNavRef: RefObject<HTMLDivElement>
  onToggleMenu: () => void
  onNavigateBack: () => void
  onNavigateToCrumb: (index: number) => void
  onDirectPageSelect: (pageId: string) => void
}

export default function PreviewPageNav({
  pages,
  pageById,
  currentPage,
  navStack,
  pageMenuOpen,
  pageNavRef,
  onToggleMenu,
  onNavigateBack,
  onNavigateToCrumb,
  onDirectPageSelect
}: PreviewPageNavProps) {
  return (
    <div className="dx-run-page-nav" ref={pageNavRef} data-testid="preview-page-nav">
      {navStack.length <= 1 ? (
        <button
          type="button"
          className="dx-run-page-switcher"
          aria-label="切换运行页面"
          aria-haspopup="listbox"
          aria-expanded={pageMenuOpen}
          title={`当前页面：${currentPage.name}（点击切换页面）`}
          onClick={onToggleMenu}
        >
          <span className="dx-run-page-current">{currentPage.name}</span>
          <span className="dx-run-page-count">
            ({Math.max(1, pages.findIndex(p => p.id === currentPage.id) + 1)}/{pages.length})
          </span>
          <DownOutlined aria-hidden />
        </button>
      ) : (
        <>
          <button
            type="button"
            className="dx-run-page-back"
            aria-label="返回上一页"
            title="返回上一级画面 (Alt+←)"
            onClick={onNavigateBack}
          >
            <span aria-hidden="true">←</span>
            <span>返回</span>
          </button>
          <nav className="dx-run-breadcrumbs" aria-label="画面路径面包屑">
            {navStack.map((pid, idx) => {
              const pageItem = pageById.get(pid)
              const label = pageItem?.name ?? pid
              const isLast = idx === navStack.length - 1
              return (
                <span
                  key={`${pid}-${idx}`}
                  style={{ display: 'inline-flex', alignItems: 'center', minWidth: 0 }}
                >
                  {idx > 0 && (
                    <span className="dx-run-crumb-sep" aria-hidden="true">
                      /
                    </span>
                  )}
                  {isLast ? (
                    <span className="dx-run-crumb is-current" aria-current="page" title={label}>
                      {label}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="dx-run-crumb"
                      title={`返回至：${label}`}
                      onClick={() => onNavigateToCrumb(idx)}
                    >
                      <span>{label}</span>
                    </button>
                  )}
                </span>
              )
            })}
          </nav>
          <button
            type="button"
            className="dx-run-page-menu-btn"
            aria-label="切换运行页面"
            aria-haspopup="listbox"
            aria-expanded={pageMenuOpen}
            title="直接切换页面（清空返回路径）"
            onClick={onToggleMenu}
          >
            <DownOutlined aria-hidden />
          </button>
        </>
      )}
      {pageMenuOpen && (
        <div className="dx-run-page-popover" role="listbox" aria-label="运行页面列表">
          {pages.map((p, idx) => {
            const active = p.id === currentPage.id
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={active}
                className={`dx-run-page-option${active ? ' is-active' : ''}`}
                title={p.name}
                onClick={() => onDirectPageSelect(p.id)}
              >
                <span className="dx-run-page-option-idx">{String(idx + 1).padStart(2, '0')}</span>
                <span className="dx-run-page-option-name">{p.name}</span>
                {idx === 0 && <span className="dx-run-page-option-home">首页</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
