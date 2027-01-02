import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, before, after } from 'node:test'
import path from 'node:path'
import { createServer } from 'vite'

let vite, plant, load, MonitorRuntime
before(async () => {
  vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  load = name => vite.ssrLoadModule('/src/monitor/' + name + '.ts')
  ;({ MonitorRuntime } = await load('runtime'))
  plant = await load('chengjiang/plant')
})
after(() => vite?.close())

const near = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, a + ' != ' + b)

test('two independent incomers, two 3-winding banks, six bus sections and sixteen feeders balance at each tick', () => {
  const project = plant.chengjiangProject()
  assert.equal(project.entities.length, 29)
  assert.equal(project.points.length, 91)
  assert.equal(plant.feeders.length, 16)
  assert.equal(plant.modes.length, 7)
  for (const { id } of plant.modes)
    for (const ms of [0, 3000, 17000, 73000]) {
      const f = plant.frame(id, ms)
      assert.deepEqual(Object.keys(f).sort(), project.points.map(p => p.id).sort())
      for (const p of project.points) {
        const v = f[p.id]
        if (id === 'loss' && ['q322-power', 'q322-current'].includes(p.id)) assert.equal(v, null)
        else assert.equal(typeof v, p.type, p.id)
        if (typeof v === 'number') assert.ok(Number.isFinite(v))
      }
      near(f['station-power'], f['q101-power'] + f['q102-power'])
      near(f['station-power'], f['station-demand'] - f['station-generation'] + f['station-storage'])
      near(f['station-power'], f['t1-power'] + f['t2-power'])
      for (const bank of [1, 2]) {
        const t = 't' + bank
        near(f[t + '-power'], f[t + '-medium'] + f[t + '-low'])
        const side = bank === 1 ? 1 : -1
        near(f[t + '-power'] + side * f['q100-power'], f['q10' + bank + '-power'])
        if (id !== 'loss') {
          const total = level =>
            plant.feeders.filter(v => v.bank === bank && v.kv === level).reduce((sum, v) => sum + f[v.id + '-power'], 0)
          near(total(35), f[t + '-medium'])
          near(total(10) + side * f['q900-power'], f[t + '-low'])
        }
      }
    }
})

test('night peak, backfeed, transfer and trips have distinct switch states and limits', () => {
  const normal = plant.frame('split', 0)
  near(normal['station-power'], 28.9)
  assert.equal(normal['q100-closed'], false)
  assert.equal(normal['q900-closed'], false)
  for (const t of [0, 5000, 11000, 29000]) {
    const peak = plant.frame('peak', t)
    assert.ok(peak['t1-load'] > 90 && peak['t1-load'] < 100)
    assert.ok(peak['station-storage'] < 0)
    const pv = plant.frame('export', t)
    assert.ok(pv['station-power'] < 0 && pv['station-storage'] > 0)
    assert.ok(pv['q101-power'] < 0 && pv['q102-power'] < 0)
  }
  const high = plant.frame('incoming', 0)
  assert.equal(high['q101-closed'], false)
  assert.equal(high['q101-power'], 0)
  assert.equal(high['q100-closed'], true)
  near(high['q100-power'], -normal['t1-power'])
  const low = plant.frame('coupler', 0)
  assert.equal(low['t1-lv'], false)
  assert.equal(low['t1-low'], 0)
  assert.equal(low['q900-closed'], true)
  near(low['q900-power'], -normal['t1-low'])
  const trip = plant.frame('trip', 0)
  assert.equal(trip['q913-closed'], false)
  assert.equal(trip['q913-power'], 0)
  assert.equal(trip['q913-current'], 0)
  assert.equal(trip['q913-trip'], 1)
  near(trip['station-power'], normal['station-power'] - normal['q913-power'])
})

test('only a matching local point list can opt into the example, never a converted gateway', () => {
  const config = plant.chengjiangProject()
  assert.equal(plant.isChengjiang({ ...config, name: '自定义场站' }), true)
  for (const change of [
    p => (p.sources[0].kind = 'ws'),
    p => p.points.pop(),
    p => (p.points[2].type = 'string'),
    p => (p.points.find(point => point.id === 't1-load').high = 110),
    p => (p.entities.find(entity => entity.id === 'q913').code = 'QF614'),
    p => (p.points[1].simulation.value = 0.001),
    p => (p.points[2].key = 'other.path')
  ]) {
    const p = structuredClone(config)
    change(p)
    assert.equal(plant.isChengjiang(p), false)
  }
})

