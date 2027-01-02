import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const container = {
  clientWidth: 1200, clientHeight: 720, appendChild() {},
  getBoundingClientRect: () => ({ left: 0, top: 0 })
}
globalThis.document = { createElement: () => ({ ...container, style: {}, getContext: () => ({}) }) }
globalThis.window = { devicePixelRatio: 2, addEventListener() {} }
globalThis.getComputedStyle = () => ({ position: 'relative' })
globalThis.Image = class {}

let server, Camera, EventDispatcher, Group, Img, Line, OrbitEvent, Scene
let Selector, SelectionLayer, LineVertexEditor, DragEvent, EditorEvent

before(async () => {
  server = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  ;({ Camera, EventDispatcher, Group, Img, Line, OrbitEvent, Scene } = await server.ssrLoadModule('/src/dxCanvas/index.ts'))
  ;({ default: Selector } = await server.ssrLoadModule('/src/dxEditor/selector/index.ts'))
  ;({ SelectionLayer } = await server.ssrLoadModule('/src/dxEditor/selector/selectionLayer.ts'))
  ;({ default: LineVertexEditor } = await server.ssrLoadModule('/src/dxEditor/lineVertexEditor.ts'))
  ;({ DragEvent, EditorEvent } = await server.ssrLoadModule('/src/dxEditor/event/index.ts'))
})
after(async () => { await server?.close() })

function setup(...items) {
  const camera = new Camera()
  const sky = new Scene({ container, camera })
  const tree = new Scene({ container, camera }).add(...items)
  sky.render = tree.render = () => {}
  const editor = Object.assign(new EventDispatcher(), {
    camera, sky, tree, orbitControler: new EventDispatcher(), cursor: { setCursor() {} }, render() {}
  })
  editor.selector = new Selector(editor)
  sky.add(new SelectionLayer(editor))
  editor.vertexEditor = new LineVertexEditor(editor)
  return editor
}

// Record CSS-space paths on the overlay, before the canvas applies its device pixel ratio.
function draw(sky) {
  const dots = []
  sky.ctx = {
    save() {}, restore() {}, clearRect() {}, scale() {}, translate() {}, rotate() {},
    beginPath() {}, closePath() {}, stroke() {}, fill() {},
    arc(x, y, r) { dots.push([x, y, r, this.fillStyle, this.strokeStyle, this.lineWidth]) },
    ellipse(x, y, rx) { this.arc(x, y, rx) }
  }
  sky.drawFrame()
  return dots
}

const pointer = (clientX, clientY) => ({ origin: { clientX, clientY } })
const blue = (x, y) => [x, y, 5, '#1687ff', '#fff', 2]
const red = (x, y) => [x, y, 4, 'rgb(255,5,5)', '#fff', 2]

test('locating a nested endpoint centers its world position without editing or copying the line', () => {
  const line = new Line({ position: [10, 4], points: [[0, 0], [4000, 8]], userData: { role: 'wire' } })
  const group = new Group({ position: [400, 200], scale: [-2, 1], rotate: Math.PI / 2 }).add(line)
  const { tree, sky, selector, vertexEditor, camera } = setup(group)
  selector.select(line)
  const before = line.toJSON()
  const end = line.pointAt(1).applyMatrix3(line.worldMatrix)
  const getPoints = line.getPoints
  line.getPoints = () => assert.fail('locating an endpoint should not clone every vertex')
  vertexEditor.focusEndpoint('end')
  const page = tree.getPageByWorld(end.x, end.y)
  assert.ok(Math.abs(page.x - 600) < 1e-8 && Math.abs(page.y - 360) < 1e-8)
  assert.deepEqual(draw(sky).map(dot => dot[2]), [5, 10])
  camera.position.x += 60
  assert.ok(Math.abs(draw(sky).at(-1)[0] - 540) < 1e-8)
  line.getPoints = getPoints
  assert.deepEqual(line.toJSON(), before)
  selector.cancel()
  selector.select(line)
  assert.equal(vertexEditor.focusedEnd, undefined)
  assert.deepEqual(draw(sky).map(dot => dot[2]), [5])
})

test('coincident handles prioritize the endpoint being inspected and allow cancellation', () => {
  const line = new Line({ points: [[100, 90], [200, 90], [100, 90]], userData: { role: 'wire' } })
  const editor = setup(line)
  const { vertexEditor, selector } = editor
  selector.select(line)
  for (const [end, changed] of [['start', 0], ['end', 2]]) {
    vertexEditor.focusEndpoint(end)
    assert.equal(vertexEditor.capture(pointer(600, 360)), true)
    editor.dispatchEvent(DragEvent.START, pointer(600, 408))
    assert.notEqual(line.getPoints()[changed][1], 90)
    assert.equal(line.getPoints()[2 - changed][1], 90)
    vertexEditor.cancel()
    assert.deepEqual(line.getPoints(), [[100, 90], [200, 90], [100, 90]])
  }
})

