import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class {}
let server, Manager, keyName
before(async () => {
  server = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ default: Manager, getkeyName: keyName } = await server.ssrLoadModule('/src/dxEditor/keyboard/KeyboardManager.ts'))
})
after(() => server?.close())

const key = 'dx-editor-shortcuts'
function setup(raw, deny = false) {
  const calls = []
  const writes = []
  const storage = {
    getItem(name) { assert.equal(name, key); return raw },
    setItem(name, value) { assert.equal(name, key); writes.push(value); raw = value },
    removeItem(name) { assert.equal(name, key); writes.push(null); raw = null }
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { if (deny) throw new Error('denied'); return storage }
  })
  const manager = new Manager({ addEventListener() {}, removeEventListener() {}, selector: { editing: false } })
  for (const [name, keyboard] of Object.entries({
    '导线': 'l', '母线': 'm', '选择': 'a', '重做': 'ctrl+shift+z', '删除': ['delete', 'backspace'], showSelectGraph: 'ctrl+2'
  })) {
    manager.register({ name, keyboard, action: () => calls.push(name) })
  }
  const values = () => Object.fromEntries(manager.getShortcuts().map(row => [row.name, row.value]))
  const press = (key, extra) => manager.onKeydown({ origin: { key, stopPropagation() {}, preventDefault() {}, ...extra } })
  return { manager, values, calls, press, writes, storage }
}

test('inaccessible and malformed preferences leave all default commands available', () => {
  for (const raw of [undefined, 'null', 'true', '{', '["l"]', '{"导线":0,"母线":""}']) {
    const { values, press, calls, writes } = setup(raw, raw === undefined)
    assert.equal(values().删除, 'delete, backspace')
    press('L')
    press('m')
    press('Backspace')
    press('Delete')
    assert.deepEqual(calls, ['导线', '母线', '删除', '删除'])
    assert.deepEqual(writes, [])
  }
})

test('loading collisions falls back transitively without shadowing other valid customizations', () => {
  const raw = JSON.stringify({ 导线: 'M', 母线: 'A', 选择: 'ctrl+shift+Z', 删除: ' q ', unknown: 'l' })
  const { values, press, calls, writes } = setup(raw)
  assert.equal(values().删除, 'q')
  for (const letter of ['l', 'm', 'a', 'q']) press(letter)
  assert.deepEqual(calls, ['导线', '母线', '选择', '删除'])
  assert.deepEqual(writes, [])
  const other = setup(JSON.stringify({ 导线: 'x', 母线: 'X' }))
  assert.equal(other.values().导线, 'l')
  assert.equal(other.values().母线, 'm')
})

test('aliases normalize before validation and invalid combinations are never stored', () => {
  const { values, manager, writes } = setup('{}')
  for (const v of ['shift+ctrl+z', 'CMD + Shift + Z', 'meta+Shift+z', 'control+shift+Z', '⌘+shift+Z']) {
    const errors = manager.validateShortcuts({ ...values(), 导线: v })
    assert.match(errors.导线, /重做/)
    assert.match(errors.重做, /导线/)
  }
  for (const v of ['', ' ', 'ctrl', 'alt+ctrl', 'm', 'a+b', 'ctrl+', 'ctrl++', 'ctrl+ctrl+q', 'a,', 'q，Q',
    'ctrl+what', 'esc', 'Escape', 'Shift+Enter', 'Tab', 'space', 'ArrowUp', 'shift+arrowdown', 'f320']) {
    assert.ok(manager.validateShortcuts({ ...values(), 导线: v }).导线, v)
    assert.throws(() => manager.setShortcut('导线', v), Error, v)
  }
  assert.deepEqual(writes, [])
  assert.equal(values().导线, 'l')
  assert.equal(manager.getShortcuts().find(x => x.name === 'showSelectGraph').label, '显示选中内容')
})

test('saving only changed keys, exchanging keys and restoring defaults notify exactly once per change', () => {
  const { manager, values, press, calls, writes } = setup(null)
  const initial = values()
  let changed = 0
  const unsubscribe = manager.subscribe(() => changed++)
  manager.saveShortcuts(initial)
  assert.deepEqual(writes, [])
  manager.saveShortcuts({ ...initial, 导线: ' M ', 母线: 'L' })
  assert.deepEqual(writes.map(JSON.parse), [{ 导线: 'm', 母线: 'l' }])
  assert.equal(changed, 1)
  assert.equal(manager.hint('导线'), 'M')
  assert.equal(manager.hint('unknown'), '')
  press('m')
  press('l')
  assert.deepEqual(calls, ['导线', '母线'])
  const again = setup(writes[0])
  assert.equal(again.values().导线, 'm')
  assert.equal(again.values().母线, 'l')
  again.manager.saveShortcuts(initial)
  assert.deepEqual(again.writes, [null])
  assert.deepEqual(again.values(), initial)
  unsubscribe()
  manager.unRegister('导线')
  assert.equal(changed, 1)
})

test('quota and access failures do not alter dispatch, preferences, version or defaults', () => {
  for (const deny of [false, true]) {
    const { manager, storage, values, press, calls } = setup('{}', deny)
    storage.setItem = () => { throw new Error('quota') }
    const version = manager.getVersion()
    const previous = values()
    assert.throws(() => manager.saveShortcuts({ ...previous, 导线: 'g' }), /保存|存储/)
    assert.deepEqual(values(), previous)
    assert.equal(manager.getVersion(), version)
    press('l')
    press('g')
    assert.deepEqual(calls, ['导线'])
  }
})

test('Mac option, shifted keyboard symbols and composition use the same command routing', () => {
  const { manager, values, press, calls } = setup(null)
  assert.equal(keyName({ key: '˙', code: 'KeyH', altKey: true, metaKey: true }), 'ctrl+alt+h')
  assert.equal(keyName({ key: '!', code: 'Digit1', shiftKey: true }), 'shift+1')
  assert.equal(keyName({ key: 'Shift', shiftKey: true }), '')
  manager.saveShortcuts({ ...values(), 导线: 'option+cmd+h，Ctrl+7' })
  assert.equal(values().导线, 'ctrl+alt+h, ctrl+7')
  press('7', { ctrlKey: true, isComposing: true })
  press('7', { ctrlKey: true, defaultPrevented: true })
  press('7', { ctrlKey: true, target: { tagName: 'SELECT' } })
  press('7', { ctrlKey: true, target: { isContentEditable: true } })
  assert.deepEqual(calls, [])
  press('˙', { code: 'KeyH', altKey: true, metaKey: true })
  press('7', { metaKey: true })
  assert.deepEqual(calls, ['导线', '导线'])
})
