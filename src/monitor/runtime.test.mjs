import path from 'node:path'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server, MonitorRuntime, createPoint, emptyProject
before(async () => {
  server = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }
  })
  ;({ createPoint, emptyProject } = await server.ssrLoadModule('/src/monitor/model.ts'))
  ;({ MonitorRuntime } = await server.ssrLoadModule('/src/monitor/runtime.ts'))
})
after(() => server.close())

const epoch = 1797400000000

function setup(kind = 'sim', { url = kind === 'http' ? 'https://example.test/data' : 'wss://example.test/ws', sources, points, frame } = {}) {
  let time = epoch, nextId = 0
  const timers = new Map()
  const sockets = [], requests = []
  const project = emptyProject()
  if (sources) project.sources = sources
  const source = { id: kind, name: kind, kind, url, intervalMs: 500, staleMs: 2000 }
  if (kind !== 'sim') project.sources.push(source)
  project.points = points ?? [
    createPoint('bay', kind, { id: 'amps', key: 'bay.amps', high: 60, low: 40 }),
    createPoint('bay', kind, { id: 'closed', key: 'bay.closed', type: 'boolean' }),
    createPoint('bay', kind, { id: 'label', key: 'bay.label', type: 'string' })
  ]
  const runtime = new MonitorRuntime(project, {
    frame,
    now: () => time,
    setTimeout(fn, ms) {
      timers.set(++nextId, { fn, at: time + ms })
      return nextId
    },
    clearTimeout: id => timers.delete(id),
    fetch: (url, options) => new Promise(resolve => requests.push({ url, options, resolve })),
    socket(url) {
      const ws = { url, close() { ws.closed = true }, push(bay) { ws.onmessage({ data: JSON.stringify({ bay }) }) } }
      sockets.push(ws)
      return ws
    }
  })
  function advance(ms) {
    const end = time + ms
    while (timers.size) {
      const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (timer.at > end) break
      timers.delete(id)
      time = Math.max(timer.at, time)
      timer.fn()
    }
    time = end
  }
  // Simulate a blocked event loop that delivers a new message before an overdue timer.
  const stall = ms => { time += ms }
  return { runtime, snapshot: runtime.getSnapshot, project, advance, stall, timers, requests, sockets }
}

test('start samples locally once per tick, snapshots are stable and stop resets the session', () => {
  const { runtime, snapshot, project, timers, advance } = setup()
  const original = JSON.stringify(project)
  const { subscribe } = runtime
  let calls = 0
  const unsubscribe = subscribe(() => calls++)
  runtime.start()
  runtime.start()
  const initial = snapshot()
  assert.equal(initial, snapshot())
  assert.deepEqual(initial.samples.amps, { value: 50, quality: 'good', ts: epoch })
  assert.equal(initial.samples.closed.value, true)
  advance(5000)
  assert.equal(snapshot().samples.amps.value, 60)
  assert.equal(snapshot().alarms.length, 0)
  assert.equal(initial.history.amps.length, 1)
  assert.equal(calls, 6)
  unsubscribe()
  advance(5000)
  assert.equal(snapshot().samples.closed.value, false)
  assert.equal(calls, 6)
  runtime.override('amps', 99)
  runtime.stop()
  runtime.stop()
  assert.equal(timers.size, 0)
  runtime.start()
  assert.equal(snapshot().samples.amps.value, 50)
  assert.equal(snapshot().history.amps.length, 1)
  assert.deepEqual(snapshot().alarms, [])
  assert.equal(JSON.stringify(project), original)
  runtime.stop()
})

function severalSources() {
  const sources = [500, 750, 500, 500].map((intervalMs, i) => ({
    ...emptyProject().sources[0], id: 'local' + i, intervalMs
  }))
  const points = sources.slice(0, 3).map(({ id }, i) =>
    createPoint('bay', id, { id: 'p' + i, key: 'bay.p' + i, high: 49 }))
  return setup('ws', { sources, points })
}

test('simulators publish all due sources at once, keep their own periods and never start a gateway', () => {
  const { runtime, advance, snapshot, timers, sockets } = severalSources()
  const batches = []
  runtime.subscribe(() => batches.push(snapshot()))
  runtime.start()
  const initial = snapshot()
  assert.equal(batches.length, 1)
  assert.equal(initial.alarms.length, 3)
  assert.equal(initial.sources.local3.state, 'online')
  assert.equal(initial.sources.ws.state, 'idle')
  assert.equal(timers.size, 1)
  advance(1500)
  const stamps = snap => Object.values(snap.samples).map(s => s.ts - epoch)
  assert.deepEqual(batches.map(stamps), [
    [0, 0, 0], [500, 0, 500], [500, 750, 500], [1000, 750, 1000], [1500, 1500, 1500]
  ])
  assert.equal(snapshot().sources.local3.lastAt, epoch)
  assert.deepEqual(Object.values(initial.history).map(rows => rows.length), [1, 1, 1])
  assert.deepEqual(Object.values(snapshot().history).map(rows => rows.length), [4, 3, 4])
  assert.equal(sockets.length, 0)
  runtime.stop()
  assert.equal(timers.size, 0)
})

