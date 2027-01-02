import assert from 'node:assert/strict'
import fs from 'node:fs'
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
let createSymbol
let parseSvgTransform
let ToolAddPic
let ToolDrawWire
let ToolDrawBusbar
let LineVertexEditor
let EditorEvent
let findWirePort
let getLineRole
let syncWireConnections
let remapWireConnections

/** Minimal XML DOM for testing real SVG files in Node without extra dependencies. */
function parseMiniSvg(xml) {
  const root = { tag: '#document', attrs: new Map(), children: [], parentElement: null }
  const stack = [root]
  const tagPattern = /<(\/?)([a-zA-Z0-9:_-]+)([^>]*?)(\/?)>/g
  let match
  while ((match = tagPattern.exec(xml)) !== null) {
    const [, closing, tag, attrText, selfClose] = match
    if (closing) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs = new Map()
    const attrPattern = /([a-zA-Z0-9:_-]+)="([^"]*)"/g
    let attrMatch
    while ((attrMatch = attrPattern.exec(attrText)) !== null) {
      attrs.set(attrMatch[1], attrMatch[2])
    }
    const parent = stack[stack.length - 1]
    const node = {
      tag,
      attrs,
      children: [],
      parentElement: parent === root ? null : parent,
      getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null },
      setAttribute(name, value) { this.attrs.set(name, String(value)) },
    }
    parent.children.push(node)
    if (!selfClose) stack.push(node)
  }

  function collect(node, predicate, out) {
    for (const child of node.children) {
      if (predicate(child)) out.push(child)
      collect(child, predicate, out)
    }
  }

  return {
    root,
    querySelectorAll(selector) {
      const results = []
      if (selector === 'svg') {
        collect(root, n => n.tag === 'svg', results)
      } else if (selector.includes('ellipse')) {
        collect(root, n => n.tag === 'ellipse' && /^#4f4f4f$/i.test(n.getAttribute('fill') || ''), results)
      }
      return results
    }
  }
}

function serializeMiniSvg(doc) {
  function write(node) {
    const attrs = [...node.attrs.entries()].map(([k, v]) => ` ${k}="${v}"`).join('')
    if (node.children.length === 0) return `<${node.tag}${attrs}/>`
    return `<${node.tag}${attrs}>${node.children.map(write).join('')}</${node.tag}>`
  }
  return doc.root.children.map(write).join('')
}

function withSvgMocks(t, files) {
  const originalXHR = globalThis.XMLHttpRequest
  const originalParser = globalThis.DOMParser
  const originalSerializer = globalThis.XMLSerializer
  t.after(() => {
    globalThis.XMLHttpRequest = originalXHR
    globalThis.DOMParser = originalParser
    globalThis.XMLSerializer = originalSerializer
  })
  globalThis.XMLHttpRequest = class {
    status = 200
    statusText = 'OK'
    responseText = ''
    open(_method, url) { this._url = url }
    send() {
      if (Object.hasOwn(files, this._url)) {
        this.responseText = files[this._url]
        queueMicrotask(() => this.onload?.())
      } else {
        this.status = 404
        this.statusText = 'Not Found'
        queueMicrotask(() => this.onload?.())
      }
    }
  }
  globalThis.DOMParser = class {
    parseFromString(text) { return parseMiniSvg(text) }
  }
  globalThis.XMLSerializer = class {
    serializeToString(doc) { return serializeMiniSvg(doc) }
  }
}

function assertClose(actual, expected, epsilon = 1e-4) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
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
    { createSymbol, parseSvgTransform },
    { default: ToolAddPic },
    { default: ToolDrawWire },
    { default: ToolDrawBusbar },
    { default: LineVertexEditor },
    { EditorEvent },
    { findWirePort, getLineRole, syncWireConnections, remapWireConnections },
  ] = await Promise.all([
    server.ssrLoadModule('/src/dxCanvas/index.ts'),
    server.ssrLoadModule('/src/dxEditor/symbol.ts'),
    server.ssrLoadModule('/src/dxEditor/tools/addPic.ts'),
    server.ssrLoadModule('/src/dxEditor/tools/drawWire.ts'),
    server.ssrLoadModule('/src/dxEditor/tools/drawBusbar.ts'),
    server.ssrLoadModule('/src/dxEditor/lineVertexEditor.ts'),
    server.ssrLoadModule('/src/dxEditor/event/editorEvent.ts'),
    server.ssrLoadModule('/src/dxEditor/wireConnections.ts'),
  ])
})

after(async () => { await server?.close() })