test('nearby handles move the closest point, even beside the located terminal', () => {
  const line = new Line({ points: [[0, 0], [3, 0], [6, 0], [120, 0]], userData: { role: 'wire' } })
  const editor = setup(line)
  const { selector, vertexEditor } = editor
  selector.select(line)
  vertexEditor.focusEndpoint('start')
  for (const [x, index] of [[600, 0], [605, 1]]) {
    assert.equal(vertexEditor.capture(pointer(x, 360)), true)
    editor.dispatchEvent(DragEvent.START, pointer(x, 392))
    assert.equal(line.getPoints()[index][1], 20)
    vertexEditor.cancel()
  }
})

test('misses, dragging and changing a coordinate do not clone a long wire beyond the cancel snapshot', () => {
  const line = new Line({ points: Array.from({ length: 1000 }, (_, i) => [10 * i, 20]) })
  const editor = setup(line)
  const { selector, vertexEditor } = editor
  selector.select(line)
  let copies = 0
  const copy = line.getPoints.bind(line)
  line.getPoints = () => { copies++; return copy() }
  assert.equal(vertexEditor.capture(pointer(50, 70)), false)
  assert.equal(copies, 0)
  assert.equal(vertexEditor.capture(pointer(50, 20)), true)
  for (const y of [70, 80, 90]) editor.dispatchEvent(DragEvent.DRAG, pointer(50, y))
  assert.equal(line.pointAt(5).y, 90)
  assert.equal(copies, 1)
  vertexEditor.cancel()
  assert.equal(line.pointAt(5).y, 20)
  vertexEditor.changeCoordinate(5, 'x', 55)
  assert.equal(line.pointAt(5).x, 55)
  assert.equal(copies, 1)
})

test('5000 vertices share one overlay and redraw without copying the line or sorting sky', () => {
  const points = Array.from({ length: 5000 }, (_, i) => [6 + i % 100 * 12, 6 + Math.floor(i / 100) * 12])
  const line = new Line({ points })
  const { selector, sky, camera, orbitControler } = setup(line)
  let sorts = 0, copies = 0
  const sort = sky.sort.bind(sky)
  const getPoints = line.getPoints.bind(line)
  sky.sort = () => { sorts++; sort() }
  line.getPoints = () => { copies++; return getPoints() }
  selector.select(line)
  assert.equal(sky.children.length, 1)
  assert.deepEqual(draw(sky), points.map(([x, y]) => blue(x, y)))

  camera.zoom = 2
  camera.position.set(1200, 720)
  orbitControler.dispatchEvent(OrbitEvent.CHANGE, new OrbitEvent('wheel'))
  const visible = points.filter(([x, y]) => x >= 600 && y >= 360)
  assert.deepEqual(draw(sky), visible.map(([x, y]) => blue(x * 2 - 1200, y * 2 - 720)))
  selector.cancel()
  assert.deepEqual(draw(sky), [])
  assert.equal(sorts, 0)
  assert.equal(copies, 0)
})

test('viewport clipping keeps partial circles and their white borders on every edge', () => {
  const edges = [[-5.5, 20], [1205.5, 20], [30, -5.5], [30, 725.5]]
  const outside = [[-7, 20], [1207, 20], [30, -7], [30, 727]]
  const line = new Line({ points: [...edges, ...outside].map(([x, y]) => [x / 2, y / 2]) })
  const { selector, sky, camera } = setup(line)
  camera.zoom = 2
  selector.select(line)
  assert.deepEqual(draw(sky), edges.map(([x, y]) => blue(x, y)))
  selector.hittable = false
  assert.deepEqual(draw(sky), [])
})

test('picking the first of 1000 handles and moving it reuses the world transform', () => {
  class MeasuredLine extends Line {
    reads = 0
    get worldMatrix() { this.reads++; return super.worldMatrix }
  }
  const line = new MeasuredLine({ points: Array.from({ length: 1000 }, (_, i) => [10 * i, 20]) })
  const editor = setup(line)
  editor.selector.select(line)
  line.reads = 0
  assert.equal(editor.vertexEditor.capture(pointer(0, 20)), true)
  assert.equal(line.reads, 1)
  line.reads = 0
  editor.dispatchEvent(DragEvent.START, pointer(0, 40))
  draw(editor.sky)
  // Inverse transform, bounds, world-point cache and overlay projection.
  assert.ok(line.reads <= 4)
  assert.deepEqual(line.userData._points.at(-1), { x: 9990, y: 20 })
  editor.vertexEditor.cancel()
})

