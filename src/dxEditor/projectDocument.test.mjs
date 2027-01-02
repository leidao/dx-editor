import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

const storage = new Map()
const loadedImages = []
globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 10 }) }) }) }
globalThis.Image = class {
  set src(value) { loadedImages.push(value); this.value = value }
  get src() { return this.value }
}
globalThis.window = { addEventListener() {}, removeEventListener() {}, confirm: () => true }
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key)
}

let server, EditorView, Group, HistoryManager, DocumentSession, model

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return '\0test-style:' + id + '.js' },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({ EditorView } = await server.ssrLoadModule('/src/dxEditor/index.ts'))
  ;({ Group } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ default: HistoryManager } = await server.ssrLoadModule('/src/dxEditor/history/historyManager.ts'))
  ;({ default: DocumentSession } = await server.ssrLoadModule('/src/dxEditor/documentSession.ts'))
  model = await server.ssrLoadModule('/src/monitor/model.ts')
})

beforeEach(() => { storage.clear(); loadedImages.length = 0 })
after(async () => { await server?.close() })

function makeEditor(t) {
  const editor = Object.assign(Object.create(EditorView.prototype), {
    _listeners: new Map(), tree: new Group(), project: model.emptyProject(),
    selector: { cancel() { this.element = null } }, tool: { toolMap: new Map() }, render() {}
  })
  editor.tree.render = () => {}
  editor.history = new HistoryManager(editor)
  editor.documentSession = new DocumentSession(editor, window.confirm)
  t.after(() => { editor.documentSession.destroy(); editor.history.destroy() })
  return editor
}

test('the built-in station opens, remains connected and round-trips through the public snapshot', async t => {
  const { stationExample } = await server.ssrLoadModule('/src/monitor/example.ts')
  const { inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts')
  const editor = makeEditor(t)
  editor.importJson(stationExample())
  const initial = editor.getDocument()
  assert.equal(initial.project.entities.length, 9)
  assert.equal(initial.project.points.length, 15)
  assert.deepEqual(inspectDrawing(initial).findings, [])
  editor.importJson(JSON.parse(JSON.stringify(initial)))
  assert.deepEqual(editor.getDocument(), initial)
  assert.equal(editor.documentSession.dirty, false)
})

test('bounded history replays the retained window and safely branches after editing a past version', t => {
  const editor = makeEditor(t)
  editor.importJson({ children: [rect('a', 0), rect('b', 50)] })
  const all = [editor.getDocument()]
  for (let i = 1; i <= 55; i++) {
    editor.transact('移动', tx => {
      tx.update('a', { position: [i, 5], locked: i % 2 === 0 })
      tx.updateProject({ description: i % 5 === 0 ? '' : '图纸 ' + i })
    })
    all.push(editor.getDocument())
  }
  assert.equal(Object.keys(editor.history.queue).length, 50)
  for (let i = 54; i >= 5; i--) {
    editor.history.undo()
    assert.deepEqual(editor.getDocument(), all[i])
  }
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), all[5])
  assert.equal(editor.documentSession.dirty, true)
  for (let i = 6; i <= 55; i++) {
    editor.history.redo()
    assert.deepEqual(editor.getDocument(), all[i])
  }
  editor.history.undo()
  editor.history.undo()
  editor.updateProject({ ...editor.project, description: '新分支' })
  const fork = editor.getDocument()
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), fork)
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), all[53])
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), fork)
})

async function groupingEditor(t, input) {
  const { groupSelection, ungroupSelection } = await server.ssrLoadModule('/src/dxEditor/grouping.ts')
  const editor = makeEditor(t)
  editor.importJson(input)
  const errors = []
  editor.reportError = message => errors.push(message)
  editor.selector = {
    list: [],
    select(...items) { this.list = items },
    cancel() { this.list = [] }
  }
  const select = (...ids) => editor.selector.select(...ids.map(id => editor.tree.getObjectById(id)))
  return { editor, errors, select, combine: () => groupSelection(editor), separate: () => ungroupSelection(editor) }
}

const rect = (uuid, x, index = 0) => ({ tag: 'Rect', uuid, position: [x, 5], width: 30, height: 20, index })