test('a late simulator tick samples once, preserves phase and keeps manual readings local', () => {
  const { runtime, snapshot, timers, stall, advance } = severalSources()
  runtime.start()
  advance(100)
  runtime.override('p0', 17)
  assert.equal(snapshot().samples.p0.value, 17)
  assert.equal(snapshot().sources.local2.lastAt, epoch)
  assert.equal(snapshot().history.p1.length, 1)
  const manual = snapshot()
  stall(1650)
  advance(0)
  const missed = snapshot()
  assert.deepEqual(Object.values(missed.history).map(rows => rows.length), [3, 2, 2])
  assert.ok(Object.values(missed.samples).every(s => s.ts === epoch + 1750))
  assert.equal(missed.samples.p0.value, 17)
  assert.equal(missed.history.p0.at(-1).manual, true)
  assert.equal(missed.samples.p1.value, 50 + 10 * Math.sin(1750 / 20000 * 2 * Math.PI))
  advance(250)
  assert.equal(snapshot().samples.p2.ts, epoch + 2000)
  assert.equal(snapshot().samples.p1.ts, epoch + 1750)
  runtime.clearOverride('p0')
  assert.equal(snapshot().samples.p0.value, snapshot().samples.p2.value)
  assert.equal(manual.history.p0.length, 2)
  assert.equal(manual.samples.p1.ts, epoch)
  advance(250)
  assert.equal(snapshot().samples.p1.ts, epoch + 2250)
  runtime.stop()
  runtime.start()
  assert.equal(snapshot().history.p2.length, 1)
  assert.equal(snapshot().samples.p2.value, 50)
  runtime.stop()
  assert.equal(timers.size, 0)
})

test('empty local sources and a synchronous stop do not leave simulation callbacks behind', () => {
  const { runtime, timers, snapshot } = setup('sim', { points: [] })
  runtime.start()
  assert.equal(snapshot().sources.sim.state, 'online')
  assert.equal(timers.size, 0)
  runtime.stop()
  const session = severalSources()
  session.runtime.subscribe(() => session.runtime.stop())
  session.runtime.start()
  assert.equal(session.timers.size, 0)
  assert.equal(session.snapshot().sources.local1.state, 'idle')
})

test('overrides keep a single active alarm through acknowledgement and recover on clear', () => {
  const { runtime, snapshot, advance } = setup()
  runtime.start()
  runtime.override('amps', 39)
  const before = snapshot()
  assert.equal(before.alarms[0].kind, 'low')
  runtime.acknowledge(before.alarms[0].id)
  advance(1000)
  assert.equal(snapshot().samples.amps.value, 39)
  assert.equal(snapshot().alarms.length, 1)
  assert.equal(before.alarms[0].acknowledged, false)
  assert.equal(snapshot().alarms[0].acknowledged, true)
  runtime.override('amps', 40)
  assert.equal(snapshot().alarms[0].clearedAt, epoch + 1000)
  for (const quality of ['bad', 'stale', 'offline']) {
    runtime.override('amps', 75, quality)
    assert.equal(snapshot().samples.amps.value, null)
    assert.equal(snapshot().overrides.amps.value, null)
    assert.equal(snapshot().alarms[0].kind, quality)
  }
  runtime.clearOverride('amps')
  assert.equal(snapshot().overrides.amps, undefined)
  assert.equal(snapshot().samples.amps.quality, 'good')
  assert.ok(snapshot().alarms.every(a => a.clearedAt))
  runtime.override('closed', false)
  assert.equal(snapshot().samples.closed.value, false)
  runtime.stop()
})

test('history and alarm retention are bounded even as alarm kinds change', () => {
  const { runtime, snapshot } = setup()
  runtime.start()
  runtime.override('closed', null, 'offline')
  const ongoing = snapshot().alarms[0].id
  for (let i = 0; i < 500; i++) runtime.override('amps', i % 2 ? 100 : 0)
  assert.equal(snapshot().history.amps.length, 120)
  assert.equal(snapshot().history.amps.at(-1).value, 100)
  assert.equal(snapshot().alarms.filter(a => a.clearedAt !== undefined).length, 200)
  assert.equal(snapshot().alarms[0].kind, 'high')
  assert.ok(snapshot().alarms.some(alarm => alarm.id === ongoing))
  assert.equal(new Set(snapshot().alarms.map(a => a.id)).size, 202)
  runtime.stop()
})

