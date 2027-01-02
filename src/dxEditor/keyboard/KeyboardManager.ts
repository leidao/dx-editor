/*
 * @Description:
 * @Author: ldx
 * @Date: 2023-12-09 18:58:58
 * @LastEditors: ldx
 * @LastEditTime: 2024-10-30 14:01:10
 */
import type { EditorView } from '@/dxEditor'
import Hotkeys from './hotkeys'
import { groupSelection, ungroupSelection } from '../grouping'
import { KeyEvent } from '@/dxEditor/event'
import { checkShortcuts, commandLabel, getkeyName, normalizeShortcuts, shortcutHint } from './shortcuts'
export { getkeyName }
export type ShortcutEntry = { name: string, label: string, value: string, defaultValue: string }

type CommandMap = {
  name: string
  keyboard: string[] | string
  action: (event: KeyboardEvent, editor: EditorView) => void
}

const STORAGE_KEY = 'dx-editor-shortcuts'

function readPreferences(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      return Object.fromEntries(Object.entries(saved).filter(([, value]) => typeof value === 'string')) as Record<string, string>
    }
  } catch { /* Browser storage may be inaccessible even when checking its existence. */ }
  return {}
}

export default class KeyboardManager {
  hotkeys: Hotkeys
  readonly keyboardMap = new Map<string, CommandMap>()
  private defaults = new Map<string, string[]>()
  private preferences = readPreferences()
  private actions = new Map<string, CommandMap>()
  private version = 0
  private subscribers = new Set<() => void>()

  constructor(private editor: EditorView) {
    this.hotkeys = new Hotkeys(editor)
    this.register({ name: '全选', keyboard: 'ctrl+a', action: this.hotkeys.selectAll })
    this.register({ name: '组合', keyboard: 'ctrl+g', action: () => groupSelection(this.editor) })
    this.register({ name: '取消组合', keyboard: 'ctrl+shift+g', action: () => ungroupSelection(this.editor) })
    this.editor.addEventListener(KeyEvent.HOLD, this.onKeydown)
  }

  subscribe = (listener: () => void) => {
    this.subscribers.add(listener)
    return () => { this.subscribers.delete(listener) }
  }
  getVersion = () => this.version

  register(command: CommandMap) {
    const { name, keyboard } = command
    if (this.keyboardMap.has(name)) throw new Error(`命令「${commandLabel(name)}」已注册`)
    const keys = normalizeShortcuts(Array.isArray(keyboard) ? keyboard.join(',') : keyboard)
    for (const existing of this.defaults.values()) {
      if (keys.some(key => existing.includes(key))) throw new Error(`命令「${commandLabel(name)}」的默认快捷键冲突`)
    }
    this.defaults.set(name, keys)
    this.keyboardMap.set(name, { ...command })
    this.refresh()
  }

  unRegister(name: string) {
    if (!this.keyboardMap.delete(name)) return
    this.defaults.delete(name)
    this.refresh()
  }

  private refresh() {
    // Recompute as commands mount. Restoring one default can expose a second
    // conflict, so discard conflicting overrides until only unique chords remain.
    const candidates = { ...this.preferences }
    let checked = checkShortcuts(this.defaults, candidates)
    while (Object.keys(checked.errors).length) {
      for (const name of Object.keys(checked.errors)) delete candidates[name]
      checked = checkShortcuts(this.defaults, candidates)
    }
    this.actions.clear()
    for (const [name, keys] of checked.keys) {
      const command = this.keyboardMap.get(name)!
      command.keyboard = keys.length === 1 ? keys[0] : keys.slice()
      keys.forEach(key => this.actions.set(key, command))
    }
    this.version++
    this.subscribers.forEach(listener => listener())
  }

  getShortcuts(): ShortcutEntry[] {
    return Array.from(this.keyboardMap.values(), ({ name, keyboard }) => ({
      name, label: commandLabel(name),
      value: Array.isArray(keyboard) ? keyboard.join(', ') : keyboard,
      defaultValue: this.defaults.get(name)!.join(', ')
    }))
  }

  hint(name: string) {
    const keys = this.keyboardMap.get(name)?.keyboard
    return keys ? shortcutHint(Array.isArray(keys) ? keys : [keys]) : ''
  }

  validateShortcuts(values: Record<string, string>) {
    return checkShortcuts(this.defaults, values).errors
  }

  saveShortcuts(values: Record<string, string>) {
    const { keys, errors } = checkShortcuts(this.defaults, values)
    const error = Object.values(errors)[0]
    if (error) throw new Error(error)
    const next: Record<string, string> = Object.create(null)
    for (const [name, shortcuts] of keys) {
      const value = shortcuts.join(', ')
      if (value !== this.defaults.get(name)!.join(', ')) next[name] = value
    }
    const raw = JSON.stringify(next)
    if (raw === JSON.stringify(this.preferences)) return
    try {
      if (Object.keys(next).length) localStorage.setItem(STORAGE_KEY, raw)
      else localStorage.removeItem(STORAGE_KEY)
    } catch {
      throw new Error('无法保存快捷键，请检查浏览器存储权限和可用空间')
    }
    this.preferences = next
    this.refresh()
  }

  setShortcut(name: string, keyboard: string) {
    if (!this.keyboardMap.has(name)) throw new Error('快捷键命令不存在')
    const values = Object.fromEntries(this.getShortcuts().map(entry => [entry.name, entry.value]))
    this.saveShortcuts({ ...values, [name]: keyboard })
  }

  onKeydown = (event: KeyEvent) => {
    const origin = event.origin as KeyboardEvent
    const target = origin?.target as HTMLElement | null
    if (!origin || origin.isComposing || origin.defaultPrevented || this.editor.selector.editing ||
      target?.isContentEditable || (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
    const command = this.actions.get(getkeyName(origin))
    if (!command) return
    origin.stopPropagation()
    origin.preventDefault()
    command.action(origin, this.editor)
  }

  destroy() {
    this.editor.removeEventListener(KeyEvent.HOLD, this.onKeydown)
    this.subscribers.clear()
  }
}