test('group and ungroup at the original layer keep object identities, order and one history entry each', async t => {
  const { editor, select, combine, separate, errors } = await groupingEditor(t, {
    children: [rect('a', 10), rect('b', 20), rect('c', 30, 1), rect('d', 40, 1)]
  })
  const before = editor.getDocument()
  const [a, b, c, d] = editor.tree.children
  select('c', 'b')
  combine()
  assert.deepEqual(errors, [])
  const [group] = editor.selector.list
  assert.equal(group.tag, 'Group')
  assert.deepEqual(editor.tree.children.map(n => n.uuid), ['a', group.uuid, 'd'])
  assert.equal(group.children[0], b)
  assert.equal(group.children[1], c)
  assert.equal(c.parent, group)
  assert.equal(editor.tree.children[0], a)
  assert.equal(editor.tree.children[2], d)
  assert.equal(editor.history.current, 0)
  const after = editor.getDocument()
  separate()
  assert.deepEqual(errors, [])
  assert.equal(editor.history.current, 1)
  assert.deepEqual(editor.tree.children.map(n => n.uuid), ['a', 'b', 'c', 'd'])
  assert.deepEqual(editor.selector.list.map(n => n.uuid), ['b', 'c'])
  assert.equal(b.parent, editor.tree)
  assert.equal(c.parent, editor.tree)
  const split = editor.getDocument()
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), after)
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), before)
  editor.history.redo()
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), split)
  editor.importJson(split)
  assert.deepEqual(editor.getDocument(), split)
})

test('separating a nested transformed group preserves world matrices, label offsets and painter order', async t => {
  const inner = { tag: 'Group', uuid: 'inner', position: [50, 12], rotate: Math.PI / 2, scale: [-1, 1],
    children: [rect('rect', 18, 2), { tag: 'Text', uuid: 'label', text: '主变', position: [40, 80], offset: [11, -3], index: 4 }] }
  const { editor, select, separate, errors } = await groupingEditor(t, { children: [
    { tag: 'Group', uuid: 'outer', position: [-120, 4], scale: [1.25, 0.75], children: [rect('first', 12), inner, rect('last', 24)] }
  ] })
  const world = id => editor.tree.getObjectById(id).worldMatrix.elements
  const matrices = ['rect', 'label'].map(world)
  const before = editor.getDocument()
  select('inner')
  separate()
  assert.deepEqual(errors, [])
  assert.deepEqual(editor.tree.children[0].children.map(n => n.uuid), ['first', 'rect', 'label', 'last'])
  for (const [i, id] of ['rect', 'label'].entries()) {
    world(id).forEach((n, k) => assert.ok(Math.abs(n - matrices[i][k]) < 1e-9))
  }
  const split = editor.getDocument()
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), before)
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), split)
})

test('a configured bay separates without losing equipment, point references or busbar and device links', async t => {
  const { planBay, suggestBay } = await server.ssrLoadModule('/src/monitor/bays/model.ts')
  const { bayDiagram } = await server.ssrLoadModule('/src/monitor/bays/diagram.ts')
  const { inspectDrawing } = await server.ssrLoadModule('/src/monitor/inspection.ts')
  const project = model.emptyProject()
  const plan = planBay(project, suggestBay(project, 'feeder'))
  project.entities.push(plan.entity)
  project.points.push(...plan.points)
  const bay = bayDiagram('feeder', plan, [110, 50], { targetId: 'bus', segmentIndex: 0, ratio: 0.5 })
  const { editor, select, separate, errors } = await groupingEditor(t, {
    schemaVersion: 2, project, children: [
      { tag: 'Line', uuid: 'bus', position: [10, 50], points: [[0, 0], [200, 0]], userData: { role: 'busbar' } }, bay
    ]
  })
  const before = editor.getDocument()
  select(bay.uuid)
  separate()
  assert.deepEqual(errors, [])
  const split = editor.getDocument()
  assert.deepEqual(split.project, before.project)
  assert.deepEqual(inspectDrawing(split).findings, [])
  assert.equal(split.children.length, bay.children.length + 1)
  for (const item of before.children[1].children) {
    const node = split.children.find(n => n.uuid === item.uuid)
    assert.deepEqual(node.userData, item.userData)
  }
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), before)
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), split)
  editor.importJson(split)
  assert.deepEqual(editor.getDocument(), split)
})

