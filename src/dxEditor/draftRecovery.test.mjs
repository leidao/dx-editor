import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const DRAFT = 'dx-editor-draft-v1'
const RECOVERY = 'dx-editor-recovery-v1'
const legacy = { children: [{ tag: 'Rect', uuid: 'old', width: 10, height: 10 }] }
const draft = document => JSON.stringify({ version: 1, document })
const copy = { id: 'old', savedAt: 1, kind: 'deferred', document: legacy }
globalThis.Image = class { src = '' }
globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.window = { addEventListener() {}, removeEventListener() {} }

let vite, EditorView, Group, HistoryManager, DocumentSession, emptyProject
before(async () => {
  vite = await createServer({
    configFile: false, logLevel: 'silent',
    plugins: [{
      name: 'ignore-scss-in-node-tests', enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom'
  })
  ;({ EditorView } = await vite.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ Group } = await vite.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ default: HistoryManager } = await vite.ssrLoadModule('/src/dxEditor/history/historyManager.ts'))
  ;({ default: DocumentSession } = await vite.ssrLoadModule('/src/dxEditor/documentSession.ts'))
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
})
after(async () => { await vite?.close() })

function setup(t, database) {
  const values = new Map()
  const errors = []
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  window.confirm = () => true
  const editor = Object.assign(Object.create(EditorView.prototype), {
    _listeners: new Map(), tree: new Group(), project: emptyProject(),
    selector: { cancel() { this.element = null } }, tool: { toolMap: new Map() },
    render() {}, reportError: message => errors.push(message)
  })
  editor.tree.render = () => {}
  editor.history = new HistoryManager(editor)
  editor.history.reset()
  const session = editor.documentSession = new DocumentSession(editor, () => window.confirm(), database)
  t.after(() => { session.destroy(); editor.history.destroy() })
  const edit = name => editor.updateProject({ ...editor.project, name })
  const unload = () => {
    let prevented = false
    session.beforeUnload({ preventDefault() { prevented = true } })
    return prevented
  }
  return { session, editor, edit, unload, storage, values, errors }
}

function full() { throw new DOMException('quota', 'QuotaExceededError') }
function denied() { throw new DOMException('denied', 'SecurityError') }

test('disabled storage warns once, still guards unload and lets the file menu report download backup failure', async t => {
  const { session, edit, unload, errors } = setup(t)
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: denied })
  await session.restoreDraft(window.confirm)
  edit('保留修改')
  assert.equal(unload(), true)
  assert.deepEqual(session.getRecoveryCopies(), [])
  let downloaded
  assert.equal(session.startDownload(data => { downloaded = JSON.parse(data) }), false)
  assert.equal(downloaded.project.name, '保留修改')
  assert.equal(session.dirty, true)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /存储.*(下载|保存)/)
})

test('quota failure keeps the previous draft and only warns again after a successful write', t => {
  const { session, edit, unload, storage, values, errors } = setup(t)
  edit('上次成功')
  unload()
  const previous = values.get(DRAFT)
  const write = storage.setItem
  storage.setItem = full
  edit('本次编辑')
  unload()
  unload()
  assert.equal(values.get(DRAFT), previous)
  assert.equal(session.dirty, true)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /空间.*(下载|保存)/)
  storage.setItem = write
  unload()
  assert.equal(JSON.parse(values.get(DRAFT)).document.project.name, '本次编辑')
  storage.setItem = full
  edit('再次失败')
  unload()
  assert.equal(errors.length, 2)
})

test('unreadable storage cannot erase a draft or replace the backup list with a new download', async t => {
  const { session, edit, unload, storage, values, errors } = setup(t)
  values.set(DRAFT, draft(legacy))
  values.set(RECOVERY, JSON.stringify([copy]))
  storage.getItem = denied
  await session.restoreDraft(window.confirm)
  edit('当前工程')
  unload()
  assert.equal(values.get(DRAFT), draft(legacy))
  assert.equal(session.startDownload(() => {}), false)
  assert.equal(values.get(RECOVERY), JSON.stringify([copy]))
  assert.equal(errors.length, 1)
  assert.equal(session.dirty, true)
})

