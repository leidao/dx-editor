import path from 'node:path'
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const minimal = '设备编码,数据源名称,字段路径,测点名称,类型'
const header = '测点ID,' + minimal + ',单位,小数位,下限,上限,合位文字,分位文字,模拟模式,模拟值,模拟幅度,模拟周期秒'
const row = 'TR1,本地模拟,tr1.voltage,电压,number'

let server, createPoint, emptyProject, stationExample, assertBindings, exportPointTable, planPointTable
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true }
  })
  const load = name => server.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;[{ createPoint, emptyProject }, { stationExample }, { assertBindings }, { exportPointTable, planPointTable }] =
    await Promise.all(['model', 'example', 'validation', 'pointTable'].map(load))
})
after(() => server?.close())

function fixture() {
  const project = emptyProject()
  project.entities.push({ id: 'e1', code: 'TR1', name: '主变', kind: '主变', voltage: '', location: '' })
  return project
}

test('an empty project exports only the UTF-8 BOM and headers, and the minimal template uses model defaults', () => {
  const template = exportPointTable(emptyProject())
  assert.equal(template.trimEnd(), '\uFEFF' + header)
  assert.equal(planPointTable(emptyProject(), template).added, 0)
  const input = fixture()
  const result = planPointTable(input, minimal + '\r\n' + [
    row, ' tr1 ,本地模拟,tr1.closed,状态,boolean', 'TR1,本地模拟,tr1.mode,模式,string'
  ].join('\r\n'))
  assert.equal(input.points.length, 0)
  assert.equal(result.added, 3)
  assert.equal(new Set(result.project.points.map(p => p.id)).size, 3)
  for (const [index, point] of result.project.points.entries()) {
    const type = ['number', 'boolean', 'string'][index]
    assert.match(point.id, /^pt-/)
    assert.deepEqual(point, createPoint('e1', 'sim', { id: point.id, key: point.key, name: point.name, type }))
  }
})

test('all example points round-trip, updates keep IDs, order, bindings and omitted rows', () => {
  const { project, children } = stationExample()
  const original = structuredClone(project)
  const csv = exportPointTable(project)
  assert.deepEqual(planPointTable(project, csv), {
    project, added: 0, updated: 0, unchanged: project.points.length
  })
  const [columns, first, second] = csv.split('\r\n')
  const result = planPointTable(project, [columns, second, first.replace(project.points[0].name, '修改后')].join('\n'))
  const expected = structuredClone(project)
  expected.points[0].name = '修改后'
  assert.deepEqual(result, { project: expected, added: 0, updated: 1, unchanged: 1 })
  assert.deepEqual(project, original)
  assertBindings(children, result.project)
})

test('protects formula prefixes in text, including after whitespace, without losing quotes or empty strings', () => {
  const project = fixture()
  project.entities[0].code = '+TR1'
  project.sources[0].name = '@本地'
  project.points.push(createPoint('e1', 'sim', {
    id: '-pt', name: '  =中文,"电压"\r\n第二行  ', key: '=value', type: 'string',
    unit: '-单位', trueText: "'=字面量", falseText: '', low: -2, high: 0,
    simulation: { mode: 'constant', value: ' \t文本\n', amplitude: 0, periodSec: 1 }
  }), createPoint('e1', 'sim', {
    id: 'empty', name: ' 空字符串 ', key: 'empty', type: 'string',
    simulation: { mode: 'constant', value: '', amplitude: 0, periodSec: 1 }
  }))
  const csv = exportPointTable(project)
  for (const fragment of ["'-pt", "'+TR1", "'@本地", "'=value", "'  =中文,\"\"电压\"\"", "'-单位", "''=字面量", "' \t文本", ',-2,0,']) {
    assert.ok(csv.includes(fragment), fragment)
  }
  assert.deepEqual(planPointTable(project, csv), { project, added: 0, updated: 0, unchanged: 2 })
})

test('zero and false survive, empty numeric limits clear and omitted columns keep their values on update', () => {
  const project = fixture()
  const csv = [header, ',' + row + ',V,0,-1,0,,,ramp,0,0,1',
    ',TR1,本地模拟,tr1.closed,位置,boolean,,0,,,合,分,toggle,false,0,60'].join('\n')
  const added = planPointTable(project, csv).project
  const [number, status] = added.points
  assert.deepEqual(number.simulation, { mode: 'ramp', value: 0, amplitude: 0, periodSec: 1 })
  assert.deepEqual([number.precision, number.low, number.high, status.simulation.value], [0, -1, 0, false])
  const result = planPointTable(added, `上限,测点ID,${minimal}\n,${number.id},${row}\n,,TR1,本地模拟,a,状态,string`)
  const expected = structuredClone(number)
  delete expected.high
  assert.deepEqual(result.project.points[0], expected)
  assert.deepEqual([result.added, result.updated, result.unchanged], [1, 1, 0])
})

