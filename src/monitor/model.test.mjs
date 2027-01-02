import path from 'node:path'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, stationExample, createBinding, assertProject, assertBindings, inspectDrawing, rules

before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;[{ stationExample }, { createBinding }, { assertProject, assertBindings }, { inspectDrawing }, rules] =
    await Promise.all(['example', 'model', 'validation', 'inspection', 'rules'].map(load))
})
after(() => server?.close())

test('editable example contains wired and bound equipment and passes preflight after a JSON round trip', () => {
  const drawing = JSON.parse(JSON.stringify(stationExample()))
  assertProject(drawing.project)
  assertBindings(drawing.children, drawing.project)
  const check = inspectDrawing(drawing)
  assert.deepEqual(check.findings, [])
  assert.equal(check.used, drawing.project.points.length)
  assert.equal(check.refs.size, drawing.project.entities.length)
  assert.equal(new Set(drawing.children.map(item => item.uuid)).size, drawing.children.length)
  const targets = new Map(drawing.children.map(node => [node.uuid, node]))
  for (const line of drawing.children.filter(item => item.userData?.role === 'wire')) {
    for (const [side, point] of [['start', line.points[0]], ['end', line.points.at(-1)]]) {
      const ref = line.userData.connections[side]
      const t = targets.get(ref.targetId)
      const { x, y } = ref.portIndex === undefined ? { x: t.points[1][0] * ref.ratio, y: 0 } : t.userData.ellipseData[ref.portIndex]
      assert.ok(Math.abs(line.position[0] + point[0] - t.position[0] - x) < 1e-6, line.uuid)
      assert.ok(Math.abs(line.position[1] + point[1] - t.position[1] - y) < 1e-6, line.uuid)
    }
  }
})

test('configuration rejects duplicate IDs, ambiguous codes, invalid thresholds, broken references and embedded credentials', () => {
  const changes = [
    p => { p.sources[0].id = 'constructor' },
    p => { p.entities[1].id = p.entities[0].id },
    p => { p.entities[1].code = p.entities[0].code.toLowerCase() },
    p => { p.points[0].low = 20 },
    p => { p.points[0].precision = 50 },
    p => { p.points[0].key = 'test.__proto__.bad' },
    p => { p.sources = [] },
    p => { p.sources[0].intervalMs = 0 },
    p => { Object.assign(p.sources[0], { kind: 'http', url: 'https://user:pass@source.test/' }) },
    p => { Object.assign(p.sources[0], { kind: 'ws', url: 'wss://source.test/?token=x' }) },
    p => { Object.assign(p.sources[0], { kind: 'http', url: 'file:///test' }) }
  ]
  for (const change of changes) {
    const { project } = stationExample()
    change(project)
    assert.throws(() => assertProject(project))
  }
})

test('only valid binding effects and input types make it into a drawing', () => {
  const { project } = stationExample()
  const p = project.points.find(p => p.type === 'boolean')
  const object = { tag: 'Rect', name: 'label', userData: { bindings: [] } }
  for (const binding of [
    createBinding('missing'), createBinding(p.id, 'flow'), createBinding(p.id, 'bar'),
    createBinding(p.id, 'blink', { speed: 0 }), createBinding(p.id, 'visible', { when: 'constructor' })
  ]) {
    object.userData.bindings = [binding]
    assert.throws(() => assertBindings([{ tag: 'Group', children: [object] }], project))
  }
  object.userData.bindings = [createBinding(p.id), createBinding(p.id)]
  assert.throws(() => assertBindings([object], project))
})

test('zero, false, equality, expired samples and signal gaps have distinct meanings', () => {
  const { project } = stationExample()
  const p = project.points[0]
  const b = project.points.find(p => p.type === 'boolean')
  const sample = (value, quality = 'good') => ({ value, quality, ts: 100 })
  assert.equal(rules.reading(p, sample(0)), '0.00 kV')
  assert.equal(rules.reading(b, sample(false)), '分闸')
  assert.equal(rules.reading(b, sample(false, 'stale')), '—')
  assert.equal(rules.exceeds(p, p.high), false)
  assert.equal(rules.exceeds(p, p.low - 0.1), true)
  assert.equal(rules.matches(createBinding(b.id, 'color', { when: 'off' }), b, sample(false)), true)
  assert.equal(rules.matches(createBinding(p.id, 'flow'), p, sample(100, 'bad')), false)
  assert.equal(rules.barRatio(p, 10), 0.5)
  assert.equal(rules.seriesSegments([sample(0), sample(1, 'bad'), sample(3)], 100, 30).length, 2)
})

test('binding rules are checked against the widget that paints them and the point type', () => {
  const { project } = stationExample()
  const signal = project.points.find(point => point.type === 'boolean').id
  const analog = project.points.find(point => point.type === 'number').id
  const configure = (tag, widget, binding) => assertBindings([
    { tag, userData: { widget, bindings: binding ? [binding] : [] } }
  ], project)
  assert.throws(() => configure('Text', 'readout', createBinding(analog, 'bar')), /矩形/)
  assert.throws(() => configure('Rect', 'trend', createBinding(analog, 'bar')), /趋势/)
  assert.throws(() => configure('Rect', 'trend', createBinding(signal)), /数值/)
  assert.throws(() => configure('Ellipse', 'trend'), /组件/)
  assert.throws(() => configure('Rect', 'unknown'), /组件/)
  assert.throws(() => configure('Rect', 'constructor'), /组件/)
  configure('Rect', undefined, createBinding(analog, 'bar'))
  configure('Rect', 'trend', createBinding(analog))
  configure('Rect', 'trend', createBinding(signal, 'visible', { when: 'on' }))
  configure('Ellipse', 'lamp', createBinding(signal, 'color'))
  configure('Text', 'readout', createBinding(signal, 'value'))
})

test('preflight catches an incomplete trend even when secondary animation rules are present', () => {
  const drawing = stationExample()
  const p = drawing.project.points[0]
  const trend = { tag: 'Rect', uuid: 'new-trend', name: '电压趋势', userData: {
    widget: 'trend', bindings: [createBinding(p.id, 'blink')]
  } }
  drawing.children.push(trend)
  const result = inspectDrawing(drawing)
  assert.equal(result.findings.length, 1)
  assert.equal(result.findings[0].uuid, trend.uuid)
  assert.match(result.findings[0].reason, /趋势.*实时数值/)
  trend.userData.bindings.push(createBinding(p.id))
  assert.deepEqual(inspectDrawing(drawing).findings, [])
})