test('a failed deferral survives a clean unload, editing and opening a new drawing', async t => {
  const { session, editor, storage, edit, values, unload, errors } = setup(t)
  values.set(DRAFT, draft(legacy))
  const write = storage.setItem
  storage.setItem = (key, value) => key === RECOVERY ? full() : write(key, value)
  window.confirm = () => false
  await session.restoreDraft(window.confirm)
  assert.equal(unload(), false)
  edit('别的工程')
  unload()
  editor.importJson({ children: [] })
  assert.equal(values.get(DRAFT), draft(legacy))
  assert.equal(errors.length, 1)
  assert.match(errors[0], /草稿/)
  storage.setItem = write
  window.confirm = () => true
  await session.restoreDraft(window.confirm)
  assert.equal(editor.getDocument().children[0].uuid, 'old')
  assert.equal(session.dirty, true)
})

for (const bad of ['{', 'null', '{"version":2,"document":{"children":[]}}', draft(null)]) {
  test('damaged or unsupported draft is reported without deleting it or replacing the open drawing: ' + bad, async t => {
    const { session, editor, values, unload, errors } = setup(t)
    const original = editor.getDocument()
    values.set(DRAFT, bad)
    await session.restoreDraft(window.confirm)
    await session.restoreDraft(window.confirm)
    assert.equal(unload(), false)
    assert.deepEqual(editor.getDocument(), original)
    assert.equal(values.get(DRAFT), bad)
    assert.equal(errors.length, 1)
    assert.match(errors[0], /草稿.*(损坏|版本|格式)/)
  })
}

test('invalid recovery data never becomes an empty list for a destructive overwrite', t => {
  const { session, edit, values, errors } = setup(t)
  values.set(RECOVERY, '{')
  edit('保留基线')
  assert.equal(session.startDownload(() => {}), false)
  assert.equal(errors.length, 0, 'the file menu already displays a download warning')
  assert.deepEqual(session.getRecoveryCopies(), [])
  assert.match(errors[0], /备份.*(损坏|格式)/)
  assert.equal(values.get(RECOVERY), '{')
  assert.equal(session.dirty, true)
  values.delete(RECOVERY)
  assert.deepEqual(session.getRecoveryCopies(), [])
  values.set(RECOVERY, JSON.stringify([null, copy]))
  assert.deepEqual(session.getRecoveryCopies().map(item => item.id), ['old'])
  assert.match(errors[1], /部分.*备份.*损坏/)
  assert.equal(session.startDownload(() => {}), true)
  assert.equal(session.getRecoveryCopies().some(item => item.id === 'old'), true)
})

test('a successful retry re-enables warnings for later draft read failures', async t => {
  const { session, storage, errors } = setup(t)
  const read = storage.getItem
  storage.getItem = denied
  await session.restoreDraft(window.confirm)
  await session.restoreDraft(window.confirm)
  assert.equal(errors.length, 1)
  storage.getItem = read
  await session.restoreDraft(window.confirm)
  storage.getItem = denied
  await session.restoreDraft(window.confirm)
  assert.equal(errors.length, 2)
})

test('a backup removed after listing cannot silently replace the drawing or clear its draft', async t => {
  const { session, editor, edit, values, unload, errors } = setup(t)
  edit('未保存')
  unload()
  const previous = values.get(DRAFT)
  values.set(RECOVERY, JSON.stringify([copy]))
  const [item] = session.getRecoveryCopies()
  values.delete(RECOVERY)
  assert.equal(await session.restoreRecoveryCopy(item.id), false)
  assert.equal(editor.project.name, '未保存')
  assert.equal(session.dirty, true)
  assert.equal(values.get(DRAFT), previous)
  assert.match(errors[0], /备份.*不存在/)
})

test('restoring a download at the saved baseline keeps the only copy across a clean unload', async t => {
  const { session, edit, values, unload } = setup(t)
  edit('唯一副本')
  assert.equal(session.startDownload(() => {}), true)
  const [backup] = session.getRecoveryCopies()
  assert.equal(backup.kind, 'download')
  assert.equal(await session.restoreRecoveryCopy(backup.id), true)
  assert.equal(session.dirty, false)
  assert.equal(unload(), false)
  assert.equal(values.has(DRAFT), false)
  assert.deepEqual(session.getRecoveryCopies(), [backup])
  assert.equal(JSON.parse(values.get(RECOVERY))[0].document.project.name, '唯一副本')
})