test('external sources stay idle until explicit connection and reject unsafe URLs', () => {
  for (const [kind, url] of [
    ['http', 'file:///tmp/test'], ['http', 'https://u:p@example.test'],
    ['ws', 'https://example.test'], ['ws', 'wss://u@example.test']
  ]) {
    const { runtime, snapshot, requests, sockets, advance } = setup(kind, { url })
    runtime.start()
    advance(10000)
    assert.equal(snapshot().sources[kind].state, 'idle')
    assert.deepEqual(snapshot().alarms, [])
    runtime.connect(kind)
    assert.equal(snapshot().sources[kind].state, 'error')
    assert.equal(requests.length + sockets.length, 0)
    runtime.disconnect(kind)
    assert.equal(snapshot().sources[kind].state, 'idle')
    runtime.stop()
  }
})

test('an expiry timer delayed by a busy tab records the deadline even when no packet arrives', async () => {
  const { runtime, snapshot, send, advance, stall } = onePoint('ws')
  await send(78)
  stall(5000)
  advance(0)
  assert.equal(snapshot().alarms[0].kind, 'stale')
  assert.equal(snapshot().alarms[0].at, epoch + 2000)
  assert.equal(snapshot().alarms[1].clearedAt, epoch + 2000)
  assert.equal(snapshot().history.amps.length, 2)
  await send(72)
  assert.equal(snapshot().alarms[1].clearedAt, epoch + 5000)
  assert.equal(snapshot().history.amps.length, 3)
  runtime.stop()
})

test('WebSocket decodes scalars and samples, rejects invalid data and ignores older readings', () => {
  const { runtime, snapshot, sockets, advance } = setup('ws')
  runtime.start()
  runtime.override('amps', 42)
  assert.deepEqual(snapshot().overrides, {})
  assert.equal(sockets.length, 0)
  runtime.connect('ws')
  runtime.connect('ws')
  assert.equal(sockets.length, 1)
  const [ws] = sockets
  ws.onopen()
  ws.push({ amps: { value: 0, ts: epoch - 100, quality: 'good' }, closed: false, label: '' })
  assert.deepEqual(snapshot().samples.amps, { value: 0, ts: epoch - 100, quality: 'good' })
  assert.equal(snapshot().samples.closed.value, false)
  assert.equal(snapshot().samples.label.value, '')
  advance(500)
  ws.push({ amps: { value: 90, ts: epoch - 200 }, closed: 'false' })
  assert.equal(snapshot().history.amps.length, 1)
  assert.equal(snapshot().samples.closed.value, false)
  advance(1400)
  assert.deepEqual(snapshot().samples.amps, { value: null, quality: 'stale', ts: epoch - 100 })
  assert.equal(snapshot().samples.closed.quality, 'good')
  advance(600)
  assert.equal(snapshot().sources.ws.state, 'stale')
  ws.push({ amps: { value: 88, quality: 'bad' }, closed: 'no', label: 'ok' })
  assert.equal(snapshot().samples.amps.value, null)
  assert.equal(snapshot().samples.closed.quality, 'bad')
  assert.equal(snapshot().sources.ws.state, 'online')
  ws.onmessage({ data: '{' })
  assert.equal(snapshot().sources.ws.state, 'error')
  assert.equal(snapshot().samples.label.value, null)
  ws.push({ amps: '42', closed: 1 })
  assert.equal(snapshot().samples.amps.value, 42)
  assert.equal(snapshot().samples.closed.value, true)
  runtime.stop()
})

test('missing and forbidden paths cannot keep an authorized source fresh', () => {
  const { runtime, project, snapshot, sockets, advance } = setup('ws')
  project.points[0].key = 'bay.__proto__.amps'
  project.points[1].key = 'bay.constructor.closed'
  project.points[2].key = 'bay.toString'
  runtime.start()
  runtime.connect('ws')
  sockets[0].onopen()
  sockets[0].onmessage({ data: '{"bay":{"__proto__":{"amps":12},"constructor":{"closed":true}}}' })
  assert.ok(Object.values(snapshot().history).every(history => !history.length))
  advance(2000)
  assert.equal(snapshot().sources.ws.state, 'stale')
  assert.ok(Object.values(snapshot().samples).every(s => s.quality === 'stale' && s.value === null))
  runtime.stop()
})

