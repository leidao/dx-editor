import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, canvas, Creator, PreviewTargets, visibleBounds, station, createBinding, Presentation, applyFrame
before(async () => {
  globalThis.Image = class {}
  globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 12 }) }) }) }
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  canvas = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ Creator } = await vite.ssrLoadModule('/src/dxCanvas/utils/index.ts'))
  Creator.register(canvas.Group)
  ;({ createBinding } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ Presentation, applyFrame } = await vite.ssrLoadModule('/src/monitor/preview/presentation.ts'))
  station = (await vite.ssrLoadModule('/src/monitor/example.ts')).stationExample()
  ;({ PreviewTargets, visibleBounds } = await vite.ssrLoadModule('/src/monitor/preview/targets.ts'))
})
after(() => vite?.close())

function setup(children = station.children) {
  const root = new canvas.Group()
  root.add(...structuredClone(children).map(raw => Creator.get(raw.tag).one(raw)))
  return { root, targets: new PreviewTargets(root, { ...station, children }) }
}

function rect(uuid, userData = {}, position = [0, 0]) {
  return { tag: 'Rect', uuid, name: uuid, position, width: 30, height: 40, userData }
}

test('station current chooses the readout before its bar, switch status and device choose the breaker before wiring and arrows', () => {
  const { targets } = setup()
  const current = targets.resolve('qf111', 'qf111-current')
  assert.equal(current.status, 'ready')
  assert.deepEqual(current.nodes.map(n => n.uuid), ['label-qf111-current', 'bar-qf111'])
  assert.equal(current.fallback, false)
  assert.equal(targets.resolve('qf111', 'qf111-closed').nodes[0].userData.widget, 'breaker')
  assert.equal(targets.resolve('qf111').nodes[0].userData.widget, 'breaker')
  assert.equal(targets.resolve('qf100').nodes[0].userData.widget, 'tie')
  assert.equal(targets.resolve('qf111', 'no-direct-binding').fallback, true)
})

test('one figure can be found by every signal owner, with duplicates collapsed and host preserved on click', () => {
  const bindings = [
    createBinding('qf111-closed', 'color'), createBinding('tr1-voltage', 'value'),
    createBinding('tr1-voltage', 'blink'), createBinding('qf111-current', 'visible')
  ]
  const { targets, root } = setup([rect('screen', { entityId: 'tr2', bindings })])
  const node = root.children[0]
  for (const id of ['tr2', 'qf111', 'tr1']) assert.deepEqual(targets.resolve(id).nodes, [node])
  assert.deepEqual(targets.resolve('tr1', 'tr1-voltage').nodes, [node])
  const selected = targets.selection(node)
  assert.equal(selected.entityId, 'tr2')
  assert.equal(selected.pointId, 'tr1-voltage')
  assert.deepEqual(new Set(selected.relatedPoints), new Set(['qf111-closed', 'tr1-voltage', 'qf111-current']))
  assert.equal(selected.relatedPoints.length, 3)
  const unowned = setup([rect('screen', { bindings })])
  assert.equal(unowned.targets.selection(unowned.root.children[0]).entityId, 'tr1')
})

test('runtime visibility is checked on every request and a hidden point cannot lead to an unrelated decoration', () => {
  const { targets, root } = setup([
    rect('mark', { entityId: 'tr1' }, [50, 0]),
    { tag: 'Group', uuid: 'group', children: [rect('reading', { bindings: [createBinding('tr1-voltage', 'value')] })] }
  ])
  const group = root.getObjectById('group')
  assert.equal(targets.resolve('tr1', 'tr1-voltage').nodes[0].uuid, 'reading')
  group.visible = false
  assert.equal(targets.resolve('tr1', 'tr1-voltage').status, 'hidden')
  assert.equal(targets.resolve('tr1').nodes[0].uuid, 'mark')
  assert.equal(targets.hit(new canvas.Vector2(12, 12)), undefined)
  group.visible = true
  assert.equal(targets.hit(new canvas.Vector2(12, 12)).uuid, 'reading')
  assert.equal(targets.resolve('tr2').status, 'missing')
})

