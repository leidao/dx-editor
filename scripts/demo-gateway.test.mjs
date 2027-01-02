import path from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import WebSocket from 'ws'
import { startDemoGateway } from './demo-gateway.mjs'

let vite, MonitorRuntime, stationExample
before(async () => {
  vite = await createServer({
    configFile: false, resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } }, logLevel: 'silent', appType: 'custom',
    server: { middlewareMode: true, hmr: false }
  })
  ;({ MonitorRuntime } = await vite.ssrLoadModule('/src/monitor/runtime.ts'))
  ;({ stationExample } = await vite.ssrLoadModule('/src/monitor/example.ts'))
})
after(() => vite.close())

for (const kind of ['http', 'ws']) {
  test(`explicit ${kind} connection supplies the entire station and recovers from faults`, { timeout: 15000 }, async t => {
    const start = Date.now()
    let time = start
    const now = () => time
    const gateway = await startDemoGateway({ port: 0, now })
    t.after(() => gateway.close())
    const { project } = stationExample()
    const [source] = project.sources
    const url = kind === 'http' ? gateway.httpUrl : gateway.wsUrl
    assert.equal(url, `${kind}://127.0.0.1:${gateway.port}/${kind === 'http' ? 'data' : 'stream'}`)
    Object.assign(source, { kind, url, intervalMs: 500 })
    let requests = 0, client
    const runtime = new MonitorRuntime(project, {
      now,
      fetch(...args) { requests++; return fetch(...args) },
      socket(url) { client = new WebSocket(url); return client }
    })
    t.after(() => runtime.stop())

    // Advance only the sample clock. Both transports and their timers are real.
    function frame(second) {
      time = start + second * 1000
      return new Promise((resolve, reject) => {
        const unsubscribe = runtime.subscribe(() => {
          const snapshot = runtime.getSnapshot()
          const status = snapshot.sources[source.id]
          if (status.state === 'error') reject(new Error(status.message))
          else if (snapshot.samples['qf111-current'].ts === time) resolve(snapshot)
          else return
          unsubscribe()
        })
      })
    }

    runtime.start()
    assert.equal(runtime.getSnapshot().sources[source.id].state, 'idle')
    assert.equal(requests, 0)
    assert.equal(client, undefined)
    const first = frame(0)
    runtime.connect(source.id)
    const initial = await first
    for (const point of project.points) {
      const sample = initial.samples[point.id]
      assert.equal(sample.quality, 'good', point.key)
      assert.equal(typeof sample.value, point.type, point.key)
    }
    assert.equal(initial.samples['qf100-closed'].value, false)
    assert.equal(initial.alarms.length, 0)
    for (const [second, pointId, alarm] of [
      [6, 'qf111-current', 'high'], [12, 'qf112-current', 'bad'], [18, 'qf121-current', 'offline']
    ]) {
      const snapshot = await frame(second)
      assert.equal(snapshot.sources[source.id].state, 'online')
      assert.deepEqual(snapshot.alarms.filter(a => !a.clearedAt).map(a => [a.pointId, a.kind]), [[pointId, alarm]])
      if (alarm !== 'high') assert.equal(snapshot.samples[pointId].value, null)
    }
    const recovered = await frame(24)
    assert.ok(recovered.alarms.every(a => a.clearedAt))
    assert.equal(recovered.samples['qf122-current'].value, 0)
    assert.equal(recovered.samples['qf122-closed'].value, false)
    const closed = client && once(client, 'close')
    runtime.disconnect(source.id)
    await closed
    const disconnected = runtime.getSnapshot()
    assert.equal(disconnected.sources[source.id].state, 'idle')
    assert.ok(Object.values(disconnected.samples).every(s => s.quality === 'offline'))
    runtime.stop()
    assert.deepEqual(runtime.getSnapshot().alarms, [])
  })
}

test('gateway accepts local origins only and rejects writes', { timeout: 5000 }, async t => {
  const gateway = await startDemoGateway({ port: 0 })
  t.after(() => gateway.close())
  assert.ok(gateway.port > 0)
  const { httpUrl, wsUrl } = gateway
  const origin = 'http://localhost:8004'
  const local = await fetch(httpUrl, { headers: { origin } })
  assert.equal(local.headers.get('access-control-allow-origin'), origin)
  assert.equal((await fetch(httpUrl, { method: 'POST' })).status, 405)
  const foreign = 'https://example.invalid'
  assert.equal((await fetch(httpUrl, { headers: { origin: foreign } })).status, 403)
  await assert.rejects(once(new WebSocket(wsUrl, { origin: foreign }), 'open'), /403/)
  const client = new WebSocket(wsUrl, { origin })
  await once(client, 'open')
  client.send('write')
  const [code] = await once(client, 'close')
  assert.equal(code, 1008)
})