test('socket retries back off, drop late events and stop after disconnect or teardown', () => {
  const { runtime, snapshot, sockets, advance, timers } = setup('ws')
  runtime.start()
  runtime.connect('ws')
  sockets[0].push({ amps: 48 })
  const late = sockets[0].onmessage
  sockets[0].onclose()
  assert.equal(snapshot().samples.amps.quality, 'offline')
  advance(1000)
  sockets[1].onerror()
  advance(1999)
  assert.equal(sockets.length, 2)
  advance(1)
  sockets[2].push({ amps: 54 })
  late({ data: '{"bay":{"amps":90}}' })
  assert.equal(snapshot().samples.amps.value, 54)
  const afterDisconnect = sockets[2].onmessage
  runtime.disconnect('ws')
  assert.equal(sockets[2].closed, true)
  afterDisconnect({ data: '{"bay":{"amps":55}}' })
  assert.equal(snapshot().samples.amps.value, null)
  assert.equal(snapshot().sources.ws.state, 'idle')
  advance(10000)
  assert.equal(sockets.length, 3)
  runtime.connect('ws')
  sockets[3].onclose()
  runtime.stop()
  assert.equal(timers.size, 0)
})

test('HTTP is read-only, serial, times out and discards aborted responses', async () => {
  const { runtime, snapshot, requests, timers, advance } = setup('http')
  runtime.start()
  assert.equal(requests.length, 0)
  runtime.connect('http')
  const { options } = requests[0]
  assert.equal(options.method, 'GET')
  assert.equal(options.credentials, 'omit')
  assert.equal(options.redirect, 'error')
  advance(1500)
  assert.equal(requests.length, 1)
  advance(500)
  assert.equal(options.signal.aborted, true)
  assert.equal(snapshot().sources.http.state, 'error')
  advance(500)
  requests[1].resolve(Response.json({ bay: { amps: 51, closed: false } }))
  await setImmediate()
  requests[0].resolve(Response.json({ bay: { amps: 99 } }))
  await setImmediate()
  assert.equal(snapshot().samples.amps.value, 51)
  assert.equal(snapshot().samples.closed.value, false)
  advance(500)
  runtime.disconnect('http')
  assert.equal(requests[2].options.signal.aborted, true)
  runtime.connect('http')
  requests[2].resolve(Response.json({ bay: { amps: 75 } }))
  await setImmediate()
  assert.equal(snapshot().samples.amps.value, null)
  runtime.stop()
  assert.equal(requests[3].options.signal.aborted, true)
  assert.equal(timers.size, 0)
})

test('HTTP limits response bytes without trusting content-length and resumes on the next poll', async () => {
  const { runtime, snapshot, requests, advance } = setup('http')
  runtime.start()
  runtime.connect('http')
  requests[0].resolve(Response.json({ bay: { label: 'a'.repeat(1024 * 1024) } }))
  await setImmediate()
  assert.equal(snapshot().sources.http.state, 'error')
  assert.equal(snapshot().samples.label.quality, 'bad')
  assert.equal(snapshot().samples.label.value, null)
  advance(500)
  requests[1].resolve(Response.json({ bay: { label: 'ok' } }))
  await setImmediate()
  assert.equal(snapshot().samples.label.value, 'ok')
  runtime.stop()
})

test('a subscriber stopping preview during connect prevents the request', () => {
  const { runtime, snapshot, requests, timers } = setup('http')
  runtime.start()
  runtime.subscribe(() => {
    if (snapshot().sources.http.state === 'connecting') runtime.stop()
  })
  runtime.connect('http')
  assert.equal(requests.length, 0)
  assert.equal(timers.size, 0)
})

test('1000 simultaneous alarms stay visible and acknowledged, only recoveries are capped', () => {
  const points = Array.from({ length: 1000 }, (_, i) => createPoint('bay', 'ws', { id: 'p' + i, key: 'bay.p' + i, high: 60 }))
  const { runtime, snapshot, sockets, advance } = setup('ws', { points })
  runtime.start()
  runtime.connect('ws')
  const [ws] = sockets
  ws.onopen()
  const push = value => ws.push(Object.fromEntries(points.map(p => [p.id, value])))
  push(70)
  assert.equal(snapshot().alarms.length, 1000)
  const active = snapshot().alarms.find(a => a.pointId === 'p0')
  runtime.acknowledge(active.id)
  const confirmed = snapshot().alarms
  advance(1000)
  push(72)
  assert.equal(snapshot().alarms, confirmed)
  assert.equal(confirmed.find(a => a.id === active.id).acknowledged, true)
  push(50)
  assert.equal(snapshot().alarms.length, 200)
  assert.ok(snapshot().alarms.every(a => a.clearedAt === epoch + 1000))
  push(70)
  assert.equal(snapshot().alarms.length, 1200)
  assert.ok(snapshot().alarms.every(a => a.id !== active.id || a.clearedAt !== undefined))
  assert.ok(confirmed.every(a => a.clearedAt === undefined))
  runtime.stop()
})