test('a manual feeder setpoint waits for a closed breaker and the protection contact drives its caption', () => {
  const runtime = new MonitorRuntime(plant.chengjiangProject(), { now: () => 1000 }, plant.sampler('split'))
  runtime.start()
  try {
    const snap = runtime.getSnapshot
    const read = id => snap().samples[id].value
    runtime.override('q911-power', 8.2)
    runtime.override('q911-closed', false)
    near(read('q911-power'), 0)
    near(read('q911-current'), 0)
    near(read('station-power'), 23.7)
    near(snap().overrides['q911-power'].value, 8.2)
    runtime.override('q911-closed', true)
    near(read('q911-power'), 8.2)
    near(read('station-power'), 31.9)
    runtime.override('q911-power', null, 'offline')
    assert.equal(snap().samples['q911-power'].quality, 'offline')
    near(read('station-power'), 28.9)
    runtime.override('q913-trip', 1)
    assert.equal(read('q913-relay'), '保护动作')
    runtime.setSimulation(plant.sampler('trip'))
    runtime.override('q913-trip', 0)
    assert.equal(read('q913-relay'), '保护正常')
    runtime.override('t1-oil', 92)
    assert.equal(read('t1-oil'), 92)
    runtime.setSimulation(plant.sampler('loss'), true)
    runtime.override('q322-power', -5)
    assert.equal(read('q322-power'), -5)
    assert.equal(snap().samples['q322-current'].quality, 'offline')
    near(read('station-power'), 27.9)
  } finally {
    runtime.stop()
  }
})

test('scenario changes are atomic samples, retain incident history and isolate manual values from the design', () => {
  const project = plant.chengjiangProject()
  const original = structuredClone(project)
  const runtime = new MonitorRuntime(project, { now: () => 1000 }, plant.sampler('split'))
  runtime.start()
  try {
    const snap = runtime.getSnapshot
    const active = () => snap().alarms.filter(item => item.clearedAt == null)
    const read = id => snap().samples[id].value
    assert.equal(active().length, 0)
    const initial = read('station-power')
    const frames = []
    runtime.subscribe(() => frames.push(snap()))
    runtime.setSimulation(plant.sampler('incoming'))
    assert.equal(frames.length, 1)
    assert.equal(read('q101-power'), 0)
    near(read('q102-power'), initial)
    assert.equal(Object.keys(snap().overrides).length, 0)
    runtime.setSimulation(plant.sampler('peak'))
    assert.deepEqual(
      active().map(a => a.pointId),
      ['t1-load']
    )
    runtime.acknowledge(active()[0].id)
    runtime.setSimulation(plant.sampler('loss'))
    assert.ok(snap().alarms.some(a => a.clearedAt && a.acknowledged && a.pointId === 't1-load'))
    assert.deepEqual(
      active()
        .map(a => a.pointId)
        .sort(),
      ['q322-current', 'q322-power']
    )
    assert.equal(snap().samples['q322-power'].quality, 'offline')
    runtime.setSimulation(plant.sampler('trip'))
    assert.deepEqual(
      active().map(a => a.pointId),
      ['q913-trip']
    )
    runtime.setSimulation(plant.sampler('split'))
    assert.equal(active().length, 0)
    assert.equal(snap().history['q322-power'].filter(s => s.quality !== 'good').length, 1)
    assert.equal(snap().history['station-power'].length, 6)
    runtime.override('q911-closed', false)
    assert.equal(read('q911-power'), 0)
    near(read('station-power'), initial - 5.2)
    runtime.clearOverride('q911-closed')
    runtime.override('q911-power', 8.2)
    near(read('station-power'), initial + 3)
    runtime.setSimulation(plant.sampler('export'))
    assert.equal(read('q911-power'), 8.2)
    runtime.setSimulation(plant.sampler('split'), true)
    near(read('station-power'), initial)
    assert.deepEqual(project, original)
  } finally {
    runtime.stop()
  }
})