test('a deferred copy matching the saved baseline survives restoration and unload', async t => {
  const { session, editor, values, unload } = setup(t)
  const deferred = JSON.stringify([{ ...copy, document: editor.getDocument() }])
  values.set(RECOVERY, deferred)
  assert.equal(await session.restoreRecoveryCopy(copy.id), true)
  assert.equal(unload(), false)
  assert.equal(values.get(RECOVERY), deferred)
})

test('restoring a startup draft at the saved baseline preserves it until another copy exists', async t => {
  const { session, editor, edit, values, unload } = setup(t)
  const original = editor.getDocument()
  values.set(DRAFT, draft(original))
  await session.restoreDraft(window.confirm)
  assert.equal(unload(), false)
  assert.equal(values.get(DRAFT), draft(original))
  edit('另一个版本')
  assert.equal(unload(), true)
  assert.deepEqual(JSON.parse(values.get(RECOVERY))[0].document, original)
  assert.equal(JSON.parse(values.get(DRAFT)).document.project.name, '另一个版本')
})

test('restoring one record never deletes a different backup with a damaged duplicate ID', async t => {
  const { session, values } = setup(t)
  const other = { ...copy, savedAt: 2, document: { children: [] } }
  values.set(RECOVERY, JSON.stringify([copy, other]))
  assert.equal(await session.restoreRecoveryCopy(copy.id), true)
  assert.deepEqual(JSON.parse(values.get(RECOVERY)), [other])
})

test('invalid backup leaves selection, undo stack, saved baseline and the last draft intact', async t => {
  const { session, editor, edit, unload, values, errors } = setup(t)
  edit('修改')
  unload()
  const previous = values.get(DRAFT)
  const selection = editor.selector.element = {}
  const invalid = { ...copy, document: { children: [{ tag: 'Bad' }] } }
  values.set(RECOVERY, JSON.stringify([invalid, { ...copy, id: 'ok' }]))
  assert.equal(await session.restoreRecoveryCopy('old'), false)
  assert.equal(editor.project.name, '修改')
  assert.equal(editor.selector.element, selection)
  assert.equal(values.get(DRAFT), previous)
  assert.equal(session.getRecoveryCopies().length, 2)
  assert.equal(session.dirty, true)
  assert.match(errors[0], /恢复.*失败/)
  editor.history.undo()
  assert.equal(session.dirty, false)
  assert.equal(await session.restoreRecoveryCopy('ok'), true)
  assert.equal(session.dirty, true)
  assert.equal(editor.history.current, -1)
})

test('a late import failure restores the previous drawing, undo queue and saved baseline', async t => {
  const { session, editor, edit, values, unload, errors } = setup(t)
  edit('未保存')
  const previous = editor.getDocument()
  unload()
  const raw = values.get(DRAFT)
  values.set(RECOVERY, JSON.stringify([copy]))
  editor.render = () => { if (editor.tree.children.length) throw new Error('绘制错误') }
  assert.equal(await session.restoreRecoveryCopy('old'), false)
  assert.deepEqual(editor.getDocument(), previous)
  assert.equal(values.get(DRAFT), raw)
  assert.equal(values.get(RECOVERY), JSON.stringify([copy]))
  assert.equal(session.dirty, true)
  assert.equal(errors.length, 1)
  editor.history.undo()
  assert.equal(session.dirty, false)
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), previous)
})

test('failed restoration of identical content still preserves the undo queue', async t => {
  const { session, editor, edit, values } = setup(t)
  edit('修改')
  values.set(RECOVERY, JSON.stringify([{ ...copy, document: editor.getDocument() }]))
  editor.render = () => { throw new Error('绘制错误') }
  assert.equal(await session.restoreRecoveryCopy('old'), false)
  editor.history.undo()
  assert.equal(session.dirty, false)
})