test('open and reconnect wait for a new reading, old packets cannot restore online state', () => {
  const { runtime, snapshot, sockets, advance } = setup('ws')
  runtime.start()
  runtime.connect('ws')
  const [ws] = sockets
  ws.onopen()
  ws.push({})
  assert.equal(snapshot().sources.ws.state, 'connecting')
  ws.push({ amps: { ts: epoch, value: 50 } })
  const live = snapshot()
  assert.equal(live.sources.ws.state, 'online')
  ws.push({ amps: { ts: epoch, value: 90 } })
  ws.push({ amps: { ts: epoch - 1, value: 90 } })
  assert.equal(snapshot(), live)
  ws.onclose()
  advance(1000)
  const retry = sockets[1]
  retry.onopen()
  retry.push({ amps: { ts: epoch, value: 42 } })
  assert.equal(snapshot().sources.ws.state, 'connecting')
  assert.equal(snapshot().samples.amps.quality, 'offline')
  advance(1100)
  assert.equal(snapshot().sources.ws.state, 'connecting')
  retry.push({ amps: 55 })
  assert.equal(snapshot().sources.ws.state, 'online')
  runtime.disconnect('ws')
  advance(3000)
  runtime.connect('ws')
  sockets[2].onopen()
  assert.equal(snapshot().sources.ws.state, 'connecting')
  assert.equal(snapshot().samples.amps.quality, 'offline')
  assert.ok(snapshot().alarms.every(a => a.clearedAt !== undefined || a.stoppedAt !== undefined))
  assert.equal(snapshot().alarms.filter(a => a.stoppedAt !== undefined).length, 2)
  advance(2000)
  assert.equal(snapshot().sources.ws.state, 'stale')
  runtime.stop()
})

test('malformed timestamps cannot move the last accepted measurement forward', () => {
  const { runtime, snapshot, sockets } = setup('ws')
  runtime.start()
  runtime.connect('ws')
  const [ws] = sockets
  ws.onopen()
  ws.push({ amps: { value: 51, ts: epoch - 500 } })
  ws.push({ amps: { value: 75, ts: epoch + 1 } })
  assert.equal(snapshot().samples.amps.quality, 'bad')
  assert.equal(snapshot().sources.ws.lastAt, epoch - 500)
  ws.push({ amps: { value: 52, ts: epoch - 400 } })
  assert.equal(snapshot().samples.amps.value, 52)
  assert.equal(snapshot().sources.ws.lastAt, epoch - 400)
  runtime.stop()
})

test('invalid frames do not masquerade as new data or reset retry backoff', () => {
  const { runtime, snapshot, sockets, advance } = setup('ws')
  runtime.start()
  runtime.connect('ws')
  sockets[0].onclose()
  advance(1000)
  const ws = sockets[1]
  ws.onopen()
  for (const data of ['[]', '{', new Uint8Array([0])]) {
    ws.onmessage({ data })
    assert.equal(snapshot().sources.ws.state, 'error')
    assert.equal(snapshot().samples.amps.quality, 'bad')
  }
  ws.push({})
  assert.notEqual(snapshot().sources.ws.state, 'online')
  ws.onclose()
  advance(1999)
  assert.equal(sockets.length, 2)
  advance(1)
  assert.equal(sockets.length, 3)
  runtime.stop()
})

test('identical transport errors cannot flood history or subscriber updates', () => {
  const { runtime, snapshot, sockets } = setup('ws')
  runtime.start()
  runtime.connect('ws')
  const [ws] = sockets
  ws.onopen()
  ws.push({ amps: 51 })
  ws.onmessage({ data: '{' })
  const failed = snapshot()
  assert.equal(failed.history.amps.length, 2)
  for (let i = 0; i < 100; i++) ws.onmessage({ data: '{' })
  assert.equal(snapshot().history.amps.length, 2)
  assert.equal(snapshot(), failed)
  ws.push({ amps: 52 })
  assert.equal(snapshot().history.amps.length, 3)
  runtime.stop()
})

