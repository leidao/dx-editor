import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

globalThis.document = {
  createElement: () => ({
    getContext: () => ({ measureText: text => ({ width: text.length * 10 }) })
  })
}

let server, Box, Group, Rect, Text, Vector2
before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({ Box, Group, Rect, Text, Vector2 } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
})
after(async () => { await server?.close() })

function edges({ bounds }) {
  return [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]
}

function countUnions({ bounds }) {
  let count = 0
  const expand = bounds.expand.bind(bounds)
  bounds.expand = (...points) => {
    count++
    expand(...points)
  }
  return () => count
}

test('an empty subgroup does not corrupt label bounds, picking or ancestor updates', () => {
  const text = new Text({ text: 'A', style: { fontSize: 12, textAlign: 'center', textBaseline: 'middle' } })
  const branch = new Group()
  const label = new Box({ position: [40, 30], padding: [10, 6] }).add(text, branch)
  const sibling = new Rect({ width: 2, height: 2 })
  const root = new Group().add(label, sibling)
  assert.deepEqual(edges(root), [0, 0, 50, 39])
  assert.deepEqual(edges(label), [30, 21, 50, 39])
  assert.equal(label.isPointInGraph(new Vector2(30, 21)), label)
  assert.equal(label.isPointInGraph(new Vector2(29, 21)), false)

  text.setText('QF-1')
  assert.deepEqual(edges(label), [15, 21, 65, 39])
  assert.deepEqual(edges(root), [0, 0, 65, 39])
  label.remove(text)
  assert.deepEqual(edges(label), edges(new Group()))
  assert.deepEqual(edges(root), edges(sibling))
  branch.add(new Rect({ width: 4, height: 8 }))
  assert.deepEqual(edges(root), [0, 0, 49, 41])
  branch.clear()
  assert.deepEqual(edges(root), edges(sibling))
})

test('deep refresh merges each Box child once and propagates the padded result once', () => {
  const branches = Array.from({ length: 32 }, (_, x) => {
    const rect = new Rect({ position: [x, 0], width: 2, height: 4 })
    return new Box({ padding: [4, 2] }).add(new Group().add(rect))
  })
  const outer = new Box({ padding: [6, 4] }).add(...branches)
  const root = new Group().add(outer)
  const outerUnions = countUnions(outer)
  const innerUnions = branches.map(countUnions)
  const rootUnions = countUnions(root)
  outer.position.set(100, 40)
  outer.scale.set(-2, 3)
  outer.computeBoundsBox(true)

  assert.deepEqual([outerUnions(), rootUnions()], [branches.length, 1])
  for (const count of innerUnions) assert.equal(count(), 1)
  assert.deepEqual(edges(branches[0]), [94, 39, 102, 53])
  assert.deepEqual(edges(outer), [29, 37, 105, 55])
  assert.deepEqual(edges(root), edges(outer))
})

test('nested Box labels retain padding and geometry through a JSON round trip', () => {
  const label = new Box({ padding: [8, 4], cornerRadius: 3, hitChildren: false })
    .add(new Text({ text: 'AB', style: { fontSize: 14, textAlign: 'left', textBaseline: 'top' } }))
  const outer = new Box({ position: [20, 10], padding: [2, 6] }).add(label, new Box())
  const snapshot = JSON.parse(JSON.stringify(outer))
  const restored = Box.one(snapshot)
  assert.deepEqual(edges(restored), [15, 5, 45, 29])
  assert.deepEqual(restored.toJSON(), snapshot)
  restored.children[0].children[0].setText('A')
  assert.deepEqual(edges(restored), [15, 5, 35, 29])
})

test('exporting and copying nested labels each serialize a leaf once and never share padding', () => {
  const leaf = new Rect({ width: 10, height: 6 })
  let root = leaf
  for (let i = 0; i < 8; i++) root = new Box({ padding: [i, 1], cornerRadius: i }).add(root)
  const picture = new Group({ hitChildren: false }).add(root)
  const serialize = leaf.toJSON.bind(leaf)
  let calls = 0
  leaf.toJSON = () => { calls++; return serialize() }
  const snapshot = picture.toJSON()
  const exportCalls = calls
  calls = 0
  const copy = picture.clone()
  assert.deepEqual([exportCalls, calls], [1, 1])
  assert.equal(copy.hitChildren, false)
  assert.equal(copy.children[0].cornerRadius, 7)
  assert.deepEqual(edges(copy), edges(picture))
  const originals = new Set()
  picture.traverse(node => originals.add(node.uuid))
  copy.traverse(node => assert.equal(originals.has(node.uuid), false))
  snapshot.children[0].padding[0] = 42
  copy.children[0].padding[1] = 8
  assert.deepEqual(root.padding, [7, 1])
})

