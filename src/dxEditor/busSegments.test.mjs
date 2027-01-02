import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

globalThis.document = { createElement: () => ({ getContext: () => ({}) }) }
globalThis.Image = class { src = '' }
globalThis.HTMLInputElement = class {}
globalThis.HTMLTextAreaElement = class {}

let server
let Group
let Img
let Line
let Vector2
let getBusbarWorldPoint
let remapBusbarSegments
let syncWireConnections

function assertClose(actual, expected, epsilon = 1e-4) {
  assert.ok(Number.isFinite(actual), `expected finite number, got ${actual}`)
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

function getWireEndWorld(wire, end) {
  const points = wire.getPoints()
  const point = end === 'start' ? points[0] : points[points.length - 1]
  return new Vector2(point[0], point[1]).applyMatrix3(wire.worldMatrix)
}

function makeWire(points, connections, extra = {}) {
  return new Line({
    points,
    userData: { role: 'wire', connections },
    ...extra
  })
}

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    plugins: [{
      name: 'ignore-scss-in-node-tests',
      enforce: 'pre',
      resolveId(id) { if (id.endsWith('.scss')) return `\0test-style:${id}.js` },
      load(id) { if (id.startsWith('\0test-style:')) return 'export default ""' }
    }],
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;[
    { Group, Img, Line, Vector2 },
    { getBusbarWorldPoint, remapBusbarSegments, syncWireConnections },
  ] = await Promise.all([
    server.ssrLoadModule('/src/dxCanvas/index.ts'),
    server.ssrLoadModule('/src/dxEditor/wireConnections.ts'),
  ])
})

after(async () => { await server?.close() })

test('insert midpoint keeps attachment points fixed and shifts following segment indices', () => {
  assert.equal(typeof remapBusbarSegments, 'function', 'remapBusbarSegments should be exported')

  const tree = new Group()
  const busbar = new Line({
    points: [[0, 0], [100, 0], [200, 0], [300, 0]],
    userData: { role: 'busbar' }
  })
  const wireBefore = makeWire([[20, -40], [20, 0]], {
    end: { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.2 }
  })
  const wireLeftHalf = makeWire([[125, -40], [125, 0]], {
    end: { targetId: busbar.uuid, segmentIndex: 1, ratio: 0.25 }
  })
  const wireMid = makeWire([[150, -40], [150, 0]], {
    end: { targetId: busbar.uuid, segmentIndex: 1, ratio: 0.5 }
  })
  const wireRightHalf = makeWire([[175, -40], [175, 0]], {
    end: { targetId: busbar.uuid, segmentIndex: 1, ratio: 0.75 }
  })
  const wireAfter = makeWire([[260, -40], [260, 0]], {
    end: { targetId: busbar.uuid, segmentIndex: 2, ratio: 0.6 }
  })
  tree.add(busbar, wireBefore, wireLeftHalf, wireMid, wireRightHalf, wireAfter)
  syncWireConnections(tree)

  // Insert midpoint into segment 1 (between [100, 0] and [200, 0]) -> new vertex at index 2
  busbar.replacePoints(2, 0, [150, 0])
  remapBusbarSegments(tree, busbar, { type: 'insert', index: 2 })
  syncWireConnections(tree)

  assert.equal(wireBefore.userData.connections.end.segmentIndex, 0)
  assertClose(wireBefore.userData.connections.end.ratio, 0.2)
  assertClose(getWireEndWorld(wireBefore, 'end').x, 20)

  assert.equal(wireLeftHalf.userData.connections.end.segmentIndex, 1)
  assertClose(wireLeftHalf.userData.connections.end.ratio, 0.5)
  assertClose(getWireEndWorld(wireLeftHalf, 'end').x, 125)

  const midWorld = getWireEndWorld(wireMid, 'end')
  assertClose(midWorld.x, 150)
  assertClose(midWorld.y, 0)

  assert.equal(wireRightHalf.userData.connections.end.segmentIndex, 2)
  assertClose(wireRightHalf.userData.connections.end.ratio, 0.5)
  assertClose(getWireEndWorld(wireRightHalf, 'end').x, 175)

  assert.equal(wireAfter.userData.connections.end.segmentIndex, 3)
  assertClose(wireAfter.userData.connections.end.ratio, 0.6)
  assertClose(getWireEndWorld(wireAfter, 'end').x, 260)
})