test('refuse unsafe group edits with no changes to document, selection, history or save baseline', async t => {
  const doc = drawing()
  doc.children.push(rect('c', 10),
    { tag: 'Group', uuid: 'empty', children: [] },
    { tag: 'Group', uuid: 'linked', userData: { entityId: 'qf' }, children: [rect('owned', 12)] },
    { tag: 'Group', uuid: 'rule', userData: { bindings: [model.createBinding('pt', 'visible')] }, children: [rect('rule-child', 18)] },
    { tag: 'Group', uuid: 'shear', scale: [2, 1], children: [{ ...rect('slanted', 8), rotate: Math.PI / 4 }] })
  const { editor, errors, select, combine, separate } = await groupingEditor(t, doc)
  const before = editor.getDocument()
  for (const [command, ids, reason] of [
    [combine, ['20', 'c'], /相邻|连续/],
    [combine, ['20', 'owned'], /同一/],
    [separate, ['10'], /普通组合|标签/],
    [separate, ['empty'], /空/],
    [separate, ['linked'], /设备|实体/],
    [separate, ['rule'], /规则|绑定/],
    [separate, ['shear'], /无损/]
  ]) {
    select(...ids)
    command()
    assert.match(errors.shift(), reason)
    assert.deepEqual(editor.selector.list.map(node => node.uuid), ids)
    assert.deepEqual(editor.getDocument(), before)
    assert.equal(editor.history.current, -1)
    assert.equal(editor.documentSession.dirty, false)
  }
})

test('adding one level below the maximum depth is rejected before changing the branch', async t => {
  let branch = [rect('a', 0), rect('b', 10)]
  for (let i = 0; i < 23; ++i) branch = [{ tag: 'Group', uuid: 'parent' + i, children: branch }]
  const { editor, errors, select, combine } = await groupingEditor(t, { children: branch })
  const before = editor.getDocument()
  select('b', 'a')
  combine()
  assert.match(errors[0], /24/)
  assert.deepEqual(editor.getDocument(), before)
  assert.equal(editor.history.current, -1)
})

test('a coordinate beyond file limits never replaces the last usable snapshot or history', t => {
  const editor = makeEditor(t)
  const errors = []
  editor.reportError = text => errors.push(text)
  editor.importJson(drawing())
  editor.updateProject({ ...editor.project, name: '保留版本' })
  const initial = editor.getDocument()
  const current = editor.history.current
  editor.transact('移动', tx => tx.update(editor.tree.children[0].uuid, { position: [1e9 + 5, 0] }))
  assert.deepEqual(editor.getDocument(), initial)
  assert.equal(editor.history.current, current)
  assert.equal(errors.length, 1)
  editor.history.undo()
  assert.equal(editor.project.name, '配电室')
})

function drawing() {
  const project = model.emptyProject('配电室')
  project.entities.push({ id: 'qf', name: '断路器', code: 'QF-1', kind: '开关', voltage: '', location: '' })
  project.points.push(model.createPoint('qf', 'sim', { id: 'pt', name: '电流', key: 'a', low: 0 }))
  return {
    schemaVersion: 2, project,
    children: [
      { tag: 'Rect', uuid: '20', width: 10, height: 20 },
      { tag: 'Box', uuid: '10', padding: [4, 4], children: [
        { tag: 'Text', uuid: 'text', text: 'A', userData: { entityId: 'qf', bindings: [model.createBinding('pt')] } }
      ] }
    ]
  }
}

test('a legacy Scene opens as an isolated v2 document, including embedded images and line roles', t => {
  const editor = makeEditor(t)
  const legacy = JSON.parse(readFileSync(new URL('./data.json', import.meta.url), 'utf8'))
  editor.importJson(legacy)
  const saved = editor.getDocument()
  assert.equal(saved.schemaVersion, 2)
  assert.deepEqual(saved.project, model.emptyProject())
  assert.equal(saved.children.length, legacy.children.length)
  assert.equal(saved.children.find(item => item.name === '导线').userData.role, 'wire')
  assert.equal(saved.children.find(item => item.name === '母线').userData.role, 'busbar')
  assert.equal(legacy.children.find(item => item.name === '母线').userData.role, undefined)
  editor.importJson(JSON.parse(JSON.stringify(saved)))
  assert.deepEqual(editor.getDocument(), saved)
  editor.importJson({ children: [] })
  assert.deepEqual(editor.getDocument(), { schemaVersion: 2, project: model.emptyProject(), children: [] })
  assert.equal(editor.history.current, -1)
  assert.equal(editor.documentSession.dirty, false)
})