test('createSymbol accurately converts ancestor transforms on built-in SVGs (两卷变, 三卷变, 断路器2)', async t => {
  const modsDir = path.resolve('src/dxEditor/components/leftPanel/metafile/imgs/mods')
  withSvgMocks(t, {
    'two.svg': fs.readFileSync(path.join(modsDir, '两卷变.svg'), 'utf8'),
    'three.svg': fs.readFileSync(path.join(modsDir, '三卷变.svg'), 'utf8'),
    'breaker2.svg': fs.readFileSync(path.join(modsDir, '断路器2.svg'), 'utf8'),
  })

  const two = await createSymbol('two.svg', '两卷变')
  assert.equal(two.name, '两卷变')
  assert.deepEqual(two.userData.portSize, [70, 90])
  assert.equal(two.userData.ellipseData.length, 2)
  assertClose(two.userData.ellipseData[0].x, 40)
  assertClose(two.userData.ellipseData[0].y, 5)
  assertClose(two.userData.ellipseData[1].x, 40)
  assertClose(two.userData.ellipseData[1].y, 86)

  const three = await createSymbol('three.svg', '三卷变')
  assert.equal(three.name, '三卷变')
  assert.deepEqual(three.userData.portSize, [90, 90])
  assert.equal(three.userData.ellipseData.length, 3)
  assertClose(three.userData.ellipseData[0].x, 60)
  assertClose(three.userData.ellipseData[0].y, 5)
  assertClose(three.userData.ellipseData[1].x, 10)
  assertClose(three.userData.ellipseData[1].y, 45)
  assertClose(three.userData.ellipseData[2].x, 60)
  assertClose(three.userData.ellipseData[2].y, 86)

  const breaker2 = await createSymbol('breaker2.svg', '断路器2')
  assert.equal(breaker2.name, '断路器2')
  assert.equal(breaker2.userData.ellipseData.length, 2)
  assertClose(breaker2.userData.ellipseData[0].x, 10.0001626)
  assertClose(breaker2.userData.ellipseData[0].y, 65.0000916)
  assertClose(breaker2.userData.ellipseData[1].x, 10.0001626)
  assertClose(breaker2.userData.ellipseData[1].y, 5)
})

test('createSymbol converts viewBox offsets, scaling, and nested transforms', async t => {
  const customSvg = `<svg width="100" height="50" viewBox="10 20 50 50" preserveAspectRatio="none">
    <g transform="translate(10, 20)">
      <g transform="scale(2, 1) rotate(90, 5, 5)">
        <ellipse cx="10" cy="5" rx="2" ry="2" fill="#4F4F4F"/>
      </g>
    </g>
  </svg>`
  withSvgMocks(t, { 'custom.svg': customSvg })

  // rotate(90, 5, 5) maps (10, 5) -> (5, 10)
  // scale(2, 1) maps (5, 10) -> (10, 10)
  // translate(10, 20) maps (10, 10) -> (20, 30)
  // viewBox(10, 20, 50, 50) -> size(100, 50) with none: x=(20-10)*2=20, y=(30-20)*1=10
  const symbol = await createSymbol('custom.svg')
  assert.equal(symbol.name, '图片')
  assert.deepEqual(symbol.userData.portSize, [100, 50])
  assert.equal(symbol.userData.ellipseData.length, 1)
  assertClose(symbol.userData.ellipseData[0].x, 20)
  assertClose(symbol.userData.ellipseData[0].y, 10)
  assert.equal(parseSvgTransform('translate(5, 10)')[4], 5)
})

test('ToolAddPic.active accepts both legacy src string and { src, name }', async t => {
  const simpleSvg = '<svg width="40" height="40" viewBox="0 0 40 40"><ellipse cx="20" cy="5" rx="3" ry="3" fill="#4F4F4F"/></svg>'
  withSvgMocks(t, { 'a.svg': simpleSvg, 'b.svg': simpleSvg })

  const makeEditor = () => {
    const sky = new Group()
    sky.render = () => {}
    const tree = new Group()
    tree.render = () => {}
    return {
      sky, tree,
      selector: { hittable: true },
      guideline: { visible: false },
      tool: { setActiveTool() {} },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
    }
  }

  const editor1 = makeEditor()
  const tool1 = new ToolAddPic(editor1)
  tool1.active('a.svg')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(tool1.image?.name, '图片')
  assert.deepEqual(tool1.image?.userData.ellipseData, [{ x: 20, y: 5 }])
  assert.deepEqual(tool1.image?.userData.portSize, [40, 40])

  const editor2 = makeEditor()
  const tool2 = new ToolAddPic(editor2)
  tool2.active({ src: 'b.svg', name: '断路器QF1' })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(tool2.image?.name, '断路器QF1')
  assert.deepEqual(tool2.image?.userData.ellipseData, [{ x: 20, y: 5 }])
})