test('empty and all-hidden groups never supply invalid centers and group extent excludes hidden geometry', () => {
  const { targets, root } = setup([
    { tag: 'Group', uuid: 'empty', userData: { entityId: 'tr1' }, children: [] },
    { tag: 'Group', uuid: 'cabinet', userData: { entityId: 'tr2' }, children: [
      { ...rect('left'), visible: false }, { ...rect('right', {}, [1000, 200]), visible: false }
    ] }
  ])
  const group = root.getObjectById('cabinet')
  assert.equal(targets.resolve('tr1').status, 'empty')
  assert.equal(targets.resolve('tr2').status, 'hidden')
  assert.equal(visibleBounds(group), undefined)
  root.getObjectById('left').visible = true
  const bounds = visibleBounds(group)
  assert.equal(bounds.x, 15)
  assert.equal(bounds.y, 20)
  assert.equal(targets.resolve('tr2').nodes[0], group)
  root.getObjectById('left').bounds.min.x = NaN
  assert.equal(visibleBounds(group), undefined)
})

test('a locked group responds through its children, never through empty space, and the closest signal wins', () => {
  const { targets, root } = setup([{
    tag: 'Group', uuid: 'g', locked: true, userData: { entityId: 'tr1' },
    children: [{ ...rect('raw'), locked: true }, rect('direct', { entityId: 'tr2' }, [100, 0])]
  }])
  const group = root.children[0]
  assert.equal(targets.hit(new canvas.Vector2(2, 2)), group)
  assert.equal(targets.hit(new canvas.Vector2(60, 2)), undefined)
  assert.equal(targets.hit(new canvas.Vector2(110, 2)).uuid, 'direct')
  assert.equal(group.locked, true)
  assert.equal(group.children[0].locked, true)
})

const rotation = (reverse = false) => ({
  bindings: [createBinding('tr1-voltage', 'rotate', { when: 'positive', reverse })]
})

function running(children) {
  const design = JSON.stringify(children)
  const { root, targets } = setup(children)
  const points = new Map(station.project.points.map(point => [point.id, point]))
  const effects = Presentation.install(root, points)
  return { root, targets, effects, draw(seconds, value = 12, quality = 'good') {
    const samples = { 'tr1-voltage': { value, quality, ts: 10 } }
    for (const effect of effects) effect.update({ samples })
    applyFrame(effects, seconds)
    assert.equal(JSON.stringify(children), design)
  } }
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-7, actual + ' should be close to ' + expected)
}

test('a quarter turn updates both the hit surface and the location bounds, preserving a reflected rectangular scale', () => {
  const { draw, root, targets } = running([{
    ...rect('blade', rotation(), [100, 15]), width: 90, height: 20, scale: [-2, 0.5]
  }])
  const blade = root.children[0]
  const oldEnd = new canvas.Vector2(70, 20)
  const newEnd = new canvas.Vector2(10, 80)
  assert.equal(targets.hit(oldEnd), blade)
  draw(Math.PI / 4)
  assert.equal(targets.hit(newEnd), blade)
  assert.equal(targets.hit(oldEnd), undefined)
  const focus = visibleBounds(targets.resolve('tr1', 'tr1-voltage').nodes[0])
  near(focus.x, 10)
  near(focus.y, 20)
  near(focus.width, 10)
  near(focus.height, 180)
  assert.deepEqual(blade.scale.toArray(), [-2, 0.5])
  for (const [value, quality] of [[0, 'good'], [14, 'bad'], [14, 'stale'], [14, 'offline']]) {
    draw(1000000)
    draw(Math.PI / 4)
    near(visibleBounds(blade).x, 10)
    near(visibleBounds(blade).y, 20)
    draw(4, value, quality)
    assert.deepEqual(blade.position.toArray(), [100, 15])
    assert.equal(blade.rotate, 0)
    assert.equal(targets.hit(oldEnd), blade)
    assert.equal(targets.hit(newEnd), undefined)
  }
})

test('counter-rotating an offset child updates the entire group once per changed frame', () => {
  const { draw, root, targets } = running([{
    tag: 'Group', uuid: 'assembly', userData: rotation(), position: [200, 100],
    children: [
      { ...rect('blade', rotation(true), [40, -5]), width: 80, height: 10 },
      { ...rect('anchor', {}, [-120, -5]), width: 80, height: 10 }
    ]
  }])
  const group = root.children[0]
  const blade = root.getObjectById('blade')
  const refresh = group.computeBoundsBox
  let count = 0
  group.computeBoundsBox = deep => { count++; refresh(deep) }
  draw(Math.PI / 4)
  draw(Math.PI / 4)
  assert.equal(count, 1)
  near(blade.bounds.x, 200)
  near(blade.bounds.y, 180)
  near(blade.bounds.width, 80)
  near(blade.bounds.height, 10)
  assert.equal(targets.hit(new canvas.Vector2(234, 180)), blade)
  assert.equal(targets.hit(new canvas.Vector2(200, 20)), group)
  assert.equal(targets.hit(new canvas.Vector2(280, 100)), undefined)
  near(visibleBounds(group).height, 205)
  draw(0)
  assert.equal(count, 2)
  assert.equal(targets.hit(new canvas.Vector2(280, 100)), blade)
})

