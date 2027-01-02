import path from 'node:path'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, stationExample, emptyProject, createBinding, createPoint, inspectDrawing, filterFindings
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;[{ stationExample }, { emptyProject, createBinding, createPoint }, { inspectDrawing, filterFindings }] =
    await Promise.all(['example', 'model', 'inspection'].map(load))
})
after(() => server?.close())

test('the 67-shape station is clean and repeated alarm rules report missing limits once per shape and point', () => {
  const drawing = stationExample()
  const initial = inspectDrawing(drawing)
  assert.equal(initial.objects, 67)
  assert.deepEqual(initial.findings, [])
  const point = drawing.project.points.find(p => p.id === 'tr1-voltage')
  delete point.low
  delete point.high
  const result = inspectDrawing(drawing)
  assert.equal(result.findings.length, 1)
  const [item] = result.findings
  assert.equal(item.level, 'error')
  assert.equal(item.action, 'binding')
  assert.equal(item.uuid, 'label-tr1-voltage')
  assert.match(item.reason, /越限/)
  assert.deepEqual(result.refs, initial.refs)
  assert.equal(result.rules, initial.rules)
  assert.equal(result.bound, initial.bound)
  assert.equal(result.used, initial.used)
  point.high = 0
  assert.deepEqual(inspectDrawing(drawing).findings, [])
})

test('findings keep canvas order within a level and distinguish static symbols, unfinished widgets and wiring', () => {
  const project = emptyProject()
  project.entities.push({ id: 'unused', name: '备用柜', code: 'SW-42' })
  project.sources.push({ id: 'gateway', name: '网关', kind: 'http' })
  const children = [
    { tag: 'Img', uuid: 'static', name: '装饰' },
    { tag: 'Line', uuid: 'wire-1', name: '导线' },
    { tag: 'Group', uuid: 'group', name: '进线', children: [
      { tag: 'Img', uuid: 'widget', name: '开关', userData: { widget: 'breaker' } },
      { tag: 'Line', uuid: 'wire-2', name: '导线', userData: { connections: { start: { targetId: 'bus' } } } },
      { tag: 'Rect', uuid: 'ref', name: '设备', userData: { entityId: 'missing' } }
    ] },
    { tag: 'Line', uuid: 'bus', name: '母线', userData: { role: 'busbar' } },
    { tag: 'Text', uuid: 'rule', name: '读数', userData: { bindings: [createBinding('missing')] } }
  ]
  const { findings } = inspectDrawing({ children, project })
  assert.deepEqual(findings.map(item => [item.level, item.uuid || item.tab, item.action]), [
    ['error', 'ref', 'binding'], ['error', 'rule', 'binding'],
    ['warning', 'wire-1', 'wiring'], ['warning', 'widget', 'binding'], ['warning', 'wire-2', 'wiring'],
    ['warning', 'entities', undefined], ['warning', 'points', undefined],
    ['info', 'static', undefined], ['info', 'sources', undefined]
  ])
  assert.match(findings[4].reason, /终点/)
  assert.equal(findings[4].endpoint, 'end')
  assert.equal(findings[2].endpoint, 'start')
  assert.deepEqual(filterFindings(findings, 'all', 'sw-42').map(item => item.entityId), ['unused', 'unused'])
})

test('local positions and ancestor restrictions disambiguate names without changing the drawing', () => {
  const children = [
    { tag: 'Group', uuid: 'a', name: '配电室', position: [600, 500], visible: false, children: [
      { tag: 'Group', uuid: 'b', name: '一号柜', locked: true, children: [
        { tag: 'Line', uuid: 'wire-1', name: '导线', position: [-2.5, 0], hittable: false }
      ] }
    ] },
    { tag: 'Line', uuid: 'wire-2', name: '导线', position: [56, 80] }
  ]
  const original = structuredClone(children)
  const { findings } = inspectDrawing({ children, project: emptyProject() })
  assert.equal(findings.length, 2)
  assert.equal(findings[0].path, '配电室 / 一号柜')
  assert.deepEqual(findings[0].position, [-2.5, 0])
  assert.match(findings[0].restriction, /配电室.*隐藏.*一号柜.*锁定.*禁止命中/)
  assert.ok(!findings[1].restriction)
  assert.deepEqual(filterFindings(findings, 'warning', '配电室/一号柜/导线'), [findings[0]])
  assert.deepEqual(filterFindings(findings, 'all', '未连接'), findings)
  assert.deepEqual(filterFindings(findings, 'info', '导线'), [])
  assert.deepEqual(children, original)
})