test('the v1 source remains in storage if writing the migrated drawing fails', async t => {
  const { session, editor, values, errors, storage } = setup(t)
  values.set(DRAFT, draft(legacy))
  storage.setItem = full
  await session.restoreDraft(window.confirm)
  assert.equal(editor.getDocument().children[0].uuid, 'old')
  assert.equal(session.dirty, true)
  assert.equal(values.get(DRAFT), draft(legacy))
  assert.equal(errors.length, 1)
})

test('a recovered drawing whose autosave fails keeps both the recovery copy and the prior draft', async t => {
  const { session, editor, edit, unload, values, storage, errors } = setup(t)
  edit('修改')
  unload()
  const previous = values.get(DRAFT)
  values.set(RECOVERY, JSON.stringify([copy]))
  storage.setItem = full
  assert.equal(await session.restoreRecoveryCopy('old'), true)
  assert.equal(editor.getDocument().children[0].uuid, 'old')
  assert.equal(session.dirty, true)
  assert.equal(values.get(DRAFT), previous)
  assert.equal(values.get(RECOVERY), JSON.stringify([copy]))
  assert.equal(errors.length, 1)
})

test('history change and unload each serialize the drawing just once', t => {
  const { editor, edit, unload } = setup(t)
  const getDocument = editor.getDocument.bind(editor)
  let snapshots = 0
  editor.getDocument = () => {
    const drawing = getDocument()
    Object.defineProperty(drawing, 'toJSON', { value() { snapshots++; return { ...drawing } } })
    return drawing
  }
  edit('一次变更')
  assert.equal(snapshots, 1)
  snapshots = 0
  unload()
  assert.equal(snapshots, 1)
  snapshots = 0
  editor.importJson({ children: [] })
  assert.equal(snapshots, 1)
})

function databaseFixture() {
  const entries = new Map()
  const writes = []
  const lookup = meta => entries.get(meta.id)?.meta.revision === meta.revision
  return {
    entries, writes,
    list: async () => [...entries.values()].map(item => item.meta),
    async put(meta, snapshot) {
      writes.push(meta)
      await this.beforePut?.(meta)
      entries.set(meta.id, { meta, snapshot })
    },
    async read(meta) {
      await this.beforeRead?.()
      if (!lookup(meta)) throw new Error('所选版本已更新')
      return entries.get(meta.id).snapshot
    },
    async remove(meta) { return lookup(meta) && entries.delete(meta.id) }
  }
}

const settle = () => new Promise(resolve => setImmediate(resolve))

test('quota fallback coalesces drafts and waits for the latest commit before reporting success', async t => {
  const db = databaseFixture()
  const { session, edit, unload, storage, values, errors } = setup(t, db)
  const changes = []
  const stop = session.subscribe(() => changes.push(session.getDraftState()))
  edit('旧版')
  unload()
  const previous = values.get(DRAFT)
  storage.setItem = full
  const gate = Promise.withResolvers()
  db.beforePut = () => gate.promise
  edit('第一版')
  assert.equal(unload(), true)
  edit('第二版')
  edit('第三版')
  unload()
  assert.equal(session.getDraftState(), 'writing')
  assert.equal(values.get(DRAFT), previous)
  assert.equal(db.writes.length, 1)
  gate.resolve()
  await settle()
  assert.deepEqual(db.writes.map(entry => entry.name), ['第一版', '第三版'])
  assert.equal(db.entries.size, 1)
  const [first, last] = db.writes
  assert.equal(first.id, last.id)
  assert.notEqual(first.revision, last.revision)
  assert.equal(last.kind, 'draft')
  const data = await db.read(last)
  assert.equal(last.bytes, Buffer.byteLength(data))
  assert.equal(JSON.parse(data).project.name, '第三版')
  assert.equal(session.getDraftState(), 'saved')
  assert.equal(values.has(DRAFT), false)
  assert.deepEqual(errors, [])
  assert.equal(session.dirty, true)
  assert.deepEqual(await session.listBackups(), [], 'own live draft stays out of the recovery menu')
  assert.equal(unload(), true)
  stop()
  session.markSaved()
  await settle()
  assert.equal(db.entries.size, 0)
  assert.equal(db.writes.length, 2)
  assert.equal(session.getDraftState(), 'idle')
  assert.deepEqual(changes, ['writing', 'saved', 'writing', 'saved'])
})