test('ToolDrawBusbar and ToolDrawWire assign userData.role and support manual bends to busbar', () => {
  const tree = new Group()
  tree.render = () => {}
  tree.getWorldByClient = (x, y) => new Vector2(x, y)
  tree.getWorldLenByPage = x => new Vector2(x, x)
  const sky = new Group()
  sky.render = () => {}
  const events = []
  const editor = { tree, sky, dispatchEvent(type) { events.push(type) } }

  const busbarTool = new ToolDrawBusbar(editor)
  busbarTool.onTap({ origin: { clientX: 0, clientY: 100 } })
  busbarTool.onMove({ origin: { clientX: 200, clientY: 100 } })
  busbarTool.onTap({ origin: { clientX: 200, clientY: 100 } })
  const busbar = tree.children.find(item => item instanceof Line)
  assert.equal(busbar.userData.role, 'busbar')
  assert.equal(getLineRole(busbar), 'busbar')

  // Renaming busbar preserves its role
  busbar.name = '10kV I段母线'
  assert.equal(getLineRole(busbar), 'busbar')
  // Legacy busbar without role falls back to default name
  const legacyBusbar = new Line({ name: '母线', points: [[0, 0], [50, 0]] })
  assert.equal(getLineRole(legacyBusbar), 'busbar')

  const device = new Img({ position: [20, 10], size: [20, 20], userData: { ellipseData: [{ x: 10, y: 20 }] } })
  tree.add(device)

  // Draw wire from device port (30, 30), add manual intermediate bend at (80, 60), then snap to busbar at (80, 100)
  const wireTool = new ToolDrawWire(editor)
  wireTool.onTap({ origin: { clientX: 30, clientY: 30 } })
  wireTool.onMove({ origin: { clientX: 80, clientY: 60 } })
  wireTool.onTap({ origin: { clientX: 80, clientY: 60 } })
  assert.ok(wireTool.wire, 'manual intermediate bend should keep wire drawing active')
  wireTool.onMove({ origin: { clientX: 80, clientY: 98 } })
  wireTool.onTap({ origin: { clientX: 80, clientY: 98 } })
  assert.equal(wireTool.wire, null)

  const wire = tree.children.filter(item => item instanceof Line).at(-1)
  assert.equal(wire.userData.role, 'wire')
  assert.equal(getLineRole(wire), 'wire')
  assert.deepEqual(wire.userData.connections.start, { targetId: device.uuid, portIndex: 0 })
  assert.equal(wire.userData.connections.end.targetId, busbar.uuid)
  assert.equal(wire.userData.connections.end.segmentIndex, 0)
  assertClose(wire.userData.connections.end.ratio, 0.4)
  assert.ok(wire.getPoints().length >= 3, 'manual intermediate bends should be preserved')

  // Move busbar and verify connected wire endpoint follows while middle vertices remain intact
  const middleBefore = wire.getPoints().slice(1, -1)
  busbar.position.set(20, 140)
  syncWireConnections(tree)
  const ptsAfter = wire.getPoints()
  assert.deepEqual(ptsAfter.slice(1, -1), middleBefore)
  const endWorld = new Vector2(...ptsAfter.at(-1)).applyMatrix3(wire.worldMatrix)
  assertClose(endWorld.x, 100)
  assertClose(endWorld.y, 140)
})