test('fully editable v2 design uses every point and lands each wire precisely on a real equipment port or bus tap', async () => {
  const { chengjiangStation } = await load('chengjiang/drawing')
  const { normalizeDocument } = await load('document')
  const { inspectDrawing } = await load('inspection')
  const design = normalizeDocument(chengjiangStation())
  const { project, children } = design
  const checked = inspectDrawing(design)
  assert.deepEqual(checked.findings, [])
  assert.equal(checked.used, project.points.length)
  assert.ok(children.length >= 240)
  assert.equal(children.filter(n => n.userData.role === 'busbar').length, 6)
  assert.equal(children.filter(n => n.userData.widget === 'breaker').length, 24)
  assert.equal(children.filter(n => n.userData.widget === 'tie').length, 2)
  const nodes = new Map(children.map(n => [n.uuid, n]))
  const linked = new Set()
  for (const line of children.filter(n => n.userData.role === 'wire')) {
    for (const side of ['start', 'end']) {
      const pin = line.userData.connections[side]
      const target = nodes.get(pin.targetId)
      const local = side === 'start' ? line.points[0] : line.points.at(-1)
      const port =
        target.tag === 'Img' ? target.userData.ellipseData[pin.portIndex] : { x: target.points[1][0] * pin.ratio, y: 0 }
      near(line.position[0] + local[0], target.position[0] + port.x)
      near(line.position[1] + local[1], target.position[1] + port.y)
      if (target.tag === 'Img') linked.add(pin.targetId + '-' + pin.portIndex)
    }
  }
  for (const node of children.filter(n => n.tag === 'Img')) {
    node.userData.ellipseData.forEach((_, i) => assert.ok(linked.has(node.uuid + '-' + i), node.name))
  }
  for (const t of ['t1', 't2']) assert.equal(nodes.get(t).userData.ellipseData.length, 3)
  assert.deepEqual(normalizeDocument(JSON.parse(JSON.stringify(design))), design)
})

test('the downloadable station and its point table reproduce the bundled project without remapping IDs', async () => {
  const { chengjiangStation } = await load('chengjiang/drawing')
  const { normalizeDocument } = await load('document')
  const { inspectDrawing } = await load('inspection')
  const { exportPointTable, planPointTable } = await load('pointTable')
  const file = suffix => readFileSync(new URL('../../examples/chengjiang-110kV.' + suffix, import.meta.url), 'utf8')
  const saved = normalizeDocument(JSON.parse(file('json')))
  const original = normalizeDocument(chengjiangStation())
  assert.deepEqual(saved.project, original.project)
  assert.equal(plant.isChengjiang(saved.project), true)
  const rules = drawing => Object.fromEntries(drawing.children.map(n => [n.uuid, n.userData?.bindings ?? []]))
  assert.deepEqual(rules(saved), rules(original))
  assert.deepEqual(inspectDrawing(saved).findings, [])
  const csv = file('csv')
  const lf = text => text.replaceAll('\r\n', '\n')
  assert.equal(lf(csv), lf(exportPointTable(saved.project)))
  const { added, updated, unchanged } = planPointTable(saved.project, csv)
  assert.deepEqual([added, updated, unchanged], [0, 0, 91])
})

test('custom profiles cannot supply samples to an external or mixed project', () => {
  const project = plant.chengjiangProject()
  project.sources.push({
    id: 'site',
    name: '站端',
    kind: 'ws',
    url: 'ws://127.0.0.1:1/no-request',
    intervalMs: 1000,
    staleMs: 5000
  })
  let connections = 0
  const injected = () => {
    throw new Error('must not run the lab with external sources')
  }
  const runtime = new MonitorRuntime(
    project,
    {
      socket: () => {
        connections++
      }
    },
    injected
  )
  runtime.start()
  try {
    runtime.setSimulation(injected)
    assert.equal(connections, 0)
    assert.equal(runtime.getSnapshot().sources.site.state, 'idle')
  } finally {
    runtime.stop()
  }
})
