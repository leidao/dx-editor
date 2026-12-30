import { Popover } from 'antd'
import { useState } from 'react'
import { useCommandMenu } from '../../useShortcuts'
import { ExportQuickButton, FileMenuPanel, useFileController, type FileController } from './file'
import { EditMenuPanel } from './edit'
import { InsertMenuPanel } from './insert'
import { FormatMenuPanel } from './format'
import { ViewMenuPanel } from './view'
import { PreferencesMenuPanel, useShortcutsController } from './preferences'

export { ExportQuickButton, useFileController, type FileController }

const MENU_CATEGORIES = ['文件', '编辑', '放置', '格式', '视图', '设置'] as const
type MenuCategory = (typeof MENU_CATEGORIES)[number]

export default function MenuBar({
  fileController,
  onCanvas
}: {
  fileController: FileController
  onCanvas: () => void
}) {
  const [open, setOpen] = useCommandMenu()
  const [category, setCategory] = useState<MenuCategory>('文件')
  const { openShortcuts, modalElement } = useShortcutsController()

  const closeMenu = () => {
    setOpen(false)
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('.dx-menu-hub-popover')) {
      active.blur()
    }
  }

  return (
    <>
      <Popover
        trigger="click"
        open={open}
        onOpenChange={next => {
          if (next) setCategory('文件')
          setOpen(next)
        }}
        placement="bottomLeft"
        overlayClassName="dx-menu-popover dx-menu-hub-popover"
        arrow={false}
        transitionName=""
        destroyTooltipOnHide
        content={
          <div className="dx-menu-hub">
            <nav aria-label="工程菜单" className="dx-menu">
              {MENU_CATEGORIES.map(cat => (
                <button
                  key={cat}
                  type="button"
                  className={'dx-menu-cat' + (category === cat ? ' is-active' : '')}
                  aria-pressed={category === cat}
                  onClick={() => setCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </nav>
            <div className="dx-menu-body" role="menu" aria-label={`${category}菜单`}>
              {category === '文件' && <FileMenuPanel controller={fileController} onDone={closeMenu} />}
              {category === '编辑' && <EditMenuPanel onDone={closeMenu} />}
              {category === '放置' && <InsertMenuPanel onDone={closeMenu} />}
              {category === '格式' && <FormatMenuPanel onDone={closeMenu} />}
              {category === '视图' && <ViewMenuPanel onDone={closeMenu} />}
              {category === '设置' && (
                <PreferencesMenuPanel
                  onOpenShortcuts={() => {
                    closeMenu()
                    openShortcuts()
                  }}
                  onCanvas={() => {
                    closeMenu()
                    onCanvas()
                  }}
                />
              )}
            </div>
          </div>
        }
      >
        <button
          type="button"
          className="dx-topbar-icon-btn dx-menu-trigger"
          aria-label="工程菜单"
          aria-expanded={open}
          title="文件 / 编辑 / 放置 / 格式 / 视图 / 设置"
        >
          <svg className="dx-svg-ico" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h11" />
          </svg>
          <span className="dx-topbar-btn-label">菜单</span>
        </button>
      </Popover>
      {modalElement}
    </>
  )
}