test('rotation preserves a text offset and starting angle, and skips empty and singular groups', () => {
  const { draw, root, effects, targets } = running([
    { tag: 'Text', uuid: 'offset', userData: rotation(), text: '偏移', position: [4, -80], offset: [32, 10], rotate: 0.25 },
    { tag: 'Group', uuid: 'empty', userData: rotation(), children: [] },
    { tag: 'Group', uuid: 'flat', scale: [0, 1], children: [rect('child', rotation())] }
  ])
  const label = root.getObjectById('offset')
  const { x, y } = label.bounds
  draw(Math.PI / 4)
  near(label.bounds.x, x)
  near(label.bounds.y, y)
  near(label.rotate, Math.PI / 2 + 0.25)
  for (const id of ['empty', 'child']) {
    const effect = effects.find(view => view.node.uuid === id)
    assert.equal(effect.animated, false)
    assert.equal(effect.node.rotate, 0)
    assert.deepEqual(effect.node.position.toArray(), [0, 0])
  }
  draw(0)
  assert.equal(label.rotate, 0.25)
  assert.deepEqual(label.position.toArray(), [4, -80])
  assert.equal(targets.hit(new canvas.Vector2(x, y)), label)
})

test('a visible padded Box can be located and clicked when its inner label is hidden', () => {
  const { root, targets } = setup([{
    tag: 'Box', uuid: 'caption', userData: { entityId: 'tr1' }, padding: [20, 10],
    style: { fillStyle: '#00AA00' }, children: [{ tag: 'Text', uuid: 'line', text: '例', visible: false }]
  }])
  const box = root.children[0]
  assert.equal(targets.resolve('tr1').status, 'ready')
  const bounds = visibleBounds(box)
  assert.equal(bounds.width, box.bounds.width)
  assert.equal(targets.hit(new canvas.Vector2(bounds.x, bounds.y)), box)
  box.visible = false
  assert.equal(targets.resolve('tr1').status, 'hidden')
  box.visible = true
  box.style.fillStyle = '#00AA0000'
  assert.equal(targets.resolve('tr1').status, 'hidden')
  assert.equal(targets.hit(new canvas.Vector2(bounds.x, bounds.y)), undefined)
  box.style.strokeStyle = '#FFFFFF'
  assert.equal(targets.resolve('tr1').status, 'ready')
})

test('fit reserves a stable full turn for a long rotor under a non-uniform mirrored parent', () => {
  const { effects, draw, root } = running([{
    tag: 'Group', uuid: 'carrier', position: [300, 50], scale: [-1.5, 0.5],
    children: [{ ...rect('long', rotation(), [-300, -12]), width: 600, height: 24 }]
  }])
  const range = Presentation.rotationBounds(effects)
  const radius = Math.hypot(300, 12)
  near(range.x, 300)
  near(range.y, 50)
  near(range.width, 3 * radius)
  near(range.height, radius)
  for (let i = 0; i < 36; i++) {
    draw(i * Math.PI / 36)
    const bounds = root.getObjectById('long').bounds
    assert.ok(range.hitPoint(bounds.min))
    assert.ok(range.hitPoint(bounds.max))
  }
})

test('a rotating child can sweep past the initial diagonal of a rotating parent', () => {
  const { effects, draw, root } = running([{
    tag: 'Group', uuid: 'g', userData: rotation(),
    children: [
      { ...rect('offset', rotation(true), [100, -100]), width: 10, height: 200 },
      { ...rect('weight', {}, [-110, -5]), width: 10, height: 10 }
    ]
  }])
  const range = Presentation.rotationBounds(effects)
  const radius = 105 + Math.hypot(5, 100)
  near(range.width, 2 * radius)
  near(range.height, 2 * radius)
  for (let i = 0; i < 36; i++) {
    draw(i * Math.PI / 36)
    const bounds = visibleBounds(root.getObjectById('g'))
    assert.ok(range.hitPoint(bounds.min))
    assert.ok(range.hitPoint(bounds.max))
  }
  assert.equal(Presentation.rotationBounds([]).minX, Infinity)
})