test('empty Boxes skip the canvas path even when they still contain an empty group', () => {
  const starts = []
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    beginPath() {}, moveTo(x, y) { starts.push([x, y]) }, lineTo() {}, arcTo() {}, closePath() {}
  }
  const box = new Box({ padding: [4, 2] })
  box.drawShape(ctx)
  box.add(new Group())
  box.drawShape(ctx)
  assert.deepEqual(starts, [])
  box.add(new Rect({ width: 10, height: 8 }))
  box.drawShape(ctx)
  // The child starts at (0, 0), so its frame begins at minus half the padding.
  assert.deepEqual(starts, [[-2, -1]])
  assert.deepEqual(edges(box), [-2, -1, 12, 9])
})

function labelPath(box) {
  const points = []
  const corners = []
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, fillText() {},
    beginPath() {}, moveTo(x, y) { points.push([x, y]) }, lineTo(x, y) { points.push([x, y]) },
    arcTo(x, y, _x, _y, radius) { corners.push([x, y, radius]) }, closePath() {}, fill() {}
  }
  box.drawShape(ctx)
  return { points, corners }
}

function closeArray(values, expected) {
  assert.equal(values.length, expected.length)
  values.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 1e-7, value + ' != ' + expected[i]))
}

test('a left-aligned label draws its offset local frame and limits the radius without changing design values', () => {
  const text = new Text({ text: 'ABCD', position: [8, 6], offset: [2, 3],
    style: { fontSize: 16, textAlign: 'left', textBaseline: 'top' } })
  const box = new Box({ position: [30, 60], padding: [20, 12], cornerRadius: 60 }).add(text)
  const { corners } = labelPath(box)
  assert.deepEqual(corners, [[60, 3, 14], [60, 31, 14], [0, 31, 14], [0, 3, 14]])
  assert.deepEqual(edges(box), [30, 63, 90, 91])
  assert.equal(box.isPointInGraph(new Vector2(81, 77)), box)
  assert.equal(box.isPointInGraph(new Vector2(31, 64)), false, 'outside the actual rounded corner')
  assert.equal(box.toJSON().cornerRadius, 60)
})

test('a rotated label uses the same local corners for paint, world bounds, picking and round trips', () => {
  const box = new Box({ position: [80, 90], padding: [12, 4], rotate: Math.PI / 4, hitChildren: false })
    .add(new Text({ text: 'QF-010', style: { fontSize: 16, textAlign: 'center', textBaseline: 'middle' } }))
  const local = (x, y) => new Vector2(x, y).applyMatrix3(box.worldMatrix)
  const corners = labelPath(box).corners
  closeArray(corners.flat(), [36, -10, 0, 36, 10, 0, -36, 10, 0, -36, -10, 0])
  assert.equal(box.isPointInGraph(local(35, 9)), box)
  assert.equal(box.isPointInGraph(local(0, 22)), false, 'empty part of the outer AABB')
  const halfExtent = 46 * Math.SQRT1_2
  closeArray(edges(box), [80 - halfExtent, 90 - halfExtent, 80 + halfExtent, 90 + halfExtent])
  const restored = Box.one(JSON.parse(JSON.stringify(box)))
  closeArray(labelPath(restored).corners.flat(), corners.flat())
  closeArray(edges(restored), edges(box))
})

test('mirrored scaled ancestors do not multiply padding or apply the label scale twice', () => {
  const label = new Box({ padding: [8, 12], position: [20, 10] })
    .add(new Text({ text: 'AB', style: { fontSize: 16, textAlign: 'left', textBaseline: 'top' } }))
  const parent = new Group({ rotate: Math.PI / 2, scale: [-2, 3] }).add(label)
  closeArray(labelPath(label).corners.flat(), [22, -2, 0, 22, 18, 0, -2, 18, 0, -2, -2, 0])
  closeArray(edges(parent), [-84, -84, -24, -36])
})
