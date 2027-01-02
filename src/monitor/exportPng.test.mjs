import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createServer } from 'vite'

let vite, exportPng, pngFrame, emptyProject, canvasTypes
const canvases = []
const images = []
const trace = []
let brokenImage, failedEncoding

// Only the browser surface is simulated. dxCanvas constructs and draws real objects.
function makeCanvas() {
  const transforms = []
  const context = {
    save() {}, restore() {}, beginPath() {}, rotate() {},
    scale(x, y) { transforms.push(['scale', x, y]) },
    translate(x, y) { transforms.push(['translate', x, y]) },
    moveTo() {}, lineTo() {}, closePath() {}, arcTo() {}, stroke() {}, fill() {}, strokeRect() {}, ellipse() {},
    fillRect(...args) { trace.push(['rect', this.fillStyle, ...args]) },
    fillText(text) { trace.push(['text', text]) },
    drawImage(image) { assert.ok(image.complete); trace.push(['image', image.src]) },
    measureText(text) {
      trace.push(['measure', text])
      return { width: text.length * 8, actualBoundingBoxLeft: 2, actualBoundingBoxRight: text.length * 8,
        actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 3 }
    }
  }
  const canvas = {
    width: 300, height: 150, transforms, getContext: () => context,
    toBlob(done, type) {
      trace.push(['encode', this.width, this.height])
      done(failedEncoding ? null : new Blob(['png'], { type }))
    }
  }
  canvases.push(canvas)
  return canvas
}