test('a moving bus and a rotating wire group keep both ends attached without changing the bend', () => {
  const drive = 'tr1-voltage'
  const { root, draw } = running([
    { tag: 'Line', uuid: 'bus', points: [[20, 0], [40, 0], [100, 0]],
      userData: { role: 'busbar', ...rotation() } },
    { tag: 'Img', uuid: 'pin', position: [-120, 80], size: [40, 40], offset: [-10, -5],
      userData: { portSize: [20, 20], ellipseData: [{ x: 10, y: 15 }] } },
    { tag: 'Group', uuid: 'cables', position: [10, 20], scale: [-1, 2], userData: rotation(true), children: [
      { tag: 'Line', uuid: 'link', points: [[-75, -10], [-15, 37], [120, 42.5]], userData: {
        role: 'wire', bindings: [createBinding(drive, 'flow')], connections: {
          start: { targetId: 'bus', segmentIndex: 1, ratio: 0.75 }, end: { targetId: 'pin', portIndex: 0 }
        }
      } }
    ] }
  ])
  const wire = root.getObjectByProperty('uuid', 'link')
  const group = root.getObjectByProperty('uuid', 'cables')
  const original = structuredClone(wire.userData.connections)
  const check = (x, y) => {
    const points = wire.getPoints()
    const [first, , last] = points.map(([x, y]) => new canvas.Vector2(x, y).applyMatrix3(wire.worldMatrix))
    near(first.x, x)
    near(first.y, y)
    near(last.x, -110)
    near(last.y, 105)
    assert.deepEqual(points[1], [-15, 37])
    assert.deepEqual(wire.userData.connections, original)
    const bounds = visibleBounds(group)
    assert.ok(bounds.minX <= x && bounds.maxX >= x && bounds.minY <= y && bounds.maxY >= y)
  }
  draw(0)
  check(85, 0)
  draw(Math.PI / 4)
  check(60, 25)
  draw(Math.PI / 4)
  check(60, 25)
  draw(Math.PI / 8, undefined, 'bad')
  check(85, 0)
})

test('only wires with relative motion need endpoint work on a frame', () => {
  const bus = id => ({ tag: 'Line', uuid: id, points: [[0, 0], [100, 0]], userData: { role: 'busbar' } })
  const wire = (uuid, targetId) => ({
    tag: 'Line', uuid, points: [[50, 0], [50, 70]],
    userData: { role: 'wire', connections: { start: { targetId, segmentIndex: 0, ratio: 0.5 } } }
  })
  const { root, draw } = running([
    bus('static'), wire('static-wire', 'static'),
    { tag: 'Group', uuid: 'rotor', userData: rotation(), children: [bus('inside'), wire('same-group', 'inside')] },
    wire('outside', 'inside')
  ])
  const byId = id => root.getObjectByProperty('uuid', id)
  // The board has a fixed topology. No frame should rescan it or clone the full line.
  root.traverse = () => assert.fail('rescanned the entire scene')
  for (const id of ['static-wire', 'same-group', 'inside', 'outside']) {
    byId(id).getPoints = () => assert.fail('copied all the vertices of ' + id)
  }
  const reads = { static: 0, inside: 0 }
  for (const id of ['static', 'inside']) {
    const node = byId(id)
    const get = Object.getOwnPropertyDescriptor(canvas.Object2D.prototype, 'worldMatrix').get
    Object.defineProperty(node, 'worldMatrix', { get() { reads[id]++; return get.call(this) } })
  }
  draw(Math.PI / 4)
  assert.equal(reads.static, 0)
  const outside = byId('outside')
  near(outside.bounds.minX + 2, 50)
  near(outside.bounds.maxX - 2, 85)
  const count = reads.inside
  draw(Math.PI / 4)
  assert.equal(reads.inside, count)
})

test('source labels distinguish equal names and methods without revealing connection addresses', async () => {
  const { sourceLabels } = await import('./rules.ts')
  const sources = ['ws', 'http', 'ws', 'sim'].map((kind, i) => ({
    id: 'channel-' + i, name: i === 0 ? '主站 ' : '主站', kind, url: 'http://127.0.0.1:8099/read'
  }))
  const labels = sourceLabels(sources)
  assert.equal(new Set(labels.values()).size, 4)
  assert.match(labels.get('channel-0'), /channel-0/)
  assert.match(labels.get('channel-2'), /channel-2/)
  assert.match(labels.get('channel-1'), /HTTP/)
  assert.match(labels.get('channel-3'), /本地模拟/)
  for (const text of labels.values()) {
    assert.match(text, /主站/)
    assert.doesNotMatch(text, /127\.0\.0\.1/)
  }
})