test('large changes start writing immediately without sending the image to localStorage', async t => {
  const db = databaseFixture()
  const { session, editor, edit, storage, errors } = setup(t, db)
  const svg = '<svg width="2" height="2"><desc>' + 'x'.repeat(4 * 1024 * 1024) + '</desc></svg>'
  editor.importJson({ children: [{ uuid: 'pic', tag: 'Img', size: [2, 2], src: 'data:image/svg+xml,' + svg }] })
  storage.setItem = () => { throw new Error('unexpected synchronous write') }
  edit('大图')
  await settle()
  assert.equal(db.writes.length, 1)
  assert.ok(db.writes[0].bytes > 4 * 1024 * 1024)
  assert.equal(session.getDraftState(), 'saved')
  assert.equal(await session.startDownload(() => {}), true)
  await settle()
  assert.deepEqual((await db.list()).map(entry => entry.kind), ['download'])
  assert.equal(session.dirty, false)
  assert.deepEqual(errors, [])
})

for (const operation of ['undo', 'open']) {
  test('a late draft after ' + operation + ' cannot replace the next drawing or delete its draft', async t => {
    const db = databaseFixture()
    const { session, editor, edit, unload, storage } = setup(t, db)
    const gate = Promise.withResolvers()
    storage.setItem = full
    db.beforePut = meta => meta.name === '旧图' && gate.promise
    edit('旧图')
    unload()
    if (operation === 'undo') editor.history.undo()
    else editor.importJson({ children: [] })
    assert.equal(session.dirty, false)
    edit('新图')
    unload()
    await settle()
    gate.resolve()
    await settle()
    assert.equal(db.writes.length, 2)
    assert.notEqual(db.writes[0].id, db.writes[1].id)
    assert.deepEqual((await db.list()).map(item => item.name), ['新图'])
    assert.equal(session.getDraftState(), 'saved')
    assert.equal(session.dirty, true)
  })
}

test('failed replacement leaves the old committed draft recoverable and can be retried', async t => {
  const db = databaseFixture()
  const { session, edit, unload, storage, errors } = setup(t, db)
  storage.setItem = full
  edit('第一版')
  unload()
  await settle()
  db.beforePut = full
  edit('第二版')
  await settle()
  assert.equal(session.getDraftState(), 'failed')
  assert.deepEqual((await db.list()).map(item => item.name), ['第一版'])
  assert.equal(session.dirty, true)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /下载/)
  db.beforePut = undefined
  unload()
  await settle()
  assert.deepEqual((await db.list()).map(item => item.name), ['第二版'])
  assert.equal(session.getDraftState(), 'saved')
})

test('download runs inside the click and a later edit cannot be marked saved by an older commit', async t => {
  const db = databaseFixture()
  const { session, edit, unload, storage } = setup(t, db)
  storage.setItem = full
  const gate = Promise.withResolvers()
  db.beforePut = entry => entry.kind === 'download' && gate.promise
  edit('已下载')
  let content
  const saved = session.startDownload(snapshot => { content = JSON.parse(snapshot) })
  assert.equal(content.project.name, '已下载')
  assert.equal(session.dirty, true)
  edit('之后的修改')
  unload()
  await settle()
  gate.resolve()
  assert.equal(await saved, true)
  assert.equal(session.dirty, true)
  assert.deepEqual((await db.list()).map(item => item.name).sort(), ['之后的修改', '已下载'].sort())
  assert.equal(unload(), true)
})

test('download completion after opening another project preserves the new baseline', async t => {
  const db = databaseFixture()
  const { session, editor, edit, unload, storage } = setup(t, db)
  storage.setItem = full
  const gate = Promise.withResolvers()
  db.beforePut = () => gate.promise
  edit('上一张')
  const result = session.startDownload(() => {})
  editor.importJson(legacy)
  gate.resolve()
  assert.equal(await result, true)
  assert.equal(unload(), false)
  assert.equal(session.dirty, false)
})