test('remove vertex projects adjacent segments onto merged segment, clamps to [0, 1], and shifts following segments', () => {
  assert.equal(typeof remapBusbarSegments, 'function', 'remapBusbarSegments should be exported')

  const tree = new Group()
  const busbar = new Line({
    points: [[0, 0], [50, 50], [100, 0], [200, 0]],
    userData: { role: 'busbar' }
  })
  const wirePrev = makeWire([[25, 80], [25, 25]], {
    end: { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.5 }
  })
  const wireNext = makeWire([[75, 80], [75, 25]], {
    end: { targetId: busbar.uuid, segmentIndex: 1, ratio: 0.5 }
  })
  const wireAfter = makeWire([[130, 80], [130, 0]], {
    end: { targetId: busbar.uuid, segmentIndex: 2, ratio: 0.3 }
  })
  tree.add(busbar, wirePrev, wireNext, wireAfter)
  syncWireConnections(tree)

  // Remove vertex at index 1 ([50, 50]); segments 0 and 1 merge into [0,0]-[100,0]
  busbar.replacePoints(1, 1)
  remapBusbarSegments(tree, busbar, { type: 'remove', index: 1 })
  syncWireConnections(tree)

  assert.equal(wirePrev.userData.connections.end.segmentIndex, 0)
  assertClose(wirePrev.userData.connections.end.ratio, 0.25)
  assertClose(getWireEndWorld(wirePrev, 'end').x, 25)
  assertClose(getWireEndWorld(wirePrev, 'end').y, 0)

  assert.equal(wireNext.userData.connections.end.segmentIndex, 0)
  assertClose(wireNext.userData.connections.end.ratio, 0.75)
  assertClose(getWireEndWorld(wireNext, 'end').x, 75)
  assertClose(getWireEndWorld(wireNext, 'end').y, 0)

  assert.equal(wireAfter.userData.connections.end.segmentIndex, 1)
  assertClose(wireAfter.userData.connections.end.ratio, 0.3)
  assertClose(getWireEndWorld(wireAfter, 'end').x, 130)
  assertClose(getWireEndWorld(wireAfter, 'end').y, 0)

  // Clamping when removed vertex projects outside [0, 1]
  const treeClamp = new Group()
  const acuteUnder = new Line({
    points: [[0, 0], [-40, 20], [100, 0]],
    userData: { role: 'busbar' }
  })
  const wireUnder = makeWire([[-32, 60], [-32, 16]], {
    end: { targetId: acuteUnder.uuid, segmentIndex: 0, ratio: 0.8 }
  })
  const acuteOver = new Line({
    points: [[0, 0], [140, 20], [100, 0]],
    userData: { role: 'busbar' }
  })
  const wireOver = makeWire([[140, 60], [132, 16]], {
    end: { targetId: acuteOver.uuid, segmentIndex: 0, ratio: 0.94 }
  })
  treeClamp.add(acuteUnder, wireUnder, acuteOver, wireOver)
  syncWireConnections(treeClamp)

  acuteUnder.replacePoints(1, 1)
  remapBusbarSegments(treeClamp, acuteUnder, { type: 'remove', index: 1 })
  assert.equal(wireUnder.userData.connections.end.segmentIndex, 0)
  assertClose(wireUnder.userData.connections.end.ratio, 0)

  acuteOver.replacePoints(1, 1)
  remapBusbarSegments(treeClamp, acuteOver, { type: 'remove', index: 1 })
  assert.equal(wireOver.userData.connections.end.segmentIndex, 0)
  assertClose(wireOver.userData.connections.end.ratio, 1)
})