test('HTTP needs a matching fresh reading before going online, including after a failure', async () => {
  const { runtime, snapshot, requests, advance } = setup('http')
  runtime.start()
  runtime.connect('http')
  async function respond(data) {
    requests.at(-1).resolve(Response.json(data))
    await setImmediate()
    advance(500)
  }
  await respond({ unrelated: 5 })
  assert.equal(snapshot().sources.http.state, 'connecting')
  await respond({ bay: { amps: { ts: epoch, value: 52 } } })
  assert.equal(snapshot().sources.http.state, 'online')
  await respond([])
  assert.equal(snapshot().sources.http.state, 'error')
  await respond({ bay: { amps: { ts: epoch, value: 60 } } })
  assert.notEqual(snapshot().sources.http.state, 'online')
  assert.equal(snapshot().samples.amps.value, null)
  await respond({ bay: { amps: 53 } })
  assert.equal(snapshot().samples.amps.value, 53)
  assert.equal(snapshot().sources.http.state, 'online')
  runtime.stop()
})

test('a burst retains each sample and alarm transition but triggers one frame notification', () => {
  const frames = new Set()
  const frame = fn => { frames.add(fn); return () => frames.delete(fn) }
  const { runtime, snapshot, sockets } = setup('ws', { frame })
  runtime.start()
  runtime.connect('ws')
  const [ws] = sockets
  ws.onopen()
  let notifications = 0
  runtime.subscribe(() => notifications++)
  for (let i = 0; i < 100; i++) ws.push({ amps: i % 2 ? 50 : 70 })
  assert.equal(snapshot().history.amps.length, 100)
  assert.equal(snapshot().alarms.length, 50)
  assert.equal(frames.size, 1)
  for (const fn of frames) fn()
  frames.clear()
  assert.equal(notifications, 1)
  ws.push({ amps: { ts: epoch - 1, value: 70 } })
  assert.equal(frames.size, 0)
  ws.push({ amps: 55 })
  assert.equal(frames.size, 1)
  runtime.stop()
  assert.equal(frames.size, 0)
})

test('historical provenance and first acknowledgement stay attached after restoring automatic simulation', () => {
  const { runtime, snapshot, advance } = onePoint('sim')
  runtime.override('amps', 75)
  const alarm = snapshot().alarms[0]
  assert.equal(alarm.manual, true)
  assert.equal(snapshot().history.amps.at(-1).manual, true)
  advance(1000)
  runtime.acknowledge(alarm.id)
  const atAck = snapshot()
  assert.equal(alarm.acknowledgedAt, undefined)
  assert.equal(atAck.alarms[0].acknowledgedAt, epoch + 1000)
  advance(1000)
  runtime.clearOverride('amps')
  runtime.acknowledge(alarm.id)
  assert.equal(snapshot().alarms[0].acknowledgedAt, epoch + 1000)
  assert.equal(snapshot().alarms[0].clearedAt, epoch + 2000)
  assert.equal(snapshot().alarms[0].manual, true)
  assert.equal(snapshot().history.amps.at(-1).manual, undefined)
  assert.equal(atAck.alarms[0].clearedAt, undefined)
  assert.equal(atAck.history.amps.at(-1).manual, true)
  runtime.stop()
})

test('history distinguishes late acquisition, expiry and the original timestamp of the device', async () => {
  const { runtime, snapshot, send, advance } = onePoint('ws')
  await send({ value: 70, ts: epoch - 800 })
  const first = snapshot()
  assert.equal(first.history.amps[0].recordedAt, epoch)
  assert.equal(first.history.amps[0].ts, epoch - 800)
  assert.equal(first.alarms[0].manual, undefined)
  advance(1300)
  const gap = snapshot().history.amps[1]
  assert.equal(gap.recordedAt, epoch + 1200)
  assert.equal(gap.ts, epoch - 800)
  assert.equal(gap.quality, 'stale')
  assert.equal(first.history.amps.length, 1)
  runtime.stop()
})

function onePoint(kind) {
  const points = [createPoint('bay', kind, { id: 'amps', key: 'bay.amps', high: 60 })]
  const context = setup(kind, { points })
  const { runtime, requests, sockets } = context
  runtime.start()
  if (kind !== 'sim') runtime.connect(kind)
  if (kind === 'ws') sockets[0].onopen()
  const send = async value => {
    if (kind === 'ws') return sockets[0].push({ amps: value })
    requests.at(-1).resolve(Response.json({ bay: { amps: value } }))
    await setImmediate()
  }
  return { ...context, send }
}