test('LineVertexEditor snaps wire endpoints to ports/busbars, detaches on drag away, and forbids self-connection', () => {
  const tree = new Group()
  tree.render = () => {}
  tree.getPageByClient = (x, y) => new Vector2(x, y)
  tree.getPageByWorld = (x, y) => new Vector2(x, y)
  tree.getWorldByClient = (x, y) => new Vector2(x, y)
  tree.getWorldLenByPage = x => new Vector2(x, x)
  const sky = new Group()
  sky.render = () => {}

  const busbar = new Line({
    position: [0, 100],
    points: [[0, 0], [100, 0]],
    userData: { role: 'busbar' }
  })
  const image = new Img({
    position: [0, 0],
    size: [20, 20],
    userData: { ellipseData: [{ x: 10, y: 10 }], portSize: [20, 20] }
  })
  const wire = new Line({
    position: [0, 0],
    points: [[40, 20], [40, 60], [50, 80]],
    userData: { role: 'wire', connections: {} }
  })
  tree.add(busbar, image, wire)

  let selected = wire
  const events = []
  const editor = {
    tree,
    sky,
    camera: { zoom: 1 },
    selector: {
      get single() { return true },
      get element() { return selected }
    },
    orbitControler: { addEventListener() {}, removeEventListener() {} },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent(type) { events.push(type) },
    render() {}
  }

  const vertices = new LineVertexEditor(editor)

  // 1. Drag wire start (40, 20) onto image port (10, 10)
  assert.equal(vertices.capture({ origin: { clientX: 40, clientY: 20 } }), true)
  vertices.onDragStart({ origin: { clientX: 12, clientY: 11 } })
  vertices.onDragEnd({ origin: { clientX: 12, clientY: 11 } })
  assert.deepEqual(wire.userData.connections.start, { targetId: image.uuid, portIndex: 0 })
  assert.deepEqual(wire.getPoints()[0], [10, 10])

  // 2. Drag wire end (50, 80) onto busbar segment (50, 100)
  assert.equal(vertices.capture({ origin: { clientX: 50, clientY: 80 } }), true)
  vertices.onDragStart({ origin: { clientX: 50, clientY: 98 } })
  vertices.onDragEnd({ origin: { clientX: 50, clientY: 98 } })
  assert.equal(wire.userData.connections.end.targetId, busbar.uuid)
  assert.equal(wire.userData.connections.end.segmentIndex, 0)
  assertClose(wire.userData.connections.end.ratio, 0.5)
  assert.deepEqual(wire.getPoints()[2], [50, 100])

  // 3. Drag intermediate vertex (40, 60) -> keeps both endpoint connections
  assert.equal(vertices.capture({ origin: { clientX: 40, clientY: 60 } }), true)
  vertices.onDragStart({ origin: { clientX: 60, clientY: 60 } })
  vertices.onDragEnd({ origin: { clientX: 60, clientY: 60 } })
  assert.deepEqual(wire.getPoints()[1], [60, 60])
  assert.equal(wire.userData.connections.start.targetId, image.uuid)
  assert.equal(wire.userData.connections.end.targetId, busbar.uuid)

  // 4. Drag busbar endpoint (100, 100) -> (200, 100): wire follows and busbar does NOT self-connect
  selected = busbar
  assert.equal(vertices.capture({ origin: { clientX: 100, clientY: 100 } }), true)
  vertices.onDragStart({ origin: { clientX: 200, clientY: 100 } })
  vertices.onDragEnd({ origin: { clientX: 200, clientY: 100 } })
  assert.equal(busbar.userData.connections, undefined)
  assertClose(wire.getPoints()[2][0], 100)
  assertClose(wire.getPoints()[2][1], 100)

  // 5. Drag wire end away into open space -> detaches from busbar
  selected = wire
  assert.equal(vertices.capture({ origin: { clientX: 100, clientY: 100 } }), true)
  vertices.onDragStart({ origin: { clientX: 100, clientY: 150 } })
  vertices.onDragEnd({ origin: { clientX: 100, clientY: 150 } })
  assert.equal(wire.userData.connections.end, undefined)
  assert.deepEqual(wire.getPoints()[2], [100, 150])

  // 6. Self-connection guard in syncWireConnections and findWirePort
  assert.equal(findWirePort(tree, new Vector2(50, 100), 8, [busbar.uuid]), null)
  busbar.userData.connections = { start: { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.5 } }
  syncWireConnections(tree)
  assert.equal(busbar.userData.connections.start, undefined)

  assert.ok(events.includes(EditorEvent.UPDATE))
  vertices.destroy()
})