test('unknown or repeated IDs and duplicate final paths fail atomically, path swaps are allowed', () => {
  const project = fixture()
  project.points.push(createPoint('e1', 'sim', { id: 'p1', name: '电压', key: 'tr1.voltage' }),
    createPoint('e1', 'sim', { id: 'p2', name: '电流', key: 'tr1.current' }))
  const original = structuredClone(project)
  const csv = (...lines) => ['测点ID,' + minimal, ...lines].join('\n')
  const current = row.replace('voltage', 'current')
  assert.throws(() => planPointTable(project, csv('missing,' + row)), /第 2 行.*ID/)
  assert.throws(() => planPointTable(project, csv('p1,' + current, 'p1,' + row)), /第 3 行.*ID.*重复/)
  assert.throws(() => planPointTable(project, csv(',' + row)), /第 2 行.*重复/)
  assert.throws(() => planPointTable(project, csv('p1,' + current)), /第 2 行.*重复/)
  assert.throws(() => planPointTable(fixture(), csv(',' + row, ',' + row)), /第 3 行.*重复/)
  assert.equal(planPointTable(project, csv('p1,' + current, 'p2,' + row)).updated, 2)
  assert.deepEqual(project, original)
})

test('a type change resets omitted simulation settings, and distinct sources can share the same path', () => {
  const project = fixture()
  project.points.push(createPoint('e1', 'sim', { id: 'p1', name: '状态', key: 'tr1.voltage', type: 'boolean' }))
  project.sources.push({ ...project.sources[0], id: 's2', name: '备用' })
  const csv = ['测点ID,' + minimal, 'p1,' + row, ',' + row.replace('本地模拟', '备用')].join('\n')
  const { points } = planPointTable(project, csv).project
  assert.deepEqual(points[0].simulation, createPoint('e1', 'sim').simulation)
  assert.deepEqual(points.map(p => p.sourceId), ['sim', 's2'])
})

test('requires unambiguous references and never infers a missing device or source', () => {
  const project = fixture()
  const csv = minimal + '\n' + row
  assert.throws(() => planPointTable(project, csv.replace('TR1', 'TR2')), /第 2 行.*设备编码/)
  assert.throws(() => planPointTable(project, csv.replace('本地模拟', '外部')), /第 2 行.*数据源/)
  project.sources.push({ ...project.sources[0], id: 's2' })
  assert.throws(() => planPointTable(project, csv), /第 2 行.*数据源.*不唯一/)
  project.sources.pop()
  project.entities.push({ ...project.entities[0], code: ' tr1 ', id: 'e2' })
  assert.throws(() => planPointTable(project, csv), /第 2 行.*设备编码.*不唯一/)
})

test('rejects malformed headers, row widths, quoting and encoding with physical line numbers', () => {
  for (const columns of ['', minimal + ',类型', minimal + ',地址', minimal.replace(',类型', '')]) {
    assert.throws(() => planPointTable(fixture(), columns), /第 1 行.*表头/)
  }
  for (const line of [row + ',', 'TR1,本地模拟', row + '"', row.replace('电压', '"abc"x'),
    row.replace('电压', '"abc'), row.replace('电压', '\uFFFD'), row.replace('电压', 'a\0b')]) {
    const csv = minimal + '\r\n' + row.replace('voltage', 'ok').replace('电压', '"首行\r\n尾行"') + '\r\n' + line
    assert.throws(() => planPointTable(fixture(), csv), /第 4 行/)
  }
})

test('validates numbers, types, simulation and field paths before applying any row', () => {
  const project = fixture()
  const original = structuredClone(project)
  const valid = ',' + row + ',V,2,0,10,,,sine,50,10,20'
  for (const [from, to, reason] of [
    ['number', 'object', /类型/], ['voltage', '__proto__', /路径/], ['0,10', '10,10', /下限/],
    ['V,2', 'V,7', /小数位/], ['0,10', 'NaN,10', /下限/], ['50', '1e309', /模拟值/],
    ['50', '0xFF', /模拟值/], ['sine', 'toggle', /波形/], ['10,20', '10,0', /周期/],
    ['number', 'boolean', /模拟值/], ['电压', ' ', /名称/], ['sine', 'other', /模拟模式/]
  ]) {
    const csv = [header, valid.replace('voltage', 'ok'), valid.replace(from, to)].join('\n')
    assert.throws(() => planPointTable(project, csv), error => /第 3 行/.test(error.message) && reason.test(error.message))
  }
  assert.deepEqual(project, original)
})

test('enforces UTF-8 byte limit, 20,000 data rows and the merged project limit', () => {
  const project = fixture()
  const single = '\uFEFF' + minimal + '\n' + row
  const atLimit = single + ' '.repeat(4 * 1024 * 1024 - Buffer.byteLength(single))
  assert.equal(planPointTable(project, atLimit).added, 1)
  assert.throws(() => planPointTable(project, atLimit + '\n'), /第 1 行.*4 MB/)
  const csv = minimal + '\n' + Array.from({ length: 20000 }, (_, i) => row.replace('voltage', String(i))).join('\n')
  const full = planPointTable(project, csv + '\n')
  assert.equal(full.added, 20000)
  assert.throws(() => planPointTable(project, csv + '\n' + row), /第 20002 行.*20000/)
  assert.throws(() => planPointTable(full.project, minimal + '\n' + row), /第 2 行.*20000/)
})
