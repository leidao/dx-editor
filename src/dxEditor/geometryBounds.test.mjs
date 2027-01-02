import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

globalThis.document = {
  createElement: () => ({
    getContext: () => ({
      font: '',
      measureText: text => ({ width: String(text).length * 10 })
    })
  })
}
globalThis.Image = class { src = '' }

let server
let Group
let Line
let Text
let Vector2
let alignRatio
let baselineRatio

function assertClose(actual, expected, epsilon = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

before(async () => {
  server = await createServer({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({ Group, Line, Text, Vector2, alignRatio, baselineRatio } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
})

after(async () => { await server?.close() })

test('shapes paint a full stroke by default and preserve explicit legacy paint orders', async () => {
  const { Rect, Ellipse } = await server.ssrLoadModule('/src/dxCanvas/index.ts')
  for (const Shape of [Rect, Ellipse]) {
    for (const order of [undefined, 0, 1]) {
      const style = { fillStyle: 'red', strokeStyle: 'blue' }
      if (order !== undefined) style.order = order
      const shape = new Shape({ width: 50, height: 30, style })
      const calls = []
      shape.drawShape({
        beginPath() {}, ellipse() {}, closePath() {},
        fill() { calls.push('fill') }, fillRect() { calls.push('fill') },
        stroke() { calls.push('stroke') }, strokeRect() { calls.push('stroke') }
      })
      assert.deepEqual(calls, order === 0 ? ['stroke', 'fill'] : ['fill', 'stroke'])
      assert.deepEqual(shape.toJSON().style, style)
    }
  }
})

test('temporary hover and selection paints do not create a permanent stroke on a fill-only shape', async () => {
  const { Rect } = await server.ssrLoadModule('/src/dxCanvas/index.ts')
  const shape = new Rect({ width: 80, height: 50, style: { fillStyle: '#fff' },
    hoverStyle: { strokeStyle: 'red', lineWidth: 8 }, selectStyle: { strokeStyle: 'blue' } })
  const calls = []
  const ctx = { beginPath() {}, fillRect() {}, strokeRect() { calls.push([this.strokeStyle, this.lineWidth]) } }
  for (const state of ['hoverEnter', 'select', 'none']) {
    shape.state = state
    shape.drawShape(ctx)
  }
  assert.deepEqual(calls, [['red', 8], ['blue', 1]])
})

test('selection font changes only the current paint and not the measured design height', () => {
  const label = new Text({ text: 'A', style: { fillStyle: 'red' }, selectStyle: { fontSize: 42 } })
  const height = label.size.y
  const ctx = { fillText() {} }
  label.state = 'select'
  label.drawShape(ctx)
  assert.match(ctx.font, /42px/)
  assert.equal(label.size.y, height)
  label.state = 'none'
  label.drawShape(ctx)
  assert.match(ctx.font, /12px/)
})

test('rotated polyline bounds contain every transformed endpoint and allow hit-testing near each endpoint', () => {
  const line = new Line({
    position: [20, 30],
    rotate: Math.PI / 4,
    points: [[0, 0], [100, 0], [100, 50]]
  })
  const scene = new Group()
  scene.camera = { zoom: 1 }
  scene.getPageByWorld = (x, y) => new Vector2(x, y)
  line.getScene = () => scene
  line.computeBoundsBox()

  const worldPoints = line.getPoints().map(([x, y]) => new Vector2(x, y).applyMatrix3(line.worldMatrix))
  for (const pt of worldPoints) {
    assert.ok(line.bounds.hitPoint(pt), `bounds should include transformed vertex (${pt.x}, ${pt.y})`)
    assert.equal(line.isPointInGraph(pt), line)
  }
  const pad = line.pickingBuffer / 2
  assertClose(line.bounds.minX, Math.min(...worldPoints.map(p => p.x)) - pad)
  assertClose(line.bounds.maxX, Math.max(...worldPoints.map(p => p.x)) + pad)
  assertClose(line.bounds.minY, Math.min(...worldPoints.map(p => p.y)) - pad)
  assertClose(line.bounds.maxY, Math.max(...worldPoints.map(p => p.y)) + pad)
})

test('flipped, scaled, and nested-group polylines compute valid ordered bounds', () => {
  const parent = new Group({ position: [50, 40], rotate: Math.PI / 2, scale: [-2, 1.5] })
  const line = new Line({
    position: [10, -5],
    scale: [1, -1],
    points: [[0, 0], [40, 0], [40, 20]]
  })
  parent.add(line)
  parent.computeBoundsBox(true)

  assert.ok(line.bounds.minX <= line.bounds.maxX)
  assert.ok(line.bounds.minY <= line.bounds.maxY)
  for (const [x, y] of line.getPoints()) {
    const world = new Vector2(x, y).applyMatrix3(line.worldMatrix)
    assert.ok(line.bounds.hitPoint(world), `nested bounds should include (${world.x}, ${world.y})`)
  }
  assert.ok(parent.bounds.minX <= line.bounds.minX && parent.bounds.maxX >= line.bounds.maxX)
  assert.ok(parent.bounds.minY <= line.bounds.minY && parent.bounds.maxY >= line.bounds.maxY)

  const empty = new Line({ points: [] })
  empty.computeBoundsBox()
  assert.equal(Number.isNaN(empty.bounds.minX), false)
  assert.equal(Number.isNaN(empty.bounds.maxX), false)
})

test('text with default and non-zero offset applies offset once, matching drawShape and worldMatrix', () => {
  const zeroOffset = new Text({
    position: [10, 20],
    text: 'ABCD',
    style: { fontSize: 12, textAlign: 'left', textBaseline: 'top' }
  })
  zeroOffset.computeBoundsBox()
  assertClose(zeroOffset.bounds.minX, 10)
  assertClose(zeroOffset.bounds.maxX, 50)
  assertClose(zeroOffset.bounds.minY, 20)
  assertClose(zeroOffset.bounds.maxY, 32)

  const withOffset = new Text({
    position: [10, 20],
    offset: [25, -10],
    text: 'ABCD',
    style: { fontSize: 12, textAlign: 'left', textBaseline: 'top' }
  })
  withOffset.computeBoundsBox()
  // drawShape draws at position + offset = (35, 10), size = (40, 12)
  assertClose(withOffset.bounds.minX, 35)
  assertClose(withOffset.bounds.maxX, 75)
  assertClose(withOffset.bounds.minY, 10)
  assertClose(withOffset.bounds.maxY, 22)
  assert.equal(withOffset.isPointInGraph(new Vector2(40, 15)), withOffset)
  assert.equal(withOffset.isPointInGraph(new Vector2(80, 15)), false)
})

test('centered, rotated, scaled, flipped, and nested text bounds wrap all four corners', () => {
  const parent = new Group({ position: [100, 80], rotate: Math.PI / 6, scale: [1.5, -1] })
  const text = new Text({
    position: [10, 20],
    offset: [6, -4],
    rotate: Math.PI / 4,
    scale: [-1, 2],
    text: 'QF-101',
    style: { fontSize: 16, textAlign: 'center', textBaseline: 'middle' }
  })
  parent.add(text)
  parent.computeBoundsBox(true)

  const { x: w, y: h } = text.size
  const x0 = w * alignRatio.center
  const y0 = h * baselineRatio.middle
  const corners = [
    new Vector2(x0, y0),
    new Vector2(x0 + w, y0),
    new Vector2(x0, y0 + h),
    new Vector2(x0 + w, y0 + h),
  ].map(corner => corner.applyMatrix3(text.worldMatrix))

  assertClose(text.bounds.minX, Math.min(...corners.map(c => c.x)))
  assertClose(text.bounds.maxX, Math.max(...corners.map(c => c.x)))
  assertClose(text.bounds.minY, Math.min(...corners.map(c => c.y)))
  assertClose(text.bounds.maxY, Math.max(...corners.map(c => c.y)))

  const centerWorld = new Vector2(0, 0).applyMatrix3(text.worldMatrix)
  assert.equal(text.isPointInGraph(centerWorld), text)
  // Corner of the AABB far outside the rotated text box should not hit
  const outsideCorner = new Vector2(text.bounds.minX, text.bounds.minY)
  assert.equal(text.isPointInGraph(outsideCorner), false)
})