test('invalid input leaves the project, selection, history and draft intact before creating any images', t => {
  const editor = makeEditor(t)
  const original = drawing()
  editor.importJson(original)
  editor.updateProject({ ...editor.project, description: '修改尚未保存' })
  editor.documentSession.beforeUnload({ preventDefault() {} })
  const draft = storage.get('dx-editor-draft-v1')
  assert.ok(draft)
  editor.selector.element = editor.tree.children[0]
  const selected = editor.selector.element
  const image = { tag: 'Img', uuid: 'safe', src: 'data:image/svg+xml,%3Csvg%2F%3E' }
  const badItems = [
    { tag: 'Scene' }, { tag: 'toString' }, { tag: 'Rect', width: Infinity },
    { tag: 'Rect', position: [0, null] }, { tag: 'Rect', scale: [1, '2'] },
    { tag: 'Rect', draw: false }, { tag: 'Text', text: {} }, { tag: 'Line', points: [[0, 1], [2, NaN]] },
    { tag: 'Rect', style: { setOption: true } }, { tag: 'Rect', hoverStyle: { lineDash: [-2] } },
    JSON.parse('{"tag":"Rect","userData":{"__proto__":{}}}'),
    { tag: 'Box', children: [{ tag: 'Text', uuid: 'safe' }] },
    { tag: 'Img', src: 'https://example.invalid/image' },
    { tag: 'Img', src: image.src, selectStyle: { src: '//example.invalid/icon' } },
    { tag: 'Img', src: 'data:image/svg+xml,' + encodeURIComponent('<svg><image href="https://example.invalid/"/></svg>') },
    { tag: 'Img', src: 'data:image/svg+xml;base64,' + btoa('<svg onload="run()"/>') },
    { tag: 'Img', src: 'data:image/svg+xml,' + encodeURIComponent('<svg><path fill="url(https://example.invalid/x)"/></svg>') },
    { tag: 'Img', src: 'data:image/svg+xml,' + encodeURIComponent('<svg style="background-image:image-set(\'https://example.invalid/x\')"/>') }
  ]
  let nested = { tag: 'Text' }
  for (let i = 0; i < 64; i++) nested = { tag: 'Box', children: [nested] }
  badItems.push(nested)
  for (const bad of badItems) {
    assert.throws(() => editor.importJson({ children: [image, { tag: 'Box', children: [bad] }] }), JSON.stringify(bad))
  }
  assert.throws(() => editor.importJson({ ...original, schemaVersion: 3 }), /版本/)
  assert.throws(() => editor.importJson({ ...original, project: { ...original.project, points: [] } }), /测点/)
  assert.throws(() => editor.importJson({ ...original, project: { ...original.project, name: '' } }), /工程/)
  assert.equal(loadedImages.length, 0)
  assert.equal(editor.selector.element, selected)
  assert.equal(editor.project.name, original.project.name)
  assert.equal(editor.project.description, '修改尚未保存')
  assert.equal(editor.history.current, 0)
  assert.equal(editor.documentSession.dirty, true)
  assert.equal(storage.get('dx-editor-draft-v1'), draft)
})