test('remapWireConnections remaps busbar and port links for co-copied objects and detaches external links', () => {
  const image = new Img({ position: [0, 0], size: [20, 20], userData: { ellipseData: [{ x: 10, y: 10 }] } })
  const busbar = new Line({ position: [0, 100], points: [[0, 0], [100, 0]], userData: { role: 'busbar' } })
  const wire = new Line({
    points: [[10, 10], [50, 10], [50, 100]],
    userData: {
      role: 'wire',
      connections: {
        start: { targetId: image.uuid, portIndex: 0 },
        end: { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.5 }
      }
    }
  })

  const originals = [image, busbar, wire]
  const copies = originals.map(item => item.clone())
  remapWireConnections(originals, copies)

  const [copyImage, copyBusbar, copyWire] = copies
  assert.deepEqual(copyWire.userData.connections, {
    start: { targetId: copyImage.uuid, portIndex: 0 },
    end: { targetId: copyBusbar.uuid, segmentIndex: 0, ratio: 0.5 }
  })

  const tree = new Group()
  tree.add(...originals, ...copies)
  copyBusbar.position.set(0, 150)
  syncWireConnections(tree)
  assert.deepEqual(copyWire.getPoints()[2], [50, 150])
  assert.deepEqual(copyWire.getPoints()[1], [50, 10])
  assert.deepEqual(wire.getPoints()[2], [50, 100])

  // Copying wire alone detaches both endpoints while keeping geometry
  const soloCopy = wire.clone()
  remapWireConnections([wire], [soloCopy])
  assert.deepEqual(soloCopy.userData.connections, {})
  assert.deepEqual(soloCopy.getPoints(), [[10, 10], [50, 10], [50, 100]])
})

test('a tap during asynchronous symbol decoding places it once at the original world location and respects cancellation', async t => {
  withSvgMocks(t, { 'a.svg': '<svg width="40" height="40"><rect width="20" height="20"/></svg>' })
  const tree = new Group()
  const sky = new Group()
  let pan = 0
  tree.getWorldByClient = (x, y) => new Vector2(x + pan, y)
  sky.render = tree.render = () => {}
  const editor = {
    tree, sky, selector: {}, guideline: {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    tool: { setActiveTool() { tool.inactive() } }
  }
  const tool = new ToolAddPic(editor)
  tool.active('a.svg')
  tool.onTap({ origin: { clientX: 120, clientY: 80 } })
  pan = 5
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(tree.children.length, 1)
  assert.deepEqual(tree.children[0].position.toArray(), [100, 60])
  assert.equal(sky.children.length, 0)
  tool.active('a.svg')
  tool.onTap({ origin: { clientX: 210, clientY: 140 } })
  tool.inactive()
  tool.active('a.svg')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(tree.children.length, 1)
  assert.equal(sky.children.length, 1)
  tool.inactive()
})

test('bay placement finds only visible unlocked busbars, even directly under a port', () => {
  const tree = new Group()
  const parent = new Group()
  const busbar = new Line({ points: [[0, 0], [100, 0]], userData: { role: 'busbar' } })
  const device = new Img({ size: [100, 20], userData: { ellipseData: [{ x: 50, y: 1 }] } })
  parent.add(busbar)
  tree.add(device, parent)
  const point = new Vector2(50, 1)
  assert.equal(findWirePort(tree, point, 10).connection.targetId, device.uuid)
  const snap = () => findWirePort(tree, point, 10, undefined, 'busbar')
  assert.deepEqual(snap().connection, { targetId: busbar.uuid, segmentIndex: 0, ratio: 0.5 })
  parent.locked = true
  assert.equal(snap(), null)
  parent.locked = false
  busbar.visible = false
  assert.equal(snap(), null)
  busbar.visible = true
  point.y = 10
  assert.ok(snap())
  point.y = 11
  assert.equal(snap(), null)
})

test('screen-fixed top-level symbols and groups do not attract connections in world space', () => {
  const tree = new Group()
  const parent = new Group({ enableCamera: false })
  const bus = new Line({ points: [[0, 0], [100, 0]], userData: { role: 'busbar' } })
  const device = new Img({ enableCamera: false, size: [100, 20], userData: { ellipseData: [{ x: 50, y: 1 }] } })
  parent.add(bus)
  tree.add(parent, device)
  const point = new Vector2(50, 1)
  const snap = () => findWirePort(tree, point, 8)
  assert.equal(snap(), null)
  parent.enableCamera = true
  assert.equal(snap().connection.targetId, bus.uuid)
  device.enableCamera = true
  assert.equal(snap().connection.targetId, device.uuid)
})

test('a rotated endpoint includes the exact tolerance on both sides at different zoom levels', () => {
  const tree = new Group()
  const bus = new Line({ position: [155, 30], rotate: Math.PI / 2, points: [[0, 0], [270, 0]], userData: { role: 'busbar' } })
  tree.add(bus)
  for (const zoom of [0.3, 1, 2, 50]) {
    for (const sign of [-1, 1]) {
      const snap = dx => findWirePort(tree, new Vector2(155 + sign * dx / zoom, 300), 10 / zoom)
      assert.deepEqual(snap(10)?.connection, { targetId: bus.uuid, segmentIndex: 0, ratio: 1 })
      assert.equal(snap(10.001), null)
    }
  }
})