for (const kind of ['http', 'ws']) {
  test(kind + ' malformed readings cannot manufacture recoveries or clear an acknowledged timeout', async () => {
    const { runtime, send, snapshot, advance } = onePoint(kind)
    await send({ value: 71, ts: epoch })
    for (let i = 0; i < 3; i++) {
      advance(500)
      await send(undefined)
    }
    advance(500)
    assert.equal(snapshot().samples.amps.quality, 'stale')
    runtime.acknowledge(snapshot().alarms[0].id)
    const stale = snapshot()
    for (const value of [{ value: 42, ts: epoch + 86400000 }, {}, [], { value: 42, ts: 'later' }]) {
      await send(value)
      assert.equal(snapshot(), stale)
      advance(500)
    }
    assert.equal(snapshot().alarms[0].acknowledged, true)
    await send({ value: 50, ts: epoch + 3900 })
    assert.equal(snapshot().samples.amps.value, 50)
    assert.equal(snapshot().alarms[0].clearedAt, epoch + 4000)
    assert.equal(snapshot().alarms.length, 2)
    runtime.stop()
  })

  test(kind + ' invalid envelopes never establish freshness or suppress a later genuine alarm', async () => {
    for (const value of [{}, [], { quality: 'bad' }, { value: {} }, { value: [] }]) {
      const { runtime, send, snapshot, advance } = onePoint(kind)
      await send(value)
      assert.equal(snapshot().sources[kind].state, 'connecting')
      assert.equal(snapshot().samples.amps.quality, 'bad')
      assert.equal(snapshot().samples.amps.ts, 0)
      assert.equal(snapshot().sources[kind].lastAt, undefined)
      advance(500)
      await send({ value: 50, ts: epoch + 100 })
      advance(500)
      await send(value)
      assert.equal(snapshot().sources[kind].lastAt, epoch + 100)
      assert.equal(snapshot().samples.amps.ts, epoch + 100)
      advance(500)
      await send({ value: 72, ts: epoch + 900 })
      assert.equal(snapshot().samples.amps.value, 72)
      assert.equal(snapshot().alarms[0].kind, 'high')
      advance(500)
      await send({ value: null, quality: 'bad', ts: epoch + 1900 })
      assert.equal(snapshot().samples.amps.quality, 'bad')
      assert.equal(snapshot().sources[kind].lastAt, epoch + 1900)
      runtime.stop()
    }
  })
}

test('a missing value at reconnect does not reset backoff or revive a source', () => {
  const { runtime, snapshot, advance, sockets } = onePoint('ws')
  sockets[0].onclose()
  advance(1000)
  sockets[1].onopen()
  sockets[1].push({ amps: {} })
  assert.equal(snapshot().sources.ws.state, 'connecting')
  sockets[1].onclose()
  advance(1999)
  assert.equal(sockets.length, 2)
  advance(1)
  assert.equal(sockets.length, 3)
  runtime.stop()
})

test('a delayed expiry callback cannot join two high alarms or draw through the gap', async () => {
  async function run(late) {
    const { runtime, send, snapshot, advance, stall } = onePoint('ws')
    await send(71)
    runtime.acknowledge(snapshot().alarms[0].id)
    const before = snapshot()
    if (late) stall(5000)
    else advance(5000)
    let calls = 0
    runtime.subscribe(() => calls++)
    await send(75)
    advance(0)
    assert.equal(calls, 1)
    const result = snapshot()
    assert.deepEqual(result.history.amps.map(s => s.quality), ['good', 'stale', 'good'])
    const [current, gap, first] = result.alarms
    assert.equal(current.kind, 'high')
    assert.equal(current.acknowledged, false)
    assert.equal(gap.kind, 'stale')
    assert.equal(gap.at, epoch + 2000)
    assert.equal(gap.clearedAt, epoch + 5000)
    assert.equal(first.clearedAt, epoch + 2000)
    assert.equal(first.acknowledged, true)
    assert.equal(before.history.amps.length, 1)
    assert.equal(before.alarms[0].clearedAt, undefined)
    runtime.stop()
    return result
  }
  assert.deepEqual(await run(true), await run(false))
})

test('a long run of missing values preserves the last good segment while live times and alarms keep changing', async () => {
  for (const kind of ['sim', 'ws']) {
    const { runtime, send, snapshot, advance } = onePoint(kind)
    if (kind === 'ws') await send(51)
    advance(1000)
    if (kind === 'ws') await send(52)
    const before = snapshot()
    if (kind === 'sim') runtime.override('amps', null, 'offline')
    for (let i = 0; i < 150; i++) {
      advance(1000)
      if (kind === 'ws') await send({ value: null, quality: 'bad' })
    }
    const during = snapshot()
    assert.equal(during.samples.amps.ts, epoch + 151000)
    assert.equal(during.alarms.length, 1)
    assert.equal(during.history.amps.length, 3)
    assert.deepEqual(during.history.amps.slice(0, 2), before.history.amps)
    if (kind === 'sim') runtime.clearOverride('amps')
    else await send(56)
    assert.equal(snapshot().history.amps.length, 4)
    assert.equal(snapshot().history.amps.at(-1).quality, 'good')
    assert.equal(during.history.amps.length, 3)
    assert.equal(snapshot().alarms[0].clearedAt, epoch + 151000)
    runtime.stop()
  }
})

