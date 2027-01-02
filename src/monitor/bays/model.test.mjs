import path from 'node:path'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

let server, emptyProject, stationExample, assertProject, bayTitles, suggestBay, planBay
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;[{ emptyProject }, { stationExample }, { assertProject }, { bayTitles, suggestBay, planBay }] =
    await Promise.all(['model', 'example', 'validation', 'bays/model'].map(load))
})
after(() => server?.close())

function withBay(project, { entity, points }) {
  return { ...project, entities: [...project.entities, entity], points: [...project.points, ...points] }
}

for (const [kind, title, code, device, fields] of [
  ['feeder', '馈线间隔', 'QF201', '断路器', [
    ['closed', '开关位置', 'boolean', '', 'constant', true],
    ['current', '电流', 'number', 'A', 'sine', 90, undefined, 150]
  ]],
  ['transformer', '变压器间隔', 'T03', '变压器', [
    ['voltage', '线电压', 'number', 'kV', 'sine', 10.4, 9, 11],
    ['temperature', '绕组温度', 'number', '°C', 'sine', 58, undefined, 85]
  ]],
  ['tie', '母联间隔', 'QF200', '母联', [
    ['closed', '开关位置', 'boolean', '', 'constant', false]
  ]]
]) {
  test(kind + ' creates ordered, independently bound points with the preset values and limits', () => {
    const project = emptyProject()
    const input = suggestBay(project, kind)
    assert.equal(bayTitles[kind], title)
    assert.equal(input.kind, kind)
    assert.equal(input.code, code)
    assert.equal(input.prefix, code.toLowerCase())
    const plan = planBay(project, input)
    const { entity, points } = plan
    assert.equal(entity.kind, device)
    assert.equal(entity.code, code)
    assert.equal(points.length, fields.length)
    fields.forEach(([field, name, type, unit, mode, value, low, high], index) => {
      const point = points[index]
      assert.equal(point.entityId, entity.id)
      assert.equal(point.sourceId, 'sim')
      assert.equal(point.key, input.prefix + '.' + field)
      assert.deepEqual([point.name, point.type, point.unit, point.low, point.high], [name, type, unit, low, high])
      assert.equal(point.simulation.mode, mode)
      assert.equal(point.simulation.value, value)
    })
    assertProject(withBay(project, plan))
  })
}

test('planning trims input, keeps custom paths, and returns fresh IDs without editing the example or form', () => {
  const { project } = stationExample()
  const original = structuredClone(project)
  const input = Object.freeze({
    ...suggestBay(project, 'feeder'), name: '  二期 生产线  ', code: ' F-03 ',
    voltage: ' 35 kV ', location: ' 东侧 3 号柜 ', prefix: ' station.F03 '
  })
  const first = planBay(project, input)
  const second = planBay(project, input)
  assert.deepEqual(first.entity, {
    id: first.entity.id, name: '二期 生产线', code: 'F-03', voltage: '35 kV', location: '东侧 3 号柜', kind: '断路器'
  })
  assert.deepEqual(first.points.map(p => p.key), ['station.F03.closed', 'station.F03.current'])
  assert.notEqual(first.entity.id, second.entity.id)
  assert.equal(new Set([...first.points, ...second.points].map(p => p.id)).size, 4)
  assertProject(withBay(project, first))
  first.points[0].simulation.value = false
  assert.equal(second.points[0].simulation.value, true)
  assert.deepEqual(project, original)
})

test('suggestions skip occupied codes regardless of case or outer whitespace, preserving zero padding', () => {
  const { project } = stationExample()
  for (const code of [' qf201 ', 'Qf202', 'QF204', ' t03 ', ' qf200']) {
    project.entities.push({ ...project.entities[0], id: code.trim(), code, name: code.trim() })
  }
  assertProject(project)
  for (const [kind, code] of [['feeder', 'QF203'], ['transformer', 'T04'], ['tie', 'QF203']]) {
    const input = suggestBay(project, kind)
    assert.equal(input.code, code)
    assert.equal(input.prefix, code.toLowerCase())
    assertProject(withBay(project, planBay(project, input)))
  }
})

test('a stale plan is rejected when a device now owns its code or name', () => {
  const project = emptyProject()
  const input = suggestBay(project, 'feeder')
  const next = withBay(project, planBay(project, input))
  const original = structuredClone(next)
  assert.throws(() => planBay(next, { ...input, code: ' qf201 ', name: '新馈线', prefix: 'other' }), /设备编码.*已存在/)
  assert.throws(() => planBay(next, { ...input, code: 'QF202', name: ' ' + input.name, prefix: 'other' }), /设备名称.*已存在/)
  assert.deepEqual(next, original)
})

