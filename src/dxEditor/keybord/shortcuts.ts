const aliases = new Map([
  ['ctrl', 'ctrl'], ['control', 'ctrl'], ['cmd', 'ctrl'], ['command', 'ctrl'], ['meta', 'ctrl'], ['⌘', 'ctrl'],
  ['shift', 'shift'], ['alt', 'alt'], ['option', 'alt']
])
const modifiers = ['ctrl', 'shift', 'alt']
const arrows = new Map([
  ['arrowleft', '←'], ['arrowright', '→'], ['arrowup', '↑'], ['arrowdown', '↓']
])
const allowed = /^(?:[a-z0-9=-]|delete|backspace|f(?:[1-9]|1[0-9]|2[0-4]))$/
const reserved = new Set(['esc', 'escape', 'enter', 'tab', 'space', 'spacebar'])

export const commandLabel = (name: string) => name === 'showSelectGraph' ? '显示选中内容' : name

/** Store the same chord for Ctrl and Command. Reserve keys consumed by the drawing tools. */
function normalizeChord(chord: string) {
  const parts = chord.toLowerCase().trim().replace(/^⌘(?=[a-z0-9=-])/, 'ctrl+').split('+').map(part => part.trim())
  const primary = parts.pop()!
  if (!primary || aliases.has(primary)) throw new Error('请输入主键，例如 L 或 Ctrl+L')
  const set = new Set<string>()
  for (const part of parts) {
    const modifier = aliases.get(part)
    if (!modifier) throw new Error('主键前只能使用 Ctrl、Shift 或 Alt')
    if (set.has(modifier)) throw new Error('请勿重复输入修饰键')
    set.add(modifier)
  }
  if (reserved.has(primary) || (arrows.has(primary) && !set.has('ctrl') && !set.has('alt'))) {
    throw new Error('此键保留给画布操作或焦点导航')
  }
  if (!allowed.test(primary) && !arrows.has(primary)) throw new Error('无法识别此按键，请使用字母、数字、功能键等')
  return [...modifiers.filter(key => set.has(key)), primary].join('+')
}

export function normalizeShortcuts(value: string) {
  if (!value?.trim()) throw new Error('快捷键不能为空')
  const keys = value.split(/[,，]/).map(normalizeChord)
  if (keys.length !== new Set(keys).size) throw new Error('同一命令的快捷键不能重复')
  return keys
}

export function getkeyName(event: KeyboardEvent): string {
  const { key, code, shiftKey, altKey, ctrlKey, metaKey } = event
  let primary = key?.toLowerCase()
  if (!primary || aliases.has(primary) || event.isComposing || primary === 'process') return ''
  // Option on macOS and shifted number keys can produce symbols instead of the shortcut's base character.
  if (altKey && /^Key[A-Z]$/.test(code)) primary = code.slice(3).toLowerCase()
  if (shiftKey || altKey) {
    if (/^Digit\d$/.test(code)) primary = code.slice(5)
    if (code === 'Equal') primary = '='
    if (code === 'Minus') primary = '-'
  }
  return [(ctrlKey || metaKey) && 'ctrl', shiftKey && 'shift', altKey && 'alt', primary].filter(Boolean).join('+')
}

export function shortcutHint(keys: string[]) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
  const labels = new Map([
    ['ctrl', mac ? '⌘' : 'Ctrl'], ['shift', mac ? '⇧' : 'Shift'], ['alt', mac ? '⌥' : 'Alt'],
    ['delete', 'Delete'], ['backspace', 'Backspace'], ...arrows
  ])
  return keys.map(key => key.split('+').map(part => labels.get(part) ?? part.toUpperCase()).join(mac ? '' : '+')).join(' / ')
}

export function checkShortcuts(defaults: Map<string, string[]>, values: Record<string, string>) {
  const keys = new Map<string, string[]>()
  const owners = new Map<string, string>()
  const errors: Record<string, string> = Object.create(null)
  for (const [name, fallback] of defaults) {
    try {
      keys.set(name, Object.hasOwn(values, name) ? normalizeShortcuts(values[name]) : fallback)
    } catch (error) {
      errors[name] = (error as Error).message
      continue
    }
    for (const chord of keys.get(name)!) {
      const owner = owners.get(chord)
      if (owner) {
        errors[name] = `快捷键与「${commandLabel(owner)}」冲突`
        errors[owner] = `快捷键与「${commandLabel(name)}」冲突`
      } else owners.set(chord, name)
    }
  }
  return { keys, errors }
}