test('handles nested groups and rotations using world-space projection', () => {
  assert.equal(typeof remapBusbarSegments, 'function', 'remapBusbarSegments should be exported')

  const tree = new Group()
  const busGroup = new Group({ position: [100, 50], rotate: Math.PI / 2 })
  const busbar = new Line({
    position: [10, -20],
    rotate: Math.PI / 6,
    points: [[0, 0], [50, 50], [100, 0], [160, 0]],
    userData: { role: 'busbar' }
  })
  busGroup.add(busbar)

  const wireGroup = new Group({ position: [-30, 80], rotate: -Math.PI / 4 })
  const wire = makeWire(
    [[0, 0], [10, 10]],
    {
      start: { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.4 },
      end: { targetId: busbar.uuid, segmentIndex: 2, ratio: 0.7 }
    },
    { position: [15, -5], rotate: Math.PI / 3 }
  )
  wireGroup.add(wire)
  tree.add(busGroup, wireGroup)
  syncWireConnections(tree)

  const startBeforeInsert = getWireEndWorld(wire, 'start')
  const endBeforeInsert = getWireEndWorld(wire, 'end')

  // Insert midpoint into segment 0 -> vertex index 1
  busbar.replacePoints(1, 0, [25, 25])
  remapBusbarSegments(tree, busbar, { type: 'insert', index: 1 })
  syncWireConnections(tree)

  const startAfterInsert = getWireEndWorld(wire, 'start')
  const endAfterInsert = getWireEndWorld(wire, 'end')
  assertClose(startAfterInsert.x, startBeforeInsert.x)
  assertClose(startAfterInsert.y, startBeforeInsert.y)
  assertClose(endAfterInsert.x, endBeforeInsert.x)
  assertClose(endAfterInsert.y, endBeforeInsert.y)
  assert.equal(wire.userData.connections.start.segmentIndex, 0)
  assertClose(wire.userData.connections.start.ratio, 0.8)
  assert.equal(wire.userData.connections.end.segmentIndex, 3)

  // Now remove vertex index 2 ([50, 50]) -> merges segment 1 ([25,25]-[50,50]) and segment 2 ([50,50]-[100,0])
  // First attach a wire to segment 1 at ratio 0.5
  const wire2 = makeWire([[0, 0], [5, 5]], {
    end: { targetId: busbar.uuid, segmentIndex: 1, ratio: 0.5 }
  })
  wireGroup.add(wire2)
  syncWireConnections(tree)
  const preRemoveWorld = getWireEndWorld(wire2, 'end')

  busbar.replacePoints(2, 1)
  const pointsBeforeRemap = wire2.getPoints()
  remapBusbarSegments(tree, busbar, { type: 'remove', index: 2 })
  assert.deepEqual(wire2.getPoints(), pointsBeforeRemap, 'remapBusbarSegments should only remap connections, not mutate geometry')

  // Compute expected world-space projection onto merged segment 1 ([25,25]-[100,0])
  const aWorld = getBusbarWorldPoint(busbar, 1, 0)
  const bWorld = getBusbarWorldPoint(busbar, 1, 1)
  const dx = bWorld.x - aWorld.x
  const dy = bWorld.y - aWorld.y
  const expectedRatio = Math.max(0, Math.min(1, ((preRemoveWorld.x - aWorld.x) * dx + (preRemoveWorld.y - aWorld.y) * dy) / (dx * dx + dy * dy)))

  assert.equal(wire2.userData.connections.end.segmentIndex, 1)
  assertClose(wire2.userData.connections.end.ratio, expectedRatio)
  assert.equal(wire.userData.connections.end.segmentIndex, 2)
  assertClose(wire.userData.connections.end.ratio, 0.7)

  syncWireConnections(tree)
  const projectedWorld = getWireEndWorld(wire2, 'end')
  assertClose(projectedWorld.x, aWorld.x + dx * expectedRatio)
  assertClose(projectedWorld.y, aWorld.y + dy * expectedRatio)

  // Non-uniform scale distinguishes world-space projection from local-space projection
  const scaleTree = new Group()
  const scaledBusbar = new Line({
    scale: [3, 1],
    points: [[0, 0], [10, 10], [20, 10]],
    userData: { role: 'busbar' }
  })
  const scaledWire = makeWire([[0, 50], [30, 10]], {
    end: { targetId: scaledBusbar.uuid, segmentIndex: 0, ratio: 1 }
  })
  scaleTree.add(scaledBusbar, scaledWire)
  syncWireConnections(scaleTree)
  scaledBusbar.replacePoints(1, 1)
  remapBusbarSegments(scaleTree, scaledBusbar, { type: 'remove', index: 1 })
  // World points: A=(0,0), B=(60,10), P=(30,10) -> ((30*60)+(10*10))/(60^2+10^2) = 1900/3700
  // (Local projection would have been (10*20+10*10)/(20^2+10^2) = 300/500 = 0.6)
  assertClose(scaledWire.userData.connections.end.ratio, 1900 / 3700)
})

