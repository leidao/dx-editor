import { Button, Dropdown, Input, MenuProps, App as AntApp, Modal } from 'antd'
import { useContext, useMemo, useState } from 'react'
import EditorContext from '@/dxEditor/context'
import type { ShortcutEntry } from '@/dxEditor/keybord/keybordManger'
import 快捷键 from '@/dxEditor/components/toolbar/icons/快捷键.svg?react'
import './preferences.scss'

const Preferences = ({ onCanvas }: { onCanvas: () => void }) => {
  const { message } = AntApp.useApp()
  const editor = useContext(EditorContext)
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<ShortcutEntry[]>([])
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [query, setQuery] = useState('')

  const openShortcuts = () => {
    const snapshot = editor?.keybord.getShortcuts() ?? []
    setEntries(snapshot)
    setDraft(Object.fromEntries(snapshot.map(entry => [entry.name, entry.value])))
    setErrors({})
    setQuery('')
    setOpen(true)
  }

  const closeShortcuts = () => setOpen(false)

  const updateDraft = (name: string, value: string) => {
    const next = { ...draft, [name]: value }
    setDraft(next)
    if (editor && Object.keys(errors).length > 0) {
      setErrors(editor.keybord.validateShortcuts(next))
    }
  }

  const resetItem = (entry: ShortcutEntry) => {
    updateDraft(entry.name, entry.defaultValue)
  }

  const resetAll = () => {
    setDraft(Object.fromEntries(entries.map(entry => [entry.name, entry.defaultValue])))
    setErrors({})
  }

  const handleSave = () => {
    if (!editor) return
    const nextErrors = editor.keybord.validateShortcuts(draft)
    const errorNames = Object.keys(nextErrors)
    if (errorNames.length > 0) {
      setErrors(nextErrors)
      const visibleNames = new Set(visibleEntries.map(entry => entry.name))
      if (errorNames.some(name => !visibleNames.has(name))) {
        setQuery('')
      }
      return
    }
    try {
      editor.keybord.saveShortcuts(draft)
      setErrors({})
      setOpen(false)
      message.success('快捷键设置已保存')
    } catch (error) {
      message.error(error instanceof Error ? error.message : '快捷键保存失败')
    }
  }

  const visibleEntries = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase()
    if (!keyword) return entries
    return entries.filter(entry =>
      entry.label.toLocaleLowerCase().includes(keyword) ||
      entry.name.toLocaleLowerCase().includes(keyword) ||
      // Keep matches stable while typing a replacement for the search term.
      entry.value.toLocaleLowerCase().includes(keyword) ||
      entry.defaultValue.toLocaleLowerCase().includes(keyword)
    )
  }, [entries, query])

  const hasCustom = useMemo(
    () => entries.some(entry => (draft[entry.name] ?? '') !== entry.defaultValue),
    [draft, entries]
  )

  const items: MenuProps['items'] = [
    {
      key: 'shortcuts',
      label: <span className="dx-dropdown-label">快捷键设置</span>,
      icon: <快捷键 />,
      onClick: openShortcuts
    },
    {
      key: 'canvas',
      label: <span className="dx-dropdown-label">画布设置</span>,
      icon: <span className="dx-menu-icon-spacer" aria-hidden="true" />,
      onClick: onCanvas
    }
  ]

  return (
    <>
      <Dropdown menu={{ items }} trigger={['click']} placement="bottomLeft" overlayClassName="dx-menu-popover">
        <Button type="text">设置</Button>
      </Dropdown>
      <Modal
        title="快捷键设置"
        open={open}
        centered
        width={640}
        className="dx-shortcuts-modal"
        onCancel={closeShortcuts}
        footer={
          <div className="dx-shortcuts-footer">
            <Button onClick={resetAll} disabled={!hasCustom}>恢复全部默认</Button>
            <div className="dx-shortcuts-actions">
              <Button onClick={closeShortcuts}>取消</Button>
              <Button type="primary" onClick={handleSave}>保存设置</Button>
            </div>
          </div>
        }
      >
        <p className="dx-shortcuts-hint">
          可组合使用 ctrl、shift、alt 和按键，多个组合用逗号分隔。Mac 上用 ctrl 表示 ⌘。修改后点击「保存设置」生效。
        </p>
        <div className="dx-shortcuts-search">
          <Input
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="搜索命令或已保存的快捷键"
            aria-label="搜索快捷键"
            allowClear
          />
        </div>
        <div className="dx-shortcuts-list">
          {visibleEntries.length === 0 ? (
            <div className="dx-shortcuts-empty">未找到匹配的快捷键命令</div>
          ) : (
            visibleEntries.map(entry => {
              const value = draft[entry.name] ?? ''
              const error = errors[entry.name]
              const modified = value !== entry.defaultValue
              const rowClass = [
                'dx-shortcut-row',
                modified ? 'is-modified' : '',
                error ? 'is-error' : ''
              ].filter(Boolean).join(' ')
              return (
                <div key={entry.name} className={rowClass} data-shortcut-name={entry.name}>
                  <div className="dx-shortcut-main">
                    <div className="dx-shortcut-meta">
                      <span className="dx-shortcut-label" title={entry.label}>{entry.label}</span>
                      {modified && (
                        <span className="dx-shortcut-name" title={entry.defaultValue}>默认 {entry.defaultValue}</span>
                      )}
                    </div>
                    <div className="dx-shortcut-control">
                      <Input
                        className="dx-shortcut-input"
                        value={value}
                        aria-label={`${entry.label} 快捷键`}
                        aria-invalid={Boolean(error)}
                        status={error ? 'error' : undefined}
                        placeholder={entry.defaultValue}
                        onChange={event => updateDraft(entry.name, event.target.value)}
                      />
                      <Button
                        size="small"
                        className="dx-shortcut-reset"
                        disabled={!modified}
                        aria-label={`恢复 ${entry.label} 默认`}
                        onClick={() => resetItem(entry)}
                      >
                        恢复默认
                      </Button>
                    </div>
                  </div>
                  {error && <div className="dx-shortcut-error" role="alert">{error}</div>}
                </div>
              )
            })
          )}
        </div>
      </Modal>
    </>
  )
}

export default Preferences
