import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

globalThis.document = {
  createElement: () => ({
    style: {}, clientWidth: 600, clientHeight: 400, getContext: () => ({}), remove() {}
  })
}

let server, Group, Rect, Box, Scene, ChildEvent
before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({ Group, Rect, Box, Scene, ChildEvent } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
})
after(async () => { await server?.close() })

function edges({ bounds }) {
  return [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]
}

// Count actual unions, independent of sorting, machine speed and test concurrency.
function countUnions({ bounds }) {
  let count = 0
  const expand = bounds.expand.bind(bounds)
  bounds.expand = (...points) => {
    count++
    expand(...points)
  }
  return () => count
}

test('attaching and reparenting a populated group updates every world-space bound', () => {
  const rect = new Rect({ position: [1, 2], width: 4, height: 3 })
  const branch = new Group({ position: [10, 20] }).add(rect)
  const first = new Group({ position: [100, 50], scale: [-2, 3] }).add(branch)
  for (const node of [rect, branch, first]) assert.deepEqual(edges(node), [70, 116, 78, 125])

  const second = new Group({ position: [-10, -20] }).add(branch)
  assert.equal(branch.parent, second)
  assert.equal(rect.parent, branch)
  assert.equal(first.children.length, 0)
  assert.deepEqual(edges(first), edges(new Group()))
  for (const node of [rect, branch, second]) assert.deepEqual(edges(node), [1, 2, 5, 5])
})

test('removing descendants shrinks the parent and ignores an empty subgroup', () => {
  const left = new Rect({ width: 10, height: 20 })
  const right = new Rect({ position: [80, 60], width: 20, height: 40 })
  const branch = new Group().add(left, right)
  const other = new Rect({ position: [-10, 0], width: 2, height: 5 })
  const root = new Group().add(branch, other)
  const events = []
  for (const group of [branch, root]) group.on(ChildEvent.REMOVE, e => events.push([e.target, ...e.value]))

  root.remove(right)
  assert.equal(right.parent, undefined)
  assert.deepEqual(events, [[branch, right], [root, right]])
  assert.deepEqual(edges(branch), [0, 0, 10, 20])
  assert.deepEqual(edges(root), [-10, 0, 10, 20])
  branch.remove(left)
  assert.deepEqual(edges(branch), edges(new Group()))
  assert.deepEqual(edges(root), edges(other))
})

test('clear keeps its ordered removal payload and clears all ancestor bounds', () => {
  const branch = new Group()
  const root = new Group().add(branch)
  const a = new Rect({ index: 2, width: 30, height: 5 })
  const b = new Rect({ index: 1 })
  const c = new Rect({ index: 2 })
  const events = []
  branch.on('*', (type, e) => events.push([type, e.target, e.value]))
  assert.equal(branch.add(a, b, c), branch)
  assert.deepEqual(branch.children, [b, a, c])
  assert.equal(branch.clear(), branch)
  assert.deepEqual(events, [[ChildEvent.ADD, branch, [a, b, c]], [ChildEvent.REMOVE, branch, [b, a, c]]])
  for (const rect of [a, b, c]) assert.equal(rect.parent, undefined)
  assert.deepEqual(edges(branch), edges(new Group()))
  assert.deepEqual(edges(root), edges(new Group()))
})

test('bulk insertion of 1,000 rectangles merges each child once and propagates once', () => {
  const branch = new Group()
  const root = new Group().add(branch)
  const branchUnions = countUnions(branch)
  const rootUnions = countUnions(root)
  const rects = Array.from({ length: 1000 }, (_, x) => new Rect({ position: [x, 0], width: 1, height: 2 }))
  branch.add(...rects)
  assert.deepEqual(edges(root), [0, 0, 1000, 2])
  assert.deepEqual([branchUnions(), rootUnions()], [rects.length, 1])
})

test('removing a batch refreshes surviving geometry once', () => {
  const rects = Array.from({ length: 100 }, (_, x) => new Rect({ position: [x, 0], width: 1, height: 2 }))
  const branch = new Group().add(...rects)
  const root = new Group().add(branch)
  const branchUnions = countUnions(branch)
  const rootUnions = countUnions(root)
  root.remove(...rects.slice(10))
  assert.deepEqual([branchUnions(), rootUnions()], [10, 1])
  assert.deepEqual(edges(root), [0, 0, 10, 2])
})