test('unused sources are identified by protocol and stable id without exposing the address', () => {
  const project = emptyProject()
  for (const id of ['bay-A', 'bay-B']) {
    project.sources.push({ id, name: '备用采集', kind: 'http', url: 'http://127.0.0.1:8100/' + id })
  }
  const { findings } = inspectDrawing({ children: [], project })
  assert.deepEqual(findings.map(item => item.sourceId), ['bay-A', 'bay-B'])
  assert.deepEqual(filterFindings(findings, 'info', 'bay-b'), [findings[1]])
  assert.deepEqual(filterFindings(findings, 'all', 'HTTP'), findings)
  assert.equal(filterFindings(findings, 'all', '127.0.0.1').length, 0)
  assert.doesNotMatch(JSON.stringify(findings), /127\.0\.0\.1/)
})

test('a broken wiring reference is distinct from an unconnected end', () => {
  const children = [{ uuid: 'line', name: '导线', tag: 'Line', userData: {
    connections: { start: { targetId: 'deleted' } }
  } }]
  const { findings } = inspectDrawing({ children, project: emptyProject() })
  assert.equal(findings.length, 1)
  assert.equal(findings[0].level, 'error')
  assert.equal(findings[0].action, 'wiring')
  assert.equal(findings[0].endpoint, 'start')
  assert.match(findings[0].reason, /起点.*不存在/)
})

test('incompatible conditions identify their point and search both the graphic owner and signal device', () => {
  const project = emptyProject()
  project.entities.push({ id: 'owner', code: 'HW-1', name: '开关柜' }, { id: 'source', code: 'PLC-2', name: '控制器' })
  project.points.push(
    createPoint('source', 'sim', { id: 'state', type: 'boolean', name: '状态', key: 'Bay.A1.state' }),
    createPoint('source', 'sim', { id: 'text', type: 'string', name: '状态', key: 'Bay.A1.text' })
  )
  const children = [{ tag: 'Ellipse', uuid: 'lamp', name: '指示灯', userData: {
    entityId: 'owner', bindings: [
      createBinding('state', 'blink', { when: 'alarm' }),
      createBinding('state', 'visible', { when: 'positive' }),
      createBinding('text', 'color', { when: 'on' })
    ]
  } }]
  const { findings, refs } = inspectDrawing({ children, project })
  const errors = findings.filter(item => item.level === 'error')
  assert.equal(errors.length, 2)
  assert.deepEqual(errors.map(item => item.effect), ['blink', 'color'])
  assert.match(errors[0].reason, /数值测点/)
  assert.match(errors[1].reason, /文本测点/)
  for (const term of ['开关柜', ' hw-1 ', 'PLC-2', '控制器', '指示灯']) {
    assert.deepEqual(filterFindings(findings, 'error', term), errors)
  }
  assert.deepEqual(filterFindings(findings, 'error', 'BAY.A1.state'), [errors[0]])
  assert.deepEqual(filterFindings(findings, 'error', 'bay.a1.text'), [errors[1]])
  assert.deepEqual(refs.get('source'), ['lamp'])
  assert.deepEqual(refs.get('owner'), ['lamp'])
})

test('editing a switch point into a number flags both switch conditions until the rule is repaired', () => {
  const project = emptyProject()
  project.entities.push({ id: 'owner', code: 'QF-1', name: '馈线' })
  const point = createPoint('owner', 'sim', { id: 'status', type: 'boolean', name: '负载', key: 'qf1.load' })
  project.points.push(point)
  const rule = createBinding(point.id, 'color', { when: 'on' })
  const children = [{ tag: 'Ellipse', uuid: 'lamp', name: '状态灯', userData: {
    widget: 'lamp', entityId: 'owner', bindings: [rule]
  } }]
  const errors = () => inspectDrawing({ children, project }).findings.filter(item => item.level === 'error')
  assert.deepEqual(errors(), [])
  point.type = 'number'
  for (const when of ['on', 'off']) {
    rule.when = when
    const findings = errors()
    assert.equal(findings.length, 1)
    assert.match(findings[0].reason, /开关条件.*数值测点/)
    assert.equal(findings[0].action, 'binding')
    assert.equal(findings[0].pointId, point.id)
    assert.equal(findings[0].effect, 'color')
    assert.equal(rule.when, when)
  }
  rule.when = 'positive'
  assert.deepEqual(errors(), [])
})