test('rotated, mirrored busbar keeps overlapping handles, last-point priority and cancel', () => {
  const line = new Line({ points: [[2, 0], [10, 20], [10, 20]], position: [5, 4],
    rotate: Math.PI / 2, userData: { role: 'busbar' } })
  const parent = new Group({ position: [100, 30], scale: [-2, 1] }).add(line)
  const editor = setup(parent)
  const { camera, selector, vertexEditor, sky } = editor
  const original = line.toJSON()
  camera.zoom = 2
  camera.position.set(10, 8)
  selector.select(line)
  const dots = [blue(170, 64), blue(250, 80), blue(250, 80)]
  assert.deepEqual(draw(sky), dots)
  assert.equal(vertexEditor.capture(pointer(259, 80)), false)
  assert.equal(vertexEditor.capture(pointer(258, 80)), true)
  editor.dispatchEvent(DragEvent.START, pointer(290, 112))
  assert.deepEqual(line.getPoints().slice(0, 2), original.points.slice(0, 2))
  assert.notDeepEqual(line.getPoints()[2], original.points[2])
  vertexEditor.cancel()
  assert.deepEqual(line.toJSON(), original)
  assert.deepEqual(draw(sky), dots)
})

test('cancelling a drag snapped to the unchanged port removes the red marker without an edit', () => {
  const device = new Img({ size: [20, 20], userData: { ellipseData: [{ x: 10, y: 10 }] } })
  const start = { targetId: device.uuid, portIndex: 0 }
  const line = new Line({ points: [[10, 10], [100, 50]], userData: { role: 'wire', connections: { start } } })
  const editor = setup(device, line)
  const { selector, sky, vertexEditor } = editor
  let updates = 0
  editor.addEventListener(EditorEvent.UPDATE, () => updates++)
  selector.select(line)
  assert.equal(vertexEditor.capture(pointer(10, 10)), true)
  editor.dispatchEvent(DragEvent.START, pointer(14, 10))
  assert.equal(draw(sky).at(-1)[3], 'rgb(255,5,5)')
  vertexEditor.cancel()
  assert.deepEqual(draw(sky).map(dot => dot[3]), ['#1687ff', '#1687ff'])
  assert.deepEqual(line.userData.connections, { start })
  assert.equal(updates, 0)
})

test('wire endpoints and snap feedback share one screen size at minimum and maximum zoom', () => {
  const device = new Img({ size: [20, 20], userData: { ellipseData: [{ x: 10, y: 10 }] } })
  const line = new Line({ points: [[10, 10], [200, 50]], userData: { role: 'wire' } })
  const editor = setup(device, line)
  const { selector, sky, vertexEditor, camera } = editor
  selector.select(line)
  for (const zoom of [50, 0.3]) {
    camera.zoom = zoom
    camera.position.set(10 * zoom - 100, 10 * zoom - 200)
    assert.deepEqual(draw(sky)[0], blue(100, 200))
    assert.equal(vertexEditor.capture(pointer(100, 200)), true)
    editor.dispatchEvent(DragEvent.START, pointer(106, 200))
    assert.deepEqual(draw(sky).at(-1), red(100, 200))
    vertexEditor.cancel()
    assert.equal(draw(sky).some(dot => dot[3] === 'rgb(255,5,5)'), false)
  }
})

test('new wire snap indicator follows the camera without new mouse movement and leaves on tool exit', async () => {
  const { default: DrawWire } = await server.ssrLoadModule('/src/dxEditor/tools/drawWire.ts')
  const bar = new Line({ points: [[0, 10], [100, 10]], userData: { role: 'busbar' } })
  const editor = setup(bar)
  editor.guideline = {}
  const tool = new DrawWire(editor)
  tool.active()
  tool.onMove(pointer(20, 12))
  assert.deepEqual(draw(editor.sky), [red(20, 10)])
  editor.camera.zoom = 50
  assert.deepEqual(draw(editor.sky), [red(1000, 500)])
  tool.onMove(pointer(1000, 509))
  assert.deepEqual(draw(editor.sky), [])
  tool.onMove(pointer(1000, 507))
  assert.deepEqual(draw(editor.sky), [red(1000, 500)])
  tool.inactive()
  assert.deepEqual(draw(editor.sky), [])
})