before(async () => {
  globalThis.document = { createElement: makeCanvas }
  globalThis.Image = class {
    set src(value) {
      images.push(this)
      this.url = value
      queueMicrotask(() => {
        this.complete = true
        this.naturalWidth = brokenImage ? 0 : 10
        if (brokenImage) this.onerror?.()
        else this.onload?.()
      })
    }
    get src() { return this.url }
    removeAttribute(name) { if (name === 'src') this.url = undefined }
  }
  // Vite is used only as the repository's TS loader, with no listening port or file watcher.
  vite = await createServer({
    configFile: false, logLevel: 'silent', appType: 'custom',
    resolve: { alias: { '@dx/canvas/schema': path.resolve('src/dxCanvas/schema.ts'), '@dx/canvas': path.resolve('src/dxCanvas/index.ts'), '@': path.resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  canvasTypes = await vite.ssrLoadModule('/src/dxCanvas/index.ts')
  ;({ emptyProject } = await vite.ssrLoadModule('/src/monitor/model.ts'))
  ;({ exportPng, pngFrame } = await vite.ssrLoadModule('/src/monitor/exportPng.ts'))
})
beforeEach(() => {
  canvases.length = images.length = trace.length = 0
  brokenImage = failedEncoding = false
  document.fonts = { ready: Promise.resolve(), check: () => true }
})
after(() => vite?.close())

const drawing = (...children) => ({ schemaVersion: 2, project: emptyProject(), children })
const rect = { uuid: 'rect', tag: 'Rect', width: 50, height: 30, position: [-1500, 4000], style: { fillStyle: '#123456' } }
const icon = {
  uuid: 'img', tag: 'Img', size: [10, 20], offset: [-4, 6],
  src: 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"/>')
}
const context = () => makeCanvas().getContext('2d')
function near(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`) }

test('crop handles negative axes, nested rotation, hidden subtrees and the default 2x margin', () => {
  const { Group, Rect } = canvasTypes
  const parent = new Group({ position: [130, -60], rotate: Math.PI / 2, scale: [-2, 3] })
  parent.add(new Rect({ ...rect, position: [5, 7] }))
  const hidden = new Group({ visible: false })
  hidden.add(new Rect(rect))
  const frame = pngFrame([parent, hidden], context())
  near(frame.left, 130 - (7 + 30) * 3 - 16)
  near(frame.top, -60 - (5 + 50) * 2 - 16)
  assert.equal(frame.width, (90 + 32) * 2)
  assert.equal(frame.height, (100 + 32) * 2)
})

test('rotated polyline includes each bend and the transformed stroke beyond its endpoints', () => {
  const { Line } = canvasTypes
  const line = new Line({ points: [[0, 0], [100, 0], [100, 100]], rotate: Math.PI / 4,
    style: { strokeStyle: '#000', lineWidth: 8, lineJoin: 'round', lineCap: 'round' } })
  const frame = pngFrame([line], context(), 1)
  assert.ok(frame.left <= -20 && frame.top <= -20)
  assert.ok(frame.left + frame.width >= 100 / Math.SQRT2 + 20)
  assert.ok(frame.top + frame.height >= 100 * Math.SQRT2 + 20)
})

test('rotation preserves the exact ellipse extents and includes the reflected image offset', () => {
  const { Img, Ellipse } = canvasTypes
  const ellipse = new Ellipse({ position: [-5, 6], scale: [2, 3], rotate: Math.PI / 4,
    width: 40, height: 20, style: { fillStyle: '#999' } })
  const frame = pngFrame([ellipse], context(), 1)
  const radius = Math.hypot(40, 30) / Math.SQRT2
  near(frame.left, -5 - radius - 16)
  near(frame.top, 6 - radius - 16)
  assert.equal(frame.width, Math.ceil(radius * 2 + 32))
  const image = new Img({ size: icon.size, offset: icon.offset, position: [30, 12], scale: [2, -3], rotate: Math.PI / 2 })
  const imageFrame = pngFrame([image], context(), 1)
  near(imageFrame.left, 32)
  near(imageFrame.top, -12)
  assert.equal(imageFrame.width, 92)
  assert.equal(imageFrame.height, 52)
})

test('text metrics include overhangs, baseline, line spacing and offset exactly once', () => {
  const { Text } = canvasTypes
  const text = new Text({ text: 'AB\nC', offset: [20, -5], style: { fontSize: 14, fillStyle: '#000' } })
  const frame = pngFrame([text], context(), 1)
  assert.deepEqual(frame, { left: 20 - 2 - 16, top: -5 + 1 - 7 - 7 - 16, width: 18 + 32, height: 24 + 32 })
})

test('default output is fitted to the drawing, not the viewport, and never mutates the input', async () => {
  const input = drawing(rect)
  const before = structuredClone(input)
  const png = await exportPng(input)
  assert.equal(png.type, 'image/png')
  assert.deepEqual(trace, [['rect', input.project.background, 0, 0, 164, 124],
    ['rect', '#123456', 0, 0, 50, 30], ['encode', 164, 124]])
  assert.deepEqual(input, before)
  assert.deepEqual(canvases.at(-1).transforms.slice(0, 3),
    [['scale', 2, 2], ['translate', 1516, -3984], ['translate', -1500, 4000]])
  assert.equal(canvases.at(-1).width, 0)
  assert.equal(canvases.at(-1).height, 0)
})

test('current view uses the physical canvas size and only projects camera-enabled roots', async () => {
  const viewport = { width: 962, height: 721, dpr: 1.5, x: -65, y: 18, zoom: 2.5 }
  const fixed = { ...rect, uuid: 'overlay', position: [12, 10], enableCamera: false }
  await exportPng(drawing(rect, fixed), { viewport })
  assert.deepEqual(trace[0], ['rect', '#ffffff', 0, 0, 962, 721])
  assert.deepEqual(trace.at(-1), ['encode', 962, 721])
  const transforms = canvases.at(-1).transforms
  assert.deepEqual(transforms.slice(0, 4), [
    ['scale', 1.5, 1.5], ['translate', 65, -18], ['scale', 2.5, 2.5], ['translate', -1500, 4000]
  ])
  assert.deepEqual(transforms.filter(([kind]) => kind === 'translate').at(-1), ['translate', 12, 10])
  assert.equal(transforms.filter(([kind, x]) => kind === 'scale' && x === 2.5).length, 1)
})

test('oversized viewport awaits consent before decoding images and scales the complete projection', async () => {
  const viewport = { width: 10000, height: 2000, dpr: 2, x: 1, y: -1, zoom: 3 }
  const input = drawing(icon)
  let fit
  await assert.rejects(exportPng(input, { viewport }), error => {
    assert.equal(error.width, viewport.width)
    assert.equal(error.height, viewport.height)
    fit = error.fit
    assert.ok(fit.scale > 0 && fit.scale < 1 && fit.width <= 8192)
    return true
  })
  assert.equal(images.length, 0)
  assert.equal(trace.length, 0)
  await exportPng(input, { viewport, scale: fit.scale })
  assert.deepEqual(trace.at(-1), ['encode', fit.width, fit.height])
  assert.deepEqual(canvases.at(-1).transforms.slice(0, 3), [
    ['scale', 2 * fit.scale, 2 * fit.scale], ['translate', -1, 1], ['scale', 3, 3]
  ])
})

test('a rotated label exports the offset padded background without applying its world size twice', () => {
  const { Box, Text } = canvasTypes
  const label = new Box({ padding: [20, 12], position: [100, 60], rotate: Math.PI / 2, style: { fillStyle: '#abcdef' } })
    .add(new Text({ text: 'ABCD', offset: [6, 4], style: { fontSize: 16, textAlign: 'left', textBaseline: 'top' } }))
  const frame = pngFrame([label], context(), 1)
  // Local x -4..48, y -2..26. Rotate once, translate, then add the 16px margin.
  near(frame.left, 58)
  near(frame.top, 40)
  assert.equal(frame.width, 60)
  assert.equal(frame.height, 84)
})

test('the complete station example draws all symbols and labels within a single bounded output', async () => {
  const { stationExample } = await vite.ssrLoadModule('/src/monitor/example.ts')
  const station = stationExample()
  await exportPng(station)
  const [, width, height] = trace.at(-1)
  assert.ok(width > 1700 && width < 2200 && height > 1050 && height < 1300)
  assert.equal(trace.filter(([kind]) => kind === 'image').length, station.children.filter(node => node.tag === 'Img').length)
  assert.equal(trace.filter(([kind]) => kind === 'text').length, station.children.filter(node => node.tag === 'Text').length)
})

test('waits for fonts, shares embedded images, skips hidden images and leaves transparency intact', async () => {
  let ready
  document.fonts.ready = new Promise(resolve => { ready = resolve })
  const input = drawing(icon, { ...icon, uuid: 'another' }, { ...icon, uuid: 'hidden', visible: false, src: icon.src + '%20' },
    { uuid: 'label', tag: 'Text', text: '配电室', style: { fillStyle: '#111' } })
  const result = exportPng(input, { scale: 1, background: 'transparent' })
  await Promise.resolve()
  assert.ok(!trace.some(([type]) => type === 'measure'))
  ready()
  await result
  assert.equal(images.length, 1)
  assert.equal(images[0].src, undefined)
  assert.equal(images[0].onload, null)
  assert.equal(images[0].onerror, null)
  assert.equal(trace.filter(([type]) => type === 'image').length, 2)
  assert.ok(trace.some(([type]) => type === 'text'))
  assert.ok(!trace.some(([type]) => type === 'rect'))
})

test('rejects an empty drawing, extreme size and invalid scale before loading resources or encoding', async () => {
  await assert.rejects(exportPng(drawing()), /空|可见/)
  await assert.rejects(exportPng(drawing({ ...rect, visible: false })), /空|可见/)
  for (const scale of [0, -1, NaN, Infinity]) await assert.rejects(exportPng(drawing(rect), { scale }), /倍率|比例/)
  await assert.rejects(exportPng(drawing({ ...rect, width: 9000 }, icon), { scale: 1 }), /尺寸|像素/)
  await assert.rejects(exportPng(drawing({ ...rect, width: 3000, height: 3000 })), /尺寸|像素/)
  await assert.rejects(exportPng(drawing(icon, { ...icon, uuid: 'bad', src: 'https://example.invalid/img' })), /外部/)
  assert.equal(images.length, 0)
  assert.deepEqual(trace, [])
})

test('image and encoding failures are reported in Chinese, with the canvas and image released', async () => {
  brokenImage = true
  await assert.rejects(exportPng(drawing(icon)), /图片/)
  assert.equal(images[0].src, undefined)
  assert.equal(canvases.at(-1).width, 0)
  failedEncoding = true
  await assert.rejects(exportPng(drawing(rect), { background: 'white', scale: 3 }), /编码|生成/)
  assert.match(trace[0][1], /^#f{3,6}$/i)
  assert.deepEqual(trace.at(-1), ['encode', 246, 186])
  assert.equal(canvases.at(-1).height, 0)
})

test('shadow offsets expand the frame in device pixels and an invalid blur cannot crop the shape', () => {
  const { Rect } = canvasTypes
  const node = new Rect({ ...rect, style: { ...rect.style, shadowColor: '#123456', shadowOffsetX: 40, shadowBlur: -20 } })
  const frame = pngFrame([node], context(), 2)
  assert.ok(frame.left <= -1500 - 16)
  assert.ok(frame.left + frame.width / 2 >= -1500 + 50 + 20 + 16)
  assert.ok(frame.height >= (30 + 32) * 2)
})

test('unavailable fonts fail before any image load or text measurement', async () => {
  document.fonts.check = () => false
  const label = { uuid: 'label', tag: 'Text', text: 'A', style: { fontFamily: 'Pending', fillStyle: '#111' } }
  await assert.rejects(exportPng(drawing(icon, label)), /字体/)
  assert.deepEqual(trace, [])
  assert.equal(images.length, 0)
  assert.equal(canvases.at(-1).height, 0)
})

test('a visible label keeps its layout when its text and nested image are hidden, without decoding the image', async () => {
  const box = {
    uuid: 'b', tag: 'Box', padding: [20, 10], style: { fillStyle: '#789' }, children: [
      { tag: 'Text', uuid: 'title', text: 'QF-1', visible: false, style: { fontSize: 20, fillStyle: '#000', textBaseline: 'top' } },
      { tag: 'Group', uuid: 'g', visible: false, children: [{ ...icon, offset: [40, 0] }] }
    ]
  }
  await exportPng(drawing(box), { background: 'transparent', scale: 1 })
  assert.deepEqual(trace.at(-1), ['encode', 50 + 20 + 32, 20 + 10 + 32])
  assert.equal(trace.some(([kind]) => kind === 'text' || kind === 'image'), false)
  assert.equal(images.length, 0)
  await assert.rejects(exportPng(drawing({ ...box, visible: false })), /没有可见/)
})

test('zero-alpha paints cannot enlarge the frame, including invisible strokes and shadows', () => {
  const { Rect } = canvasTypes
  for (const color of ['transparent', '#abc0', '#12ab3400', 'rgba(10, 20, 30, 0)', 'rgb(1 2 3 / 0%)', 'hsla(40, 100%, 50%, 0.0)']) {
    const hidden = new Rect({ width: 8000, height: 20, style: { fillStyle: color, strokeStyle: color } })
    const small = new Rect({ ...rect, style: { fillStyle: '#123', strokeStyle: color, lineWidth: 5000, shadowColor: color, shadowBlur: 500 } })
    assert.deepEqual(pngFrame([hidden, small], context()), { width: 164, height: 124, left: -1516, top: 3984 }, color)
    assert.throws(() => pngFrame([hidden], context()), /空|可见/)
  }
  const faint = new Rect({ ...rect, style: { fillStyle: 'rgba(0, 0, 0, 0.25)' } })
  assert.equal(pngFrame([faint], context()).width, 164)
})

test('an oversized PNG returns a usable smaller size for explicit confirmation without encoding first', async () => {
  for (const [width, height] of [[4200, 40], [3000, 3000]]) {
    const input = drawing({ ...rect, width, height })
    let suggestion
    await assert.rejects(exportPng(input), error => {
      assert.match(error.message, /尺寸/)
      assert.deepEqual([error.width, error.height], [(width + 32) * 2, (height + 32) * 2])
      suggestion = error.fit
      assert.ok(suggestion.scale > 0 && suggestion.scale < 2)
      assert.ok(Math.max(suggestion.width, suggestion.height) <= 8192)
      assert.ok(suggestion.width * suggestion.height <= 16_777_216)
      return true
    })
    assert.equal(trace.some(([kind]) => kind === 'encode'), false)
    await exportPng(input, { scale: suggestion.scale })
    assert.deepEqual(trace.at(-1), ['encode', suggestion.width, suggestion.height])
    trace.length = 0
  }
})

test('size suggestions respect fixed pixel shadows and decline a shadow that cannot fit by itself', () => {
  const { Rect } = canvasTypes
  const plate = new Rect({ ...rect, width: 5000, style: {
    ...rect.style, shadowColor: 'black', shadowOffsetX: -900, shadowBlur: 20
  } })
  assert.throws(() => pngFrame([plate], context()), error => {
    const { scale, width, height } = error.fit
    assert.ok(width <= 8192 && width > 8100)
    assert.equal(width, Math.ceil(5032 * scale + 960))
    const proposed = pngFrame([plate], context(), scale)
    assert.deepEqual([proposed.width, proposed.height], [width, height])
    near(proposed.left, -1500 - 16 - 960 / scale)
    return true
  })
  plate.style.shadowOffsetX = 9500
  assert.throws(() => pngFrame([plate], context()), error => !error.fit && /尺寸/.test(error.message))
})

test('large mitered text uses a bounded estimate when a sampling canvas cannot be allocated', () => {
  const { Text } = canvasTypes
  const ctx = context()
  const caption = new Text({ text: 'V', style: { strokeStyle: '#123', lineWidth: 1e6, fontSize: 150 } })
  const count = canvases.length
  assert.throws(() => pngFrame([caption], ctx), /尺寸/)
  assert.equal(canvases.length, count)
  assert.equal(images.length, 0)
})

test('E-W4 R1 [Minor-2]: AbortSignal aborts immediately while waiting on fonts without hanging until timeout', async () => {
  // 挂起 document.fonts.ready 永不 resolve，触发 abort 后必须立即以 AbortError 拒绝且 0 编码调用
  document.fonts.ready = new Promise(() => {})
  const controller = new AbortController()
  const task = exportPng(
    drawing(rect, { uuid: 'label', tag: 'Text', text: '110kV', style: { fillStyle: '#111' } }),
    { scale: 1, signal: controller.signal }
  )
  await Promise.resolve()
  controller.abort()
  await assert.rejects(task, err => err?.name === 'AbortError')
  assert.equal(trace.some(([kind]) => kind === 'encode'), false)
})