test('failed async backup and synchronous download errors never clear the active draft', async t => {
  const db = databaseFixture()
  const { session, edit, unload, storage } = setup(t, db)
  storage.setItem = full
  edit('下载失败')
  unload()
  await settle()
  db.beforePut = full
  let started = false
  assert.equal(await session.startDownload(() => { started = true }), false)
  assert.equal(started, true)
  assert.throws(() => session.startDownload(() => { throw new Error('浏览器拒绝下载') }), /拒绝下载/)
  await settle()
  assert.equal(session.dirty, true)
  assert.deepEqual((await db.list()).map(item => item.kind), ['draft'])
})

test('storage denial or broken legacy copies cannot silently trigger a database write', async t => {
  const db = databaseFixture()
  const { session, edit, unload, storage, values } = setup(t, db)
  edit('隐私')
  values.set(RECOVERY, '{')
  assert.equal(await session.startDownload(() => {}), false)
  storage.getItem = denied
  unload()
  assert.equal(await session.startDownload(() => {}), false)
  await settle()
  assert.deepEqual(db.writes, [])
  assert.equal(session.dirty, true)
})

test('recovery lists metadata only and keeps the source across identical restores, reloads and revision changes', async t => {
  const db = databaseFixture()
  const { session, editor, edit, unload, storage, values } = setup(t, db)
  storage.setItem = full
  edit('备份名称')
  assert.equal(await session.startDownload(() => {}), true)
  values.set(RECOVERY, JSON.stringify([copy]))
  let reads = 0
  db.beforeRead = () => { reads++ }
  const [latest, earlier] = await session.listBackups()
  assert.equal(reads, 0)
  assert.equal(latest.name, '备份名称')
  assert.equal(latest.source, 'indexed')
  assert.equal(earlier.source, 'local')
  assert.equal(earlier.id, copy.id)
  assert.equal(await session.restoreBackup(latest), true)
  assert.equal(unload(), false)
  assert.equal(db.entries.size, 1)
  editor.importJson(legacy)
  assert.equal(await session.restoreBackup(latest), true)
  await settle()
  assert.equal(editor.project.name, '备份名称')
  assert.equal(session.dirty, true)
  assert.equal(db.entries.size, 2, 'source and own draft')
  const entry = db.entries.get(latest.id)
  entry.meta = { ...entry.meta, revision: 'newer' }
  edit('保留操作')
  await assert.rejects(session.restoreBackup(latest), /已更新/)
  assert.equal(await session.removeBackup(latest), false)
  assert.equal(editor.project.name, '保留操作')
  assert.equal(db.entries.size, 2)
  assert.equal(await session.removeBackup((await session.listBackups())[0]), true)
  assert.equal(db.entries.size, 1)
})

test('a delayed recovery cannot replace newer work or discard undo history', async t => {
  const db = databaseFixture()
  const { session, editor, edit, storage } = setup(t, db)
  storage.setItem = full
  edit('上次备份')
  await session.startDownload(() => {})
  const [backup] = await session.listBackups()
  const gate = Promise.withResolvers()
  db.beforeRead = () => gate.promise
  const read = session.restoreBackup(backup)
  edit('新修改')
  gate.resolve()
  await assert.rejects(read, /工程已.*(变化|修改|切换)/)
  assert.equal(editor.project.name, '新修改')
  editor.history.undo()
  assert.equal(editor.project.name, '上次备份')
  assert.equal(session.dirty, false)
})

test('truncated indexed copies do not reach import and a cancelled restore changes nothing', async t => {
  const db = databaseFixture()
  const { session, editor, edit, storage } = setup(t, db)
  storage.setItem = full
  edit('源')
  await session.startDownload(() => {})
  const [backup] = await session.listBackups()
  edit('当前工程')
  window.confirm = () => false
  assert.equal(await session.restoreBackup(backup), false)
  window.confirm = () => true
  db.entries.get(backup.id).snapshot = '{}'
  await assert.rejects(session.restoreBackup(backup), /不完整|损坏/)
  assert.equal(editor.project.name, '当前工程')
  assert.equal(session.dirty, true)
  editor.history.undo()
  assert.equal(editor.project.name, '源')
})