test('degenerate zero-length segments never produce NaN on insert or remove', () => {
  assert.equal(typeof remapBusbarSegments, 'function', 'remapBusbarSegments should be exported')

  const tree = new Group()
  // Remove produces zero-length merged segment: [10, 10] -> [50, 50] -> [10, 10]
  const busbar = new Line({
    points: [[10, 10], [50, 50], [10, 10], [110, 10]],
    userData: { role: 'busbar' }
  })
  const wire = makeWire([[0, 0], [30, 30]], {
    start: { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.5 },
    end: { targetId: busbar.uuid, segmentIndex: 1, ratio: 0.5 }
  })
  tree.add(busbar, wire)
  syncWireConnections(tree)

  busbar.replacePoints(1, 1)
  remapBusbarSegments(tree, busbar, { type: 'remove', index: 1 })
  assert.equal(wire.userData.connections.start.segmentIndex, 0)
  assert.equal(wire.userData.connections.end.segmentIndex, 0)
  assert.ok(Number.isFinite(wire.userData.connections.start.ratio))
  assert.ok(Number.isFinite(wire.userData.connections.end.ratio))
  assertClose(wire.userData.connections.start.ratio, 0)
  assertClose(wire.userData.connections.end.ratio, 0)

  syncWireConnections(tree)
  assertClose(getWireEndWorld(wire, 'start').x, 10)
  assertClose(getWireEndWorld(wire, 'start').y, 10)

  // Insert into zero-length segment [10, 10] -> [10, 10]
  busbar.replacePoints(1, 0, [10, 10])
  remapBusbarSegments(tree, busbar, { type: 'insert', index: 1 })
  assert.ok(Number.isFinite(wire.userData.connections.start.ratio))
  assert.ok(Number.isFinite(wire.userData.connections.end.ratio))
})

test('only remaps connections targeting the specified busbar, leaving ports and other busbars untouched', () => {
  assert.equal(typeof remapBusbarSegments, 'function', 'remapBusbarSegments should be exported')

  const tree = new Group()
  const device = new Img({
    position: [0, 0],
    size: [20, 20],
    userData: { ellipseData: [{ x: 10, y: 10 }], portSize: [20, 20] }
  })
  const busbarA = new Line({
    points: [[0, 100], [100, 100], [200, 100]],
    userData: { role: 'busbar' }
  })
  const busbarB = new Line({
    points: [[0, 200], [100, 200], [200, 200]],
    userData: { role: 'busbar' }
  })
  const wireMixed = makeWire([[10, 10], [150, 100]], {
    start: { targetId: device.uuid, portIndex: 0 },
    end: { targetId: busbarA.uuid, segmentIndex: 1, ratio: 0.5 }
  })
  const wireOther = makeWire([[50, 200], [150, 200]], {
    start: { targetId: busbarB.uuid, segmentIndex: 0, ratio: 0.5 },
    end: { targetId: busbarB.uuid, segmentIndex: 1, ratio: 0.5 }
  })
  tree.add(device, busbarA, busbarB, wireMixed, wireOther)
  syncWireConnections(tree)

  busbarA.replacePoints(1, 0, [50, 100])
  remapBusbarSegments(tree, busbarA, { type: 'insert', index: 1 })

  assert.deepEqual(wireMixed.userData.connections.start, { targetId: device.uuid, portIndex: 0 })
  assert.deepEqual(wireMixed.userData.connections.end, { targetId: busbarA.uuid, segmentIndex: 2, ratio: 0.5 })
  assert.deepEqual(wireOther.userData.connections.start, { targetId: busbarB.uuid, segmentIndex: 0, ratio: 0.5 })
  assert.deepEqual(wireOther.userData.connections.end, { targetId: busbarB.uuid, segmentIndex: 1, ratio: 0.5 })
})