test('changing just the code and prefix leaves a usable suggestion for the next bay', () => {
  const project = emptyProject()
  const input = suggestBay(project, 'feeder')
  const next = withBay(project, planBay(project, { ...input, code: 'F-09', prefix: 'f-09' }))
  const suggestion = suggestBay(next, 'feeder')
  assert.notEqual(suggestion.name, input.name)
  assertProject(withBay(next, planBay(next, suggestion)))
})

test('required fields and full point paths are validated, including the longer temperature suffix', () => {
  const project = emptyProject()
  const input = suggestBay(project, 'transformer')
  for (const [key, pattern] of [['code', /编码/], ['name', /名称/], ['sourceId', /数据源/], ['prefix', /前缀/]]) {
    assert.throws(() => planBay(project, { ...input, [key]: '  ' }), pattern)
  }
  for (const prefix of ['.bay', 'bay.', 'a..b', 'a. b', 'a.__proto__', 'constructor', 'x'.repeat(245)]) {
    assert.throws(() => planBay(project, { ...input, prefix }), /字段路径/)
  }
})

const gateway = { id: 'gw', name: '网关', kind: 'http', url: 'https://example.test/', intervalMs: 1000, staleMs: 5000 }

for (const [kind, occupied, code, unrelated] of [
  ['feeder', ['qf201.closed', 'qf202.current'], 'QF203', 'qf203.voltage'],
  ['transformer', ['t03.voltage', 't04.temperature'], 'T05', 't05.current'],
  ['tie', ['qf200.closed'], 'QF201', 'qf201.current']
]) {
  test(kind + ' skips only exact preset paths on the default source after the device is renamed', () => {
    const project = emptyProject()
    project.sources.unshift(gateway)
    const { entity, points } = planBay(project, suggestBay(project, kind))
    project.entities.push({ ...entity, code: 'DEV901', name: '已改名设备' })
    project.points = points.map((point, i) => ({ ...point, key: occupied[i] }))
    const prefix = code.toLowerCase()
    const key = prefix + '.' + occupied[0].split('.')[1]
    project.points.push(
      { ...points[0], id: 'other-field', key: unrelated },
      { ...points[0], id: 'other-case', key: key.toUpperCase() },
      { ...points[0], id: 'other-source', key, sourceId: gateway.id }
    )
    const input = suggestBay(project, kind)
    assert.equal(input.sourceId, 'sim')
    assert.equal(input.code, code)
    assert.equal(input.prefix, prefix)
    assertProject(withBay(project, planBay(project, input)))
  })
}

test('suggestions prefer simulation, fall back to another source and handle a missing or removed source', () => {
  const project = emptyProject()
  project.sources.unshift(gateway)
  assert.equal(suggestBay(project, 'tie').sourceId, 'sim')
  project.sources.pop()
  const input = suggestBay(project, 'tie')
  assert.equal(input.sourceId, 'gw')
  const next = withBay(project, planBay(project, { ...input, code: 'QF901', name: '已改名母联' }))
  assertProject(next)
  assert.equal(suggestBay(next, 'tie').code, 'QF201')
  project.sources = []
  const missing = suggestBay(project, 'tie')
  assert.equal(missing.sourceId, '')
  assert.throws(() => planBay(project, missing), /新建数据源/)
  assert.throws(() => planBay(emptyProject(), input), /数据源/)
})

test('even a collision on the second point blocks the same source but permits a different source', () => {
  const { project } = stationExample()
  project.sources.push(gateway)
  project.points = project.points.filter(p => p.key !== 'qf111.closed')
  const input = { ...suggestBay(project, 'feeder'), prefix: 'qf111' }
  assert.throws(() => planBay(project, input), /字段路径.*qf111\.current/)
  const plan = planBay(project, { ...input, sourceId: gateway.id })
  assert.ok(plan.points.every(p => p.sourceId === gateway.id))
  assertProject(withBay(project, plan))
})

test('the point limit admits one last tie but rejects a two-point feeder without partial writes', () => {
  const { project } = stationExample()
  project.points = Array.from({ length: 19999 }, (_, i) => ({
    ...project.points[0], id: 'pt-' + i, key: 'meters.' + i
  }))
  const tie = planBay(project, suggestBay(project, 'tie'))
  assertProject(withBay(project, tie))
  assert.throws(() => planBay(project, suggestBay(project, 'feeder')), /测点.*20000/)
  assert.equal(project.points.length, 19999)
})