test('matching names, IDs and timestamps cannot authorize removal or restoration of changed local content', async t => {
  const { session, editor, values } = setup(t)
  const before = editor.getDocument()
  values.set(RECOVERY, JSON.stringify([copy]))
  const [listed] = await session.listBackups()
  const next = JSON.stringify([{ ...copy, document: { children: [{ ...legacy.children[0], width: 99 }] } }])
  values.set(RECOVERY, next)
  assert.equal(await session.removeBackup(listed), false)
  await assert.rejects(session.restoreBackup(listed), /更改|更新/)
  assert.equal(values.get(RECOVERY), next)
  assert.deepEqual(editor.getDocument(), before)
})

test('an indexed backup revised during discard confirmation is rechecked after loading', async t => {
  const db = databaseFixture()
  const { session, editor, edit, storage } = setup(t, db)
  storage.setItem = full
  edit('备份版本')
  await session.startDownload(() => {})
  const [backup] = await session.listBackups()
  edit('未保存工作')
  window.confirm = () => {
    const entry = db.entries.get(backup.id)
    entry.meta = { ...entry.meta, revision: 'changed' }
    return true
  }
  await assert.rejects(session.restoreBackup(backup), /更改|更新/)
  assert.equal(editor.project.name, '未保存工作')
  assert.equal(session.dirty, true)
  editor.history.undo()
  assert.equal(editor.project.name, '备份版本')
})

test('DX-20261224-02 (C1): 启动遇到损坏 DRAFT_KEY 时不销毁原数据，产生新编辑后转存隔离键并恢复正常自动暂存', async t => {
  const CORRUPT = 'dx-editor-corrupt-backup-v1'
  const { session, edit, unload, values, errors } = setup(t)
  const brokenRaw = '{"version":1,"document":BROKEN_JSON'
  values.set(DRAFT, brokenRaw)

  // 1. 启动仅读取不编辑：保留 DRAFT_KEY 原值
  await session.restoreDraft(window.confirm)
  assert.equal(values.get(DRAFT), brokenRaw)
  assert.equal(values.has(CORRUPT), false)
  assert.equal(errors.length, 1)

  // 2. 用户开始新编辑并落盘：原坏数据转存至隔离键，新草稿写入成功且状态转为 saved（解除死锁）
  edit('损坏后恢复暂存')
  assert.equal(unload(), true)
  assert.equal(values.get(CORRUPT), brokenRaw, '原始损坏草稿应备份至独立隔离键')
  assert.equal(JSON.parse(values.get(DRAFT)).document.project.name, '损坏后恢复暂存')
  assert.equal(session.getDraftState(), 'saved')
  assert.equal(errors.length, 1, '恢复写入后不应再次报暂存失败')
})

test('DX-20261224-02 (Major #1 回归): 4KB 配额上限内残留 3KB 损坏草稿且无 IndexedDB 时，新编辑仍成功覆盖 DRAFT_KEY 解除死锁', async t => {
  const CORRUPT = 'dx-editor-corrupt-backup-v1'
  const { session, edit, unload, storage, values, errors } = setup(t)
  const QUOTA_BYTES = 4096
  const totalBytes = (excludeKey) => {
    let sum = 0
    for (const [k, v] of values) {
      if (k !== excludeKey) sum += String(v).length
    }
    return sum
  }
  storage.setItem = (key, value) => {
    if (totalBytes(key) + String(value).length > QUOTA_BYTES) {
      throw new DOMException('quota exceeded', 'QuotaExceededError')
    }
    values.set(key, value)
  }

  // 写入 3KB 损坏草稿（剩余配额仅 ~1KB，不足再存一份 3KB 隔离副本）
  const broken3k = '{"version":1,"document":"' + 'x'.repeat(3000)
  values.set(DRAFT, broken3k)
  await session.restoreDraft(window.confirm)
  assert.equal(values.get(DRAFT), broken3k)

  // 修改图纸并落盘：隔离键写入触发 QuotaExceededError 被安全降级，但主 DRAFT_KEY 成功覆写解除死锁
  edit('低配额解除死锁')
  assert.equal(unload(), true)
  assert.equal(values.has(CORRUPT), false, '配额不足时隔离键不强行撑爆存储')
  assert.equal(JSON.parse(values.get(DRAFT)).document.project.name, '低配额解除死锁')
  assert.equal(session.getDraftState(), 'saved')
  assert.equal(errors.length, 1, '除启动读取报错外不应触发草稿暂存失败')
})