test('project edits are isolated single transactions and preserve order and editable nested data on undo', t => {
  const editor = makeEditor(t)
  const input = drawing()
  editor.importJson(input)
  input.project.name = '外部修改'
  const initial = editor.getDocument()
  assert.equal(initial.project.name, '配电室')
  assert.throws(() => editor.updateProject({ ...editor.project, points: [] }), /测点/)
  const next = { ...editor.project, name: '车间' }
  editor.updateProject(next)
  next.name = '外部修改'
  assert.equal(editor.history.current, 0)
  assert.equal(editor.documentSession.dirty, true)
  assert.equal(editor.project.name, '车间')
  editor.transact('调整图层', tx => {
    tx.reorder('10', 0)
    tx.reorder('20', 1)
  })
  editor.history.undo()
  assert.deepEqual(editor.getDocument().children, initial.children)
  editor.history.undo()
  assert.deepEqual(editor.getDocument(), initial)
  assert.equal(editor.documentSession.dirty, false)
  editor.history.redo()
  editor.history.redo()
  assert.equal(editor.project.name, '车间')
  assert.deepEqual(editor.tree.children.map(item => item.uuid), ['10', '20'])
  const box = editor.tree.children[0]
  editor.transact('编辑图形', tx => {
    tx.update(box.uuid, { padding: [9, 4] })
    tx.update(box.children[0].uuid, prev => ({
      userData: {
        ...prev.userData,
        bindings: [{ ...prev.userData.bindings[0], prefix: 'A' }]
      }
    }))
  })
  editor.history.undo()
  assert.equal(editor.tree.children[0].padding[0], 4)
  assert.equal(editor.tree.children[0].children[0].userData.bindings[0].prefix, '')
})

test('the download, recovery copy and unsaved draft carry the same configuration and bindings', async t => {
  const editor = makeEditor(t)
  editor.importJson(drawing())
  editor.updateProject({ ...editor.project, description: '下载版本' })
  const saved = editor.getDocument()
  assert.equal(editor.documentSession.startDownload(json => assert.deepEqual(JSON.parse(json), saved)), true)
  assert.equal(editor.documentSession.dirty, false)
  const [copy] = editor.documentSession.getRecoveryCopies()
  editor.updateProject({ ...editor.project, description: '未保存' })
  const draft = editor.getDocument()
  editor.documentSession.beforeUnload({ preventDefault() {} })
  const reopened = makeEditor(t)
  await reopened.documentSession.restoreDraft(window.confirm)
  assert.deepEqual(reopened.getDocument(), draft)
  assert.equal(reopened.documentSession.dirty, true)
  assert.equal(await reopened.documentSession.restoreRecoveryCopy(copy.id), true)
  assert.deepEqual(reopened.getDocument(), saved)
  assert.equal(reopened.documentSession.dirty, true)
})

test('station symbols, readouts and port/busbar links round-trip without inferring neighboring links', async t => {
  const { normalizeDocument } = await server.ssrLoadModule('/src/monitor/document.ts')
  const { stationExample } = await server.ssrLoadModule('/src/monitor/example.ts')
  const input = stationExample()
  const editor = makeEditor(t)
  editor.importJson(input)
  const snapshot = editor.getDocument()
  assert.deepEqual(normalizeDocument(snapshot), snapshot)
  editor.importJson(snapshot)
  assert.deepEqual(editor.getDocument(), snapshot)
  const wire = input.children.find(item => item.userData?.connections?.end?.segmentIndex === 0)
  const end = wire.userData.connections.end
  for (const patch of [{ ratio: 1.5 }, { segmentIndex: -1 }, { portIndex: 0 }, { targetId: 'missing' }]) {
    wire.userData.connections.end = { ...end, ...patch }
    assert.throws(() => normalizeDocument(input), /导线|母线/)
  }
  delete wire.userData.connections.end
  const normalized = normalizeDocument(input)
  assert.equal(normalized.children.find(item => item.uuid === wire.uuid).userData.connections.end, undefined)
  wire.userData.connections.start.portIndex = 1e6
  assert.throws(() => normalizeDocument(input), /端口/)
})

test('snapshots preserve design visibility while editing text without changing the active object', t => {
  const editor = makeEditor(t)
  editor.importJson(drawing())
  const box = editor.tree.children[1]
  editor.selector.element = box
  editor.selector.editing = true
  box.children[0].visible = false
  const snapshot = editor.getDocument()
  assert.equal(snapshot.children[1].children[0].visible, undefined)
  assert.equal(box.children[0].visible, false)
  snapshot.children[1].padding[0] = 10
  snapshot.project.points[0].simulation.value = 500
  assert.equal(box.padding[0], 4)
  assert.equal(editor.project.points[0].simulation.value, 50)
})