test('moving a batch preserves individual old-parent events without rescanning the old siblings', () => {
  const moved = Array.from({ length: 100 }, (_, x) => new Rect({ position: [x, 0], width: 1, height: 2 }))
  const kept = new Rect({ position: [150, 0], width: 4, height: 5 })
  const source = new Group().add(...moved, kept)
  const sourceUnions = countUnions(source)
  const events = []
  source.on(ChildEvent.REMOVE, e => events.push(e.value))
  const target = new Group({ position: [10, 20] }).add(...moved)
  assert.deepEqual(events, moved.map(rect => [rect]))
  assert.deepEqual(edges(source), edges(kept))
  assert.deepEqual(edges(target), [10, 20, 110, 22])
  assert.equal(sourceUnions(), 1)
})

test('nested insertion and deep transform refresh avoid repeated sibling scans and retain Box padding', () => {
  const branches = Array.from({ length: 100 }, (_, x) => {
    const group = x % 2 ? new Group() : new Box({ padding: [4, 2] })
    return group.add(new Rect({ position: [x, 0], width: 2, height: 4 }))
  })
  const parent = new Group()
  const root = new Group().add(parent)
  const unions = countUnions(parent)
  const rootUnions = countUnions(root)
  parent.add(...branches)
  const onAdd = [unions(), rootUnions()]
  parent.position.set(10, 20)
  parent.scale.set(-2, 3)
  parent.computeBoundsBox(true)
  assert.deepEqual(edges(branches[0]), [4, 19, 12, 33])
  assert.deepEqual(edges(root), [-192, 19, 12, 33])
  assert.deepEqual([onAdd, [unions() - onAdd[0], rootUnions() - onAdd[1]]], [[100, 1], [100, 1]])
})

function createScene() {
  globalThis.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} }
  globalThis.navigator ??= { userAgent: '' }
  globalThis.getComputedStyle = () => ({ position: 'relative' })
  return new Scene({ container: { clientWidth: 600, clientHeight: 400, appendChild() {} } })
}

test('Scene keeps camera viewport bounds during group edits', () => {
  const scene = createScene()
  scene.camera.zoom = 2
  scene.camera.position.set(10, 30)
  let viewportUpdates = 0
  const update = scene.computeBoundsBox
  scene.computeBoundsBox = () => { viewportUpdates++; update() }
  const group = new Group().add(new Rect({ width: 5, height: 10 }))
  scene.add(group, new Rect(), new Rect())
  assert.equal(viewportUpdates, 1)
  assert.deepEqual(edges(scene), [5, 15, 305, 215])
  group.children[0].setRect(1000, 1000)
  assert.deepEqual(edges(group), [0, 0, 1000, 1000])
  assert.deepEqual(edges(scene), [5, 15, 305, 215])
  scene.clear()
  assert.deepEqual(edges(scene), [5, 15, 305, 215])
  scene.destroy()
})

test('resize exposes the latest projection immediately and changes the bitmap only in the paint frame', t => {
  const scene = createScene()
  const canvas = scene._canvas
  for (const dim of ['width', 'height']) {
    Object.defineProperty(canvas, dim === 'width' ? 'clientWidth' : 'clientHeight', {
      get: () => parseInt(canvas.style[dim], 10)
    })
  }
  const frames = new Map()
  let id = 0
  globalThis.requestAnimationFrame = cb => { frames.set(++id, cb); return id }
  globalThis.cancelAnimationFrame = key => frames.delete(key)
  t.after(() => {
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  const paints = []
  scene.ctx = {
    save() {}, restore() {}, scale() {},
    clearRect: (_x, _y, w, h) => paints.push([w, h, canvas.width, canvas.height])
  }
  function flush() {
    assert.equal(frames.size, 1)
    const [key, cb] = frames.entries().next().value
    frames.delete(key)
    cb()
  }
  scene.resize()
  assert.equal(frames.size, 0)
  scene.container.clientWidth = 880
  scene.resize()
  scene.container.clientWidth = 723
  scene.container.clientHeight = 501
  window.devicePixelRatio = 1.25
  scene.resize()
  assert.deepEqual(scene.viewPort, { width: 903, height: 626, viewportWidth: 723, viewportHeight: 501 })
  assert.deepEqual([canvas.width, canvas.height], [600, 400])
  flush()
  assert.deepEqual(paints, [[903, 626, 903, 626]])
  assert.deepEqual(edges(scene), [0, 0, 723, 501])
  scene.resize()
  assert.equal(frames.size, 0)
  window.devicePixelRatio = 2
  scene.resize()
  flush()
  assert.deepEqual(paints[1], [1446, 1002, 1446, 1002])
  scene.container.clientWidth = 1000
  scene.resize()
  scene.destroy()
  assert.equal(frames.size, 0)
  assert.equal(canvas.width, 1446)
})