for (const kind of ['http', 'ws']) {
  test(kind + ' an explicit disconnect ends monitoring without evidence that the limit has cleared', async () => {
    const { runtime, snapshot, send, advance, sockets, timers } = onePoint(kind)
    await send(72)
    const id = snapshot().alarms[0].id
    advance(10)
    runtime.acknowledge(id)
    const before = snapshot()
    advance(5)
    runtime.disconnect(kind)
    const stopped = snapshot()
    assert.equal(stopped.sources[kind].state, 'idle')
    assert.equal(stopped.samples.amps.quality, 'offline')
    assert.equal(stopped.samples.amps.value, null)
    assert.equal(stopped.alarms.length, 1)
    assert.deepEqual(stopped.alarms[0], { ...before.alarms[0], stoppedAt: epoch + 15 })
    assert.equal(stopped.alarms[0].acknowledgedAt, epoch + 10)
    assert.equal(stopped.alarms[0].clearedAt, undefined)
    assert.equal(before.alarms[0].stoppedAt, undefined)
    assert.equal(before.samples.amps.value, 72)
    runtime.disconnect(kind)
    assert.equal(snapshot(), stopped)
    advance(5000)
    assert.equal(timers.size, 0)
    runtime.connect(kind)
    if (kind === 'ws') sockets.at(-1).push({ amps: 73 })
    else await send(73)
    const [newAlarm, history] = snapshot().alarms
    assert.notEqual(newAlarm.id, id)
    assert.equal(newAlarm.acknowledged, false)
    assert.equal(newAlarm.kind, 'high')
    assert.deepEqual(history, stopped.alarms[0])
    advance(500)
    if (kind === 'ws') sockets.at(-1).push({ amps: 45 })
    else await send(45)
    assert.equal(snapshot().alarms.find(a => a.id === newAlarm.id).clearedAt, epoch + 5515)
    assert.equal(snapshot().alarms.find(a => a.id === id).clearedAt, undefined)
    runtime.stop()
    runtime.start()
    assert.deepEqual(snapshot().alarms, [])
    runtime.stop()
  })
}

test('manual stops are bounded separately from genuine recoveries and do not change another source', () => {
  const points = [
    createPoint('bay', 'sim', { id: 'local', key: 'bay.amps', high: 60 }),
    createPoint('bay', 'ws', { id: 'amps', key: 'bay.amps', high: 60 })
  ]
  const { runtime, snapshot, sockets, advance } = setup('ws', { points })
  runtime.start()
  runtime.override('local', 70)
  const local = snapshot().alarms.find(a => a.pointId === 'local')
  for (let i = 0; i < 202; i++) {
    runtime.connect('ws')
    const ws = sockets.at(-1)
    ws.push({ amps: 90 })
    advance(1)
    ws.push({ amps: 50 })
    advance(1)
    ws.push({ amps: 86 })
    runtime.disconnect('ws')
    advance(1)
  }
  const { alarms } = snapshot()
  const stopped = alarms.filter(a => a.stoppedAt !== undefined)
  assert.equal(stopped.length, 200)
  assert.equal(stopped[0].stoppedAt, epoch + 605)
  assert.equal(stopped.at(-1).stoppedAt, epoch + 8)
  assert.ok(stopped.every(a => a.clearedAt === undefined))
  assert.equal(alarms.filter(a => a.clearedAt !== undefined).length, 200)
  assert.equal(alarms.length, 401)
  assert.equal(alarms[0], local)
  runtime.acknowledge(stopped[0].id)
  assert.equal(snapshot().alarms, alarms)
  runtime.stop()
})

test('disconnecting a healthy source creates no incident, but a network outage still raises an alarm', async () => {
  const { runtime, snapshot, send, sockets } = onePoint('ws')
  await send(50)
  runtime.disconnect('ws')
  assert.deepEqual(snapshot().alarms, [])
  runtime.connect('ws')
  sockets.at(-1).onclose()
  const offline = snapshot().alarms[0]
  assert.equal(offline.kind, 'offline')
  assert.equal(offline.stoppedAt, undefined)
  runtime.disconnect('ws')
  assert.deepEqual(snapshot().alarms, [{ ...offline, stoppedAt: epoch }])
  runtime.stop()
})