test('undo restores a clean baseline when an optional field is reinserted in a different property order', t => {
  const editor = makeEditor(t)
  const input = drawing()
  input.project.points[0].high = 80
  editor.importJson(input)
  const next = editor.getDocument().project
  delete next.points[0].low
  editor.updateProject(next)
  assert.equal(editor.documentSession.dirty, true)
  editor.history.undo()
  assert.deepEqual(editor.project, input.project)
  assert.equal(editor.documentSession.dirty, false)
})

test('an unfinished wire stays on the canvas but is excluded from the saved project', async t => {
  const { Line } = await server.ssrLoadModule('/src/dxCanvas/index.ts')
  const editor = makeEditor(t)
  editor.importJson({ children: [] })
  const wire = new Line({ points: [[0, 0]], userData: { role: 'wire' } })
  editor.tree.add(wire)
  editor.tool.activeTool = { type: 'drawWire', wire }
  assert.deepEqual(editor.getDocument().children, [])
  assert.equal(editor.tree.children[0], wire)
})

test('embedded configuration secrets and oversized downloads are rejected before backup', t => {
  const editor = makeEditor(t)
  const input = drawing()
  input.project.sources[0].password = 'not-a-credential'
  assert.throws(() => editor.importJson(input), /字段/)
  editor.importJson(drawing())
  editor.docStore.doc.children[0].name = '图'.repeat(Math.ceil(model.MAX_FILE_BYTES / 3))
  assert.throws(() => editor.documentSession.startDownload(() => assert.fail('download started')), /16 MB/)
  assert.deepEqual(editor.documentSession.getRecoveryCopies(), [])
})

test('a legacy eight MiB SVG saves once even after hover, selection and a second import', t => {
  const editor = makeEditor(t)
  const src = 'data:image/svg+xml;base64,' + Buffer.from('<svg><desc>' + 'a'.repeat(6400000) + '</desc></svg>').toString('base64')
  const hover = 'data:image/svg+xml,' + encodeURIComponent('<svg><circle r="1"/></svg>')
  editor.importJson({ children: [{ tag: 'Img', uuid: 'equipment', src, size: [30, 30], hoverStyle: { src: hover } }] })
  const image = editor.tree.children[0]
  image.src = hover
  let raw
  editor.documentSession.startDownload(snapshot => { raw = snapshot })
  assert.ok(Buffer.byteLength(raw) < 8600000)
  const saved = JSON.parse(raw)
  assert.equal(saved.children[0].src, src)
  assert.equal(saved.children[0].style.src, undefined)
  assert.equal(saved.children[0].hoverStyle.src, hover)
  editor.importJson(saved)
  assert.equal(editor.tree.children[0].src, src)
  assert.deepEqual(editor.getDocument(), saved)
})

test('image sources embedded only in legacy style survive clipboard and base image changes', t => {
  const editor = makeEditor(t)
  const src = 'data:image/svg+xml,' + encodeURIComponent('<svg><rect width="2" height="3"/></svg>')
  const active = 'data:image/svg+xml,' + encodeURIComponent('<svg><circle r="3"/></svg>')
  editor.importJson({ children: [{ tag: 'Img', style: { src }, selectStyle: { src: active } }] })
  const cloned = editor.tree.children[0].clone()
  assert.equal(cloned.src, src)
  cloned.src = active
  assert.equal(cloned.toJSON().src, src)
  assert.equal(cloned.toJSON().style.src, undefined)
})

test('expanded v2 snapshot must fit in UTF-8 before the imported scene replaces the original', t => {
  const editor = makeEditor(t)
  editor.importJson(drawing())
  editor.updateProject({ ...editor.project, name: '已修改' })
  const previous = editor.getDocument()
  const candidate = { children: [{ tag: 'Rect', name: '', width: 5, height: 5 }] }
  const space = model.MAX_FILE_BYTES - Buffer.byteLength(JSON.stringify(candidate)) - 10
  candidate.children[0].name = '站'.repeat(Math.floor(space / 3))
  assert.ok(Buffer.byteLength(JSON.stringify(candidate)) < model.MAX_FILE_BYTES)
  assert.throws(() => editor.importJson(candidate), /16 MB/)
  assert.deepEqual(editor.getDocument(), previous)
  assert.equal(editor.history.current, 0)
  assert.equal(editor.documentSession.dirty, true)
  editor.history.undo()
  assert.equal(editor.project.name, '配电室')
})

