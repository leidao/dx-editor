import path from 'node:path'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, stationExample, createBinding, buildReferenceIndex, inspectDrawing
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;[{ stationExample }, { createBinding }, { inspectDrawing }, { buildReferenceIndex }] =
    await Promise.all(['example', 'model', 'inspection', 'references'].map(load))
})
after(() => server?.close())

test('direct ownership plus multiple rules from other devices count once per entity and drawing', () => {
  const { project } = stationExample()
  const lamp = { tag: 'Ellipse', uuid: 'lamp', name: '信号', position: [-10, 32],
    userData: { entityId: 'qf111', widget: 'lamp', bindings: [
      createBinding('qf112-current', 'color'), createBinding('qf112-current', 'blink'),
      createBinding('qf112-closed', 'visible'), createBinding('qf111-closed', 'rotate')
    ] } }
  const children = [{ tag: 'Group', name: '高压柜', uuid: 'outer', visible: false,
    children: [{ tag: 'Group', name: '进线间隔', uuid: 'inner', locked: true, children: [lamp] }] }]
  const previous = structuredClone({ project, children })
  const refs = buildReferenceIndex(project, children)
  for (const entity of ['qf111', 'qf112']) {
    assert.equal(refs.entityObjects.get(entity).length, 1)
    assert.equal(refs.entityObjects.get(entity)[0].uuid, 'lamp')
  }
  const [ref] = refs.entityObjects.get('qf112')
  assert.equal(ref.entityId, 'qf111')
  assert.equal(ref.kind, '指示灯')
  assert.equal(ref.path, '高压柜 / 进线间隔')
  assert.deepEqual(ref.position, [-10, 32])
  assert.match(ref.restriction, /高压柜.*隐藏.*进线间隔.*锁定/)
  assert.deepEqual(refs.pointObjects.get('qf112-current'), [{ ref, effects: ['color', 'blink'] }])
  assert.equal(refs.entityPoints.get('qf112').length, 2)
  assert.equal(refs.sourcePoints.get('sim').length, 15)
  assert.deepEqual({ project, children }, previous)
})

test('equipment, label and wires use one order everywhere and each point lists only its own references', () => {
  const drawing = stationExample()
  const result = inspectDrawing(drawing)
  const index = buildReferenceIndex(drawing.project, drawing.children)
  for (const [id, refs] of index.entityObjects) {
    assert.deepEqual(result.refs.get(id), refs.map(ref => ref.uuid))
    assert.deepEqual(result.references.entityObjects.get(id), refs)
    assert.equal(refs[0].tag, 'Img')
  }
  const amps = index.pointObjects.get('qf111-current')
  assert.equal(amps.length, 2)
  assert.deepEqual(amps.map(item => item.ref.kind).sort(), ['数值框', '进度条'].sort())
  const closed = index.pointObjects.get('qf111-closed')
  assert.equal(closed.filter(item => item.ref.kind === '导线').length, 2)
  assert.equal(closed.filter(item => item.ref.kind === '断路器').length, 1)
})

test('an unowned signal can be located via its point, absent paths and standalone objects are safe', () => {
  const { project } = stationExample()
  const refs = buildReferenceIndex(project, [
    { tag: 'Text', uuid: 'value', userData: { bindings: [createBinding('tr1-voltage')] } },
    { tag: 'Rect', uuid: 'plain' }
  ])
  const [value] = refs.entityObjects.get('tr1')
  assert.equal(value.entityId, undefined)
  assert.deepEqual(value.position, [0, 0])
  assert.equal(value.path, '')
  assert.equal(value.restriction, '')
  assert.equal(value.kind, '文字')
  assert.equal(refs.entityObjects.size, 1)
})