test('an edit that would make the project impossible to reopen keeps the last history and draft', t => {
  const editor = makeEditor(t)
  const errors = []
  editor.reportError = text => errors.push(text)
  editor.importJson(drawing())
  editor.updateProject({ ...editor.project, name: '已改名' })
  const before = editor.getDocument()
  const draft = JSON.stringify({ version: 1, document: before })
  storage.set('dx-editor-draft-v1', draft)
  editor.transact('重命名', tx =>
    tx.update(editor.tree.children[0].uuid, { name: '图'.repeat(Math.ceil(model.MAX_FILE_BYTES / 3)) })
  )
  assert.equal(editor.history.current, 0)
  assert.match(errors[0], /16 MB/)
  assert.deepEqual(editor.getDocument(), before)
  assert.equal(storage.get('dx-editor-draft-v1'), draft)
  assert.equal(editor.documentSession.dirty, true)
  editor.history.undo()
  assert.equal(editor.project.name, '配电室')
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), before)
})

test('invalid nested styles cannot replace a valid history entry or recovery draft', t => {
  const editor = makeEditor(t)
  const errors = []
  editor.reportError = text => errors.push(text)
  editor.importJson({ children: [{ tag: 'Box', children: [
    { tag: 'Text', text: '馈线', style: { fontSize: 16, fillStyle: '#162f51' } }
  ] }] })
  editor.updateProject({ ...editor.project, name: '上一版' })
  const before = editor.getDocument()
  editor.documentSession.flush()
  const draft = storage.get('dx-editor-draft-v1')
  assert.deepEqual(JSON.parse(draft).document, before)
  for (const [slot, field, value] of [
    ['style', 'fontSize', 1_000_000_001],
    ['style', 'lineWidth', -1_000_000_001],
    ['selectStyle', 'lineDash', [3, -1]],
    ['hoverStyle', 'lineDashOffset', Infinity]
  ]) {
    const label = editor.tree.children[0].children[0]
    editor.transact('修改外观', tx =>
      tx.update(label.uuid, prev => ({ [slot]: { ...(prev[slot] ?? {}), [field]: value } }))
    )
    assert.match(errors.at(-1) ?? '', new RegExp(field))
    assert.equal(editor.history.current, 0)
    assert.deepEqual(editor.getDocument(), before)
    editor.documentSession.flush()
    assert.deepEqual(JSON.parse(storage.get('dx-editor-draft-v1')).document, before)
  }
  editor.history.undo()
  assert.equal(editor.documentSession.dirty, false)
  editor.history.redo()
  assert.deepEqual(editor.getDocument(), before)
  editor.documentSession.startDownload(snapshot => assert.deepEqual(JSON.parse(snapshot), before))
})

test('style measurements at the exact file limit survive undo and reopening', t => {
  const editor = makeEditor(t)
  editor.importJson({ children: [{ tag: 'Line', points: [[0, 0], [1, 0]], style: { lineWidth: 1 } }] })
  editor.transact('修改外观', tx =>
    tx.update(editor.tree.children[0].uuid, prev => ({ style: { ...prev.style, lineWidth: 1_000_000_000 } }))
  )
  const scene = editor.getDocument()
  assert.equal(scene.children[0].style.lineWidth, 1_000_000_000)
  editor.history.undo()
  assert.equal(editor.tree.children[0].style.lineWidth, 1)
  editor.history.redo()
  editor.importJson(JSON.parse(JSON.stringify(scene)))
  assert.deepEqual(editor.getDocument(), scene)
})

test('an oversized point table edit is rejected before replacing the project', t => {
  const editor = makeEditor(t)
  const candidate = drawing()
  const name = '站'.repeat(Math.ceil(model.MAX_FILE_BYTES / 3) - 1100)
  candidate.children[0].name = name
  editor.importJson(candidate)
  const project = editor.project
  assert.throws(() => editor.updateProject({ ...project, description: '测'.repeat(2000) }), /16 MB/)
  assert.equal(editor.project === project, true)
  assert.equal(editor.history.current, -1)
  assert.equal(editor.documentSession.dirty, false)
})
